# scraper_doc.md

Everything `overgraphs/scraper.py` does, and why. The script itself has no comments — this file is the comments.

Vocabulary throughout is `LEXICON.md`. If a word here disagrees with that file, that file wins.

---

## 1. What it does, in one paragraph

The Overwatch rates page at `overwatch.blizzard.com/en-us/rates/` shows one table at a time: pick, win and ban rates for every hero, for one tier in one region. There are nine tiers and three regions, so twenty-seven tables for competitive — and the whole thing exists twice over, once for each input method, plus quickplay which has no tier breakdown. The page doesn't build those tables in HTML; it fetches each one as JSON from a background address and draws it with JavaScript. This script asks that same address for all of them, stacks them into one long list, checks the result looks sane, and writes it to `data/YYYY/MM/DD/scrape.json`.

That's it. Everything else in the file is defence: against the page changing shape, against the API answering a different question than the one asked, and against overwriting good data with bad.

---

## 2. Running it

```bash
python -m overgraphs.scraper                       # all four queue x input combinations
python -m overgraphs.scraper --queue comp          # both inputs, competitive only
python -m overgraphs.scraper --input controller    # both queues, controller only
python -m overgraphs.scraper --queue qp --input mnk # one combination (3 requests)
python -m overgraphs.scraper --maps all            # one file per map
python -m overgraphs.scraper --maps kings-row      # one specific map
python -m overgraphs.scraper --vocab               # what does the site offer right now?
python -m overgraphs.scraper --list-maps           # map slugs
python -m overgraphs.scraper --list-snapshots      # what's already in data/
python -m overgraphs.scraper --reindex             # rebuild data/index.json, no fetching
python -m overgraphs.scraper --date 2026-08-29     # write into a specific snapshot
python -m overgraphs.scraper --cache               # replay saved responses (debugging only)
python -m overgraphs.scraper --force               # write even if the audit objects
python -m overgraphs.scraper --out myfile.json     # custom path, outside data/
```

`--queue` and `--input` are **filters, not required arguments**. Omit them and you get all four combinations. A full default run is 60 requests with a 1.2 second pause between them, so a little over a minute. Quickplay is 3 requests per input method, because quickplay has no tier breakdown.

Asking for a subset **merges into** the day's existing `scrape.json` rather than replacing it — scraping quickplay in the afternoon does not throw away the morning's competitive scrape. Combinations that aren't being re-scraped are copied through untouched.

---

## 3. What the site actually sends back

Worth seeing once, because every naming decision below follows from it. One response, trimmed to a single hero:

```json
{
  "rates": [
    {
      "id": "ana",
      "cells": { "name": "Ana", "winrate": 49.4, "pickrate": 43, "banrate": 5.5 },
      "hero": {
        "name": "Ana",
        "role": "SUPPORT",
        "subrole": "tactician",
        "color": "48699eff",
        "portrait": "https://.../ana.png",
        "roleIcon": "https://.../support.svg"
      }
    }
  ],
  "selected": { "rq": "1", "tier": "Emerald", "region": "Asia", "input": "PC" },
  "extrema": { "all": { "winrate": {"max": 54, "min": 42.7}, ... }, "support": {...} }
}
```

Three top-level keys:

- **`rates`** — one entry per hero. The numbers live in `cells`; the artwork and role live in `hero`, and the slug is the entry's own `id`. We keep the numbers, the slug, the name and the role, and throw away the portraits, colours and icons.
- **`selected`** — the API repeating back the question it thinks it answered. This is the single most important field in the whole response; see §7.
- **`extrema`** — the min and max of each rate, broken down by role and subrole. The page uses it to scale its bars. We ignore it, but `_normalise_payload` keeps it so it's there if a graph ever wants it.

Note that `selected` uses the site's own spellings — `"Emerald"`, `"Asia"`, `"PC"` — not ours. Matching those exactly is what the request parameters have to do.

### The codes move. The labels don't.

