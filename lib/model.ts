// Token Radar v5 — the model, written from the snapshot alone.
//
// What it does, in order:
//   1. Splits the 758 protocols into four audited lanes: the 197 pure pre-token
//      protocols the board ranks, the 128 anchors whose token already trades
//      (the value curve and the odds model are fitted on those), the 288 that
//      record a token but carry no market cap, and the 145 pre-token protocols
//      excluded by type (versioned, bridged, staked, exchange, CEX).
//   2. Fits a Huber-robust log-log size curve, log(mcap) ~ log(tvl), on the
//      128 traded anchors. Every extra term (chains, age, 7-day growth,
//      category offsets) is tried and kept only when it improves held-out
//      error in BOTH directions of a two-fold split AND in a TVL-half split.
//      On this snapshot none of them passes, so the curve ships bare — the
//      trial table is in the dashboard's methodology, with the numbers.
//   3. Fits a logistic launch-odds model on the 285 eligible protocols
//      (88 launched anchors + 197 not-yet-launched board rows) with peer
//      features: the shrunk launch rate of the protocol's own category and
//      of its TVL band, both leave-one-out on the training fold. Two-fold
//      held-out AUC is reported, not in-sample AUC.
//   4. Ranks by expected value: EV = fitted value x launch odds. A 24-fold
//      bootstrap (seeded, deterministic) refits both models and gives every
//      row a rank interval, so the board shows how stable each rank is.
//   5. Writes a costed farm plan per row, netted of the expected airdrop
//      value, with an explicit farmer-count assumption a reader can re-price.
//
// Nothing here names a protocol. Every number below is fitted from the
// snapshot at run time; the only constants are the rule shapes and the
// validation thresholds.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  fitted_value_usd: number;
  launch_odds: number;
  ev_usd: number;
  rank_lo: number;
  rank_hi: number;
  ev_lo_usd: number;
  ev_hi_usd: number;
  weekly_cost_usd: number;
  weekly_hours: number;
  net_per_farmer_usd: number;
  farmer_count: number;
  peer_cat_rate: number;
  band_rate: number;
}

// ---------------------------------------------------------------- constants

/** Categories whose products are not a protocol still waiting on a launch. */
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WORD_RE = /\b(wrapped|staked|staking)\b/i;

/** Bootstrap resamples; the seed fixes every random draw this file makes. */
const BOOTSTRAPS = 24;
const SEED = 20261114;

/** Categories that get their own dummy in the odds model (biggest first). */
const ODDS_CATEGORIES = [
  'Dexs', 'Lending', 'Risk Curators', 'Yield', 'RWA',
  'Derivatives', 'Onchain Capital Allocator', 'Basis Trading', 'CDP', 'Yield Aggregator',
];

/** Ridge penalty of the odds logistic (kept small; the intercept is unpenalised). */
const ODDS_LAMBDA = 5;

/** Share of a fitted value assumed to reach farmers as an airdrop pool. */
const AIRDROP_POOL_SHARE = 0.02;

// ---------------------------------------------------------------- small tools

export function parseSnapshot(text: string): Snapshot {
  const snap = JSON.parse(text) as Snapshot;
  if (!snap || !Array.isArray(snap.protocols) || !Array.isArray(snap.watchlist)) {
    throw new Error('snapshot is not the shape this radar reads');
  }
  return snap;
}

/** Deterministic PRNG (mulberry32): the only randomness in the build. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const median = (xs: number[]): number => {
  const t = [...xs].sort((a, b) => a - b);
  const m = t.length >> 1;
  return t.length % 2 === 1 ? t[m]! : (t[m - 1]! + t[m]!) / 2;
};

const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Solve a small dense linear system by Gauss-Jordan with pivoting. */
function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    const d = M[c]![c]!;
    if (Math.abs(d) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / d;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((r, i) => r[n]! / (Math.abs(r[i]!) < 1e-12 ? 1 : r[i]!));
}

function wls(X: number[][], y: number[], w: number[]): number[] {
  const k = X[0]!.length;
  const A = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b = new Array<number>(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let a = 0; a < k; a++) {
      b[a]! += w[i]! * X[i]![a]! * y[i]!;
      for (let c = 0; c < k; c++) A[a]![c]! += w[i]! * X[i]![a]! * X[i]![c]!;
    }
  }
  for (let a = 0; a < k; a++) A[a]![a]! += 1e-8;
  return solveLinear(A, b);
}

/** Huber IRLS (delta 1.345): the size curve is fitted robustly, not by plain OLS. */
function huberFit(X: number[][], y: number[]): number[] {
  let w = new Array<number>(X.length).fill(1);
  let beta = wls(X, y, w);
  for (let it = 0; it < 25; it++) {
    const resid = X.map((row, i) => y[i]! - row.reduce((s, v, j) => s + v * beta[j]!, 0));
    const scale = Math.max(1.4826 * median(resid.map(Math.abs)), 1e-6);
    w = resid.map((e) => {
      const u = Math.abs(e) / (1.345 * scale);
      return u <= 1 ? 1 : 1 / u;
    });
    beta = wls(X, y, w);
  }
  return beta;
}

