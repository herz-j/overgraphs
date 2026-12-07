// Turning whatever is currently on screen into a PNG.
//
// The chart card is cloned, not redrawn. That is the whole design: a second
// implementation of the charts — one for the page, one for the image — is the
// kind of drift that one shared src/lib/ avoids, and it would be a worse one,
// because a wrong export looks fine until someone puts it next to the site.
// So the export is the live DOM, given padding, a wordmark and a footer.
//
// How it works, since the trick is not obvious: an <svg> can carry a
// <foreignObject> full of ordinary HTML, and an <svg> can be loaded into an
// <img>, and an <img> can be drawn onto a <canvas>, which knows how to hand
// back a PNG. Four steps, all built in.
//
// The one catch is that an SVG loaded as an image fetches nothing — no
// stylesheet, no font file, no picture. Anything it needs has to already be
// inside it. Hence inlineStyles(): the page's own stylesheets are fetched and
// pasted in, with the font files turned into base64 text along the way. It is
// the same CSS the page is using, so the image cannot style itself differently
// from the thing it is a picture of.

// ----------------------------------------------------------------- copy
//
// TODO: Jonathan's words. Placeholders so the shape is testable — none of
// these strings are meant to ship.
export const COPY = {
  button: "Export",
  working: "WORKING_LABEL",
  failed: "ERROR_LABEL",
  note: "Export this graph as an image",
  source: "from overgraphs.dzheay.net",
};

// ----------------------------------------------------------------- shape

// The image is a fixed width whatever the browser window is doing, so two
// exports taken on different screens are the same picture. Height follows the
// content — the bar chart is as tall as the roster and cannot be anything else.
const WIDTH = 1180;
// Twice the css size, so the text is sharp on a phone and on a retina screen.
// Reddit re-encodes anyway, but it downsamples from whatever it is given.
const SCALE = 2;

// Left over from pointing at the chart: a crosshair the pointer left standing,
// a keyboard focus ring, an invisible click target. All three are furniture for
// interacting with a chart, and an image cannot be interacted with.
const INTERACTIVE = ".crosshair, .focus-ring, .row-focus, .bar-hit";

// --------------------------------------------------------------- styling

// Built once and kept: the fonts are half a megabyte, and re-encoding them on
// every click would make the second export as slow as the first for no reason.
let styles = null;
function inlineStyles() {
  // Cleared on failure, so a click that failed because the network was down
  // does not poison every click after it with the same rejected promise.
  styles ??= collectStyles().catch((error) => { styles = null; throw error; });
  return styles;
}

async function collectStyles() {
  const sheets = [...document.styleSheets].map((sheet) => sheet.href).filter(Boolean);
  const texts = await Promise.all(sheets.map(async (href) => {
    const response = await fetch(href);
    if (!response.ok) throw new Error(`${response.status} fetching ${href}`);
    return inlineUrls(await response.text(), href);
  }));
  return texts.join("\n");
}

const URLS = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]*))\s*\)/g;

// Every url() in the stylesheet, replaced by the bytes it points at. In
// practice that is the eight vendored font files and nothing else, but it is
// written as "whatever the stylesheet asks for" rather than "the fonts",
// because a background image added to site.css later would otherwise go
// missing from the export without anything saying so.
async function inlineUrls(css, base) {
  const wanted = new Map();
  for (const match of css.matchAll(URLS)) {
    const ref = match[1] ?? match[2] ?? match[3];
    if (!ref || ref.startsWith("data:") || wanted.has(ref)) continue;
    wanted.set(ref, encode(new URL(ref, base)));
  }
  const inlined = new Map(await Promise.all(
    [...wanted].map(async ([ref, job]) => [ref, await job]),
  ));
  return css.replace(URLS, (whole, a, b, c) => {
    const ref = a ?? b ?? c;
    return inlined.has(ref) ? `url("${inlined.get(ref)}")` : whole;
  });
}