Not a hypothetical. The cached responses in `cache/18.53.0/` were saved with `"rq": "2"` for competitive. The live page, still on patch 18.53.0, now says competitive is `"1"`. The code changed *within a single patch*, silently, with nothing announcing it.

This is why `_match_by_label` resolves every code by reading its dropdown label, and why **no site code is ever written into `data/`**. A file in `data/` says `"queue": "comp"`, which will still mean the same thing in a year. A file that said `"rq": "2"` would be a time bomb.

---

## 4. Naming

`LEXICON.md` is the authority. The short version: **if the data has a word for something, use that word** — the script used to translate `pickrate` into `pick_rate`, which meant every column had two names and a lookup table sitting between them. Deleting the translation deleted the table.

Where the names still differ, there's a reason:

| The API says | We say | Why |
|---|---|---|
| `pickrate`, `winrate`, `banrate` | the same | this is the rule |
| `tier` | `tier` | already matched. A *tier* is the nine values including `all`; a *rank* is one of the eight real divisions |
| `region` | `region` | already matched |
| `id` | `hero_id` | bare `id` says nothing about what it identifies. **This is the key every row is identified by** |
| `cells.name` | `hero_name` | display only, and it lives in the `heroes` lookup rather than on every row |
| `role: "SUPPORT"` | `"support"` | lowercased to match `constants.ROLES` |
| `rq` | `queue` | `rq` is a bare `"0"`/`"1"`, and both its labels say "Role Queue". Not `game_mode` — that is reserved for Control/Escort/Push |
| `input` | `input_method` | `input` is a built-in Python function; shadowing it invites a confusing bug |
| `map` | `map_slug` | same reason — `map` is a built-in |
| `rates` (the list) | `rows` | the project's flat-table word. In our code `rate` only ever means one of the measures |
| `appVersion` | `patch` | what a person would call it |

---

## 5. The output file

```json
{
  "snapshot": "2026-09-03",
  "fetched_at": "2026-09-03T18:31:04Z",
  "patch": "18.53.0",
  "combinations": [
    { "queue": "comp", "input_method": "mnk",
      "fetched_at": "2026-09-03T06:53:21Z", "patch": "18.53.0", "rows": 1431 }
  ],
  "heroes": {
    "ana": { "hero_name": "Ana", "role": "support" },
    "soldier-76": { "hero_name": "Soldier: 76", "role": "damage" }
  },
  "rows": [
    { "queue": "comp", "input_method": "mnk", "region": "americas", "tier": "all",
      "hero_id": "ana", "pickrate": 27.1, "winrate": 49, "banrate": 11.9 }
  ]
}
```

Five things worth noticing:

**One file per day, all four combinations in it.** `queue` and `input_method` are columns like any other, which is what lets the whole day load into a single table. The old layout gave each combination its own file, which forced every graph that wanted to compare them to open several.

**Rows are keyed by `hero_id`, and `heroes` sits outside them.** The slug is the identifier that survives contact with code — no accents, no spaces, no colons — so it is what a row carries and what everything downstream indexes on. A hero's display name and role are the same in all 27 tables, so repeating them 1431 times would be waste; they live once in `heroes`, keyed by the same slug, and `parse.py` joins them back on as columns when it loads the file. That's a VLOOKUP against a small reference sheet. It also means a Blizzard rename touches exactly one line of the file.

**`combinations` records each scrape separately.** They genuinely happen at different times — a full run takes over a minute, and a partial re-run can be hours later — so one `fetched_at` for the file would be a lie. The top-level `fetched_at` is the newest of them.

**Every row has every column, always.** Quickplay has no ban phase, so `banrate` is written as `null` rather than the key being left out. Identically-shaped rows are what let the whole file load into one table without special cases.

**Rows are written in a fixed order** — queue, input method, region, tier in competitive order, then hero. `data/` is in git, so a stable order means a daily commit produces a diff you can actually read instead of a reshuffle. For the same reason the file is pretty-printed rather than minified: indentation compresses to almost nothing, so minifying saves about 6% of the stored size and costs a readable history.

