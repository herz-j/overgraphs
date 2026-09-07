"""Assemble the static site into _site/.

The point of this script is that nothing about the site is typed twice. Colours
come out of theme.py, the vocabulary (what ranks exist, what they are called,
what order they go in) comes out of constants.py, and the data is the same JSON
the scraper writes. Copying any of it by hand into a .js file would mean it
could drift, and drift here is silent.

    python site/build.py            -> builds into _site/
    python site/build.py --serve    -> builds, then serves it on :8000
"""

import argparse
import http.server
import json
import shutil
import socketserver
from pathlib import Path

import pandas as pd

from overgraphs import analyse, constants, draw, parse, theme

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
OUT = ROOT / "_site"

# Which font files to ship. theme.FACES is the list of faces the generated
# stylesheet declares @font-face rules for, so taking it straight from there is
# what guarantees every rule has a file behind it and no file is shipped that
# nothing asks for.
FONTS = [rel for _, _, rel in theme.FACES]


def vocabulary() -> dict:
    """constants.py, as JSON the page can read.

    Order matters and is the whole reason this is generated: JavaScript sorts
    alphabetically too, so bronze/diamond/gold would come out just as scrambled
    as it does in pandas.
    """
    return {
        "roles": list(constants.ROLES),
        "regions": list(constants.REGIONS),
        "ranks": list(constants.RANKS),
        "queues": list(constants.QUEUES),
        "inputs": list(constants.INPUT_METHODS),
        "display": {
            "role": constants.ROLE_DISPLAY,
            "region": constants.REGION_DISPLAY,
            "tier": constants.TIER_DISPLAY,
            "queue": constants.QUEUE_DISPLAY,
            "input": constants.INPUT_METHOD_DISPLAY,
        },
    }


def rates() -> dict:
    """The table the page reads, shaped by overgraphs/analyse.py.

    Everything derived is worked out here, in pandas, by the same functions the
    matplotlib charts use — averaging the regions. The browser only *selects*
    rows; it does no arithmetic of its own. So there is one implementation of
    "average the three regions" in this project, not a Python one and a
    JavaScript one that have to be kept in step.
    """
    snapshot = parse.read_snapshot()
    frame = parse.parse_snapshot(snapshot)

    # shape_data(region="all") with nothing else set returns the region-averaged
    # rows for every queue/input/rank at once, already labelled region="all".
    combined = pd.concat(
        [frame, analyse.shape_data(frame, region="all")], ignore_index=True
    )
    # presence doesn't currently earn its place on the site — it's almost
    # always just a repeat of a high pick or ban rate — but it may feed other
    # calculations later, so this stays commented rather than deleted.
    # combined = analyse.add_presence_column(combined)

    # Fear factor ranks each slice on its own — the groupby inside
    # add_fear_factor_column is what makes it safe to hand the whole combined
    # table rather than one slice at a time. Quickplay comes back null of its
    # own accord, because it has no ban rates to rank.
    combined = analyse.add_fear_factor_column(combined)

    key = ["queue", "input_method", "region", "tier", "hero_id"]
    if combined.duplicated(key).any():
        raise ValueError("shaped rows are not unique on (queue, input, region, tier, hero)")

    return {
        "snapshot": snapshot["snapshot"],
        "patch": snapshot["patch"],
        "fetched_at": snapshot["fetched_at"],
        "heroes": snapshot["heroes"],
        # to_json rather than to_dict: it turns NaN into null, which is what a
        # missing rate has to look like to the page.
        "rows": json.loads(combined.to_json(orient="records")),
    }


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


def build() -> Path:
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)

    # the hand-written half: markup, styles, scripts, and the cache rules
    # Cloudflare reads off the root of the deploy
    for name in ("index.html", "_headers", "css", "js"):
        source = SITE / name
        target = OUT / name
        shutil.copytree(source, target) if source.is_dir() else shutil.copy2(source, target)

    # the generated half
    (OUT / "css" / "tokens.css").write_text(theme.to_css(font_base="../fonts"), "utf-8")
    (OUT / "vocab.json").write_text(json.dumps(vocabulary(), indent=2), "utf-8")

    # The whole shaped table, small enough to hand the browser in one go, so
    # changing a dropdown is a re-filter rather than a round trip.
    table = rates()
    (OUT / "rates.json").write_text(json.dumps(table, separators=(",", ":")), "utf-8")
    print(f"  rates.json — {len(table['rows'])} rows, "
          f"{len(table['heroes'])} heroes, patch {table['patch']}")

    # The two overview tabs. parse_snapshot() rather than the `combined` frame
    # rates() built, because draw.overview() does its own shaping — including
    # the region averaging — and handing it rows that already contain
    # region="all" would average the average back in.
    frame = parse.parse_snapshot(parse.read_snapshot())
    # hero_overview() trims to one hero, and a hero cannot be ranked against
    # themselves — fear factor only exists relative to the other 52 — so the
    # column has to be on the frame before it is handed over. draw.overview()
    # is the other way round: it shapes first, so it adds the column itself.
    frame = analyse.add_fear_factor_column(frame)
    boxes = overviews(frame, table["heroes"])
    (OUT / "overview.json").write_text(json.dumps(boxes, separators=(",", ":")), "utf-8")
    print(f"  overview.json — {len(boxes['slices'])} slices, "
          f"{len(boxes['heroes'])} heroes")

    (OUT / "fonts").mkdir()
    for rel in FONTS:
        target = OUT / "fonts" / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / "fonts" / rel, target)

    # Pages runs Jekyll otherwise, which strips files it thinks are private
    (OUT / ".nojekyll").touch()

    size = sum(f.stat().st_size for f in OUT.rglob("*") if f.is_file())
    print(f"built {OUT.relative_to(ROOT)}/ — {size / 1_000_000:.1f} MB")
    return OUT


def serve(port: int = 8000) -> None:
    handler = lambda *a, **k: http.server.SimpleHTTPRequestHandler(*a, directory=str(OUT), **k)
    with socketserver.TCPServer(("", port), handler) as httpd:
        print(f"serving http://localhost:{port} — ctrl-c to stop")
        httpd.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serve", action="store_true", help="serve the build on :8000")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    build()
    if args.serve:
        serve(args.port)
