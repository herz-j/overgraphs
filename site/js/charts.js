// Charts, drawn as plain SVG. No library — the shapes here are simple enough
// that a dependency would cost more than it saved, and it keeps the build to a
// file copy.
//
// Three fixed rules run through all of them: marks are thin, the grid is a
// solid hairline one step off the background, and no value is reachable only
// by hovering (the table below the chart always has it too).

import { RATES, rate, format, axisLabel } from "./data.js";

const NS = "http://www.w3.org/2000/svg";
const ROLE_MARK = { tank: "circle", damage: "triangle", support: "square" };

// Role is carried by colour AND shape. Blue and green separate well for the
// two common kinds of colourblindness but not for tritanopia, so shape is the
// channel that covers the case colour does not.
//
// No chart draws its own key. The role filter above every chart is already
// one — four buttons, each with the mark it filters to, in the colour it
// filters to, next to the name — and it is on screen whichever chart is
// showing. A legend underneath would be that same key printed twice.
//
// The bar chart is the exception, and for a reason that does not generalise:
// there, every row is already labelled with the hero's name, so a glyph beside
// it would be a second reading of a row that identifies itself. On the scatter
// and the curve a mark is anonymous until you hover it, which is what makes
// shape carry information there rather than repeat it.
function el(tag, attrs = {}, parent = null) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) node.setAttribute(k, v);
  }
  if (parent) parent.appendChild(node);
  return node;
}

const roleColour = (role) => `var(--${role})`;

// ---------------------------------------------------------------- tooltip

let tip;
function tooltip() {
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "tooltip";
    tip.setAttribute("role", "status");
    tip.hidden = true;
    document.body.appendChild(tip);
  }
  return tip;
}

// Series names come from scraped data, so they are inserted as text, never as
// markup.
function showTip(x, y, { title, note, rows }, side = "right") {
  const node = tooltip();
  node.replaceChildren();

  const head = node.appendChild(document.createElement("div"));
  head.className = "tooltip-head";
  head.appendChild(document.createTextNode(title));
  if (note) {
    const small = head.appendChild(document.createElement("span"));
    small.className = "tooltip-note";
    small.appendChild(document.createTextNode(note));
  }

  for (const row of rows) {
    const line = node.appendChild(document.createElement("div"));
    line.className = "tooltip-row";
    if (row.colour) {
      const key = line.appendChild(document.createElement("span"));
      key.className = "tooltip-key";
      key.style.background = row.colour;
    }
    // The value leads: the reader already knows which hero they are pointing at.
    const value = line.appendChild(document.createElement("strong"));
    value.appendChild(document.createTextNode(row.value));
    const label = line.appendChild(document.createElement("span"));
    label.appendChild(document.createTextNode(row.label));
  }

  node.hidden = false;
  const box = node.getBoundingClientRect();
  const wanted = side === "left" ? x - box.width - 16 : x + 16;
  const left = Math.min(Math.max(8, wanted), window.innerWidth - box.width - 8);
  const top = Math.min(Math.max(8, y - box.height / 2), window.innerHeight - box.height - 8);
  node.style.transform = `translate(${left}px, ${top}px)`;
}

const hideTip = () => { if (tip) tip.hidden = true; };

// app.js clears the tooltip before a redraw — whatever it was pointing at is
// about to stop existing.
export const clearTip = hideTip;

// ---------------------------------------------------------------- scales

function niceTicks(min, max, count = 5) {
  if (min === max) return [min];
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const start = Math.ceil(min / step) * step;
  const ticks = [];
  for (let v = start; v <= max + step / 1000; v += step) {
    ticks.push(Math.round(v * 1000) / 1000);
  }
  return ticks;
}

function extent(values, pad = 0.06) {
  const known = values.filter((v) => v !== null && Number.isFinite(v));
  if (!known.length) return [0, 1];
  let lo = Math.min(...known);
  let hi = Math.max(...known);
  if (lo === hi) { lo -= 1; hi += 1; }
  const margin = (hi - lo) * pad;
  return [lo - margin, hi + margin];
}

// ---------------------------------------------------------------- frame

