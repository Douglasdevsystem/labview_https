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
const SCOPE_FREQUENCY_HZ = 60;
const SCOPE_DURATION_MS = 50;
const SCOPE_SCROLL_CYCLES_PER_SECOND = 0.8;
let scopeAnimationFrame = null;
let lastScopeFrameTime = null;
let scopePhase = 0;

function showLogin() {
  stopScopeAnimation();
  appShell.hidden = true;
  loginScreen.hidden = false;
}

function showDashboard() {
  loginScreen.hidden = true;
  appShell.hidden = false;
  startFirebaseListener();
  startScopeAnimation();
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
    if (view === 'dashboard') {
      startScopeAnimation();
      drawScopeCharts();
      drawTrendCharts();
    } else {
      stopScopeAnimation();
    }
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
  $('#scope-voltage-value').textContent = `${formatNumber(estimate.loadVoltage, 1)} V RMS`;
  $('#scope-current-value').textContent = `${formatNumber(record.current)} A RMS`;
  $('#scope-alpha').textContent = `${formatNumber(record.alpha, 1)}°`;
  startScopeAnimation();
  drawScopeCharts(record, scopePhase);
  drawTrendCharts();
}

function animateScope(timestamp) {
  if ($('#dashboard-view').hidden || !state.records.length) {
    scopeAnimationFrame = null;
    lastScopeFrameTime = null;
    return;
  }
  if (lastScopeFrameTime !== null) {
    const elapsedSeconds = (timestamp - lastScopeFrameTime) / 1000;
    scopePhase = (scopePhase + elapsedSeconds * SCOPE_SCROLL_CYCLES_PER_SECOND * Math.PI * 2) % (Math.PI * 2);
  }
  lastScopeFrameTime = timestamp;
  drawScopeCharts(state.records[0], scopePhase);
  scopeAnimationFrame = requestAnimationFrame(animateScope);
}

function startScopeAnimation() {
  if (scopeAnimationFrame === null) {
    lastScopeFrameTime = null;
    scopeAnimationFrame = requestAnimationFrame(animateScope);
  }
}

function stopScopeAnimation() {
  if (scopeAnimationFrame !== null) cancelAnimationFrame(scopeAnimationFrame);
  scopeAnimationFrame = null;
  lastScopeFrameTime = null;
}

function drawScopeCharts(record = state.records[0], phaseOffset = scopePhase) {
  if (!record || $('#dashboard-view').hidden) return;
  const voltagePeak = state.mainsVoltage * Math.SQRT2;
  const currentPeak = record.current === null ? null : record.current * Math.SQRT2;
  const alphaRadians = (record.alpha ?? 0) * Math.PI / 180;
  drawScope($('#scope-voltage-chart'), voltagePeak, '--blue', (phase) => {
    const phaseInHalfCycle = phase % Math.PI;
    return phaseInHalfCycle >= alphaRadians ? voltagePeak * Math.sin(phase) : 0;
  }, phaseOffset);
  if (currentPeak !== null) {
    drawScope($('#scope-current-chart'), currentPeak, '--green', (phase) => currentPeak * Math.sin(phase), phaseOffset);
  }
}

