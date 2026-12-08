import * as api from './api.js';
import { DEFAULTS, SCENARIOS, prep, implied, fwd } from './dcf.js';
import { ART } from './art.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const view = $('#view');
const dlg = $('#dlg');

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => (v === '' || v === null || v === undefined ? NaN : Number(v));
const money = (v, d = 2) => (isFinite(num(v)) ? '$' + num(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const pct = (v, d = 1, sign = false) => (isFinite(num(v)) ? (sign && v > 0 ? '+' : '') + (num(v) * 100).toFixed(d) + '%' : '–');

let data = null;
let route = 'watch';

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2400);
}

function head(title, desc, actions = '', art = '') {
  const live = api.isLive();
  return `<div class="head"><div class="title"><div><h1>${title}</h1><p>${desc}</p></div>${ART[art] || ''}</div>
    <div class="actions">${actions}<span class="badge ${live ? 'live' : ''}" title="${live ? 'Reading and writing the Google Sheet' : 'Sample data kept in this browser. Connect the sheet in Settings.'}">${live ? 'Live sheet' : 'Demo data'}</span>
    <button class="btn sm" data-act="refresh" title="Reload from the sheet">Refresh</button></div></div>`;
}

async function refresh(quiet) {
  try {
    data = api.normalize(await api.load());
    if (!quiet) toast(api.isLive() ? 'Loaded from sheet' : 'Demo data');
  } catch (e) {
    const c = api.cached();
    data = api.normalize(c || (await api.load().catch(() => null)) || { watchlist: [], questions: [], answers: [], tools: [] });
    toast('Could not reach the sheet: ' + e.message + (c ? ' (showing last copy)' : ''));
  }
  render();
}

let saving = false;
async function mutate(action, payload, msg) {
  if (saving) return false;
  saving = true;
  try {
    data = api.normalize(await api.mutate(action, payload));
    if (msg) toast(msg);
    render();
    return true;
  } catch (e) {
    toast('Save failed: ' + e.message);
    return false;
  } finally {
    saving = false;
  }
}

/* ---------------- Watchlist ---------------- */

function statusClass(s) { return s === '매수 구간' ? 'solid' : s === '근접' ? 'dots' : ''; }

function gauge(w) {
  const p = num(w.price), b = num(w.buy), f = num(w.fair);
  if (!isFinite(p) || !isFinite(b) || !isFinite(f)) return '<span class="muted">–</span>';
  const lo = Math.min(p, b) * 0.85, hi = Math.max(p, f) * 1.08;
  const x = v => ((v - lo) / (hi - lo) * 100).toFixed(1) + '%';
  return `<div class="gauge" title="Buy ${money(b)} · Fair ${money(f)} · Price ${money(p)}">
    <div class="track"></div><div class="zone" style="left:0;width:${x(b)}"></div>
    <div class="tick" style="left:${x(b)}"></div><div class="tick fair" style="left:${x(f)}"></div>
    <div class="dot" style="left:${x(p)}"></div></div>`;
}

