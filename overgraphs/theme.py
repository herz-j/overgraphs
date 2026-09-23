"""Presentation: the one place colour and type are decided.

Everything here exists twice — once as a matplotlib PNG for posting, once as a
web page. If the two read their colours from different files they drift, and the
drift is invisible until someone puts the image next to the site. So this module
holds the values, and *renders* them into whichever medium is asking:

    theme.use()      -> pushes the tokens into matplotlib's rcParams
    theme.to_css()   -> writes the same tokens out as CSS custom properties

Nothing else should contain a hex code.
"""

from pathlib import Path

import matplotlib as mpl
from matplotlib import font_manager
from matplotlib.font_manager import FontProperties

from overgraphs import constants

# --------------------------------------------------------------------------
# Type
# --------------------------------------------------------------------------
# The fonts are committed to the repo rather than installed, because a GitHub
# Actions runner has none of them and matplotlib does not complain when a
# family is missing — it prints "findfont: Font family 'Iosevka' not found." to
# stderr, raises nothing, and silently renders in DejaVu Sans. A build that
# looks successful and quietly ships the wrong typeface is the failure mode this
# guards against, which is why register_fonts() raises instead of warning.

FONT_DIR = Path(__file__).parent.parent / "fonts"

# Three roles, and each one is a job rather than a place on the page — ask
# "is this a number, a sentence, or a sign?" and the answer picks the family.
TITLE = "Orbitron"          # the wordmark and section headings
DISPLAY = "Iosevka Aile"    # body, hero names, controls
MONO = "Iosevka"            # numbers, eyebrows, axis labels

# Which file is which. This is a table rather than something worked out from
# the filenames, because the two previous attempts at inferring it both had a
# silent wrong answer waiting in them: the family cannot be read off the
# directory (Orbitron and Iosevka_Aile have no folder in common to key on), and
# it cannot be read off the font's own family name either — Iosevka ships
# "Iosevka Medium" and "Iosevka Semibold" as *family* names, so a weight lookup
# that trusted them would treat one family as three. Spelling it out is duller
# and cannot drift into being wrong.
#
# Only the weights the stylesheet actually declares. Adding a weight here is
# the whole change — register_fonts() and to_css() both read this and nothing
# else, so the CSS and the PNGs cannot end up disagreeing about what exists.
FACES = (
    (TITLE,   700, "Orbitron/Orbitron-Bold.ttf"),
    (TITLE,   900, "Orbitron/Orbitron-Black.ttf"),
    (DISPLAY, 400, "Iosevka_Aile/IosevkaAile-Regular.ttf"),
    (DISPLAY, 500, "Iosevka_Aile/IosevkaAile-Medium.ttf"),
    (DISPLAY, 600, "Iosevka_Aile/IosevkaAile-SemiBold.ttf"),
    (MONO,    400, "Iosevka/Iosevka-Regular.ttf"),
    (MONO,    500, "Iosevka/Iosevka-Medium.ttf"),
    (MONO,    600, "Iosevka/Iosevka-SemiBold.ttf"),
)

FAMILIES = (TITLE, DISPLAY, MONO)

# There is no 700 anywhere above, because nothing asks for one: the only bold
# on the page is `.notes strong`, which is deliberately 500. Wanting a real
# bold later means adding the line here and dropping the file in — until then
# a <strong> outside .notes gets a synthesised bold, which looks wrong in Aile.
#
# The vendored Iosevka files are not the ones the project ships. Two changes
# were made to the upstream TTFs and both are load-bearing:
#
#   Subset to Latin. Iosevka covers most of Unicode at 10 MB a weight; cut to
#   the glyphs the site and the hero names need (Lúcio and Torbjörn are the
#   only interesting ones) it is about 65 KB. If a hero ever arrives with a
#   character outside Latin, this is the thing that broke.
#
#   OVERLAP_SIMPLE cleared from the glyph flags. Iosevka sets it; Chromium's
#   font sanitiser rejects the whole file over it ("Bad glyph flag ... bit 6
#   must be set to zero"), and a rejected @font-face is not an error the page
#   reports — it just quietly falls back to Helvetica, which is how this was
#   nearly missed. The flag only tells a rasteriser that contours may overlap.

# Fallbacks, for the web only. matplotlib gets the real files or an exception.
FALLBACK = {
    TITLE: ("Impact", "Haettenschweiler", "sans-serif"),
    DISPLAY: ("Helvetica Neue", "Arial", "sans-serif"),
    MONO: ("SFMono-Regular", "Menlo", "Consolas", "monospace"),
}

