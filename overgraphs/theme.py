TOKENS = {
    "surface": "#0a0c10",  "rule":   "#1e2531",  "grid":  "#1a1f28",
    "ink":     "#f4f6f8",  "muted":  "#7c8598",
    "tank":    "#3987e5",  "damage": "#d95926",  "support": "#199e70",
}

def use() -> None:  pass     # register the vendored fonts, push tokens into rcParams
def to_css() -> str: return 'placeholder'   # the same tokens as CSS custom properties