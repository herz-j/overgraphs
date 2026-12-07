"""Record what the Python produces, so the TypeScript port can be checked against it.

Temporary: this goes when overgraphs/ does (migration step 5, see CLAUDE.md).

For each chosen snapshot it writes tests/reference/<date>.json holding exactly
what the site is built from today:

    rates     what site/build.py's rates() shipped: rows + region "all" + fear factor
    overview  what its overviews() shipped: both ledger tabs (copied in below,
              since site/build.py itself is gone)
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

from overgraphs import analyse, constants, draw, parse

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


# ---- from site/build.py, verbatim -------------------------------------------

# The order the ledger reads down its spine. Quickplay has no bans, so
# draw.overview() simply leaves those two out and the page draws two rows.
LEDGER_RATES = ("winrate", "pickrate", "banrate", "fear_factor")

SLICE_KEYS = ("queue", "input_method", "region", "tier")


def _end(cell: pd.Series, rate: str) -> dict:
    """One end of one row: what holds the extreme, and the value.

    Only the rate the row is about — a hero's other rates are not the question
    the box is answering. Rounded here because floats being floats, an
    average-of-regions value can arrive as 53.400000000000006.
    """
    end = {"value": round(float(cell[rate]), 1)}
    if "hero_id" in cell.index:
        end["hero_id"] = cell["hero_id"]          # overview: a hero holds it
    else:
        end["slice"] = {k: cell[k] for k in SLICE_KEYS}   # hero_overview: a slice does
    return end


def ledger(frame: pd.DataFrame) -> list[dict]:
    """draw.overview()'s wide frame, as the rows the page draws.

    The frame is one column per extreme; the page wants one row per rate with
    both ends on it, because that pairing is the whole point of the layout.
    """
    rows = []
    for rate in LEDGER_RATES:
        low, high = f"min_{rate}", f"max_{rate}"
        if high not in frame.columns:
            continue
        rows.append({
            "rate": rate,
            "low": _end(frame[low], rate),
            "high": _end(frame[high], rate),
        })
    return rows


def overviews(frame: pd.DataFrame, heroes: dict) -> dict:
    """Both overview tabs, worked out in pandas at build time.

    Every slice the controls can reach is precomputed — so the page looks up an
    answer rather than working one out. The alternative was a JavaScript argmax
    over the shipped rows, which would be a second implementation of
    draw.overview() and free to disagree with it.

    Role is the fifth thing that scopes a slice, and "all" here means no role
    filter rather than a fourth role — draw.overview() takes None for that, the
    same way every other shape_data filter does.
    """
    slices = {}
    for queue in constants.QUEUES:
        tiers = ("all", *constants.RANKS) if queue == "comp" else ("all",)
        for input_method in constants.INPUT_METHODS:
            for region in (*constants.REGIONS, "all"):
                for tier in tiers:
                    for role in ("all", *constants.ROLES):
                        key = "|".join((queue, input_method, region, tier, role))
                        slices[key] = ledger(draw.overview(
                            frame, queue, input_method, region, tier,
                            None if role == "all" else role,
                        ))

    return {
        "slices": slices,
        "heroes": {h: ledger(draw.hero_overview(frame, h)) for h in heroes},
    }

# ------------------------------------------------------------------------------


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
        return overviews(frame, heroes)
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