`fetched_at` and `snapshot` can disagree if you pass `--date`. `fetched_at` is when the request happened; `snapshot` is which day it was filed under.

---

## 6. The run, start to finish

### Phase 1 — ask the site what it offers

Nothing about the site's vocabulary is hardcoded, because it has already changed twice. Instead, one request fetches the rates page itself and reads its dropdown menus.

- **`fetch_vocabulary()`** — the only function that touches `BASE_URL`. Pulls the patch number and the contents of every filter dropdown, and returns a `Vocabulary`. Deliberately never cached: the patch number decides whether every *other* cached response is stale, so a cached copy of it could hide exactly the thing it exists to reveal.
- **`Vocabulary`** — a frozen record of what the site accepts right now: patch, tiers, regions, the queue and input codes, the map list, and `from_page`, which is `False` if all of the above is a guess.
- **`_options(page, name)`** — the `(value, label)` pairs of one dropdown, found by its `id="filter-<name>-select"`.
- **`_clean_label(raw)`** — strips HTML tags and squashes whitespace so a label can be matched against.
- **`_match_by_label(...)`** — resolves *our* name to *their* code by reading the label, not by trusting a remembered number. `"comp"` is whichever option's label contains both "competitive" and "role queue". See §3 for why this is not optional.
- **`reconcile_with_constants(vocab)`** — compares the site's tiers and regions against `constants.py` and prints a note about anything on one side but not the other. It can't fix the difference itself: `constants.py` holds the *order* ranks go in, and no amount of reading the site tells you that Emerald sits between Platinum and Diamond. A new rank needs a human to put it in the right place.

If the dropdowns can't be found at all, the `FALLBACK_*` constants take over and the script says so loudly. Scraping stale-but-known values beats scraping nothing — but note the fallback codes are a snapshot of a moving target, so a `HARDCODED FALLBACK` run deserves suspicion.

### Phase 2 — work out where to write

Every scrape lands in `data/YYYY/MM/DD/scrape.json`. Nesting by year and month keeps the folder navigable once the site has been running for a year; a flat folder of 365 dated directories is not.

- **`today_utc()`** — the snapshot date, in UTC so it agrees with `fetched_at`.
- **`snapshot_dir(date)`**, **`snapshot_path(date)`** — the folder and the file for a given day.
- **`relative(path)`** — a path expressed relative to `data/`, which is the only form that goes into the index.
- **`iter_snapshot_dirs()`** — walks `data/YYYY/MM/DD` and yields `(date, folder)` pairs.
- **`scan_snapshots()`** — describes what is actually on disk: the scrape, its combinations, any weights file, any maps.
- **`write_index()`** — rebuilds `data/index.json` from that scan. **Every entry carries the path of the file it describes**, so nothing else in the project ever builds a path from a date. That is what makes the layout cheap to change again: only this file knows the shape. Rebuilt, never appended to, so it can never list a file that isn't there and deleting a folder by hand is all it takes to retire a snapshot. It's also how the website will know which dates exist, since static hosting gives you no directory listing.
- **`previous_rows(date, queue, input_method)`** — the same combination from the newest snapshot *strictly older* than this one. Comparing against that, rather than against the file about to be replaced, keeps "new heroes since last run" meaningful when the same day is scraped twice.
- **`previous_patch(date)`** — the patch of the newest older snapshot, so a patch change can be announced.
- **`_read_json(path)`** / **`_write_json(path, payload)`** — read a JSON file or `None` if it's missing or corrupt; write one atomically (see Phase 6).

### Phase 2a — migration

- **`migrate()`** — runs both migrations below, in order. Called on every invocation.

