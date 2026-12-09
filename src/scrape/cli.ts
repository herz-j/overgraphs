// Scrape Blizzard's hero rates into data/YYYY/MM/DD/scrape.json, solve the
// rank weights beside it, and rebuild data/index.json.
//
//   bun run scrape                          all four queue x input combinations
//   bun run scrape --queue comp             both inputs, competitive only
//   bun run scrape --input controller       both queues, controller only
//   bun run scrape --maps all               one file per map
//   bun run scrape --maps kings-row         one map
//   bun run scrape --vocab                  what the site offers right now
//   bun run scrape --list-maps              map slugs
//   bun run scrape --list-snapshots         what's already in data/
//   bun run scrape --reindex                rebuild data/index.json, no fetching
//   bun run scrape --date 2026-08-29        file under a specific day
//   bun run scrape --cache                  replay saved answers (debugging only)
//   bun run scrape --force                  write even if the audit objects
//   bun run scrape --out myfile.json        write somewhere outside data/
//
// --queue and --input narrow the run; they aren't required. A subset merges
// into the day's existing file rather than replacing it.

import { parseArgs } from "node:util";
import { join } from "node:path";
import { INPUT_METHODS, QUEUES, type InputMethod, type Queue } from "../lib/constants.ts";
import {
  daysMissingWeights,
  mapPath,
  nowUtc,
  previousPatch,
  previousRows,
  relativeToData,
  snapshotDir,
  SNAPSHOT_FILE,
  todayUtc,
  writeIndex,
  writeMapFile,
  writeSnapshot,
  writeWeights,
  type FreshCombination,
  type Index,
} from "../data.ts";
import { fetchRates, fetchVocabulary, parseRows, reconcileWithConstants, SLEEP_MS, type Vocabulary } from "./blizzard.ts";
import { audit, reportAudit } from "./audit.ts";
import type { Hero, ScrapedRow } from "../lib/types.ts";

/** Every tier x region for one queue x input, or null if it failed its audit. */
async function scrapeCombination(
  vocab: Vocabulary,
  date: string,
  queue: Queue,
  input_method: InputMethod,
  useCache: boolean,
  force: boolean,
): Promise<FreshCombination | null> {
  // Quickplay has no tier breakdown: asking for one just gets "All" back.
  const tiers = queue === "comp" ? vocab.tiers : ["All"];
  const regions = vocab.regions;
  const total = tiers.length * regions.length;
  const rows: ScrapedRow[] = [];
  const heroes: Record<string, Partial<Hero>> = {};

  console.log(`${queue} / ${input_method}  (${total} requests)`);
  let done = 0;
  for (const region of regions) {
    for (const tier of tiers) {
      done++;
      console.log(`  [${String(done).padStart(2)}/${total}] tier=${tier.padEnd(12)} region=${region}`);
      const q = { tier, region, queue, input_method };
      const { data, fromNetwork } = await fetchRates(vocab, q, useCache);
      const found = parseRows(data, q);
      rows.push(...found.rows);
      for (const [id, record] of Object.entries(found.heroes)) heroes[id] = { ...heroes[id], ...record };
      if (fromNetwork) await Bun.sleep(SLEEP_MS);
    }
  }

  const result = audit(rows, heroes, tiers, regions, queue, previousRows(date, queue, input_method));

  // Space for a pick-rate sanity check. The audit checks the shape of the
  // data, not whether it adds up: pick rates in each region/tier should total
  // about 500% (five players a team), and on 2026-09-10 Asia grandmaster came
  // to 742% and 1308% and sailed through. Whatever groups such a check flags
  // would go into result.blocking here, so a bad group is refused, not saved.

  if (!reportAudit(result, force)) return null;

  console.log(`  ${rows.length} rows (${tiers.length} tiers x ${regions.length} regions x ~${Math.floor(rows.length / total)} heroes)\n`);
  return { queue, input_method, rows, heroes, fetched_at: nowUtc(), patch: vocab.patch };
}

/** Every region for one map. Maps have no tier breakdown and get a file each. */
async function scrapeMap(
  vocab: Vocabulary,
  date: string,
  map_slug: string,
  queue: Queue,
  input_method: InputMethod,
  useCache: boolean,
  outPath: string,
  force: boolean,
): Promise<void> {
  const regions = vocab.regions;
  const rows: ScrapedRow[] = [];
  const heroes: Record<string, Partial<Hero>> = {};

  console.log(`${map_slug}  (${regions.length} requests)`);
  for (const [i, region] of regions.entries()) {
    console.log(`  [${i + 1}/${regions.length}] region=${region}`);
    const q = { tier: "All", region, queue, input_method, map_slug };
    const { data, fromNetwork } = await fetchRates(vocab, q, useCache);
    const found = parseRows(data, q);
    rows.push(...found.rows);
    for (const [id, record] of Object.entries(found.heroes)) heroes[id] = { ...heroes[id], ...record };
    if (fromNetwork) await Bun.sleep(SLEEP_MS);
  }

  if (!reportAudit(audit(rows, heroes, ["All"], regions, queue, null), force)) return;

  writeMapFile(outPath, date, { queue, input_method, rows, heroes, fetched_at: nowUtc(), patch: vocab.patch }, map_slug);
  console.log(`  ${rows.length} rows -> ${relativeToData(outPath)}\n`);
}

// ---------------------------------------------------------------- display

function printVocabulary(vocab: Vocabulary): void {
  console.log(`  patch:   ${vocab.patch}`);
  console.log(`  source:  ${vocab.fromPage ? "rates page" : "HARDCODED FALLBACK"}`);
  console.log(`  queues:  ${JSON.stringify(vocab.queues)}`);
  console.log(`  inputs:  ${JSON.stringify(vocab.inputs)}`);
  console.log(`  tiers:   ${vocab.tiers.join(", ")}`);
  console.log(`  regions: ${vocab.regions.join(", ")}`);
  console.log(`  maps:    ${Object.keys(vocab.maps).length}`);
}

