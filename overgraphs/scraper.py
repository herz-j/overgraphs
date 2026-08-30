#!/usr/bin/env python3
"""
Scrapes hero pick/win/ban rates from overwatch.blizzard.com/en-us/rates/
across all tier x region combinations from the background JSON API.

Usage:
    python -m overgraphs.scraper                      # comp + mnk, all tiers/regions
    python -m overgraphs.scraper --mode qp            # quickplay (no tier breakdown)
    python -m overgraphs.scraper --input controller   # controller input method
    python -m overgraphs.scraper --maps all           # one file per map -> data/maps/comp_mnk/
    python -m overgraphs.scraper --maps kings-row     # one specific map
    python -m overgraphs.scraper --vocab              # print what the site currently offers, exit
    python -m overgraphs.scraper --cache              # replay cached responses
    python -m overgraphs.scraper --force              # write even if the audit objects
    python -m overgraphs.scraper --out myfile.json    # custom output path
"""

import argparse
import html as html_lib
import json
import os
import re
import shutil
import sys
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

import requests

from overgraphs import constants

_ROOT = Path(__file__).resolve().parent.parent

BASE_URL = "https://overwatch.blizzard.com/en-us/rates/"
API_URL = "https://overwatch.blizzard.com/en-us/rates/data/"

# we need to pretend that we are a browser, otherwise our requests might be automatically rejected
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    ),
    "X-Requested-With": "XMLHttpRequest",
    "Accept-Language": "en-US,en;q=0.9",
}

# every rate the API reports, and the key it uses for each
RATE_FIELDS = {"pick_rate": "pickrate", "win_rate": "winrate", "ban_rate": "banrate"}

# Quickplay has no ban phase at all, so a 0 there is "not applicable", not "nobody
# banned anyone". Recording it as None keeps the column present but stops anyone
# averaging a column of meaningless zeroes.
MODES_WITHOUT_BANS = {"qp"}

# let's try not to get rate limited
SLEEP_SEC = 1.2
MAX_RETRIES = 4

PATCH_FILE = _ROOT / ".patch_version"


# ── Vocabulary ────────────────────────────────────────────────────────────────
#
# Everything the API will accept — tier names, region names, the magic number for
# each game mode, map slugs — is read off the rates page at the start of every run
# rather than hardcoded here.
#
# This is not neatness. In Aug 2026 competitive silently moved from rq=2 to rq=1.
# The API's response to an rq it doesn't recognise is not an error: it quietly
# serves quickplay while still honouring the tier filter, so the scrape completes,
# looks plausible, and writes quickplay numbers into a file labelled Bronze through
# GM with every ban rate zero. Reading the values off the page means a renumbering
# like that fixes itself. The same goes for a new rank or a new map appearing.

# Matched against the option labels, lowercased, all substrings must be present.
MODE_LABEL_HINTS = {"comp": ("competitive", "role queue"), "qp": ("quick play", "role queue")}
INPUT_LABEL_HINTS = {"mnk": ("mouse",), "controller": ("controller",)}

# Only used when the page can't be parsed. Correct as of patch 18.53.0; the point
# of the discovery above is that these should never be the thing keeping us right.
FALLBACK_MODES = {"comp": "1", "qp": "0"}
FALLBACK_INPUTS = {"mnk": "PC", "controller": "Console"}
FALLBACK_TIERS = ("All", "Bronze", "Silver", "Gold", "Platinum", "Emerald", "Diamond",
                  "Master", "Grandmaster")
FALLBACK_REGIONS = ("Americas", "Asia", "Europe")

# The "all maps" entry is the absence of a map filter, not a map.
MAP_SENTINELS = {"all-maps", "all"}

_OPTION_RE = re.compile(r"<option\b([^>]*)>(.*?)</option>", re.S | re.I)
_VALUE_RE = re.compile(r'value="([^"]*)"', re.I)
_TAG_RE = re.compile(r"<[^>]+>")


@dataclass(frozen=True)
class Vocabulary:
    """What the site says it accepts right now."""
    patch: str | None
    tiers: tuple[str, ...]
    regions: tuple[str, ...]
    modes: dict[str, str]      # our name -> the API's rq value
    inputs: dict[str, str]     # our name -> the API's input value
    maps: dict[str, str]       # slug -> display name
    from_page: bool            # False means every field above is a hardcoded guess


