// The scraper, in two halves.
//
// 1. Writing: every file the Python scraper wrote into data/ must come out
//    the same when the TypeScript writes it. The format is stable, so this
//    stays a check worth having after the Python is gone.
// 2. Reading Blizzard: the defences against the site changing under us,
//    on small made-up answers.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildIndex,
  DATA_DIR,
  mergeSnapshot,
  readIndex,
  readJson,
  snapshotDays,
  toJson,
  weightsFile,
  type FreshCombination,
  type WeightsFile,
} from "../src/data.ts";
import { dropdown, mismatch, normalisePayload, parseRows, readVocabulary, type ApiResponse } from "../src/scrape/blizzard.ts";
import { audit } from "../src/scrape/audit.ts";
import type { Snapshot } from "../src/lib/types.ts";

// ---------------------------------------------------------------- 1. writing

const days = snapshotDays();

describe("writes data/ exactly as the Python did", () => {
  test("there are days on disk to check", () => {
    expect(days.length).toBeGreaterThan(0);
  });

  test("scrape.json: re-merging each day's own combinations gives back the same bytes", () => {
    const differ: string[] = [];
    for (const { date, folder } of days) {
      const text = readFileSync(join(folder, "scrape.json"), "utf-8");
      const original = JSON.parse(text) as Snapshot;
      // Pull the file apart into the combinations it was scraped as, shuffled
      // so the sort has work to do, and merge them into an empty day.
      const fresh: FreshCombination[] = original.combinations.map((c) => {
        const rows = original.rows.filter((r) => r.queue === c.queue && r.input_method === c.input_method).reverse();
        const ids = new Set(rows.map((r) => r.hero_id));
        const heroes = Object.fromEntries(Object.entries(original.heroes).filter(([id]) => ids.has(id)).reverse());
        return { ...c, rows, heroes, patch: c.patch };
      });
      if (toJson(mergeSnapshot(null, date, fresh.reverse(), original.patch)) !== text) differ.push(date);
    }
    expect(differ).toEqual([]);
  });

  test("scrape.json: a partial re-scrape keeps the combinations it didn't touch", () => {
    const { date, folder } = days.at(-1)!;
    const original = readJson<Snapshot>(join(folder, "scrape.json"))!;
    const qpMnk = original.rows.filter((r) => r.queue === "qp" && r.input_method === "mnk");
    const redone = qpMnk.map((r) => ({ ...r, pickrate: 99 }));
    const merged = mergeSnapshot(original, date, [
      { queue: "qp", input_method: "mnk", rows: redone, heroes: {}, fetched_at: "2099-01-01T00:00:00Z", patch: original.patch },
    ], original.patch);

    expect(merged.rows.length).toBe(original.rows.length);
    expect(merged.rows.filter((r) => r.queue === "comp")).toEqual(original.rows.filter((r) => r.queue === "comp"));
    expect(merged.rows.filter((r) => r.queue === "qp" && r.input_method === "mnk").every((r) => r.pickrate === 99)).toBe(true);
    expect(merged.heroes).toEqual(original.heroes);
    expect(merged.fetched_at).toBe("2099-01-01T00:00:00Z");
  });

  test("weights.json: the same weights and fit for every day", () => {
    // Compared as values rather than text: Python spells 0.000079 as 7.9e-05.
    const differ: string[] = [];
    for (const { date, folder } of days) {
      const original = readJson<WeightsFile>(join(folder, "weights.json"));
      if (!original) continue;
      const snapshot = readJson<Snapshot>(join(folder, "scrape.json"))!;
      if (!Bun.deepEquals(weightsFile(snapshot, original.generated_at), original)) differ.push(date);
    }
    expect(differ).toEqual([]);
  });

  test("index.json: the same description of what's on disk", () => {
    const original = readIndex();
    expect(buildIndex(DATA_DIR, original.updated_at)).toEqual(original);
  });
});

// ---------------------------------------------------------------- 2. reading Blizzard

const PAGE = `
<script>{"appVersion": "18.55.1"}</script>
<select id="filter-rq-select">
  <option value="0">Quick Play - Role Queue</option>
  <option value="1">Competitive - <b>Role Queue</b></option>
</select>
<select id="filter-input-select"><option value="PC">Mouse &amp; Keyboard</option><option value="Console">Controller</option></select>
<select id="filter-tier-select"><option value="All">All</option><option value="Bronze">Bronze</option></select>
<select id="filter-region-select"><option value="Americas">Americas</option><option value="Asia">Asia</option></select>
<select id="filter-map-select"><option value="all-maps">All Maps</option><option value="kings-row">King&#39;s Row</option></select>
`;

