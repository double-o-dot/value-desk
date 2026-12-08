// Data access: Apps Script web app when configured, demo data otherwise.
import { SAMPLE } from './sample.js';

const KEY = 'valuedesk.settings';
const CACHE = 'valuedesk.cache';
const DEMO = 'valuedesk.demo';

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* storage unavailable */ } },
};

export const settings = {
  get: () => store.get(KEY, { url: '', token: '' }),
  set: v => store.set(KEY, v),
  clear: () => { store.del(KEY); store.del(CACHE); },
};

export const isLive = () => { const s = settings.get(); return !!(s.url && s.token); };

export function cached() { return store.get(CACHE, null); }

function demoData() {
  const d = store.get(DEMO, null);
  return d || structuredClone(SAMPLE);
}

// Every call is a POST with a JSON body, so the token never appears in a URL.
// text/plain keeps it a "simple" request, so the browser sends no CORS preflight.
async function post(url, token, payload) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...payload, token }), redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('The web app did not reply with JSON. Deploy it with access set to Anyone.'); }
  if (!j.ok) throw new Error(j.error || 'API error');
  return j.data;
}

async function call(payload) {
  const { url, token } = settings.get();
  const data = await post(url, token, payload);
  store.set(CACHE, data);
  return data;
}

export async function load() {
  if (!isLive()) return demoData();
  return call({ action: 'all' });
}

export const testConnection = (url, token) => post(url, token, { action: 'all' });

// Demo mode mirrors the sheet formulas locally so the screens behave the same.
function recompute(w) {
  const fair = Number(w.fair), mos = Number(w.mos), price = Number(w.price);
  w.buy = isFinite(fair) && fair > 0 ? fair * (1 - (isFinite(mos) ? mos : 0)) : '';
  w.gap = w.buy && price ? price / w.buy - 1 : '';
  w.status = w.gap === '' ? '' : w.gap <= 0 ? '매수 구간' : w.gap <= 0.1 ? '근접' : '대기';
  return w;
}

export function normalize(data) {
  data.watchlist = (data.watchlist || []).map(w => recompute({ ...w }));
  return data;
}

export async function mutate(action, payload) {
  if (isLive()) return call({ action, ...payload });
  const d = demoData();
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  if (action === 'upsertWatch') {
    const t = payload.item.ticker.toUpperCase();
    const i = d.watchlist.findIndex(w => w.ticker === t);
    const prev = i >= 0 ? d.watchlist[i] : { price: '' };
    const next = { ...prev, ...payload.item, ticker: t, updated: today };
    if (i >= 0) d.watchlist[i] = next; else d.watchlist.push(next);
  } else if (action === 'deleteWatch') {
    d.watchlist = d.watchlist.filter(w => w.ticker !== payload.ticker);
  } else if (action === 'saveAnswers') {
    payload.answers.forEach(a => d.answers.push({ date: today, ticker: payload.ticker.toUpperCase(), ...a }));
  }
  store.set(DEMO, d);
  return d;
}

export function resetDemo() { store.del(DEMO); }
export { store };
