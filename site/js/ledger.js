// The split ledger: lowest on the left, highest on the right, the rate named
// down the middle.
//
// Nothing is worked out here. site/build.py calls draw.overview() and
// draw.hero_overview() at build time and ships the answers in overview.json;
// this file turns one of those lists into markup. If a number looks wrong, it
// is wrong in overgraphs/draw.py, not in here.

import { RATES } from "./data.js";
import { roleGlyph } from "./charts.js";

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

// A value and the thing that holds it, in the order the side reads: the number
// sits on the outer edge on both sides, so the two big figures bookend the row
// and the spine stays clear down the middle.
function side(end, which, subject, name) {
  const measure = RATES[name];
  const box = el("div", `ledger-side ledger-${which}`);
  // The sign is the whole reading of a fear factor, so it goes on the big
  // figure; the unit is a separate small mark, kept out of the figure so the
  // numbers stay aligned down the column.
  const sign = measure.signed && end.value > 0 ? "+" : "";
  const value = el("span", "ledger-value", `${sign}${end.value.toFixed(1)}`);
  if (measure.unit) value.appendChild(el("i", null, measure.unit));
  box.append(...(which === "low" ? [value, subject] : [subject, value]));
  return box;
}

// overview: a hero holds the extreme, so the glyph carries their role — the
// same circle/triangle/square the charts use, so a shape means one thing
// wherever it appears.
function heroSubject(hero_id, heroes) {
  const hero = heroes[hero_id];
  const who = el("span", "ledger-who", hero?.hero_name ?? hero_id);
  if (hero) who.prepend(roleGlyph(hero.role));
  return who;
}

// hero_overview: a slice of the data holds it instead — four chips, because
// all four of queue, rank, region and input are part of the answer.
//
// Only rank and region are coloured. They are the two the game itself gives a
// colour to, and colouring all four would leave the colour meaning nothing
// beyond "this is a chip". The token name is built from the value rather than
// looked up, so constants.py stays the only place the vocabulary is written
// down — a rank theme.py has no colour for would fail loudly as a missing
// custom property, not quietly as a wrong one.
function sliceSubject(slice, display) {
  const box = el("span", "ledger-chips");
  const chips = [
    [slice.queue, display.queue[slice.queue], null],
    [slice.tier, display.tier[slice.tier], "rank"],
    [slice.region, display.region[slice.region], "region"],
    [slice.input_method, display.input[slice.input_method], null],
  ];
  for (const [key, label, family] of chips) {
    const chip = el("span", "ledger-chip", label);
    // "all" is not a rank — it is Blizzard's own aggregate — so it stays neutral
    // rather than borrowing the colour of a rank it is not.
    if (family && key !== "all") {
      chip.classList.add("keyed");
      chip.style.setProperty("--chip", `var(--${family}-${key})`);
    }
    box.appendChild(chip);
  }
  return box;
}

export function ledger(host, { rows, heroes, display, title, subtitle, note }) {
  host.replaceChildren();

  const head = host.appendChild(el("div", "chart-head"));
  head.appendChild(el("h2", null, title));
  if (subtitle) head.appendChild(el("p", null, subtitle));

  if (!rows?.length) {
    host.appendChild(el("p", "count", "No rows for this slice."));
    return;
  }

  const table = host.appendChild(el("div", "ledger"));

  const columns = table.appendChild(el("div", "ledger-head"));
  columns.append(el("span", null, "Lowest"),
                 el("span", "ledger-spine", "Rate"),
                 el("span", "ledger-right", "Highest"));

  for (const row of rows) {
    const line = table.appendChild(el("div", "ledger-row"));
    const subject = (end) => end.hero_id
      ? heroSubject(end.hero_id, heroes)
      : sliceSubject(end.slice, display);

    line.append(
      side(row.low, "low", subject(row.low), row.rate),
      el("div", "ledger-rate", RATES[row.rate].solid),
      side(row.high, "high", subject(row.high), row.rate),
    );
  }

  if (note) host.appendChild(el("p", "ledger-note", note));
}