function renderWatch() {
  const ws = [...data.watchlist].sort((a, b) => (isFinite(num(a.gap)) ? num(a.gap) : 9) - (isFinite(num(b.gap)) ? num(b.gap) : 9));
  const cnt = s => ws.filter(w => w.status === s).length;
  const rows = ws.map(w => {
    const g = num(w.gap);
    const cls = !isFinite(g) ? 'muted' : g <= 0 ? 'solid' : g <= 0.1 ? '' : 'muted';
    return `<tr class="click" data-t="${esc(w.ticker)}">
      <td class="tk"><button type="button">${esc(w.ticker)}<small>${esc(w.name)}</small></button></td>
      <td class="n">${money(w.price)}</td>
      <td class="n hide-sm">${money(w.fair)}</td>
      <td class="n hide-sm">${pct(w.mos, 0)}</td>
      <td class="n">${money(w.buy)}</td>
      <td class="hide-sm">${gauge(w)}</td>
      <td class="n hide-sm"><span class="pct ${cls}">${isFinite(g) ? (g <= 0 ? pct(-g) + ' 아래' : pct(g) + ' 위') : '–'}</span></td>
      <td>${w.status ? `<span class="chip ${statusClass(w.status)}">${esc(w.status)}</span>` : ''}</td>
      <td class="hide-sm muted">${esc(w.updated)}</td></tr>`;
  }).join('');
  const sheet = api.settings.get().sheet;
  const open = sheet && /^https:\/\/docs\.google\.com\//.test(sheet) ? `<a class="btn sm" href="${esc(sheet)}" target="_blank" rel="noopener">Open sheet</a>` : '';
  view.innerHTML = head('Watchlist', 'Fair value, margin of safety and buy price for each stock you follow.', open + '<button class="btn primary sm" data-act="add">Add stock</button>', 'watch') + `
    <div class="tiles">
      <div class="card tile"><span>Tracked</span><b>${ws.length}</b></div>
      <div class="card tile ${cnt('매수 구간') ? 'solid' : ''}"><span>In buy zone</span><b>${cnt('매수 구간')}</b><small>price ≤ buy</small></div>
      <div class="card tile"><span>Within 10%</span><b>${cnt('근접')}</b></div>
      <div class="card tile"><span>Waiting</span><b>${cnt('대기')}</b></div>
    </div>
    <div class="card"><div class="tbl-wrap"><table>
      <thead><tr><th>Stock</th><th class="n">Price</th><th class="n hide-sm">Fair value</th><th class="n hide-sm">MoS</th><th class="n">Buy price</th>
      <th class="hide-sm">Price vs buy · fair</th><th class="n hide-sm">Distance</th><th>Status</th><th class="hide-sm">Updated</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="9" class="empty">${ART.empty}No stocks yet. Add one, or send a fair value from the DCF screen.</td></tr>`}</tbody>
    </table></div></div>
    <p class="foot">Buy price = fair value × (1 − margin of safety). Prices come from GOOGLEFINANCE and can lag up to 20 minutes. Gauge: dotted zone = buy zone, solid tick = buy price, dashed tick = fair value, dot = today.</p>`;
  $$('tr.click', view).forEach(tr => tr.onclick = () => editWatch(tr.dataset.t));
}

function editWatch(ticker) {
  const w = data.watchlist.find(x => x.ticker === ticker) || { ticker: '', name: '', symbol: '', fair: '', mos: 0.3, assumptions: '', thesis: '', kill: '' };
  const isNew = !ticker;
  dlg.innerHTML = `<form method="dialog">
    <header><h2>${isNew ? 'Add stock' : esc(w.ticker) + ' · ' + esc(w.name)}</h2><p>${isNew ? 'The sheet fills in the live price.' : 'Price ' + money(w.price) + ' · Buy price ' + money(w.buy)}</p></header>
    <div class="body">
      <div class="grid3">
        <label class="f">Ticker<input name="ticker" value="${esc(w.ticker)}" ${isNew ? 'required' : 'readonly'} autocomplete="off"></label>
        <label class="f">Name<input name="name" value="${esc(w.name)}"></label>
        <label class="f">Price code<input name="symbol" value="${esc(w.symbol)}" placeholder="NASDAQ:ADBE"></label>
      </div>
      <div class="grid2">
        <label class="f">Fair value ($)<input name="fair" type="number" step="0.01" value="${esc(w.fair)}" ${isNew ? '' : 'autofocus'}></label>
        <label class="f">Required margin of safety (%)<input name="mos" type="number" step="1" min="0" max="90" value="${isFinite(num(w.mos)) ? Math.round(num(w.mos) * 100) : 30}"></label>
      </div>
      <label class="f">Key assumptions<input name="assumptions" value="${esc(w.assumptions)}" placeholder="매출 10%, 순이익률 20%, P/FCF 18, 할인율 10%"></label>
      <label class="f">Why I would buy<textarea name="thesis">${esc(w.thesis)}</textarea></label>
      <label class="f">What would prove me wrong<textarea name="kill">${esc(w.kill)}</textarea></label>
    </div>
    <footer>${isNew ? '' : '<button type="button" class="btn danger" data-act="del">Delete</button><button type="button" class="btn" data-act="dcf">Open in DCF</button>'}
      <span class="spacer"></span><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" value="save">Save</button></footer>
  </form>`;
  dlg.showModal();
  const form = $('form', dlg);
  $('[data-act=close]', dlg).onclick = () => dlg.close();
  const del = $('[data-act=del]', dlg);
  if (del) del.onclick = async () => {
    if (del.dataset.armed) { if (await mutate('deleteWatch', { ticker: w.ticker }, w.ticker + ' removed')) dlg.close(); return; }
    del.dataset.armed = '1'; del.textContent = 'Click again to delete';
  };
  const toDcf = $('[data-act=dcf]', dlg);
  if (toDcf) toDcf.onclick = () => { dlg.close(); openDcf(w.ticker); };
  form.onsubmit = async ev => {
    ev.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    const t = fd.ticker.trim().toUpperCase();
    if (!t) return;
    if (isNew && data.watchlist.some(x => x.ticker === t)) { toast(t + ' is already on the list. Open its row to edit it.'); return; }
    const item = { ...fd, ticker: t, symbol: fd.symbol.trim() || t, fair: num(fd.fair), mos: num(fd.mos) / 100 };
    if (await mutate('upsertWatch', { item }, t + ' saved')) dlg.close();
  };
}

/* ---------------- DCF ---------------- */

const DCF_KEY = 'valuedesk.dcf';
const dcfStore = {
  get: () => api.store.get(DCF_KEY, { current: 'BE', byTicker: { BE: { ...DEFAULTS } }, scen: SCENARIOS }),
  set: v => api.store.set(DCF_KEY, v),
};

function openDcf(ticker) {
  const st = dcfStore.get();
  const w = data.watchlist.find(x => x.ticker === ticker);
  const saved = st.byTicker[ticker];
  const cur = saved || { ...DEFAULTS, ticker, price: '', shares: '', rev0: '', ni0: '', fcf0: '', cash: 0 };
  if (!saved && w && isFinite(num(w.mos))) cur.mos = Math.round(num(w.mos) * 100);
  st.byTicker[ticker] = cur;
  st.current = ticker;
  dcfStore.set(st);
  location.hash = '#dcf';
}

const FIELDS = {
  company: [
    ['ticker', 'Ticker', 'text'], ['price', 'Price ($)', 'number'], ['shares', 'Shares (M)', 'number'],
    ['rev0', 'TTM revenue ($M)', 'number'], ['ni0', 'TTM net income ($M)', 'number'], ['fcf0', 'TTM free cash flow ($M)', 'number'],
    ['cash', 'Net cash ($M)', 'number', 'Negative = net debt'],
  ],
  model: [
    ['n', 'Years', 'number'], ['mN', 'Net margin in year N (%)', 'number'], ['cN', 'FCF / net income in year N (%)', 'number'],
    ['dil', 'Share dilution per year (%)', 'number'],
  ],
  exit: [['mult', 'Exit multiple (x)', 'number'], ['r', 'Discount rate (%)', 'number', '10y Treasury + ~4–5%']],
  view: [['myG', 'My revenue growth (%/yr)', 'number'], ['mos', 'Margin of safety (%)', 'number']],
};

function field([k, label, type, hint], v) {
  return `<label class="f">${label}${hint ? ` <span class="hint">${hint}</span>` : ''}<input name="${k}" type="${type}" step="any" value="${esc(v[k])}"${k === 'ticker' ? ' list="tickers" autocomplete="off"' : ''}></label>`;
}

function seg(name, opts, val) {
  return `<div class="seg" data-seg="${name}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${v === val ? 'on' : ''}">${l}</button>`).join('')}</div>`;
}

