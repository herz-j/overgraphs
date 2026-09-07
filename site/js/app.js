// The page: one filter row, one chart, one table, and the state that ties them
// together. Every control scopes everything below it, so the chart and the
// table can never be showing different slices.

import { load, shape, rate, RATES, availableRates, hasRanks, tierOrder } from "./data.js";
import { scatter, curve, clearTip } from "./charts.js";
import { ledger } from "./ledger.js";

// Order here is tab order, and the first one is where the site opens.
const VIEWS = {
  overview: { label: "Overview" },
  hero:     { label: "Hero Overview" },
  scatter:  { label: "Scatter", blurb: "Two rates against each other, one mark per hero." },
  curve:    { label: "Rank curve", blurb: "One measure across the eight competitive ranks." },
};

// The two ledger tabs read a precomputed answer rather than the row table.
const isLedger = (view) => view === "overview" || view === "hero";

const DEFAULTS = {
  view: "overview",
  queue: "comp",
  input_method: "mnk",
  region: "all",
  tier: "all",
  x: "pickrate",
  y: "winrate",
  hero: "ana",     // the subject of the Hero Overview tab; boot fixes it up
};

const state = { ...DEFAULTS, roles: new Set(), selected: new Set() };

let data;
const $ = (sel) => document.querySelector(sel);

// -------------------------------------------------------------- url sharing

function toHash() {
  const parts = {
    v: state.view, q: state.queue, i: state.input_method, r: state.region,
    t: state.tier, x: state.x, y: state.y,
  };
  if (state.view === "hero") parts.ho = state.hero;
  if (state.roles.size) parts.role = [...state.roles].join(",");
  if (state.selected.size) parts.h = [...state.selected].join(",");
  const next = "#" + new URLSearchParams(parts).toString();
  if (next !== location.hash) history.replaceState(null, "", next);
}

function fromHash() {
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.size) return;

  // A hash describes the whole state, not a patch on top of whatever was
  // showing. Without this, going back to a url that has no `role=` would leave
  // the previous role filter applied — and then quietly write it back into the
  // url, so the link no longer means what it said.
  Object.assign(state, DEFAULTS);
  state.roles = new Set();
  state.selected = new Set();

  const set = (key, field, valid) => {
    const value = params.get(key);
    if (value && (!valid || valid.includes(value))) state[field] = value;
  };
  set("v", "view", Object.keys(VIEWS));
  set("q", "queue", data.vocab.queues);
  set("i", "input_method", data.vocab.inputs);
  set("r", "region", [...data.vocab.regions, "all"]);
  set("t", "tier", tierOrder(data.vocab));
  set("x", "x", Object.keys(RATES));
  set("y", "y", Object.keys(RATES));
  set("ho", "hero", Object.keys(data.heroes));
  const roles = params.get("role");
  if (roles) state.roles = new Set(roles.split(",").filter((r) => data.vocab.roles.includes(r)));
  const heroes = params.get("h");
  if (heroes) state.selected = new Set(heroes.split(",").filter((h) => h in data.heroes));
}

// -------------------------------------------------------------- controls

function select(id, options, value, onChange, { disabled = false, note = "" } = {}) {
  const wrap = document.createElement("label");
  wrap.className = "field" + (disabled ? " field-off" : "");

  const caption = wrap.appendChild(document.createElement("span"));
  caption.className = "field-label";
  caption.textContent = id;
  if (note) {
    const hint = caption.appendChild(document.createElement("em"));
    hint.textContent = note;
  }

  const box = wrap.appendChild(document.createElement("select"));
  box.disabled = disabled;
  for (const option of options) {
    const node = box.appendChild(document.createElement("option"));
    node.value = option.value;
    node.textContent = option.label;
    node.selected = option.value === value;
  }
  box.addEventListener("change", () => onChange(box.value));
  return wrap;
}

function options(values, display) {
  return values.map((value) => ({ value, label: display?.[value] ?? value }));
}