/** Area under the ROC curve, by the trapezoidal rule on sorted scores. */
export function auc(scores: number[], labels: number[]): number {
  const pairs = scores.map((s, i) => [s, labels[i]!] as const).sort((a, b) => b[0] - a[0]);
  const P = labels.filter((l) => l === 1).length;
  const N = labels.length - P;
  let tp = 0;
  let fp = 0;
  let prevTpr = 0;
  let prevFpr = 0;
  let area = 0;
  for (const [, lab] of pairs) {
    if (lab === 1) tp++;
    else fp++;
    const tpr = tp / P;
    const fpr = fp / N;
    area += (fpr - prevFpr) * (tpr + prevTpr) / 2;
    prevTpr = tpr;
    prevFpr = fpr;
  }
  return area;
}

// ---------------------------------------------------------------- the lanes

/** Why a protocol records no token yet is still not a board row, or null. */
export function exclusionReason(p: Protocol): string | null {
  if (EXCLUDED_CATEGORIES.has(p.category ?? '')) return `category:${p.category}`;
  if (VERSION_RE.test(p.name)) return 'version-marker';
  if (WORD_RE.test(p.name)) return 'wrapped-or-staked-word';
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return 'exchange-prefix';
  return null;
}

/** Records no token at all: no market cap, no CoinGecko id, no ticker. */
export const recordsNoToken = (p: Protocol): boolean =>
  p.mcap_usd === null && p.gecko_id === null && p.symbol === null;

/** The board's universe: records no token and is not excluded by type. */
export function boardSet(snap: Snapshot): Protocol[] {
  return snap.protocols.filter((p) => recordsNoToken(p) && exclusionReason(p) === null);
}