# --------------------------------------------------------------------------
# Colour
# --------------------------------------------------------------------------
# "Broadcast" — esports telemetry. Both themes ship: dark is what the site
# opens in, light is what a chart bound for Reddit is exported in, because a
# near-black picture in a feed gets scrolled past.
#
# The grounds and the text below are checked for both. The *game* colours —
# rank, region, role — are not: they were chosen against `surface` when there
# was only one surface, and on a light ground most of them collapse. Gold on
# #fbfbfa is 1.25:1. Fixing that is its own job; see the light-palette note
# further down.
#
# Every value below has been checked, not eyeballed. The three role colours
# clear a colourblind separation of 8 (OKLab dE x100, worst of protanopia and
# deuteranopia) on every pair, which matters more than usual here because the
# audience skews toward the ~1-in-12 affected. Text tokens clear WCAG 4.5:1 on
# `surface`; `line` clears 3:1 because control borders are held to that.

THEMES = {
    "dark": {
        # grounds
        "surface": "#0a0c10",   # the page, and the plot area
        "raised":  "#171d29",   # tooltips, chips — one visible step up
        # lines
        "rule":    "#1e2531",   # decorative hairlines
        "grid":    "#1a1f28",   # chart gridlines, deliberately recessive
        "line":    "#5e697d",   # borders of things you can click (3.5:1)
        # text
        "ink":     "#f4f6f8",   # primary
        "dim":     "#b9c1cf",   # secondary
        "muted":   "#7c8598",   # axis labels, captions (5.3:1)
        # roles
        "tank":    "#3987e5",
        "damage":  "#d95926",
        "support": "#199e70",
        # the one non-hex token: what a tooltip casts. It lives here rather
        # than in site.css because it is a colour, and site.css is not allowed
        # to hold one. A shadow on a dark ground is a hole; on a light one it
        # is a smudge, so the two themes are not the same value at a different
        # opacity.
        "shadow":  "rgb(0 0 0 / 0.5)",
    },
    "light": {
        # The page is an off-white and the raised things are pure white, which
        # is the opposite way round from dark but the same idea: `raised` is
        # one visible step away from the page. It has to be spent deliberately.
        # The first light theme had #fbfbfa over #ffffff — a step of 1.035,
        # against dark's 1.16 — and at that distance a hero chip, a hover band
        # and the lit half of the theme switch were all simply not there.
        "surface": "#eeedea",   # step to `raised` is 1.17, matching dark's 1.16
        "raised":  "#ffffff",
        # Both hairlines are set to the ratio dark holds against its own
        # surface rather than to a value that looked right, because darkening
        # `surface` is what put the old pair (1.09 and 1.01) out of sight.
        "rule":    "#d4d4d3",   # 1.27 on surface, as dark's 1.27
        "grid":    "#dbdbda",   # 1.18 on surface, as dark's 1.18
        "line":    "#767e8c",   # 3.5:1 — control borders are held to 3:1
        "ink":     "#12151b",
        "dim":     "#3f4653",
        "muted":   "#5f6675",
        "tank":    "#2a78d6",
        "damage":  "#eb6834",
        "support": "#1baf7a",
        "shadow":  "rgb(18 21 27 / 0.14)",
    },
}

ACTIVE = "dark"

# Rank and region colours, which sit outside THEMES because unlike the role
# colours they do not have a light and a dark variant — these come from the
# game, and Bronze is Bronze on any background.
#
# They started as the official values and were nudged, because three pairs were
# too close to survive being a chart key: emerald and master were 5.8 degrees
# apart in hue with the same lightness and chroma, platinum and diamond were the
# *same* hue and differed only in chroma, and grandmaster and Americas were the
# identical hex. Each colour was then moved as little as possible — not as much
# as possible — to clear a separation of 10 within a family and 7 across the two,
# worst of normal, protanopia and deuteranopia, while holding 4.5:1 on both
# `surface` and `raised`. Bronze needed nothing and so kept its official value.
#
# The nudges are bounded by what still reads as the thing named: silver stays
# unsaturated because a silver with a hue is not silver, platinum stays low in
# chroma because "pale metallic blue-grey" is a claim about chroma rather than
# hue, and emerald took the bluer half of the green split because the gemstone
# genuinely is a bluish green. Master absorbed the rest and is the one that
# drifted most in character.

