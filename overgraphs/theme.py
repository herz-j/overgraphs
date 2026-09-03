TOKENS = {
    "surface": "#0a0c10",  "rule":   "#1e2531",  "grid":  "#1a1f28",
    "ink":     "#f4f6f8",  "muted":  "#7c8598",
    "tank":    "#3987e5",  "damage": "#d95926",  "support": "#199e70",
}

# register the fonts, push tokens into rcParams
def use() -> None:  pass

# turns the theme into a css chart
def to_css() -> str:
    body = "\n".join(f"  --{k}: {v};" for k, v in TOKENS.items())
    return f":root {{\n{body}\n}}\n"   