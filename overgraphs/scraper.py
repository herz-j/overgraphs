#!/usr/bin/env python3

# scrapes hero pick/win/ban rates from overwatch.blizzard.com/en-us/rates/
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

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    ),
    "X-Requested-With": "XMLHttpRequest",
    "Accept-Language": "en-US,en;q=0.9",
}

RATES = ("pickrate", "winrate", "banrate")

QUEUES = ("comp", "qp")
INPUT_METHODS = ("mnk", "controller")
QUEUES_WITHOUT_BANS = {"qp"}

SLEEP_SEC = 1.2
MAX_RETRIES = 4

DATA_DIR = _ROOT / "data"
INDEX_FILE = DATA_DIR / "index.json"
SNAPSHOT_FILE = "scrape.json"
WEIGHTS_FILE = "weights.json"
REGION_ALL_FILE = "region_all.json"

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

QUEUE_LABEL_HINTS = {"comp": ("competitive", "role queue"), "qp": ("quick play", "role queue")}
INPUT_LABEL_HINTS = {"mnk": ("mouse",), "controller": ("controller",)}

FALLBACK_QUEUES = {"comp": "2", "qp": "0"}
FALLBACK_INPUTS = {"mnk": "PC", "controller": "Console"}
FALLBACK_TIERS = ("All", "Bronze", "Silver", "Gold", "Platinum", "Emerald", "Diamond",
                  "Master", "Grandmaster")
FALLBACK_REGIONS = ("Americas", "Asia", "Europe")

MAP_SENTINELS = {"all-maps", "all"}

_OPTION_RE = re.compile(r"<option\b([^>]*)>(.*?)</option>", re.S | re.I)
_VALUE_RE = re.compile(r'value="([^"]*)"', re.I)
_TAG_RE = re.compile(r"<[^>]+>")

# row ordering, so a daily commit produces a readable diff rather than a reshuffle
_TIER_ORDER = {tier: i for i, tier in enumerate(("all",) + constants.RANKS)}
_REGION_ORDER = {region: i for i, region in enumerate(constants.REGIONS)}


@dataclass(frozen=True)
class Vocabulary:
    patch: str | None
    tiers: tuple[str, ...]
    regions: tuple[str, ...]
    queues: dict[str, str]
    inputs: dict[str, str]
    maps: dict[str, str]
    from_page: bool


def _clean_label(raw: str) -> str:
    return re.sub(r"\s+", " ", html_lib.unescape(_TAG_RE.sub("", raw))).strip()


def _options(page: str, name: str) -> list[tuple[str, str]]:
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
    resp = requests.get(BASE_URL, headers={**HEADERS, "X-Requested-With": None}, timeout=20)
    resp.raise_for_status()
    page = resp.text

    patch_match = re.search(r'"appVersion"\s*:\s*"(\d+\.\d+\.\d+)"', page) \
        or re.search(r"(\d+\.\d+\.\d+)", page)
    patch = patch_match.group(1) if patch_match else None

    tiers = tuple(v for v, _ in _options(page, "tier"))
    regions = tuple(v for v, _ in _options(page, "region"))
    maps = {v: label for v, label in _options(page, "map") if v not in MAP_SENTINELS}
    queue_opts, input_opts = _options(page, "rq"), _options(page, "input")

    if not (tiers and regions and queue_opts and input_opts):
        print("  ! could not read the filter dropdowns off the rates page.")
        print("  ! falling back to hardcoded values — check the page layout hasn't changed.")
        return Vocabulary(patch, FALLBACK_TIERS, FALLBACK_REGIONS,
                          dict(FALLBACK_QUEUES), dict(FALLBACK_INPUTS), {}, False)

    return Vocabulary(
        patch=patch,
        tiers=tiers,
        regions=regions,
        queues=_match_by_label(queue_opts, QUEUE_LABEL_HINTS, FALLBACK_QUEUES, "queue"),
        inputs=_match_by_label(input_opts, INPUT_LABEL_HINTS, FALLBACK_INPUTS, "input"),
        maps=maps or {},
        from_page=True,
    )