function renderControls() {
  const row = $("#controls");
  row.replaceChildren();
  const { display } = data.vocab;
  const ranked = hasRanks(state.queue);
  const rates = availableRates(state.queue, state.view);
  const isScatter = state.view === "scatter";

  // Hero Overview scans every slice there is, so the only thing left to choose
  // is whose numbers to look at.
  if (state.view === "hero") {
    const heroes = Object.entries(data.heroes)
      .map(([value, hero]) => ({ value, label: hero.hero_name }))
      .sort((a, b) => a.label.localeCompare(b.label));
    row.appendChild(select("Hero", heroes, state.hero, (v) => update({ hero: v })));
    return;
  }

  // Overview takes the four slice controls plus the role, and no rate: it names
  // every rate down its spine at once, so there is nothing to pick there.
  if (state.view === "overview") {
    row.appendChild(select("Queue", options(data.vocab.queues, display.queue), state.queue,
      (v) => update({ queue: v })));
    row.appendChild(select("Input", options(data.vocab.inputs, display.input), state.input_method,
      (v) => update({ input_method: v })));
    row.appendChild(select("Region", options([...data.vocab.regions, "all"], display.region),
      state.region, (v) => update({ region: v })));
    row.appendChild(select("Rank", options(ranked ? tierOrder(data.vocab) : ["all"], display.tier),
      state.tier, (v) => update({ tier: v }),
      { disabled: !ranked, note: ranked ? "" : "quickplay has no ranks" }));
    row.appendChild(roleChips(true));
    return;
  }

  // The rank curve leaves two controls out rather than showing them dead: it
  // is competitive-only (quickplay publishes no rank breakdown), and the rank
  // is its x-axis rather than something to pick.
  if (isScatter) {
    row.appendChild(select("Queue", options(data.vocab.queues, display.queue), state.queue,
      (v) => update({ queue: v })));
  }

  row.appendChild(select("Input", options(data.vocab.inputs, display.input), state.input_method,
    (v) => update({ input_method: v })));

  row.appendChild(select("Region", options([...data.vocab.regions, "all"], display.region),
    state.region, (v) => update({ region: v })));

  if (isScatter) {
    row.appendChild(select("Rank", options(ranked ? tierOrder(data.vocab) : ["all"], display.tier),
      state.tier, (v) => update({ tier: v }),
      { disabled: !ranked, note: ranked ? "" : "quickplay has no ranks" }));
  }

  if (isScatter) {
    row.appendChild(select("Vertical", options(rates, rateLabels()), state.y,
      (v) => update(setAxis("y", v))));
    row.appendChild(swapControl());
    row.appendChild(select("Horizontal", options(rates, rateLabels()), state.x,
      (v) => update(setAxis("x", v))));
  } else {
    row.appendChild(select("Rate", options(rates, rateLabels()), state.y,
      (v) => update({ y: v })));
  }

  // Both charts get the role chips. On the curve nothing but the chosen heroes
  // is drawn, so the filter is really about the list underneath — narrowing it
  // to one role is how you find a hero to follow without reading fifty names.
  row.appendChild(roleChips(false));
}

// The chips look the same everywhere, but they mean two different things.
//
// On the charts they narrow what is drawn, so any combination is a sensible
// picture and they toggle independently. Overview is single-select: it asks who
// holds each extreme, and build.py has one precomputed answer per role. "Tanks
// and supports but not damage" is not a slice that exists — and merging two
// ledgers in the browser would be a second implementation of draw.overview().
function roleChips(single) {
  const { display } = data.vocab;
  const chips = document.createElement("div");
  chips.className = "field chips";
  const caption = chips.appendChild(document.createElement("span"));
  caption.className = "field-label";
  caption.textContent = "Roles";

  const group = chips.appendChild(document.createElement("div"));
  group.className = "chip-row";
  for (const role of data.vocab.roles) {
    const chip = group.appendChild(document.createElement("button"));
    chip.type = "button";
    chip.className = "chip";
    chip.dataset.role = role;
    chip.textContent = display.role[role];
    // An empty set means every role, so every chip lights — same reading in
    // both modes, and the "all" state needs no chip of its own.
    const on = state.roles.size === 0 || state.roles.has(role);
    chip.setAttribute("aria-pressed", String(on));
    chip.addEventListener("click", () => update({ roles: pickRole(role, single) }));
  }
  return chips;
}

// Clicking the only lit role clears back to all, in both modes — a chip is its
// own undo, and you can never turn everything off and be left with nothing.
function pickRole(role, single) {
  if (single) {
    return state.roles.size === 1 && state.roles.has(role) ? new Set() : new Set([role]);
  }
  const roles = new Set(state.roles.size ? state.roles : data.vocab.roles);
  roles.has(role) ? roles.delete(role) : roles.add(role);
  if (roles.size === data.vocab.roles.length || roles.size === 0) roles.clear();
  return roles;
}

const rateLabels = () =>
  Object.fromEntries(Object.entries(RATES).map(([k, v]) => [k, v.label]));

// Choosing the rate that is already on the other axis swaps the two, rather
// than bumping that axis to some third rate nobody asked for. Going from
// pick/win to ban/pick then takes two deliberate picks instead of three and a
// surprise.
function setAxis(axis, value) {
  const other = axis === "x" ? "y" : "x";
  if (value === state[other]) return { [axis]: value, [other]: state[axis] };
  return { [axis]: value };
}