def _clean_label(raw: str) -> str:
    return re.sub(r"\s+", " ", html_lib.unescape(_TAG_RE.sub("", raw))).strip()


def _options(page: str, name: str) -> list[tuple[str, str]]:
    """The (value, label) pairs of one dropdown on the rates page."""
    block = re.search(
        rf'<select[^>]*id="filter-{name}-select"[^>]*>(.*?)</select>', page, re.S | re.I
    )
    if not block:
        return []
    found = []
    for attrs, label in _OPTION_RE.findall(block.group(1)):
        value = _VALUE_RE.search(attrs)
        if value:
            found.append((value.group(1), _clean_label(label)))
    return found


def _match_by_label(options: list[tuple[str, str]], hints: dict[str, tuple[str, ...]],
                    fallback: dict[str, str], what: str) -> dict[str, str]:
    """
    Resolve our names ("comp") to the API's values ("1") by reading the option
    labels rather than trusting a remembered number.
    """
    resolved = {}
    for name, needles in hints.items():
        hits = [v for v, label in options if all(n in label.lower() for n in needles)]
        if not hits:
            print(f"  ! no {what} option matching {needles}; falling back to {fallback[name]!r}")
            resolved[name] = fallback[name]
            continue
        if len(hits) > 1:
            print(f"  ! {len(hits)} {what} options match {needles}, using {hits[0]!r}")
        resolved[name] = hits[0]
    return resolved


def fetch_vocabulary() -> Vocabulary:
    """
    One request for the rates page, which gives us the patch number and every
    dropdown's contents. Deliberately never cached: the patch decides whether
    every other cached response is stale, so a cached copy could hide that.
    """
    resp = requests.get(BASE_URL, headers={**HEADERS, "X-Requested-With": None}, timeout=20)
    resp.raise_for_status()
    page = resp.text

    # Anchored on the RUM config, which is where the site states its own version.
    # The loose pattern is a backstop in case that block moves or is renamed.
    patch_match = re.search(r'"appVersion"\s*:\s*"(\d+\.\d+\.\d+)"', page) \
        or re.search(r"(\d+\.\d+\.\d+)", page)
    patch = patch_match.group(1) if patch_match else None

    tiers = tuple(v for v, _ in _options(page, "tier"))
    regions = tuple(v for v, _ in _options(page, "region"))
    maps = {v: label for v, label in _options(page, "map") if v not in MAP_SENTINELS}
    mode_opts, input_opts = _options(page, "rq"), _options(page, "input")

    # If the page shape changed enough that the dropdowns are gone, say so loudly
    # and carry on with the last known values rather than scraping nothing.
    if not (tiers and regions and mode_opts and input_opts):
        print("  ! could not read the filter dropdowns off the rates page.")
        print("  ! falling back to hardcoded values — check the page layout hasn't changed.")
        return Vocabulary(patch, FALLBACK_TIERS, FALLBACK_REGIONS,
                          dict(FALLBACK_MODES), dict(FALLBACK_INPUTS), {}, False)

    return Vocabulary(
        patch=patch,
        tiers=tiers,
        regions=regions,
        modes=_match_by_label(mode_opts, MODE_LABEL_HINTS, FALLBACK_MODES, "mode"),
        inputs=_match_by_label(input_opts, INPUT_LABEL_HINTS, FALLBACK_INPUTS, "input"),
        maps=maps or {},
        from_page=True,
    )


def reconcile_with_constants(vocab: Vocabulary) -> list[str]:
    """
    constants.py holds the display names and — more importantly — the order ranks
    go in, which the API doesn't tell us. It can't be derived, so when Blizzard adds
    a rank or a region we have to be told to go and add it by hand.
    """
    notes = []
    for label, seen, known in (
        ("rank", {t.lower() for t in vocab.tiers}, set(constants.RANK_DISPLAY)),
        ("region", {r.lower() for r in vocab.regions}, set(constants.REGION_DISPLAY)),
    ):
        for extra in sorted(seen - known):
            notes.append(f"new {label} {extra!r} on the site but not in constants.py "
                         f"— add it to {label.upper()}_DISPLAY, in the right position")
        for gone in sorted(known - seen - {"all"}):
            notes.append(f"{label} {gone!r} is in constants.py but no longer offered by the site")
    return notes


# ── Patch tracking ────────────────────────────────────────────────────────────