function renderDcf() {
  const st = dcfStore.get();
  const v = st.byTicker[st.current] || { ...DEFAULTS };
  const w = data.watchlist.find(x => x.ticker === st.current);
  if (w && isFinite(num(w.price))) v.price = num(w.price);
  view.innerHTML = head('DCF', 'Read the growth priced in today, then value the stock on your own growth view.',
    `<button class="btn primary sm" data-act="send">Send fair value to Watchlist</button>`, 'dcf') + `
    <div class="dcf">
      <form class="card pad inputs" autocomplete="off">
        <datalist id="tickers">${data.watchlist.map(w => `<option value="${esc(w.ticker)}">`).join('')}${Object.keys(st.byTicker).map(t => `<option value="${esc(t)}">`).join('')}</datalist>
        <fieldset class="fs"><legend>Company</legend><div class="grid2">${FIELDS.company.map(f => field(f, v)).join('')}</div></fieldset>
        <fieldset class="fs"><legend>Model</legend>
          <div class="row" style="margin-bottom:10px">${seg('path', [['fade', 'Fading growth'], ['const', 'Constant growth']], v.path)}</div>
          <div class="grid2">${FIELDS.model.map(f => field(f, v)).join('')}</div>
          <label class="check-inline mt"><input type="checkbox" name="interim" ${v.interim ? 'checked' : ''}> Count free cash flow during the years</label>
        </fieldset>
        <fieldset class="fs"><legend>Exit and discount rate</legend>
          <div class="row" style="margin-bottom:10px">${seg('method', [['pfcf', 'P/FCF'], ['pe', 'P/E']], v.method)}</div>
          <div class="grid2">${FIELDS.exit.map(f => field(f, v)).join('')}</div>
        </fieldset>
        <fieldset class="fs" style="margin:0"><legend>Your view</legend><div class="grid2">${FIELDS.view.map(f => field(f, v)).join('')}</div></fieldset>
      </form>
      <div class="results" id="dcf-out"></div>
    </div>`;
  const form = $('form', view);
  const read = () => {
    const o = { ...v };
    $$('input', form).forEach(i => {
      if (i.type === 'checkbox') o[i.name] = i.checked;
      else if (i.name === 'ticker') o.ticker = dcfStore.get().current;
      else o[i.name] = i.value === '' ? '' : Number(i.value);
    });
    $$('[data-seg]', form).forEach(s => { o[s.dataset.seg] = $('.on', s).dataset.v; });
    return o;
  };
  const save = o => { const s = dcfStore.get(); s.byTicker[s.current] = o; dcfStore.set(s); };
  form.oninput = () => { const o = read(); save(o); drawDcf(o); };
  $('[name=ticker]', form).onchange = e => {
    // Switching ticker loads that stock's saved inputs, or starts a blank model for it.
    const t = e.target.value.trim().toUpperCase();
    if (!t || t === dcfStore.get().current) return;
    openDcf(t);
    renderDcf();
  };
  $$('[data-seg] button', form).forEach(b => b.onclick = () => {
    $$('button', b.parentElement).forEach(x => x.classList.toggle('on', x === b));
    form.oninput();
  });
  $('[data-act=send]', view).onclick = () => sendFair(read());
  drawDcf(v);
}

