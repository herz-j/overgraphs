# Lexicon

One word per concept, for the whole project — the scraper, the analysis, the
graphs and the site. If a term isn't here and you had to think about which word
to use, add it here.

Where Blizzard's rates page has a word for something, we use their word. Where
it doesn't, or where their word is a Python builtin, the reason for the
difference is written down below.

---

## The one hard rule

**Never store one of the site's codes. Only ever our own name for the thing.**

The site's *codes* change without warning. The cached response in
`cache/18.53.0/` says competitive is `rq: "2"`. The live page, on that same
patch, says competitive is `rq: "1"`. It moved mid-patch, silently.

The site's *labels* are stable. "Competitive - Role Queue" has been that all
along. So the scraper (`src/scrape/`) resolves every code by reading its label, and the codes
never reach `data/`. A file in `data/` should still be readable in a year, when
the codes mean something else entirely.

---

## The axes

These are the columns that identify a row. `(hero_id, queue, input_method,
region, tier)` is unique across the whole table — nothing else is needed to pin
down a single set of rates.

| Our word | Site's word | Values | Note |
|---|---|---|---|
| `hero_id` | `id` | `"ana"`, `"lucio"`, `"soldier-76"` | **the key.** ASCII, lowercase, hyphens |
| `hero_name` | `cells.name` | `"Ana"`, `"Lúcio"`, `"Soldier: 76"` | display only. Lives in the `heroes` lookup, never in a row |
| `queue` | `rq` | `comp`, `qp` | see below |
| `input_method` | `input` | `mnk`, `controller` | see below |
| `region` | `region` | `americas`, `europe`, `asia` | lowercased |
| `tier` | `tier` | `all` + the eight ranks | see below |

### `queue`, not mode or game_mode

The site's labels are "Competitive - Role Queue" and "Quick Play - Role Queue",
so *queue* is its word, not ours.

**`game_mode` is reserved and does not mean this.** In Overwatch a game mode is
Control, Escort, Push, Flashpoint, Clash. The scraper can already scrape
per-map data, and the day that lands, `game_mode: "control"` has to be free to
mean what everyone thinks it means.

### `input_method`, not input

`input` is a Python builtin, and shadowing it invites a bug that is confusing
out of all proportion to its size. Same reason `map` is `map_slug`.

The values follow the site's *labels*, not its codes: "Mouse & Keyboard" is
`mnk`, "Controller" is `controller`. The codes are `PC` and `Console`, which are
about platform, not input device — you can play with a controller on PC — so
they'd be the wrong words even if the codes were stable.

### `hero_id` is the key, `hero_name` is for humans

Rows are keyed by `hero_id`. It is the identifier that survives contact with
code — no accents, no spaces, no colons — so it can be a filename, a URL
segment, a dictionary key or a DataFrame index without anything having to escape
it first. `hero_name` is what a person reads, and it lives once in the `heroes`
lookup rather than on all 1431 rows.

**The slug always comes from the site.** Never derive it:

```
Lúcio       -> lucio        accent stripped
Torbjörn    -> torbjorn     two accents stripped
D.Va        -> dva          dot dropped
Soldier: 76 -> soldier-76   colon dropped, space becomes a hyphen
Junker Queen-> junker-queen  space becomes a hyphen
```

That is not one rule, and a `slugify()` would get some of it wrong. The API
sends `id` alongside every hero; take that.

Snapshots migrated from before this decision carry `hero_id` because the
scraper's migration mapped every name using ids from a later scrape — an exact
lookup, not a guess. If a name ever turns up that nothing on disk knows an id
for, the migration refuses to touch that file and says so.

### `tier` and `rank` are different words

This one is worth reading twice, because they look like synonyms and aren't.

- **`tier`** — the column, and all **nine** values the site offers: the eight
  competitive divisions **plus `all`**.
- **`rank`** — one of the **eight** competitive divisions. A rank is a tier that
  isn't `all`.

So `constants.RANKS` is eight long and that is correct. `analyse.order_ranks()`
is exactly the operation "drop `all`, put the other eight in competitive
order" — it turns tiers into ranks.

The eight ranks, in order — and the order is the whole reason `constants.py`
exists, because pandas sorts alphabetically and would file Diamond between
Bronze and Gold:

```
bronze  silver  gold  platinum  emerald  diamond  master  grandmaster
```

`grandmaster` is displayed as "GM+", because the site's own label is
"Grandmaster and Champion" — it is two divisions pooled, not one.

**`tier: "all"` comes from Blizzard.** It is not the average of the eight
ranks, and it is not close to it: the simple mean of the eight misses Blizzard's
own figure by 1.1 points on average and 5.4 points for Moira (25.2 against
30.6). Reconciling the two is what `rank_weights` is for.

