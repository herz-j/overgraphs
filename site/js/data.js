// Loading and selecting.
//
// Deliberately not a twin of analyse.py: everything derived — the region
// averages, the presence column — is computed in pandas at build time by
// site/build.py calling analyse.py, and arrives here already done. This file
// only *selects* rows. If you find yourself adding arithmetic below, it
// belongs in overgraphs/analyse.py instead.
//
// The whole shaped table is small enough to fetch once and filter in memory,
// so changing a dropdown is a re-filter, not a round trip.

export const RATES = {
  pickrate: { label: "Pick rate", short: "Pick", solid: "Pickrate" },
  winrate:  { label: "Win rate",  short: "Win",  solid: "Winrate" },
  banrate:  { label: "Ban rate",  short: "Ban",  solid: "Banrate" },
  presence: { label: "Presence",  short: "Presence", solid: "Presence", derived: true },
};

async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} fetching ${url}`);
  return response.json();
}

export async function load(base = ".") {
  const [vocab, table, overview] = await Promise.all([
    json(`${base}/vocab.json`),
    json(`${base}/rates.json`),
    json(`${base}/overview.json`),
  ]);

  // Role and display name are the one thing joined on this side, because they
  // describe the hero rather than the measurement.
  const rows = table.rows.map((row) => ({
    ...row,
    role: table.heroes[row.hero_id]?.role ?? null,
    hero_name: table.heroes[row.hero_id]?.hero_name ?? row.hero_id,
  }));

  return {
    vocab,
    rows,
    overview,
    heroes: table.heroes,
    meta: {
      date: table.snapshot,
      patch: table.patch,
      fetchedAt: table.fetched_at,
    },
  };
}

// The trim half of analyse.shape_data, and only that half. Any argument left
// out is not filtered on. "all" is a real region in the table now — pandas put
// it there — so it needs no special case here.
export function shape(rows, filters = {}) {
  const { queue, input_method, region, tier, hero_id, role } = filters;
  let out = rows;

  if (queue) out = out.filter((r) => r.queue === queue);
  if (input_method) out = out.filter((r) => r.input_method === input_method);
  if (region) out = out.filter((r) => r.region === region);
  if (tier) out = out.filter((r) => r.tier === tier);
  if (hero_id) out = out.filter((r) => r.hero_id === hero_id);
  if (role) out = out.filter((r) => r.role === role);

  return out;
}

// Every rate is a column, presence included — analyse.add_presence_column put
// it there at build time.
export function rate(row, name) {
  return row[name] ?? null;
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
