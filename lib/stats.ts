// Small deterministic statistics kit for the radar: ridge least squares, logistic regression,
// two-fold held-out scoring and a seeded shuffle for placebo terms. Standard library only,
// no Math.random and no clock reads, so every run over the same snapshot is byte-identical.

/** mulberry32: a tiny seeded PRNG, used for the placebo shuffle and nothing else. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a hash of a slug, mapped to fold 0 or 1: the deterministic held-out split. */
export function foldOf(slug: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % 2;
}

/** Solve A x = b for a small dense system by Gaussian elimination with partial pivoting. */
export function solveLinear(aIn: number[][], bIn: number[]): number[] {
  const n = bIn.length;
  const a = aIn.map((row) => [...row]);
  const b = [...bIn];
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r]![col]!) > Math.abs(a[pivot]![col]!)) pivot = r;
    if (pivot !== col) {
      [a[col], a[pivot]] = [a[pivot]!, a[col]!];
      [b[col], b[pivot]] = [b[pivot]!, b[col]!];
    }
    const d = a[col]![col]!;
    if (Math.abs(d) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r]![col]! / d;
      if (f === 0) continue;
      for (let c = col; c < n; c++) a[r]![c]! -= f * a[col]![c]!;
      b[r]! -= f * b[col]!;
    }
  }
  return b.map((v, i) => (Math.abs(a[i]![i]!) < 1e-12 ? 0 : v / a[i]![i]!));
}

export interface RidgeFit {
  coef: number[]; // coef[0] is the intercept
  predict: (x: number[]) => number;
}

/** Ridge least squares on standardized columns; the intercept is left unpenalized. */
export function ridgeFit(xs: number[][], ys: number[], lambda = 1e-3): RidgeFit {
  const n = xs.length;
  const p = xs[0]!.length;
  const means: number[] = [];
  const sds: number[] = [];
  for (let j = 0; j < p; j++) {
    const m = xs.reduce((s, x) => s + x[j]!, 0) / n;
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x[j]! - m) ** 2, 0) / n) || 1;
    means.push(m);
    sds.push(sd);
  }
  const z = xs.map((x) => x.map((v, j) => (v - means[j]!) / sds[j]!));
  const yMean = ys.reduce((s, v) => s + v, 0) / n;
  const yc = ys.map((v) => v - yMean);
  const gram: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const rhs: number[] = new Array<number>(p).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < p; j++) {
      rhs[j]! += z[i]![j]! * yc[i]!;
      for (let k = 0; k < p; k++) gram[j]![k]! += z[i]![j]! * z[i]![k]!;
    }
  }
  for (let j = 0; j < p; j++) gram[j]![j]! += lambda * n;
  const beta = solveLinear(gram, rhs);
  const coef = [yMean - beta.reduce((s, bj, j) => s + (bj * means[j]!) / sds[j]!, 0), ...beta.map((bj, j) => bj / sds[j]!)];
  return {
    coef,
    predict: (x: number[]) => coef[0]! + x.reduce((s, v, j) => s + coef[j + 1]! * v, 0),
  };
}

/** Mean absolute percentage error on the original (exp) scale, as a fraction. */
export function mapeExp(predLog: number[], trueLog: number[]): number {
  let s = 0;
  for (let i = 0; i < predLog.length; i++) {
    const t = Math.exp(trueLog[i]!);
    s += Math.abs(Math.exp(predLog[i]!) - t) / t;
  }
  return s / predLog.length;
}

/** Coefficient of determination on the log scale. */
export function r2Log(predLog: number[], trueLog: number[]): number {
  const m = trueLog.reduce((s, v) => s + v, 0) / trueLog.length;
  const ssTot = trueLog.reduce((s, v) => s + (v - m) ** 2, 0);
  const ssRes = trueLog.reduce((s, v, i) => s + (v - predLog[i]!) ** 2, 0);
  return ssTot === 0 ? 0 : 1 - ssRes / ssTot;
}

export interface LogisticFit {
  coef: number[];
  predict: (x: number[]) => number;
}

/** Logistic regression by full-batch gradient descent on standardized columns; fixed step budget. */
export function logisticFit(xs: number[][], ys: number[], steps = 400, lr = 0.5, l2 = 1e-3): LogisticFit {
  const n = xs.length;
  const p = xs[0]!.length;
  const means: number[] = [];
  const sds: number[] = [];
  for (let j = 0; j < p; j++) {
    const m = xs.reduce((s, x) => s + x[j]!, 0) / n;
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x[j]! - m) ** 2, 0) / n) || 1;
    means.push(m);
    sds.push(sd);
  }
  const z = xs.map((x) => x.map((v, j) => (v - means[j]!) / sds[j]!));
  const w = new Array<number>(p).fill(0);
  let b = Math.log(Math.max(1e-6, ys.reduce((s, v) => s + v, 0) / n) / Math.max(1e-6, 1 - ys.reduce((s, v) => s + v, 0) / n));
  const sig = (t: number) => 1 / (1 + Math.exp(-t));
  for (let step = 0; step < steps; step++) {
    const gw = new Array<number>(p).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      const eta = b + z[i]!.reduce((s, v, j) => s + w[j]! * v, 0);
      const err = sig(eta) - ys[i]!;
      gb += err;
      for (let j = 0; j < p; j++) gw[j]! += err * z[i]![j]!;
    }
    b -= (lr * gb) / n;
    for (let j = 0; j < p; j++) w[j]! -= lr * (gw[j]! / n + l2 * w[j]!);
  }
  const coef = [b - w.reduce((s, wj, j) => s + (wj * means[j]!) / sds[j]!, 0), ...w.map((wj, j) => wj / sds[j]!)];
  return {
    coef,
    predict: (x: number[]) => sig(coef[0]! + x.reduce((s, v, j) => s + coef[j + 1]! * v, 0)),
  };
}

/** Area under the ROC curve by the rank statistic; ties count half. */
export function auc(scores: number[], labels: number[]): number {
  const pos = scores.filter((_, i) => labels[i] === 1);
  const neg = scores.filter((_, i) => labels[i] === 0);
  if (pos.length === 0 || neg.length === 0) return 0.5;
  let wins = 0;
  for (const p of pos) for (const q of neg) wins += p > q ? 1 : p === q ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}

/** Brier score: mean squared probability error. */
export function brier(scores: number[], labels: number[]): number {
  return scores.reduce((s, v, i) => s + (v - labels[i]!) ** 2, 0) / scores.length;
}

/** A deterministic Fisher-Yates shuffle of a copy, for placebo terms. */
export function shuffled<T>(values: T[], seed: number): T[] {
  const out = [...values];
  const rnd = seededRandom(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Round to a fixed number of decimals, deterministically (half away from zero via Math.round). */
export function roundTo(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}