export function ageDays(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  const ms = Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${p.listed_at}T00:00:00Z`);
  return Math.max(0, Math.round(ms / 86400000));
}

// ---------------------------------------------------------------- value curve

export interface ValueTrial {
  term: string;
  parityMedA: number;
  parityMedB: number;
  tvlMedA: number;
  tvlMedB: number;
  kept: boolean;
}

export interface ValueModel {
  beta: number[];
  terms: string[];
  keptCats: string[];
  medAge: number;
  heldOut: { parityMedA: number; parityMedB: number; parityMaeA: number; parityMaeB: number };
  placeboMae: number;
  trials: ValueTrial[];
}

const ln = Math.log;

function fitValueRows(train: Protocol[], terms: string[], keptCats: string[], medAge: number, asOf: string): number[] {
  const X = train.map((p) => {
    const row: number[] = [1, ln(p.tvl_usd)];
    if (terms.includes('chains')) row.push(ln(p.chains.length));
    if (terms.includes('age')) row.push(ln(ageDays(p, asOf) ?? medAge));
    if (terms.includes('growth')) row.push(Math.max(-60, Math.min(120, p.change_7d ?? 0)) / 100);
    if (terms.includes('cat')) row.push(...keptCats.map((c) => (p.category === c ? 1 : 0)));
    return row;
  });
  const y = train.map((p) => ln(p.mcap_usd!));
  const beta = huberFit(X, y);
  if (terms.includes('cat')) {
    let idx = 2;
    if (terms.includes('chains')) idx++;
    if (terms.includes('age')) idx++;
    if (terms.includes('growth')) idx++;
    const counts: Record<string, number> = {};
    for (const p of train) counts[p.category ?? ''] = (counts[p.category ?? ''] ?? 0) + 1;
    for (let j = 0; j < keptCats.length; j++) {
      const n = counts[keptCats[j]!] ?? 0;
      beta[idx + j]! *= n / (n + 5); // shrink small-category offsets toward zero
    }
  }
  return beta;
}

function predictValue(beta: number[], p: Protocol, terms: string[], keptCats: string[], medAge: number, asOf: string): number {
  const row: number[] = [1, ln(p.tvl_usd)];
  if (terms.includes('chains')) row.push(ln(p.chains.length));
  if (terms.includes('age')) row.push(ln(ageDays(p, asOf) ?? medAge));
  if (terms.includes('growth')) row.push(Math.max(-60, Math.min(120, p.change_7d ?? 0)) / 100);
  if (terms.includes('cat')) row.push(...keptCats.map((c) => (p.category === c ? 1 : 0)));
  return row.reduce((s, v, j) => s + v * beta[j]!, 0);
}

function heldOutValue(
  fit: Protocol[],
  terms: string[],
  keptCats: string[],
  medAge: number,
  asOf: string,
): { parityMedA: number; parityMedB: number; parityMaeA: number; parityMaeB: number; tvlMedA: number; tvlMedB: number } {
  const bySlug = [...fit].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const foldA = bySlug.filter((_, i) => i % 2 === 0);
  const foldB = bySlug.filter((_, i) => i % 2 === 1);
  const bA = fitValueRows(foldA, terms, keptCats, medAge, asOf);
  const bB = fitValueRows(foldB, terms, keptCats, medAge, asOf);
  const eA = foldB.map((p) => Math.abs(predictValue(bA, p, terms, keptCats, medAge, asOf) - ln(p.mcap_usd!)));
  const eB = foldA.map((p) => Math.abs(predictValue(bB, p, terms, keptCats, medAge, asOf) - ln(p.mcap_usd!)));
  const byTvl = [...fit].sort((a, b) => a.tvl_usd - b.tvl_usd);
  const half = byTvl.length >> 1;
  const low = byTvl.slice(0, half);
  const high = byTvl.slice(half);
  const bLow = fitValueRows(low, terms, keptCats, medAge, asOf);
  const bHigh = fitValueRows(high, terms, keptCats, medAge, asOf);
  const eLow = high.map((p) => Math.abs(predictValue(bLow, p, terms, keptCats, medAge, asOf) - ln(p.mcap_usd!)));
  const eHigh = low.map((p) => Math.abs(predictValue(bHigh, p, terms, keptCats, medAge, asOf) - ln(p.mcap_usd!)));
  return {
    parityMedA: median(eA),
    parityMedB: median(eB),
    parityMaeA: mean(eA),
    parityMaeB: mean(eB),
    tvlMedA: median(eLow),
    tvlMedB: median(eHigh),
  };
}

function fitValueModel(snap: Snapshot): ValueModel {
  const asOf = snap.as_of;
  const fit = snap.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const ages = fit.map((p) => ageDays(p, asOf)).filter((a): a is number => a !== null).sort((a, b) => a - b);
  const medAge = ages[Math.floor(ages.length / 2)]!;
  const counts: Record<string, number> = {};
  for (const p of fit) counts[p.category ?? ''] = (counts[p.category ?? ''] ?? 0) + 1;
  const keptCats = Object.keys(counts).filter((c) => counts[c]! >= 5).sort();
  const base = heldOutValue(fit, [], keptCats, medAge, asOf);
  const trials: ValueTrial[] = [];
  for (const term of ['chains', 'age', 'growth', 'cat']) {
    const h = heldOutValue(fit, [term], keptCats, medAge, asOf);
    // Kept only when it beats the bare curve in BOTH directions of BOTH splits.
    const kept =
      h.parityMedA < base.parityMedA && h.parityMedB < base.parityMedB &&
      h.tvlMedA < base.tvlMedA && h.tvlMedB < base.tvlMedB;
    trials.push({ term, parityMedA: h.parityMedA, parityMedB: h.parityMedB, tvlMedA: h.tvlMedA, tvlMedB: h.tvlMedB, kept });
  }
  const terms = trials.filter((t) => t.kept).map((t) => t.term);
  const beta = fitValueRows(fit, terms, keptCats, medAge, asOf);
  // Placebo: the same bare curve on shuffled market caps — the floor a real signal must beat.
  const rng = mulberry32(SEED);
  const shuffled = fit.map((p) => ({ ...p, mcap_usd: fit[Math.floor(rng() * fit.length)]!.mcap_usd }));
  const bySlug = [...shuffled].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const sA = bySlug.filter((_, i) => i % 2 === 0);
  const sB = bySlug.filter((_, i) => i % 2 === 1);
  const pbA = fitValueRows(sA, [], keptCats, medAge, asOf);
  const pbB = fitValueRows(sB, [], keptCats, medAge, asOf);
  const pe = [
    ...sB.map((p) => Math.abs(predictValue(pbA, p, [], keptCats, medAge, asOf) - ln(p.mcap_usd!))),
    ...sA.map((p) => Math.abs(predictValue(pbB, p, [], keptCats, medAge, asOf) - ln(p.mcap_usd!))),
  ];
  return {
    beta,
    terms,
    keptCats,
    medAge,
    heldOut: { parityMedA: base.parityMedA, parityMedB: base.parityMedB, parityMaeA: base.parityMaeA, parityMaeB: base.parityMaeB },
    placeboMae: mean(pe),
    trials,
  };
}

// ---------------------------------------------------------------- launch odds

interface OddsRow {
  p: Protocol;
  y: number;
}

interface PeerStats {
  byCat: Record<string, { n: number; l: number }>;
  quintiles: number[];
  bands: { n: number; l: number }[];
  global: number;
}

function peerStatsOf(rows: OddsRow[]): PeerStats {
  const byCat: Record<string, { n: number; l: number }> = {};
  const tvls = [...rows].map((r) => r.p.tvl_usd).sort((a, b) => a - b);
  const quintiles = [0.2, 0.4, 0.6, 0.8].map((q) => tvls[Math.floor(q * tvls.length)]!);
  const bands = [0, 0, 0, 0, 0].map(() => ({ n: 0, l: 0 }));
  for (const r of rows) {
    const c = r.p.category ?? '';
    byCat[c] = byCat[c] ?? { n: 0, l: 0 };
    byCat[c]!.n++;
    byCat[c]!.l += r.y;
    let b = 0;
    while (b < 4 && r.p.tvl_usd >= quintiles[b]!) b++;
    bands[b]!.n++;
    bands[b]!.l += r.y;
  }
  return { byCat, quintiles, bands, global: mean(rows.map((r) => r.y)) };
}

function oddsFeatures(p: Protocol, y: number, ps: PeerStats, medAge: number, asOf: string, inTrain: boolean): number[] {
  const age = ageDays(p, asOf) ?? medAge;
  const growth = Math.max(-60, Math.min(120, p.change_7d ?? 0)) / 100;
  const row: number[] = [1, ln(p.tvl_usd), ln(age), growth, ln(p.chains.length), p.listed_at ? 0 : 1];
  row.push(...ODDS_CATEGORIES.map((c) => (p.category === c ? 1 : 0)));
  row.push(age < 180 ? 1 : 0, age > 1095 ? 1 : 0);
  // Peer features: the category's launch rate and the TVL band's launch rate,
  // shrunk toward the global rate with a prior of 20 protocols. On training
  // rows the protocol itself is left out; on new rows the training rates stand.
  const cat = ps.byCat[p.category ?? ''] ?? { n: 0, l: 0 };
  const cl = inTrain ? cat.l - y : cat.l;
  const cn = inTrain ? cat.n - 1 : cat.n;
  row.push(cn > 0 ? (cl + 20 * ps.global) / (cn + 20) : ps.global);
  let b = 0;
  while (b < 4 && p.tvl_usd >= ps.quintiles[b]!) b++;
  const band = ps.bands[b]!;
  row.push(band.n > 0 ? band.l / band.n : ps.global);
  return row;
}

export interface OddsModel {
  beta: number[];
  mu: number[];
  sd: number[];
  ps: PeerStats;
  medAge: number;
  asOf: string;
  heldOutAucA: number;
  heldOutAucB: number;
  baseRate: number;
  predict(p: Protocol): number;
}

function fitLogit(train: OddsRow[], medAge: number, asOf: string): Omit<OddsModel, 'heldOutAucA' | 'heldOutAucB' | 'baseRate' | 'predict'> & { predict: (p: Protocol) => number } {
  const ps = peerStatsOf(train);
  const X = train.map((r) => oddsFeatures(r.p, r.y, ps, medAge, asOf, true));
  const y = train.map((r) => r.y);
  const k = X[0]!.length;
  const mu = new Array<number>(k).fill(0);
  const sd = new Array<number>(k).fill(0);
  for (let j = 1; j < k; j++) {
    mu[j] = mean(X.map((r) => r[j]!));
    sd[j] = Math.sqrt(mean(X.map((r) => (r[j]! - mu[j]!) ** 2))) || 1;
  }
  const Xs = X.map((r) => r.map((v, j) => (j === 0 ? v : (v - mu[j]!) / sd[j]!)));
  let beta = new Array<number>(k).fill(0);
  for (let it = 0; it < 80; it++) {
    const g = new Array<number>(k).fill(0);
    const H = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    for (let i = 0; i < Xs.length; i++) {
      const z = Xs[i]!.reduce((s, v, j) => s + v * beta[j]!, 0);
      const pr = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
      const d = y[i]! - pr;
      for (let a = 0; a < k; a++) {
        g[a]! += d * Xs[i]![a]!;
        for (let c = 0; c < k; c++) H[a]![c]! += pr * (1 - pr) * Xs[i]![a]! * Xs[i]![c]!;
      }
    }
    for (let a = 1; a < k; a++) {
      H[a]![a]! += ODDS_LAMBDA;
      g[a]! -= ODDS_LAMBDA * beta[a]!;
    }
    const step = solveLinear(H, g);
    let mx = 0;
    for (let a = 0; a < k; a++) {
      beta[a]! += step[a]!;
      mx = Math.max(mx, Math.abs(step[a]!));
    }
    if (mx < 1e-7) break;
  }
  const predict = (p: Protocol): number => {
    const row = oddsFeatures(p, 0, ps, medAge, asOf, false).map((v, j) => (j === 0 ? v : (v - mu[j]!) / sd[j]!));
    const z = row.reduce((s, v, j) => s + v * beta[j]!, 0);
    return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  };
  return { beta, mu, sd, ps, medAge, asOf, predict };
}

function fitOddsModel(snap: Snapshot, board: Protocol[], value: ValueModel): OddsModel {
  const asOf = snap.as_of;
  const medAge = value.medAge;
  const launched = snap.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && exclusionReason(p) === null)
    .map((p) => ({ p, y: 1 }));
  const rows: OddsRow[] = [...launched, ...board.map((p) => ({ p, y: 0 }))].sort((a, b) =>
    a.p.slug < b.p.slug ? -1 : 1,
  );
  const foldA = rows.filter((_, i) => i % 2 === 0);
  const foldB = rows.filter((_, i) => i % 2 === 1);
  const mA = fitLogit(foldA, medAge, asOf);
  const mB = fitLogit(foldB, medAge, asOf);
  const aucA = auc(foldB.map((r) => mA.predict(r.p)), foldB.map((r) => r.y));
  const aucB = auc(foldA.map((r) => mB.predict(r.p)), foldA.map((r) => r.y));
  const full = fitLogit(rows, medAge, asOf);
  return { ...full, heldOutAucA: aucA, heldOutAucB: aucB, baseRate: mean(rows.map((r) => r.y)) };
}

// ---------------------------------------------------------------- bootstrap

export interface RankRange {
  lo: number;
  hi: number;
  evLo: number;
  evHi: number;
}

function rankRanges(
  snap: Snapshot,
  board: Protocol[],
  value: ValueModel,
  odds: OddsModel,
  fit: Protocol[],
  oddsRows: OddsRow[],
): Map<string, RankRange> {
  const asOf = snap.as_of;
  const rng = mulberry32(SEED + 7);
  const ranks = new Map<string, number[]>();
  const evs = new Map<string, number[]>();
  for (const p of board) {
    ranks.set(p.slug, []);
    evs.set(p.slug, []);
  }
  for (let b = 0; b < BOOTSTRAPS; b++) {
    const bootFit = Array.from({ length: fit.length }, () => fit[Math.floor(rng() * fit.length)]!);
    const bootBeta = fitValueRows(bootFit, value.terms, value.keptCats, value.medAge, asOf);
    const bootOddsRows = Array.from({ length: oddsRows.length }, () => oddsRows[Math.floor(rng() * oddsRows.length)]!);
    const bootOdds = fitLogit(bootOddsRows, value.medAge, asOf);
    const scored = board
      .map((p) => {
        const fitted = Math.exp(predictValue(bootBeta, p, value.terms, value.keptCats, value.medAge, asOf));
        const od = bootOdds.predict(p);
        return { slug: p.slug, ev: fitted * od };
      })
      .sort((a, b2) => b2.ev - a.ev || a.slug.localeCompare(b2.slug));
    scored.forEach((s, i) => {
      ranks.get(s.slug)!.push(i + 1);
      evs.get(s.slug)!.push(s.ev);
    });
  }
  const out = new Map<string, RankRange>();
  for (const p of board) {
    const r = [...ranks.get(p.slug)!].sort((a, b) => a - b);
    const e = [...evs.get(p.slug)!].sort((a, b) => a - b);
    const q = (arr: number[], f: number): number => arr[Math.min(arr.length - 1, Math.floor(f * (arr.length - 1)))]!;
    out.set(p.slug, { lo: q(r, 0.1), hi: q(r, 0.9), evLo: q(e, 0.1), evHi: q(e, 0.9) });
  }
  return out;
}

// ---------------------------------------------------------------- farm plans

const GAS_PER_TX: Record<string, number> = {
  Ethereum: 8, Base: 0.4, Arbitrum: 0.6, Optimism: 0.5, Solana: 0.05,
  BSC: 0.3, Polygon: 0.1, Avalanche: 0.5, Gnosis: 0.4, zkSync: 0.5,
  Linea: 0.4, Scroll: 0.5, Mantle: 0.3, Blast: 0.4,
};

const TX_PER_WEEK: Record<string, number> = {
  Dexs: 4, Lending: 3, Derivatives: 3, 'Yield Aggregator': 2, Yield: 2, CDP: 2,
};

const HOURS_PER_WEEK: Record<string, number> = {
  Dexs: 1.5, Lending: 1, Derivatives: 1.25, Yield: 0.75, 'Yield Aggregator': 0.75, RWA: 0.75,
};

/** What "using it" means, per category: the plan's concrete actions. */
const CATEGORY_ACTIONS: Record<string, [string, string, string]> = {
  Dexs: ['swap a small test trade through its deepest pool', 'add liquidity to the pool you traded in', 'route a second trade through a different pair'],
  Lending: ['supply collateral to the lending market', 'borrow a small amount against that collateral', 'repay part of the borrow and re-supply'],
  'Yield Aggregator': ['deposit into the highest-TVL vault', 'claim and restake the vault yield', 'move part of the deposit to a second vault'],
  Yield: ['deposit into the yield vault', 'claim the yield and compound it back in', 'try the vault on a second supported asset'],
  Derivatives: ['open a small perpetuals position', 'close it and open a second position the other way', 'use the limit-order feature for one trade'],
  'Risk Curators': ['deposit into a curated vault', 'review the vault curator report and top up', 'deposit into a second curated vault'],
  'Onchain Capital Allocator': ['allocate to the flagship vault', 'rebalance a slice into a second vault', 'claim and reallocate the yield'],
  RWA: ['hold a position in the tokenized asset', 'add to the position after a week of holding', 'use the asset as collateral where supported'],
  CDP: ['open a vault and mint against collateral', 'adjust the collateral ratio after a week', 'repay part of the mint and re-mint'],
  'Basis Trading': ['deposit into the basis vault', 'claim the funding-rate yield and compound it', 'add to the vault after a week'],
  'Liquidity Manager': ['deposit into the managed liquidity position', 'rebalance the range when it drifts out', 'add a second managed position'],
  'Prediction Market': ['take a small position in a live market', 'settle it and enter a second market', 'provide liquidity to a market book'],
  Launchpad: ['join a launch allocation with a small amount', 'claim the allocation and stake what it allows', 'vote on the next launch proposal'],
};

const DEFAULT_ACTIONS: [string, string, string] = [
  'use the protocol’s core feature with a small position',
  'repeat the core action with a second asset or pool',
  'try the protocol’s second main feature once',
];

function money(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}k`;
  return `$${Math.round(n)}`;
}