- **`migrate_layout()`** — moves anything still in the old `data/YYYY-MM-DD/<queue>_<input>.json` layout into the new one, folding the separate files into a single `scrape.json` and nesting the folders. Runs on every invocation and does nothing once there's nothing left to move.

  Files predating the `game_mode`/`input_method` metadata are identified by their filename instead, and anything it can't identify is left alone rather than guessed at.

- **`migrate_hero_ids()`** — the second step: rows keyed by display name become rows keyed by `hero_id`, and the `heroes` lookup is rekeyed to match with the display name moving to `hero_name`.

- **`hero_id_map()`** — builds `{display name: hero_id}` from every snapshot that already knows both, plus the raw cache. Because the slug is never derived, a name with no known id means the migration **refuses to touch that file** and prints which names it couldn't place. Guessing is how you get `lcio`.

  All three existing snapshots converted exactly, since every historical hero name still appears in a current scrape.

### Phase 3 — fetch

- **`fetch_rates(...)`** — one request for one tier × region, with retries. Backs off by doubling (2s, 4s, 8s…) on a 429 or a 5xx, up to `MAX_RETRIES = 4`. Between successful requests the caller sleeps `SLEEP_SEC = 1.2` — polite, and unlikely to get us rate-limited. Returns `(payload, came_from_network)` so the caller knows whether a sleep is even warranted.
- **`mismatch(data, params)`** — compares `selected` against what was sent, and returns a description of any disagreement. See §7. It is checked twice: once before trusting a cached response, and once before saving a fresh one, so a bad response can never be replayed later as though it were good.
- **`_normalise_payload(data)`** — the API has shipped two response shapes, one flat and one with everything nested a second level down under `rates`. This flattens the newer one to the older one so nothing downstream has to care.
- **`cache_path(...)`** — where a raw response is saved, keyed by patch first. Keying by patch means responses from an old patch can never be silently mixed with new ones.

**On the cache.** It's off unless `--cache` is passed, and it is a debugging tool only — for working on the parser without re-fetching sixty times. Rates drift *within* a patch as the sample grows and the meta settles, so being on the same patch does not mean the numbers are unchanged. A real run always fetches fresh. Note also that a cached response whose `selected` no longer matches the current codes is rejected and refetched, which is exactly what happened to the 18.53.0 cache when `rq` moved.

### Phase 4 — parse

- **`parse_rows(data, tier, region, queue, input_method)`** — turns one response into rows plus a `{hero_id: {hero_name, role}}` map. Four things happen here that aren't obvious:
  - **Negatives become `None`.** The API uses a negative number as its "no data" sentinel. Left alone it would quietly drag averages down, which is much worse than a gap.
  - **Quickplay's ban rate is forced to `None`.** Quickplay has no ban phase, so the API's `0` means "not a thing here", not "nobody banned this hero". Storing it as `0` would put a fake column of zeroes into any comparison.
  - **`tier`, `region`, `queue` and `input_method` come from the arguments, not the response.** The response doesn't repeat them per row — it's one table for one combination — so the caller has to stamp them on.
  - **The slug is taken from the site, not derived.** `Lúcio` → `lucio` and `Torbjörn` → `torbjorn` strip accents, `D.Va` → `dva` drops the dot, but `Soldier: 76` → `soldier-76` keeps a hyphen. That is not one rule, and a slugify function would get it wrong. A row with no `hero_id` is a blocking audit failure, because the key would be missing.

### Phase 5 — audit

Read §7 first; this section exists because of it.

- **`audit(...)`** — returns `(blocking, warnings)`, per combination, before anything is merged. Blocking problems stop that combination being written. Warnings are printed and the write goes ahead.

  Blocking: no rows at all; a missing tier × region combination; cells with different hero counts (a partial fetch); a rate outside 0–100; a row with no `hero_id`; and — the specific fingerprint of §7 — a competitive scrape with no bans anywhere.

  Warnings: a tier × region cell with no pick or win rates at all; heroes the API gave no role for; heroes the API gave no display name for; roles not in `constants.ROLE_DISPLAY`; and heroes that appeared or vanished since the previous snapshot. New heroes are normal and fine. A hero *count* dropping usually isn't, but it's a warning rather than a block because Blizzard does occasionally disable a hero mid-patch.

