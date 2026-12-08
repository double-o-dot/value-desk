// DCF math shared by the DCF screen and the watchlist.
// Revenue per share grows for N years (constant or fading growth), net margin and FCF conversion
// move linearly from today to the targets, and the exit value is a multiple of year-N FCF or earnings.

export const DEFAULTS = {
  ticker: 'BE', price: 215.53, shares: 307.8, rev0: 3829.9, ni0: 518.3, fcf0: 436.7, cash: 10,
  n: 10, path: 'fade', mN: 18, cN: 85, method: 'pfcf', mult: 25, r: 12, dil: 1, interim: true,
  myG: 20, mos: 30,
};

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export function prep(i) {
  const p = { ...i };
  p.R = i.r / 100; p.MN = i.mN / 100; p.CN = i.cN / 100; p.D = i.dil / 100; p.N = Math.max(1, Math.round(i.n));
  p.rps = i.rev0 / i.shares;
  p.m0 = i.ni0 / i.rev0;
  p.c0 = i.ni0 > 0 ? clamp(i.fcf0 / i.ni0, 0, 2) : p.CN;
  p.fps = i.fcf0 / i.shares;
  p.eps = i.ni0 / i.shares;
  p.cps = i.cash / i.shares;
  return p;
}

// Per-share simulation for a given annual revenue-per-share growth g.
export function sim(p, g) {
  let rev = p.rps, pv = 0;
  const rows = [];
  for (let t = 1; t <= p.N; t++) {
    const gt = p.path === 'fade' && p.N > 1 ? g * (1 - (2 / 3) * (t - 1) / (p.N - 1)) : g;
    rev *= 1 + gt;
    const m = p.m0 + (p.MN - p.m0) * t / p.N;
    const c = p.c0 + (p.CN - p.c0) * t / p.N;
    const ni = rev * m, f = ni * c;
    if (p.interim) pv += f / (1 + p.R) ** t;
    rows.push({ t, g: gt, rev, ni, f, m });
  }
  const L = rows[rows.length - 1];
  const X = p.method === 'pe' ? L.ni : L.f;
  const tv = p.mult * X / (1 + p.R) ** p.N;
  return { v: pv + tv + p.cps, pv, tv, rows, L };
}

export function bis(fn, target, lo = -0.6, hi = 3) {
  let flo = fn(lo) - target, fhi = fn(hi) - target;
  if (!isFinite(flo) || !isFinite(fhi) || flo * fhi > 0) return NaN;
  for (let k = 0; k < 80; k++) {
    const mid = (lo + hi) / 2, fm = fn(mid) - target;
    if (!isFinite(fm)) return NaN;
    if (flo * fm <= 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
  }
  return (lo + hi) / 2;
}

const cagr = (a, b, n) => (a > 0 && b > 0 ? (b / a) ** (1 / n) - 1 : NaN);
export const revC = (p, g) => cagr(p.rps, sim(p, g).L.rev, p.N);
export const fcfC = (p, g) => cagr(p.fps, sim(p, g).L.f, p.N);
const gForRev = (p, x) => bis(g => revC(p, g), x);

// Reverse DCF: growth the current price implies.
export function implied(p) {
  const g = bis(x => sim(p, x).v, p.price);
  if (!isFinite(g)) return null;
  const s = sim(p, g);
  // revC is per-share; convert to total revenue CAGR with dilution.
  const revPS = revC(p, g);
  return { g, s, revCagr: (1 + revPS) * (1 + p.D) - 1, fcfCagr: fcfC(p, g), revN: s.L.rev * p.shares * (1 + p.D) ** p.N };
}

// Forward DCF: fair value for total revenue CAGR G (%), optional margin / multiple override.
export function fwd(p, G, mN, mult, r) {
  const q = { ...p };
  if (isFinite(mN)) q.MN = mN / 100;
  if (isFinite(mult)) q.mult = mult;
  if (isFinite(r)) q.R = r / 100;
  if (!isFinite(G) || q.MN <= 0 || q.mult <= 0) return null;
  const g = gForRev(q, (1 + G / 100) / (1 + q.D) - 1);
  if (!isFinite(g)) return null;
  const s = sim(q, g);
  return { v: s.v, s, revN: s.L.rev * q.shares * (1 + q.D) ** q.N };
}

export function scenarios(p, list) {
  return list.map(sc => ({ ...sc, res: fwd(p, sc.g, sc.m, sc.x) }));
}

export const SCENARIOS = [
  { name: 'Bear', g: 12, m: 12, x: 18 },
  { name: 'Base', g: 20, m: 16, x: 22 },
  { name: 'Bull', g: 28, m: 20, x: 28 },
];
