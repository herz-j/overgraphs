// Assemble the static site into _site/.
//
//   bun run build    -> builds into _site/
//   bun run dev      -> builds, then serves it on http://localhost:8000
//
// What ends up in _site/:
//   index.html, _headers, css/   copied as they are
//   js/app.js                    site/js/ bundled with the src/lib/ it imports
//   snapshot.json                the latest data/…/scrape.json; the page works
//                                its numbers out from this
//   fonts/                       exactly the files tokens.css's @font-face
//                                rules ask for, no more

import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { readSnapshot } from "../src/data.ts";
import { siteTable } from "../src/lib/analyse.ts";
import { overviews } from "../src/lib/overview.ts";

const ROOT = resolve(import.meta.dir, "..");
const SITE = join(ROOT, "site");
const OUT = join(ROOT, "_site");

export async function build(): Promise<void> {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT);

  // the hand-written half
  for (const name of ["index.html", "_headers", "css"]) {
    cpSync(join(SITE, name), join(OUT, name), { recursive: true });
  }

  const bundle = await Bun.build({
    entrypoints: [join(SITE, "js", "app.js")],
    outdir: join(OUT, "js"),
    target: "browser",
    minify: true,
    sourcemap: "linked",
  });
  if (!bundle.success) {
    for (const message of bundle.logs) console.error(message);
    throw new Error("bundling site/js/app.js failed");
  }

  // The data. Run through the same code the page will run, here, first: if
  // today's scrape has something the code can't handle, the deploy fails and
  // the live site keeps yesterday's, rather than visitors getting a broken page.
  const snapshot = readSnapshot();
  const table = siteTable(snapshot);
  const boxes = overviews(snapshot);
  writeFileSync(join(OUT, "snapshot.json"), JSON.stringify(snapshot));
  console.log(`  snapshot.json — ${snapshot.snapshot}, patch ${snapshot.patch}, ` +
    `${table.length} rows, ${Object.keys(boxes.slices).length} overview slices check out`);

  // The fonts tokens.css asks for. Reading them off the stylesheet means every
  // @font-face rule has a file behind it and nothing is shipped that nothing
  // asks for; a missing file fails here rather than as a fallback typeface.
  const tokens = readFileSync(join(SITE, "css", "tokens.css"), "utf-8");
  const fonts = [...tokens.matchAll(/url\("\.\.\/(fonts\/[^"]+)"\)/g)].map((m) => m[1]!);
  if (fonts.length === 0) throw new Error("tokens.css asks for no fonts — has the url() format changed?");
  for (const rel of fonts) {
    const source = join(ROOT, rel);
    if (!existsSync(source)) throw new Error(`tokens.css asks for ${rel}, which is not in the repo`);
    mkdirSync(dirname(join(OUT, rel)), { recursive: true });
    copyFileSync(source, join(OUT, rel));
  }

  console.log(`built ${relative(ROOT, OUT)}/ — ${(size(OUT) / 1e6).toFixed(1)} MB`);
}

function size(dir: string): number {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .reduce((sum, e) => sum + statSync(join(e.parentPath, e.name)).size, 0);
}

function serve(port: number): void {
  Bun.serve({
    port,
    fetch(request) {
      const path = decodeURIComponent(new URL(request.url).pathname);
      const file = resolve(OUT, "." + (path.endsWith("/") ? path + "index.html" : path));
      if (!file.startsWith(OUT)) return new Response("no", { status: 403 });
      return existsSync(file) ? new Response(Bun.file(file)) : new Response("not found", { status: 404 });
    },
  });
  console.log(`serving http://localhost:${port} — ctrl-c to stop`);
}

if (import.meta.main) {
  await build();
  const args = process.argv.slice(2);
  if (args.includes("--serve")) {
    const at = args.indexOf("--port");
    serve(at === -1 ? 8000 : Number(args[at + 1]));
  }
}
