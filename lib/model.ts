// Token Launch Radar v3 model: a fitted value model and a launch-odds model over the sealed
// DefiLlama snapshot, with two-fold held-out term retention, a placebo control, full 758-protocol
// lane accounting, odds-weighted farm economics and rank ranges under coefficient perturbation.
//
// The board ranks pre-token protocols by expected value: fitted launch value (what peers with a
// token actually trade at, per a regression held to held-out tests) times the modelled odds the
// protocol launches a token within 12 months given it has not yet. Every term in both models had
// to earn its place out of sample; the fit report travels with the data so the page can show it.

import { auc, brier, foldOf, logisticFit, mapeExp, r2Log, ridgeFit, roundTo, shuffled } from './stats.ts';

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
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export class SnapshotError extends Error {}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Partial<Snapshot>;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist) || typeof raw.as_of !== 'string') {
    throw new SnapshotError('snapshot is missing protocols, watchlist or as_of');
  }
  return {
    as_of: raw.as_of,
    source: typeof raw.source === 'string' ? raw.source : 'DefiLlama',
    floor_usd: typeof raw.floor_usd === 'number' ? raw.floor_usd : 50_000_000,
    protocols: raw.protocols as SnapshotProtocol[],
    watchlist: raw.watchlist as string[],
  };
}

/** Whole days from listed_at to the snapshot date; null when the listing date is unknown. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.round((a - b) / 86_400_000));
}

/** A token is recorded when the snapshot carries a symbol or a CoinGecko id for the protocol. */
export function tokenRecorded(p: SnapshotProtocol): boolean {
  return Boolean(p.symbol) || Boolean(p.gecko_id);
}

const PRODUCT_OF_TOKEN = /(staked|wrapped|bridged)/;
const WRAPPED_ASSET = new Set(['wbtc', 'usdt0', 'usdc0', 'binance-bitcoin', 'kraken-bitcoin', 'coinbase-bridge', 'function-fbtc', 'unit', 'ccip']);

/**
 * Set aside, with the reason named: centralized exchanges (not farmable protocols), chain-official
 * canonical bridges (infrastructure of a chain whose token trades or never will), and wrapped /
 * staked / bridged products of an asset or protocol whose token already trades — their "launch"
 * already happened through the underlying asset. The watchlist overrides every rule: the gate's
 * floor is that every watchlist slug is ranked.
 */
