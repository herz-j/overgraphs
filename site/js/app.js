// The page: one filter row, one chart, one table, and the state that ties them
// together. Every control scopes everything below it, so the chart and the
// table can never be showing different slices.

import { load, shape, rate, RATES, availableRates, hasRanks, tierOrder } from "./data.js";
import { bars, scatter, curve, clearTip, roleGlyph } from "./charts.js";
import { ledger } from "./ledger.js";
import { exportImage, COPY as EXPORT } from "./export.js";

// Order here is tab order, and the first one is where the site opens.
const VIEWS = {
  overview: { label: "Overview" },
  hero:     { label: "Hero Overview" },
  bars:     { label: "Bar" },  
  scatter:  { label: "Scatter", blurb: "Two rates against each other, one mark per hero." },
  curve:    { label: "Rank curve", blurb: "One measure across the eight competitive ranks." },
};

const barTitle = (label) => `${label}`;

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
  role: "all",     // "all" or one of the three roles — never a combination
  hero: "ana",     // the subject of the Hero Overview tab; boot fixes it up
  normalise: false,         // hold the axes still across role filters
  normaliseAverage: false,  // ...and the average line with them — see renderOptions
};

// `optionsOpen` is not in DEFAULTS and not in the url: it says whether a panel
// is folded open, which is a fact about this browser window rather than about
// the chart. A shared link should arrive showing the same picture, not the same
// furniture.
const state = { ...DEFAULTS, selected: new Set(), optionsOpen: false };

let data;
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

// -------------------------------------------------------------- url sharing

function toHash() {
  const parts = {
    v: state.view, q: state.queue, i: state.input_method, r: state.region,
    t: state.tier, x: state.x, y: state.y,
  };
  if (state.view === "hero") parts.ho = state.hero;
  if (state.role !== "all") parts.role = state.role;
  if (state.normalise) parts.n = "1";
  if (state.normaliseAverage) parts.na = "1";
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
  set("role", "role", ["all", ...data.vocab.roles]);
  state.normalise = params.get("n") === "1";
  state.normaliseAverage = params.get("na") === "1";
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
  // The rank curve is the one view that leaves these two out rather than
  // showing them dead: it is competitive-only (quickplay publishes no rank
  // breakdown), and the rank is its x-axis rather than something to pick.
  const scoped = state.view !== "curve";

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
    row.appendChild(roleButtons());
    return;
  }

  if (scoped) {
    row.appendChild(select("Queue", options(data.vocab.queues, display.queue), state.queue,
      (v) => update({ queue: v })));
  }

  row.appendChild(select("Input", options(data.vocab.inputs, display.input), state.input_method,
    (v) => update({ input_method: v })));

  row.appendChild(select("Region", options([...data.vocab.regions, "all"], display.region),
    state.region, (v) => update({ region: v })));

  if (scoped) {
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

  // Every chart gets the same control. On the curve nothing but the chosen
  // heroes is drawn, so the filter is really about the list underneath —
  // narrowing it to one role is how you find a hero to follow without reading
  // fifty names.
  row.appendChild(roleButtons());
}