def reconcile_with_constants(vocab: Vocabulary) -> list[str]:
    notes = []
    for label, seen, known in (
        ("tier", {t.lower() for t in vocab.tiers}, set(constants.TIER_DISPLAY)),
        ("region", {r.lower() for r in vocab.regions}, set(constants.REGION_DISPLAY)),
    ):
        for extra in sorted(seen - known):
            notes.append(f"new {label} {extra!r} on the site but not in constants.py "
                         f"— add it to the display map, in the right position")
        for gone in sorted(known - seen - {"all"}):
            notes.append(f"{label} {gone!r} is in constants.py but no longer offered by the site")
    return notes


def snapshot_dir(date: str) -> Path:
    year, month, day = date.split("-")
    return DATA_DIR / year / month / day


def snapshot_path(date: str) -> Path:
    return snapshot_dir(date) / SNAPSHOT_FILE


def relative(path: Path) -> str:
    # every path in index.json is relative to data/, so nothing downstream builds one.
    # --out can point anywhere, and that is only ever printed, so fall back to the
    # path as given rather than taking the whole run down on the success message.
    try:
        return path.relative_to(DATA_DIR).as_posix()
    except ValueError:
        return str(path)


def today_utc() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def now_utc() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _read_json(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return None


def _write_json(path: Path, payload: dict) -> None:
    # .tmp then rename
    # a rename is atomic, so a crash leaves the old file intact
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def iter_snapshot_dirs():
    if not DATA_DIR.exists():
        return
    for year in sorted(DATA_DIR.glob("[0-9]" * 4)):
        for month in sorted(year.glob("[0-9][0-9]")):
            for day in sorted(month.glob("[0-9][0-9]")):
                if day.is_dir():
                    yield f"{year.name}-{month.name}-{day.name}", day


def scan_snapshots() -> list[dict]:
    entries = []
    for date, folder in iter_snapshot_dirs():
        entry = {"date": date}

        meta = _read_json(folder / SNAPSHOT_FILE)
        if meta and "rows" in meta:
            entry["path"] = relative(folder / SNAPSHOT_FILE)
            entry["patch"] = meta.get("patch")
            entry["fetched_at"] = meta.get("fetched_at")
            entry["rows"] = len(meta["rows"])
            entry["heroes"] = len(meta.get("heroes", {}))
            entry["combinations"] = meta.get("combinations", [])

        if (folder / WEIGHTS_FILE).exists():
            entry["weights"] = relative(folder / WEIGHTS_FILE)

        if (folder / REGION_ALL_FILE).exists():
            entry["region_all"] = relative(folder / REGION_ALL_FILE)

        maps_dir = folder / "maps"
        if maps_dir.is_dir():
            maps = {d.name: sorted(relative(f) for f in d.glob("*.json"))
                    for d in sorted(maps_dir.iterdir()) if d.is_dir()}
            if maps:
                entry["maps"] = maps

        if len(entry) > 1:
            entries.append(entry)

    entries.sort(key=lambda e: e["date"], reverse=True)
    return entries


def days_missing_weights(snapshots: list[dict]) -> list[str]:
    # the rank weights are solved from comp rates, so a comp snapshot with no
    # weights.json beside it is a half-finished day
    return [s["date"] for s in snapshots
            if "weights" not in s
            and any(c.get("queue") == "comp" for c in s.get("combinations", []))]


def warn_missing_weights(index: dict) -> None:
    # the index is rebuilt from whatever is on disk, so a day whose weights were
    # never solved reads as having none — say so rather than writing it quietly
    for date in days_missing_weights(index["snapshots"]):
        print(f"  ! {date}: comp rates but no {WEIGHTS_FILE}, "
              f"so index.json reads as having none")


def write_index() -> dict:
    snapshots = scan_snapshots()
    dated = [s for s in snapshots if "path" in s]
    index = {
        "updated_at": now_utc(),
        "latest": dated[0]["date"] if dated else None,
        "snapshots": snapshots,
    }
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    _write_json(INDEX_FILE, index)
    return index


def previous_rows(date: str, queue: str, input_method: str) -> list[dict] | None:
    # the same combination from the newest snapshot strictly older than this one, 
    # so "new heroes since last run" still means something on a re-run of the same day
    for entry in scan_snapshots():
        if entry["date"] >= date or "path" not in entry:
            continue
        meta = _read_json(DATA_DIR / entry["path"])
        if not meta:
            continue
        rows = [r for r in meta.get("rows", [])
                if r.get("queue") == queue and r.get("input_method") == input_method]
        if rows:
            return rows
    return None


def previous_patch(date: str) -> str | None:
    for entry in scan_snapshots():
        if entry["date"] < date and isinstance(entry.get("patch"), str):
            return entry["patch"]
    return None


# ---------------------------------------------------------------- migration

def migrate_layout() -> list[str]:
    """data/YYYY-MM-DD/<queue>_<input>.json  ->  data/YYYY/MM/DD/scrape.json

    The old layout gave each queue x input its own file in a flat dated folder. This
    folds them into one snapshot per day and nests the folders by year and month.
    Runs on every invocation and does nothing once there is nothing left to move.
    """
    notes = []
    if not DATA_DIR.exists():
        return notes

    for folder in sorted(DATA_DIR.iterdir()):
        if not folder.is_dir() or not DATE_RE.match(folder.name):
            continue
        date = folder.name

        fresh: dict[tuple[str, str], dict] = {}
        patch = None
        for file in sorted(folder.glob("*.json")):
            meta = _read_json(file)
            if meta is None:
                continue

            if file.stem.endswith("_weights"):
                dest = snapshot_dir(date) / WEIGHTS_FILE
                if dest.exists():
                    notes.append(f"{date}: {file.name} not moved, {WEIGHTS_FILE} already exists")
                    continue
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(file), str(dest))
                notes.append(f"moved {date}/{file.name} -> {relative(dest)}")
                continue

            if "rows" not in meta:
                continue

            queue = meta.get("game_mode")
            input_method = meta.get("input_method")
            if not (queue and input_method):
                # files older than the game_mode/input_method metadata: read the name
                parts = file.stem.split("_", 1)
                if len(parts) != 2 or parts[0] not in QUEUES or parts[1] not in INPUT_METHODS:
                    notes.append(f"{date}: cannot tell what {file.name} is, left in place")
                    continue
                queue, input_method = parts

            patch = patch or meta.get("patch")
            rows = []
            for row in meta["rows"]:
                rows.append({"queue": queue, "input_method": input_method,
                             "region": row.get("region"), "tier": row.get("tier"),
                             "hero": row.get("hero"),
                             **{rate: row.get(rate) for rate in RATES}})
            heroes = {name: {"role": role}
                      for name, role in (meta.get("hero_roles") or {}).items()}
            # still keyed by display name here; migrate_hero_ids rekeys it afterwards
            fresh[(queue, input_method)] = {
                "rows": rows,
                "heroes": heroes,
                "fetched_at": meta.get("fetched_at") or f"{date}T00:00:00Z",
                "patch": meta.get("patch"),
            }
            file.unlink()
            notes.append(f"moved {date}/{file.name} -> {date[:4]}/{date[5:7]}/{date[8:]}/{SNAPSHOT_FILE}")

        old_maps = folder / "maps"
        if old_maps.is_dir():
            dest = snapshot_dir(date) / "maps"
            dest.parent.mkdir(parents=True, exist_ok=True)
            if dest.exists():
                notes.append(f"{date}: maps/ not moved, destination already exists")
            else:
                shutil.move(str(old_maps), str(dest))
                notes.append(f"moved {date}/maps/ -> {relative(dest)}/")

        if fresh:
            write_snapshot(date, fresh, patch)

        if folder.exists() and not any(folder.iterdir()):
            folder.rmdir()

    return notes


