// The split ledger: lowest on the left, highest on the right, the rate named
// down the middle.
//
// Nothing is worked out here. site/build.py calls draw.overview() and
// draw.hero_overview() at build time and ships the answers in overview.json;
// this file turns one of those lists into markup. If a number looks wrong, it
// is wrong in overgraphs/draw.py, not in here.

import { RATES } from "./data.js";

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

// A value and the thing that holds it, in the order the side reads: the number
// sits on the outer edge on both sides, so the two big figures bookend the row
// and the spine stays clear down the middle.
function side(end, which, subject) {
  const box = el("div", `ledger-side ledger-${which}`);
  const value = el("span", "ledger-value", end.value.toFixed(1));
  value.appendChild(el("i", null, "%"));
  box.append(...(which === "low" ? [value, subject] : [subject, value]));
  return box;
}

// overview: a hero holds the extreme, so the dot carries their role.
function heroSubject(hero_id, heroes) {
  const hero = heroes[hero_id];
  const who = el("span", "ledger-who", hero?.hero_name ?? hero_id);
  const dot = el("i");
  dot.style.background = `var(--${hero?.role})`;
  who.prepend(dot);
  return who;
}

// hero_overview: a slice of the data holds it instead — four chips, because
// all four of queue, rank, region and input are part of the answer.
function sliceSubject(slice, display) {
  const box = el("span", "ledger-chips");
  const labels = [
    display.queue[slice.queue],
    display.tier[slice.tier],
    display.region[slice.region],
    display.input[slice.input_method],
  ];
  for (const label of labels) box.appendChild(el("span", "ledger-chip", label));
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
      side(row.low, "low", subject(row.low)),
      el("div", "ledger-rate", RATES[row.rate].solid),
      side(row.high, "high", subject(row.high)),
    );
  }

  if (note) host.appendChild(el("p", "ledger-note", note));
}
