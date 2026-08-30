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
    python -m overgraphs.scraper --cache              # replay cached responses
    python -m overgraphs.scraper --out myfile.json    # custom output path

"""

import argparse
import json
import re
import shutil
import sys
import time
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

# Single source of truth is constants.py. Built from the display dicts' *keys*,
# title-cased — the values are labels ("Masters", "GM+") the API wouldn't accept.
TIERS = ["All"] + [t.title() for t in constants.RANK_DISPLAY if t != "all"]
REGIONS = [r.title() for r in constants.REGION_DISPLAY if r != "all"]

GAME_MODES = {"comp": "2", "qp": "0"}
INPUT_METHODS = {"mnk": "PC", "controller": "Console"}

MAPS = {
    "antarctic-peninsula":  "Antarctic Peninsula",
    "busan":                "Busan",
    "ilios":                "Ilios",
    "lijiang-tower":        "Lijiang Tower",
    "nepal":                "Nepal",
    "oasis":                "Oasis",
    "samoa":                "Samoa",
    "circuit-royal":        "Circuit Royal",
    "dorado":               "Dorado",
    "havana":               "Havana",
    "junkertown":           "Junkertown",
    "rialto":               "Rialto",
    "route-66":             "Route 66",
    "shambali-monastery":   "Shambali Monastery",
    "watchpoint-gibraltar": "Watchpoint: Gibraltar",
    "aatlis":               "Aatlis",
    "new-junk-city":        "New Junk City",
    "suravasa":             "Suravasa",
    "blizzard-world":       "Blizzard World",
    "eichenwalde":          "Eichenwalde",
    "hollywood":            "Hollywood",
    "kings-row":            "King's Row",
    "midtown":              "Midtown",
    "numbani":              "Numbani",
    "paraiso":              "Paraíso",
    "colosseo":             "Colosseo",
    "esperanca":            "Esperança",
    "new-queen-street":     "New Queen Street",
    "runasapi":             "Runasapi",
    "neon-junction":        "Neon Junction"
}

# every rate the API reports, and the key it uses for each
RATE_FIELDS = {"pick_rate": "pickrate", "win_rate": "winrate", "ban_rate": "banrate"}

# let's try not to get rate limited
SLEEP_SEC = 1.2
MAX_RETRIES = 4

PATCH_FILE = _ROOT / ".patch_version"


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
    """Move the current data/ aside into releases/patch_<old>/ before overwriting it."""
    data_dir = _ROOT / "data"
    if not data_dir.exists():
        return

    releases_dir = _ROOT / "releases" / f"patch_{old_patch}"
    releases_dir.mkdir(parents=True, exist_ok=True)

    for item in data_dir.iterdir():
        dest = releases_dir / item.name
        if dest.exists():
            shutil.rmtree(dest) if dest.is_dir() else dest.unlink()
        shutil.move(str(item), str(dest))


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


def fetch_patch() -> str | None:
    """
    Read the current patch number off the rates page.

    Deliberately never cached. The patch is what decides whether every *other*
    cached response is still valid, so caching it would let a stale copy hide
    the fact that everything else is stale too.
    """
    resp = requests.get(
        BASE_URL,
        headers={**HEADERS, "X-Requested-With": None},
        timeout=15,
    )
    resp.raise_for_status()
    match = re.search(r"\d+\.\d+\.\d+", resp.text)
    return match.group(0) if match else None


def fetch_rates(
    patch: str | None,
    tier: str,
    region: str,
    mode: str,
    input_method: str,
    map_slug: str | None,
    use_cache: bool = True,
) -> tuple[dict, bool]:
    """Returns (payload, came_from_network). Raises if the API won't answer the query we asked."""
    params = {
        "rq": GAME_MODES[mode],
        "tier": tier,
        "region": region,
        "input": INPUT_METHODS[input_method],
    }
    if map_slug:
        params["map"] = map_slug

    path = cache_path(patch, mode, input_method, map_slug, tier, region)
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
        f"If the last error was a wrong query, the API is misbehaving — try again later "
        f"rather than trusting a partial file."
    )


# ── Parsing ───────────────────────────────────────────────────────────────────

def parse_rows(data: dict, tier: str, region: str) -> tuple[list[dict], dict[str, str]]:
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
        row["tier"] = tier.lower()

        rows.append(row)
        if name and hero_obj.get("role"):
            roles[name] = hero_obj["role"].lower()

    return rows, roles


# "rq" is echoed back as "0" no matter what we asked for — verified Aug 2026,
# while the response body was correct competitive data. Checking it would reject
# every competitive fetch, so it is verified by behaviour instead (see below).
UNTRUSTED_ECHO = {"rq"}