def hero_id_map() -> dict[str, str]:
    """{display name: hero_id}, gathered from anything on disk that already knows both.

    The slug is never derived from the name. Lucio -> lucio and Torbjorn -> torbjorn
    strip accents, D.Va -> dva drops the dot, but Soldier: 76 -> soldier-76 keeps a
    hyphen: that is not one rule, and a slugify function would get it wrong.
    """
    mapping: dict[str, str] = {}

    for _, folder in iter_snapshot_dirs():
        meta = _read_json(folder / SNAPSHOT_FILE) or {}
        for key, record in (meta.get("heroes") or {}).items():
            if "hero_name" in record:          # new shape: keyed by id, carries the name
                mapping.setdefault(record["hero_name"], key)
            elif "hero_id" in record:          # interim shape: keyed by name, carries the id
                mapping.setdefault(key, record["hero_id"])

    cache = _ROOT / "cache"
    if cache.is_dir():
        for file in cache.rglob("api_*.json"):
            for entry in (_read_json(file) or {}).get("rates", []):
                name = (entry.get("cells") or {}).get("name")
                if name and entry.get("id"):
                    mapping.setdefault(name, entry["id"])

    return mapping


def migrate_hero_ids() -> list[str]:
    """rows keyed by display name -> rows keyed by hero_id.

    hero_id is the key because it is the thing that survives contact with code: ASCII,
    lowercase, no spaces or colons, usable in a filename or a URL. The display name
    moves into the heroes lookup as hero_name.
    """
    notes = []
    stale = []
    for date, folder in iter_snapshot_dirs():
        path = folder / SNAPSHOT_FILE
        meta = _read_json(path)
        if meta and meta.get("rows") and "hero" in meta["rows"][0]:
            stale.append((date, path, meta))

    if not stale:
        return notes

    mapping = hero_id_map()
    for date, path, meta in stale:
        unknown = sorted({r.get("hero") for r in meta["rows"]} - set(mapping))
        if unknown:
            # guessing a slug is how you get lcio, so refuse and say so
            notes.append(f"{date}: left alone, no hero_id known for {unknown[:5]}")
            continue

        meta["rows"] = sorted((
            {
                "queue": row.get("queue"),
                "input_method": row.get("input_method"),
                "region": row.get("region"),
                "tier": row.get("tier"),
                "hero_id": mapping[row["hero"]],
                **{rate: row.get(rate) for rate in RATES},
            }
            for row in meta["rows"]
        ), key=_row_sort_key)

        heroes = {}
        for name, record in (meta.get("heroes") or {}).items():
            hero_id = record.get("hero_id") or mapping.get(name)
            if not hero_id:
                continue
            heroes[hero_id] = {"hero_name": name}
            if "role" in record:
                heroes[hero_id]["role"] = record["role"]
        meta["heroes"] = {key: heroes[key] for key in sorted(heroes)}

        _write_json(path, meta)
        notes.append(f"{date}: {len(meta['rows'])} rows rekeyed to hero_id")

    return notes


