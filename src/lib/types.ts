import type { InputMethod, Queue, Region, RegionOrAll, Role, Tier } from "./constants.ts";

/** The three rates Blizzard publishes. Missing is null, never 0. */
export type Rate = "pickrate" | "winrate" | "banrate";

/** One row exactly as the scraper writes it to data/.../scrape.json. */
export interface ScrapedRow {
  queue: Queue;
  input_method: InputMethod;
  region: Region;
  tier: Tier;
  hero_id: string;
  pickrate: number | null;
  winrate: number | null;
  banrate: number | null;
}

export interface Hero {
  hero_name: string;
  role: Role;
}

/** A whole data/YYYY/MM/DD/scrape.json file. */
export interface Snapshot {
  snapshot: string;
  fetched_at: string;
  patch: string;
  combinations: { queue: Queue; input_method: InputMethod; fetched_at: string; patch: string; rows: number }[];
  heroes: Record<string, Hero>;
  rows: ScrapedRow[];
}

/**
 * The one flat table everything works from. Each row is one hero in one
 * (queue, input, region, tier). Region can be "all" once averageRegions has
 * added those rows.
 */
export interface Row extends Omit<ScrapedRow, "region"> {
  region: RegionOrAll;
  role: Role;
}

export interface RowWithFear extends Row {
  fear_factor: number | null;
}

/** The four things that pick out one slice of the table. */
export interface Slice {
  queue: Queue;
  input_method: InputMethod;
  region: RegionOrAll;
  tier: Tier;
}
