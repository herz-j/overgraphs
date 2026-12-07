// The helpers that stand in for pandas and numpy. Expected values were taken
// from pandas 3.0 / numpy 2.4 directly, not worked out by hand.
//
// The parity test can't check the rounding rule: in real data an average of
// three one-decimal values, or a fear factor over 53-54 heroes, never lands
// exactly on a half. These cases pin it anyway, for when something new does.

import { expect, test } from "bun:test";
import { averageRank, indexOfExtreme, leastSquares, meanStrict, roundLikePandas } from "../src/lib/maths.ts";

test("rounds like pandas .round(1)", () => {
  const cases: [number, number][] = [
    [0.25, 0.2],     // half: to the even neighbour
    [2.25, 2.2],
    [2.35, 2.4],
    [-2.25, -2.2],
    [-0.15, -0.2],
    [0.15, 0.2],     // stored as 0.1499…, but ×10 lands exactly on 1.5
    [1.45, 1.4],
    [50.05, 50.0],   // stored as 50.0499…, ×10 stays below 500.5
    [53.400000000000006, 53.4],
    [12.349999999999, 12.3],
  ];
  for (const [x, expected] of cases) expect([x, roundLikePandas(x, 1)]).toEqual([x, expected]);
});

test("ranks like pandas rank(): ties averaged, missing left out", () => {
  expect(averageRank([52, 50, null, 52, 49, 52])).toEqual([4, 2, null, 4, 1, 4]);
});

test("a strict mean is missing if anything is", () => {
  expect(meanStrict([1, 2, 3])).toBe(2);
  expect(meanStrict([1, null, 3])).toBeNull();
  expect(meanStrict([])).toBeNull();
});

test("the first of tied extremes wins, missing values are skipped", () => {
  expect(indexOfExtreme([null, 3, 5, 5, 1], "max")).toBe(2);
  expect(indexOfExtreme([null, 3, 5, 1, 1], "min")).toBe(3);
  expect(indexOfExtreme([null, null], "max")).toBe(-1);
});

test("least squares matches numpy lstsq", () => {
  const x = leastSquares([[1, 2], [3, 4], [5, 7]], [1, 2, 2.5]);
  expect(x[0]).toBeCloseTo(-0.14285714285714216, 12);
  expect(x[1]).toBeCloseTo(0.49999999999999944, 12);
});