def read_saved_patch() -> str | None:
    """The patch the data/ directory was last scraped at, if we know it."""
    if PATCH_FILE.exists():
        return PATCH_FILE.read_text(encoding="utf-8").strip()
    return None


def save_patch(patch: str | None) -> None:
    if patch:
        PATCH_FILE.write_text(patch, encoding="utf-8")


def archive_data_for_patch(old_patch: str) -> None:
    """
    Snapshot data/ into releases/patch_<old>/ before the new patch overwrites it.

    This copies rather than moves. data/ holds hand-made files too — rank_weights.json
    is solved offline, not scraped — and moving the directory wholesale swept those
    into releases/ where nothing would look for them again.
    """
    data_dir = _ROOT / "data"
    if not data_dir.exists():
        return

    releases_dir = _ROOT / "releases" / f"patch_{old_patch}"
    if releases_dir.exists():
        print(f"  releases/patch_{old_patch}/ already exists, leaving it alone")
        return
    releases_dir.mkdir(parents=True, exist_ok=True)

    for item in data_dir.iterdir():
        dest = releases_dir / item.name
        if item.is_dir():
            shutil.copytree(item, dest)
        else:
            shutil.copy2(item, dest)


# ── Cache ─────────────────────────────────────────────────────────────────────
#
# Off unless --cache is passed. This exists so parsing code can be debugged against a saved response.

def cache_path(
    patch: str | None,
    mode: str,
    input_method: str,
    map_slug: str | None,
    tier: str,
    region: str,
) -> Path:
    base = _ROOT / "cache" / (patch or "unknown")
    folder = f"{mode}_{input_method}"
    if map_slug:
        key = f"{map_slug}_{region}".lower().replace(" ", "_")
        return base / "maps" / folder / f"api_{key}.json"
    key = f"{region}_{tier}".lower().replace(" ", "_")
    return base / folder / f"api_{key}.json"


# ── Fetching ──────────────────────────────────────────────────────────────────

def _normalise_payload(data: dict) -> dict:
    """
    The API has shipped two response shapes: a flat one, and a newer one that
    nests everything a second level down under "rates". Flatten to the flat one
    here so nothing downstream has to care which we got.
    """
    inner = data.get("rates")
    if isinstance(inner, dict) and "rates" in inner:
        return {
            "rates": inner.get("rates", []),
            "selected": inner.get("selected", {}),
            "extrema": inner.get("extrema", {}),
        }
    return data


def fetch_rates(
    vocab: Vocabulary,
    tier: str,
    region: str,
    mode: str,
    input_method: str,
    map_slug: str | None,
    use_cache: bool = True,
) -> tuple[dict, bool]:
    """Returns (payload, came_from_network). Raises if the API won't answer the query we asked."""
    params = {
        "rq": vocab.modes[mode],
        "tier": tier,
        "region": region,
        "input": vocab.inputs[input_method],
    }
    if map_slug:
        params["map"] = map_slug

    path = cache_path(vocab.patch, mode, input_method, map_slug, tier, region)
    if use_cache and path.exists():
        cached = json.loads(path.read_text(encoding="utf-8"))
        problem = mismatch(cached, params)
        if problem is None:
            return cached, False
        print(f"    cached response is for a different query ({problem}); refetching")

    delay = 2.0
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            resp = requests.get(API_URL, headers=HEADERS, params=params, timeout=15)
            if resp.status_code == 429 or resp.status_code >= 500:
                print(f"    HTTP {resp.status_code}, retry {attempt}/{MAX_RETRIES} in {delay:.0f}s")
                time.sleep(delay)
                delay *= 2
                continue
            resp.raise_for_status()
            data = _normalise_payload(resp.json())

            # Only cache once we know it answered the right question, so a bad
            # response can't be replayed later as if it were good.
            problem = mismatch(data, params)
            if problem:
                print(f"    wrong query answered ({problem}), retry {attempt}/{MAX_RETRIES} in {delay:.0f}s")
                time.sleep(delay)
                delay *= 2
                continue

            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(data, indent=2), encoding="utf-8")
            return data, True
        except requests.RequestException as exc:
            if attempt == MAX_RETRIES:
                raise
            print(f"    Error: {exc}, retry {attempt}/{MAX_RETRIES} in {delay:.0f}s")
            time.sleep(delay)
            delay *= 2

    raise RuntimeError(
        f"Failed to fetch tier={tier!r} region={region!r} after {MAX_RETRIES} retries. "
        f"The API kept answering a different query than the one asked. Try again later "
        f"rather than trusting a partial file."
    )