function swapControl() {
  const wrap = document.createElement("div");
  wrap.className = "field field-swap";
  const spacer = wrap.appendChild(document.createElement("span"));
  spacer.className = "field-label";
  spacer.setAttribute("aria-hidden", "true");
  spacer.textContent = "\u00a0";

  const button = wrap.appendChild(document.createElement("button"));
  button.type = "button";
  button.className = "swap";
  button.title = "Swap the axes";
  button.setAttribute("aria-label", "Swap the vertical and horizontal rates");
  button.textContent = "\u21c4";
  button.addEventListener("click", () => update({ x: state.y, y: state.x }));
  return wrap;
}

function renderTabs() {
  const tabs = $("#views");
  tabs.replaceChildren();
  for (const [key, view] of Object.entries(VIEWS)) {
    const disabled = key === "curve" && !hasRanks(state.queue);
    const button = tabs.appendChild(document.createElement("button"));
    button.type = "button";
    button.className = "tab";
    button.role = "tab";
    button.textContent = view.label;
    button.disabled = disabled;
    button.setAttribute("aria-selected", String(state.view === key));
    if (disabled) button.title = "Quickplay has no rank breakdown";
    button.addEventListener("click", () => update({ view: key }));
  }
}

// -------------------------------------------------------------- heroes

// Every hero currently on the chart, as a button. This is the only hero
// selector — clicking a mark on the chart does the same thing.
function renderHeroes(rows) {
  const box = $("#heroes");
  box.replaceChildren();

  const heroes = [...new Map(rows.map((r) => [r.hero_id, r])).values()]
    .sort((a, b) => a.hero_name.localeCompare(b.hero_name));

  // Both bulk actions only ever act on the heroes currently on the chart, so
  // "select all" under a role filter cannot follow a hero you can't see.
  const shown = heroes.map((row) => row.hero_id);
  const following = shown.filter((hero) => state.selected.has(hero)).length;
  box.appendChild(heroesHead(shown, following));

  const list = box.appendChild(document.createElement("div"));
  list.className = "hero-list";

  for (const row of heroes) {
    const on = state.selected.has(row.hero_id);
    const chip = list.appendChild(document.createElement("button"));
    chip.type = "button";
    chip.className = "hchip";
    chip.setAttribute("aria-pressed", String(on));
    // The dot always carries the role. The label only takes the role colour
    // once it is being followed, so the chosen few stand out of the list.
    chip.style.color = on ? `var(--${row.role})` : "";

    const dot = document.createElement("i");
    dot.style.background = `var(--${row.role})`;
    chip.append(dot, document.createTextNode(row.hero_name));
    chip.addEventListener("click", () => toggleHero(row.hero_id));
  }
}

// The caption doubles as the feedback for the two buttons: it is the only place
// that says how many of the heroes on the chart are being followed.
function heroesHead(shown, following) {
  const head = document.createElement("div");
  head.className = "heroes-head";

  const caption = head.appendChild(document.createElement("span"));
  caption.className = "field-label";
  caption.textContent = "Heroes";
  const count = caption.appendChild(document.createElement("em"));
  count.textContent = following
    ? `${following} of ${shown.length} followed`
    : `${shown.length} on the chart`;

  const actions = head.appendChild(document.createElement("div"));
  actions.className = "heroes-actions";

  const action = (label, disabled, selected) => {
    const button = actions.appendChild(document.createElement("button"));
    button.type = "button";
    button.className = "hero-action";
    button.textContent = label;
    button.disabled = disabled;
    button.addEventListener("click", () => update({ selected: selected() }));
  };

  // Clearing drops only what is on the chart. Under a role filter the heroes
  // it hides are already unfollowed by reconcile(), so in practice that is the
  // whole selection either way — but it keeps the two buttons exact opposites.
  action("Select all", following === shown.length,
    () => new Set([...state.selected, ...shown]));
  action("Clear all", following === 0,
    () => new Set([...state.selected].filter((hero) => !shown.includes(hero))));

  return head;
}

function toggleHero(hero) {
  const selected = new Set(state.selected);
  if (selected.has(hero)) selected.delete(hero);
  else selected.add(hero);
  update({ selected });
}

// -------------------------------------------------------------- ledger

// Both tabs are a lookup: build.py has already called draw.overview() and
// draw.hero_overview() for every slice and every hero.
function renderLedger(host) {
  const shared = { heroes: data.heroes, display: data.vocab.display };

  if (state.view === "overview") {
    // Five parts, in build.py's order. Overview is single-select, so the set
    // holds either one role or nothing, and nothing is the "all" key.
    const [role = "all"] = state.roles;
    const key = [state.queue, state.input_method, state.region, state.tier, role].join("|");
    ledger(host, {
      ...shared,
      rows: data.overview.slices[key],
      title: VIEWS.overview.label,
      subtitle: slice(),
    });
    return;
  }

  ledger(host, {
    ...shared,
    rows: data.overview.heroes[state.hero],
    title: data.heroes[state.hero]?.hero_name ?? state.hero,
    note: "banrate and fear factor only exist in ranked queue",
  });
}