describe("reading the rates page", () => {
  test("codes are found by their labels, whatever the numbers are", () => {
    const vocab = readVocabulary(PAGE);
    expect(vocab).toEqual({
      patch: "18.55.1",
      tiers: ["All", "Bronze"],
      regions: ["Americas", "Asia"],
      queues: { comp: "1", qp: "0" },
      inputs: { mnk: "PC", controller: "Console" },
      maps: { "kings-row": "King's Row" },
      fromPage: true,
    });
  });

  test("labels are cleaned of tags and HTML escapes", () => {
    expect(dropdown(PAGE, "input")).toEqual([["PC", "Mouse & Keyboard"], ["Console", "Controller"]]);
  });

  test("a page without the dropdowns falls back, and says so", () => {
    expect(readVocabulary("<html></html>").fromPage).toBe(false);
  });
});

describe("trusting the API's answers", () => {
  const params = { rq: "1", tier: "All", region: "Asia", input: "PC" };

  test("an answer to a different question is caught (the quickplay-as-competitive bug)", () => {
    expect(mismatch({ selected: { ...params, rq: "0" } }, params)).toBe('rq: asked "1", got "0"');
    expect(mismatch({ selected: params }, params)).toBeNull();
    expect(mismatch({ selected: {} }, params)).not.toBeNull();
  });

  test("both response shapes read the same", () => {
    const flat = { rates: [{ id: "ana" }], selected: params, extrema: {} };
    expect(normalisePayload({ rates: flat })).toEqual(flat);
    expect(normalisePayload(flat)).toEqual(flat);
  });

  const answer: ApiResponse = {
    selected: params,
    rates: [
      { id: "ana", cells: { name: "Ana", pickrate: 43, winrate: 49.4, banrate: 5.5 }, hero: { role: "SUPPORT" } },
      { id: "lucio", cells: { name: "Lúcio", pickrate: -1, winrate: 50.1, banrate: 0 }, hero: { role: "SUPPORT" } },
    ],
  };

  test("rows: negative means missing, roles lowercased, the slug is the site's own", () => {
    const { rows, heroes } = parseRows(answer, { tier: "All", region: "Asia", queue: "comp", input_method: "mnk" });
    expect(rows).toEqual([
      { queue: "comp", input_method: "mnk", region: "asia", tier: "all", hero_id: "ana", pickrate: 43, winrate: 49.4, banrate: 5.5 },
      { queue: "comp", input_method: "mnk", region: "asia", tier: "all", hero_id: "lucio", pickrate: null, winrate: 50.1, banrate: 0 },
    ]);
    expect(heroes).toEqual({ ana: { hero_name: "Ana", role: "support" }, lucio: { hero_name: "Lúcio", role: "support" } });
  });

  test("quickplay's ban rate is missing, not zero", () => {
    const { rows } = parseRows(answer, { tier: "All", region: "Asia", queue: "qp", input_method: "mnk" });
    expect(rows.map((r) => r.banrate)).toEqual([null, null]);
  });
});

describe("the audit", () => {
  const heroes = { ana: { hero_name: "Ana", role: "support" as const } };
  const row = (tier: string, region: string, banrate: number | null) =>
    ({ queue: "comp", input_method: "mnk", region, tier, hero_id: "ana", pickrate: 10, winrate: 50, banrate }) as any;

  test("good data passes", () => {
    const rows = [row("all", "asia", 3), row("bronze", "asia", 2)];
    expect(audit(rows, heroes, ["All", "Bronze"], ["Asia"], "comp", null)).toEqual({ blocking: [], warnings: [] });
  });

  test("competitive with no bans anywhere is refused", () => {
    const rows = [row("all", "asia", 0), row("bronze", "asia", null)];
    expect(audit(rows, heroes, ["All", "Bronze"], ["Asia"], "comp", null).blocking[0]).toStartWith("every ban rate is zero");
  });

  test("a missing tier x region is refused", () => {
    const { blocking } = audit([row("all", "asia", 3)], heroes, ["All", "Bronze"], ["Asia"], "comp", null);
    expect(blocking).toEqual(["no rows for tier='bronze' region='asia'"]);
  });

  test("a hero vanishing is a warning, not a refusal", () => {
    const before = [row("all", "asia", 3), { ...row("all", "asia", 3), hero_id: "dva" }];
    const result = audit([row("all", "asia", 3)], heroes, ["All"], ["Asia"], "comp", before);
    expect(result).toEqual({ blocking: [], warnings: ['heroes present last run and gone now: ["dva"]'] });
  });
});