function frame(container, { width, height, margin, title, subtitle }) {
  container.replaceChildren();

  if (title) {
    const head = container.appendChild(document.createElement("div"));
    head.className = "chart-head";
    const h = head.appendChild(document.createElement("h2"));
    h.textContent = title;
    if (subtitle) {
      const p = head.appendChild(document.createElement("p"));
      p.textContent = subtitle;
    }
  }

  // On a narrow screen the chart scrolls sideways in its own box rather than
  // scaling down — shrinking a fixed viewBox to phone width renders the axis
  // labels at about five pixels, which is not a chart any more.
  const scroller = container.appendChild(document.createElement("div"));
  scroller.className = "chart-scroll";

  const svg = el("svg", {
    viewBox: `0 0 ${width} ${height}`,
    class: "chart",
    tabindex: "0",
    role: "img",
    "aria-label": title ?? "chart",
  }, scroller);

  const plot = el("g", { transform: `translate(${margin.left},${margin.top})` }, svg);
  const inner = {
    width: width - margin.left - margin.right,
    height: height - margin.top - margin.bottom,
  };
  return { svg, plot, inner };
}

function gridAndAxes(plot, inner, { xTicks, yTicks, xScale, yScale, xLabel, yLabel, xFormat }) {
  const grid = el("g", { class: "grid" }, plot);
  for (const t of yTicks) {
    el("line", { x1: 0, x2: inner.width, y1: yScale(t), y2: yScale(t) }, grid);
  }
  for (const t of xTicks) {
    el("line", { x1: xScale(t), x2: xScale(t), y1: 0, y2: inner.height }, grid);
  }

  const axes = el("g", { class: "axis" }, plot);
  el("line", { x1: 0, x2: inner.width, y1: inner.height, y2: inner.height }, axes);

  for (const t of yTicks) {
    const label = el("text", { x: -10, y: yScale(t), "text-anchor": "end",
                               "dominant-baseline": "middle" }, axes);
    label.textContent = t;
  }
  for (const t of xTicks) {
    const label = el("text", { x: xScale(t), y: inner.height + 20,
                               "text-anchor": "middle" }, axes);
    label.textContent = xFormat ? xFormat(t) : t;
  }

  if (xLabel) {
    const l = el("text", { x: inner.width / 2, y: inner.height + 46,
                           "text-anchor": "middle", class: "axis-title" }, plot);
    l.textContent = xLabel;
  }
  if (yLabel) {
    const l = el("text", { transform: `translate(-52,${inner.height / 2}) rotate(-90)`,
                           "text-anchor": "middle", class: "axis-title" }, plot);
    l.textContent = yLabel;
  }
}

// The same three shapes, as a standalone glyph for the parts of the page that
// are HTML rather than SVG: the role buttons and the overview's hero dots.
// Drawn here rather than as CSS clip-paths so there is one definition of what a
// support looks like — change ROLE_MARK and the whole page follows.
export function roleGlyph(role, size = 9) {
  const svg = el("svg", { viewBox: "0 0 14 14", width: size, height: size,
                          class: "role-glyph", "aria-hidden": "true" });
  mark(svg, ROLE_MARK[role] ?? "circle", 7, 7, 5, roleColour(role));
  return svg;
}

// The three mark shapes, all drawn to about the same visual area so no role
// looks heavier than another.
function mark(parent, shape, cx, cy, r, colour, extra = {}) {
  const attrs = { fill: colour, ...extra };
  if (shape === "square") {
    const s = r * 1.75;
    return el("rect", { x: cx - s / 2, y: cy - s / 2, width: s, height: s, rx: 1, ...attrs }, parent);
  }
  if (shape === "triangle") {
    const s = r * 1.25;
    const points = `${cx},${cy - s * 1.15} ${cx + s},${cy + s * 0.75} ${cx - s},${cy + s * 0.75}`;
    return el("polygon", { points, ...attrs }, parent);
  }
  return el("circle", { cx, cy, r, ...attrs }, parent);
}

// The mean across whatever set it is handed. Normally that is the heroes
// currently on the chart, so it moves with the filters and describes what is
// drawn; the normalise-average switch hands it the wider slice instead.
function average(rows, name) {
  const known = rows.map((r) => rate(r, name)).filter((v) => v !== null);
  if (!known.length) return null;
  return known.reduce((a, b) => a + b, 0) / known.length;
}