def mismatch(data: dict, params: dict) -> str | None:
    """
    The API echoes the query it actually answered back in "selected". Compare it
    against what we sent; returns a description of the disagreement, or None.

    Every field is checked, including "rq". An earlier version of this exempted
    "rq" on the grounds that it "always echoes 0" — but that echo was correct and
    was the API's way of saying it had rejected our rq and served quickplay instead.
    Ignoring it turned the one available warning into silence, and a whole patch of
    competitive data was quietly quickplay. If a field looks untrustworthy, the
    likeliest explanation is that we are sending something wrong.
    """
    selected = data.get("selected", {})
    wrong = [
        f"{key}: asked {value!r}, got {selected.get(key)!r}"
        for key, value in params.items()
        if selected.get(key) != value
    ]
    return "; ".join(wrong) if wrong else None


# ── Parsing ───────────────────────────────────────────────────────────────────

def parse_rows(data: dict, tier: str, region: str, mode: str) -> tuple[list[dict], dict[str, str]]:
    """
    Returns (rows, {hero_name: role}).

    Every row carries every column, including rates this mode doesn't have —
    quickplay has no bans, so ban_rate comes back as None rather than the key
    being absent. Keeping the columns identical across files is what lets all
    four load into the same shaped table.
    """
    rows, roles = [], {}

    for entry in data.get("rates", []):
        cells = entry.get("cells", {})
        hero_obj = entry.get("hero") or {}
        name = cells.get("name") or entry.get("id", "")

        row = {"region": region.lower(), "hero": name}
        for column, api_key in RATE_FIELDS.items():
            value = cells.get(api_key)
            # the API uses negatives as a "no data" sentinel
            row[column] = None if (value is None or value < 0) else value
        if mode in MODES_WITHOUT_BANS:
            row["ban_rate"] = None
        row["tier"] = tier.lower()

        rows.append(row)
        if name and hero_obj.get("role"):
            roles[name] = hero_obj["role"].lower()

    return rows, roles


# ── Audit ─────────────────────────────────────────────────────────────────────
#
# The rq bug wrote a complete, well-formed, entirely wrong file over a good one.
# Nothing about it looked broken — right number of rows, plausible pick and win
# rates, every tier present. The only tell was a whole column of zeroes.
#
# So: before overwriting anything, look at what we actually got and refuse if it
# fails a check that good data would pass. --force overrides, for when the world
# really has changed.

def audit(
    rows: list[dict],
    hero_roles: dict[str, str],
    tiers: list[str],
    regions: list[str],
    mode: str,
    previous: Path | None,
) -> tuple[list[str], list[str]]:
    """Returns (blocking problems, warnings)."""
    blocking, warnings = [], []

    if not rows:
        return ["no rows at all"], []

    cells = {}
    for row in rows:
        cells.setdefault((row["tier"], row["region"]), []).append(row)

    expected = {(t.lower(), r.lower()) for t in tiers for r in regions}
    for missing in sorted(expected - set(cells)):
        blocking.append(f"no rows for tier={missing[0]!r} region={missing[1]!r}")

    sizes = {len(v) for v in cells.values()}
    if len(sizes) > 1:
        blocking.append(f"tier/region cells have different hero counts: {sorted(sizes)}")

    for column in RATE_FIELDS:
        bad = [r for r in rows if r[column] is not None and not 0 <= r[column] <= 100]
        if bad:
            blocking.append(f"{len(bad)} {column} values outside 0-100 "
                            f"(e.g. {bad[0]['hero']}={bad[0][column]})")

    # The fingerprint of the rq bug: competitive data with no bans anywhere.
    if mode not in MODES_WITHOUT_BANS:
        bans = [r["ban_rate"] for r in rows]
        if not any(bans):
            blocking.append(
                "every ban rate is zero or missing across the whole scrape. This is what "
                "a competitive request answered with quickplay looks like — check the rq "
                "value the site is now using before trusting this."
            )

    for column in ("pick_rate", "win_rate"):
        empty = sorted(k for k, v in cells.items() if not any(r[column] is not None for r in v))
        if empty:
            warnings.append(f"{column} is empty for {len(empty)} tier/region cells, e.g. {empty[0]}")

    roleless = sorted({r["hero"] for r in rows if r["hero"] not in hero_roles})
    if roleless:
        warnings.append(f"{len(roleless)} heroes have no role from the API: {roleless[:5]}")

    unknown_roles = sorted(set(hero_roles.values()) - set(constants.ROLE_DISPLAY))
    if unknown_roles:
        warnings.append(f"roles not in constants.ROLE_DISPLAY: {unknown_roles}")

    # New heroes are normal and fine; a hero *count* dropping usually is not.
    if previous and previous.exists():
        try:
            old = json.loads(previous.read_text(encoding="utf-8"))
            was = {r["hero"] for r in old.get("rows", [])}
            now = {r["hero"] for r in rows}
            if was - now:
                warnings.append(f"heroes present last run and gone now: {sorted(was - now)}")
            if now - was:
                warnings.append(f"new heroes since last run: {sorted(now - was)}")
        except (json.JSONDecodeError, OSError, KeyError):
            pass

    return blocking, warnings