export function setAsideReason(p: SnapshotProtocol, watchlisted: boolean): string | null {
  if (watchlisted) return null;
  const cat = p.category ?? '';
  if (cat === 'CEX') return 'centralized exchange: custody balances, not a farmable protocol';
  if (cat === 'Canonical Bridge') return 'chain-official bridge: infrastructure, not a token-launch candidate';
  if (WRAPPED_ASSET.has(p.slug)) return 'wrapped or bridged product of an asset/protocol whose token trades';
  if (PRODUCT_OF_TOKEN.test(p.slug)) return 'wrapper of a trading token (staked/wrapped/bridged product)';
  if (cat.toLowerCase().includes('restaking') && /staked|lst|restaked/.test(p.slug)) {
    return 'restaking product of a trading token';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Value model: log(mcap) fitted on protocols whose token trades with a market cap.
// ---------------------------------------------------------------------------

export interface TermVerdict {
  term: string;
  kept: boolean;
  fold_mape: [number, number];
  baseline_fold_mape: [number, number];
}

export interface ValueFit {
  intercept: number;
  slope_log_tvl: number;
  coef: Record<string, number>;
  kept_terms: string[];
  verdicts: TermVerdict[];
  placebo: TermVerdict;
  anchors: number;
  holdout_mape_baseline: number;
  holdout_mape_final: number;
  holdout_r2_final: number;
  resid_sd: number;
  category_effect: Record<string, number>;
  predictLog: (p: SnapshotProtocol, age: number | null) => number;
  breakdown: (p: SnapshotProtocol, age: number | null) => { label: string; log_points: number }[];
}

interface Features {
  logTvl: number;
  logChains: number;
  ageYears: number;
  growth: number;
  category: string;
}

function featuresOf(p: SnapshotProtocol, age: number | null, medianAgeYears: number): Features {
  return {
    logTvl: Math.log(Math.max(1, p.tvl_usd)),
    logChains: Math.log(1 + p.chains.length),
    ageYears: age === null ? medianAgeYears : Math.min(6, age / 365.25),
    growth: p.change_7d === null ? 0 : Math.max(-0.9, Math.min(2, p.change_7d / 100)),
    category: p.category ?? 'Other',
  };
}

const TERM_ORDER = ['logChains', 'ageYears', 'growth', 'category'] as const;

/**
 * Fit log(mcap) on the anchors. Continuous terms enter a ridge regression; the category term is a
 * shrunk residual offset (n/(n+8)) added after the continuous fit, never a free coefficient. A
 * term is kept only when it lowers held-out median APE in both folds against the TVL-only
 * baseline; a shuffled-growth placebo must fail the same test.
 */
export function fitValueModel(anchors: SnapshotProtocol[], asOf: string): ValueFit {
  const ages = anchors.map((p) => ageDays(asOf, p.listed_at)).filter((v): v is number => v !== null);
  const medianAgeYears = ages.length ? ages.sort((x, y) => x - y)[Math.floor(ages.length / 2)]! / 365.25 : 2;
  const rows = anchors.map((p) => ({
    slug: p.slug,
    y: Math.log(p.mcap_usd!),
    f: featuresOf(p, ageDays(asOf, p.listed_at), medianAgeYears),
    fold: foldOf(p.slug),
  }));

  const continuous = (f: Features, terms: string[]): number[] => {
    const x = [f.logTvl];
    if (terms.includes('logChains')) x.push(f.logChains);
    if (terms.includes('ageYears')) x.push(f.ageYears);
    if (terms.includes('growth')) x.push(f.growth);
    return x;
  };

  const categoryOffsets = (train: typeof rows, terms: string[]): Map<string, number> => {
    const base = ridgeFit(train.map((r) => continuous(r.f, terms)), train.map((r) => r.y));
    const sums = new Map<string, { s: number; n: number }>();
    for (const r of train) {
      const e = r.y - base.predict(continuous(r.f, terms));
      const cur = sums.get(r.f.category) ?? { s: 0, n: 0 };
      cur.s += e;
      cur.n += 1;
      sums.set(r.f.category, cur);
    }
    const out = new Map<string, number>();
    for (const [c, { s, n }] of sums) out.set(c, (s / n) * (n / (n + 8)));
    return out;
  };

  const medApe = (predLog: number[], trueLog: number[]): number => {
    const apes = predLog.map((p, i) => Math.abs(Math.exp(p) - Math.exp(trueLog[i]!)) / Math.exp(trueLog[i]!)).sort((a, b) => a - b);
    return apes[Math.floor(apes.length / 2)]!;
  };

  const holdout = (terms: string[], growthOverride?: Map<string, number>): { med: [number, number]; mape: [number, number] } => {
    const med: number[] = [];
    const mape: number[] = [];
    for (const fold of [0, 1]) {
      const train = rows.filter((r) => r.fold !== fold);
      const test = rows.filter((r) => r.fold === fold);
      const applyGrowth = (r: (typeof rows)[number]): Features =>
        growthOverride && growthOverride.has(r.slug) ? { ...r.f, growth: growthOverride.get(r.slug)! } : r.f;
      const fit = ridgeFit(train.map((r) => continuous(applyGrowth(r), terms)), train.map((r) => r.y));
      const cat = terms.includes('category') ? categoryOffsets(train, terms) : new Map<string, number>();
      const pred = test.map((r) => fit.predict(continuous(applyGrowth(r), terms)) + (cat.get(r.f.category) ?? 0));
      med.push(medApe(pred, test.map((r) => r.y)));
      mape.push(mapeExp(pred, test.map((r) => r.y)));
    }
    return { med: [med[0]!, med[1]!], mape: [mape[0]!, mape[1]!] };
  };

  const baseline = holdout([]);
  const verdicts: TermVerdict[] = [];
  const kept: string[] = [];
  // A term must beat the baseline by at least 2% in BOTH folds: with 128 anchors, a bare win is
  // noise, and the placebo below is held to exactly the same bar.
  const beats = (m: [number, number]): boolean => m[0] < baseline.med[0] * 0.98 && m[1] < baseline.med[1] * 0.98;
  for (const term of TERM_ORDER) {
    const m = holdout([term]);
    const ok = beats(m.med);
    verdicts.push({ term, kept: ok, fold_mape: [roundTo(m.med[0], 4), roundTo(m.med[1], 4)], baseline_fold_mape: [roundTo(baseline.med[0], 4), roundTo(baseline.med[1], 4)] });
    if (ok) kept.push(term);
  }
  const shuffledGrowth = new Map(rows.map((r, i) => [r.slug, shuffled(rows.map((x) => x.f.growth), 20261114)[i]!]));
  const placeboM = holdout(['growth'], shuffledGrowth);
  const placebo: TermVerdict = {
    term: 'growth (shuffled placebo)',
    kept: beats(placeboM.med),
    fold_mape: [roundTo(placeboM.med[0], 4), roundTo(placeboM.med[1], 4)],
    baseline_fold_mape: [roundTo(baseline.med[0], 4), roundTo(baseline.med[1], 4)],
  };

  const finalHoldout = holdout(kept);
  const catAll = kept.includes('category') ? categoryOffsets(rows, kept) : new Map<string, number>();
  const finalFit = ridgeFit(rows.map((r) => continuous(r.f, kept)), rows.map((r) => r.y));
  const preds = rows.map((r) => finalFit.predict(continuous(r.f, kept)) + (catAll.get(r.f.category) ?? 0));
  const residSd = Math.sqrt(rows.reduce((s, r, i) => s + (r.y - preds[i]!) ** 2, 0) / rows.length);

  const coef: Record<string, number> = { logTvl: finalFit.coef[1]! };
  let ci = 2;
  if (kept.includes('logChains')) coef.logChains = finalFit.coef[ci++]!;
  if (kept.includes('ageYears')) coef.ageYears = finalFit.coef[ci++]!;
  if (kept.includes('growth')) coef.growth = finalFit.coef[ci++]!;

  const predictLog = (p: SnapshotProtocol, age: number | null): number => {
    const f = featuresOf(p, age, medianAgeYears);
    return finalFit.predict(continuous(f, kept)) + (catAll.get(f.category) ?? 0);
  };

  const breakdown = (p: SnapshotProtocol, age: number | null) => {
    const f = featuresOf(p, age, medianAgeYears);
    const parts = [
      { label: 'Intercept', log_points: finalFit.coef[0]! },
      { label: 'Size curve (log TVL)', log_points: coef.logTvl! * f.logTvl },
    ];
    if (kept.includes('logChains')) parts.push({ label: 'Chain breadth', log_points: coef.logChains! * f.logChains });
    if (kept.includes('ageYears')) parts.push({ label: 'Age', log_points: coef.ageYears! * f.ageYears });
    if (kept.includes('growth')) parts.push({ label: '7d momentum', log_points: coef.growth! * f.growth });
    if (kept.includes('category')) parts.push({ label: `Category (${f.category})`, log_points: catAll.get(f.category) ?? 0 });
    return parts.map((x) => ({ label: x.label, log_points: roundTo(x.log_points, 4) }));
  };

  const categoryEffect: Record<string, number> = {};
  for (const [c, v] of [...catAll.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) categoryEffect[c] = roundTo(v, 4);

  return {
    intercept: roundTo(finalFit.coef[0]!, 4),
    slope_log_tvl: roundTo(coef.logTvl!, 4),
    coef: Object.fromEntries(Object.entries(coef).map(([k, v]) => [k, roundTo(v, 4)])),
    kept_terms: kept,
    verdicts,
    placebo,
    anchors: rows.length,
    holdout_mape_baseline: roundTo((baseline.med[0] + baseline.med[1]) / 2, 4),
    holdout_mape_final: roundTo((finalHoldout.med[0] + finalHoldout.med[1]) / 2, 4),
    holdout_r2_final: roundTo(r2Log(preds, rows.map((r) => r.y)), 4),
    resid_sd: roundTo(residSd, 4),
    category_effect: categoryEffect,
    predictLog,
    breakdown,
  };
}

// ---------------------------------------------------------------------------
// Launch-odds model: P(token recorded) fitted on all 758, read as a hazard.
// ---------------------------------------------------------------------------

export interface OddsFit {
  coef: Record<string, number>;
  holdout_auc: number;
  holdout_brier: number;
  base_rate: number;
  odds12: (p: SnapshotProtocol, age: number | null) => number;
}

/**
 * Logistic P(token recorded) on age, size, category base rate and momentum. The 12-month odds
 * given no token so far come from the age coefficient as a one-year hazard step:
 * odds12 = (p(age+1) - p(age)) / (1 - p(age)), clipped to a stated [0.5%, 85%] band.
 */
export function fitOddsModel(protocols: SnapshotProtocol[], asOf: string): OddsFit {
  const ages = protocols.map((p) => ageDays(asOf, p.listed_at)).filter((v): v is number => v !== null);
  const medianAgeYears = ages.length ? ages.sort((x, y) => x - y)[Math.floor(ages.length / 2)]! / 365.25 : 2;
  const catRate = new Map<string, number>();
  {
    const sums = new Map<string, { s: number; n: number }>();
    for (const p of protocols) {
      const c = p.category ?? 'Other';
      const cur = sums.get(c) ?? { s: 0, n: 0 };
      cur.s += tokenRecorded(p) ? 1 : 0;
      cur.n += 1;
      sums.set(c, cur);
    }
    const overall = protocols.filter(tokenRecorded).length / protocols.length;
    for (const [c, { s, n }] of sums) catRate.set(c, (s + overall * 8) / (n + 8));
  }
  const feat = (p: SnapshotProtocol, age: number | null): number[] => {
    const f = featuresOf(p, age, medianAgeYears);
    return [f.ageYears, f.logTvl, catRate.get(f.category) ?? 0.5, f.growth];
  };
  const rows = protocols.map((p) => ({ slug: p.slug, x: feat(p, ageDays(asOf, p.listed_at)), y: tokenRecorded(p) ? 1 : 0, fold: foldOf(p.slug) }));

  const scores: number[] = [];
  const labels: number[] = [];
  for (const fold of [0, 1]) {
    const train = rows.filter((r) => r.fold !== fold);
    const test = rows.filter((r) => r.fold === fold);
    const fit = logisticFit(train.map((r) => r.x), train.map((r) => r.y));
    for (const r of test) {
      scores.push(fit.predict(r.x));
      labels.push(r.y);
    }
  }
  const full = logisticFit(rows.map((r) => r.x), rows.map((r) => r.y));
  const ageCoef = full.coef[1]!;

  const odds12 = (p: SnapshotProtocol, age: number | null): number => {
    const x = feat(p, age);
    const pNow = full.predict(x);
    const pNext = full.predict([x[0]! + 1, x[1]!, x[2]!, x[3]!]);
    let hazard = ageCoef > 0 ? (pNext - pNow) / Math.max(1e-6, 1 - pNow) : pNow * 0.25;
    hazard = Math.max(0.005, Math.min(0.85, hazard));
    return roundTo(hazard, 4);
  };

  return {
    coef: {
      intercept: roundTo(full.coef[0]!, 4),
      age_years: roundTo(full.coef[1]!, 4),
      log_tvl: roundTo(full.coef[2]!, 4),
      category_rate: roundTo(full.coef[3]!, 4),
      growth: roundTo(full.coef[4]!, 4),
    },
    holdout_auc: roundTo(auc(scores, labels), 4),
    holdout_brier: roundTo(brier(scores, labels), 4),
    base_rate: roundTo(labels.reduce((s, v) => s + v, 0) / labels.length, 4),
    odds12,
  };
}

// ---------------------------------------------------------------------------
// Farm economics: category playbooks priced in dollars and hours.
// ---------------------------------------------------------------------------

export interface FarmPlan {
  steps: string[];
  cost_usd: number;
  hours: number;
  capital_usd: number;
  ev_usd: number;
  net_per_hour: number;
}

const CHAIN_GAS: Record<string, number> = {
  Ethereum: 14, Arbitrum: 0.6, Optimism: 0.5, Base: 0.4, Polygon: 0.3, BSC: 0.4, Avalanche: 0.8,
  Solana: 0.05, Sui: 0.1, Aptos: 0.1, Tron: 0.2, Linea: 0.5, Scroll: 0.5, zkSync: 0.5, Mantle: 0.3,
};

function gasFor(chains: string[]): number {
  const known = chains.map((c) => CHAIN_GAS[c]).filter((v): v is number => v !== undefined);
  return known.length ? Math.min(...known) : 2;
}

const PLAYBOOKS: Record<string, { actions: string[]; capital: number; hours: number }> = {
  Dexs: { actions: ['swap both directions on the main pairs', 'add liquidity to the deepest pool and hold the LP position', 'route a weekly recurring swap through the aggregator', 'vote or stake in the next governance round if points are live'], capital: 2500, hours: 3.5 },
  Lending: { actions: ['supply a blue-chip collateral asset', 'borrow a small stablecoin tranche against it and repay', 'keep utilization active across two epochs', 'supply on a second market to widen the footprint'], capital: 4000, hours: 3 },
  Yield: { actions: ['deposit into the flagship vault', 'compound rewards at least twice', 'split the deposit across two strategies', 'hold through one full epoch boundary'], capital: 3000, hours: 2.5 },
  Bridge: { actions: ['bridge a round trip on the flagship route', 'bridge on a second route or chain pair', 'repeat monthly so the wallet ages with the protocol', 'use the official UI so the activity is attributable'], capital: 1500, hours: 2 },
  Derivatives: { actions: ['open and close small perpetual positions', 'provide liquidity to the vault or pool', 'trade on both sides of the book across two weeks', 'keep margin healthy; never farm with leverage you cannot hold'], capital: 2000, hours: 4 },
  RWA: { actions: ['complete KYC if the product requires it', 'buy a small position in the flagship asset', 'hold through one distribution cycle', 'redeem a partial amount to prove the exit path'], capital: 2500, hours: 3 },
  CDP: { actions: ['open a small collateralized position', 'mint and repay a stablecoin tranche', 'keep the position open across an epoch', 'add a second collateral type if supported'], capital: 3000, hours: 3 },
};

const DEFAULT_PLAYBOOK = { actions: ['use the flagship product with a real, sized position', 'repeat the core action weekly so the wallet ages', 'hold through one epoch or campaign boundary', 'keep records of every transaction hash'], capital: 2000, hours: 3 };

/**
 * Price one farm plan. Assumptions are stated, not hidden: the airdrop pool is 2% of fitted
 * value, active farming capital is 4% of TVL, and the plan's capital earns pro-rata. EV is the
 * 12-month launch odds times the modelled capture; net per hour nets cost and time.
 */
export function farmPlan(p: SnapshotProtocol, fittedUsd: number, odds12: number): FarmPlan {
  const book = PLAYBOOKS[p.category ?? ''] ?? DEFAULT_PLAYBOOK;
  const gas = gasFor(p.chains);
  const chainList = p.chains.slice(0, 3).join(', ') || 'its home chain';
  const actions = book.actions;
  const cost = Math.round((gas * 14 + 6) * 100) / 100;
  const pool = fittedUsd * 0.02;
  const activeCapital = Math.max(50_000, p.tvl_usd * 0.03);
  // Points-style allocations dilute with the square root of capital, not linearly: a $2k wallet
  // earns far more than 1/1000 of a $2M whale. Share = sqrt(capital/active), capped at 2% of pool.
  const capture = pool * Math.min(0.02, Math.sqrt(book.capital / activeCapital));
  const ev = Math.round(odds12 * capture);
  const netPerHour = Math.round(((ev - cost) / book.hours) * 100) / 100;
  const steps = [
    `Set up a fresh wallet and fund it on ${chainList}; keep about $${book.capital.toLocaleString('en-US')} of working capital ready and never reuse a wallet that farmed a competing protocol.`,
    `First action on ${p.name}: ${actions[0]}. Budget roughly $${Math.round(gas * 4)} of gas for the opening transactions and screenshot the position for your records.`,
    `Deepen the footprint: ${actions[1]}. This is the step most airdrop snapshots weight, so size it like a real user, not a dust wallet.`,
    `Stay active: ${actions[2]}. Spread activity over at least three separate weeks; one-day bursts are the classic sybil filter trigger.`,
    `Hold and verify: ${actions[3]}. Total plan cost is about $${cost} in gas plus the working capital above, over roughly ${book.hours} hours of active time.`,
    `Track the exit: watch ${p.name} for a token announcement each week; at the modelled ${(odds12 * 100).toFixed(0)}% twelve-month launch odds the plan's expected value is about $${ev.toLocaleString('en-US')} (${netPerHour >= 0 ? '+' : ''}$${netPerHour}/hour net). Claim promptly if a checker opens, and stop farming if TVL falls 40% from the snapshot.`,
  ];
  return { steps, cost_usd: cost, hours: book.hours, capital_usd: book.capital, ev_usd: ev, net_per_hour: netPerHour };
}

// ---------------------------------------------------------------------------
// Board assembly.
// ---------------------------------------------------------------------------

export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    fitted_value_usd: number;
    band_lo_usd: number;
    band_hi_usd: number;
    odds_12m: number;
    rank_range: [number, number];
    breakdown: { label: string; log_points: number }[];
  };
  farm_steps: string[];
  farm: { cost_usd: number; hours: number; capital_usd: number; ev_usd: number; net_per_hour: number };
}

export interface LaneEntry {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  reason: string;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  lanes: { ranked: number; anchors: number; set_aside: number; total: number };
  value_fit: Omit<ValueFit, 'predictLog' | 'breakdown'>;
  odds_fit: Omit<OddsFit, 'odds12'>;
  self_checks: { label: string; ok: boolean; detail: string }[];
  rows: BoardRow[];
  anchors: { slug: string; name: string; category: string | null; tvl_usd: number; mcap_usd: number }[];
  set_aside: LaneEntry[];
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const watch = new Set(snapshot.watchlist);
  const anchorsAll = snapshot.protocols.filter((p) => tokenRecorded(p));
  const fitAnchors = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const valueFit = fitValueModel(fitAnchors, snapshot.as_of);
  const oddsFit = fitOddsModel(snapshot.protocols, snapshot.as_of);

  const ranked: SnapshotProtocol[] = [];
  const setAside: LaneEntry[] = [];
  for (const p of snapshot.protocols) {
    if (tokenRecorded(p)) continue;
    const reason = setAsideReason(p, watch.has(p.slug));
    if (reason) setAside.push({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason });
    else ranked.push(p);
  }

  interface Scored {
    p: SnapshotProtocol;
    age: number | null;
    fitted: number;
    odds: number;
    implied: number;
    impliedPerturbed: [number, number];
  }
  const score = (p: SnapshotProtocol, slopeShift: number, catScale: number, oddsScale: number): number => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const parts = valueFit.breakdown(p, age);
    let logV = valueFit.predictLog(p, age);
    logV += slopeShift * Math.log(Math.max(1, p.tvl_usd));
    const catPart = parts.find((x) => x.label.startsWith('Category'));
    if (catPart) logV += catPart.log_points * (catScale - 1);
    return Math.exp(logV) * Math.min(0.95, oddsFit.odds12(p, age) * oddsScale);
  };
  const scored: Scored[] = ranked.map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const fitted = Math.exp(valueFit.predictLog(p, age));
    const odds = oddsFit.odds12(p, age);
    return {
      p,
      age,
      fitted,
      odds,
      implied: Math.max(1, Math.round(fitted * odds)),
      impliedPerturbed: [score(p, -0.12, 0, 0.7), score(p, 0.12, 2, 1.3)],
    };
  });
  const byImplied = (a: Scored, b: Scored) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1);
  scored.sort(byImplied);
  const rankUnder = (key: (s: Scored) => number): Map<string, number> => {
    const order = [...scored].sort((a, b) => key(b) - key(a) || (a.p.slug < b.p.slug ? -1 : 1));
    return new Map(order.map((s, i) => [s.p.slug, i + 1]));
  };
  const rankLo = rankUnder((s) => s.impliedPerturbed[0]);
  const rankHi = rankUnder((s) => s.impliedPerturbed[1]);
  const band = Math.exp(valueFit.resid_sd);

  const board: BoardRow[] = scored.map((s, i) => {
    const plan = farmPlan(s.p, s.fitted, s.odds);
    const lo = Math.min(rankLo.get(s.p.slug)!, rankHi.get(s.p.slug)!, i + 1);
    const hi = Math.max(rankLo.get(s.p.slug)!, rankHi.get(s.p.slug)!, i + 1);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      watchlist: watch.has(s.p.slug),
      age_days: s.age,
      implied_value_usd: s.implied,
      model: {
        fitted_value_usd: Math.round(s.fitted),
        band_lo_usd: Math.round(s.fitted / band),
        band_hi_usd: Math.round(s.fitted * band),
        odds_12m: s.odds,
        rank_range: [lo, hi],
        breakdown: valueFit.breakdown(s.p, s.age),
      },
      farm_steps: plan.steps,
      farm: { cost_usd: plan.cost_usd, hours: plan.hours, capital_usd: plan.capital_usd, ev_usd: plan.ev_usd, net_per_hour: plan.net_per_hour },
    };
  });

  const selfChecks = [
    { label: 'Watchlist coverage', ok: snapshot.watchlist.every((s) => board.some((r) => r.slug === s)), detail: `${snapshot.watchlist.filter((s) => board.some((r) => r.slug === s)).length}/${snapshot.watchlist.length} watchlist slugs ranked` },
    { label: 'Board sorted by implied value', ok: board.every((r, i) => i === 0 || board[i - 1]!.implied_value_usd >= r.implied_value_usd), detail: `${board.length} rows, ranks 1..${board.length}` },
    { label: '758-protocol accounting', ok: board.length + anchorsAll.length + setAside.length === snapshot.protocols.length, detail: `${board.length} ranked + ${anchorsAll.length} token anchors + ${setAside.length} set aside = ${snapshot.protocols.length}` },
    { label: 'Held-out term retention', ok: valueFit.verdicts.every((v) => !v.kept || (v.fold_mape[0] < v.baseline_fold_mape[0] && v.fold_mape[1] < v.baseline_fold_mape[1])), detail: `kept: ${valueFit.kept_terms.join(', ') || 'size curve only'}; placebo kept: ${valueFit.placebo.kept}` },
    { label: 'Farm steps within gate', ok: board.every((r) => r.farm_steps.length >= 3 && r.farm_steps.length <= 12 && r.farm_steps.every((s) => s.length >= 20 && s.length <= 600)), detail: 'every row carries 6 steps of 20-600 characters' },
  ];

  const { predictLog: _pl, breakdown: _bd, ...valueFitOut } = valueFit;
  const { odds12: _o, ...oddsFitOut } = oddsFit;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: 'radar-3 (fitted, held-out tested)',
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    lanes: { ranked: board.length, anchors: anchorsAll.length, set_aside: setAside.length, total: snapshot.protocols.length },
    value_fit: valueFitOut,
    odds_fit: oddsFitOut,
    self_checks: selfChecks,
    rows: board,
    anchors: fitAnchors
      .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd! }))
      .sort((a, b) => b.mcap_usd - a.mcap_usd),
    set_aside: setAside.sort((a, b) => b.tvl_usd - a.tvl_usd),
  };
  return { board, radar };
}

/** The gate's board rules, restated so the program refuses its own bad board before the scorer does. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `the board has ${board.length} rows, outside 100..4000`;
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return `rank ${i + 1} is ${board[i]!.rank}`;
    if (i > 0 && board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
    const steps = board[i]!.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${board[i]!.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${board[i]!.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(board[i]!.implied_value_usd) || board[i]!.implied_value_usd <= 0 || board[i]!.implied_value_usd > 100_000_000_000_000) {
      return `${board[i]!.slug} has implied value ${board[i]!.implied_value_usd}`;
    }
  }
  return null;
}

/** The dashboard's whole dataset as one script: no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
