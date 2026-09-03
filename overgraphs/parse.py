import json, os
from pathlib import Path
from datetime import datetime, timezone
from overgraphs import analyse, constants, scraper

import pandas as pd

DATA_DIR = Path(__file__).parent.parent / "data"

# fetches the path of the most recent snapshot if None is passed. If a specific date is passed, checks to make sure that it exists before returning it.
def resolve_snapshot(date:str | None) -> Path:

    with open(DATA_DIR / "index.json") as f:
        index = json.load(f)

    date = date or index['latest']
    entries = {s['date']: s for s in index['snapshots']}

    if date not in entries:
        raise ValueError(f"No snapshot for {date}. Snapshots exist for: {sorted(entries)}")

    return DATA_DIR / entries[date]['path']

# loads the json snapshot into a dict 
def read_snapshot(date: str | None = None) -> dict:

    with open(resolve_snapshot(date)) as f:
        snapshot = json.load(f)

    return snapshot

# converts that dict into a pd.DataFrame
# we can do all the surgery on the DataFrame here
def parse_snapshot(
        snapshot: dict, 
        queue: str | None = None,
        input_method: str | None = None,
        region: str | None = None,
        tier: str | None = None,
        hero_id: str | None = None,
        role: str | None = None,
        roles_column: bool = False,
        order_tiers: bool = False,
        presence: bool = False,
        ) -> pd.DataFrame:

    if not roles_column and role:
        raise ValueError(f"Cannot filter for {role} without roles_column=True.")
    
    data = pd.DataFrame(snapshot['rows'])

    # has to come before trim so that trim can deal with roles if it needs to
    if roles_column: 
        heroes = list( snapshot['heroes'].keys() )
        roles = {h : snapshot['heroes'][h]['role'] for h in heroes}
        data['role'] = data['hero_id'].map(roles)

    if queue or input_method or region or tier or hero_id or role:
        data = analyse.trim(data, queue, input_method, region, tier, hero_id, role)

    if order_tiers: 
        data['tier'] = pd.Categorical(data['tier'], categories=(['all'] + list(constants.RANKS)), ordered=True)

    if presence: 
        data = analyse.add_presence(data)

    return data

def fetch_data(
        date: str | None = None,
        queue: str | None = None,
        input_method: str | None = None,
        region: str | None = None,
        tier: str | None = None,
        hero_id: str | None = None,
        role: str | None = None,
        roles_column: bool = True,
        order_tiers: bool = True,
        presence: bool = True,        
                  ) -> pd.DataFrame:

    snapshot = read_snapshot(date)
    data = parse_snapshot(snapshot, queue, input_method, region, tier, hero_id, role, roles_column, order_tiers, presence)
    return data

# not to be confused with analyse.rank_weights, which does the maths of figuring out what the rates should be, whereas this function takes in a scraped file and spits out the corresponding rank weights unsing analyse.rank_weights
def write_rank_weights(date: str) -> Path:

    snapshot = read_snapshot(date)
    data = parse_snapshot(snapshot, roles_column=False, order_tiers=False)

    combinations = []
    for combination in snapshot['combinations']:
        queue, input_method = combination['queue'], combination['input_method']
        if queue != 'comp':
            continue

        regions = {}
        for region in constants.REGIONS:
            weights, fit = analyse.rank_weights(data, queue, input_method, region)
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
