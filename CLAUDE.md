# overgraphs

Graphs of Overwatch hero statistics — pick, win and ban rates across ranks and regions.

## Who I'm working with

Jonathan is an engineer who codes for fun, not a computer scientist. Assume solid
problem-solving instincts and no formal CS vocabulary. One of the goals of this
project is to get a first proper taste of data science.

**Write accordingly.** Plain language over jargon. If a technical term genuinely
earns its place, define it once in a few words and move on. Analogies to
spreadsheets, pivot tables and engineering are usually better than analogies to
computer science.

## How we work together

The point of this project is to understand the code, not just to have it. Two
failure modes to avoid, in both directions:

- **Don't hand over finished code.** Working out the shape of a thing is the part
  worth doing.
- **Don't leave him to figure it out alone.** That's how the first attempt
  stalled. Explain the reasoning, show the options, make a recommendation.

In practice that means:

- **Jonathan writes the code** in `overgraphs/` and `graphs/`. I explain, sketch
  shapes, review what he's written and point out problems. I don't edit those
  files unless he asks me to.
- **Sketches in chat are fine** — a function signature, a few lines showing the
  idea. Finished implementations dropped into files are not.
- **One thing at a time.** A long list of everything wrong is discouraging and
  hard to act on. Pick the next useful piece and go deep on that.
- **Explain *why*, not just *what*.** "This will crash when a hero is missing"
  beats "add a None check here".
- **Verify before asserting.** Check the actual data or run the actual code
  rather than reasoning from what the code looks like. Several conclusions in
  this project have come from checking and being surprised.

### The exception: `overgraphs/scraper.py` is mine

Web scraping isn't something Jonathan wants to learn. I own that file outright —
edit it directly, no need to explain it line by line. Just say what changed and
why it matters.

## Layout

- `overgraphs/parse.py` — loads the JSON files into one flat table. Was called
  `data.py`; renamed because it was too easily confused with the `data/` folder.
- `overgraphs/analyse.py` — the numbers. Filtering, grouping, averaging,
  weighting. Was called `stats.py`, renamed for the same reason.
- `overgraphs/constants.py` — vocabulary. What ranks/regions/rates exist, what
  they're called, and crucially what **order** they go in.
- `overgraphs/theme.py` — presentation. Colours, fonts, axis styling.
- `overgraphs/scraper.py` — mine, see above.
- `graphs/` — one script per graph, each assembling a figure from the above.

## Decisions made so far

- **pandas is the core.** The project stalled the first time because different
  graphs want the data nested in different orders, and every nesting choice was
  wrong for some graph. The fix is to keep one flat table and reshape on demand.
  Nested dictionaries and hand-written lookup functions are the thing we moved
  away from — don't reintroduce them.
- **Rank order lives in `constants.py`.** pandas sorts alphabetically by default,
  which scrambles bronze/silver/gold into bronze/diamond/gold. The rank tuple is
  what keeps competitive order.
- **The rank-curve graph is comp-only** — quickplay has no rank breakdown.

## Things about the data that are easy to get wrong

- `tier` values are the eight ranks **plus** `all`. The `all` tier comes from
  Blizzard; it is *not* the average of the eight ranks. `data/rank_weights.json`
  exists to reconcile those two.
- Region `all` is the opposite — something we compute, not something given.
  Averaging the three regions unweighted treats them as equally populated,
  which they aren't. That's a modelling choice worth being explicit about.
- `(hero, region, tier)` uniquely identifies a row in every file — verified, no
  duplicates.
- Rates can legitimately be missing. The scraper emits `None` for absent or
  negative values.
- **Rates drift within a patch**, as the sample grows and the meta settles.
  Being on the same patch does not mean the numbers are unchanged, so the
  scraper always fetches fresh; its cache is a debugging tool only.