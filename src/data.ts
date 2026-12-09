// Everything about the data/ folder on disk: where files live, reading them,
// and writing them. Kept apart from src/lib/ because the browser can't touch
// files: everything in lib/ works on data already loaded.
//
// The layout:
//   data/index.json                        what's on disk, rebuilt after every write
//   data/YYYY/MM/DD/scrape.json            one day's rates, every queue x input
//   data/YYYY/MM/DD/weights.json           the rank weights solved from it
//   data/YYYY/MM/DD/maps/<queue>_<input>/<map_slug>.json   per-map, if ever scraped
//
// The format of these files is stable: snapshots from months ago must stay
// readable. Changing the code here must not change what it writes.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { INPUT_METHODS, QUEUES, RANKS, REGIONS, TIERS, type InputMethod, type Queue, type Rank } from "./lib/constants.ts";
import { rankWeights, rowsFrom } from "./lib/analyse.ts";
import { roundLikePandas } from "./lib/maths.ts";
import type { Hero, ScrapedRow, Snapshot } from "./lib/types.ts";

export const DATA_DIR = join(import.meta.dir, "..", "data");
export const SNAPSHOT_FILE = "scrape.json";
export const WEIGHTS_FILE = "weights.json";

export type Combination = Snapshot["combinations"][number];

export interface IndexEntry {
  date: string;
  path?: string;
  patch?: string | null;
  fetched_at?: string | null;
  rows?: number;
  heroes?: number;
  combinations?: Combination[];
  weights?: string;
  maps?: Record<string, string[]>;
}

export interface Index {
  updated_at: string;
  latest: string | null;
  snapshots: IndexEntry[];
}

// ---------------------------------------------------------------- small pieces

/** Now, in UTC, to the second: 2026-12-09T05:41:12Z. */
export const nowUtc = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
export const todayUtc = () => nowUtc().slice(0, 10);

export const snapshotDir = (date: string, dataDir = DATA_DIR) => join(dataDir, ...date.split("-"));

/** A path written the way index.json writes it: relative to data/. Anything outside data/ is left as given. */
export function relativeToData(path: string, dataDir = DATA_DIR): string {
  const rel = relative(dataDir, path);
  return rel.startsWith("..") ? path : rel.split("\\").join("/");
}

/** A JSON file, or null if it's missing or unreadable. */
export function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf-8"));
  } catch {
    return null;
  }
}

/**
 * Pretty-printed with two spaces, which is what the Python wrote. data/ is in
 * git, and indentation compresses to almost nothing, so a readable diff is
 * worth more than the ~6% minifying would save.
 */
export const toJson = (payload: unknown) => JSON.stringify(payload, null, 2) + "\n";

/**
 * Write to a .tmp file beside the target, then rename it over the target. A
 * rename happens all at once, so a crash or Ctrl-C partway through leaves the
 * old file intact rather than half of a new one.
 */
export function writeJson(path: string, payload: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + ".tmp";
  writeFileSync(tmp, toJson(payload));
  renameSync(tmp, path);
}

// ---------------------------------------------------------------- reading

export const readIndex = (dataDir = DATA_DIR) => {
  const index = readJson<Index>(join(dataDir, "index.json"));
  if (!index) throw new Error(`no readable index.json in ${dataDir}`);
  return index;
};

/** A snapshot by date, or the latest if no date is given. */
export function readSnapshot(date?: string, dataDir = DATA_DIR): Snapshot {
  const index = readIndex(dataDir);
  const wanted = date ?? index.latest;
  const entry = index.snapshots.find((s) => s.date === wanted);
  if (!entry?.path) throw new Error(`no snapshot for ${wanted}`);
  const snapshot = readJson<Snapshot>(join(dataDir, entry.path));
  if (!snapshot) throw new Error(`${entry.path} is listed in index.json but could not be read`);
  return snapshot;
}

/** Every data/YYYY/MM/DD folder, oldest first. */
export function snapshotDays(dataDir = DATA_DIR): { date: string; folder: string }[] {
  const subfolders = (dir: string, digits: number) =>
    existsSync(dir)
      ? readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isDirectory() && new RegExp(`^\\d{${digits}}$`).test(e.name))
          .map((e) => e.name)
          .sort()
      : [];
  const days = [];
  for (const y of subfolders(dataDir, 4))
    for (const m of subfolders(join(dataDir, y), 2))
      for (const d of subfolders(join(dataDir, y, m), 2))
        days.push({ date: `${y}-${m}-${d}`, folder: join(dataDir, y, m, d) });
  return days;
}

// ---------------------------------------------------------------- the index

/**
 * Describe what is actually on disk, newest day first.
 *
 * Every entry carries the path of each file it describes, so nothing else in
 * the project ever builds a path from a date: only this file knows the
 * layout. It is also how the site knows which dates exist, since static
 * hosting gives you no folder listing.
 */
