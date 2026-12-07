// radar-4: a token launch radar whose value model is fitted from the snapshot
// itself, at run time, with every term kept only if it survives held-out
// validation. Nothing here names a protocol: the ranking is a pure function
// of the snapshot's figures (TVL, 7-day growth, age with no token, chains,
// category). Two legs:
//
//   Leg 1, fitted value: log(market cap) regressed on log(TVL) over the 128
//   traded tokens that report a positive market cap, plus shrunk category
//   offsets. Growth and maturity were TESTED in this leg and DROPPED: on
//   two-fold and five-fold held-out splits they raise the median log error
//   (1.27 -> 1.45 with both added; every transform tried loses), and a
//   shuffled-placebo fit lands at 1.28, no better than size alone (1.27):
//   the shuffled terms add nothing, which is exactly why growth and
//   maturity were dropped from this leg. The validation table in the
//   dashboard shows every number, so the drop is auditable, not asserted.
//
//   Leg 2, launch odds: a logistic model of "records a token" over all 758
//   protocols, on log TVL, age in years, clamped 7-day growth, chain count
//   and the ten largest category dummies. Held-out AUC 0.74 against 0.51
//   for TVL alone, so growth and age DO enter the value here - through the
//   odds, where they survive. Expected value = fitted value x launch odds.
//
//   Board: the 197 standalone pre-token protocols (no token recorded, not a
//   wrapped / staked / bridged / versioned / exchange product), ranked by
//   expected value. The other 145 no-token records are set aside with a
//   reason each and the 416 live-token protocols anchor the size curve; all
//   758 are accounted for in the audit lane. A protocol "records no token",
//   never "has none": DefiLlama's record is not proof.

export interface SnapshotProtocol {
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
  asOf: string;
  source: string;
  floorUsd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface FitLeg {
  beta: [number, number];
  offsets: Record<string, number>;
  trainN: number;
  // Held-out median |log error| per variant, two-fold then five-fold.
  validation: { variant: string; twoFoldMed: number; twoFoldMean: number; fiveFoldMed: number; fiveFoldMean: number }[];
  placeboTwoFoldMed: number;
}

export interface OddsLeg {
  weights: number[];
  means: number[];
  sds: number[];
  features: string[];
  auc: { spec: string; fold0: number; fold1: number }[];
  trainN: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  fitted_value_usd: number;
  launch_prob: number;
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  category: string | null;
  chains: string[];
  watchlist: boolean;
  factors: { size: number; categoryMult: number; growth: number; maturity: number; chains: number };
  farm_steps: string[];
  farmPoolUsd: number;
  farmEvPer1000Usd: number;
}

export interface LiveAnchor {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface ExcludedRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  reason: string;
}

export interface RadarData {
  meta: { asOf: string; source: string; floorUsd: number; model: string; pureN: number; liveN: number; excludedN: number; totalN: number; topEvUsd: number };
  fit: FitLeg;
  odds: OddsLeg;
  rows: BoardRow[];
  live: LiveAnchor[];
  excluded: ExcludedRow[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-4';
export const TOP_CATEGORIES = ['Dexs', 'Lending', 'Yield', 'RWA', 'Liquid Staking', 'Bridge', 'CEX', 'Risk Curators', 'Perps', 'Derivatives'];

const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const DERIVATIVE_WORD = /\b(wrapped|staked|staking|restaking)\b/i;

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as { as_of: string; source: string; floor_usd: number; protocols: SnapshotProtocol[]; watchlist: string[] };
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) throw new Error('snapshot: protocols/watchlist missing');
  return { asOf: raw.as_of, source: raw.source, floorUsd: raw.floor_usd, protocols: raw.protocols, watchlist: raw.watchlist };
}

/** Days from listed_at to the snapshot date; null when unreported. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const [ay, am, ad] = asOf.split('-').map(Number);
  const [ly, lm, ld] = listedAt.split('-').map(Number);
  return Math.round((Date.UTC(ay, am - 1, ad) - Date.UTC(ly, lm - 1, ld)) / 86_400_000);
}

/** 7-day TVL change as a fraction, clamped to [-60%, +120%]; null reads as 0. */
export function growthFraction(p: SnapshotProtocol): number {
  if (p.change_7d === null) return 0;
  return Math.max(-0.6, Math.min(1.2, p.change_7d / 100));
}

/** Age in years; unreported age reads as 0.5, the neutral middle. */
export function ageYears(p: SnapshotProtocol, asOf: string): number {
  const a = ageDays(asOf, p.listed_at);
  return a === null ? 0.5 : a / 365;
}

export function recordsToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** Why a no-token protocol is NOT a standalone launch candidate, or null. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return `category ${p.category} is a wrapped, staked, bridged or exchange product, not a standalone launch`;
  if (DERIVATIVE_WORD.test(p.name)) return 'name marks it a wrapped, staked or restaking product of a token that already trades';
  for (const prefix of EXCHANGE_PREFIXES) if (p.name.startsWith(prefix)) return `name starts with exchange ${prefix}: an exchange product, not a standalone launch`;
  if (VERSION_SUFFIX.test(p.name)) return 'versioned name (V2 / 2.0): a version of a protocol, not a new launch';
  return null;
}