- **`report_audit(...)`** — prints the findings and returns whether it's safe to write. `--force` overrides, for when the world really has changed.

  A combination that fails its audit is dropped from the merge; the others still land. If every combination fails, nothing is written and the script exits non-zero.

### Phase 6 — write

- **`write_snapshot(date, fresh, patch)`** — the merge. Reads the existing `scrape.json`, drops the rows belonging to the combinations being replaced, adds the fresh ones, unions the `heroes` lookup, updates the `combinations` metadata, sorts the rows into their fixed order and writes.

  Merging by combination rather than overwriting is what makes a partial re-run safe. Unioning `heroes` rather than replacing it means a combination scraped today can fill in display names or roles for heroes another combination hasn't seen.

- **`_write_json(path, payload)`** — writes to a `.tmp` file beside the target and renames over it. A rename is atomic, so a crash or a Ctrl-C halfway through leaves the previous good file intact rather than a truncated one. This matters more than it did: one bad write can now take out four combinations instead of one.

- **`_row_sort_key(row)`** — the fixed row order. Tiers sort in competitive order via `constants.RANKS`, not alphabetically.

### Orchestration

- **`scrape_combination(...)`** — every tier × region for one queue × input. For quickplay it asks for `"All"` only, since asking for a tier breakdown that doesn't exist just collapses to `All` anyway. Returns the payload, or `None` if the audit blocked it.
- **`scrape_map(...)`** — every region for one map. Maps have no tier breakdown, and they stay in their own files under `maps/` rather than joining `scrape.json`.
- **`main()`** — argument parsing and the order of operations. `--list-snapshots` and `--reindex` return before any network call, since they only read `data/`.
- **`print_vocabulary(...)`**, **`print_snapshots(...)`** — display only.

---

## 7. The bug this script is built around

An early version hardcoded `rq=1` for competitive. Then the site changed the code, and `rq=1` started meaning something else. The API didn't return an error — it served quickplay data and said so, politely, in `selected`, where it echoed back `rq: "0"`.

That echo was being ignored. A comment in the code claimed the field "always echoes 0" and could safely be skipped. It didn't always echo 0. It was echoing the truth, which was that our request had been rejected and substituted.

The resulting file was flawless in every checkable way: 1431 rows, all 27 cells present, plausible pick and win rates, every hero accounted for. It overwrote a good file. The only tell was that every single ban rate was zero — because quickplay has no bans.

Three habits came out of that, and they're worth keeping:

1. **`mismatch()` checks every field of `selected`, with no exceptions.** If a field looks untrustworthy, the likelier explanation is that we're sending something wrong.
2. **Codes are resolved by reading labels, not by remembering numbers.** `_match_by_label` exists so a renumbering is survivable — and §3 shows it has already had to be.
3. **The audit runs before the write, not after.** Well-formed and correct are different things, and only the second one matters. Anything that fails a check good data would pass doesn't get to overwrite good data.

---

## 8. Things that will eventually need attention

- **A new rank or region** — the script will notice and print a note, but `constants.py` has to be edited by hand to say where it goes in the order.
- **The dropdown `id`s changing** — `_options` looks for `id="filter-<name>-select"`. If that changes, the fallbacks kick in and the run prints `HARDCODED FALLBACK`. That message means the vocabulary is a guess, and given §3, a guess about the codes is a guess that is probably wrong.
- **A third response shape** — `_normalise_payload` handles two. A third would most likely surface as an empty `rates` list and a blocking `"no rows at all"`.
- **`data/` growing** — a day is roughly 30 KB compressed, so about 11 MB a year in git. Fine for a long time, but no graph is going to want to open 365 separate files. A derived history file, rebuilt alongside the weights, is the answer when that day comes.