function printSnapshots(index: Index): void {
  if (index.snapshots.length === 0) return console.log("  no snapshots in data/ yet");
  for (const entry of index.snapshots) {
    const combos = (entry.combinations ?? []).map((c) => `${c.queue}/${c.input_method}`).join(", ") || "(no scrape)";
    const extras = [];
    if (entry.weights) extras.push("+weights");
    if (entry.maps) extras.push(`+${Object.values(entry.maps).flat().length} map files`);
    const marker = entry.date === index.latest ? " <- latest" : "";
    console.log(`  ${entry.date}  patch ${entry.patch ?? "?"}  ${combos}${extras.length ? "  " + extras.join(" ") : ""}${marker}`);
  }
}

function warnMissingWeights(index: Index): void {
  for (const date of daysMissingWeights(index)) {
    console.log(`  ! ${date}: comp rates but no weights.json, so index.json reads as having none`);
  }
}

// ---------------------------------------------------------------- main

function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(2);
}

async function main(): Promise<void> {
  const { values: args } = parseArgs({
    options: {
      queue: { type: "string" },
      input: { type: "string" },
      maps: { type: "string" },
      "list-maps": { type: "boolean" },
      vocab: { type: "boolean" },
      date: { type: "string" },
      "list-snapshots": { type: "boolean" },
      reindex: { type: "boolean" },
      cache: { type: "boolean" },
      force: { type: "boolean" },
      out: { type: "string" },
    },
    strict: true,
  });

  if (args["list-snapshots"] || args.reindex) {
    const index = writeIndex();
    printSnapshots(index);
    warnMissingWeights(index);
    return;
  }

  const date = args.date ?? todayUtc();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(`--date must look like YYYY-MM-DD, got "${date}"`);
  if (args.queue && !(QUEUES as readonly string[]).includes(args.queue)) fail(`--queue must be one of ${QUEUES.join(", ")}`);
  if (args.input && !(INPUT_METHODS as readonly string[]).includes(args.input)) fail(`--input must be one of ${INPUT_METHODS.join(", ")}`);

  const queues = args.queue ? [args.queue as Queue] : [...QUEUES];
  const inputs = args.input ? [args.input as InputMethod] : [...INPUT_METHODS];
  const useCache = args.cache ?? false;
  const force = args.force ?? false;
  if (useCache) console.log("--cache: replaying saved answers, numbers may be out of date\n");

  console.log("Reading the rates page...");
  const vocab = await fetchVocabulary();
  printVocabulary(vocab);
  for (const note of reconcileWithConstants(vocab)) console.log(`  ! ${note}`);
  console.log();

  if (args.vocab) return;
  if (args["list-maps"]) {
    for (const [slug, name] of Object.entries(vocab.maps).sort(([a], [b]) => (a < b ? -1 : 1))) console.log(`  ${slug.padEnd(24)} ${name}`);
    return;
  }

  if (args.maps && args.maps !== "all" && !(args.maps in vocab.maps)) fail(`unknown map "${args.maps}". Use --list-maps to see the options.`);
  if (args.maps === "all" && args.out) fail("--out cannot be used with --maps all (one file is written per map)");
  if (args.out && args.maps && queues.length * inputs.length > 1) {
    fail("--out with --maps needs a single --queue and --input, otherwise each combination would overwrite the last");
  }

  const was = previousPatch(date);
  if (was && vocab.patch && was !== vocab.patch) console.log(`Patch changed from ${was} to ${vocab.patch} since the last snapshot.\n`);

  if (args.maps) {
    const slugs = args.maps === "all" ? Object.keys(vocab.maps) : [args.maps];
    console.log(`Writing maps into ${relativeToData(snapshotDir(date))}/maps/\n`);
    for (const queue of queues)
      for (const input_method of inputs)
        for (const slug of slugs)
          await scrapeMap(vocab, date, slug, queue, input_method, useCache, args.out ?? mapPath(date, queue, input_method, slug), force);
  } else {
    const outPath = args.out ?? join(snapshotDir(date), SNAPSHOT_FILE);
    console.log(`Writing snapshot ${relativeToData(outPath)}\n`);

    const fresh: FreshCombination[] = [];
    for (const queue of queues) {
      for (const input_method of inputs) {
        const combination = await scrapeCombination(vocab, date, queue, input_method, useCache, force);
        if (combination) fresh.push(combination);
      }
    }
    if (fresh.length === 0) {
      console.log("Nothing written — every combination failed its audit.");
      process.exit(1);
    }

    const { path, snapshot } = writeSnapshot(date, fresh, vocab.patch, outPath);
    const total = fresh.reduce((sum, f) => sum + f.rows.length, 0);
    console.log(`Wrote ${total} rows in ${fresh.length} combination(s) to ${relativeToData(path)}`);

    // --out is a debugging escape hatch: the index describes data/, not wherever this went.
    if (args.out) return;

    // The weights are solved from the rates in this very snapshot, so they
    // belong to this run. If solving fails, keep the rates (the irreplaceable
    // half) and complain loudly rather than losing the day.
    console.log("\nSolving the rank weights...");
    try {
      console.log(`  wrote ${relativeToData(writeWeights(snapshot))}`);
    } catch (err) {
      console.log(`  ! rank weights not solved: ${(err as Error).message}`);
    }
  }

  if (args.out) return;
  const index = writeIndex();
  console.log(`\ndata/index.json: ${index.snapshots.length} snapshot(s), latest ${index.latest}`);
  warnMissingWeights(index);
}

await main();