---

## The measures

**`rate`** — one of the numbers we plot. Four exist:

| Rate | Source | Note |
|---|---|---|
| `pickrate` | site | percent of games the hero was played |
| `winrate` | site | percent of those games won |
| `banrate` | site | `null` for quickplay — there is no ban phase |
| `presence` | ours | `pickrate + banrate`, computed in `analyse.py` |

A rate can legitimately be missing. The site uses a negative number as its "no
data" sentinel; the scraper turns that into `null` on the way in, because a
negative left in place would quietly drag averages down — much worse than a
visible gap.

**`rates` is not a word we use for records.** The site's response calls its list
of hero records `rates`; we call that `rows`. In our code, `rate` only ever
means one of the four measures above.

---

## Words we own

The site has no equivalent for these.

| Word | Means |
|---|---|
| `snapshot` | one day's scrape — one `scrape.json`, everything in it |
| `rows` | the flat list of records inside a snapshot; the site calls this `rates` |
| `patch` | the game version, e.g. `18.53.0`. The site calls it `appVersion` |
| `weights` | a derived reconciliation, solved offline, written to its own file |
| `graph` | a finished figure. Not *chart* — the project is called overgraphs and the scripts live in `graphs/` |

**`fetched_at`** is when the request happened. **`snapshot`** is which day it was
filed under. They can disagree if `--date` was passed.

### Retired

- **`hero`** — too vague once the slug and the display name are separate columns.
  Every use is now either `hero_id` (the key) or `hero_name` (the label). The
  word survives only for the concept, never as a column or a key.
- **`hero_roles`** — the old `{name: role}` lookup. Now `heroes`, keyed by
  `hero_id` and holding `hero_name` and `role` together.
- **`dataset`** — used to mean one of `comp_mnk`, `qp_controller` and so on,
  when each was its own file. Those are now two column values, `queue` and
  `input_method`, so the concept has dissolved. Don't reintroduce the word.
- **`mode`** / **`game_mode`** as names for comp-vs-qp — now `queue`. See above
  for what `game_mode` is being kept free for.
- **`patch_note`** — was the metadata key for the patch number. Now `patch`.
- **`pick_rate`**, **`win_rate`**, **`ban_rate`** — the underscored spellings.
  Translating the site's names into ours meant every column had two names and a
  lookup table between them. Deleting the translation deleted the table.

---

## `all` means three different things

Be careful, because they look identical in a file and don't mean the same kind
of thing at all.

| Where | What it is | Who made it |
|---|---|---|
| `tier: "all"` | Blizzard's own aggregate across ranks | **them** — an observation |
| `region: "all"` | the average across the three regions | **us** — a modelling choice |
| `all-maps` | a dropdown sentinel meaning "no map filter" | them — never stored |

---

## Things the site offers that we throw away

Written down so they can be found again rather than rediscovered.

| Field | What it is | Why we drop it |
|---|---|---|
| `hero.subrole` | `tactician`, `flanker`, `bruiser`, `medic`, `recon`, `sharpshooter`, `specialist`, `stalwart`, `initiator`, `survivor` | ten more categories than we have graphs for. Might be interesting later |
| `hero.portrait`, `hero.roleIcon` | image URLs on Blizzard's CDN | the site can fetch them itself if it ever wants them |
| `hero.color` | the hero's theme colour, `48699eff` | we have our own palette, chosen to be colourblind-safe |
| `extrema` | min/max per rate, per role and subrole | the page uses it to scale its bars. `_normalise_payload` keeps it in the cached response if a graph ever wants it |

---

## Spelling

- **snake_case** for every key in every JSON file we write. `fetched_at`, not
  `generated-at`.
- **lowercase** for every stored value: `americas`, not `Americas`; `support`,
  not `SUPPORT`. Capitalisation is a display concern and lives in the
  `*_DISPLAY` maps in `constants.py`.
- **The site's spelling for the thing itself**, where it has one — `pickrate`,
  not `pick_rate`.
- **`_DISPLAY` maps cover every stored value they might be handed**, including
  `all`. That is what makes them safe to call blindly.

## Order

pandas sorts alphabetically, so anything with a meaningful order needs that
order stated somewhere. `constants.py` is that somewhere.

- **ranks** — competitive order, bronze to grandmaster. Non-negotiable.
- **roles** — tank, damage, support. The game's own order, and the one every
  Overwatch player reads without thinking.
- **regions** — the site's dropdown is alphabetical (Americas, Asia, Europe)
