import { limitToLast, onValue, orderByKey, query, ref } from 'firebase/database';
import { database } from './firebase.js';

const numericValue = (value) => {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

function numericArray(value) {
  if (!Array.isArray(value) || value.length === 0) return null;
  const values = value.map(numericValue);
  return values.every((sample) => sample !== null) ? values : null;
}

export function normalizeWaveform(id, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const time = numericArray(raw.t);
  const voltage = numericArray(raw.v);
  const current = numericArray(raw.i);
  if (!time || !voltage || !current || time.length !== voltage.length || time.length !== current.length) return null;
  if (time.some((sample) => sample < 0)) return null;

  return {
    id,
    timestamp: numericValue(raw.t_srv),
    power: numericValue(raw.potencia),
    alpha: numericValue(raw.alfa),
    t: time,
    v: voltage,
    i: current,
  };
}

function waveformQuery(limit) {
  return query(ref(database, 'ondas'), orderByKey(), limitToLast(limit));
}

export function subscribeLatestWaveform(onCapture, onError) {
  return onValue(
    waveformQuery(1),
    (snapshot) => {
      let latest = null;
      snapshot.forEach((child) => {
        latest = normalizeWaveform(child.key, child.val());
      });
      onCapture(latest, snapshot.exists());
    },
    onError,
  );
}

export function subscribeRecentWaveforms(onCaptures, onError) {
  return onValue(
    waveformQuery(50),
    (snapshot) => {
      const captures = [];
      let invalidCount = 0;
      snapshot.forEach((child) => {
        const capture = normalizeWaveform(child.key, child.val());
        if (capture) captures.push(capture);
        else invalidCount += 1;
      });
      onCaptures(captures, invalidCount);
    },
    onError,
  );
}