RANK_COLOURS = {
    "dark": {
        "bronze":      "#ce7f21",   # official #cd7f32 — the smallest move of the set
        "silver":      "#caccc4",
        "gold":        "#fce42f",
        "platinum":    "#d2efff",   # official #a5c9d3 — lifted well clear of silver
        "emerald":     "#52bd86",
        "diamond":     "#4cc3f7",
        "master":      "#82ce43",   # official #5eca69 — the yellower half of the split
        "grandmaster": "#9b66f5",
    },
    "light": {
        "bronze":      "LIGHT_bronze",
        "silver":      "LIGHT_silver",
        "gold":        "LIGHT_gold",
        "platinum":    "LIGHT_platinum",
        "emerald":     "LIGHT_emerald",
        "diamond":     "LIGHT_diamond",
        "master":      "LIGHT_master",
        "grandmaster": "LIGHT_grandmaster",
    },
}

REGION_COLOURS = {
    "dark": {
        "americas": "#ac68cc",
        "asia":     "#e15362",
        "europe":   "#0fc0b9",
    },
    "light": {
        "americas": "LIGHT_americas",
        "asia":     "LIGHT_asia",
        "europe":   "LIGHT_europe",
    },
}

# --------------------------------------------------------------------------
# Unfinished: the light palette
# --------------------------------------------------------------------------
# "Bronze is Bronze on any background" is the assumption the two tables above
# are built on, and shipping a light theme is what breaks it. It was true while
# there was one surface to check against. Measured against #fbfbfa instead of
# #0a0c10, contrast on the same eight values:
#
#     bronze       3.04      silver     1.57      gold     1.25
#     platinum     1.16      emerald    2.26      diamond  1.94
#     master       1.87      grandmaster 3.61
#
#     americas     3.62      asia       3.61      europe   2.19
#
# Platinum at 1.16 is not a pale chip, it is a blank one — go to Hero Overview
# in light mode and the word PLATINUM is not there. The reason is not that the
# colours are bad: it is that lightness has to flip. A colour readable on
# near-black is light, and a light colour on near-white is nothing. Every value
# above is doing exactly what it was chosen to do.
#
# Two grounds make it worse than eight bad numbers. `surface` and `raised` are
# #fbfbfa and #ffffff — a step of 1.035, against dark's 1.16 — so a hero chip
# and a hover band both disappear, and `line` is 2.51 where the dark theme
# deliberately holds control borders at 3:1.
#
# So there are three jobs here and they are one job, because the constraints
# fight each other and solving them one at a time gives back the collisions the
# original nudging removed:
#
#   1. a light-ground rank set and region set, holding 4.5:1 on both light
#      grounds, while keeping the separations the comment above bought — 10
#      within a family, 7 across the two, worst of normal, protanopia and
#      deuteranopia
#   2. a `raised` that is a visible step from `surface` rather than 1.035
#   3. `line` back over 3:1
#
# And one decision before any of it: whether these stay one table or become
# two. Two tables is the honest answer to "Bronze is Bronze" being false, and
# it is also two things to keep in step. The charts do not care — rank_colours()
# is the only way in, and it can take a theme argument the way role_colours()
# already does.
#
# Nothing on the site reads a rank or region colour except the Hero Overview
# chips and the rank-curve key, so the blast radius is small and the work is
# measurable: a script that prints the table above for a candidate set is the
# whole of the feedback loop.


def _check(table: dict[str, str], expected: tuple[str, ...], what: str) -> None:
    """Fail loudly if a colour table and constants.py have drifted apart.

    A rank with no colour would otherwise reach the browser as a `var()` naming
    a custom property that does not exist, which CSS resolves to nothing at all
    and reports nowhere — the same silent-wrong-output failure register_fonts()
    exists to prevent, so it gets the same treatment.
    """
    if set(table) != set(THEMES):
        raise ValueError(
            f"{what} covers themes {sorted(table)}, but THEMES has "
            f"{sorted(THEMES)} — a theme with no game colours would render "
            f"every rank chip as an empty var()."
        )
    for theme, values in table.items():
        missing = [k for k in expected if k not in values]
        extra = [k for k in values if k not in expected]
        if missing or extra:
            raise ValueError(
                f"{what}[{theme!r}] does not match constants.py — "
                f"missing {missing or 'nothing'}, unexpected {extra or 'nothing'}"
            )


_check(RANK_COLOURS, constants.RANKS, "RANK_COLOURS")
_check(REGION_COLOURS, constants.REGIONS, "REGION_COLOURS")