function lastDcf() { return lastDcf.v; }

function drawDcf(v) {
  const out = $('#dcf-out');
  const need = ['price', 'shares', 'rev0', 'ni0', 'fcf0', 'n', 'mN', 'cN', 'mult', 'r'];
  const missing = need.filter(k => !isFinite(num(v[k])));
  if (missing.length || num(v.rev0) <= 0 || num(v.shares) <= 0) {
    lastDcf.v = null;
    out.innerHTML = `<div class="card empty">${ART.empty}Fill in price, shares, TTM revenue, net income and free cash flow.<br>
      <span class="muted" style="font-size:15px">Free source: stockanalysis.com → Financials (TTM). Free cash flow = operating cash flow − capex.</span></div>`;
    return;
  }
  const i = { ...v, price: num(v.price), dil: num(v.dil) || 0, cash: num(v.cash) || 0 };
  const p = prep(i);
  const imp = implied(p);
  const mine = fwd(p, num(v.myG));
  const mos = (num(v.mos) || 0) / 100;
  const fair = mine ? mine.v : NaN;
  const buy = fair * (1 - mos);
  lastDcf.v = { v, fair, buy, mos };
  const st = dcfStore.get();
  const scen = st.scen || SCENARIOS;
  const sc = scen.map(s => ({ ...s, res: fwd(p, s.g, s.m, s.x) }));

  const pathName = v.path === 'fade' ? '점점 느려지는' : '일정한';
  const exitName = v.method === 'pe' ? `P/E ${v.mult}배` : `P/FCF ${v.mult}배`;
  const sentence = imp
    ? `현재가 ${money(p.price)}는 앞으로 ${p.N}년 동안 매출이 연평균 <b>${pct(imp.revCagr)}</b>(${pathName} 성장) 늘고, ${p.N}년 뒤 순이익률 ${v.mN}%, ${exitName}, 할인율 ${v.r}%를 가정할 때와 같은 값입니다.`
    : '이 조건으로는 현재가를 설명하는 성장률을 찾지 못했습니다. 이익률·배수·할인율을 확인하세요.';

  const gs = [-10, -5, 0, 5, 10].map(d => num(v.myG) + d);
  const rs = [-2, -1, 0, 1, 2].map(d => num(v.r) + d).filter(r => r > 0);
  const sens = `<table class="sens"><thead><tr><th class="rowh">Growth \\ Rate</th>${rs.map(r => `<th>${r}%</th>`).join('')}</tr></thead><tbody>${
    gs.map(g => `<tr><th class="rowh">${g}%</th>${rs.map(r => {
      const res = fwd(p, g, NaN, NaN, r);
      const val = res ? res.v : NaN;
      const cls = !isFinite(val) ? '' : val * (1 - mos) >= p.price ? 'lo' : val >= p.price ? 'mid' : 'hi';
      const me = g === num(v.myG) && r === num(v.r) ? ' me' : '';
      return `<td class="${cls}${me}">${isFinite(val) ? money(val, 0) : '–'}</td>`;
    }).join('')}</tr>`).join('')}</tbody></table>`;

  out.innerHTML = `
    <div class="kpis">
      <div class="card kpi"><span>Growth priced in</span><b>${imp ? pct(imp.revCagr) : '–'}</b><small>revenue CAGR, ${p.N} years</small></div>
      <div class="card kpi"><span>FCF per share growth priced in</span><b>${imp ? pct(imp.fcfCagr) : '–'}</b><small>CAGR, ${p.N} years</small></div>
      <div class="card kpi hl"><span>Fair value at ${esc(v.myG)}% growth</span><b>${money(fair)}</b><small>${isFinite(fair) ? 'price is ' + pct(p.price / fair - 1, 1, true) + ' vs fair' : 'check inputs'}</small></div>
      <div class="card kpi"><span>Buy price (MoS ${esc(v.mos)}%)</span><b>${money(buy)}</b><small>${isFinite(buy) ? (p.price <= buy ? 'price is in the buy zone' : 'price must fall ' + pct(1 - buy / p.price)) : ''}</small></div>
    </div>
    <div class="card"><h2>What the price assumes</h2><p class="explain" style="padding-top:6px">${sentence}</p>
      <div class="chart" style="padding:0 8px">${chart(p, imp, mine)}</div>
      <div class="legend"><span><i class="dash"></i>Priced in</span><span><i></i>My growth (${esc(v.myG)}%)</span><span>Revenue, $B</span></div>
    </div>
    <div class="card"><h2>Scenarios</h2><p class="sub">Edit growth, margin and multiple for each case. Discount rate ${esc(v.r)}%.</p>
      <div class="tbl-wrap pad"><table class="scen"><thead><tr><th>Case</th><th class="n">Growth %</th><th class="n">Net margin %</th><th class="n">Multiple</th><th class="n">Fair value</th><th class="n">Price vs fair</th><th class="n">Buy price</th></tr></thead>
      <tbody>${sc.map((s, k) => `<tr><td><b>${s.name}</b></td>
        <td class="n"><input type="number" step="any" data-k="${k}" data-f="g" value="${s.g}"></td>
        <td class="n"><input type="number" step="any" data-k="${k}" data-f="m" value="${s.m}"></td>
        <td class="n"><input type="number" step="any" data-k="${k}" data-f="x" value="${s.x}"></td>
        <td class="n">${s.res ? money(s.res.v) : '–'}</td>
        <td class="n">${s.res ? pct(p.price / s.res.v - 1, 1, true) : '–'}</td>
        <td class="n">${s.res ? money(s.res.v * (1 - mos)) : '–'}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="card"><h2>Sensitivity: fair value by growth and discount rate</h2>
      <p class="sub">Solid: margin of safety met at today's price. Dashed: above today's price but inside the margin. Boxed: your current inputs.</p>
      <div class="tbl-wrap pad">${sens}</div></div>`;

  $$('.scen input', out).forEach(inp => inp.onchange = () => {
    const s = dcfStore.get();
    s.scen = (s.scen || SCENARIOS).map((x, k) => (k === Number(inp.dataset.k) ? { ...x, [inp.dataset.f]: Number(inp.value) } : x));
    dcfStore.set(s);
    drawDcf(v);
  });
}

function chart(p, imp, mine) {
  const W = 640, H = 200, L = 44, R = 12, T = 12, B = 24;
  const series = [];
  const toSeries = s => [p.rps * p.shares, ...s.rows.map((r, t) => r.rev * p.shares * (1 + p.D) ** (t + 1))].map(x => x / 1000);
  if (imp) series.push({ pts: toSeries(imp.s), dash: true });
  if (mine) series.push({ pts: toSeries(mine.s), area: true });
  if (!series.length) return '';
  const max = Math.max(...series.flatMap(s => s.pts)) * 1.08;
  const xs = t => L + (W - L - R) * t / p.N, ys = v => T + (H - T - B) * (1 - v / max);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => max * f);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Revenue path">
    ${ticks.map(v => `<line class="ax" x1="${L}" x2="${W - R}" y1="${ys(v)}" y2="${ys(v)}"/><text x="${L - 6}" y="${ys(v) + 4}" text-anchor="end">${v === 0 ? '0' : v >= 10 ? v.toFixed(0) : v.toFixed(1)}</text>`).join('')}
    ${Array.from({ length: p.N + 1 }, (_, t) => (t % (p.N > 10 ? 2 : 1) === 0 ? `<text x="${xs(t)}" y="${H - 6}" text-anchor="middle">${t === 0 ? 'Now' : 'Y' + t}</text>` : '')).join('')}
    ${series.filter(s => s.area).map(s => `<polygon fill="url(#dots)" opacity=".55" points="${xs(0)},${ys(0)} ${s.pts.map((v, t) => xs(t) + ',' + ys(v)).join(' ')} ${xs(p.N)},${ys(0)}"/>`).join('')}
    <line x1="${L}" x2="${W - R}" y1="${ys(0)}" y2="${ys(0)}" stroke="var(--ink)" stroke-width="2"/>
    ${series.map(s => `<polyline fill="none" stroke="var(--ink)" stroke-width="${s.dash ? 2.4 : 3.2}" ${s.dash ? 'stroke-dasharray="7 6"' : ''} stroke-linecap="round" stroke-linejoin="round" points="${s.pts.map((v, t) => xs(t) + ',' + ys(v)).join(' ')}"/>`).join('')}
    ${series.map(s => `<circle cx="${xs(p.N)}" cy="${ys(s.pts[p.N])}" r="${s.dash ? 4 : 5.5}" fill="${s.dash ? 'var(--paper-2)' : 'var(--ink)'}" stroke="var(--ink)" stroke-width="2.4"/>`).join('')}
  </svg>`;
}

