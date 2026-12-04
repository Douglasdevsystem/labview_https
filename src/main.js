import { onValue, ref } from 'firebase/database';
import { database } from './firebase.js';
import { WaveformChart } from './WaveformChart.js';
import { subscribeLatestWaveform, subscribeRecentWaveforms } from './useWaveforms.js';
import './style.css';

const $ = (selector) => document.querySelector(selector);
const dataMessage = $('#data-message');
const waveformMessage = $('#waveform-message');
const historyBody = $('#history-body');
const state = {
  dataRecords: [],
  historyCaptures: [],
  mainsVoltage: 220,
  selectedCaptureId: null,
  subscriptions: [],
  activeView: 'dashboard',
};

const charts = {
  voltage: new WaveformChart($('#voltage-waveform-chart'), {
    label: 'Corrente',
    color: '#D9692A',
    unit: 'A',
    yMin: -2.5,
    yMax: 2.5,
    yStep: 0.5,
    autoScale: true,
  }),
  current: new WaveformChart($('#current-waveform-chart'), {
    label: 'Tensão',
    color: '#2F6FB0',
    unit: 'V',
    yMin: -200,
    yMax: 200,
    yStep: 50,
  }),
};

document.querySelectorAll('.nav-link').forEach((button) => {
  button.addEventListener('click', () => switchView(button.dataset.view));
});

function switchView(view) {
  stopSubscriptions();
  state.activeView = view;
  document.querySelectorAll('.nav-link').forEach((item) => item.classList.toggle('active', item.dataset.view === view));
  $('#dashboard-view').hidden = view !== 'dashboard';
  $('#history-view').hidden = view !== 'history';
  $('#breadcrumb-current').textContent = view === 'history' ? 'Histórico' : 'Visão geral';
  setConnection(false, 'Conectando');

  if (view === 'dashboard') {
    startDashboardListeners();
  } else {
    startHistoryListener();
  }

  requestAnimationFrame(() => {
    charts.voltage.resize();
    charts.current.resize();
  });
}

function stopSubscriptions() {
  for (const unsubscribe of state.subscriptions) unsubscribe();
  state.subscriptions = [];
}

function setConnection(connected, message) {
  $('#connection-dot').classList.toggle('online', connected);
  $('#connection-label').textContent = message;
}

function startDashboardListeners() {
  state.subscriptions.push(onValue(
    ref(database, 'dados'),
    (snapshot) => {
      const value = snapshot.val() || {};
      state.dataRecords = Object.entries(value)
        .map(([id, raw]) => normalizeDataRecord(id, raw))
        .filter(Boolean)
        .sort((a, b) => b.timestamp - a.timestamp);
      dataMessage.classList.add('notice-neutral');
      if (state.dataRecords.length) {
        dataMessage.hidden = true;
        renderDashboardMeasurements(state.dataRecords[0]);
      } else {
        dataMessage.textContent = 'Conexão ativa. Ainda não há registros em /dados.';
        dataMessage.hidden = false;
      }
      setConnection(true, 'Conectado');
    },
    (error) => {
      console.error('[firebase] Não foi possível ler /dados:', error);
      dataMessage.textContent = `Não foi possível ler /dados: ${error.message}`;
      dataMessage.classList.remove('notice-neutral');
      dataMessage.hidden = false;
      setConnection(false, 'Erro de leitura');
    },
  ));

  state.subscriptions.push(subscribeLatestWaveform(
    (capture, hasRecords) => {
      if (!capture) {
        state.selectedCaptureId = null;
        const message = hasRecords
          ? 'Há dados em /ondas, mas a captura não contém arrays válidos t, v e i do mesmo tamanho. Verifique o POST do LabVIEW.'
          : 'Aguardando dados do LabVIEW...';
        clearCapture(message);
        setConnection(true, hasRecords ? 'Captura incompleta' : 'Aguardando LabVIEW');
        return;
      }
      renderCapture(capture);
      setConnection(true, 'Conectado');
    },
    showWaveformError,
  ));
}

