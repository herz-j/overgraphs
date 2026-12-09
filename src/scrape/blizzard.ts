// Talking to Blizzard's rates page: what it offers, asking it for one table,
// and turning the answer into rows. See README.md beside this file for the
// whole story, especially §7, the bug this is built around.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { REGION_DISPLAY, TIER_DISPLAY, type InputMethod, type Queue, type Region, type Role, type Tier } from "../lib/constants.ts";
import type { Hero, Rate, ScrapedRow } from "../lib/types.ts";

const PAGE_URL = "https://overwatch.blizzard.com/en-us/rates/";
const API_URL = "https://overwatch.blizzard.com/en-us/rates/data/";

const HEADERS: Record<string, string> = {
  "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
};
// The page's own script sends this when it asks for a table; the page itself is fetched without it.
const API_HEADERS = { ...HEADERS, "X-Requested-With": "XMLHttpRequest" };

export const RATES: readonly Rate[] = ["pickrate", "winrate", "banrate"];
export const QUEUES_WITHOUT_BANS: ReadonlySet<Queue> = new Set(["qp"]);

export const SLEEP_MS = 1200;
const MAX_RETRIES = 4;

const CACHE_DIR = join(import.meta.dir, "..", "..", "cache");

// ---------------------------------------------------------------- vocabulary

/**
 * What the site accepts right now, read off its dropdown menus.
 *
 * `tiers` and `regions` are in the site's spelling ("Emerald", "Asia"),
 * because that is what a request must send. `queues` and `inputs` map our
 * names to the site's codes, which move without warning. `fromPage` is false
 * when the dropdowns couldn't be read and all of this is a guess.
 */
export interface Vocabulary {
  patch: string | null;
  tiers: string[];
  regions: string[];
  queues: Record<Queue, string>;
  inputs: Record<InputMethod, string>;
  maps: Record<string, string>;
  fromPage: boolean;
}

// Which dropdown label means which of our names. Labels are stable; codes aren't.
const QUEUE_LABEL_HINTS: Record<Queue, string[]> = { comp: ["competitive", "role queue"], qp: ["quick play", "role queue"] };
const INPUT_LABEL_HINTS: Record<InputMethod, string[]> = { mnk: ["mouse"], controller: ["controller"] };

// Used only if the dropdowns can't be read at all. The codes here are a
// snapshot of a moving target, so a run that falls back deserves suspicion.
const FALLBACK_QUEUES: Record<Queue, string> = { comp: "2", qp: "0" };
const FALLBACK_INPUTS: Record<InputMethod, string> = { mnk: "PC", controller: "Console" };
const FALLBACK_TIERS = ["All", "Bronze", "Silver", "Gold", "Platinum", "Emerald", "Diamond", "Master", "Grandmaster"];
const FALLBACK_REGIONS = ["Americas", "Asia", "Europe"];

const MAP_SENTINELS = new Set(["all-maps", "all"]);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function unescapeHtml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return String.fromCodePoint(n);
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** A dropdown label with its tags stripped and its spaces squashed, so it can be matched against. */
const cleanLabel = (raw: string) => unescapeHtml(raw.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

/** The (code, label) pairs of the dropdown with id="filter-<name>-select". */
export function dropdown(page: string, name: string): [value: string, label: string][] {
  const block = new RegExp(`<select[^>]*id="filter-${name}-select"[^>]*>([\\s\\S]*?)</select>`, "i").exec(page);
  if (!block) return [];
  const found: [string, string][] = [];
  for (const [, attrs, label] of block[1]!.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)) {
    const value = /value="([^"]*)"/i.exec(attrs!);
    if (value) found.push([value[1]!, cleanLabel(label!)]);
  }
  return found;
}

/** Our name -> the site's code, found by reading the labels rather than remembering numbers. */
function matchByLabel<K extends string>(
  options: [string, string][],
  hints: Record<K, string[]>,
  fallback: Record<K, string>,
  what: string,
): Record<K, string> {
  const resolved = {} as Record<K, string>;
  for (const name of Object.keys(hints) as K[]) {
    const needles = hints[name];
    const hits = options.filter(([, label]) => needles.every((n) => label.toLowerCase().includes(n))).map(([v]) => v);
    if (hits.length === 0) {
      console.log(`  ! no ${what} option matching ${JSON.stringify(needles)}; falling back to "${fallback[name]}"`);
      resolved[name] = fallback[name];
      continue;
    }
    // Two options can share a label. Since 2026-12-09 "Competitive - Role
    // Queue" appears twice: the regular 5v5 queue first, then Blizzard's 6v6
    // test, with placeholder numbers. Nothing on the page tells them apart, so
    // take the first and say so (README §8).
    if (hits.length > 1) {
      console.log(`  ! ${hits.length} ${what} options match ${JSON.stringify(needles)}, using the first, "${hits[0]}" (others: ${hits.slice(1).join(", ")})`);
    }
    resolved[name] = hits[0]!;
  }
  return resolved;
}