// One control, the same on all three views: four buttons, exactly one lit.
//
// It used to be three independent toggles on the charts, which allowed slices
// like "tanks and supports but not damage" — a question nobody was asking, and
// one the overview cannot answer anyway (build.py precomputes one ledger per
// role, and merging two of them in the browser would be a second
// implementation of draw.overview()). Dropping the combinations makes the same
// control fit everywhere, and makes "all roles" a place you click rather than a
// state you reach by unclicking.
//
// Each role carries the glyph the charts give it, so the button and the mark it
// filters to are the same shape.
function roleButtons() {
  const { display } = data.vocab;
  const chips = document.createElement("div");
  chips.className = "field chips";
  const caption = chips.appendChild(document.createElement("span"));
  caption.className = "field-label";
  caption.textContent = "Role";

  const group = chips.appendChild(document.createElement("div"));
  group.className = "chip-row";
  for (const role of ["all", ...data.vocab.roles]) {
    const chip = group.appendChild(document.createElement("button"));
    chip.type = "button";
    chip.className = "chip";
    chip.dataset.role = role;
    if (role !== "all") chip.appendChild(roleGlyph(role));
    chip.appendChild(document.createTextNode(
      role === "all" ? "All roles" : display.role[role]));
    const on = state.role === role;
    chip.setAttribute("aria-pressed", String(on));
    // Re-clicking the lit button is a no-op rather than an undo: with an "all
    // roles" button there is somewhere to go back to, so a click that emptied
    // the filter would just be a second, hidden way of pressing it.
    if (!on) chip.addEventListener("click", () => update({ role }));
  }
  return chips;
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
    // The glyph always carries the role. The label only takes the role colour
    // once it is being followed, so the chosen few stand out of the list.
    chip.style.color = on ? `var(--${row.role})` : "";
    chip.append(roleGlyph(row.role), document.createTextNode(row.hero_name));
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

// -------------------------------------------------------------- options

// A folded panel under the hero list, for the settings that are genuinely
// specialised. It is shut by default and costs a click to open, which is the
// whole point: the filter row above is what everyone uses, and two more
// controls up there would be six things to read instead of four.
//
// Both settings answer the same complaint — that a role filter quietly changes
// what the chart is measured against — but they change different parts of it,
// so they are two switches rather than one. Normalising the axes is about
// where a mark sits; normalising the average is about what "average" names.
// Wanting either without the other is reasonable, and pairing them into one
// switch would make the chart do two things on one click.
function renderOptions() {
  const box = $("#options");
  box.replaceChildren();

  const panel = box.appendChild(document.createElement("details"));
  panel.className = "options-panel";
  panel.open = state.optionsOpen;
  // Folding is not part of the chart, so it records itself and stops there —
  // a re-render here would rebuild the panel mid-animation.
  panel.addEventListener("toggle", () => { state.optionsOpen = panel.open; });

  const head = panel.appendChild(document.createElement("summary"));
  head.className = "field-label";
  head.textContent = "GRAPH CONTROLS";

  const body = panel.appendChild(document.createElement("div"));
  body.className = "options-body";

  // The two ledger tabs have no axes to hold still and no average to hold with
  // them, so on those the panel is the export row and nothing else. It still
  // appears, because the export is the one control every tab has.
  if (!isLedger(state.view)) normaliseToggles(body);
  body.appendChild(exportRow());
}

function normaliseToggles(body) {
  // A switch that cannot change the picture dims and gives the reason, the way
  // the Rank select does under quickplay. What makes each one inert is
  // different, though, so they are two questions rather than one.
  //
  // The average is never taken over the heroes you are following — on every
  // chart it is the slice's average, so that "average" keeps meaning the field
  // rather than your own picks. A role filter is the only thing that narrows
  // it.
  const filtered = state.role !== "all";

  // The axis is a different matter: the bar chart is scaled to the bars it
  // draws, and following heroes is what decides those. So there the switch has
  // something to hold still even with all roles showing. The scatter draws
  // every hero whatever is followed, and the curve already scales from the
  // whole slice, so on those two the role filter is still the whole story.
  const narrowed = filtered
    || (state.view === "bars" && state.selected.size > 0);

  toggle(body, {
    on: state.normalise,
    label: "Normalise axes",
    note: narrowed ? "" : "",
    description: "Keeps the axes constant when filters are applied",
    onChange: (v) => update({ normalise: v }),
  });

  // The average line is only drawn for rates that have no natural baseline —
  // there is no "normal" pick rate, but 50% win rate is an even match and no
  // amount of filtering moves it. So on a chart showing only baselined rates
  // this switch has nothing to act on, and says so instead of pretending.
  const drawn = state.view === "scatter" ? [state.y, state.x] : [state.y];
  const averaged = drawn.some((name) => RATES[name].baseline === undefined);

  toggle(body, {
    on: state.normaliseAverage,
    label: "Normalise averages",
    note: averaged
      ? (filtered ? "" : "")
      : "no average on this graph",
    description: "Keeps the average lines constant when filters are applied",
    onChange: (v) => update({ normaliseAverage: v }),
  });
}

// -------------------------------------------------------------- export

// The chart, as a PNG to post. It reads the card rather than the state, so
// whatever is on screen is what comes out — including the heroes being
// followed and the labels that come with them.
//
// The button is the only thing here that knows anything: export.js is handed
// the card and told what to call the file, and nothing about the shape of the
// image is decided in this file.
function exportRow() {
  const row = document.createElement("div");
  row.className = "toggle-row";

  const button = row.appendChild(document.createElement("button"));
  button.type = "button";
  button.className = "hero-action export-action";
  button.textContent = EXPORT.button;

  const blurb = row.appendChild(document.createElement("p"));
  blurb.className = "options-note";
  blurb.textContent = EXPORT.note;

  button.addEventListener("click", async () => {
    button.disabled = true;
    button.textContent = EXPORT.working;
    try {
      await exportImage($("#chart"), { meta: data.meta, name: exportName() });
      button.textContent = EXPORT.button;
    } catch (error) {
      // Left saying so rather than reverting: a click that produced no file and
      // no explanation reads as a broken button.
      console.error(error);
      button.textContent = EXPORT.failed;
    } finally {
      button.disabled = false;
    }
  });

  return row;
}

const slug = (text) =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// Named after what it is a picture of, so a folder of these is readable. The
// snapshot date rather than today: rates drift within a patch, so the date the
// numbers were fetched is the one that identifies them.
function exportName() {
  const what = state.view === "hero"
    ? `${state.view} ${data.heroes[state.hero]?.hero_name ?? state.hero}`
    : `${state.view} ${slice()}`;
  return `overgraphs-${slug(what)}-${data.meta.date}.png`;
}

// A checkbox, its name, and the paragraph saying why you would want it. The
// note beside the name is for when the switch is inert — it stays clickable
// rather than disabled, because the state is still worth setting for the
// moment the filter comes back on, and a url can carry it either way.
function toggle(parent, { on, label, note, description, onChange }) {
  const row = parent.appendChild(document.createElement("div"));
  row.className = "toggle-row" + (note ? " field-off" : "");

  const control = row.appendChild(document.createElement("label"));
  control.className = "toggle";

  const check = control.appendChild(document.createElement("input"));
  check.type = "checkbox";
  check.checked = on;
  check.addEventListener("change", () => onChange(check.checked));

  const name = control.appendChild(document.createElement("span"));
  name.textContent = label;

  if (note) {
    const why = control.appendChild(document.createElement("em"));
    why.textContent = note;
  }

  const blurb = row.appendChild(document.createElement("p"));
  blurb.className = "options-note";
  blurb.textContent = description;
}

// -------------------------------------------------------------- ledger

// Both tabs are a lookup: build.py has already called draw.overview() and
// draw.hero_overview() for every slice and every hero.
function renderLedger(host) {
  const shared = { heroes: data.heroes, display: data.vocab.display };

  if (state.view === "overview") {
    // Five parts, in build.py's order — where "all" means no role filter
    // rather than a fourth role, the same as it does in the state.
    const key = [state.queue, state.input_method, state.region, state.tier,
                 state.role].join("|");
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

// The same slice twice over, with and without the role filter. `withRole:
// false` is what the normalise option draws its axis range from — the heroes
// the filter hides are not plotted, but they still get a say in how far the
// axis reaches.
function currentRows({ withRole = true } = {}) {
  const filters = {
    queue: state.queue,
    input_method: state.input_method,
    region: state.region,
  };
  if (state.view !== "curve") filters.tier = state.tier;
  let rows = shape(data.rows, filters);
  if (withRole && state.role !== "all") rows = rows.filter((r) => r.role === state.role);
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
  if (state.role !== "all") bits.push(display.role[state.role]);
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
    renderOptions();
    toHash();
    return;
  }

  const rows = currentRows();
  // The two switches want the same wider set, so it is worked out once.
  //
  // This used to skip the work whenever no role filter was on, because back
  // then the role filter was the only thing that could narrow a chart — with
  // all roles showing, the whole slice *was* what was drawn. The bar chart
  // broke that: following heroes trims it to them, so the drawn set can be
  // narrower than the slice with every role showing. The guard is gone rather
  // than extended, because the wider set is what the switch means in every
  // case, and handing a chart a `scaleRows` identical to its `rows` costs one
  // filter and changes nothing.
  const whole = state.normalise || state.normaliseAverage
    ? currentRows({ withRole: false })
    : null;
  const shared = {
    rows,
    scaleRows: state.normalise ? whole : null,
    refRows: state.normaliseAverage ? whole : null,
    display: data.vocab.display,
    selected: state.selected,
    onPick: toggleHero,
    subtitle: slice(),
  };

  if (state.view === "bars") {
    bars(host, { ...shared, y: state.y, title: barTitle(RATES[state.y].label) });
  } else if (state.view === "scatter") {
    scatter(host, { ...shared, x: state.x, y: state.y,
      title: `${RATES[state.y].label} against ${RATES[state.x].label}` });
  } else {
    curve(host, { ...shared, y: state.y, tiers: data.vocab.ranks,
      title: `${RATES[state.y].label} by rank` });
  }

  renderHeroes(rows);
  renderOptions();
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
  // win/ban scatter rotated. Everywhere it is the only measure on the chart it
  // is fine, so it is the scatter that leaves it out, and a hand-written url
  // asking for it on an axis lands back on a rate here.
  const rates = availableRates(state.queue, state.view);
  if (!rates.includes(state.x)) state.x = "pickrate";
  if (!rates.includes(state.y)) state.y = "winrate";
  // Filtering by role unfollows the heroes it excludes, rather than keeping
  // them followed but invisible. Role is the only control that changes *which*
  // heroes exist — every queue/input/region/rank combination carries all of
  // them — so this is the whole of it.
  if (state.role !== "all") {
    state.selected = new Set([...state.selected]
      .filter((hero) => data.heroes[hero]?.role === state.role));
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

// -------------------------------------------------------------- theme

// Deliberately not in `state` and not in the url, for the same reason
// `optionsOpen` is not: it says how this browser likes to look at the page,
// not what the page is showing. A link shared from light mode should arrive
// showing the same chart, not impose a palette on whoever opens it.
//
// Nothing here has to redraw anything. Every colour in the charts is handed to
// the SVG as `var(--something)` rather than resolved to a hex in JavaScript,
// so moving the attribute on <html> is the whole of the change — the browser
// recascades and the bars are a different colour. That was not planned for;
// it is just what not putting colours in the JavaScript bought.
const THEME_KEY = "overgraphs-theme";
const THEMES = ["dark", "light"];   // first is the default

function applyTheme(name) {
  // Anything unrecognised lands on the default rather than being written to
  // the attribute as-is. `data-theme="undefined"` matches no block in
  // tokens.css, which CSS resolves by falling back to :root — so the page
  // would look right while both buttons sat unpressed, which is the kind of
  // half-broken that never gets noticed.
  if (!THEMES.includes(name)) name = THEMES[0];
  document.documentElement.dataset.theme = name;
  for (const button of $$(".theme-option")) {
    button.setAttribute("aria-pressed", String(button.dataset.themeChoice === name));
  }
}

// Wrapped because localStorage throws rather than returning null when a
// browser is set to block site data — the same reason the head of index.html
// guards its read.
function storedTheme() {
  try { return localStorage.getItem(THEME_KEY); } catch (ignored) { return null; }
}

function initTheme() {
  // index.html has already settled the theme before the first paint — stored
  // choice, else the visitor's system setting. This catches the buttons up to
  // whatever it decided and listens from there.
  applyTheme(document.documentElement.dataset.theme);

  for (const button of $$(".theme-option")) {
    button.addEventListener("click", () => {
      applyTheme(button.dataset.themeChoice);
      // Written only on a click, which is what makes a click mean something:
      // until there is a stored value the system setting is still in charge,
      // and reading it back is how the listener below knows to stand down.
      try { localStorage.setItem(THEME_KEY, button.dataset.themeChoice); } catch (ignored) {}
    });
  }

  // A laptop that turns light at sunrise should turn the page with it, but
  // only for someone who has not said otherwise. Checked at the moment the
  // event arrives rather than captured up front, so clicking the switch during
  // a session stops this immediately.
  window.matchMedia?.("(prefers-color-scheme: light)")
    .addEventListener("change", (event) => {
      if (storedTheme() === null) applyTheme(event.matches ? "light" : "dark");
    });
}

// -------------------------------------------------------------- boot

async function main() {
  // Before the fetch, and outside the try: the switch is furniture rather than
  // data, and a day the scraper fails is the worst day for the page to also
  // stop responding to a click.
  initTheme();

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
