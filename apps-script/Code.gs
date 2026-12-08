/**
 * Value Desk API (Google Apps Script)
 *
 * Bind this script to the "Value Desk" spreadsheet, set the TOKEN script property,
 * and deploy as a web app (Execute as: Me, Who has access: Anyone).
 * The web app reads and writes only this spreadsheet.
 */

const SHEETS = {
  watch: '관심종목',
  questions: '점검 문항',
  answers: '점검 기록',
  tools: 'Valley 기능 대체',
};

const WATCH_COLS = ['ticker', 'name', 'symbol', 'price', 'fair', 'mos', 'buy', 'gap', 'status', 'assumptions', 'thesis', 'kill', 'updated'];

// GET only reports that the API is up. Data is read with POST {action:'all'} so the token never sits in a URL.
function doGet() {
  return handle_(() => ({ service: 'value-desk', version: 1 }));
}

function doPost(e) {
  return handle_(() => {
    const body = JSON.parse(e.postData.contents || '{}');
    checkToken_(body.token);
    if (body.action === 'all') return readAll_();
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      if (body.action === 'upsertWatch') upsertWatch_(body.item);
      else if (body.action === 'deleteWatch') deleteWatch_(body.ticker);
      else if (body.action === 'saveAnswers') saveAnswers_(body.ticker, body.answers || []);
      else throw new Error('Unknown action');
    } finally {
      lock.releaseLock();
    }
    SpreadsheetApp.flush();
    return readAll_();
  });
}

function handle_(fn) {
  let out;
  try {
    out = { ok: true, data: fn() };
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function checkToken_(token) {
  const expected = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!expected) throw new Error('TOKEN script property is not set');
  if (token !== expected) throw new Error('Unauthorized');
}

function sheet_(key) {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEETS[key]);
  if (!sh) throw new Error('Missing sheet: ' + SHEETS[key]);
  return sh;
}

function readAll_() {
  return { watchlist: readWatch_(), questions: readQuestions_(), answers: readAnswers_(), tools: readTools_(), at: new Date().toISOString() };
}

function readWatch_() {
  const sh = sheet_('watch');
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  const vals = sh.getRange(2, 1, n, WATCH_COLS.length).getValues();
  return vals.filter(r => r[0] !== '').map(r => {
    const o = {};
    WATCH_COLS.forEach((k, i) => { o[k] = r[i] instanceof Date ? Utilities.formatDate(r[i], 'Asia/Seoul', 'yyyy-MM-dd') : r[i]; });
    return o;
  });
}

function rowFormulas_(r) {
  return [
    '=IFERROR(GOOGLEFINANCE(C' + r + ',"price"),"")',
    null, null,
    '=IF(E' + r + '="","",E' + r + '*(1-F' + r + '))',
    '=IF(OR(D' + r + '="",G' + r + '=""),"",D' + r + '/G' + r + '-1)',
    '=IF(H' + r + '="","",IF(H' + r + '<=0,"매수 구간",IF(H' + r + '<=0.1,"근접","대기")))',
  ];
}

function upsertWatch_(item) {
  if (!item || !item.ticker) throw new Error('ticker is required');
  const sh = sheet_('watch');
  const ticker = String(item.ticker).trim().toUpperCase();
  const last = sh.getLastRow();
  const tickers = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0]).toUpperCase()) : [];
  const found = tickers.indexOf(ticker);
  const r = found === -1 ? last + 1 : found + 2;
  // Keep existing values for any field the request leaves out.
  const prev = found === -1 ? [] : sh.getRange(r, 1, 1, WATCH_COLS.length).getValues()[0];
  const pick = (key, idx, fallback) => (item[key] !== undefined ? item[key] : (prev[idx] !== undefined ? prev[idx] : fallback));
  const today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  sh.getRange(r, 1, 1, 3).setValues([[ticker, pick('name', 1, ''), pick('symbol', 2, ticker) || ticker]]);
  const f = rowFormulas_(r);
  sh.getRange(r, 4).setFormula(f[0]);
  sh.getRange(r, 5, 1, 2).setValues([[num_(pick('fair', 4, '')), num_(pick('mos', 5, 0.3))]]);
  sh.getRange(r, 7).setFormula(f[3]);
  sh.getRange(r, 8).setFormula(f[4]);
  sh.getRange(r, 9).setFormula(f[5]);
  sh.getRange(r, 10, 1, 4).setValues([[pick('assumptions', 9, ''), pick('thesis', 10, ''), pick('kill', 11, ''), "'" + today]]);
}

function deleteWatch_(ticker) {
  const sh = sheet_('watch');
  const last = sh.getLastRow();
  if (last < 2) return;
  const tickers = sh.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0]).toUpperCase());
  const i = tickers.indexOf(String(ticker).toUpperCase());
  if (i !== -1) sh.deleteRow(i + 2);
}

function num_(v) {
  if (v === '' || v === null || v === undefined) return '';
  const n = Number(v);
  return isFinite(n) ? n : '';
}

function readQuestions_() {
  const sh = sheet_('questions');
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 6).getValues().filter(r => r[0] !== '').map(r => ({
    no: Number(r[0]), area: r[1], text: r[2], options: String(r[3]).split('|').map(s => s.trim()), source: r[4], note: r[5],
  }));
}

function readAnswers_() {
  const sh = sheet_('answers');
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 6).getDisplayValues().map(r => ({
    date: r[0], ticker: r[1], no: Number(r[2]), answer: r[3], score: Number(r[4]), memo: r[5],
  }));
}

function saveAnswers_(ticker, answers) {
  if (!ticker) throw new Error('ticker is required');
  const sh = sheet_('answers');
  const today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  const rows = answers.filter(a => a && a.no).map(a => ["'" + today, String(ticker).toUpperCase(), a.no, a.answer, a.score, a.memo || '']);
  if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, 6).setValues(rows);
}

function readTools_() {
  const sh = sheet_('tools');
  const last = sh.getLastRow();
  if (last < 9) return [];
  const rng = sh.getRange(9, 1, last - 8, 8);
  const vals = rng.getDisplayValues();
  const formulas = rng.getFormulas();
  let stage = '';
  return vals.map((r, i) => {
    if (r[0]) stage = r[0];
    const m = String(formulas[i][6]).match(/HYPERLINK\("([^"]+)"/i);
    return { stage, feature: r[1], does: r[2], need: r[3], alt: r[4], difficulty: r[5], linkLabel: r[6], url: m ? m[1] : '', memo: r[7] };
  }).filter(t => t.feature);
}