async function sendFair(v) {
  const r = lastDcf();
  if (!r || !isFinite(r.fair) || !v.ticker) { toast('Fill in the inputs first'); return; }
  const w = data.watchlist.find(x => x.ticker === v.ticker) || {};
  const assumptions = `매출 ${v.myG}%${v.path === 'fade' ? ' (점감)' : ''}, 순이익률 ${v.mN}%, ${v.method === 'pe' ? 'P/E' : 'P/FCF'} ${v.mult}, 할인율 ${v.r}%, ${v.n}년`;
  const item = { ...w, ticker: v.ticker, symbol: w.symbol || v.ticker, fair: Math.round(r.fair * 100) / 100, mos: r.mos, assumptions };
  ['price', 'buy', 'gap', 'status', 'updated'].forEach(k => delete item[k]);
  if (await mutate('upsertWatch', { item }, `${v.ticker} fair value ${money(r.fair)} saved`)) location.hash = '#watch';
}

/* ---------------- Checklist ---------------- */

const CK_KEY = 'valuedesk.check';
const ckStore = { get: () => api.store.get(CK_KEY, { ticker: '', a: {} }), set: v => api.store.set(CK_KEY, v) };
const qScore = (q, idx) => (q.options.length > 1 ? idx / (q.options.length - 1) : 0);
const sClass = s => (s <= 0 ? 's0' : s >= 1 ? 's2' : 's1');

