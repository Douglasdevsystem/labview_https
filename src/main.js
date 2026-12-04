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
const MAX_WAVE_SAMPLES = 180;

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
    if (view === 'dashboard') drawWaveforms();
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
  const power = numeric('potencia');
  const delay = numeric('atraso');
  const time = numeric('t');
  if (alpha === null && current === null && power === null && delay === null && time === null) return null;
  return {
    id,
    alpha: alpha === null ? null : Math.max(0, Math.min(180, alpha)),
    current: current === null ? null : Math.max(0, current),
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
    loadVoltage: state.mainsVoltage * Math.sqrt(powerFraction),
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
  $('#network-current').innerHTML = `${formatNumber(record.current)} <small>A</small>`;
  $('#load-current').innerHTML = `${formatNumber(record.current)} <small>A RMS</small>`;
  $('#load-voltage').innerHTML = `${formatNumber(estimate.loadVoltage, 1)} <small>V RMS</small>`;
  $('#reported-power').innerHTML = `${formatNumber(record.power, 1)} <small></small>`;
  $('#power-factor').innerHTML = `${formatNumber(estimate.powerFactor, 3)} <small></small>`;
  $('#firing-angle').innerHTML = `${formatNumber(record.alpha, 1)} <small>°</small>`;
  $('#firing-delay').innerHTML = `${formatNumber(record.delay, 0)} <small>µs</small>`;
  $('#last-update').textContent = formatTime(record.timestamp);
  $('#wave-voltage-value').textContent = `${formatNumber(estimate.loadVoltage, 1)} V RMS`;
  $('#wave-current-value').textContent = `${formatNumber(record.current)} A RMS`;
  $('#chart-alpha-v').textContent = `${formatNumber(record.alpha, 1)}°`;
  $('#chart-alpha-i').textContent = `${formatNumber(record.alpha, 1)}°`;
  drawWaveforms(record);
}

function drawWaveforms(record = state.records[0]) {
  if (!record || $('#dashboard-view').hidden) return;
  const voltage = $('#voltage-chart');
  const current = $('#current-chart');
  const estimate = getEstimates(record);
  drawWaveform(voltage, record, state.mainsVoltage * Math.SQRT2, '--blue', false);
  const currentPeak = record.current === null || estimate.powerFraction <= 0
    ? 0
    : record.current * Math.SQRT2 / Math.sqrt(estimate.powerFraction);
  drawWaveform(current, record, currentPeak, '--green', true);
}

function drawWaveform(canvas, record, peak, colorVariable, isCurrent) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const width = rect.width;
  const height = rect.height;
  const pad = { left: 36, right: 12, top: 12, bottom: 24 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const alpha = (record.alpha ?? 0) * Math.PI / 180;
  const color = getComputedStyle(document.documentElement).getPropertyValue(colorVariable).trim();
  const label = isCurrent ? 'A' : 'V';
  ctx.clearRect(0, 0, width, height);
  ctx.font = '11px system-ui, sans-serif';
  ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--grid').trim();
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--text-muted').trim();
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i += 1) {
    const y = pad.top + (plotHeight * i) / 4;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(width - pad.right, y);
    ctx.stroke();
  }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${formatNumber(peak / Math.SQRT2, 0)} ${label}`, pad.left - 5, pad.top + 6);
  ctx.fillText('0', pad.left - 5, pad.top + plotHeight / 2);
  ctx.fillText(`−${formatNumber(peak / Math.SQRT2, 0)}`, pad.left - 5, pad.top + plotHeight - 6);
  const yAt = (value) => pad.top + plotHeight * (0.5 - (value / Math.max(peak, 0.001)) * 0.46);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let i = 0; i <= MAX_WAVE_SAMPLES; i += 1) {
    const phase = (i / MAX_WAVE_SAMPLES) * Math.PI * 2;
    const positiveHalf = phase >= alpha && phase <= Math.PI;
    const negativeHalf = phase >= Math.PI + alpha && phase <= 2 * Math.PI;
    const sample = positiveHalf || negativeHalf ? peak * Math.sin(phase) : 0;
    const x = pad.left + (i / MAX_WAVE_SAMPLES) * plotWidth;
    const y = yAt(sample);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--text-muted').trim();
  ctx.setLineDash([4, 4]);
  const firingX = pad.left + (Math.max(0, Math.min(180, record.alpha ?? 0)) / 360) * plotWidth;
  ctx.beginPath();
  ctx.moveTo(firingX, pad.top);
  ctx.lineTo(firingX, pad.top + plotHeight);
  ctx.stroke();
  ctx.setLineDash([]);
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
  const headers = ['id', 't', 'potencia', 'alfa', 'corrente', 'atraso', 'tensao_carga_estimada', 'fp_estimado'];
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

const resizeObserver = new ResizeObserver(() => drawWaveforms());
resizeObserver.observe($('#voltage-chart'));
$('#dashboard-view').addEventListener('transitionend', () => drawWaveforms());

checkSession();
