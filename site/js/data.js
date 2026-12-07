// Loading and selecting.
//
// The page fetches the day's raw snapshot and works everything out here, with
// the same src/lib/ code that tests/parity.test.ts checks against the old
// Python output. There is one implementation of every number on the page, and
// it lives in src/lib/; this file loads, joins and selects, and charts.js and
// ledger.js only draw. If you find yourself writing maths in those two, it
// belongs in src/lib/.
//
// The whole table is ~4,000 rows: small enough to work out once on load and
// filter in memory, so changing a dropdown is a re-filter, not a round trip.

import * as constants from "../../src/lib/constants.ts";
import { select, siteTable, rowsFrom, addFearFactor } from "../../src/lib/analyse.ts";
import { overview, heroOverview } from "../../src/lib/overview.ts";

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

// The vocabulary, in the shape the page has always read it in.
const vocab = {
  roles: [...constants.ROLES],
  regions: [...constants.REGIONS],
  ranks: [...constants.RANKS],
  queues: [...constants.QUEUES],
  inputs: [...constants.INPUT_METHODS],
  display: {
    role: constants.ROLE_DISPLAY,
    region: constants.REGION_DISPLAY,
    tier: constants.TIER_DISPLAY,
    queue: constants.QUEUE_DISPLAY,
    input: constants.INPUT_METHOD_DISPLAY,
  },
};

// Both overview tabs, worked out the first time each one is asked for and
// kept. Most visitors look at a handful of slices, so computing all 320 up
// front would be work nobody sees.
function overviews(snapshot) {
  const rows = rowsFrom(snapshot);
  let withFear = null;
  const slices = new Map();
  const heroes = new Map();
  return {
    // key: "queue|input|region|tier|role", role "all" meaning every role
    slice(key) {
      if (!slices.has(key)) {
        const [queue, input_method, region, tier, role] = key.split("|");
        slices.set(key, overview(rows, { queue, input_method, region, tier }, role === "all" ? null : role));
      }
      return slices.get(key);
    },
    hero(hero_id) {
      if (!heroes.has(hero_id)) {
        withFear ??= addFearFactor(rows);
        heroes.set(hero_id, heroOverview(withFear, hero_id));
      }
      return heroes.get(hero_id);
    },
  };
}

export async function load(base = ".") {
  const snapshot = await json(`${base}/snapshot.json`);

  // Role and display name are joined on here, because they describe the hero
  // rather than the measurement.
  const rows = siteTable(snapshot).map((row) => ({
    ...row,
    hero_name: snapshot.heroes[row.hero_id]?.hero_name ?? row.hero_id,
  }));

  return {
    vocab,
    rows,
    overview: overviews(snapshot),
    heroes: snapshot.heroes,
    meta: {
      date: snapshot.snapshot,
      patch: snapshot.patch,
      fetchedAt: snapshot.fetched_at,
    },
  };
}

// Any filter left out, null or empty is not filtered on. "all" is a real
// region in the table (siteTable added the averages), so it needs no special
// case here.
export function shape(rows, filters = {}) {
  const given = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
  return select(rows, given);
}

// Every rate is a column, fear factor included.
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

// Competitive order, from src/lib/constants.ts. Sorting these as strings
// would give bronze/diamond/gold.
export const tierOrder = (vocab) => ["all", ...vocab.ranks];
