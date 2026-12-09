# overgraphs

Graphs of Overwatch hero statistics — pick, win and ban rates across ranks and regions.

The aim, in one word: **elegance**. Clean, calm, the most interesting things
first. See `NOTES.md` before adding anything to the site.

## Who I'm working with

Jonathan is an engineer who codes for fun, not a computer scientist. Assume solid problem-solving instincts and no formal CS vocabulary.

**Write accordingly.** Plain language over jargon. If a technical term genuinely earns its place, define it once in a few words and move on. Analogies to spreadsheets, pivot tables and engineering are usually better than analogies to computer science.

## How we work together

As of December 2026 the project's priority is the site itself, not Jonathan
learning to write the analysis by hand. **I write the code**, all of it:
scraper, analysis, site and workflows. Edit directly.

What still matters:

- **Explain *why*, not just *what*.** Say what changed and why it matters, in
  plain language. Jonathan should always be able to follow what the site is
  doing with the numbers, even if he didn't type it.
- **Verify before asserting.** Check the actual data or run the actual code rather than reasoning from what the code looks like. Several conclusions in this project have come from checking and being surprised.
- **One thing at a time.** Pick the next useful piece and finish it rather
  than spreading changes across everything at once.
- **Judgement on what to build is Jonathan's.** Ideas that don't serve
  elegance get said out loud, not quietly built.

## The migration (in progress)

The project is moving from Python + JS to **TypeScript on Bun, one language
throughout**. The old shape, where Python worked the numbers out and
`site/build.py` shipped them as JSON for the browser, existed to keep
Jonathan's Python as the single source of truth. That reason is gone.

Order, each step leaving the site working:

1. Reference output from the Python saved in `tests/reference/` ✔
2. Port `analyse.py` and the overview logic to TS, tested against the reference ✔ (`src/lib/`, `bun test`)
3. Switch the site build to Bun; drop `site/build.py` and `theme.to_css` ✔ (`site/build.ts`; the page computes from `snapshot.json`)
4. Port the scraper; switch `scrape.yml` to Bun ✔ (`src/scrape/`, `bun run scrape`)
5. Delete `pyproject.toml`, `uv.lock`, `overgraphs/`; update this file

The daily scrape now runs on Bun; the Python is unused and waits for step 5.

**The reference output is the safety net.** The TS must reproduce it before
the Python is removed. Known traps where JS and pandas disagree by default:

- pandas `.round(1)` rounds exact halves to even (2.25 → 2.2); `Math.round` rounds halves up.
- pandas `rank()` gives tied values the average of their positions.
- The region average uses `skipna=False`: one missing region makes the average missing, on purpose.
- `NaN` becomes `null` in JSON.

## Running it

- `bun test` — parity with the old Python, plus the maths helpers
- `bun run dev` — build and serve on http://localhost:8000
- `bun run build` — what the deploy runs
- `bun run typecheck`
- `bun run scrape` — fetch today's rates into `data/` (see `src/scrape/README.md`)

Where things are: `src/lib/` is every number on the site, shared by the build
and the browser; `src/data.ts` is reading and writing `data/`; `src/scrape/` is
the scraper; `site/` is the page (HTML, CSS, and the JS that draws);
`site/css/tokens.css` is the only place colours and fonts are defined.

## Decisions made so far

- **One flat table, reshaped on demand.** The project stalled the first time
  because different graphs want the data nested in different orders, and every
  nesting choice was wrong for some graph. Keep a flat list of rows and filter /
  group it when needed. Nested dictionaries and hand-written lookup functions
  are the thing we moved away from — don't reintroduce them.
- **Rank order lives in one constant.** Both pandas and JS sort alphabetically
  by default, which scrambles bronze/silver/gold into bronze/diamond/gold.
- **The rank-curve graph is comp-only** — quickplay has no rank breakdown.
- **No dataframe library, for now.** Plain `Row[]` arrays plus a few small
  helpers written to match pandas exactly. Arquero was tried (Dec 2026): it
  ranks and averages missing values differently from pandas, its expressions
  are parsed text that TypeScript can't check, and it is ~80 kB gzipped.
  Revisit for the trends features, which join many snapshots at build time.
- **The `data/` format is stable.** Snapshots from months ago must stay
  readable; the migration changes the code, not the files.
- **Vocabulary is in `LEXICON.md`.** One word per concept, everywhere.

## Things about the data that are easy to get wrong

- `tier` values are the eight ranks **plus** `all`. The `all` tier comes from
  Blizzard; it is *not* the average of the eight ranks. The `weights.json` next
  to each snapshot exists to reconcile those two.
- Region `all` is the opposite — something we compute, not something given.
  Averaging the three regions unweighted treats them as equally populated,
  which they aren't. That's a modelling choice worth being explicit about.
- `(hero, region, tier)` uniquely identifies a row in every file — verified, no
  duplicates.
- Rates can legitimately be missing. The scraper emits `null` for absent or
  negative values.
- **Rates drift within a patch**, as the sample grows and the meta settles.
  Being on the same patch does not mean the numbers are unchanged, so the
  scraper always fetches fresh; its cache is a debugging tool only.