def report_audit(blocking: list[str], warnings: list[str], force: bool) -> bool:
    """Print the audit. Returns whether it is safe to write."""
    for note in warnings:
        print(f"  note: {note}")
    if not blocking:
        return True
    print("\n  Refusing to write — this scrape does not look like good data:")
    for problem in blocking:
        print(f"    - {problem}")
    if force:
        print("  --force given, writing anyway.\n")
        return True
    print("  The existing file has been left untouched. Pass --force to overwrite it.\n")
    return False


# ── Output ────────────────────────────────────────────────────────────────────

def write_output(
    rows: list[dict],
    hero_roles: dict[str, str],
    patch: str | None,
    out_path: Path,
    extra_meta: dict | None = None,
) -> None:
    output = {
        "fetched_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "patch_note": patch,
        "hero_roles": dict(sorted(hero_roles.items())),
    }
    if extra_meta:
        output.update(extra_meta)
    output["rows"] = rows

    # Write beside the target and rename over it, so a crash or a Ctrl-C halfway
    # through leaves the previous file intact instead of a truncated one.
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_name(out_path.name + ".tmp")
    tmp.write_text(json.dumps(output, indent=2), encoding="utf-8")
    os.replace(tmp, out_path)


def derive_out_path(mode: str, input_method: str, map_slug: str | None) -> Path:
    if map_slug:
        return _ROOT / "data" / "maps" / f"{mode}_{input_method}" / f"{map_slug}.json"
    return _ROOT / "data" / f"{mode}_{input_method}.json"


# ── Scrape routines ───────────────────────────────────────────────────────────

def scrape_standard(
    vocab: Vocabulary,
    mode: str,
    input_method: str,
    use_cache: bool,
    out_path: Path,
    force: bool,
) -> None:
    """Scrape all tiers x regions for a standard (non-map) dataset."""
    # Quickplay has no rank breakdown — asking for one collapses to "All" anyway.
    tiers = list(vocab.tiers) if mode == "comp" else ["All"]
    regions = list(vocab.regions)
    total = len(tiers) * len(regions)
    all_rows: list[dict] = []
    hero_roles: dict[str, str] = {}

    done = 0
    for region in regions:
        for tier in tiers:
            done += 1
            print(f"[{done:2d}/{total}] tier={tier:<12s} region={region}")
            data, from_network = fetch_rates(
                vocab, tier, region, mode, input_method, None, use_cache
            )
            rows, roles = parse_rows(data, tier, region, mode)
            all_rows.extend(rows)
            hero_roles.update(roles)
            if from_network:
                time.sleep(SLEEP_SEC)

    print()
    blocking, warnings = audit(all_rows, hero_roles, tiers, regions, mode, out_path)
    if not report_audit(blocking, warnings, force):
        sys.exit(1)

    write_output(all_rows, hero_roles, vocab.patch, out_path)
    print(f"\nWrote {len(all_rows)} rows to {out_path}")
    print(f"  ({len(tiers)} tiers x {len(regions)} regions x ~{len(all_rows) // total} heroes)")