/** Read the vocabulary out of the rates page's HTML. */
export function readVocabulary(page: string): Vocabulary {
  const patch =
    (/"appVersion"\s*:\s*"(\d+\.\d+\.\d+)"/.exec(page) ?? /(\d+\.\d+\.\d+)/.exec(page))?.[1] ?? null;

  const tiers = dropdown(page, "tier").map(([v]) => v);
  const regions = dropdown(page, "region").map(([v]) => v);
  const maps = Object.fromEntries(dropdown(page, "map").filter(([v]) => !MAP_SENTINELS.has(v)));
  const queueOptions = dropdown(page, "rq");
  const inputOptions = dropdown(page, "input");

  if (!(tiers.length && regions.length && queueOptions.length && inputOptions.length)) {
    console.log("  ! could not read the filter dropdowns off the rates page.");
    console.log("  ! falling back to hardcoded values — check the page layout hasn't changed.");
    return {
      patch,
      tiers: FALLBACK_TIERS,
      regions: FALLBACK_REGIONS,
      queues: { ...FALLBACK_QUEUES },
      inputs: { ...FALLBACK_INPUTS },
      maps: {},
      fromPage: false,
    };
  }

  return {
    patch,
    tiers,
    regions,
    queues: matchByLabel(queueOptions, QUEUE_LABEL_HINTS, FALLBACK_QUEUES, "queue"),
    inputs: matchByLabel(inputOptions, INPUT_LABEL_HINTS, FALLBACK_INPUTS, "input"),
    maps,
    fromPage: true,
  };
}

/**
 * Fetch the rates page and read what it offers. Never cached: the patch
 * number decides whether every other cached answer is stale, so a cached copy
 * of it could hide exactly what it's there to reveal.
 */
export async function fetchVocabulary(): Promise<Vocabulary> {
  const response = await fetch(PAGE_URL, { headers: HEADERS, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`the rates page answered HTTP ${response.status}`);
  return readVocabulary(await response.text());
}

/**
 * Tiers and regions on the site that src/lib/constants.ts doesn't know, or
 * the other way round. This can only point it out: constants.ts holds the
 * order ranks go in, and nothing on the site says where a new one belongs.
 */
export function reconcileWithConstants(vocab: Vocabulary): string[] {
  const notes: string[] = [];
  const checks: [string, string[], string[]][] = [
    ["tier", vocab.tiers, Object.keys(TIER_DISPLAY)],
    ["region", vocab.regions, Object.keys(REGION_DISPLAY)],
  ];
  for (const [what, onSite, known] of checks) {
    const seen = new Set(onSite.map((s) => s.toLowerCase()));
    for (const extra of [...seen].filter((s) => !known.includes(s)).sort()) {
      notes.push(`new ${what} "${extra}" on the site but not in src/lib/constants.ts — add it, in the right position`);
    }
    for (const gone of known.filter((k) => k !== "all" && !seen.has(k)).sort()) {
      notes.push(`${what} "${gone}" is in src/lib/constants.ts but no longer offered by the site`);
    }
  }
  return notes;
}

// ---------------------------------------------------------------- fetching

/** One table's worth of question, in the site's spelling. */
export interface Query {
  tier: string;
  region: string;
  queue: Queue;
  input_method: InputMethod;
  map_slug?: string;
}

/** One hero's entry in the API's answer, as much of it as we read. */
interface ApiEntry {
  id?: string;
  cells?: { name?: string } & Partial<Record<Rate, number | null>>;
  hero?: { role?: string };
}

export interface ApiResponse {
  rates: ApiEntry[];
  selected: Record<string, string>;
  extrema?: unknown;
}

/** The request parameters, which are also what the API should echo back in `selected`. */
function paramsFor(vocab: Vocabulary, q: Query): Record<string, string> {
  const params: Record<string, string> = {
    rq: vocab.queues[q.queue],
    tier: q.tier,
    region: q.region,
    input: vocab.inputs[q.input_method],
  };
  if (q.map_slug) params.map = q.map_slug;
  return params;
}

/**
 * The API has shipped two shapes: flat, and with everything nested one level
 * further down under `rates`. Flatten the second into the first.
 */
export function normalisePayload(data: any): ApiResponse {
  const inner = data?.rates;
  if (inner && !Array.isArray(inner) && typeof inner === "object" && "rates" in inner) {
    return { rates: inner.rates ?? [], selected: inner.selected ?? {}, extrema: inner.extrema ?? {} };
  }
  return data;
}

/**
 * How the API's echo of the question (`selected`) differs from what was
 * asked, or null if it answered the question asked. Every field is checked,
 * with no exceptions: this is the check that would have caught quickplay data
 * arriving under a competitive request (README §7).
 */
export function mismatch(data: Pick<ApiResponse, "selected">, params: Record<string, string>): string | null {
  const selected = data.selected ?? {};
  const wrong = Object.entries(params)
    .filter(([key, value]) => selected[key] !== value)
    .map(([key, value]) => `${key}: asked "${value}", got ${JSON.stringify(selected[key] ?? null)}`);
  return wrong.length ? wrong.join("; ") : null;
}

/** Where a raw answer is saved for --cache. Keyed by patch first, so answers from different patches never mix. */
function cachePath(patch: string | null, q: Query): string {
  const base = join(CACHE_DIR, patch ?? "unknown");
  const folder = `${q.queue}_${q.input_method}`;
  if (q.map_slug) return join(base, "maps", folder, `api_${`${q.map_slug}_${q.region}`.toLowerCase().replaceAll(" ", "_")}.json`);
  return join(base, folder, `api_${`${q.region}_${q.tier}`.toLowerCase().replaceAll(" ", "_")}.json`);
}

/**
 * One table, for one tier x region (or one map x region), with retries.
 *
 * Backs off by doubling (2s, 4s, 8s) on a 429, a 5xx, a network error, or an
 * answer to the wrong question. Returns whether it came over the network, so
 * the caller knows whether to pause before the next request.
 *
 * With `useCache`, replays the answer saved by an earlier run instead. That
 * is a debugging tool only: rates drift within a patch, so a real run always
 * fetches fresh.
 */
export async function fetchRates(vocab: Vocabulary, q: Query, useCache: boolean): Promise<{ data: ApiResponse; fromNetwork: boolean }> {
  const params = paramsFor(vocab, q);
  const path = cachePath(vocab.patch, q);

  if (useCache) {
    if (!existsSync(path)) throw new Error(`--cache given but ${path} does not exist. Re-run without --cache to fill it.`);
    const cached = JSON.parse(readFileSync(path, "utf-8")) as ApiResponse;
    const problem = mismatch(cached, params);
    if (problem) {
      throw new Error(
        `${path} answers a different question (${problem}).\n` +
          `The site renumbers these codes, and a stale one can mean quickplay data ` +
          `sitting in a competitive file. Re-run without --cache to refresh it.`,
      );
    }
    return { data: cached, fromNetwork: false };
  }

  const url = `${API_URL}?${new URLSearchParams(params)}`;
  let delay = 2000;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const retry = async (why: string) => {
      console.log(`    ${why}, retry ${attempt}/${MAX_RETRIES} in ${delay / 1000}s`);
      await Bun.sleep(delay);
      delay *= 2;
    };
    try {
      const response = await fetch(url, { headers: API_HEADERS, signal: AbortSignal.timeout(15_000) });
      if (response.status === 429 || response.status >= 500) {
        await retry(`HTTP ${response.status}`);
        continue;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = normalisePayload(await response.json());

      const problem = mismatch(data, params);
      if (problem) {
        await retry(`wrong question answered (${problem})`);
        continue;
      }

      // Saved only once it has passed the check, so a bad answer can never be replayed as a good one.
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(data, null, 2));
      return { data, fromNetwork: true };
    } catch (err) {
      if (attempt === MAX_RETRIES) throw err;
      await retry(`error: ${(err as Error).message}`);
    }
  }
  throw new Error(
    `failed to fetch tier=${q.tier} region=${q.region} after ${MAX_RETRIES} tries. ` +
      `Try again later rather than trusting a partial file.`,
  );
}

