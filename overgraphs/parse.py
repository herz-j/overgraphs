import json
from pathlib import Path

import pandas as pd

DATA_DIR = Path(__file__).parent.parent / "data"
MODES = {'comp_mnk', 'comp_controller', 'qp_mnk', 'qp_controller'}

# fetches the path of the most recent snapshot if None is passed. If a specific date is passed, checks to make sure that it exists before returning it.
def resolve_date(date:str | None) -> str:

    with open(DATA_DIR / "index.json") as f:
        index = json.load(f)

    if date is None:
        return index["latest"]

    exists = [s["date"] for s in index["snapshots"]]
    if date not in exists:
        raise ValueError(f"No snapshot for {date!r}. Snapshots exist for: {exists}")

    return date

# loads the json snapshot into a dataframe 
def load_snapshot(mode: str | None = None, date: str | None = None) -> pd.DataFrame:

    if mode is not None and mode not in MODES:
        raise ValueError(f"{mode!r} is not a valid mode. Valid modes are: {MODES}")

    date = resolve_date(date)

    file = "comp_mnk.json" if mode is None else f"{mode}.json"

    with open(DATA_DIR / date / file) as f:
        snapshot = json.load(f)

    df = pd.DataFrame(snapshot["rows"])
    df["role"] = df["hero"].map(snapshot["hero_roles"]) # adds in an extra column marking each hero's role
    return df