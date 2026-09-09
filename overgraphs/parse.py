import json, os
from pathlib import Path
from datetime import datetime, timezone
from overgraphs import analyse, constants, scraper

import pandas as pd

DATA_DIR = Path(__file__).parent.parent / "data"

def resolve_snapshot(date:str | None) -> Path:
    """Fetches the path of the most recent snapshot if None is passed. If a specific date is passed, checks to make sure that it exists before returning it."""

    with open(DATA_DIR / "index.json") as f:
        index = json.load(f)

    date = date or index['latest']
    entries = {s['date']: s for s in index['snapshots']}

    if date not in entries:
        raise ValueError(f"No snapshot for {date}. Snapshots exist for: {sorted(entries)}")

    return DATA_DIR / entries[date]['path']

def resolve_weights(date:str | None)  -> Path:
    pass

# loads the json snapshot into a dict 
def read_snapshot(date: str | None = None) -> dict:
    """Returns a dict corresponding to the snapshot of the given date, or of the most recent scrape if no date is specified."""

    with open(resolve_snapshot(date)) as f:
        snapshot = json.load(f)

    return snapshot

def parse_snapshot(snapshot: dict) -> pd.DataFrame:
    data = pd.DataFrame(snapshot['rows'])
    data = analyse.add_roles_column(data, snapshot['heroes'])
    return data

def fetch_snapshot(date: str | None = None) -> pd.DataFrame:
    """Returns a DataFrame corresponding to the snapshot of the given date, or of the most recent scrape if no date is specified"""
    return parse_snapshot(read_snapshot(date))

# not to be confused with analyse.rank_weights, which does the maths of figuring out what the rates should be, whereas this function takes in a scraped file and spits out the corresponding rank weights unsing analyse.rank_weights
def write_rank_weights(date: str) -> Path:

    snapshot = read_snapshot(date)
    data = fetch_snapshot(date)

    combinations = []
    for combination in snapshot['combinations']:
        queue, input_method = combination['queue'], combination['input_method']
        if queue != 'comp':
            continue

        regions = {}
        for region in constants.REGIONS:
            weights, fit = analyse.generate_rank_weights(data, queue, input_method, region)
            regions[region] = {
                'weights' : weights.round(6).to_dict(),
                'fit' : fit
            }

        combinations.append({
            'queue' : queue,
            'input_method' : input_method,
            'regions' : regions
        })

    if not combinations:
        raise ValueError(f"{date} has no competitive combinations, so there are no rank weights to solve for.")

    output = {
        'generated_at' : datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        'snapshot' : snapshot['snapshot'],
        'patch' : snapshot['patch'],
        'source' : scraper.SNAPSHOT_FILE,
        'method' : 'least_squares',
        'combinations' : combinations
    }

    # sits next to the scrape.json from which it was derived
    out_path = resolve_snapshot(date).with_name(scraper.WEIGHTS_FILE)
    tmp = out_path.with_name(out_path.name + ".tmp")
    tmp.write_text(json.dumps(output, indent=2), encoding="utf-8")
    os.replace(tmp, out_path)

    # rebuilds index.json from disk
    scraper.write_index()
    return out_path

#def read_rank_weights(date: str, input_method: str) -> pd.DataFrame
