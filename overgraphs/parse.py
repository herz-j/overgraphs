import json, os
from pathlib import Path
from datetime import datetime, timezone
from overgraphs import analyse, constants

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

# returns "comp_mnk" if no dataset is specified, otherwise checks that the dataset is valid
def resolve_dataset(dataset: str | None) -> str:

    if dataset is None:
        return "comp_mnk"

    if dataset not in constants.DATASETS:
        raise ValueError(f"{dataset!r} is not a valid dataset. Valid datasets are: {constants.DATASETS!r}")

    return dataset

# loads the json snapshot into a dict 
def read_snapshot(dataset: str | None = None, date: str | None = None) -> dict:

    dataset = resolve_dataset(dataset)
    date = resolve_date(date)

    with open(DATA_DIR / date / f"{dataset}.json") as f:
        snapshot = json.load(f)

    return snapshot

# converts that dict into a pd.DataFrame
def parse_snapshot(snapshot: dict) -> pd.DataFrame:
    data = pd.DataFrame(snapshot["rows"])
    data["role"] = data["hero"].map(snapshot["hero_roles"]) # adds in an extra column marking each hero's role 
    return data

# the function that the scripts can call to just get the pd.DataFrame that they want
def load_snapshot(dataset: str | None = None, date: str | None = None) -> pd.DataFrame:
    return parse_snapshot(read_snapshot(dataset, date))

# not to be confused with analyse.rank_weights, which this function calls
def write_rank_weights(dataset: str | None = None, date: str | None = None) -> Path:

    snapshot = read_snapshot(dataset, date)
    if snapshot['game_mode'] != 'comp':
        raise ValueError(f"Rank weights need a comp dataset, got {snapshot['dataset']} instead.")

    data = parse_snapshot(snapshot)

    regions = {}
    for region in constants.REGIONS:
        weights, fit = analyse.rank_weights(data, region)
        regions[region] = {
            'weights' : weights.round(6).to_dict(), 
            'fit' : fit
        }

    output = {
        'generated-at' : datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        'snapshot' : snapshot['snapshot'],
        'dataset' : snapshot['dataset'],
        'patch' : snapshot['patch'],
        'source' : f"{ snapshot['dataset'] }.json",
        'method' : 'least_squares',
        'regions' : regions
    }

    out_path = DATA_DIR / date / f"{ snapshot['dataset'] }_weights.json"
    tmp = out_path.with_name(out_path.name + ".tmp")
    tmp.write_text(json.dumps(output, indent=2), encoding="utf-8")
    os.replace(tmp, out_path)
    return out_path