function normalizeDataRecord(id, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const number = (key) => {
    if (raw[key] === null || raw[key] === undefined || raw[key] === '') return null;
    const value = Number(raw[key]);
    return Number.isFinite(value) ? value : null;
  };
  const alpha = number('alfa');
  const current = number('corrente');
  const voltage = number('tensao');
  const power = number('potencia');
  const delay = number('atraso');
  const time = number('t');
  if (alpha === null && current === null && power === null && delay === null && time === null) return null;
  return {
    id,
    alpha,
    current,
    voltage,
    power,
    delay,
    timestamp: time === null ? 0 : (time < 1e12 ? time * 1000 : time),
  };
}

function estimateDataRecord(record) {
  const alpha = (record.alpha ?? 0) * Math.PI / 180;
  const powerFraction = Math.max(0, Math.min(1, 1 - alpha / Math.PI + Math.sin(2 * alpha) / (2 * Math.PI)));
  return {
    loadVoltage: record.voltage ?? state.mainsVoltage * Math.sqrt(powerFraction),
    voltageIsEstimated: record.voltage === null,
    powerFactor: Math.sqrt(powerFraction),
  };
}

function renderDashboardMeasurements(record) {
  const estimate = estimateDataRecord(record);
  const voltageSource = estimate.voltageIsEstimated;
  $('#network-current').innerHTML = `${formatNumber(record.current)} <small>A</small>`;
  $('#load-current').innerHTML = `${formatNumber(record.current)} <small>A</small>`;
  $('#load-voltage').innerHTML = `${formatNumber(estimate.loadVoltage, 1)} <small>${voltageSource ? 'V RMS' : 'V'}</small>`;
  $('#voltage-metric-label').textContent = voltageSource ? 'Tensão estimada na carga' : 'Tensão medida na carga';
  $('#voltage-metric-foot').textContent = voltageSource ? 'Calculada a partir do ângulo α' : 'Valor recebido do Firebase';
  $('#reported-power').innerHTML = `${formatNumber(record.power, 1)} <small>%</small>`;
  $('#power-factor').innerHTML = `${formatNumber(estimate.powerFactor, 3)} <small></small>`;
  $('#firing-angle').innerHTML = `${formatNumber(record.alpha, 1)} <small>°</small>`;
  $('#firing-delay').innerHTML = `${formatNumber(record.delay, 0)} <small>µs</small>`;
  $('#last-update').textContent = formatDateTime(record.timestamp);
}

function startHistoryListener() {
  state.historyCaptures = [];
  state.selectedCaptureId = null;
  renderHistory([]);
  clearCapture('Aguardando dados do LabVIEW...');
  state.subscriptions.push(subscribeRecentWaveforms(
    (captures, invalidCount) => {
      state.historyCaptures = captures;
      renderHistory(captures);
      const selected = captures.find((capture) => capture.id === state.selectedCaptureId)
        || captures[captures.length - 1]
        || null;
      if (selected) renderCapture(selected);
      else {
        const message = invalidCount
          ? 'As capturas recentes em /ondas não contêm arrays válidos t, v e i do mesmo tamanho. Verifique o POST do LabVIEW.'
          : 'Aguardando dados do LabVIEW...';
        clearCapture(message);
      }
      setConnection(true, captures.length ? 'Conectado' : (invalidCount ? 'Captura incompleta' : 'Aguardando LabVIEW'));
    },
    showWaveformError,
  ));
}

function renderCapture(capture) {
  state.selectedCaptureId = capture.id;
  const voltageRms = calculateRms(capture.v);
  const currentRms = calculateRms(capture.i);
  $('#capture-power').innerHTML = `${formatNumber(capture.power, 2)} <small>%</small>`;
  $('#capture-alpha').innerHTML = `${formatNumber(capture.alpha, 2)} <small>°</small>`;
  $('#capture-time').textContent = formatDateTime(capture.timestamp);
  $('#capture-vrms').innerHTML = `${formatNumber(voltageRms, 2)} <small>V</small>`;
  $('#capture-irms').innerHTML = `${formatNumber(currentRms, 3)} <small>A</small>`;
  $('#capture-sample-count').textContent = `${capture.t.length} pontos`;
  waveformMessage.hidden = true;
  charts.voltage.setCapture(capture, capture.i);
  charts.current.setCapture(capture, capture.v);
  renderHistory(state.historyCaptures);
}

