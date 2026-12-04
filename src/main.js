import { onValue, ref } from 'firebase/database';
import { database } from './firebase.js';
import './style.css';

const $ = (selector) => document.querySelector(selector);
const loginScreen = $('#login-screen');
const loginForm = $('#login-form');
const loginError = $('#login-error');
const appShell = $('#dashboard-shell');
const dataMessage = $('#data-message');
const historyBody = $('#history-body');
const state = { records: [], mainsVoltage: 220, unsubscribe: null };
const MAX_TREND_POINTS = 60;

function showLogin() {
  appShell.hidden = true;
  loginScreen.hidden = false;
}

function showDashboard() {
  loginScreen.hidden = true;
  appShell.hidden = false;
  startFirebaseListener();
}

async function checkSession() {
  try {
    const response = await fetch('/api/session', { credentials: 'same-origin' });
    if (response.ok) showDashboard();
    else showLogin();
  } catch {
    showLogin();
  }
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = loginForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  loginError.hidden = true;
  try {
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        username: $('#username').value.trim(),
        password: $('#password').value,
      }),
    });
    if (!response.ok) {
      const result = await response.json();
      throw new Error(result.error || 'Não foi possível entrar.');
    }
    loginForm.reset();
    showDashboard();
  } catch (error) {
    loginError.textContent = error.message || 'Falha ao conectar ao servidor.';
    loginError.hidden = false;
  } finally {
    submit.disabled = false;
  }
});

$('#logout-button').addEventListener('click', async () => {
  try {
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
  } finally {
    if (state.unsubscribe) state.unsubscribe();
    state.unsubscribe = null;
    state.records = [];
    showLogin();
  }
});

document.querySelectorAll('.nav-link').forEach((button) => {
  button.addEventListener('click', () => {
    const view = button.dataset.view;
    document.querySelectorAll('.nav-link').forEach((item) => item.classList.toggle('active', item === button));
    $('#dashboard-view').hidden = view !== 'dashboard';
    $('#history-view').hidden = view !== 'history';
    $('#breadcrumb-current').textContent = view === 'history' ? 'Histórico' : 'Visão geral';
    if (view === 'dashboard') drawTrendCharts();
  });
});

$('#mains-voltage').addEventListener('change', (event) => {
  state.mainsVoltage = Number(event.target.value);
  $('#network-voltage').innerHTML = `${state.mainsVoltage} <small>V</small>`;
  if (state.records.length) renderMeasurements(state.records[0]);
  renderHistory();
});

function setConnection(connected, message) {
  $('#connection-dot').classList.toggle('online', connected);
  $('#connection-label').textContent = message;
}

function startFirebaseListener() {
  if (state.unsubscribe) return;
  setConnection(false, 'Conectando');
  state.unsubscribe = onValue(
    ref(database, 'dados'),
    (snapshot) => {
      const value = snapshot.val() || {};
      state.records = Object.entries(value)
        .map(([id, raw]) => normalizeRecord(id, raw))
        .filter(Boolean)
        .sort((a, b) => b.timestamp - a.timestamp);
      setConnection(true, 'Conectado');
      dataMessage.hidden = true;
      if (state.records.length) {
        renderMeasurements(state.records[0]);
        renderHistory();
      } else {
        dataMessage.textContent = 'Conexão ativa. Ainda não há registros em /dados.';
        dataMessage.hidden = false;
        dataMessage.classList.add('notice-neutral');
        historyBody.innerHTML = '<tr><td class="empty-row" colspan="8">Nenhuma medição encontrada no Firebase.</td></tr>';
        drawTrendCharts();
      }
    },
    (error) => {
      setConnection(false, 'Erro de leitura');
      dataMessage.textContent = `Não foi possível ler /dados: ${error.message}`;
      dataMessage.classList.remove('notice-neutral');
      dataMessage.hidden = false;
    },
  );
}

function normalizeRecord(id, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const numeric = (key) => {
    const value = Number(raw[key]);
    return Number.isFinite(value) ? value : null;
  };
  const alpha = numeric('alfa');
  const current = numeric('corrente');
  const voltage = numeric('tensao');
  const power = numeric('potencia');
  const delay = numeric('atraso');
  const time = numeric('t');
  if (alpha === null && current === null && power === null && delay === null && time === null) return null;
  return {
    id,
    alpha: alpha === null ? null : Math.max(0, Math.min(180, alpha)),
    current,
    voltage,
    power,
    delay,
    timestamp: time === null ? 0 : (time < 1e12 ? time * 1000 : time),
  };
}

