// Charts, drawn as plain SVG. No library — the shapes here are simple enough
// that a dependency would cost more than it saved, and it keeps the build to a
// file copy.
//
// Three fixed rules run through all of them: marks are thin, the grid is a
// solid hairline one step off the background, and no value is reachable only
// by hovering (the table below the chart always has it too).

import { RATES, rate } from "./data.js";

const NS = "http://www.w3.org/2000/svg";
const ROLE_MARK = { tank: "circle", damage: "triangle", support: "square" };

// Role is carried by colour AND shape. Blue and green separate well for the
// two common kinds of colourblindness but not for tritanopia, so shape is the
// channel that covers the case colour does not.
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

function legend(container, entries) {
  const box = container.appendChild(document.createElement("ul"));
  box.className = "legend";
  for (const entry of entries) {
    const item = box.appendChild(document.createElement("li"));
    const swatch = el("svg", { viewBox: "0 0 14 14", class: "swatch",
                               "aria-hidden": "true" }, item);
    mark(swatch, entry.shape ?? "circle", 7, 7, 5, entry.colour);
    item.appendChild(document.createTextNode(entry.label));
  }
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

const fmt = (v) => (v === null || v === undefined ? "—" : `${v.toFixed(1)}%`);

// A bar grows from a baseline, so that end stays square — rounding both ends
// detaches the bar from the axis it is measured against.
function barPath(w, y, h, r = 4) {
  const rr = Math.min(r, w / 2, h / 2);
  return `M0,${y} H${w - rr} A${rr},${rr} 0 0 1 ${w},${y + rr} `
       + `V${y + h - rr} A${rr},${rr} 0 0 1 ${w - rr},${y + h} H0 Z`;
}

function tipRows(row, queue) {
  const names = ["pickrate", "winrate", "banrate", "presence"];
  return names
    .map((name) => ({ name, value: rate(row, name) }))
    .filter((r) => r.value !== null)
    .map((r) => ({ label: RATES[r.name].label, value: fmt(r.value) }));
}

// ---------------------------------------------------------------- scatter

export function scatter(container, {
  rows, x, y, roles, display, title, subtitle, selected, onPick,
}) {
  const margin = { top: 8, right: 20, bottom: 62, left: 68 };
  const width = 900;
  const height = 520;
  const { svg, plot, inner } = frame(container, { width, height, margin, title, subtitle });

  const points = rows.filter((r) => rate(r, x) !== null && rate(r, y) !== null);
  const [x0, x1] = extent(points.map((r) => rate(r, x)));
  const [y0, y1] = extent(points.map((r) => rate(r, y)));
  const xScale = (v) => ((v - x0) / (x1 - x0)) * inner.width;
  const yScale = (v) => inner.height - ((v - y0) / (y1 - y0)) * inner.height;

  gridAndAxes(plot, inner, {
    xTicks: niceTicks(x0, x1), yTicks: niceTicks(y0, y1), xScale, yScale,
    xLabel: `${RATES[x].label} (%)`, yLabel: `${RATES[y].label} (%)`,
  });

  // A win rate chart has a meaningful baseline; a pick rate chart does not.
  if (y === "winrate" && y0 < 50 && y1 > 50) {
    el("line", { x1: 0, x2: inner.width, y1: yScale(50), y2: yScale(50),
                 class: "baseline" }, plot);
    const note = el("text", { x: inner.width - 4, y: yScale(50) - 8,
                              "text-anchor": "end", class: "baseline-label" }, plot);
    note.textContent = "even";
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
    for (const p of placed.filter((p) => p.on)) {
      const text = el("text", { x: p.cx + 10, y: p.cy + 4,
                                "text-anchor": p.cx > inner.width - 90 ? "end" : "start" }, labels);
      if (p.cx > inner.width - 90) text.setAttribute("x", p.cx - 10);
      text.textContent = p.row.hero_name;
    }
  }

  // A 10px dot is not something anyone can reliably hit, so the pointer only
  // has to be *nearest* — the whole plot is one hit area.
  const surface = el("rect", { x: 0, y: 0, width: inner.width, height: inner.height,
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
        rows: tipRows(p.row) }, side);
  }

  function nearest(event) {
    const box = svg.getBoundingClientRect();
    const scale = width / box.width;
    const px = (event.clientX - box.left) * scale - margin.left;
    const py = (event.clientY - box.top) * scale - margin.top;
    let best = null;
    let bestDistance = Infinity;
    for (const p of placed) {
      const d = (p.cx - px) ** 2 + (p.cy - py) ** 2;
      if (d < bestDistance) { bestDistance = d; best = p; }
    }
    return best;
  }

  surface.addEventListener("pointermove", (e) => highlight(nearest(e)));
  surface.addEventListener("pointerleave", () => highlight(null));
  surface.addEventListener("click", (e) => {
    const p = nearest(e);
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

  legend(container, roles.map((role) => ({
    label: display.role[role], colour: roleColour(role), shape: ROLE_MARK[role],
  })));
}

// ---------------------------------------------------------------- rank curve

export function curve(container, {
  rows, y, tiers, display, title, subtitle, selected, onPick,
}) {
  const margin = { top: 8, right: 96, bottom: 62, left: 68 };
  const width = 900;
  const height = 480;
  const { svg, plot, inner } = frame(container, { width, height, margin, title, subtitle });

  const byHero = new Map();
  for (const row of rows) {
    if (!byHero.has(row.hero_id)) byHero.set(row.hero_id, []);
    byHero.get(row.hero_id).push(row);
  }

  const values = rows.map((r) => rate(r, y)).filter((v) => v !== null);
  const [y0, y1] = extent(values);
  const step = inner.width / Math.max(1, tiers.length - 1);
  const xScale = (i) => i * step;
  const yScale = (v) => inner.height - ((v - y0) / (y1 - y0)) * inner.height;

  gridAndAxes(plot, inner, {
    xTicks: tiers.map((_, i) => i), yTicks: niceTicks(y0, y1), xScale, yScale,
    xLabel: "Rank", yLabel: `${RATES[y].label} (%)`,
    xFormat: (i) => display.tier[tiers[i]],
  });

  const index = new Map(tiers.map((t, i) => [t, i]));
  function path(hero) {
    const points = byHero.get(hero)
      .filter((r) => index.has(r.tier) && rate(r, y) !== null)
      .sort((a, b) => index.get(a.tier) - index.get(b.tier));
    return points.map((r) => [xScale(index.get(r.tier)), yScale(rate(r, y)), r]);
  }

  const d = (points) => points.map((p, i) => `${i ? "L" : "M"}${p[0]},${p[1]}`).join(" ");

  // Every hero is drawn, but only the chosen ones are coloured. Showing the
  // rest as faint context is what makes a curve mean anything — "climbs with
  // rank" is only visible next to heroes that do not.
  const context = el("g", { class: "context" }, plot);
  const chosen = el("g", { class: "series" }, plot);
  const heroes = [...byHero.keys()];

  for (const hero of heroes) {
    if (selected.has(hero)) continue;
    const points = path(hero);
    if (points.length < 2) continue;
    el("path", { d: d(points), fill: "none", class: "context-line" }, context);
  }

  const ends = [];
  for (const hero of heroes) {
    if (!selected.has(hero)) continue;
    const points = path(hero);
    if (!points.length) continue;
    const row = points[0][2];
    const colour = roleColour(row.role);
    if (points.length > 1) {
      el("path", { d: d(points), fill: "none", stroke: colour, class: "series-line" }, chosen);
    }
    for (const [px, py] of points) {
      mark(chosen, ROLE_MARK[row.role] ?? "circle", px, py, 4.5, colour, { class: "dot" });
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

  if (!ends.length) {
    const empty = el("text", { x: inner.width / 2, y: inner.height / 2,
                               "text-anchor": "middle", class: "empty" }, plot);
    empty.textContent = "Pick a hero to trace it across the ranks";
  }

  // The crosshair finds the rank; the readout then lists every chosen hero at
  // it, so the pointer never has to land on a line.
  const rule = el("line", { y1: 0, y2: inner.height, class: "crosshair",
                            visibility: "hidden" }, plot);
  const surface = el("rect", { x: 0, y: 0, width: inner.width, height: inner.height,
                               fill: "transparent" }, plot);

  function readAt(i, clientX, clientY) {
    rule.setAttribute("x1", xScale(i));
    rule.setAttribute("x2", xScale(i));
    rule.setAttribute("visibility", "visible");
    const entries = [...selected]
      .filter((hero) => byHero.has(hero))
      .map((hero) => byHero.get(hero).find((r) => r.tier === tiers[i]))
      .filter(Boolean)
      .map((row) => ({ label: row.hero_name, value: fmt(rate(row, y)),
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

  surface.addEventListener("pointermove", (e) => readAt(tierAt(e), e.clientX, e.clientY));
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

  if (ends.length) {
    legend(container, [...new Set(ends.map((e) => e.row.role))].map((role) => ({
      label: display.role[role], colour: roleColour(role), shape: ROLE_MARK[role],
    })));
  }
}

// ---------------------------------------------------------------- bars

export function bars(container, {
  rows, y, limit, roles, display, title, subtitle, selected, onPick,
}) {
  const ranked = rows
    .filter((r) => rate(r, y) !== null)
    .sort((a, b) => rate(b, y) - rate(a, y))
    .slice(0, limit);

  const margin = { top: 8, right: 64, bottom: 46, left: 124 };
  const width = 900;
  const band = 26;
  const inner = { width: width - margin.left - margin.right, height: ranked.length * band };
  const height = inner.height + margin.top + margin.bottom;
  const built = frame(container, { width, height, margin, title, subtitle });
  const plot = built.plot;
  const svg = built.svg;

  const max = Math.max(...ranked.map((r) => rate(r, y)), 1);
  const xScale = (v) => (v / max) * inner.width;
  const ticks = niceTicks(0, max, 4);

  const grid = el("g", { class: "grid" }, plot);
  for (const t of ticks) {
    el("line", { x1: xScale(t), x2: xScale(t), y1: 0, y2: inner.height }, grid);
  }
  const axis = el("g", { class: "axis" }, plot);
  for (const t of ticks) {
    const label = el("text", { x: xScale(t), y: inner.height + 20,
                               "text-anchor": "middle" }, axis);
    label.textContent = t;
  }
  const xTitle = el("text", { x: inner.width / 2, y: inner.height + 40,
                              "text-anchor": "middle", class: "axis-title" }, plot);
  xTitle.textContent = `${RATES[y].label} (%)`;

  const marks = el("g", { class: "marks" }, plot);

  ranked.forEach((row, i) => {
    const value = rate(row, y);
    // 2px of background above and below is what separates one bar from the
    // next — a drawn border would add ink that is not data.
    const thickness = Math.min(18, band - 8);
    const top = i * band + (band - thickness) / 2;
    // Followed heroes are picked out by their label, not by dimming the rest —
    // a leaderboard with most of its bars washed out has stopped being one.
    const on = selected.has(row.hero_id);

    const group = el("g", { class: on ? "bar bar-on" : "bar", tabindex: "0",
                            role: "listitem" }, marks);
    group.setAttribute("aria-label",
      `${row.hero_name}, ${display.role[row.role]}, ${RATES[y].label} ${fmt(value)}`);

    // The hit area covers the whole band, not just the painted bar.
    el("rect", { x: -margin.left, y: i * band, width: width - margin.right,
                 height: band, fill: "transparent" }, group);
    el("path", { d: barPath(Math.max(2, xScale(value)), top, thickness),
                 fill: roleColour(row.role) }, group);

    const name = el("text", { x: -12, y: top + thickness / 2 + 4, "text-anchor": "end",
                              class: "bar-name" }, group);
    name.textContent = row.hero_name;

    const label = el("text", { x: xScale(value) + 8, y: top + thickness / 2 + 4,
                               class: "bar-value" }, group);
    label.textContent = fmt(value);

    const show = (event) => showTip(
      event?.clientX ?? group.getBoundingClientRect().right,
      event?.clientY ?? group.getBoundingClientRect().bottom,
      { title: row.hero_name, note: display.role[row.role], rows: tipRows(row) },
    );
    group.addEventListener("pointermove", show);
    group.addEventListener("pointerleave", hideTip);
    group.addEventListener("focus", () => show());
    group.addEventListener("blur", hideTip);
    group.addEventListener("click", () => onPick(row.hero_id));
    group.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault(); onPick(row.hero_id);
      }
    });
  });

  marks.setAttribute("role", "list");
  svg.removeAttribute("tabindex");

  legend(container, roles.map((role) => ({
    label: display.role[role], colour: roleColour(role), shape: ROLE_MARK[role],
  })));
}
