// Small number helpers, each written to give exactly what pandas/numpy gave,
// because tests/reference/ holds the pandas output and the site's numbers
// must not change in the move. Where JavaScript's default differs from
// pandas, the difference is spelled out.

/**
 * Round the way pandas `.round(decimals)` does.
 *
 * Two differences from Math.round: halves go to the even neighbour (2.25 ->
 * 2.2, 2.35 -> 2.4) rather than always up, and the scaling is done the way
 * numpy does it (multiply, round to a whole number, divide), so the floating
 * point lands on the same side as it did in Python.
 */
export function roundLikePandas(x: number, decimals = 1): number {
  const scale = 10 ** decimals;
  const y = x * scale;
  const floor = Math.floor(y);
  const diff = y - floor;
  let whole: number;
  if (diff < 0.5) whole = floor;
  else if (diff > 0.5) whole = floor + 1;
  else whole = floor % 2 === 0 ? floor : floor + 1;
  return whole / scale;
}

/**
 * Round the way Python's built-in `round(x, decimals)` does: to the nearest
 * decimal of the exact stored value. Used only where the Python called the
 * built-in rather than pandas (the rank-weights fit numbers).
 */
export function roundLikePython(x: number, decimals: number): number {
  return Number(x.toFixed(decimals));
}

/**
 * Average that refuses to guess: if any value is missing, so is the result.
 * pandas `mean(skipna=False)`. Averaging two regions and calling it all three
 * would quietly change what "all regions" means.
 */
export function meanStrict(values: readonly (number | null)[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const v of values) {
    if (v === null) return null;
    sum += v;
  }
  return sum / values.length;
}

/**
 * Rank from 1 (smallest) upwards, as pandas `rank()` does by default: tied
 * values share the average of the places they occupy (two heroes tied for
 * 3rd and 4th both get 3.5), and a missing value gets no rank at all.
 */
export function averageRank(values: readonly (number | null)[]): (number | null)[] {
  const order = values
    .map((value, index) => ({ value, index }))
    .filter((e): e is { value: number; index: number } => e.value !== null)
    .sort((a, b) => a.value - b.value);

  const ranks: (number | null)[] = values.map(() => null);
  let start = 0;
  while (start < order.length) {
    let end = start;
    while (end + 1 < order.length && order[end + 1]!.value === order[start]!.value) end++;
    // places start+1 .. end+1, averaged
    const shared = (start + 1 + end + 1) / 2;
    for (let i = start; i <= end; i++) ranks[order[i]!.index] = shared;
    start = end + 1;
  }
  return ranks;
}

/**
 * Position of the largest (or smallest) value, skipping missing ones; the
 * first one wins a tie, as with pandas `idxmax`. -1 if there is nothing to
 * compare.
 */
export function indexOfExtreme(values: readonly (number | null)[], which: "max" | "min"): number {
  let best = -1;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === undefined) continue;
    const current = best === -1 ? null : values[best]!;
    if (current === null || (which === "max" ? v > current : v < current)) best = i;
  }
  return best;
}

/**
 * Least squares: the x that makes A·x as close to b as possible, which is
 * what numpy's `lstsq` was doing for the rank weights.
 *
 * Solved by Householder QR. The obvious shortcut (the "normal equations",
 * AᵀA·x = Aᵀb) loses accuracy when the columns of A look alike, and pick rates
 * at neighbouring ranks look very alike. QR doesn't have that problem.
 *
 * A has one row per hero and one column per rank; it needs at least as many
 * rows as columns, and no column can be a combination of the others.
 */
export function leastSquares(A: readonly (readonly number[])[], b: readonly number[]): number[] {
  const m = A.length;
  const n = A[0]?.length ?? 0;
  if (m < n) throw new Error(`least squares needs at least ${n} rows, got ${m}`);

  const R = A.map((row) => [...row]);
  const y = [...b];

  for (let k = 0; k < n; k++) {
    let norm = 0;
    for (let i = k; i < m; i++) norm += R[i]![k]! ** 2;
    norm = Math.sqrt(norm);
    if (norm === 0) throw new Error(`column ${k} is all zeros`);

    // The reflection that folds column k onto the diagonal.
    const alpha = R[k]![k]! > 0 ? -norm : norm;
    const v = new Array<number>(m).fill(0);
    for (let i = k; i < m; i++) v[i] = R[i]![k]!;
    v[k]! -= alpha;
    let vv = 0;
    for (let i = k; i < m; i++) vv += v[i]! ** 2;

    for (let j = k; j < n; j++) {
      let s = 0;
      for (let i = k; i < m; i++) s += v[i]! * R[i]![j]!;
      s = (2 * s) / vv;
      for (let i = k; i < m; i++) R[i]![j]! -= s * v[i]!;
    }
    let s = 0;
    for (let i = k; i < m; i++) s += v[i]! * y[i]!;
    s = (2 * s) / vv;
    for (let i = k; i < m; i++) y[i]! -= s * v[i]!;
  }

  // R is now triangular: solve from the bottom row up.
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i]!;
    for (let j = i + 1; j < n; j++) s -= R[i]![j]! * x[j]!;
    x[i] = s / R[i]![i]!;
  }
  return x;
}