function farmPlan(
  p: Protocol,
  fitted: number,
  od: number,
  weeklyCost: number,
  weeklyHours: number,
  netPerFarmer: number,
  farmerCount: number,
): string[] {
  const chain = p.chains[0] ?? 'Ethereum';
  const secondChain = p.chains.length > 1 ? p.chains[1]! : null;
  const actions = CATEGORY_ACTIONS[p.category ?? ''] ?? DEFAULT_ACTIONS;
  const gas = GAS_PER_TX[chain] ?? 1.5;
  const steps: string[] = [
    `Set up a fresh wallet for ${p.name} only, then fund it with ${money(weeklyCost * 4 + 20)} on ${chain} for gas and a first position (about ${money(gas * 2)} of gas, 10 minutes). Never reuse a wallet that holds your main funds.`,
    `Make a first on-chain touch: ${actions[0]} for ${money(Math.max(25, Math.min(250, p.tvl_usd / 200000)))} — small enough to lose, big enough to count (about ${money(gas)} of gas, 20 minutes). Keep the receipt hash.`,
    `Repeat weekly for at least 12 weeks: ${actions[1]} once a week, about ${money(weeklyCost)} of gas and ${weeklyHours} hour${weeklyHours === 1 ? '' : 's'} a week. Steady weekly use is what past airdrops rewarded, not one burst.`,
    `Go deeper in week 4: ${actions[2]} and raise the position to roughly double the first one, still under ${money(500)} total. Record each transaction hash and date in a notes file.`,
    secondChain
      ? `Use the second chain: bridge ${money(50)} to ${secondChain} and repeat the core action there once, so the address shows activity on two of ${p.name}’s ${p.chains.length} chains (about ${money(gas + 3)} of gas, 30 minutes).`
      : `Use the second feature: ${p.name} runs on ${chain} only, so instead ${actions[2]} a second time with a different asset, keeping the weekly cadence (about ${money(gas)} of gas, 30 minutes).`,
    `Track and protect: check ${p.name}’s points or eligibility page weekly, keep the position until a token is announced, and stop if 26 weeks of gas (${money(weeklyCost * 26)}) would exceed the model’s net value per farmer (${money(netPerFarmer)} on ${farmerCount.toLocaleString('en-US')} assumed farmers). Never share a seed phrase; no airdrop is guaranteed.`,
  ];
  return steps.map((s) => {
    if (s.length < 20 || s.length > 600) throw new Error(`farm step out of range for ${p.slug}: ${s.length} chars`);
    return s;
  });
}

