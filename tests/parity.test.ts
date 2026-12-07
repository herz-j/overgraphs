// The TypeScript must reproduce what the Python produced, on the snapshots in
// tests/reference/ (chosen for their oddities: see scripts/reference.py).
// Until this passes, the Python stays.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { INPUT_METHODS, REGIONS } from "../src/lib/constants.ts";
import { rankWeights, rowsFrom, siteTable } from "../src/lib/analyse.ts";
import { overviews } from "../src/lib/overview.ts";
import { readSnapshot } from "../src/data.ts";

const REFERENCE = new URL("./reference/", import.meta.url);

const files = readdirSync(REFERENCE).filter((f) => f.endsWith(".json.gz")).sort();

/** Up to `limit` differences between two lists, described, rather than one unreadable diff of 4,000 rows. */
function differences(actual: readonly unknown[], expected: readonly unknown[], limit = 5): string[] {
  const out: string[] = [];
  if (actual.length !== expected.length) out.push(`length ${actual.length}, expected ${expected.length}`);
  for (let i = 0; i < Math.min(actual.length, expected.length) && out.length < limit; i++) {
    if (!Bun.deepEquals(actual[i], expected[i])) {
      out.push(`#${i}\n  got      ${JSON.stringify(actual[i])}\n  expected ${JSON.stringify(expected[i])}`);
    }
  }
  return out;
}

test("there is reference output to check against", () => {
  expect(files.length).toBeGreaterThan(0);
});

for (const file of files) {
  const ref = JSON.parse(gunzipSync(readFileSync(new URL(file, REFERENCE))).toString());
  const snapshot = readSnapshot(ref.date);

  describe(ref.date, () => {
    test("site table: rows, region averages, fear factor", () => {
      expect(differences(siteTable(snapshot), ref.rates.rows)).toEqual([]);
    });

    // null in the reference means the Python crashed on this snapshot
    test.skipIf(ref.overview === null)("overview tabs", () => {
      const ours = overviews(snapshot);
      const keys = Object.keys(ref.overview.slices);
      expect(Object.keys(ours.slices).sort()).toEqual([...keys].sort());
      const bad = keys.filter((k) => !Bun.deepEquals(ours.slices[k], ref.overview.slices[k]));
      expect(bad.slice(0, 5).map((k) => `${k}\n  got      ${JSON.stringify(ours.slices[k])}\n  expected ${JSON.stringify(ref.overview.slices[k])}`)).toEqual([]);
      for (const hero of Object.keys(ref.overview.heroes)) {
        expect({ hero, ledger: ours.heroes[hero] }).toEqual({ hero, ledger: ref.overview.heroes[hero] });
      }
    });

    test("rank weights", () => {
      const rows = rowsFrom(snapshot);
      for (const [key, expected] of Object.entries<any>(ref.weights)) {
        const [input, region] = key.split("|") as [(typeof INPUT_METHODS)[number], (typeof REGIONS)[number]];
        const got = rankWeights(rows, input, region);
        if (expected.weights === null) {
          expect({ key, ...got }).toEqual({ key, ...expected });
          continue;
        }
        expect(got.weights).not.toBeNull();
        expect(got.fit.heroes).toBe(expected.fit.heroes);
        // Two different solvers agree to many decimals, not to the last bit,
        // and the fit numbers were rounded to 6 places, so allow one step.
        for (const [rank, w] of Object.entries<number>(expected.weights)) {
          expect(got.weights![rank as keyof typeof got.weights]).toBeCloseTo(w, 9);
        }
        const fit = got.fit as { sum: number; max_residual: number };
        expect(Math.abs(fit.sum - expected.fit.sum)).toBeLessThanOrEqual(1.000001e-6);
        expect(Math.abs(fit.max_residual - expected.fit.max_residual)).toBeLessThanOrEqual(1.000001e-6);
      }
    });
  });
}