function renderCheck() {
  const ck = ckStore.get();
  const qs = data.questions;
  const areas = [...new Set(qs.map(q => q.area))];
  view.innerHTML = head('Checklist', 'Answer 23 questions before you buy. Left options are negative, right are positive.',
    '<button class="btn sm" data-act="clear">Clear</button><button class="btn primary sm" data-act="save">Save answers</button>', 'check') + `
    <div class="check-layout">
      <div class="card">${areas.map(a => `<div><h2 class="section-title" style="padding-bottom:2px">${esc(a)}</h2>${qs.filter(q => q.area === a).map(q => {
        const cur = ck.a[q.no] || {};
        return `<div class="q" data-no="${q.no}">
          <div class="qt"><span class="no">${q.no}</span><span>${esc(q.text)}</span></div>
          <div class="src">${esc(q.source)}</div>
          <div class="opts">${q.options.map((o, i) => `<button type="button" class="opt ${cur.answer === i ? 'on' : ''} ${sClass(qScore(q, i))}" data-i="${i}">${esc(o)}</button>`).join('')}</div>
          ${q.note ? `<div class="note">${esc(q.note)}</div>` : ''}
          <div class="memo"><input placeholder="Memo (optional)" value="${esc(cur.memo || '')}" data-memo></div>
        </div>`;
      }).join('')}</div>`).join('')}</div>
      <div class="check-side">
        <div class="card pad"><label class="f">Stock<input id="ck-ticker" list="ck-tickers" value="${esc(ck.ticker)}" placeholder="Ticker"></label>
          <datalist id="ck-tickers">${data.watchlist.map(w => `<option value="${esc(w.ticker)}">${esc(w.name)}</option>`).join('')}</datalist>
          <div class="mt" id="ck-score"></div></div>
        <div class="card pad"><div style="font-weight:700;font-size:22px;margin-bottom:4px">Saved checks</div><ul class="hist" id="ck-hist"></ul></div>
      </div>
    </div>`;
  const upd = () => {
    const c = ckStore.get();
    const answered = qs.filter(q => c.a[q.no] && Number.isInteger(c.a[q.no].answer));
    const sc = list => (list.length ? list.reduce((s, q) => s + qScore(q, c.a[q.no].answer), 0) / list.length : NaN);
    const total = sc(answered);
    $('#ck-score').innerHTML = `<div class="muted">Score · ${answered.length}/${qs.length} answered</div>
      <div class="score-big">${isFinite(total) ? Math.round(total * 100) : '–'}<small> / 100</small></div>
      <div class="mt">${areas.map(a => { const l = answered.filter(q => q.area === a); const s = sc(l);
        return `<div class="area-row"><span>${esc(a)}</span><div class="bar"><i style="width:${isFinite(s) ? s * 100 : 0}%"></i></div><span class="muted" style="text-align:right">${isFinite(s) ? Math.round(s * 100) : '–'}</span></div>`; }).join('')}</div>
      <p class="muted" style="font-size:15px;margin:10px 0 0">The score only summarises your answers. It is not a buy signal.</p>`;
  };
  $$('.q', view).forEach(el => {
    const no = Number(el.dataset.no);
    $$('.opt', el).forEach(b => b.onclick = () => {
      const c = ckStore.get();
      const i = Number(b.dataset.i);
      const prev = c.a[no] || {};
      c.a[no] = { ...prev, answer: prev.answer === i ? undefined : i };
      ckStore.set(c);
      $$('.opt', el).forEach(x => x.classList.toggle('on', Number(x.dataset.i) === c.a[no].answer));
      upd();
    });
    $('[data-memo]', el).oninput = e => { const c = ckStore.get(); c.a[no] = { ...(c.a[no] || {}), memo: e.target.value }; ckStore.set(c); };
  });
  $('#ck-ticker').oninput = e => { const c = ckStore.get(); c.ticker = e.target.value.trim().toUpperCase(); ckStore.set(c); };
  $('[data-act=clear]', view).onclick = () => { ckStore.set({ ticker: ckStore.get().ticker, a: {} }); renderCheck(); };
  $('[data-act=save]', view).onclick = async () => {
    const c = ckStore.get();
    if (!c.ticker) { toast('Enter a ticker first'); $('#ck-ticker').focus(); return; }
    const answers = qs.filter(q => c.a[q.no] && Number.isInteger(c.a[q.no].answer)).map(q => ({
      no: q.no, answer: q.options[c.a[q.no].answer], score: Math.round(qScore(q, c.a[q.no].answer) * 100) / 100, memo: c.a[q.no].memo || '',
    }));
    if (!answers.length) { toast('Answer at least one question'); return; }
    await mutate('saveAnswers', { ticker: c.ticker, answers }, `${answers.length} answers saved for ${c.ticker}`);
  };
  // History: one entry per date + ticker. Rows are append-only, so a later answer to the same question replaces the earlier one.
  const byKey = {};
  (data.answers || []).forEach(a => { const k = a.date + '|' + a.ticker; (byKey[k] = byKey[k] || {})[a.no] = a; });
  const groups = Object.fromEntries(Object.entries(byKey).map(([k, byNo]) => [k, Object.values(byNo)]));
  const keys = Object.keys(groups).sort().reverse();
  $('#ck-hist').innerHTML = keys.length ? keys.slice(0, 12).map(k => {
    const [d, t] = k.split('|'); const g = groups[k];
    const s = g.reduce((x, a) => x + (Number(a.score) || 0), 0) / g.length;
    return `<li data-k="${esc(k)}"><button type="button"><span><b>${esc(t)}</b> <span class="muted">${esc(d)}</span></span><span>${Math.round(s * 100)} · ${g.length}q</span></button></li>`;
  }).join('') : '<li class="muted" style="cursor:default">None yet</li>';
  $$('#ck-hist li[data-k]').forEach(li => li.onclick = () => {
    const g = groups[li.dataset.k];
    const a = {};
    g.forEach(r => {
      const q = qs.find(x => x.no === Number(r.no));
      if (!q) return;
      const i = typeof r.answer === 'number' ? r.answer : q.options.indexOf(String(r.answer));
      a[q.no] = { answer: i >= 0 ? i : undefined, memo: r.memo || '' };
    });
    ckStore.set({ ticker: g[0].ticker, a });
    renderCheck();
    toast('Loaded ' + li.dataset.k.replace('|', ' · '));
  });
  upd();
}