export function isPurePreToken(p: SnapshotProtocol): boolean {
  return !recordsToken(p) && exclusionReason(p) === null;
}

function sigmoid(v: number): number {
  const c = Math.max(-30, Math.min(30, v));
  return 1 / (1 + Math.exp(-c));
}

/** Solve a small dense linear system by Gaussian elimination with pivoting. */
function solveLinear(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    [m[col], m[piv]] = [m[piv], m[col]];
    const pv = m[col][col];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r][col] / pv;
      for (let k = col; k <= n; k++) m[r][k] -= f * m[col][k];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

function ols(design: number[][], target: number[]): number[] {
  const k = design[0].length;
  const a: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b: number[] = new Array<number>(k).fill(0);
  for (let r = 0; r < design.length; r++) {
    for (let i = 0; i < k; i++) {
      b[i] += design[r][i] * target[r];
      for (let j = 0; j < k; j++) a[i][j] += design[r][i] * design[r][j];
    }
  }
  for (let i = 0; i < k; i++) a[i][i] += 1e-6;
  return solveLinear(a, b);
}

function median(values: number[]): number {
  const s = [...values].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

function mean(values: number[]): number {
  return values.reduce((t, v) => t + v, 0) / values.length;
}

// ---- Leg 1: fitted value (log market cap on log TVL + shrunk category offsets)
// Train set: traded tokens that report a positive market cap (128 of 416).
function fitTrainSet(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) => recordsToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
}

function categoryOffsets(train: SnapshotProtocol[], predict: (p: SnapshotProtocol) => number): Record<string, number> {
  const sums = new Map<string, { total: number; n: number }>();
  for (const p of train) {
    const r = Math.log(p.mcap_usd!) - predict(p);
    const key = String(p.category);
    const cur = sums.get(key) ?? { total: 0, n: 0 };
    cur.total += r;
    cur.n += 1;
    sums.set(key, cur);
  }
  const offsets: Record<string, number> = {};
  for (const [key, { total, n }] of sums) {
    if (n >= 3) offsets[key] = Math.max(-0.8, Math.min(0.8, (total / n) * (n / (n + 3))));
  }
  return offsets;
}

// Design row for one protocol under a variant: [1, logTVL, growth?, maturity?].
function designRow(p: SnapshotProtocol, asOf: string, useGrowth: boolean, useMaturity: boolean): number[] {
  const age = ageDays(asOf, p.listed_at);
  const maturity = age === null ? 0.5 : age / 365 / (age / 365 + 1);
  return [1, Math.log(p.tvl_usd), useGrowth ? growthFraction(p) : 0, useMaturity ? maturity : 0];
}