def scrape_map(
    vocab: Vocabulary,
    map_slug: str,
    mode: str,
    input_method: str,
    use_cache: bool,
    out_path: Path,
    force: bool,
) -> None:
    """Scrape all regions for a single map. Maps have no tier breakdown."""
    regions = list(vocab.regions)
    all_rows: list[dict] = []
    hero_roles: dict[str, str] = {}

    for i, region in enumerate(regions, 1):
        print(f"[{i}/{len(regions)}] map={map_slug:<25s} region={region}")
        data, from_network = fetch_rates(
            vocab, "All", region, mode, input_method, map_slug, use_cache
        )
        rows, roles = parse_rows(data, "All", region, mode)
        all_rows.extend(rows)
        hero_roles.update(roles)
        if from_network:
            time.sleep(SLEEP_SEC)

    blocking, warnings = audit(all_rows, hero_roles, ["All"], regions, mode, out_path)
    if not report_audit(blocking, warnings, force):
        sys.exit(1)

    write_output(all_rows, hero_roles, vocab.patch, out_path,
                 {"map": vocab.maps.get(map_slug, map_slug)})
    print(f"  Wrote {len(all_rows)} rows to {out_path}")


# ── Main ──────────────────────────────────────────────────────────────────────

def print_vocabulary(vocab: Vocabulary) -> None:
    print(f"  patch:   {vocab.patch}")
    print(f"  source:  {'rates page' if vocab.from_page else 'HARDCODED FALLBACK'}")
    print(f"  modes:   {vocab.modes}")
    print(f"  inputs:  {vocab.inputs}")
    print(f"  tiers:   {', '.join(vocab.tiers)}")
    print(f"  regions: {', '.join(vocab.regions)}")
    print(f"  maps:    {len(vocab.maps)}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Scrape Overwatch hero rates")
    parser.add_argument(
        "--mode", choices=["comp", "qp"], default="comp",
        help="Game mode: comp (default) or qp (quickplay)",
    )
    parser.add_argument(
        "--input", choices=["mnk", "controller"], default="mnk", dest="input_method",
        help="Input method: mnk (default) or controller",
    )
    parser.add_argument(
        "--maps", metavar="MAP",
        help="Map to scrape, or 'all' for one file per map. See --list-maps.",
    )
    parser.add_argument("--list-maps", action="store_true", help="List map slugs and exit")
    parser.add_argument(
        "--vocab", action="store_true",
        help="Print what the site currently offers (tiers, regions, mode codes) and exit",
    )
    parser.add_argument(
        "--cache", action="store_true",
        help="Replay saved responses instead of fetching. For debugging the parser "
             "— the data will be as old as the last real run.",
    )
    parser.add_argument(
        "--force", action="store_true",
        help="Write the output even if the audit says it doesn't look like good data",
    )
    parser.add_argument(
        "--out", metavar="FILE",
        help="Output file path (auto-derived if omitted; ignored when --maps all)",
    )
    args = parser.parse_args()

    mode, input_method = args.mode, args.input_method
    use_cache = args.cache
    if use_cache:
        print("--cache: replaying saved responses, numbers may be out of date\n")

    print("Reading the rates page...")
    vocab = fetch_vocabulary()
    print_vocabulary(vocab)

    for note in reconcile_with_constants(vocab):
        print(f"  ! {note}")
    print()

    if args.vocab:
        return

    if args.list_maps:
        for slug, name in sorted(vocab.maps.items()):
            print(f"  {slug:<24s} {name}")
        return

    if args.maps and args.maps != "all" and args.maps not in vocab.maps:
        parser.error(f"unknown map {args.maps!r}. Use --list-maps to see the options.")
    if args.maps == "all" and args.out:
        parser.error("--out cannot be used with --maps all (one file is written per map)")

    previous = read_saved_patch()
    if previous and vocab.patch and previous != vocab.patch:
        print(f"Patch incremented from {previous} to {vocab.patch}")
        print(f"Archiving previous data to releases/patch_{previous}/...\n")
        archive_data_for_patch(previous)
    save_patch(vocab.patch)

    if args.maps == "all":
        for slug in vocab.maps:
            scrape_map(vocab, slug, mode, input_method, use_cache,
                       derive_out_path(mode, input_method, slug), args.force)
    elif args.maps:
        scrape_map(vocab, args.maps, mode, input_method, use_cache,
                   Path(args.out) if args.out else derive_out_path(mode, input_method, args.maps),
                   args.force)
    else:
        scrape_standard(vocab, mode, input_method, use_cache,
                        Path(args.out) if args.out else derive_out_path(mode, input_method, None),
                        args.force)


if __name__ == "__main__":
    main()