/* ---------------- Tools ---------------- */

let toolFilter = 'all';
function renderTools() {
  const ts = data.tools || [];
  const c = f => ts.filter(f).length;
  const f = toolFilter;
  const shown = ts.filter(t => f === 'all' || t.need === f);
  const stages = [...new Set(shown.map(t => t.stage))];
  const needCls = n => (n === '필수' ? 'solid' : n === '판단 중' ? 'dash' : '');
  const diffCls = d => (d === '어려움' ? 'dots' : d === '대체 완료' ? 'dash' : '');
  view.innerHTML = head('Tool map', 'Each Valley feature, whether you need it, and the free tool that replaces it.', '', 'tools') + `
    <div class="tiles">
      <div class="card tile"><span>Must-have features</span><b>${c(t => t.need === '필수')}</b></div>
      <div class="card tile"><span>Must-have, hard to replace</span><b>${c(t => t.need === '필수' && t.difficulty === '어려움')}</b></div>
      <div class="card tile solid"><span>Replaced by this app</span><b>${c(t => t.difficulty === '대체 완료')}</b></div>
      <div class="card tile"><span>Still deciding</span><b>${c(t => t.need === '판단 중')}</b></div>
    </div>
    <div class="filters">${[['all', 'All'], ['필수', '필수'], ['선택', '선택'], ['불필요', '불필요'], ['판단 중', '판단 중']].map(([k, l]) =>
      `<button class="btn sm ${f === k ? 'primary' : ''}" data-f="${esc(k)}">${l}</button>`).join('')}</div>
    ${stages.map(s => `<div class="stage"><h2>${esc(s)}</h2><div class="card">${shown.filter(t => t.stage === s).map(t => `
      <div class="tool ${t.need === '필수' && t.difficulty === '어려움' ? 'hot' : ''}">
        <div class="fn">${esc(t.feature)}<small>${esc(t.does)}</small></div>
        <div class="alt">${esc(t.alt)}${t.memo ? `<small>${esc(t.memo)}</small>` : ''}</div>
        <div><span class="chip ${needCls(t.need)}">${esc(t.need)}</span> <span class="chip ${diffCls(t.difficulty)}">${t.difficulty === '대체 완료' ? '✓ ' : ''}${esc(t.difficulty)}</span></div>
        <div class="lk">${t.url ? `<a href="${esc(t.url)}"${t.url.startsWith('#') ? '' : ' target="_blank" rel="noopener"'}>${esc(t.linkLabel || 'Open')}</a>` : ''}</div>
      </div>`).join('')}</div></div>`).join('')}
    <p class="foot">Dotted rows marked ! are must-have and hard to replace. Edit need and difficulty in the sheet's 「Valley 기능 대체」 tab.</p>`;
  $$('[data-f]', view).forEach(b => b.onclick = () => { toolFilter = b.dataset.f; renderTools(); });
}