// Some measures have a baseline that means something on its own: 50% win rate
// is an even match, and 0 fear factor is a hero banned exactly as much as
// their winning warrants. Where there is no natural "normal" — there is no
// normal pick rate — the reference is instead an average, drawn dotted to say
// it is computed from the data rather than given. Which heroes it averages is
// the caller's choice: see `refSet` in scatter().
function reference(rows, name) {
  const measure = RATES[name];
  if (measure.baseline !== undefined) {
    return { value: measure.baseline, label: measure.baselineLabel, kind: "baseline" };
  }
  const value = average(rows, name);
  if (value === null) return null;
  return { value, label: `average ${format(value, name)}`, kind: "average" };
}


// Only the rates the chart is actually plotting. A readout of everything makes
// the reader hunt for the two numbers the marks are positioned by.
function tipRows(row, names) {
  return names
    .map((name) => ({ name, value: rate(row, name) }))
    .filter((r) => r.value !== null)
    .map((r) => ({ label: RATES[r.name].label, value: format(r.value, r.name) }));
}

// ---------------------------------------------------------------- scatter

export function scatter(container, {
  rows, scaleRows, refRows, x, y, display, title, subtitle, selected, onPick,
}) {
  const margin = { top: 8, right: 20, bottom: 62, left: 68 };
  const width = 900;
  const height = 520;
  const { svg, plot, inner } = frame(container, { width, height, margin, title, subtitle });

  const plotted = (set) => set.filter((r) => rate(r, x) !== null && rate(r, y) !== null);
  const points = plotted(rows);
  // Normally the marks set the range. `scaleRows` is app.js handing over a
  // wider set — the same slice before the role filter — so the axis reads the
  // same whichever role is showing. The marks are still only `points`.
  const span = scaleRows ? plotted(scaleRows) : points;
  const [x0, x1] = extent(span.map((r) => rate(r, x)));
  const [y0, y1] = extent(span.map((r) => rate(r, y)));
  const xScale = (v) => ((v - x0) / (x1 - x0)) * inner.width;
  const yScale = (v) => inner.height - ((v - y0) / (y1 - y0)) * inner.height;

  gridAndAxes(plot, inner, {
    xTicks: niceTicks(x0, x1), yTicks: niceTicks(y0, y1), xScale, yScale,
    xLabel: axisLabel(x), yLabel: axisLabel(y),
  });

  // Both axes carry a rate, so both get a reference line. Together they cut the
  // plot into quadrants — above/below average on one measure against the other.
  //
  // `refRows` is the second normalise switch: the average is taken over the
  // whole slice rather than the filtered roles, so "average" names the same
  // number whichever role is showing. It is independent of `scaleRows`, and
  // with the axes left alone the wider average can fall outside them — the
  // range checks below already drop a line that would sit off the plot.
  const refSet = refRows ? plotted(refRows) : points;

  const yRef = reference(refSet, y);
  if (yRef && yRef.value > y0 && yRef.value < y1) {
    const at = yScale(yRef.value);
    el("line", { x1: 0, x2: inner.width, y1: at, y2: at, class: yRef.kind }, plot);
    const note = el("text", { x: inner.width - 4, y: at - 8, "text-anchor": "end",
                              class: "reference-label" }, plot);
    note.textContent = yRef.label;
  }

  const xRef = reference(refSet, x);
  if (xRef && xRef.value > x0 && xRef.value < x1) {
    const at = xScale(xRef.value);
    el("line", { x1: at, x2: at, y1: 0, y2: inner.height, class: xRef.kind }, plot);
    const note = el("text", { x: at + 6, y: 11, class: "reference-label" }, plot);
    // near the right edge the label would run off, so it flips to the left
    if (at > inner.width - 90) {
      note.setAttribute("x", at - 6);
      note.setAttribute("text-anchor", "end");
    }
    note.textContent = xRef.label;
  }

  const marks = el("g", { class: "marks" }, plot);
  const dimmed = selected.size > 0;

  const placed = points.map((row) => {
    const cx = xScale(rate(row, x));
    const cy = yScale(rate(row, y));
    const on = !dimmed || selected.has(row.hero_id);
    const node = mark(marks, ROLE_MARK[row.role] ?? "circle", cx, cy, 5,
                      roleColour(row.role), { class: on ? "dot" : "dot dot-off" });
    node.dataset.hero = row.hero_id;
    return { row, cx, cy, node, on };
  });

  // Selected heroes are named on the chart itself, so the reader is not made to
  // hover to find the one they care about.
  if (dimmed) {
    const labels = el("g", { class: "point-labels" }, plot);
    const entries = placed.filter((p) => p.on).map((p) => ({
      row: p.row, px: p.cx, py: p.cy, ly: p.cy,
      side: p.cx > inner.width - 90 ? "end" : "start",
    }));

    // Two labels only fight for space when they land close together, so the
    // gap check is skipped for labels whose points are far apart in x — two
    // dots on opposite sides of the chart never need pushing apart.
    entries.sort((a, b) => a.ly - b.ly);
    const MIN_GAP = 14;
    const NEAR_X = 140;
    for (let i = 1; i < entries.length; i += 1) {
      const prev = entries[i - 1];
      const cur = entries[i];
      if (cur.ly - prev.ly < MIN_GAP && Math.abs(cur.px - prev.px) < NEAR_X) {
        cur.ly = prev.ly + MIN_GAP;
      }
    }

    for (const e of entries) {
      const lx = e.side === "end" ? e.px - 10 : e.px + 10;
      // A nudged label still needs to point back at its dot.
      if (Math.abs(e.ly - e.py) > 0.5) {
        el("line", { x1: e.px, y1: e.py, x2: lx, y2: e.ly, class: "leader" }, labels);
      }
      const text = el("text", { x: lx, y: e.ly + 4, "text-anchor": e.side }, labels);
      text.textContent = e.row.hero_name;
    }
  }

  // A 10px dot is not something anyone can reliably hit, so the pointer gets a
  // generous margin around each one — but only that margin. Empty plot is empty:
  // the tooltip stays away rather than latching onto whatever dot is closest.
  const HIT_RADIUS = 12;
  // The surface reaches a hit radius past the plot on every side, so a point
  // sitting on the axis line is as reachable as one in the middle.
  const surface = el("rect", { x: -HIT_RADIUS, y: -HIT_RADIUS,
                               width: inner.width + HIT_RADIUS * 2,
                               height: inner.height + HIT_RADIUS * 2,
                               fill: "transparent" }, plot);

  let active = null;
  const focusRing = mark(el("g", {}, plot), "circle", 0, 0, 11, "none",
                         { class: "focus-ring", stroke: "currentColor" });
  focusRing.setAttribute("visibility", "hidden");

  function highlight(p) {
    active = p;
    if (!p) { focusRing.setAttribute("visibility", "hidden"); hideTip(); return; }
    focusRing.setAttribute("cx", p.cx);
    focusRing.setAttribute("cy", p.cy);
    focusRing.setAttribute("visibility", "visible");
    focusRing.style.color = roleColour(p.row.role);
    const box = svg.getBoundingClientRect();
    const scale = box.width / width;
    const markX = box.left + (margin.left + p.cx) * scale;
    const markY = box.top + (margin.top + p.cy) * scale;
    const side = p.cx > inner.width * 0.6 ? "left" : "right";
    showTip(markX, markY,
      { title: p.row.hero_name, note: display.role[p.row.role],
        rows: tipRows(p.row, [y, x]) }, side);
  }

  function hit(event) {
    const box = svg.getBoundingClientRect();
    const scale = width / box.width;
    const px = (event.clientX - box.left) * scale - margin.left;
    const py = (event.clientY - box.top) * scale - margin.top;
    let best = null;
    let bestDistance = HIT_RADIUS ** 2;
    for (const p of placed) {
      const d = (p.cx - px) ** 2 + (p.cy - py) ** 2;
      if (d < bestDistance) { bestDistance = d; best = p; }
    }
    return best;
  }

  surface.addEventListener("pointermove", (e) => highlight(hit(e)));
  surface.addEventListener("pointerleave", () => highlight(null));
  surface.addEventListener("click", (e) => {
    const p = hit(e);
    if (p) onPick(p.row.hero_id);
  });

  // Keyboard reaches the same points in the same order the table lists them.
  const ordered = [...placed].sort((a, b) => rate(b.row, y) - rate(a.row, y));
  let cursor = -1;
  svg.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") cursor += 1;
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") cursor -= 1;
    else if ((event.key === "Enter" || event.key === " ") && active) {
      onPick(active.row.hero_id); event.preventDefault(); return;
    } else return;
    event.preventDefault();
    cursor = (cursor + ordered.length) % ordered.length;
    highlight(ordered[cursor]);
  });
  svg.addEventListener("blur", () => highlight(null));
}