def migrate() -> list[str]:
    return migrate_layout() + migrate_hero_ids()


# ---------------------------------------------------------------- fetching

def cache_path(
    patch: str | None,
    queue: str,
    input_method: str,
    map_slug: str | None,
    tier: str,
    region: str,
) -> Path:
    base = _ROOT / "cache" / (patch or "unknown")
    folder = f"{queue}_{input_method}"
    if map_slug:
        key = f"{map_slug}_{region}".lower().replace(" ", "_")
        return base / "maps" / folder / f"api_{key}.json"
    key = f"{region}_{tier}".lower().replace(" ", "_")
    return base / folder / f"api_{key}.json"


def _normalise_payload(data: dict) -> dict:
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
    queue: str,
    input_method: str,
    map_slug: str | None,
    use_cache: bool = True,
) -> tuple[dict, bool]:
    params = {
        "rq": vocab.queues[queue],
        "tier": tier,
        "region": region,
        "input": vocab.inputs[input_method],
    }
    if map_slug:
        params["map"] = map_slug

    path = cache_path(vocab.patch, queue, input_method, map_slug, tier, region)
    if use_cache and not path.exists():
        raise RuntimeError(
            f"--cache given but {relative(path)} does not exist. "
            f"Re-run without --cache to populate it."
        )
    if use_cache:
        cached = json.loads(path.read_text(encoding="utf-8"))
        problem = mismatch(cached, params)
        if problem is None:
            return cached, False
        raise RuntimeError(
            f"{relative(path)} answers a different query ({problem}).\n"
            f"The site renumbers these codes, and a stale one can mean quickplay data "
            f"sitting in a competitive file. Re-run without --cache to refresh it."
        )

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
    selected = data.get("selected", {})
    wrong = [
        f"{key}: asked {value!r}, got {selected.get(key)!r}"
        for key, value in params.items()
        if selected.get(key) != value
    ]
    return "; ".join(wrong) if wrong else None