def tokens(theme: str = ACTIVE) -> dict[str, str]:
    """The colour table for a theme. Raises on an unknown name."""
    if theme not in THEMES:
        raise ValueError(f"No theme {theme!r}. Themes: {', '.join(THEMES)}")
    return dict(THEMES[theme])


def role_colours(theme: str = ACTIVE) -> dict[str, str]:
    """Role -> hex, in constants.ROLES order so charts stay consistent."""
    t = tokens(theme)
    return {role: t[role] for role in constants.ROLES}


def rank_colours(theme: str = ACTIVE) -> dict[str, str]:
    """Rank -> hex, in competitive order rather than alphabetical.

    Takes a theme, the same as role_colours(). It did not use to: these came
    from the game and the belief was that Bronze is Bronze on any background.
    Shipping a light theme is what proved that false — see the note above the
    tables.

    The order is the point — hand this straight to a chart and bronze through
    grandmaster comes out in the order a player expects.
    """
    if theme not in RANK_COLOURS:
        raise ValueError(f"No theme {theme!r}. Themes: {', '.join(RANK_COLOURS)}")
    return {rank: RANK_COLOURS[theme][rank] for rank in constants.RANKS}


def region_colours(theme: str = ACTIVE) -> dict[str, str]:
    """Region -> hex, in constants.REGIONS order."""
    if theme not in REGION_COLOURS:
        raise ValueError(f"No theme {theme!r}. Themes: {', '.join(REGION_COLOURS)}")
    return {region: REGION_COLOURS[theme][region] for region in constants.REGIONS}


def css_variables(theme: str = ACTIVE) -> dict[str, str]:
    """Every custom property a theme defines: the tokens plus the game colours.

    The game colours are prefixed, so --rank-master and --region-europe cannot
    collide with each other or with a token name; the site builds these names
    from the value in the data rather than looking them up, so the prefix is
    the namespace.
    """
    out = dict(tokens(theme))
    out |= {f"rank-{k}": v for k, v in rank_colours(theme).items()}
    out |= {f"region-{k}": v for k, v in region_colours(theme).items()}
    return out


# --------------------------------------------------------------------------
# matplotlib
# --------------------------------------------------------------------------

def register_fonts() -> None:
    """Make the vendored fonts findable by matplotlib. Safe to call repeatedly."""
    known = {entry.fname for entry in font_manager.fontManager.ttflist}
    for _, _, rel in FACES:
        path = FONT_DIR / rel
        if not path.exists():
            raise FileNotFoundError(
                f"Missing vendored font {path}. The fonts live in the repo on "
                f"purpose — see the note at the top of this module."
            )
        if str(path) not in known:
            font_manager.fontManager.addfont(str(path))

    # addfont() failing quietly is the exact thing this module exists to
    # prevent, so confirm every family actually resolves before returning.
    registered = {entry.name for entry in font_manager.fontManager.ttflist}
    missing = [family for family in FAMILIES if family not in registered]
    if missing:
        raise RuntimeError(
            f"Registered the font files but matplotlib still cannot see "
            f"{', '.join(missing)}. Charts would render in DejaVu Sans."
        )


def use(theme: str = ACTIVE) -> None:
    """Register the fonts and push the theme into matplotlib's defaults."""
    register_fonts()
    t = tokens(theme)

    mpl.rcParams.update({
        # grounds — the figure and the plot area are the same colour, so a
        # chart reads as one object rather than a panel inside a frame
        "figure.facecolor": t["surface"],
        "axes.facecolor": t["surface"],
        "savefig.facecolor": t["surface"],
        "savefig.edgecolor": t["surface"],

        # type
        "font.family": "sans-serif",
        "font.sans-serif": [DISPLAY, *FALLBACK[DISPLAY]],
        "font.monospace": [MONO, *FALLBACK[MONO]],
        "font.size": 11,

        # text colour, by rank of importance
        "text.color": t["ink"],
        "axes.titlecolor": t["ink"],
        "axes.labelcolor": t["dim"],
        "xtick.labelcolor": t["muted"],
        "ytick.labelcolor": t["muted"],

        # titles sit left, where the eye starts
        "axes.titlelocation": "left",
        "axes.titlesize": 15,
        "axes.titleweight": "semibold",
        "axes.titlepad": 14,
        "axes.labelsize": 10,
        "axes.labelpad": 8,

        # chrome: hairlines, and only the two spines that carry meaning
        "axes.edgecolor": t["rule"],
        "axes.linewidth": 0.8,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "xtick.color": t["rule"],
        "ytick.color": t["rule"],
        "xtick.labelsize": 9,
        "ytick.labelsize": 9,
        "xtick.major.width": 0.8,
        "ytick.major.width": 0.8,
        "xtick.major.size": 4,
        "ytick.major.size": 4,

        # grid: solid, never dashed — a dashed grid reads as a threshold line
        "axes.grid": True,
        "axes.axisbelow": True,
        "grid.color": t["grid"],
        "grid.linewidth": 0.8,
        "grid.linestyle": "-",

        # marks
        "axes.prop_cycle": mpl.cycler(color=list(role_colours(theme).values())),
        "lines.linewidth": 2.0,
        "lines.solid_capstyle": "round",
        "lines.solid_joinstyle": "round",
        "lines.markersize": 7,

        "legend.frameon": False,
        "legend.labelcolor": t["dim"],
        "legend.fontsize": 10,

        "figure.dpi": 110,
        "savefig.dpi": 200,      # Reddit downscales; give it pixels to work with
    })