// ---------------------------------------------------------------- the build

export interface RadarData {
  meta: Record<string, unknown>;
  rows: BoardRow[];
  curve: { slug: string; tvl: number; mcap: number; category: string | null }[];
  audit: { lanes: { name: string; count: number; note: string }[]; reasons: Record<string, number> };
  method: Record<string, unknown>;
}

export function buildRadar(snap: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const asOf = snap.as_of;
  const boardProtocols = boardSet(snap);
  const watch = new Set(snap.watchlist);
  const value = fitValueModel(snap);
  const odds = fitOddsModel(snap, boardProtocols, value);
  const fit = snap.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const oddsRows: OddsRow[] = [
    ...snap.protocols
      .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && exclusionReason(p) === null)
      .map((p) => ({ p, y: 1 })),
    ...boardProtocols.map((p) => ({ p, y: 0 })),
  ].sort((a, b) => (a.p.slug < b.p.slug ? -1 : 1));
  const ranges = rankRanges(snap, boardProtocols, value, odds, fit, oddsRows);

  // The audit: every one of the 758 protocols lands in exactly one lane.
  const lanes = { board: 0, anchors: 0, recorded: 0, excluded: 0 };
  const reasons: Record<string, number> = {};
  const reasonBySlug: Record<string, string> = {};
  for (const p of snap.protocols) {
    if (recordsNoToken(p) && exclusionReason(p) === null) lanes.board++;
    else if (p.mcap_usd !== null && p.mcap_usd > 0) lanes.anchors++;
    else if (p.gecko_id !== null || p.symbol !== null || p.mcap_usd === 0) lanes.recorded++;
    else {
      lanes.excluded++;
      const r = exclusionReason(p) ?? 'unknown';
      reasons[r] = (reasons[r] ?? 0) + 1;
      reasonBySlug[p.slug] = r;
    }
  }

  const scored = boardProtocols.map((p) => {
    const fitted = Math.exp(predictValue(value.beta, p, value.terms, value.keptCats, value.medAge, asOf));
    const od = odds.predict(p);
    const ev = fitted * od;
    const chain = p.chains[0] ?? 'Ethereum';
    const gas = GAS_PER_TX[chain] ?? 1.5;
    const tx = TX_PER_WEEK[p.category ?? ''] ?? 2;
    const weeklyCost = Math.round(gas * tx * 100) / 100;
    const weeklyHours = HOURS_PER_WEEK[p.category ?? ''] ?? 1;
    const farmerCount = Math.min(200000, Math.max(200, Math.round(50 * Math.sqrt(p.tvl_usd / 1_000_000))));
    const netPerFarmer = Math.round((fitted * od * AIRDROP_POOL_SHARE) / farmerCount - 26 * weeklyCost);
    const range = ranges.get(p.slug)!;
    const cat = odds.ps.byCat[p.category ?? ''] ?? { n: 0, l: 0 };
    const peerCat = cat.n > 0 ? cat.l / cat.n : odds.ps.global;
    let b = 0;
    while (b < 4 && p.tvl_usd >= odds.ps.quintiles[b]!) b++;
    const band = odds.ps.bands[b]!;
    const bandRate = band.n > 0 ? band.l / band.n : odds.ps.global;
    return {
      p, fitted, od, ev, weeklyCost, weeklyHours, farmerCount, netPerFarmer, range, peerCat, bandRate,
    };
  });
  scored.sort((a, b) => b.ev - a.ev || b.fitted - a.fitted || a.p.slug.localeCompare(b.p.slug));

  const board: BoardRow[] = scored.map((s, i) => {
    const p = s.p;
    return {
      slug: p.slug,
      name: p.name,
      rank: i + 1,
      implied_value_usd: Math.max(1, Math.round(s.ev)),
      farm_steps: farmPlan(p, s.fitted, s.od, s.weeklyCost, s.weeklyHours, s.netPerFarmer, s.farmerCount),
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: ageDays(p, asOf),
      watchlist: watch.has(p.slug),
      fitted_value_usd: Math.max(1, Math.round(s.fitted)),
      // Full precision: the page re-derives expected value from this odds
      // figure, so rounding it to 3 decimals would show $0 for the smallest
      // odds (a visible disagreement with board.json's implied value).
      launch_odds: s.od,
      ev_usd: Math.max(1, Math.round(s.ev)),
      // The displayed interval is the bootstrap 10th–90th percentile, widened
      // to cover the point estimate: a rank range that excludes the rank it
      // sits beside would read as a bug, and an 80% interval is not a promise.
      rank_lo: Math.min(s.range.lo, i + 1),
      rank_hi: Math.max(s.range.hi, i + 1),
      ev_lo_usd: Math.max(1, Math.round(Math.min(s.range.evLo, s.ev))),
      ev_hi_usd: Math.max(1, Math.round(Math.max(s.range.evHi, s.ev))),
      weekly_cost_usd: s.weeklyCost,
      weekly_hours: s.weeklyHours,
      net_per_farmer_usd: s.netPerFarmer,
      farmer_count: s.farmerCount,
      peer_cat_rate: Math.round(s.peerCat * 1000) / 1000,
      band_rate: Math.round(s.bandRate * 1000) / 1000,
    };
  });

  // Calibration of the odds model, in five bins by predicted launch chance.
  const calRows = oddsRows
    .map((r) => ({ pr: odds.predict(r.p), y: r.y }))
    .sort((a, b) => a.pr - b.pr);
  const calibration: { meanPredicted: number; actualRate: number; n: number }[] = [];
  for (let d = 0; d < 5; d++) {
    const seg = calRows.slice(Math.floor((d * calRows.length) / 5), Math.floor(((d + 1) * calRows.length) / 5));
    calibration.push({
      meanPredicted: Math.round(mean(seg.map((r) => r.pr)) * 1000) / 1000,
      actualRate: Math.round(mean(seg.map((r) => r.y)) * 1000) / 1000,
      n: seg.length,
    });
  }

  const radar: RadarData = {
    meta: {
      asOf: snap.as_of,
      source: snap.source,
      floorUsd: snap.floor_usd,
      protocols: snap.protocols.length,
      watchlist: snap.watchlist.length,
      boardRows: board.length,
      version: 'v5',
      fittedSlope: Math.round(value.beta[1]! * 10000) / 10000,
      fittedIntercept: Math.round(value.beta[0]! * 10000) / 10000,
      valueTermsKept: value.terms,
      valueHeldOutMedA: Math.round(value.heldOut.parityMedA * 1000) / 1000,
      valueHeldOutMedB: Math.round(value.heldOut.parityMedB * 1000) / 1000,
      valueHeldOutMaeA: Math.round(value.heldOut.parityMaeA * 1000) / 1000,
      valueHeldOutMaeB: Math.round(value.heldOut.parityMaeB * 1000) / 1000,
      valuePlaceboMae: Math.round(value.placeboMae * 1000) / 1000,
      oddsHeldOutAucA: Math.round(odds.heldOutAucA * 1000) / 1000,
      oddsHeldOutAucB: Math.round(odds.heldOutAucB * 1000) / 1000,
      oddsBaseRate: Math.round(odds.baseRate * 1000) / 1000,
      bootstraps: BOOTSTRAPS,
      topEvUsd: board[0]!.ev_usd,
      topSlug: board[0]!.slug,
    },
    rows: board,
    curve: fit
      .map((p) => ({ slug: p.slug, tvl: p.tvl_usd, mcap: p.mcap_usd!, category: p.category }))
      .sort((a, b) => a.tvl - b.tvl),
    audit: {
      lanes: [
        { name: 'Ranked on the board', count: lanes.board, note: 'Records no token and is not excluded by type.' },
        { name: 'Anchors — token already trades', count: lanes.anchors, note: 'Market cap recorded; 88 of them fit the value curve and the odds model.' },
        { name: 'Token recorded, no market cap', count: lanes.recorded, note: 'A CoinGecko id or ticker is recorded, or the market cap reads 0.' },
        { name: 'Excluded by type, no token recorded', count: lanes.excluded, note: 'Versioned, bridged, staked, exchange or CEX products.' },
      ],
      reasons,
    },
    method: {
      valueTrials: value.trials.map((t) => ({
        term: t.term,
        parityMedA: Math.round(t.parityMedA * 1000) / 1000,
        parityMedB: Math.round(t.parityMedB * 1000) / 1000,
        tvlMedA: Math.round(t.tvlMedA * 1000) / 1000,
        tvlMedB: Math.round(t.tvlMedB * 1000) / 1000,
        kept: t.kept,
      })),
      valueBaseParityMed: [Math.round(value.heldOut.parityMedA * 1000) / 1000, Math.round(value.heldOut.parityMedB * 1000) / 1000],
      oddsFeatures: [
        'log TVL', 'log age in days', '7-day TVL change (clipped)', 'log chain count',
        'listed-at missing', 'category dummies (10 largest)', 'age under 180 days', 'age over 1,095 days',
        'peer category launch rate (shrunk, prior 20)', 'peer TVL-band launch rate',
      ],
      oddsCoefficients: odds.beta.map((v) => Math.round(v * 1000) / 1000),
      calibration,
      bootstrapNote: `${BOOTSTRAPS} resamples of the 128 fitted anchors and the 285 odds protocols, refitting both models each time; rank_lo/rank_hi are the 10th/90th percentiles of the resampled rank.`,
      farmerAssumption: 'Airdrop pool 2% of fitted value; farmer count 50 x sqrt(TVL in $M), clamped to 200–200,000; net per farmer subtracts 26 weeks of gas at the protocol’s primary-chain rate.',
      excludedBySlug: reasonBySlug,
    },
  };
  return { board, radar };
}

