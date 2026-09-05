// Loading and reshaping — the browser-side twin of parse.py and analyse.py.
//
// The whole dataset is about 30 KB gzipped, so the page fetches it once and
// does its filtering in memory. There is no API and no per-view file: changing
// a dropdown is a re-filter, not a round trip.

const NUMERIC = ["pickrate", "winrate", "banrate"];

export const RATES = {
  pickrate: { label: "Pick rate", short: "Pick" },
  winrate:  { label: "Win rate",  short: "Win" },
  banrate:  { label: "Ban rate",  short: "Ban" },
  presence: { label: "Presence",  short: "Presence", derived: true },
};

async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} fetching ${url}`);
  return response.json();
}

export async function load(base = ".") {
  const [vocab, index] = await Promise.all([
    json(`${base}/vocab.json`),
    json(`${base}/data/index.json`),
  ]);

  const entry = index.snapshots.find((s) => s.date === index.latest) ?? index.snapshots[0];
  if (!entry) throw new Error("data/index.json lists no snapshots");
  const snapshot = await json(`${base}/data/${entry.path}`);

  // Role is attached here rather than at draw time. It travels with the row,
  // so averaging the regions later cannot lose it.
  const rows = snapshot.rows.map((row) => ({
    ...row,
    role: snapshot.heroes[row.hero_id]?.role ?? null,
    hero_name: snapshot.heroes[row.hero_id]?.hero_name ?? row.hero_id,
  }));

  return {
    vocab,
    rows,
    heroes: snapshot.heroes,
    meta: {
      date: snapshot.snapshot,
      patch: snapshot.patch,
      fetchedAt: snapshot.fetched_at,
      combinations: snapshot.combinations,
      snapshots: index.snapshots.map((s) => s.date),
    },
  };
}

// The twin of analyse.shape_data. Any argument left out is not filtered on.
export function shape(rows, filters = {}) {
  const { queue, input_method, region, tier, hero_id, role } = filters;
  let out = rows;

  if (queue) out = out.filter((r) => r.queue === queue);
  if (input_method) out = out.filter((r) => r.input_method === input_method);
  if (region && region !== "all") out = out.filter((r) => r.region === region);
  if (tier) out = out.filter((r) => r.tier === tier);
  if (hero_id) out = out.filter((r) => r.hero_id === hero_id);
  if (role) out = out.filter((r) => r.role === role);

  if (region === "all") out = averageRegions(out);
  return out;
}

// The twin of analyse.generate_region_all_data.
//
// Worth being explicit about: this is an unweighted mean, so it treats the
// three regions as equally populated, which they are not. "All regions" here
// is something we compute, not something Blizzard reports — unlike the "all"
// *rank*, which does come from Blizzard.
function averageRegions(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.queue}|${row.input_method}|${row.tier}|${row.hero_id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  return [...groups.values()].map((group) => {
    const [first] = group;
    const out = {
      queue: first.queue,
      input_method: first.input_method,
      tier: first.tier,
      hero_id: first.hero_id,
      hero_name: first.hero_name,
      role: first.role,
      region: "all",
    };
    for (const key of NUMERIC) out[key] = round1(mean(group.map((r) => r[key])));
    return out;
  });
}

// Missing rates are legitimate — the scraper writes null for an absent or
// negative value — so they are skipped, the way pandas skips NaN. A group with
// nothing in it at all averages to null rather than to zero.
function mean(values) {
  const known = values.filter((v) => v !== null && v !== undefined && !Number.isNaN(v));
  if (!known.length) return null;
  return known.reduce((a, b) => a + b, 0) / known.length;
}

const round1 = (v) => (v === null ? null : Math.round(v * 10) / 10);

// Reads a rate off a row, including the one we derive rather than scrape.
export function rate(row, name) {
  if (name !== "presence") return row[name] ?? null;
  const { pickrate, banrate } = row;
  if (pickrate === null || banrate === null) return null;
  return round1(pickrate + banrate);
}

// Quickplay has no bans and no rank breakdown — verified in the data, not
// assumed: every quickplay row carries banrate null and tier "all".
export const hasBans = (queue) => queue !== "qp";
export const hasRanks = (queue) => queue !== "qp";

export function availableRates(queue) {
  return Object.keys(RATES).filter((r) =>
    hasBans(queue) || (r !== "banrate" && r !== "presence"));
}

// Competitive order, from constants.py. Sorting these as strings would give
// bronze/diamond/gold, which is the same trap pandas sets.
export const tierOrder = (vocab) => ["all", ...vocab.ranks];