def mono(size: float = 9, weight: str = "regular") -> FontProperties:
    """Font for numbers and axis labels.

    matplotlib has no rcParam for "tick labels in the mono family", so anything
    that should be mono has to be told so at draw time:

        ax.set_xticklabels(labels, fontproperties=theme.mono())
    """
    register_fonts()
    return FontProperties(family=MONO, size=size, weight=weight)


def title(size: float = 15, weight: int = 700) -> FontProperties:
    """Font for chart titles, matching the section headings on the site.

    Same reason as mono(): rcParams has slots for a sans and a mono family and
    nothing else, so the third family has to be asked for at draw time.

        ax.set_title("Win rate by rank", fontproperties=theme.title())

    Orbitron is all-caps by temperament rather than by construction — it has
    lowercase, it just looks wrong in it. Uppercase the string yourself.
    """
    register_fonts()
    return FontProperties(family=TITLE, size=size, weight=weight)


def mono_ticks(ax) -> None:
    """Put both axes' tick labels into the mono family."""
    prop = mono(size=mpl.rcParams["xtick.labelsize"])
    for label in ax.get_xticklabels() + ax.get_yticklabels():
        label.set_fontproperties(prop)


# --------------------------------------------------------------------------
# CSS
# --------------------------------------------------------------------------

def _stack(family: str) -> str:
    parts = [family, *FALLBACK[family]]
    return ", ".join(f'"{p}"' if " " in p else p for p in parts)


def _block(selector: str, theme: str, indent: str = "  ") -> str:
    body = "\n".join(f"{indent}--{k}: {v};" for k, v in css_variables(theme).items())
    return f"{selector} {{\n{body}\n}}\n"


def to_css(font_base: str | None = None) -> str:
    """The same tokens as a stylesheet.

    `font_base` is the URL path the site serves the vendored fonts from — pass
    it and the @font-face rules come out too, so the page and the PNGs are
    guaranteed to be using the same files.
    """
    out = ["/* Generated by overgraphs/theme.py — do not edit by hand. */\n"]

    if font_base is not None:
        base = font_base.rstrip("/")
        for family, weight, rel in FACES:
            out.append(
                f"@font-face {{\n"
                f'  font-family: "{family}";\n'
                f"  font-weight: {weight};\n"
                f"  font-style: normal;\n"
                f"  font-display: swap;\n"
                f'  src: url("{base}/{rel}") format("truetype");\n'
                f"}}\n"
            )

    # :root is the default theme plus the type, which no theme varies. The
    # rank and region colours used to live here too, on the grounds that they
    # were the same everywhere; they are now per-theme and have moved down into
    # the blocks below with everything else.
    root = _block(":root", ACTIVE)
    fonts = (f"  --font-title: {_stack(TITLE)};\n"
             f"  --font-display: {_stack(DISPLAY)};\n"
             f"  --font-mono: {_stack(MONO)};\n")
    out.append(root.rstrip("}\n") + "\n" + fonts + "}\n")

    # Every theme gets a block, including the active one, even though :root
    # already carries its values. The reason is the export: the PNG is a copy
    # of the card wrapped in an <svg>, and inside that svg the `:root` is the
    # <svg> element rather than the page's <html>. So the exported fragment
    # cannot inherit the theme — it has to state it, and it can only state a
    # theme that has a selector to name. Without a "dark" block, asking for
    # dark explicitly would silently get whatever ACTIVE happened to be.
    for name in THEMES:
        out.append(_block(f'[data-theme="{name}"]', name))

    return "\n".join(out)


if __name__ == "__main__":
    print(to_css(font_base="fonts"))
