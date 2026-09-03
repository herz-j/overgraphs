import json, os
from pathlib import Path
from datetime import datetime, timezone
from overgraphs import analyse, constants

import pandas as pd

DATA_DIR = Path(__file__).parent.parent / "data"

# TODO(restructure): stop building paths here. The new index.json carries the path of
# every file it lists, so this module should look a path up rather than derive one
# from a date. That is the whole point of the change — when the layout moves again,
# only the scraper (which writes the index) has to know.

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
        roles_column: bool = True,
        order_tiers: bool = True,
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

    data = analyse.trim(data, queue, input_method, region, tier, hero_id)

    if order_tiers: data['tier'] = pd.Categorical(data['tier'], categories=(['all'] + list(constants.RANKS)), ordered=True)
    if presence: data = analyse.add_presence(data)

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

# TODO(restructure): four changes in this function.
#   1. takes (queue, input_method, date) instead of (dataset, date) — and the comp-only
#      guard becomes `if queue != "comp"`, since game_mode is gone (LEXICON.md)
#   2. writes to data/YYYY/MM/DD/weights.json, and the new path must be registered in
#      index.json or nothing will be able to find it
#   3. 'generated-at' -> 'generated_at'. Snake_case everywhere; this is the only
#      hyphenated key in the project
#   4. the 'dataset' and 'source' metadata keys become 'queue' + 'input_method' and
#      'scrape.json'
#   5. one weights.json per day now has to hold EVERY comp combination, not just one
#      — comp_mnk and comp_controller both want weights and there is only one file.
#      Key them by the two axes rather than by the retired joined name:
#         {"combinations": [{"queue": "comp", "input_method": "mnk", "regions": {...}},
#                           {"queue": "comp", "input_method": "controller", ...}]}
#      The migrated 2026/09/03/weights.json is the OLD single-combination shape and
#      still says "dataset": "comp_mnk" inside. Rewriting it is part of this change.
# Leave this one pretty-printed (indent=2) — only scrape.json is minified. It is 4 KB
# and it is the file you will actually want to read by eye.
# not to be confused with analyse.rank_weights, which this function calls
# easier in the end to just not let it take null
def write_rank_weights(dataset: str, date: str) -> Path:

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
        'generated_at' : datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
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