export function scanSnapshots(dataDir = DATA_DIR): IndexEntry[] {
  const entries: IndexEntry[] = [];
  for (const { date, folder } of snapshotDays(dataDir)) {
    const entry: IndexEntry = { date };

    const scrapePath = join(folder, SNAPSHOT_FILE);
    const snapshot = readJson<Partial<Snapshot>>(scrapePath);
    if (snapshot?.rows) {
      entry.path = relativeToData(scrapePath, dataDir);
      entry.patch = snapshot.patch ?? null;
      entry.fetched_at = snapshot.fetched_at ?? null;
      entry.rows = snapshot.rows.length;
      entry.heroes = Object.keys(snapshot.heroes ?? {}).length;
      entry.combinations = snapshot.combinations ?? [];
    }

    if (existsSync(join(folder, WEIGHTS_FILE))) entry.weights = relativeToData(join(folder, WEIGHTS_FILE), dataDir);

    const mapsDir = join(folder, "maps");
    if (existsSync(mapsDir) && statSync(mapsDir).isDirectory()) {
      const maps: Record<string, string[]> = {};
      for (const sub of readdirSync(mapsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()) {
        maps[sub] = readdirSync(join(mapsDir, sub))
          .filter((f) => f.endsWith(".json"))
          .map((f) => relativeToData(join(mapsDir, sub, f), dataDir))
          .sort();
      }
      if (Object.keys(maps).length > 0) entry.maps = maps;
    }

    if (Object.keys(entry).length > 1) entries.push(entry);
  }
  return entries.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/**
 * Rebuild data/index.json from what's on disk. Rebuilt, never added to, so it
 * can never list a file that isn't there: deleting a day's folder by hand is
 * all it takes to retire it.
 */
export function buildIndex(dataDir = DATA_DIR, updatedAt = nowUtc()): Index {
  const snapshots = scanSnapshots(dataDir);
  return {
    updated_at: updatedAt,
    latest: snapshots.find((s) => s.path)?.date ?? null,
    snapshots,
  };
}

export function writeIndex(dataDir = DATA_DIR): Index {
  const index = buildIndex(dataDir);
  writeJson(join(dataDir, "index.json"), index);
  return index;
}

/**
 * Days with competitive rates but no weights.json. The weights are solved
 * from the comp rates, so such a day is half finished, and the index (rebuilt
 * from disk) reads as though it has none.
 */
export const daysMissingWeights = (index: Index) =>
  index.snapshots.filter((s) => !s.weights && (s.combinations ?? []).some((c) => c.queue === "comp")).map((s) => s.date);

/**
 * The same queue x input from the newest snapshot strictly older than `date`.
 * "Strictly older" so that re-running the same day still compares against
 * yesterday, not against the file it's about to replace.
 */
export function previousRows(date: string, queue: Queue, input_method: InputMethod, dataDir = DATA_DIR): ScrapedRow[] | null {
  for (const entry of scanSnapshots(dataDir)) {
    if (entry.date >= date || !entry.path) continue;
    const rows = (readJson<Snapshot>(join(dataDir, entry.path))?.rows ?? []).filter(
      (r) => r.queue === queue && r.input_method === input_method,
    );
    if (rows.length > 0) return rows;
  }
  return null;
}

export function previousPatch(date: string, dataDir = DATA_DIR): string | null {
  return scanSnapshots(dataDir).find((e) => e.date < date && typeof e.patch === "string")?.patch ?? null;
}

// ---------------------------------------------------------------- the snapshot

/**
 * The fixed order rows are written in: queue, input, region, tier in rank
 * order (not alphabetical), then hero. A stable order means a daily commit is
 * a readable diff of changed numbers instead of a reshuffle.
 */
const ORDER = {
  queue: QUEUES as readonly string[],
  input_method: INPUT_METHODS as readonly string[],
  region: REGIONS as readonly string[],
  tier: TIERS as readonly string[],
};
const position = (list: readonly string[], value: string) => {
  const i = list.indexOf(value);
  return i === -1 ? list.length : i;
};
export function compareRows(a: ScrapedRow, b: ScrapedRow): number {
  for (const key of ["queue", "input_method", "region", "tier"] as const) {
    const d = position(ORDER[key], a[key]) - position(ORDER[key], b[key]);
    if (d !== 0) return d;
  }
  return a.hero_id < b.hero_id ? -1 : a.hero_id > b.hero_id ? 1 : 0;
}

/** Sort an object's keys, the way Python's `{k: d[k] for k in sorted(d)}` did. */
const sortedKeys = <T>(record: Record<string, T>) =>
  Object.fromEntries(Object.keys(record).sort().map((k) => [k, record[k]!])) as Record<string, T>;

/** One queue x input, freshly scraped and passed its audit. */
export interface FreshCombination {
  queue: Queue;
  input_method: InputMethod;
  rows: ScrapedRow[];
  heroes: Record<string, Partial<Hero>>;
  fetched_at: string;
  patch: string | null;
}

/**
 * Merge freshly scraped combinations into a day's existing snapshot.
 *
 * Combinations already in the file that aren't being replaced are kept, so
 * scraping only quickplay in the afternoon doesn't throw away the morning's
 * competitive. The hero list is combined rather than replaced, so one
 * combination can fill in a name or role another didn't see.
 */
export function mergeSnapshot(
  existing: Partial<Snapshot> | null,
  date: string,
  fresh: readonly FreshCombination[],
  patch: string | null,
): Snapshot {
  const replacing = new Set(fresh.map((f) => `${f.queue}|${f.input_method}`));
  const rows = (existing?.rows ?? []).filter((r) => !replacing.has(`${r.queue}|${r.input_method}`));

  const heroes: Record<string, Partial<Hero>> = {};
  for (const [id, record] of Object.entries(existing?.heroes ?? {})) heroes[id] = { ...record };

  const combos = new Map<string, Combination>();
  for (const c of existing?.combinations ?? []) if (c.queue && c.input_method) combos.set(`${c.queue}|${c.input_method}`, c);

  for (const f of fresh) {
    rows.push(...f.rows);
    for (const [id, record] of Object.entries(f.heroes)) heroes[id] = { ...heroes[id], ...record };
    combos.set(`${f.queue}|${f.input_method}`, {
      queue: f.queue,
      input_method: f.input_method,
      fetched_at: f.fetched_at,
      patch: f.patch as string,
      rows: f.rows.length,
    });
  }

  // Each combination keeps its own fetched_at, because they genuinely happen
  // at different times; the file's own is the newest of them.
  const stamps = [...combos.values()].map((c) => c.fetched_at).filter(Boolean).sort();
  return {
    snapshot: date,
    fetched_at: stamps.at(-1) ?? nowUtc(),
    patch: (patch ?? existing?.patch ?? null) as string,
    combinations: [...combos.keys()].sort().map((k) => combos.get(k)!),
    heroes: sortedKeys(heroes) as Record<string, Hero>,
    rows: rows.sort(compareRows),
  };
}

/** Merge into data/YYYY/MM/DD/scrape.json (or `outPath`), and return what was written. */
export function writeSnapshot(
  date: string,
  fresh: readonly FreshCombination[],
  patch: string | null,
  outPath = join(snapshotDir(date), SNAPSHOT_FILE),
): { path: string; snapshot: Snapshot } {
  const snapshot = mergeSnapshot(readJson<Snapshot>(outPath), date, fresh, patch);
  writeJson(outPath, snapshot);
  return { path: outPath, snapshot };
}

// ---------------------------------------------------------------- rank weights

export interface WeightsFile {
  generated_at: string;
  snapshot: string;
  patch: string;
  source: string;
  method: "least_squares";
  combinations: {
    queue: "comp";
    input_method: InputMethod;
    regions: Record<string, { weights: Record<Rank, number> | null; fit: object }>;
  }[];
}

/**
 * The rank weights for every competitive combination in a snapshot, region
 * by region. See rankWeights in src/lib/analyse.ts for what they are.
 * Weights are stored to 6 decimal places.
 */
export function weightsFile(snapshot: Snapshot, generatedAt = nowUtc()): WeightsFile {
  const rows = rowsFrom(snapshot);
  const combinations: WeightsFile["combinations"] = [];
  for (const { queue, input_method } of snapshot.combinations) {
    if (queue !== "comp") continue;
    const regions: WeightsFile["combinations"][number]["regions"] = {};
    for (const region of REGIONS) {
      const { weights, fit } = rankWeights(rows, input_method, region);
      regions[region] = {
        weights: weights && (Object.fromEntries(RANKS.map((r) => [r, roundLikePandas(weights[r], 6)])) as Record<Rank, number>),
        fit,
      };
    }
    combinations.push({ queue, input_method, regions });
  }
  if (combinations.length === 0) {
    throw new Error(`${snapshot.snapshot} has no competitive rates, so there are no rank weights to solve for`);
  }
  return {
    generated_at: generatedAt,
    snapshot: snapshot.snapshot,
    patch: snapshot.patch,
    source: SNAPSHOT_FILE,
    method: "least_squares",
    combinations,
  };
}

/** weights.json beside the snapshot it was solved from. */
export function writeWeights(snapshot: Snapshot, dataDir = DATA_DIR): string {
  const path = join(snapshotDir(snapshot.snapshot, dataDir), WEIGHTS_FILE);
  writeJson(path, weightsFile(snapshot));
  return path;
}

// ---------------------------------------------------------------- maps

export const mapPath = (date: string, queue: Queue, input_method: InputMethod, map_slug: string) =>
  join(snapshotDir(date), "maps", `${queue}_${input_method}`, `${map_slug}.json`);

/** One map's rates. Maps have no tier breakdown and stay out of scrape.json. */
export function writeMapFile(path: string, date: string, fresh: FreshCombination, map_slug: string): void {
  writeJson(path, {
    snapshot: date,
    fetched_at: fresh.fetched_at,
    patch: fresh.patch,
    queue: fresh.queue,
    input_method: fresh.input_method,
    map_slug,
    heroes: sortedKeys(fresh.heroes),
    rows: [...fresh.rows].sort(compareRows),
  });
}
