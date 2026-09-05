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

from overgraphs import constants, theme

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
OUT = ROOT / "_site"

# Only the weights the stylesheet actually declares — no sense shipping 108
# font files to serve six of them.
FONTS = [
    "Archivo/static/Archivo-Regular.ttf",
    "Archivo/static/Archivo-Medium.ttf",
    "Archivo/static/Archivo-SemiBold.ttf",
    "Archivo/static/Archivo-Bold.ttf",
    "IBM_Plex_Mono/IBMPlexMono-Regular.ttf",
    "IBM_Plex_Mono/IBMPlexMono-Medium.ttf",
    "IBM_Plex_Mono/IBMPlexMono-SemiBold.ttf",
]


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


def build() -> Path:
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)

    # the hand-written half: markup, styles, scripts
    for name in ("index.html", "css", "js"):
        source = SITE / name
        target = OUT / name
        shutil.copytree(source, target) if source.is_dir() else shutil.copy2(source, target)

    # the generated half
    (OUT / "css" / "tokens.css").write_text(theme.to_css(font_base="../fonts"), "utf-8")
    (OUT / "vocab.json").write_text(json.dumps(vocabulary(), indent=2), "utf-8")

    # the data, exactly as the scraper wrote it — the whole set is small enough
    # to hand the browser and filter in memory, so there is no per-view export
    shutil.copytree(ROOT / "data", OUT / "data")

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
