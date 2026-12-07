// The two overview tabs: for each rate, who holds the highest and the lowest
// value. "What is most extreme" is the thing people most want to know first,
// so these get worked out for every slice the controls can reach.

import { INPUT_METHODS, QUEUES, RANKS, REGIONS, ROLES, type Role } from "./constants.ts";
import { addFearFactor, averageRegions, rowsFrom, select } from "./analyse.ts";
import { indexOfExtreme, roundLikePython } from "./maths.ts";
import type { Row, RowWithFear, Slice, Snapshot } from "./types.ts";

/** The order the ledger reads down. Quickplay has no bans, so it stops after two. */
export const LEDGER_RATES = ["winrate", "pickrate", "banrate", "fear_factor"] as const;
export type LedgerRate = (typeof LEDGER_RATES)[number];

/** One end of a ledger line: the value, and who (overview) or where (hero tab) holds it. */
export type End = { value: number; hero_id: string } | { value: number; slice: Slice };

export interface LedgerLine {
  rate: LedgerRate;
  low: End;
  high: End;
}

/**
 * Lowest and highest of one rate. Null when no row has a value, which happens
 * in a partial snapshot (2026-09-01 has only competitive mouse & keyboard).
 * The Python crashed there; this leaves the line out.
 */
function line<T extends RowWithFear>(rows: readonly T[], rate: LedgerRate, end: (row: T) => End): LedgerLine | null {
  const values = rows.map((r) => r[rate]);
  const lo = indexOfExtreme(values, "min");
  const hi = indexOfExtreme(values, "max");
  if (lo === -1 || hi === -1) return null;
  return { rate, low: end(rows[lo]!), high: end(rows[hi]!) };
}

const lines = (list: (LedgerLine | null)[]) => list.filter((l): l is LedgerLine => l !== null);

const value = (row: RowWithFear, rate: LedgerRate) => roundLikePython(row[rate]!, 1);

/** One slice of the overview tab: which hero holds each extreme. */
export function overview(rows: readonly Row[], slice: Slice, role: Role | null): LedgerLine[] {
  const { queue, input_method, region, tier } = slice;
  const shaped =
    region === "all"
      ? averageRegions(select(rows, { queue, input_method, tier }))
      : select(rows, { queue, input_method, region, tier });

  // Fear factor is ranked across the whole slice before the role filter, so a
  // tank's fear factor still compares them with every hero, not just tanks.
  const ranked = addFearFactor(shaped);
  const candidates = role === null ? ranked : select(ranked, { role });

  const rates = queue === "comp" ? LEDGER_RATES : (["winrate", "pickrate"] as const);
  return lines(rates.map((rate) => line(candidates, rate, (r) => ({ value: value(r, rate), hero_id: r.hero_id }))));
}

/**
 * The hero tab: for one hero, which slice holds each of their extremes.
 * Real regions only: an averaged region is never anyone's best or worst
 * place to play. Bans and fear factor come from competitive only.
 */
export function heroOverview(rowsWithFear: readonly RowWithFear[], hero_id: string): LedgerLine[] {
  const mine = select(rowsWithFear, { hero_id });
  const comp = select(mine, { queue: "comp" });
  const where = (r: RowWithFear, rate: LedgerRate): End => ({
    value: value(r, rate),
    slice: { queue: r.queue, input_method: r.input_method, region: r.region, tier: r.tier },
  });
  return lines([
    line(mine, "winrate", (r) => where(r, "winrate")),
    line(mine, "pickrate", (r) => where(r, "pickrate")),
    line(comp, "banrate", (r) => where(r, "banrate")),
    line(comp, "fear_factor", (r) => where(r, "fear_factor")),
  ]);
}

export interface Overviews {
  /** Keyed "queue|input|region|tier|role", role "all" meaning every role. */
  slices: Record<string, LedgerLine[]>;
  heroes: Record<string, LedgerLine[]>;
}

/** Both tabs, for every combination the page's controls can reach. */
export function overviews(snapshot: Snapshot): Overviews {
  const rows = rowsFrom(snapshot);

  const slices: Record<string, LedgerLine[]> = {};
  for (const queue of QUEUES) {
    const tiers = queue === "comp" ? (["all", ...RANKS] as const) : (["all"] as const);
    for (const input_method of INPUT_METHODS) {
      for (const region of [...REGIONS, "all"] as const) {
        for (const tier of tiers) {
          for (const role of ["all", ...ROLES] as const) {
            const key = [queue, input_method, region, tier, role].join("|");
            slices[key] = overview(rows, { queue, input_method, region, tier }, role === "all" ? null : role);
          }
        }
      }
    }
  }

  const withFear = addFearFactor(rows);
  const heroes = Object.fromEntries(Object.keys(snapshot.heroes).map((h) => [h, heroOverview(withFear, h)]));

  return { slices, heroes };
}
