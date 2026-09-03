import json
from pathlib import Path
from overgraphs import analyse

import pandas as pd

DATA_DIR = Path(__file__).parent.parent / "data"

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

# returns "comp_mnk" if no mode is specified, otherwise checks that the mode is valid
def resolve_mode(mode: str | None) -> str:

    if mode is None:
        return "comp_mnk"

    modes = {"comp_mnk", "comp_controller", "qp_mnk", "qp_controller"}
    if mode not in modes:
        raise ValueError(f"{mode!r} is not a valid mode. Valid modes are: {modes!r}")

    return mode

# loads the json snapshot into a dict 
def read_snapshot(mode: str | None = None, date: str | None = None) -> dict:

    mode = resolve_mode(mode)
    date = resolve_date(date)

    with open(DATA_DIR / date / f"{mode}.json") as f:
        snapshot = json.load(f)

    return snapshot

# converts that dict into a pd.DataFrame
def parse_snapshot(snapshot: dict) -> pd.DataFrame:
    data = pd.DataFrame(snapshot["rows"])
    data["role"] = data["hero"].map(snapshot["hero_roles"]) # adds in an extra column marking each hero's role 
    return data

# the function that the scripts can call
def load_snapshot(mode: str | None = None, date: str | None = None) -> pd.DataFrame:
    return parse_snapshot(read_snapshot(mode, date))

# not to be confused with analyse.rank_weights, which this function calls
def rank_weights(mode: str, date: str) -> None:

    snapshot = read_snapshot(mode, date)
    data = parse_snapshot(snapshot)