def parse_rows(
    data: dict, tier: str, region: str, queue: str, input_method: str
) -> tuple[list[dict], dict[str, dict]]:
    rows, heroes = [], {}

    for entry in data.get("rates", []):
        cells = entry.get("cells", {})
        hero_obj = entry.get("hero") or {}
        name = cells.get("name") or entry.get("id", "")

        hero_id = entry.get("id") or ""
        row = {
            "queue": queue,
            "input_method": input_method,
            "region": region.lower(),
            "tier": tier.lower(),
            "hero_id": hero_id,
        }
        for rate in RATES:
            value = cells.get(rate)
            row[rate] = None if (value is None or value < 0) else value
        if queue in QUEUES_WITHOUT_BANS:
            row["banrate"] = None

        rows.append(row)

        if hero_id:
            record = {}
            if name:
                record["hero_name"] = name
            if hero_obj.get("role"):
                record["role"] = hero_obj["role"].lower()
            if record:
                heroes.setdefault(hero_id, {}).update(record)

    return rows, heroes


# ---------------------------------------------------------------- audit

def audit(
    rows: list[dict],
    heroes: dict[str, dict],
    tiers: list[str],
    regions: list[str],
    queue: str,
    previous: list[dict] | None,
) -> tuple[list[str], list[str]]:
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

    for rate in RATES:
        bad = [r for r in rows if r[rate] is not None and not 0 <= r[rate] <= 100]
        if bad:
            blocking.append(f"{len(bad)} {rate} values outside 0-100 "
                            f"(e.g. {bad[0]['hero_id']}={bad[0][rate]})")

    if queue not in QUEUES_WITHOUT_BANS:
        if not any(r["banrate"] for r in rows):
            blocking.append(
                "every ban rate is zero or missing across the whole scrape. This is what "
                "a competitive request answered with quickplay looks like — check the rq "
                "value the site is now using before trusting this."
            )

    for rate in ("pickrate", "winrate"):
        empty = sorted(k for k, v in cells.items() if not any(r[rate] is not None for r in v))
        if empty:
            warnings.append(f"{rate} is empty for {len(empty)} tier/region cells, e.g. {empty[0]}")

    roleless = sorted({r["hero_id"] for r in rows if "role" not in heroes.get(r["hero_id"], {})})
    if roleless:
        warnings.append(f"{len(roleless)} heroes have no role from the API: {roleless[:5]}")

    nameless = sorted({r["hero_id"] for r in rows
                       if "hero_name" not in heroes.get(r["hero_id"], {})})
    if nameless:
        warnings.append(f"{len(nameless)} heroes have no display name from the API: {nameless[:5]}")

    if any(not r["hero_id"] for r in rows):
        blocking.append("some rows have no hero_id — the API stopped sending `id`, which "
                        "is now the key every row is identified by")

    unknown_roles = sorted({h["role"] for h in heroes.values() if "role" in h}
                           - set(constants.ROLE_DISPLAY))
    if unknown_roles:
        warnings.append(f"roles not in constants.ROLE_DISPLAY: {unknown_roles}")

    if previous:
        was = {r.get("hero_id") for r in previous}
        now = {r["hero_id"] for r in rows}
        if was - now:
            warnings.append(f"heroes present last run and gone now: {sorted(was - now)}")
        if now - was:
            warnings.append(f"new heroes since last run: {sorted(now - was)}")

    return blocking, warnings