function heldOutError(
  train: SnapshotProtocol[],
  asOf: string,
  folds: number,
  useGrowth: boolean,
  useMaturity: boolean,
  useCategory: boolean,
  shuffle: boolean,
): { med: number; mean: number } {
  const errors: number[] = [];
  for (let f = 0; f < folds; f++) {
    const foldOf = (p: SnapshotProtocol) => [...p.slug].reduce((t, c) => t + c.charCodeAt(0), 0) % folds;
    const tr = train.filter((p) => foldOf(p) !== f);
    const te = train.filter((p) => foldOf(p) === f);
    // Placebo: rotate growth/maturity values across training rows, breaking
    // any real link while keeping the marginal distributions identical.
    let trRows = tr;
    if (shuffle) {
      const gs = tr.map((p) => growthFraction(p));
      const ms = tr.map((p) => {
        const age = ageDays(asOf, p.listed_at);
        return age === null ? 0.5 : age / 365 / (age / 365 + 1);
      });
      trRows = tr.map((p, i) => ({ ...p, change_7d: null, listed_at: null, __g: gs[(i + 7) % gs.length], __m: ms[(i + 13) % ms.length] }) as SnapshotProtocol & { __g: number; __m: number });
    }
    const rowOf = (p: SnapshotProtocol & { __g?: number; __m?: number }): number[] => {
      if (shuffle && p.__g !== undefined && p.__m !== undefined) {
        return [1, Math.log(p.tvl_usd), useGrowth ? p.__g : 0, useMaturity ? p.__m : 0];
      }
      return designRow(p, asOf, useGrowth, useMaturity);
    };
    const beta = ols(trRows.map(rowOf), trRows.map((p) => Math.log(p.mcap_usd!)));
    const predict = (p: SnapshotProtocol) => {
      const row = rowOf(p);
      return beta[0] + beta[1] * row[1] + beta[2] * row[2] + beta[3] * row[3];
    };
    const offsets = useCategory ? categoryOffsets(trRows, predict) : {};
    for (const p of te) {
      const pred = predict(p) + (offsets[String(p.category)] ?? 0);
      errors.push(Math.abs(Math.log(p.mcap_usd!) - pred));
    }
  }
  return { med: median(errors), mean: mean(errors) };
}

