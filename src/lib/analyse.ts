// The numbers: filtering, averaging the regions, fear factor, rank weights.
// Everything takes and returns the flat Row[] table.

import { RANKS, TIERS, type InputMethod, type Rank, type Region } from "./constants.ts";
import { averageRank, leastSquares, meanStrict, roundLikePandas, roundLikePython } from "./maths.ts";
import type { Rate, Row, RowWithFear, Slice, Snapshot } from "./types.ts";

const RATES: readonly Rate[] = ["pickrate", "winrate", "banrate"];

/** A snapshot's rows, each tagged with its hero's role. */
export function rowsFrom(snapshot: Snapshot): Row[] {
  return snapshot.rows.map((row) => {
    const hero = snapshot.heroes[row.hero_id];
    if (!hero) throw new Error(`${snapshot.snapshot}: row for ${row.hero_id}, who is not in the hero list`);
    return { ...row, role: hero.role };
  });
}

/** Keep the rows matching every filter given; a filter left out keeps everything. */
export function select<T extends Row>(rows: readonly T[], filters: Partial<Slice & { hero_id: string; role: Row["role"] }>): T[] {
  const entries = Object.entries(filters).filter(([, v]) => v !== undefined) as [keyof T, unknown][];
  return rows.filter((row) => entries.every(([key, value]) => row[key] === value));
}

/** Group rows by a key built from each row, keeping rows in their original order within a group. */
function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const group = groups.get(k);
    if (group) group.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

/**
 * Region "all": each hero's rates averaged over the three regions.
 *
 * Unweighted, so the regions count as equally populated, which they aren't.
 * Blizzard doesn't publish how many games each region plays, so this is the
 * honest option. If one region is missing a value, the average is missing too.
 *
 * Rows come back sorted by queue, input, tier, then hero (alphabetically, as
 * pandas sorted them), because which of two tied heroes counts as "highest"
 * depends on order.
 */
export function averageRegions(rows: readonly Row[]): Row[] {
  const groups = groupBy(rows, (r) => [r.queue, r.input_method, r.tier, r.hero_id, r.role].join("|"));
  const out: Row[] = [];
  for (const group of groups.values()) {
    const first = group[0]!;
    const averaged = { ...first, region: "all" as const };
    for (const rate of RATES) {
      const mean = meanStrict(group.map((r) => r[rate]));
      averaged[rate] = mean === null ? null : roundLikePandas(mean, 1);
    }
    out.push(averaged);
  }
  const sortKey = (r: Row) => [r.queue, r.input_method, r.tier, r.hero_id, r.role];
  return out.sort((a, b) => {
    const ka = sortKey(a), kb = sortKey(b);
    for (let i = 0; i < ka.length; i++) {
      if (ka[i]! < kb[i]!) return -1;
      if (ka[i]! > kb[i]!) return 1;
    }
    return 0;
  });
}

/**
 * Fear factor: how much more a hero is banned than their win rate earns.
 *
 * Within each slice, rank every hero by ban rate and by win rate. A hero
 * ranked 50th for bans but 10th for wins is feared beyond their results. The
 * gap is expressed as a share of the roster, so +74% means "banned 40 places
 * above where their winning puts them, out of 54".
 *
 * The roster size is the number of heroes in the rows handed in, so the same
 * slice can come out slightly differently if a hero is absent elsewhere.
 * Quickplay comes out null, because it has no bans.
 */
export function addFearFactor<T extends Row>(rows: readonly T[]): (T & { fear_factor: number | null })[] {
  const roster = new Set(rows.map((r) => r.hero_id)).size;
  const fear = new Map<T, number | null>();

  const slices = groupBy(rows, (r) => [r.queue, r.input_method, r.region, r.tier].join("|"));
  for (const slice of slices.values()) {
    const banRanks = averageRank(slice.map((r) => r.banrate));
    const winRanks = averageRank(slice.map((r) => r.winrate));
    slice.forEach((row, i) => {
      const ban = banRanks[i]!, win = winRanks[i]!;
      fear.set(row, ban === null || win === null ? null : roundLikePandas(((ban - win) / roster) * 100, 1));
    });
  }
  return rows.map((row) => ({ ...row, fear_factor: fear.get(row) ?? null }));
}

/** The table the site draws from: every row, plus the region averages, plus fear factor. */
export function siteTable(snapshot: Snapshot): RowWithFear[] {
  const rows = rowsFrom(snapshot);
  const table = addFearFactor([...rows, ...averageRegions(rows)]);

  const seen = new Set<string>();
  for (const r of table) {
    const key = [r.queue, r.input_method, r.region, r.tier, r.hero_id].join("|");
    if (seen.has(key)) throw new Error(`${snapshot.snapshot}: two rows for ${key}`);
    seen.add(key);
  }
  return table;
}

export type RankWeights =
  | { weights: Record<Rank, number>; fit: { heroes: number; sum: number; max_residual: number } }
  | { weights: null; fit: { heroes: number; missing: string[] } };

/**
 * How much each rank counts towards Blizzard's "all ranks" figure.
 *
 * Blizzard's all-ranks pick rate is some blend of the eight rank pick rates,
 * but they don't say what blend. If it's a fixed mix (say 4% bronze, 11%
 * silver, ...) then it is the same mix for every hero, so with 54 heroes
 * there are 54 equations for 8 unknowns: the best-fitting mix is a least
 * squares solve. The fit tells you how well that worked: the weights should
 * sum to about 1, and the worst hero should be off by very little.
 *
 * Any hero missing a pick rate at any tier would put a hole in the equations,
 * so the solve is refused and the heroes responsible are listed instead.
 */
export function rankWeights(rows: readonly Row[], input_method: InputMethod, region: Region): RankWeights {
  const slice = select(rows, { queue: "comp", input_method, region });
  const heroes = [...new Set(slice.map((r) => r.hero_id))].sort();

  const pickrate = new Map(slice.map((r) => [`${r.hero_id}|${r.tier}`, r.pickrate]));
  const at = (hero: string, tier: string) => pickrate.get(`${hero}|${tier}`) ?? null;

  const missing = heroes.filter((h) => TIERS.some((t) => at(h, t) === null));
  if (missing.length > 0) return { weights: null, fit: { heroes: heroes.length, missing } };

  const A = heroes.map((h) => RANKS.map((rank) => at(h, rank)!));
  const b = heroes.map((h) => at(h, "all")!);
  const x = leastSquares(A, b);

  const residuals = A.map((row, i) => Math.abs(b[i]! - row.reduce((s, a, j) => s + a * x[j]!, 0)));
  return {
    weights: Object.fromEntries(RANKS.map((rank, j) => [rank, x[j]!])) as Record<Rank, number>,
    fit: {
      heroes: heroes.length,
      sum: roundLikePython(x.reduce((s, w) => s + w, 0), 6),
      max_residual: roundLikePython(Math.max(...residuals), 6),
    },
  };
}