def report_audit(blocking: list[str], warnings: list[str], force: bool) -> bool:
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


# ---------------------------------------------------------------- writing

def _row_sort_key(row: dict) -> tuple:
    queue = row.get("queue", "")
    input_method = row.get("input_method", "")
    return (
        QUEUES.index(queue) if queue in QUEUES else len(QUEUES),
        INPUT_METHODS.index(input_method) if input_method in INPUT_METHODS else len(INPUT_METHODS),
        _REGION_ORDER.get(row.get("region"), len(_REGION_ORDER)),
        _TIER_ORDER.get(row.get("tier"), len(_TIER_ORDER)),
        row.get("hero_id") or "",
    )


def write_snapshot(
    date: str,
    fresh: dict[tuple[str, str], dict],
    patch: str | None,
    out_path: Path | None = None,
) -> Path:
    """Merge freshly scraped combinations into the day's scrape.json.

    `fresh` maps (queue, input_method) -> {"rows", "heroes", "fetched_at", "patch"}.
    Combinations that were already in the file and are not being replaced are kept, so
    scraping only quickplay does not throw away this morning's competitive scrape.
    """
    path = out_path or snapshot_path(date)
    existing = _read_json(path) or {}

    rows = [r for r in existing.get("rows", [])
            if (r.get("queue"), r.get("input_method")) not in fresh]
    heroes = {name: dict(record) for name, record in (existing.get("heroes") or {}).items()}
    combos = {(c["queue"], c["input_method"]): c
              for c in existing.get("combinations", [])
              if "queue" in c and "input_method" in c}

    for (queue, input_method), payload in fresh.items():
        rows.extend(payload["rows"])
        for name, record in payload["heroes"].items():
            heroes.setdefault(name, {}).update(record)
        combos[(queue, input_method)] = {
            "queue": queue,
            "input_method": input_method,
            "fetched_at": payload["fetched_at"],
            "patch": payload["patch"],
            "rows": len(payload["rows"]),
        }

    rows.sort(key=_row_sort_key)
    stamps = [c["fetched_at"] for c in combos.values() if c.get("fetched_at")]

    _write_json(path, {
        "snapshot": date,
        "fetched_at": max(stamps) if stamps else now_utc(),
        "patch": patch or existing.get("patch"),
        "combinations": [combos[key] for key in sorted(combos)],
        "heroes": {name: heroes[name] for name in sorted(heroes)},
        "rows": rows,
    })
    return path


def write_map_file(
    rows: list[dict], heroes: dict[str, dict], patch: str | None, out_path: Path,
    date: str, queue: str, input_method: str, map_slug: str,
) -> None:
    _write_json(out_path, {
        "snapshot": date,
        "fetched_at": now_utc(),
        "patch": patch,
        "queue": queue,
        "input_method": input_method,
        "map_slug": map_slug,
        "heroes": {name: heroes[name] for name in sorted(heroes)},
        "rows": sorted(rows, key=_row_sort_key),
    })


def map_out_path(date: str, queue: str, input_method: str, map_slug: str) -> Path:
    return snapshot_dir(date) / "maps" / f"{queue}_{input_method}" / f"{map_slug}.json"


# ---------------------------------------------------------------- orchestration