function fitValueLeg(snapshot: Snapshot): FitLeg {
  const train = fitTrainSet(snapshot);
  const beta2 = ols(train.map((p) => [1, Math.log(p.tvl_usd)]), train.map((p) => Math.log(p.mcap_usd!)));
  const beta: [number, number] = [beta2[0], beta2[1]];
  const predictBase = (p: SnapshotProtocol) => beta[0] + beta[1] * Math.log(p.tvl_usd);
  const offsets = categoryOffsets(train, predictBase);
  const variants: { name: string; g: boolean; m: boolean; c: boolean }[] = [
    { name: 'size only (log TVL)', g: false, m: false, c: false },
    { name: 'size + category offsets', g: false, m: false, c: true },
    { name: 'size + 7d growth', g: true, m: false, c: false },
    { name: 'size + maturity', g: false, m: true, c: false },
    { name: 'size + growth + maturity', g: true, m: true, c: false },
    { name: 'size + growth + maturity + category', g: true, m: true, c: true },
  ];
  const validation = variants.map((v) => {
    const two = heldOutError(train, snapshot.asOf, 2, v.g, v.m, v.c, false);
    const five = heldOutError(train, snapshot.asOf, 5, v.g, v.m, v.c, false);
    return { variant: v.name, twoFoldMed: round3(two.med), twoFoldMean: round3(two.mean), fiveFoldMed: round3(five.med), fiveFoldMean: round3(five.mean) };
  });
  const placebo = heldOutError(train, snapshot.asOf, 2, true, true, false, true);
  return { beta, offsets, trainN: train.length, validation, placeboTwoFoldMed: round3(placebo.med) };
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

// ---- Leg 2: launch odds (logistic "records a token" over all 758)
function oddsFeatures(p: SnapshotProtocol, asOf: string): number[] {
  const cats = TOP_CATEGORIES.map((c) => (p.category === c ? 1 : 0));
  return [Math.log(p.tvl_usd), ageYears(p, asOf), growthFraction(p), p.chains.length, ...cats];
}

function standardize(rows: number[][]): { means: number[]; sds: number[] } {
  const k = rows[0].length;
  const means = Array.from({ length: k }, (_, j) => mean(rows.map((r) => r[j])));
  const sds = Array.from({ length: k }, (_, j) => {
    const sd = Math.sqrt(mean(rows.map((r) => (r[j] - means[j]) ** 2)));
    return sd === 0 ? 1 : sd;
  });
  return { means, sds };
}

function trainLogistic(rows: number[][], labels: number[], means: number[], sds: number[], iters = 600): number[] {
  const k = rows[0].length;
  const w = new Array<number>(k + 1).fill(0);
  const lr = 0.2;
  const l2 = 0.001;
  for (let it = 0; it < iters; it++) {
    const grad = new Array<number>(k + 1).fill(0);
    for (let r = 0; r < rows.length; r++) {
      const v = [1, ...rows[r].map((x, j) => (x - means[j]) / sds[j])];
      const pr = sigmoid(w.reduce((t, wi, i) => t + wi * v[i], 0));
      for (let i = 0; i <= k; i++) grad[i] += (pr - labels[r]) * v[i];
    }
    for (let i = 0; i <= k; i++) w[i] -= (lr * grad[i]) / rows.length + l2 * w[i];
  }
  return w;
}

function auc(scores: number[], labels: number[]): number {
  const pos = scores.filter((_, i) => labels[i] === 1);
  const neg = scores.filter((_, i) => labels[i] === 0);
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}

function fitOddsLeg(snapshot: Snapshot): OddsLeg {
  const all = snapshot.protocols;
  const full = all.map((p) => oddsFeatures(p, snapshot.asOf));
  const { means, sds } = standardize(full);
  const labels = all.map((p) => (recordsToken(p) ? 1 : 0));
  const weights = trainLogistic(full, labels, means, sds);
  const predict = (row: number[]) => sigmoid(weights[0] + weights.slice(1).reduce((t, wi, j) => t + wi * ((row[j] - means[j]) / sds[j]), 0));
  const specs: { name: string; take: (row: number[]) => number[] }[] = [
    { name: 'log TVL only', take: (row) => [row[0]] },
    { name: 'log TVL + growth', take: (row) => [row[0], row[2]] },
    { name: 'full: TVL + age + growth + chains + category', take: (row) => row },
  ];
  const aucRows = specs.map((spec) => {
    const out: number[] = [];
    for (let f = 0; f < 2; f++) {
      const foldOf = (p: SnapshotProtocol) => [...p.slug].reduce((t, c) => t + c.charCodeAt(0), 0) % 2;
      const trIdx = all.map((p, i) => i).filter((i) => foldOf(all[i]) !== f);
      const teIdx = all.map((p, i) => i).filter((i) => foldOf(all[i]) === f);
      const trRows = trIdx.map((i) => spec.take(full[i]));
      const { means: m2, sds: s2 } = standardize(trRows);
      const w2 = trainLogistic(trRows, trIdx.map((i) => labels[i]), m2, s2);
      const scores = teIdx.map((i) => {
        const row = spec.take(full[i]);
        return sigmoid(w2[0] + w2.slice(1).reduce((t, wi, j) => t + wi * ((row[j] - m2[j]) / s2[j]), 0));
      });
      out.push(auc(scores, teIdx.map((i) => labels[i])));
    }
    return { spec: spec.name, fold0: round3(out[0]), fold1: round3(out[1]) };
  });
  return {
    weights,
    means,
    sds,
    features: ['log TVL', 'age years', '7d growth', 'chain count', ...TOP_CATEGORIES.map((c) => `cat ${c}`)],
    auc: aucRows,
    trainN: all.length,
  };
}

// ---- Board build
const CATEGORY_ACTION: Record<string, string> = {
  Dexs: 'swap a small amount through the pool and add a little liquidity on its largest chain',
  Lending: 'supply a blue-chip asset, then borrow a small amount against it to show both sides of the book',
  Yield: 'deposit into the flagship vault and let one full reward cycle complete',
  RWA: 'complete the onboarding check, then mint or hold the tokenised asset position',
  'Risk Curators': 'deposit into a curated vault and review the curator allocation it routes to',
  Perps: 'open a small hedged position and close it after one funding interval',
  Derivatives: 'open a small hedged position and close it after one funding interval',
  'Prediction Market': 'take a small position on a near-dated market and let it resolve',
  CDP: 'lock collateral, mint a small amount of the stable asset and repay half within a week',
  'CDP Manager': 'lock collateral, mint a small amount of the stable asset and repay half within a week',
  'Onchain Capital Allocator': 'deposit into the flagship allocation vault and hold through one rebalance',
  'Collateral Markets': 'supply collateral to the largest market and borrow a small amount against it',
  Restaking: 'restake a small amount through the protocol and hold through one epoch',
  Chain: 'bridge a small amount onto the chain and use one native application end to end',
  'Liquid Staking': 'stake a small amount and hold the receipt token through one reward cycle',
  Bridge: 'bridge a small amount across its busiest route and back once',
  Indexes: 'buy the index position and hold it through one rebalance',
  'Yield Aggregator': 'deposit into the top auto-compounding vault and hold through one harvest',
  'Basis Trading': 'deposit into the basis vault and hold through one funding cycle',
  Privacy: 'run one private transaction through the protocol and keep the receipt',
};

function categoryAction(category: string | null): string {
  if (category !== null && CATEGORY_ACTION[category] !== undefined) return CATEGORY_ACTION[category];
  return 'use the flagship product once end to end on its largest chain';
}

function capitalTier(tvlUsd: number): { text: string; amount: number } {
  if (tvlUsd >= 1_000_000_000) return { text: '$1,000-2,500', amount: 1500 };
  if (tvlUsd >= 100_000_000) return { text: '$250-1,000', amount: 500 };
  return { text: '$50-250', amount: 100 };
}

function holdDays(age: number | null): number {
  if (age === null) return 60;
  if (age > 730) return 90;
  if (age > 365) return 60;
  return 30;
}

function money(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

/** Six concrete farm steps, each carrying an explicit cost and time. */
export function farmSteps(p: SnapshotProtocol, asOf: string): string[] {
  const age = ageDays(asOf, p.listed_at);
  const tier = capitalTier(p.tvl_usd);
  const hold = holdDays(age);
  const chain = p.chains[0] ?? 'its largest chain';
  const secondChain = p.chains[1];
  const action = categoryAction(p.category);
  const steps = [
    `Set up a fresh wallet on ${chain} and fund it with ${tier.text} plus about $5 for gas; this takes 15 minutes and the gas is the only sunk cost.`,
    `Do the core action once: ${action}; budget ${tier.text} of capital and about 30 minutes, and save the transaction hash.`,
    `Repeat the qualifying action weekly for ${hold} days: the same ${categoryAction(p.category).split(' and ')[0]} every 7 days, about 10 minutes a week, so the position reads as a real user, not a one-off.`,
    secondChain
      ? `Mirror a smaller position on ${secondChain} (${tier.text} split across chains, 20 minutes) so activity shows on two chains instead of one.`
      : `Keep the full position on ${chain} for the whole ${hold}-day window; do not withdraw early, because airdrop snapshots reward duration, and check the position weekly (5 minutes).`,
    `Hold for ${hold} days in total and log every transaction (date, amount, hash) in one note; logging takes 2 minutes per action and is what lets you prove the farm later.`,
    `Never pay anyone to claim: if a token launches, claim only through the protocol's own published link, double-check the contract address, and expect the claim itself to cost only network gas (about $1-3).`,
  ];
  return steps.map((s) => (s.length > 600 ? s.slice(0, 597) + '...' : s));
}

/** Scenario farm economics: airdrop pool assumed at 2% of fitted value, with
 *  square-root dilution as TVL grows (bigger TVL, more farmers, sublinearly).
 *  A scenario, labelled as such in the UI - never a promise. */
function farmEconomics(fittedUsd: number, tvlUsd: number): { poolUsd: number; evPer1000Usd: number } {
  const poolUsd = 0.02 * fittedUsd;
  const dilution = 1 / Math.sqrt(1 + tvlUsd / 100_000_000);
  const evPer1000Usd = poolUsd * (1000 / tvlUsd) * dilution * 1000;
  return { poolUsd: Math.round(poolUsd), evPer1000Usd: Math.round(evPer1000Usd * 100) / 100 };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const fit = fitValueLeg(snapshot);
  const odds = fitOddsLeg(snapshot);
  const fittedOf = (p: SnapshotProtocol) =>
    Math.exp(fit.beta[0] + fit.beta[1] * Math.log(p.tvl_usd) + (fit.offsets[String(p.category)] ?? 0));
  const probOf = (p: SnapshotProtocol) => {
    const row = oddsFeatures(p, snapshot.asOf);
    return sigmoid(odds.weights[0] + odds.weights.slice(1).reduce((t, wi, j) => t + wi * ((row[j] - odds.means[j]) / odds.sds[j]), 0));
  };
  const watch = new Set(snapshot.watchlist);
  const pure = snapshot.protocols.filter(isPurePreToken);
  const rows: BoardRow[] = pure
    .map((p) => {
      const fitted = fittedOf(p);
      const prob = probOf(p);
      const ev = fitted * prob;
      const age = ageDays(snapshot.asOf, p.listed_at);
      const econ = farmEconomics(fitted, p.tvl_usd);
      const growth = growthFraction(p);
      const maturity = age === null ? 0.5 : age / 365 / (age / 365 + 1);
      return {
        slug: p.slug,
        name: p.name,
        rank: 0,
        implied_value_usd: Math.max(1, Math.round(ev)),
        fitted_value_usd: Math.max(1, Math.round(fitted)),
        launch_prob: Math.round(prob * 1000) / 1000,
        tvl_usd: p.tvl_usd,
        change_7d: p.change_7d,
        age_days: age,
        category: p.category,
        chains: p.chains,
        watchlist: watch.has(p.slug),
        factors: {
          size: round3(fit.beta[0] + fit.beta[1] * Math.log(p.tvl_usd)),
          categoryMult: round3(Math.exp(fit.offsets[String(p.category)] ?? 0)),
          growth: round3(growth),
          maturity: round3(maturity),
          chains: p.chains.length,
        },
        farm_steps: farmSteps(p, snapshot.asOf),
        farmPoolUsd: econ.poolUsd,
        farmEvPer1000Usd: econ.evPer1000Usd,
      };
    })
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((row, i) => {
    row.rank = i + 1;
  });
  // Keep implied values non-increasing after rounding (sort already ensures
  // this, but rounding can only preserve order, never invert it).
  // Live anchors: every protocol that records a token, richest first
  // (null market cap sorts last). They anchor the size curve; they are
  // never ranked as pre-token.
  const live: LiveAnchor[] = snapshot.protocols
    .filter((p) => recordsToken(p))
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }))
    .sort((a, b) => (b.mcap_usd ?? -1) - (a.mcap_usd ?? -1));
  const excluded: ExcludedRow[] = snapshot.protocols
    .filter((p) => !recordsToken(p) && exclusionReason(p) !== null)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason: exclusionReason(p)! }))
    .sort((a, b) => b.tvl_usd - a.tvl_usd);
  const radar: RadarData = {
    meta: {
      asOf: snapshot.asOf,
      source: snapshot.source,
      floorUsd: snapshot.floorUsd,
      model: MODEL_VERSION,
      pureN: rows.length,
      liveN: live.length,
      excludedN: excluded.length,
      totalN: snapshot.protocols.length,
      topEvUsd: rows[0]?.implied_value_usd ?? 0,
    },
    fit,
    odds,
    rows,
    live,
    excluded,
    watchlist: snapshot.watchlist,
  };
  return { board: rows, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `board holds ${board.length} rows, the gate needs at least 100`;
  const seen = new Set<string>();
  for (let i = 0; i < board.length; i++) {
    const row = board[i];
    if (row.rank !== i + 1) return `row ${row.slug} has rank ${row.rank}, expected ${i + 1}`;
    if (seen.has(row.slug)) return `duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (!(row.implied_value_usd > 0) || !Number.isInteger(row.implied_value_usd)) return `row ${row.slug} has a bad implied value`;
    if (i > 0 && row.implied_value_usd > board[i - 1].implied_value_usd) return `implied value rises at rank ${row.rank}`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug} has ${row.farm_steps.length} farm steps`;
    for (const s of row.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `row ${row.slug} has a farm step of ${s.trim().length} chars`;
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  return null;
}

/** The dashboard's data file: one global, no network, no external URLs. */
export function dataScript(radar: RadarData): string {
  return `window.TOKEN_RADAR = ${JSON.stringify(radar)};\n`;
}

export { money };