/* ---------------- Settings ---------------- */

function renderSettings() {
  const s = api.settings.get();
  view.innerHTML = head('Settings', 'Connect the app to your Google Sheet through an Apps Script web app.', '', 'settings') + `
    <div class="card pad" style="max-width:640px">
      <form id="set-form" class="body" style="display:grid;gap:12px" autocomplete="off">
        <label class="f">Apps Script web app URL<input name="url" value="${esc(s.url)}" placeholder="https://script.google.com/macros/s/…/exec"></label>
        <label class="f">Token <span class="hint">the TOKEN value in Script Properties</span>
          <div class="row" style="flex-wrap:nowrap"><input name="token" type="password" value="${esc(s.token)}"><button type="button" class="btn" data-act="gen" title="Make a random token and copy it">Generate</button></div></label>
        <label class="f">Sheet link <span class="hint">optional, shown on the Watchlist</span><input name="sheet" value="${esc(s.sheet || '')}" placeholder="https://docs.google.com/spreadsheets/d/…"></label>
        <div class="row"><button class="btn primary">Test and save</button>
          ${s.url ? '<button type="button" class="btn danger" data-act="disconnect">Disconnect</button>' : ''}
          <span class="spacer"></span><button type="button" class="btn" data-act="reset">Reset demo data</button></div>
      </form>
      <div class="note-box mt">The URL and token stay in this browser only (localStorage). They are never committed to the repository. Anyone with both can read and write the sheet, so do not share them.</div>
      <ol class="steps mt">
        <li>Open the sheet → Extensions → Apps Script, paste <code>apps-script/Code.gs</code>.</li>
        <li>Press Generate here, then in Project Settings → Script Properties add <code>TOKEN</code> and paste the value.</li>
        <li>Deploy → New deployment → Web app. Execute as: Me. Who has access: Anyone.</li>
        <li>Paste the /exec URL and the token here.</li>
      </ol>
    </div>`;
  const form = $('#set-form');
  form.onsubmit = async e => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    const url = fd.url.trim(), token = fd.token.trim();
    if (!/^https:\/\/script\.google\.com\/(macros|a\/macros\/[^/]+)\/s\/[^/]+\/exec$/.test(url)) { toast('URL should look like https://script.google.com/macros/s/…/exec'); return; }
    const submit = $('.btn.primary', form);
    submit.disabled = true;
    try {
      toast('Testing…');
      await api.testConnection(url, token);
      api.settings.set({ url, token, sheet: fd.sheet.trim() });
      await refresh(true);
      toast('Connected to the sheet');
      location.hash = '#watch';
    } catch (err) { toast('Connection failed: ' + err.message); }
    finally { submit.disabled = false; }
  };
  // Random 48-character token made in this browser; copied so it can be pasted into Script Properties.
  $('[data-act=gen]').onclick = async () => {
    const t = [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');
    const inp = $('[name=token]', form);
    inp.value = t;
    inp.type = 'text';
    try { await navigator.clipboard.writeText(t); toast('Token copied. Paste it as TOKEN in Script Properties, then Test and save.'); }
    catch { inp.select(); toast('Token made. Copy it (Cmd+C) and paste it as TOKEN in Script Properties.'); }
  };
  const dc = $('[data-act=disconnect]');
  if (dc) dc.onclick = async () => { api.settings.clear(); await refresh(true); toast('Disconnected. Showing demo data.'); };
  $('[data-act=reset]').onclick = async () => { api.resetDemo(); await refresh(true); toast('Demo data reset'); };
}

/* ---------------- Router ---------------- */

const ROUTES = { watch: renderWatch, dcf: renderDcf, check: renderCheck, tools: renderTools, settings: renderSettings };

function render() {
  if (!data) return;
  $$('.rail a[data-route]').forEach(a => a.classList.toggle('on', a.dataset.route === route));
  (ROUTES[route] || renderWatch)();
}

// Screens re-render themselves, so header buttons are handled here instead of bound per render.
view.addEventListener('click', e => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'refresh') refresh();
  else if (act === 'add') editWatch('');
});

window.addEventListener('hashchange', () => {
  route = location.hash.slice(1) || 'watch';
  render();
  view.focus({ preventScroll: true });
  window.scrollTo(0, 0);
});
route = location.hash.slice(1) || 'watch';
const c = api.isLive() && api.cached();
if (c) { data = api.normalize(c); render(); }
refresh(true);