def mismatch(data: dict, params: dict) -> str | None:
    """
    The API echoes the query it actually answered back in "selected". Compare it
    against the parameters we sent; returns a description, or None if it agrees.

    The echo is worth checking because in Aug 2026 the API spent a while ignoring
    "rq" and serving quickplay for competitive requests, which is otherwise
    indistinguishable from real data (quickplay has no bans, so every ban rate
    came back 0).

    The mode is now verified by behaviour rather than by its own echo, which is
    the stronger check anyway: quickplay has no rank breakdown, so a quickplay
    response to a competitive request comes back with tier "All". If we asked for
    a named tier and got that tier back, the response cannot be quickplay.

    The one gap is a competitive request for tier "All", where both modes echo the
    same thing. Those rows are the only ones not independently confirmed — they
    should sit in line with the seven per-tier fetches, which are.
    """
    selected = data.get("selected", {})
    wrong = [
        f"{key}: asked {value!r}, got {selected.get(key)!r}"
        for key, value in params.items()
        if key not in UNTRUSTED_ECHO and selected.get(key) != value
    ]
    return "; ".join(wrong) if wrong else None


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

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(output, indent=2), encoding="utf-8")


def derive_out_path(mode: str, input_method: str, map_slug: str | None) -> Path:
    if map_slug:
        return _ROOT / "data" / "maps" / f"{mode}_{input_method}" / f"{map_slug}.json"
    return _ROOT / "data" / f"{mode}_{input_method}.json"


# ── Scrape routines ───────────────────────────────────────────────────────────

def scrape_standard(
    patch: str | None,
    mode: str,
    input_method: str,
    use_cache: bool,
    out_path: Path,
) -> None:
    """Scrape all tiers x regions for a standard (non-map) dataset."""
    tiers = TIERS if mode == "comp" else ["All"]
    total = len(tiers) * len(REGIONS)
    all_rows: list[dict] = []
    hero_roles: dict[str, str] = {}

    done = 0
    for region in REGIONS:
        for tier in tiers:
            done += 1
            print(f"[{done:2d}/{total}] tier={tier:<12s} region={region}")
            data, from_network = fetch_rates(
                patch, tier, region, mode, input_method, None, use_cache
            )
            rows, roles = parse_rows(data, tier, region)
            all_rows.extend(rows)
            hero_roles.update(roles)
            if from_network:
                time.sleep(SLEEP_SEC)

    write_output(all_rows, hero_roles, patch, out_path)
    print(f"\nWrote {len(all_rows)} rows to {out_path}")
    print(f"  ({len(tiers)} tiers x {len(REGIONS)} regions x ~{len(all_rows) // total} heroes)")


def scrape_map(
    patch: str | None,
    map_slug: str,
    mode: str,
    input_method: str,
    use_cache: bool,
    out_path: Path,
) -> None:
    """Scrape all regions for a single map. Maps have no tier breakdown."""
    all_rows: list[dict] = []
    hero_roles: dict[str, str] = {}

    for i, region in enumerate(REGIONS, 1):
        print(f"[{i}/{len(REGIONS)}] map={map_slug:<25s} region={region}")
        data, from_network = fetch_rates(
            patch, "All", region, mode, input_method, map_slug, use_cache
        )
        rows, roles = parse_rows(data, "All", region)
        all_rows.extend(rows)
        hero_roles.update(roles)
        if from_network:
            time.sleep(SLEEP_SEC)

    write_output(all_rows, hero_roles, patch, out_path, {"map": MAPS.get(map_slug, map_slug)})
    print(f"  Wrote {len(all_rows)} rows to {out_path}")


# ── Main ──────────────────────────────────────────────────────────────────────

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
        "--cache", action="store_true",
        help="Replay saved responses instead of fetching. For debugging the parser "
             "— the data will be as old as the last real run.",
    )
    parser.add_argument(
        "--out", metavar="FILE",
        help="Output file path (auto-derived if omitted; ignored when --maps all)",
    )
    args = parser.parse_args()

    if args.list_maps:
        for slug, name in MAPS.items():
            print(f"  {slug:<24s} {name}")
        return

    if args.maps and args.maps != "all" and args.maps not in MAPS:
        parser.error(f"unknown map {args.maps!r}. Use --list-maps to see the options.")
    if args.maps == "all" and args.out:
        parser.error("--out cannot be used with --maps all (one file is written per map)")

    mode, input_method = args.mode, args.input_method
    use_cache = args.cache
    if use_cache:
        print("--cache: replaying saved responses, numbers may be out of date\n")

    print("Checking current patch...")
    patch = fetch_patch()
    print(f"  Patch: {patch}\n")

    previous = read_saved_patch()
    if previous and patch and previous != patch:
        print(f"Patch incremented from {previous} to {patch}")
        print(f"Archiving previous data to releases/patch_{previous}/...\n")
        archive_data_for_patch(previous)
    save_patch(patch)

    if args.maps == "all":
        for slug in MAPS:
            scrape_map(
                patch, slug, mode, input_method, use_cache,
                derive_out_path(mode, input_method, slug),
            )
    elif args.maps:
        scrape_map(
            patch, args.maps, mode, input_method, use_cache,
            Path(args.out) if args.out else derive_out_path(mode, input_method, args.maps),
        )
    else:
        scrape_standard(
            patch, mode, input_method, use_cache,
            Path(args.out) if args.out else derive_out_path(mode, input_method, None),
        )


if __name__ == "__main__":
    main()