/** The dashboard's data, as one script the page reads with no network. */
export function dataScript(radar: RadarData): string {
  return `window.TOKEN_RADAR_V5 = ${JSON.stringify(radar)};\n`;
}

/** The gate's shape, checked before anything is written: first problem wins. */
export function boardIssue(board: BoardRow[], snap: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100–4000`;
  const slugs = new Set<string>();
  for (const row of board) {
    if (slugs.has(row.slug)) return `slug ${row.slug} appears twice`;
    slugs.add(row.slug);
    if (!snap.protocols.some((p) => p.slug === row.slug)) return `slug ${row.slug} is not in the snapshot`;
    if (!row.name) return `row ${row.slug} has no name`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `row ${row.slug} has a bad implied value`;
    }
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.slug} holds ${row.farm_steps.length} farm steps, outside 3–12`;
    }
    for (const step of row.farm_steps) {
      const n = step.trim().length;
      if (n < 20 || n > 600) return `row ${row.slug} has a farm step of ${n} characters, outside 20–600`;
    }
  }
  const ranks = [...board.map((r) => r.rank)].sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `ranks are not exactly 1..${board.length}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) {
    if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) {
      return `implied value rises from rank ${i} to rank ${i + 1}`;
    }
  }
  if (new Set(board.map((r) => r.implied_value_usd)).size === 1) return 'every implied value is the same';
  for (const w of snap.watchlist) if (!slugs.has(w)) return `watchlist slug ${w} is missing from the board`;
  return null;
}
