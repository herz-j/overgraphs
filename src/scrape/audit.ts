// Does a scrape look like good data? Checked before anything is written,
// because well-formed and correct are different things: the quickplay-as-
// competitive file (README §7) was flawless in every way but one.

import { ROLES, type Queue } from "../lib/constants.ts";
import type { Hero, ScrapedRow } from "../lib/types.ts";
import { QUEUES_WITHOUT_BANS, RATES } from "./blizzard.ts";

export interface AuditResult {
  /** Problems that stop this combination being written. */
  blocking: string[];
  /** Worth knowing; the write goes ahead. */
  warnings: string[];
}

const fmt = (values: readonly unknown[]) => JSON.stringify(values);

/**
 * Check one queue x input (or one map) before it's merged in.
 *
 * `tiers` and `regions` are what was asked for, in the site's spelling.
 * `previous` is the same combination from the last snapshot, for spotting
 * heroes appearing or vanishing; null if there isn't one.
 */
export function audit(
  rows: readonly ScrapedRow[],
  heroes: Record<string, Partial<Hero>>,
  tiers: readonly string[],
  regions: readonly string[],
  queue: Queue,
  previous: readonly ScrapedRow[] | null,
): AuditResult {
  const blocking: string[] = [];
  const warnings: string[] = [];
  if (rows.length === 0) return { blocking: ["no rows at all"], warnings };

  // One "cell" per tier x region: one table from the site.
  const cells = new Map<string, ScrapedRow[]>();
  for (const row of rows) {
    const key = `${row.tier}|${row.region}`;
    cells.set(key, [...(cells.get(key) ?? []), row]);
  }
  const cellName = (key: string) => `(${key.split("|").map((s) => `'${s}'`).join(", ")})`;

  const expected = tiers.flatMap((t) => regions.map((r) => `${t.toLowerCase()}|${r.toLowerCase()}`));
  for (const missing of expected.filter((k) => !cells.has(k)).sort()) {
    const [tier, region] = missing.split("|");
    blocking.push(`no rows for tier='${tier}' region='${region}'`);
  }

  const sizes = [...new Set([...cells.values()].map((c) => c.length))].sort((a, b) => a - b);
  if (sizes.length > 1) blocking.push(`tier/region cells have different hero counts: ${fmt(sizes)} — a partial fetch?`);

  for (const rate of RATES) {
    const bad = rows.filter((r) => r[rate] !== null && !(r[rate]! >= 0 && r[rate]! <= 100));
    if (bad.length) blocking.push(`${bad.length} ${rate} values outside 0-100 (e.g. ${bad[0]!.hero_id}=${bad[0]![rate]})`);
  }

  // The specific fingerprint of README §7: quickplay data under a competitive request.
  if (!QUEUES_WITHOUT_BANS.has(queue) && !rows.some((r) => r.banrate)) {
    blocking.push(
      "every ban rate is zero or missing across the whole scrape. This is what " +
        "a competitive request answered with quickplay looks like — check the rq " +
        "value the site is now using before trusting this.",
    );
  }

  for (const rate of ["pickrate", "winrate"] as const) {
    const empty = [...cells].filter(([, v]) => !v.some((r) => r[rate] !== null)).map(([k]) => k).sort();
    if (empty.length) warnings.push(`${rate} is empty for ${empty.length} tier/region cells, e.g. ${cellName(empty[0]!)}`);
  }

  const ids = [...new Set(rows.map((r) => r.hero_id))].sort();
  const roleless = ids.filter((id) => !heroes[id]?.role);
  if (roleless.length) warnings.push(`${roleless.length} heroes have no role from the API: ${fmt(roleless.slice(0, 5))}`);
  const nameless = ids.filter((id) => !heroes[id]?.hero_name);
  if (nameless.length) warnings.push(`${nameless.length} heroes have no display name from the API: ${fmt(nameless.slice(0, 5))}`);

  if (rows.some((r) => !r.hero_id)) {
    blocking.push("some rows have no hero_id — the API stopped sending `id`, which is the key every row is identified by");
  }

  const unknownRoles = [...new Set(Object.values(heroes).map((h) => h.role).filter((r) => r !== undefined))]
    .filter((r) => !(ROLES as readonly string[]).includes(r))
    .sort();
  if (unknownRoles.length) warnings.push(`roles not in src/lib/constants.ts ROLES: ${fmt(unknownRoles)}`);

  // New heroes are normal. One vanishing usually isn't, but Blizzard does
  // occasionally disable a hero mid-patch, so it's a warning, not a block.
  if (previous?.length) {
    const was = new Set(previous.map((r) => r.hero_id));
    const now = new Set(ids);
    const gone = [...was].filter((h) => !now.has(h)).sort();
    const added = ids.filter((h) => !was.has(h));
    if (gone.length) warnings.push(`heroes present last run and gone now: ${fmt(gone)}`);
    if (added.length) warnings.push(`new heroes since last run: ${fmt(added)}`);
  }

  return { blocking, warnings };
}

/** Print an audit's findings; true if it's safe to write. --force overrides. */
export function reportAudit({ blocking, warnings }: AuditResult, force: boolean): boolean {
  for (const note of warnings) console.log(`  note: ${note}`);
  if (blocking.length === 0) return true;
  console.log("\n  Refusing to write — this scrape does not look like good data:");
  for (const problem of blocking) console.log(`    - ${problem}`);
  if (force) {
    console.log("  --force given, writing anyway.\n");
    return true;
  }
  console.log("  The existing file has been left untouched. Pass --force to overwrite it.\n");
  return false;
}