def scrape_combination(
    vocab: Vocabulary,
    date: str,
    queue: str,
    input_method: str,
    use_cache: bool,
    force: bool,
) -> dict | None:
    tiers = list(vocab.tiers) if queue == "comp" else ["All"]
    regions = list(vocab.regions)
    total = len(tiers) * len(regions)
    all_rows: list[dict] = []
    heroes: dict[str, dict] = {}

    print(f"{queue} / {input_method}  ({total} requests)")
    done = 0
    for region in regions:
        for tier in tiers:
            done += 1
            print(f"  [{done:2d}/{total}] tier={tier:<12s} region={region}")
            data, from_network = fetch_rates(
                vocab, tier, region, queue, input_method, None, use_cache
            )
            rows, found = parse_rows(data, tier, region, queue, input_method)
            all_rows.extend(rows)
            for name, record in found.items():
                heroes.setdefault(name, {}).update(record)
            if from_network:
                time.sleep(SLEEP_SEC)

    previous = previous_rows(date, queue, input_method)
    blocking, warnings = audit(all_rows, heroes, tiers, regions, queue, previous)

    # Space for analyse.pickrate_validity_check() — Jonathan's, not written yet.
    # The audit above checks the shape of the data, not whether it adds up: pick
    # rates in each region/tier group should total ~500% (five players a team),
    # and on 2026-09-10 Asia grandmaster came to 742% and 1308% and sailed through.
    # Whatever groups it flags get appended to `blocking` here, so a bad group is
    # refused rather than saved. Import analyse locally, as with parse in main().

    if not report_audit(blocking, warnings, force):
        return None

    print(f"  {len(all_rows)} rows ({len(tiers)} tiers x {len(regions)} regions "
          f"x ~{len(all_rows) // total} heroes)\n")
    return {
        "rows": all_rows,
        "heroes": heroes,
        "fetched_at": now_utc(),
        "patch": vocab.patch,
    }


def scrape_map(
    vocab: Vocabulary,
    date: str,
    map_slug: str,
    queue: str,
    input_method: str,
    use_cache: bool,
    out_path: Path,
    force: bool,
) -> None:
    regions = list(vocab.regions)
    all_rows: list[dict] = []
    heroes: dict[str, dict] = {}

    print(f"{map_slug}  ({len(regions)} requests)")
    for i, region in enumerate(regions, 1):
        print(f"  [{i}/{len(regions)}] region={region}")
        data, from_network = fetch_rates(
            vocab, "All", region, queue, input_method, map_slug, use_cache
        )
        rows, found = parse_rows(data, "All", region, queue, input_method)
        all_rows.extend(rows)
        for name, record in found.items():
            heroes.setdefault(name, {}).update(record)
        if from_network:
            time.sleep(SLEEP_SEC)

    blocking, warnings = audit(all_rows, heroes, ["All"], regions, queue, None)
    if not report_audit(blocking, warnings, force):
        return

    write_map_file(all_rows, heroes, vocab.patch, out_path, date, queue, input_method, map_slug)
    print(f"  {len(all_rows)} rows -> {relative(out_path)}\n")


# ---------------------------------------------------------------- display

def print_vocabulary(vocab: Vocabulary) -> None:
    print(f"  patch:   {vocab.patch}")
    print(f"  source:  {'rates page' if vocab.from_page else 'HARDCODED FALLBACK'}")
    print(f"  queues:  {vocab.queues}")
    print(f"  inputs:  {vocab.inputs}")
    print(f"  tiers:   {', '.join(vocab.tiers)}")
    print(f"  regions: {', '.join(vocab.regions)}")
    print(f"  maps:    {len(vocab.maps)}")