function getEstimates(record) {
  const alphaRadians = (record.alpha ?? 0) * Math.PI / 180;
  const powerFraction = Math.max(0, Math.min(1, 1 - alphaRadians / Math.PI + Math.sin(2 * alphaRadians) / (2 * Math.PI)));
  return {
    powerFraction,
    loadVoltage: record.voltage ?? state.mainsVoltage * Math.sqrt(powerFraction),
    voltageIsEstimated: record.voltage === null,
    powerFactor: Math.sqrt(powerFraction),
  };
}

function formatNumber(value, digits = 2) {
  return value === null || !Number.isFinite(value) ? '—' : value.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function formatTime(timestamp, includeDate = true) {
  if (!timestamp) return '—';
  return new Date(timestamp).toLocaleString('pt-BR', includeDate
    ? { dateStyle: 'short', timeStyle: 'medium' }
    : { timeStyle: 'medium' });
}

function renderMeasurements(record) {
  const estimate = getEstimates(record);
  const voltageSource = estimate.voltageIsEstimated;
  $('#network-current').innerHTML = `${formatNumber(record.current)} <small>A</small>`;
  $('#load-current').innerHTML = `${formatNumber(record.current)} <small>A</small>`;
  $('#load-voltage').innerHTML = `${formatNumber(estimate.loadVoltage, 1)} <small>${voltageSource ? 'V RMS' : 'V'}</small>`;
  $('#voltage-metric-label').textContent = voltageSource ? 'Tensão estimada na carga' : 'Tensão medida na carga';
  $('#voltage-metric-foot').textContent = voltageSource ? 'Calculada a partir do ângulo α' : 'Valor recebido do Firebase';
  $('#voltage-chart-source').textContent = voltageSource ? 'V RMS · estimada por α' : 'V · recebida do Firebase';
  $('#reported-power').innerHTML = `${formatNumber(record.power, 1)} <small></small>`;
  $('#power-factor').innerHTML = `${formatNumber(estimate.powerFactor, 3)} <small></small>`;
  $('#firing-angle').innerHTML = `${formatNumber(record.alpha, 1)} <small>°</small>`;
  $('#firing-delay').innerHTML = `${formatNumber(record.delay, 0)} <small>µs</small>`;
  $('#last-update').textContent = formatTime(record.timestamp);
  $('#wave-voltage-value').textContent = `${formatNumber(estimate.loadVoltage, 1)} ${voltageSource ? 'V RMS' : 'V'}`;
  $('#wave-current-value').textContent = `${formatNumber(record.current)} A`;
  drawTrendCharts();
}

function drawTrendCharts() {
  if ($('#dashboard-view').hidden) return;
  const recentRecords = state.records.slice(0, MAX_TREND_POINTS).reverse();
  drawTrend($('#voltage-chart'), recentRecords, (record) => getEstimates(record).loadVoltage, '--blue', 'V');
  drawTrend($('#current-chart'), recentRecords, (record) => record.current, '--green', 'A');
}

function drawTrend(canvas, records, getValue, colorVariable, unit) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const width = rect.width;
  const height = rect.height;
  const pad = { left: 48, right: 12, top: 18, bottom: 30 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const color = getComputedStyle(document.documentElement).getPropertyValue(colorVariable).trim();
  const muted = getComputedStyle(document.documentElement).getPropertyValue('--text-muted').trim();
  const points = records
    .map((record) => ({ record, value: getValue(record) }))
    .filter((point) => point.value !== null && Number.isFinite(point.value));
  ctx.clearRect(0, 0, width, height);
  ctx.font = '11px system-ui, sans-serif';
  if (!points.length) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Aguardando leituras...', width / 2, height / 2);
    return;
  }
  const observedMin = Math.min(...points.map((point) => point.value));
  const observedMax = Math.max(...points.map((point) => point.value));
  const maxMagnitude = Math.max(Math.abs(observedMin), Math.abs(observedMax));
  const min = observedMin < 0 ? -maxMagnitude * 1.1 : 0;
  const max = observedMin < 0 ? maxMagnitude * 1.1 : observedMax * 1.1 || 1;
  const firstTime = points[0].record.timestamp;
  const lastTime = points[points.length - 1].record.timestamp;
  const timeRange = lastTime - firstTime;
  const yAt = (value) => pad.top + (1 - (value - min) / (max - min)) * plotHeight;
  const xAt = (point) => pad.left + (timeRange > 0
    ? ((point.record.timestamp - firstTime) / timeRange) * plotWidth
    : (points.indexOf(point) / Math.max(points.length - 1, 1)) * plotWidth);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  const axisDigits = Math.abs(max) < 10 ? 2 : 1;
  ctx.fillText(formatNumber(max, axisDigits), pad.left - 5, pad.top + 10);
  ctx.textBaseline = 'bottom';
  ctx.fillText(formatNumber(min, axisDigits), pad.left - 5, pad.top + plotHeight);
  ctx.strokeStyle = muted;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad.left, yAt(0));
  ctx.lineTo(width - pad.right, yAt(0));
  ctx.stroke();
  ctx.textBaseline = 'middle';
  ctx.fillText('0', pad.left - 5, yAt(0));
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  points.forEach((point) => {
    const x = xAt(point);
    const y = yAt(point.value);
    if (point === points[0]) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.fillStyle = color;
  points.forEach((point) => {
    ctx.beginPath();
    ctx.arc(xAt(point), yAt(point.value), point === points[points.length - 1] ? 3.5 : 2, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.fillStyle = muted;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(formatAxisTime(firstTime), pad.left, pad.top + plotHeight + 5);
  ctx.textAlign = 'center';
  ctx.fillText(formatAxisTime(firstTime + timeRange / 2), pad.left + plotWidth / 2, pad.top + plotHeight + 5);
  ctx.textAlign = 'right';
  ctx.fillText(formatAxisTime(lastTime), width - pad.right, pad.top + plotHeight + 5);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText(unit, pad.left - 5, pad.top);
}

function formatAxisTime(timestamp) {
  if (!timestamp) return '—';
  return new Date(timestamp).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
  });
}

function renderHistory() {
  $('#history-count').textContent = state.records.length.toLocaleString('pt-BR');
  $('#history-latest').textContent = state.records.length ? formatTime(state.records[0].timestamp) : '—';
  if (!state.records.length) return;
  const rows = state.records.map((record) => {
    const estimate = getEstimates(record);
    return `<tr>
      <td>${formatTime(record.timestamp)}</td>
      <td>${formatNumber(record.power, 1)}</td>
      <td>${formatNumber(record.alpha, 1)}°</td>
      <td>${formatNumber(record.current)} A</td>
      <td>${formatNumber(record.delay, 0)} µs</td>
      <td>${formatNumber(estimate.loadVoltage, 1)} V</td>
      <td>${formatNumber(estimate.powerFactor, 3)}</td>
      <td class="record-id" title="${escapeHtml(record.id)}">${escapeHtml(record.id)}</td>
    </tr>`;
  }).join('');
  historyBody.innerHTML = rows;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

$('#download-csv').addEventListener('click', () => {
  const headers = ['id', 't', 'potencia', 'alfa', 'corrente', 'atraso', 'tensao_carga', 'fp_estimado'];
  const lines = state.records.map((record) => {
    const estimate = getEstimates(record);
    return [
      record.id, record.timestamp || '', record.power ?? '', record.alpha ?? '', record.current ?? '',
      record.delay ?? '', estimate.loadVoltage.toFixed(2), estimate.powerFactor.toFixed(3),
    ].map(csvCell).join(';');
  });
  const blob = new Blob(['\uFEFF', headers.join(';'), '\n', lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'historico-supervisorio.csv';
  link.click();
  URL.revokeObjectURL(url);
});

function csvCell(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

const resizeObserver = new ResizeObserver(drawTrendCharts);
document.querySelectorAll('.chart-card canvas').forEach((canvas) => resizeObserver.observe(canvas));
$('#dashboard-view').addEventListener('transitionend', drawTrendCharts);

checkSession();