// ---------------------------------------------------------------- parsing

/**
 * One answer into rows, plus a {hero_id: {hero_name, role}} lookup.
 *
 * - Negative rates become null: the API uses a negative number to mean "no
 *   data", and left alone it would quietly drag averages down.
 * - Quickplay's ban rate is forced to null. Quickplay has no ban phase, so
 *   the API's 0 means "not a thing here", not "nobody banned this hero".
 * - Queue, input, region and tier are stamped on from the question, since the
 *   answer doesn't repeat them per hero.
 * - The hero_id is the site's own `id`, never worked out from the name:
 *   Lúcio -> lucio drops an accent, D.Va -> dva drops a dot, Soldier: 76 ->
 *   soldier-76 keeps a hyphen. That's not one rule.
 */
export function parseRows(data: ApiResponse, q: Query): { rows: ScrapedRow[]; heroes: Record<string, Partial<Hero>> } {
  const rows: ScrapedRow[] = [];
  const heroes: Record<string, Partial<Hero>> = {};

  for (const entry of data.rates ?? []) {
    const cells = entry.cells ?? {};
    const hero_id = entry.id ?? "";
    const name = cells.name || hero_id;

    const row = {
      queue: q.queue,
      input_method: q.input_method,
      region: q.region.toLowerCase() as Region,
      tier: q.tier.toLowerCase() as Tier,
      hero_id,
    } as ScrapedRow;
    for (const rate of RATES) {
      const value = cells[rate];
      row[rate] = value === undefined || value === null || value < 0 ? null : value;
    }
    if (QUEUES_WITHOUT_BANS.has(q.queue)) row.banrate = null;
    rows.push(row);

    if (hero_id) {
      const record: Partial<Hero> = {};
      if (name) record.hero_name = name;
      if (entry.hero?.role) record.role = entry.hero.role.toLowerCase() as Role;
      if (Object.keys(record).length) heroes[hero_id] = { ...heroes[hero_id], ...record };
    }
  }
  return { rows, heroes };
}