function drawScope(canvas, peak, colorVariable, sampleAtPhase, phaseOffset) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(rect.width * dpr);
  const pixelHeight = Math.round(rect.height * dpr);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const width = rect.width;
  const height = rect.height;
  const pad = { left: 44, right: 12, top: 12, bottom: 26 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const color = getComputedStyle(document.documentElement).getPropertyValue(colorVariable).trim();
  const muted = getComputedStyle(document.documentElement).getPropertyValue('--text-muted').trim();
  ctx.clearRect(0, 0, width, height);
  ctx.font = '10px system-ui, sans-serif';

  const zeroY = pad.top + plotHeight / 2;
  ctx.strokeStyle = muted;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.65;
  ctx.beginPath();
  ctx.moveTo(pad.left, zeroY);
  ctx.lineTo(width - pad.right, zeroY);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = muted;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText('0', pad.left - 6, zeroY);

  for (let time = 0; time <= SCOPE_DURATION_MS; time += 10) {
    const x = pad.left + (time / SCOPE_DURATION_MS) * plotWidth;
    ctx.fillStyle = muted;
    ctx.textAlign = time === SCOPE_DURATION_MS ? 'right' : time === 0 ? 'left' : 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(String(time), x, pad.top + plotHeight + 5);
  }

  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  const samples = 500;
  for (let index = 0; index <= samples; index += 1) {
    const timeMs = (index / samples) * SCOPE_DURATION_MS;
    const phase = 2 * Math.PI * SCOPE_FREQUENCY_HZ * (timeMs / 1000) + phaseOffset;
    const value = sampleAtPhase(phase);
    const x = pad.left + (index / samples) * plotWidth;
    const y = pad.top + plotHeight * (0.5 - (value / Math.max(peak, 0.001)) * 0.48);
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.fillStyle = muted;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText('Tempo (ms)', pad.left + plotWidth / 2, height);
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
  const pad = { left: 36, right: 12, top: 12, bottom: 24 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const color = getComputedStyle(document.documentElement).getPropertyValue(colorVariable).trim();
  const muted = getComputedStyle(document.documentElement).getPropertyValue('--text-muted').trim();
  const grid = getComputedStyle(document.documentElement).getPropertyValue('--grid').trim();
  const points = records
    .map((record) => ({ record, value: getValue(record) }))
    .filter((point) => point.value !== null && Number.isFinite(point.value));
  ctx.clearRect(0, 0, width, height);
  ctx.font = '11px system-ui, sans-serif';
  ctx.strokeStyle = grid;
  ctx.fillStyle = muted;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i += 1) {
    const y = pad.top + (plotHeight * i) / 4;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(width - pad.right, y);
    ctx.stroke();
  }
  if (!points.length) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Aguardando leituras...', width / 2, height / 2);
    return;
  }
  let min = Math.min(...points.map((point) => point.value));
  let max = Math.max(...points.map((point) => point.value));
  const padding = max === min ? Math.max(Math.abs(max) * 0.05, 0.5) : (max - min) * 0.15;
  min -= padding;
  max += padding;
  const yAt = (value) => pad.top + (1 - (value - min) / (max - min)) * plotHeight;
  const xAt = (index) => pad.left + (points.length < 2 ? plotWidth : (index / (points.length - 1)) * plotWidth);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(formatNumber(max, 1), pad.left - 5, pad.top);
  ctx.textBaseline = 'bottom';
  ctx.fillText(formatNumber(min, 1), pad.left - 5, pad.top + plotHeight);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  points.forEach((point, index) => {
    const x = xAt(index);
    const y = yAt(point.value);
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.fillStyle = color;
  points.forEach((point, index) => {
    ctx.beginPath();
    ctx.arc(xAt(index), yAt(point.value), index === points.length - 1 ? 3.5 : 1.8, 0, Math.PI * 2);
    ctx.fill();
  });
  const latest = points[points.length - 1];
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = muted;
  ctx.fillText(formatTime(points[0].record.timestamp, false), pad.left, height - 2);
  ctx.textAlign = 'right';
  ctx.fillText(`${formatTime(latest.record.timestamp, false)} · ${formatNumber(latest.value, 1)} ${unit}`, width - pad.right, height - 2);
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

const resizeObserver = new ResizeObserver(() => {
  drawScopeCharts();
  drawTrendCharts();
});
document.querySelectorAll('.chart-card canvas').forEach((canvas) => resizeObserver.observe(canvas));
$('#dashboard-view').addEventListener('transitionend', () => {
  drawScopeCharts(state.records[0], scopePhase);
  drawTrendCharts();
});

checkSession();