// ---------------------------------------------------------------- rank curve

export function curve(container, {
  rows, scaleRows, refRows, y, tiers, display, title, subtitle, selected, onPick,
}) {
  const margin = { top: 8, right: 124, bottom: 62, left: 68 };
  const width = 900;
  const height = 480;
  const { svg, plot, inner } = frame(container, { width, height, margin, title, subtitle });

  const byHero = new Map();
  for (const row of rows) {
    if (!byHero.has(row.hero_id)) byHero.set(row.hero_id, []);
    byHero.get(row.hero_id).push(row);
  }

  // Every hero on the slice sets the scale, not just the chosen ones — so the
  // axis holds still as heroes are added and dropped, and a line's height on
  // the chart means the same thing from one selection to the next. The cost is
  // empty space above and below when the chosen few sit close together.
  // ...and when the normalise option is on, every hero in the slice, filtered
  // role included, so the axis survives a change of role too.
  const values = (scaleRows ?? rows).map((r) => rate(r, y)).filter((v) => v !== null);
  const [y0, y1] = extent(values);
  const step = inner.width / Math.max(1, tiers.length - 1);
  const xScale = (i) => i * step;
  const yScale = (v) => inner.height - ((v - y0) / (y1 - y0)) * inner.height;

  gridAndAxes(plot, inner, {
    xTicks: tiers.map((_, i) => i), yTicks: niceTicks(y0, y1), xScale, yScale,
    xLabel: "Rank", yLabel: axisLabel(y),
    xFormat: (i) => display.tier[tiers[i]],
  });

  // Worked out here but drawn further down: SVG paints in document order, so a
  // reference drawn now would end up underneath fifty context lines.
  const ref = reference(refRows ?? rows, y);
  const refAt = ref && ref.value > y0 && ref.value < y1 ? yScale(ref.value) : null;

  const index = new Map(tiers.map((t, i) => [t, i]));
  function path(hero) {
    const points = byHero.get(hero)
      .filter((r) => index.has(r.tier) && rate(r, y) !== null)
      .sort((a, b) => index.get(a.tier) - index.get(b.tier));
    return points.map((r) => [xScale(index.get(r.tier)), yScale(rate(r, y)), r]);
  }

  const d = (points) => points.map((p, i) => `${i ? "L" : "M"}${p[0]},${p[1]}`).join(" ");

  if (refAt !== null) {
    el("line", { x1: 0, x2: inner.width, y1: refAt, y2: refAt, class: ref.kind }, plot);
  }

  const chosen = el("g", { class: "series" }, plot);
  const heroes = [...byHero.keys()];

  const MARK_R = 4.5;
  const ends = [];
  const nodes = [];
  for (const hero of heroes) {
    if (!selected.has(hero)) continue;
    const points = path(hero);
    if (!points.length) continue;
    const row = points[0][2];
    const colour = roleColour(row.role);
    if (points.length > 1) {
      el("path", { d: d(points), fill: "none", stroke: colour, class: "series-line" }, chosen);
    }
    for (const [px, py, at] of points) {
      mark(chosen, ROLE_MARK[row.role] ?? "circle", px, py, MARK_R, colour, { class: "dot" });
      nodes.push({ row: at, px, py });
    }
    const last = points.at(-1);
    ends.push({ hero, row, x: last[0], y: last[1], colour });
  }

  // When two lines finish close together their labels would overlap. Nudging
  // them apart detaches a label from its line, so a leader line reconnects it.
  ends.sort((a, b) => a.y - b.y);
  const MIN_GAP = 15;
  for (let i = 1; i < ends.length; i += 1) {
    if (ends[i].y - ends[i - 1].y < MIN_GAP) ends[i].y = ends[i - 1].y + MIN_GAP;
  }
  const labels = el("g", { class: "end-labels" }, plot);
  for (const end of ends) {
    const originalY = Number(end.y);
    el("line", { x1: end.x + 4, y1: originalY, x2: end.x + 12, y2: end.y,
                 class: "leader" }, labels);
    const text = el("text", { x: end.x + 16, y: end.y + 4 }, labels);
    text.textContent = end.row.hero_name;
  }

  // Last of all, so nothing is drawn across it.
  if (refAt !== null) {
    const note = el("text", { x: inner.width - 4, y: refAt - 8, "text-anchor": "end",
                              class: "reference-label" }, plot);
    note.textContent = ref.label;
  }

  if (!ends.length) {
    const empty = el("text", { x: inner.width / 2, y: inner.height / 2,
                               "text-anchor": "middle", class: "empty" }, plot);
    empty.textContent = "Pick a hero to trace them across the ranks";
  }

  // The crosshair finds the rank; the readout then lists every chosen hero at
  // it, so the pointer never has to land on a line. Landing on one anyway is
  // the more specific question, and `only` is how that answer gets asked for.
  const rule = el("line", { y1: 0, y2: inner.height, class: "crosshair",
                            visibility: "hidden" }, plot);
  const HIT_RADIUS = 10;
  // Bronze and the top rank sit on the plot's edges, so the surface reaches a
  // hit radius past it — otherwise half of each end mark is unreachable.
  const surface = el("rect", { x: -HIT_RADIUS, y: -HIT_RADIUS,
                               width: inner.width + HIT_RADIUS * 2,
                               height: inner.height + HIT_RADIUS * 2,
                               fill: "transparent" }, plot);

  function readAt(i, clientX, clientY, only = null) {
    rule.setAttribute("x1", xScale(i));
    rule.setAttribute("x2", xScale(i));
    rule.setAttribute("visibility", "visible");
    // Listed in the order the lines are stacked at *this* rank, not the order
    // the heroes were chosen in — the readout is meant to be read alongside the
    // crosshair, and a list in some other order makes the reader match up names
    // by hand. A hero with no value at this rank has no line to be above or
    // below, so they go last.
    const height = (row) => rate(row, y) ?? -Infinity;
    const picked = only ?? [...selected]
      .filter((hero) => byHero.has(hero))
      .map((hero) => byHero.get(hero).find((r) => r.tier === tiers[i]))
      .filter(Boolean);
    const entries = picked
      .slice()
      .sort((a, b) => (height(a) === height(b) ? 0 : height(b) - height(a)))
      .map((row) => ({ label: row.hero_name, value: format(rate(row, y), y),
                       colour: roleColour(row.role) }));
    const box = svg.getBoundingClientRect();
    const scale = box.width / width;
    showTip(
      clientX ?? box.left + (margin.left + xScale(i)) * scale,
      clientY ?? box.top + (margin.top + inner.height / 2) * scale,
      { title: display.tier[tiers[i]], note: RATES[y].label,
        rows: entries.length ? entries : [{ label: "no hero chosen", value: "—" }] },
    );
  }

  function tierAt(event) {
    const box = svg.getBoundingClientRect();
    const scale = width / box.width;
    const px = (event.clientX - box.left) * scale - margin.left;
    return Math.max(0, Math.min(tiers.length - 1, Math.round(px / step)));
  }

  // Pointing at a mark is a narrower question than pointing at a rank, so it
  // gets a narrower answer. Anything within a mark's own radius of the nearest
  // one is drawn on top of it and cannot be pointed at separately, so ties —
  // two heroes on the same rate at the same rank — are all reported together.
  function nodesAt(event) {
    const box = svg.getBoundingClientRect();
    const scale = width / box.width;
    const px = (event.clientX - box.left) * scale - margin.left;
    const py = (event.clientY - box.top) * scale - margin.top;
    let best = null;
    let bestDistance = HIT_RADIUS ** 2;
    for (const n of nodes) {
      const dist = (n.px - px) ** 2 + (n.py - py) ** 2;
      if (dist < bestDistance) { bestDistance = dist; best = n; }
    }
    if (!best) return null;
    return nodes.filter((n) => n.px === best.px && Math.abs(n.py - best.py) <= MARK_R);
  }

  surface.addEventListener("pointermove", (e) => {
    const hits = nodesAt(e);
    if (hits) readAt(index.get(hits[0].row.tier), e.clientX, e.clientY, hits.map((n) => n.row));
    else readAt(tierAt(e), e.clientX, e.clientY);
  });
  surface.addEventListener("pointerleave", () => {
    rule.setAttribute("visibility", "hidden"); hideTip();
  });

  let cursor = 0;
  svg.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight") cursor += 1;
    else if (event.key === "ArrowLeft") cursor -= 1;
    else return;
    event.preventDefault();
    cursor = (cursor + tiers.length) % tiers.length;
    readAt(cursor);
  });
  svg.addEventListener("blur", () => {
    rule.setAttribute("visibility", "hidden"); hideTip();
  });
}