def print_snapshots(index: dict) -> None:
    if not index["snapshots"]:
        print("  no snapshots in data/ yet")
        return
    for entry in index["snapshots"]:
        combos = ", ".join(f"{c['queue']}/{c['input_method']}"
                           for c in entry.get("combinations", [])) or "(no scrape)"
        extras = []
        if "weights" in entry:
            extras.append("+weights")
        if "maps" in entry:
            extras.append(f"+{sum(len(v) for v in entry['maps'].values())} map files")
        marker = " <- latest" if entry["date"] == index["latest"] else ""
        patch = entry.get("patch") or "?"
        print(f"  {entry['date']}  patch {patch}  {combos}"
              f"{'  ' + ' '.join(extras) if extras else ''}{marker}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Scrape Overwatch hero rates")
    parser.add_argument(
        "--queue", choices=list(QUEUES),
        help="Queue to scrape: comp or qp. Default: both.",
    )
    parser.add_argument(
        "--input", choices=list(INPUT_METHODS), dest="input_method",
        help="Input method: mnk or controller. Default: both.",
    )
    parser.add_argument(
        "--maps", metavar="MAP",
        help="Map to scrape, or 'all' for one file per map. See --list-maps.",
    )
    parser.add_argument("--list-maps", action="store_true", help="List map slugs and exit")
    parser.add_argument(
        "--vocab", action="store_true",
        help="Print what the site currently offers (tiers, regions, queue codes) and exit",
    )
    parser.add_argument(
        "--date", metavar="YYYY-MM-DD",
        help="Snapshot to write into (default: today's date, UTC)",
    )
    parser.add_argument(
        "--list-snapshots", action="store_true",
        help="List the snapshots already in data/ and exit",
    )
    parser.add_argument(
        "--reindex", action="store_true",
        help="Rebuild data/index.json from what's on disk and exit. No fetching.",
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
        help="Write the scrape here instead of into data/, and leave the index alone. "
             "Debugging escape hatch; ignored when --maps all",
    )
    args = parser.parse_args()

    if args.list_snapshots or args.reindex:
        for line in migrate():
            print(f"  {line}")
        index = write_index()
        print_snapshots(index)
        warn_missing_weights(index)
        return

    date = args.date or today_utc()
    if not DATE_RE.match(date):
        parser.error(f"--date must look like YYYY-MM-DD, got {date!r}")

    queues = [args.queue] if args.queue else list(QUEUES)
    inputs = [args.input_method] if args.input_method else list(INPUT_METHODS)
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
    if args.out and args.maps and len(queues) * len(inputs) > 1:
        parser.error("--out with --maps needs a single --queue and --input, "
                     "otherwise each combination would overwrite the last")

    for line in migrate():
        print(f"  {line}")

    was = previous_patch(date)
    if was and vocab.patch and was != vocab.patch:
        print(f"Patch changed from {was} to {vocab.patch} since the last snapshot.\n")

    if args.maps:
        slugs = list(vocab.maps) if args.maps == "all" else [args.maps]
        print(f"Writing maps into {relative(snapshot_dir(date))}/maps/\n")
        for queue in queues:
            for input_method in inputs:
                for slug in slugs:
                    out = (Path(args.out) if args.out and args.maps != "all"
                           else map_out_path(date, queue, input_method, slug))
                    scrape_map(vocab, date, slug, queue, input_method, use_cache, out, args.force)
    else:
        out_path = Path(args.out) if args.out else snapshot_path(date)
        print(f"Writing snapshot {out_path if args.out else relative(out_path)}\n")

        fresh: dict[tuple[str, str], dict] = {}
        for queue in queues:
            for input_method in inputs:
                payload = scrape_combination(
                    vocab, date, queue, input_method, use_cache, args.force
                )
                if payload is not None:
                    fresh[(queue, input_method)] = payload

        if not fresh:
            print("Nothing written — every combination failed its audit.")
            sys.exit(1)

        path = write_snapshot(date, fresh, vocab.patch, Path(args.out) if args.out else None)
        total = sum(len(p["rows"]) for p in fresh.values())
        print(f"Wrote {total} rows in {len(fresh)} combination(s) to "
              f"{path if args.out else relative(path)}")

    if args.out:
        # --out is a debugging escape hatch; the index describes data/, not wherever
        # this went, so leave it alone for the map path too
        return

    if not args.maps:
        # the weights are derived from the rates in this very snapshot, so they
        # belong to this run: a scrape that stops short leaves the day looking
        # finished while index.json says it has no weights
        from overgraphs import parse  # local import: parse imports this module
        # parse finds snapshots through index.json, so today has to be listed
        # before it can be read; the index is rebuilt again below to add the weights
        write_index()
        print("\nSolving the rank weights...")
        try:
            print(f"  wrote {relative(parse.write_rank_weights(date))}")
        except Exception as err:
            # the snapshot is the irreplaceable half — keep it and complain loudly
            # rather than taking the run down and losing the day's rates
            print(f"  ! rank weights not solved: {err}")

    index = write_index()
    print(f"\ndata/index.json: {len(index['snapshots'])} snapshot(s), latest {index['latest']}")
    warn_missing_weights(index)


if __name__ == "__main__":
    main()