// -------------------------------------------------------------- render

function currentRows() {
  const filters = {
    queue: state.queue,
    input_method: state.input_method,
    region: state.region,
  };
  if (state.view !== "curve") filters.tier = state.tier;
  let rows = shape(data.rows, filters);
  if (state.roles.size) rows = rows.filter((r) => state.roles.has(r.role));
  if (state.view === "curve") rows = rows.filter((r) => r.tier !== "all");
  return rows;
}

function slice() {
  const { display } = data.vocab;
  const bits = [display.queue[state.queue], display.input[state.input_method],
                display.region[state.region]];
  if (state.view !== "curve") bits.push(display.tier[state.tier]);
  // Only when it is actually narrowing something. The chips say so too, but the
  // subtitle is what survives a screenshot, and on the overview a role filter
  // changes which hero holds the extreme — that has to be on the picture.
  if (state.roles.size) {
    bits.push(data.vocab.roles.filter((r) => state.roles.has(r))
      .map((r) => display.role[r]).join(" + "));
  }
  return bits.join(" · ");
}

function render() {
  clearTip();   // whatever it was pointing at is about to be redrawn
  renderTabs();
  renderControls();

  const host = $("#chart");

  // The ledger tabs have no chart, no marks to follow and no hero list under
  // them — the hero list is a chart control, and there is no chart.
  $("#heroes").hidden = isLedger(state.view);
  if (isLedger(state.view)) {
    renderLedger(host);
    toHash();
    return;
  }

  const rows = currentRows();
  const shared = {
    rows,
    display: data.vocab.display,
    roles: data.vocab.roles.filter((r) => !state.roles.size || state.roles.has(r)),
    selected: state.selected,
    onPick: toggleHero,
    subtitle: slice(),
  };

  if (state.view === "scatter") {
    scatter(host, { ...shared, x: state.x, y: state.y,
      title: `${RATES[state.y].label} against ${RATES[state.x].label}` });
  } else {
    curve(host, { ...shared, y: state.y, tiers: data.vocab.ranks,
      title: `${RATES[state.y].label} by rank` });
  }

  renderHeroes(rows);
  toHash();
}

// Keeps the state self-consistent before drawing: quickplay has no ranks and
// no bans, so a leftover selection of either has to fall back rather than
// silently produce an empty chart.
function reconcile() {
  if (!data.heroes[state.hero]) [state.hero] = Object.keys(data.heroes).sort();
  if (!hasRanks(state.queue)) {
    state.tier = "all";
    if (state.view === "curve") state.view = "scatter";
  }
  // View-aware: the scatter's two axes are the one place fear factor would
  // mislead — plotted against a rate it is built from, it mostly redraws the
  // win/ban scatter rotated. So it lives on the curve only, and a hand-written
  // url asking for it on an axis lands back on a rate here.
  const rates = availableRates(state.queue, state.view);
  if (!rates.includes(state.x)) state.x = "pickrate";
  if (!rates.includes(state.y)) state.y = "winrate";
  // Overview holds at most one role, so a two-role filter carried over from the
  // curve has to land somewhere. Clearing to "all" is the honest answer —
  // keeping whichever role came first would silently drop the other one.
  if (state.view === "overview" && state.roles.size > 1) state.roles = new Set();
  // Filtering by role unfollows the heroes it excludes, rather than keeping
  // them followed but invisible. Role is the only control that changes *which*
  // heroes exist — every queue/input/region/rank combination carries all of
  // them — so this is the whole of it.
  if (state.roles.size) {
    state.selected = new Set([...state.selected]
      .filter((hero) => state.roles.has(data.heroes[hero]?.role)));
  }
  // Only a hand-written url can still land here — the axis controls swap
  // instead of colliding.
  if (state.view === "scatter" && state.x === state.y) {
    state.x = state.y === "pickrate" ? "winrate" : "pickrate";
  }
}

function update(patch) {
  Object.assign(state, patch);
  reconcile();
  render();
}

// -------------------------------------------------------------- boot

async function main() {
  try {
    data = await load(".");
  } catch (error) {
    $("#chart").textContent = `Could not load the data: ${error.message}`;
    return;
  }

  fromHash();
  reconcile();

  const { meta } = data;
  $("#patch").textContent = meta.patch;
  $("#snapshot").textContent = meta.date;
  const stamp = $("#fetched");
  stamp.dateTime = meta.fetchedAt;
  stamp.textContent = new Date(meta.fetchedAt).toLocaleString(undefined, {
    dateStyle: "medium", timeStyle: "short",
  });

  document.body.classList.remove("loading");
  render();

  window.addEventListener("hashchange", () => { fromHash(); reconcile(); render(); });
}

main();