// ---------------------------------------------------------------- bars

// One bar per hero, ranked. The other two charts answer "how do the heroes
// relate"; this one answers "who is highest", which is the question the
// overview asks about one rate at a time and this asks about all fifty-three.
//
// Where a bar starts is the whole design. A share of games — pick rate, ban
// rate — grows from zero, so zero is the left edge and a bar's length is the
// number. Win rate and fear factor are read against a value that means
// something on its own (50% is an even match, 0 fear factor is a hero banned
// exactly as much as their winning warrants), so those grow out of that line
// in whichever direction the hero sits: length is the *distance from normal*,
// and the side is the sign. RATES already records which measures have such a
// value, so nothing here has to name them.
//
// No tooltip, unlike the other two. Every number is printed in its own column
// down the right, so there is nothing a hover could reveal — the pointer is
// only there to follow a hero.
//
// Following heroes trims the chart to them, the way the curve does, rather
// than dimming the rest the way the scatter does. The scatter has to keep the
// unchosen marks: a point is read by its position against the cloud, and
// deleting the cloud deletes the reading. A bar is read by its length, which
// means the same thing with one bar on the chart or fifty — so the rest are
// only in the way, and fifty-three rows is a lot to be in the way of five.

// A bar has to grow from somewhere the reader can see, so the range always
// contains that origin. Growing from zero it starts *exactly* at zero rather
// than a padded step below: a gap under the shortest bar puts the whole set on
// a pedestal and makes small differences look like large ones.
function barRange(values, base, diverging) {
  const lo = Math.min(base, ...values);
  const hi = Math.max(base, ...values);
  const pad = (hi - lo) * 0.06 || 1;
  return [diverging ? lo - pad : lo, hi + pad];
}

