"""Record what the Python produces, so the TypeScript port can be checked against it.

Temporary: this goes when overgraphs/ does (migration step 5, see CLAUDE.md).

For each chosen snapshot it writes tests/reference/<date>.json holding exactly
what the site is built from today:

    rates     site/build.py rates(): rows + region "all" + fear factor
    overview  site/build.py overviews(): both ledger tabs
    weights   analyse.generate_rank_weights() for every comp input x region

    uv run python scripts/reference.py              -> the dates in KEEP
    uv run python scripts/reference.py 2026-12-07   -> just those

Gzipped, because each is ~1 MB of JSON and ~70 kB compressed.
"""

import gzip
import json
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "site"))

import build  # site/build.py
from overgraphs import analyse, constants, parse

OUT = ROOT / "tests" / "reference"

# Chosen to cover what is unusual in the data, not a sample of ordinary days.
# Recording all ~95 snapshots would add ~90 MB to the repo for no extra coverage.
KEEP = {
    "2026-08-30": "the first snapshot",
    "2026-09-01": "partial: comp + mnk only, so most overview slices are empty",
    "2026-09-10": "missing rates, one rank-weight solve refused",
    "2026-10-07": "patch day: a new hero, 78 missing comp rates, two refused solves",
    "2026-11-05": "missing rates, one refused solve",
    "2026-12-07": "an ordinary recent day",
}


def rates(date: str) -> dict:
    snapshot = parse.read_snapshot(date)
    frame = parse.parse_snapshot(snapshot)
    combined = pd.concat([frame, analyse.shape_data(frame, region="all")], ignore_index=True)
    combined = analyse.add_fear_factor_column(combined)
    return {
        "snapshot": snapshot["snapshot"],
        "patch": snapshot["patch"],
        "fetched_at": snapshot["fetched_at"],
        "heroes": snapshot["heroes"],
        "rows": json.loads(combined.to_json(orient="records")),
    }


def overview(date: str, heroes: dict) -> dict | None:
    """None where the Python crashes: draw.overview() calls idxmax on slices
    with no rows, which a partial snapshot (2026-09-01) has. The live build
    only ever reads the latest snapshot, so production has never hit this; the
    TS port has to decide what an empty slice shows."""
    frame = analyse.add_fear_factor_column(parse.fetch_snapshot(date))
    try:
        return build.overviews(frame, heroes)
    except ValueError:
        return None


def weights(date: str) -> dict:
    """Only the combinations the snapshot has, as parse.write_rank_weights() does."""
    frame = parse.fetch_snapshot(date)
    present = set(frame.loc[frame["queue"] == "comp", "input_method"])
    out = {}
    for input_method in (m for m in constants.INPUT_METHODS if m in present):
        for region in constants.REGIONS:
            w, fit = analyse.generate_rank_weights(frame, "comp", input_method, region)
            out[f"{input_method}|{region}"] = {
                "weights": None if w is None else w.to_dict(),
                "fit": fit,
            }
    return out


def record(date: str) -> Path:
    r = rates(date)
    payload = {
        "date": date,
        "rates": r,
        "overview": overview(date, r["heroes"]),
        "weights": weights(date),
    }
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"{date}.json.gz"
    path.write_bytes(gzip.compress(json.dumps(payload, separators=(",", ":")).encode(), mtime=0))
    return path


if __name__ == "__main__":
    dates = sys.argv[1:]
    dates = dates or list(KEEP)
    for d in dates:
        p = record(d)
        print(f"{d}  {p.stat().st_size / 1000:.0f} kB")
