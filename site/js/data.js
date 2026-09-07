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

// The measures a chart can plot. All four are percentages, but not of the same
// thing: three are a share of games, while fear factor is a share of the
// roster — how far a hero moves between the ban ranking and the win ranking,
// as a percentage of the hero pool. Same sign, different denominator, which is
// why it still carries properties that stop the page treating it like a rate:
//
//   unit      what to put after the number
//   signed    show a leading + on positives, because the sign is the reading
//   baseline  a value that means something on its own, so the chart's
//             reference line is a given rather than an average of what is on
//             screen. 50% is an even match; 0 fear factor is a hero banned
//             exactly as much as their winning warrants
//   needsBans quickplay has no ban phase, so neither of these exist there
//   offScatterAxes  kept off the scatter's two axes on purpose — see the note
//             in app.js. It is a fact about plotting a measure against another
//             rate, not about the measure itself, so it names the scatter
//             rather than listing the tabs that survive it: a new tab that is
//             not the scatter gets fear factor without editing this line.
export const RATES = {
  pickrate: { label: "Pick rate", short: "Pick", solid: "Pickrate", unit: "%" },
  winrate:  { label: "Win rate",  short: "Win",  solid: "Winrate",  unit: "%",
              baseline: 50, baselineLabel: "even" },
  banrate:  { label: "Ban rate",  short: "Ban",  solid: "Banrate",  unit: "%",
              needsBans: true },
  fear_factor: {
    label: "Fear factor", short: "Fear", solid: "Fear factor", unit: "%",
    signed: true, needsBans: true, offScatterAxes: true,
    baseline: 0, baselineLabel: "",
  },
};

// Every number the page prints goes through here, so the unit and the sign are
// decided once in RATES rather than at each call site.
export function format(value, name) {
  if (value === null || value === undefined) return "\u2014";
  const measure = RATES[name];
  const sign = measure.signed && value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}${measure.unit}`;
}

// "Win rate (%)". Every measure carries a unit now, but the conditional stays:
// it is what keeps a future unitless measure from getting an empty "()".
export const axisLabel = (name) =>
  RATES[name].unit ? `${RATES[name].label} (${RATES[name].unit})` : RATES[name].label;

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

// Which measures a given tab can offer. Two independent reasons to leave one
// out, and both are properties of the measure rather than a list kept here.
export function availableRates(queue, view = "scatter") {
  return Object.keys(RATES).filter((name) => {
    const measure = RATES[name];
    if (measure.needsBans && !hasBans(queue)) return false;
    if (measure.offScatterAxes && view === "scatter") return false;
    return true;
  });
}

// Competitive order, from constants.py. Sorting these as strings would give
// bronze/diamond/gold, which is the same trap pandas sets.
export const tierOrder = (vocab) => ["all", ...vocab.ranks];