export function bars(container, {
  rows, scaleRows, refRows, y, title, subtitle, selected, onPick,
}) {
  const measure = RATES[y];
  const diverging = measure.baseline !== undefined;
  const base = measure.baseline ?? 0;

  const ROW = 24;          // one hero's band
  const BAR = 13;          // the bar inside it
  const width = 900;
  // left holds the names, right holds the value column, top and bottom each
  // hold a row of ticks — see the note on the axis below.
  const margin = { top: 42, right: 66, bottom: 52, left: 120 };

  // Following nobody is following everybody: with an empty selection the whole
  // slice is the chart. The fallback to `rows` cannot normally fire — app.js
  // unfollows heroes a role filter excludes, so a selection always has someone
  // in the slice — but a chart of nothing is a worse answer than a chart of
  // everything if that ever stops being true.
  const picked = selected.size
    ? rows.filter((r) => selected.has(r.hero_id))
    : rows;
  const shown = picked.length ? picked : rows;

  // Ranked, because that is what the chart is for. A hero with no value has no
  // rank to hold, so they fall to the bottom rather than to either extreme —
  // and they are still listed, so a missing rate reads as missing rather than
  // as a hero who quietly vanished.
  const ordered = [...shown].sort((a, b) => {
    const left = rate(a, y);
    const right = rate(b, y);
    if (left === null || right === null) {
      if (left === right) return a.hero_name.localeCompare(b.hero_name);
      return left === null ? 1 : -1;
    }
    return right - left;
  });

  const height = margin.top + ordered.length * ROW + margin.bottom;
  const { svg, plot, inner } = frame(container, { width, height, margin, title, subtitle });

  // The reference comes first because the axis has to reach it — see below.
  // It is taken over the whole slice, never over the heroes on the chart: the
  // average of five heroes somebody hand-picked is a number about the picking,
  // not about the game. Following five heroes to see where they sit against
  // the field only works while "the field" keeps meaning the field.
  const ref = reference(refRows ?? rows, y);

  // What the axis has to fit. Only the bars actually drawn, so five followed
  // heroes fill the chart instead of huddling under an axis that reaches a
  // hero who is not on it — a bar means its length whatever else is beside it,
  // so nothing is misread by the axis closing in. `scaleRows` is app.js
  // overriding that: the same slice before the role filter, held still on
  // purpose. Either way the reference is folded in, so the line the bars are
  // measured against can never fall off the end of the chart.
  const span = (scaleRows ?? ordered).map((r) => rate(r, y)).filter((v) => v !== null);
  const [x0, x1] = barRange(ref ? [...span, ref.value] : span, base, diverging);
  const xScale = (v) => ((v - x0) / (x1 - x0)) * inner.width;

  const ticks = niceTicks(x0, x1);
  const grid = el("g", { class: "grid" }, plot);
  for (const t of ticks) {
    el("line", { x1: xScale(t), x2: xScale(t), y1: 0, y2: inner.height }, grid);
  }

  // The scale is named at both ends. This chart is as tall as the roster, so
  // by the time the reader is at Zenyatta a single row of ticks at the top is
  // a screen and a half away, and one at the bottom was never read at all.
  const axes = el("g", { class: "axis" }, plot);
  for (const t of ticks) {
    for (const at of [-14, inner.height + 20]) {
      const label = el("text", { x: xScale(t), y: at, "text-anchor": "middle" }, axes);
      label.textContent = t;
    }
  }
  const unit = el("text", { x: inner.width / 2, y: inner.height + 44,
                            "text-anchor": "middle", class: "axis-title" }, plot);
  unit.textContent = axisLabel(y);

  // Same rule as the other two charts: a given value where there is one, an
  // average of the slice where there is not. On a diverging chart this lands
  // exactly where the bars grow from, which is the point — the line the reader
  // measures against is drawn, not implied.
  if (ref && ref.value > x0 && ref.value < x1) {
    const at = xScale(ref.value);
    el("line", { x1: at, x2: at, y1: -6, y2: inner.height + 6, class: ref.kind }, plot);
    if (ref.label) {
      const note = el("text", { x: at + 6, y: -28, class: "reference-label" }, plot);
      if (at > inner.width - 90) {
        note.setAttribute("x", at - 6);
        note.setAttribute("text-anchor", "end");
      }
      note.textContent = ref.label;
    }
  }

  const zero = xScale(base);
  const field = el("g", { class: "bars" }, plot);
  const placed = [];

  ordered.forEach((row, i) => {
    const value = rate(row, y);
    const top = i * ROW;
    const middle = top + ROW / 2;

    const band = el("g", { class: "bar-row" }, field);
    // Drawn first, so the bar and the two labels sit on top of it. It reaches
    // across both margins because the row is the thing being pointed at —
    // name, bar and figure are one answer, and highlighting only the middle of
    // it would break them apart.
    el("rect", { class: "row-band", x: -margin.left, y: top,
                 width, height: ROW }, band);

    if (value !== null) {
      const at = xScale(value);
      el("rect", { class: "bar", x: Math.min(zero, at), y: middle - BAR / 2,
                   width: Math.abs(at - zero), height: BAR, rx: 1,
                   fill: roleColour(row.role) }, band);
    }

    const name = el("text", { class: "bar-name", x: -margin.left, y: middle,
                              "dominant-baseline": "middle" }, band);
    name.textContent = row.hero_name;

    // A column of its own rather than a label at the end of each bar: on a
    // diverging chart the ends are on both sides and at both lengths, so
    // labels chase the data around and stop lining up. Down a column they are
    // a table the eye can read straight, and the bars keep their edge clean.
    //
    // Right-aligned, which with tabular figures and a fixed decimal place puts
    // every digit in its own column: 1.2% and 30.5% line up on the point, and
    // a fear factor's + and - line up too.
    const figure = el("text", { class: "bar-value", x: inner.width + margin.right - 8,
                                y: middle, "text-anchor": "end",
                                "dominant-baseline": "middle" }, band);
    figure.textContent = format(value, y);

    // The bar is 13px inside a 24px row, so aiming at it would be the awkward
    // way to follow a hero. The whole band takes the click instead.
    const hit = el("rect", { class: "bar-hit", x: -margin.left, y: top,
                             width, height: ROW }, band);
    hit.addEventListener("click", () => onPick(row.hero_id));

    placed.push({ row, top, band });
  });

  // Keyboard reaches the rows in the order they are drawn, which is the order
  // they are ranked.
  const cue = el("rect", { class: "row-focus", x: -margin.left + 2, y: 0,
                           width: width - 4, height: ROW, rx: 2,
                           visibility: "hidden" }, plot);
  let cursor = -1;
  svg.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowRight") cursor += 1;
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft") cursor -= 1;
    else if ((event.key === "Enter" || event.key === " ") && placed[cursor]) {
      onPick(placed[cursor].row.hero_id); event.preventDefault(); return;
    } else return;
    event.preventDefault();
    if (!placed.length) return;
    cursor = (cursor + placed.length) % placed.length;
    cue.setAttribute("y", placed[cursor].top);
    cue.setAttribute("visibility", "visible");
    placed[cursor].band.scrollIntoView({ block: "nearest" });
  });
  svg.addEventListener("blur", () => cue.setAttribute("visibility", "hidden"));
}