function clearCapture(message) {
  $('#capture-power').innerHTML = '— <small>%</small>';
  $('#capture-alpha').innerHTML = '— <small>°</small>';
  $('#capture-time').textContent = '—';
  $('#capture-vrms').innerHTML = '— <small>V</small>';
  $('#capture-irms').innerHTML = '— <small>A</small>';
  $('#capture-sample-count').textContent = '— pontos';
  waveformMessage.textContent = message;
  waveformMessage.hidden = false;
  charts.voltage.clear();
  charts.current.clear();
}

function showWaveformError(error) {
  console.error('[firebase] Não foi possível ler /ondas:', error);
  waveformMessage.textContent = `Não foi possível ler /ondas: ${error.message}`;
  waveformMessage.hidden = false;
  setConnection(false, 'Erro de leitura');
}

function calculateRms(samples) {
  const meanSquare = samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length;
  return Math.sqrt(meanSquare);
}

function renderHistory(captures) {
  $('#history-count').textContent = captures.length.toLocaleString('pt-BR');
  const latest = captures[captures.length - 1];
  $('#history-latest').textContent = latest ? formatDateTime(latest.timestamp) : '—';
  historyBody.replaceChildren();
  if (!captures.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.className = 'empty-row';
    cell.colSpan = 4;
    cell.textContent = 'Aguardando dados do LabVIEW...';
    row.append(cell);
    historyBody.append(row);
    return;
  }

  for (const capture of [...captures].reverse()) {
    const row = document.createElement('tr');
    if (capture.id === state.selectedCaptureId) row.classList.add('selected');
    const dateCell = document.createElement('td');
    const selectButton = document.createElement('button');
    selectButton.className = 'history-select';
    selectButton.dataset.waveId = capture.id;
    selectButton.setAttribute('aria-pressed', String(capture.id === state.selectedCaptureId));
    selectButton.textContent = formatDateTime(capture.timestamp);
    dateCell.append(selectButton);
    row.append(dateCell);
    row.append(createTextCell(`${formatNumber(capture.power, 2)} %`));
    row.append(createTextCell(`${formatNumber(capture.alpha, 2)}°`));
    const idCell = createTextCell(capture.id);
    idCell.className = 'record-id';
    idCell.title = capture.id;
    row.append(idCell);
    historyBody.append(row);
  }
}

function createTextCell(text) {
  const cell = document.createElement('td');
  cell.textContent = text;
  return cell;
}

historyBody.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest('[data-wave-id]');
  if (!button) return;
  const capture = state.historyCaptures.find((item) => item.id === button.dataset.waveId);
  if (capture) renderCapture(capture);
});

$('#mains-voltage').addEventListener('change', (event) => {
  state.mainsVoltage = Number(event.target.value);
  $('#network-voltage').innerHTML = `${state.mainsVoltage} <small>V</small>`;
  if (state.dataRecords.length) renderDashboardMeasurements(state.dataRecords[0]);
});

$('#download-csv').addEventListener('click', () => {
  const headers = ['id', 't_srv', 'potencia', 'alfa', 'Vrms', 'Irms'];
  const lines = state.historyCaptures.map((capture) => [
    capture.id,
    capture.timestamp ?? '',
    capture.power ?? '',
    capture.alpha ?? '',
    calculateRms(capture.v).toFixed(3),
    calculateRms(capture.i).toFixed(4),
  ].map(csvCell).join(';'));
  const blob = new Blob(['\uFEFF', headers.join(';'), '\n', lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'historico-ondas.csv';
  link.click();
  URL.revokeObjectURL(url);
});

function csvCell(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function formatNumber(value, digits = 2) {
  return value === null || !Number.isFinite(value)
    ? '—'
    : value.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function formatDateTime(timestamp) {
  return timestamp === null || !Number.isFinite(timestamp)
    ? '—'
    : new Date(timestamp).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });
}

window.addEventListener('pagehide', stopSubscriptions);
window.addEventListener('pageshow', (event) => {
  if (event.persisted) switchView(state.activeView);
});

switchView(state.activeView);
requestAnimationFrame(() => {
  charts.voltage.resize();
  charts.current.resize();
});