async function encode(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} fetching ${url}`);
  const type = response.headers.get("content-type") || "application/octet-stream";
  const bytes = new Uint8Array(await response.arrayBuffer());
  // btoa wants a string, and String.fromCharCode wants its arguments spread —
  // half a megabyte of them at once overflows the call stack, so it goes in
  // 32k at a time.
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return `data:${type};base64,${btoa(binary)}`;
}

// ----------------------------------------------------------------- frame

// The card, with room around it and two things it does not have on the page:
// the wordmark opposite the title, and a line at the foot saying where the
// numbers came from. Both exist because the image travels without the site —
// on Reddit there is no masthead above it and no colophon below.
function build(card, meta) {
  const frame = document.createElement("div");
  frame.className = "export-frame";
  // The frame ends up inside an SVG, which is XML, and XML wants to be told
  // which language a foreign element is written in.
  frame.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
  frame.style.width = `${WIDTH}px`;
  // The theme has to be restated, not inherited. On the page the tokens come
  // from <html data-theme="...">, but the copy that goes into the image is a
  // loose fragment inside an <svg> — and inside that svg the root element is
  // the <svg>, not the page's <html>, so there is nothing above the frame
  // carrying the attribute. Left off, every export would come out in whatever
  // theme :root happens to declare, however the site was set when it was
  // clicked. This is why tokens.css has a block for the default theme as well
  // as the other one: both names have to be sayable.
  frame.dataset.theme = document.documentElement.dataset.theme;

  const head = frame.appendChild(document.createElement("div"));
  head.className = "export-head";
  const body = frame.appendChild(document.createElement("div"));
  body.className = "export-body";

  // The card's own title block moves up into the header row so the wordmark
  // has something to sit opposite; everything else — the chart, or the ledger
  // — goes underneath as it stands.
  for (const part of card.children) {
    const copy = part.cloneNode(true);
    (part.classList.contains("chart-head") ? head : body).appendChild(copy);
  }
  for (const stray of body.querySelectorAll(INTERACTIVE)) stray.remove();

  const mark = head.appendChild(document.createElement("p"));
  mark.className = "export-mark";
  mark.textContent = "overgraphs";

  const foot = frame.appendChild(document.createElement("div"));
  foot.className = "export-foot";
  const stamp = foot.appendChild(document.createElement("span"));
  stamp.textContent = `Patch ${meta.patch} · ${meta.date}`;
  const source = foot.appendChild(document.createElement("span"));
  source.textContent = COPY.source;

  return frame;
}

// How tall the frame turns out to be is a question only the browser can
// answer, and it will not answer it about an element that is not in the page.
// So the frame is put in the page, off to one side where nobody sees it,
// measured, and taken out again.
function measure(frame) {
  Object.assign(frame.style, { position: "fixed", top: "0", left: "-20000px" });
  document.body.appendChild(frame);
  const height = Math.ceil(frame.getBoundingClientRect().height);
  // Cleared before serialising: the copy that goes into the image is not
  // hiding off the side of anything.
  Object.assign(frame.style, { position: "", top: "", left: "" });
  const markup = new XMLSerializer().serializeToString(frame);
  frame.remove();
  return { height, markup };
}

// ------------------------------------------------------------- rasterise

function svgDocument(markup, css, height) {
  // width/height are the pixel size of the picture and viewBox is the
  // coordinate system inside it, so setting the first to a multiple of the
  // second is what makes the browser draw at full resolution rather than
  // drawing small and blowing it up.
  //
  // The CSS is wrapped in CDATA because this is XML, not HTML: an unwrapped
  // ampersand anywhere in the stylesheet would be a parse error rather than an
  // ampersand.
  return `<svg xmlns="http://www.w3.org/2000/svg" ` +
         `width="${WIDTH * SCALE}" height="${height * SCALE}" ` +
         `viewBox="0 0 ${WIDTH} ${height}">` +
         `<style><![CDATA[\n${css}\n]]></style>` +
         `<foreignObject x="0" y="0" width="${WIDTH}" height="${height}">` +
         `${markup}</foreignObject></svg>`;
}

function loadImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("the browser could not draw the export"));
    image.src = source;
  });
}

async function rasterise(svg, height) {
  // A data url, and it has to be one. A blob url would be shorter — this is
  // over a megabyte of text once the fonts are in it — but a canvas that has
  // had an SVG drawn onto it from a blob url counts as tainted, and a tainted
  // canvas will not hand back a PNG. Same-origin does not help; the browser
  // treats SVG-from-a-blob as foreign whatever it was made from. Verified by
  // trying it: toBlob threw a SecurityError.
  //
  // encodeURIComponent rather than btoa, because the subtitle contains a
  // middle dot and btoa only speaks Latin-1.
  const source = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const image = await loadImage(source);
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH * SCALE;
  canvas.height = height * SCALE;
  const ctx = canvas.getContext("2d");
  // The frame paints its own background, but a PNG defaults to transparent and
  // a transparent chart on a light-mode Reddit is unreadable. This is the
  // guarantee that there is always something behind the ink.
  ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0);
  return await new Promise((resolve, reject) => canvas.toBlob(
    (blob) => (blob ? resolve(blob) : reject(new Error("could not encode the PNG"))),
    "image/png",
  ));
}

function save(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Not revoked immediately: Firefox has not started the download yet when
  // click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// The one thing app.js calls. `card` is the chart card as it stands.
export async function exportImage(card, { meta, name }) {
  const css = await inlineStyles();
  const { height, markup } = measure(build(card, meta));
  save(await rasterise(svgDocument(markup, css, height), height), name);
}
