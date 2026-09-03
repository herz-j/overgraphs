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

# TODO(restructure): the layout is becoming data/YYYY/MM/DD/, so a date is no longer
# a folder name. Return the *path from the index* rather than the date string, and let
# the caller open it. Suggested shape:
#     def resolve_snapshot(date: str | None) -> Path
# The "does this date exist" check stays — it is the useful half of this function.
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

# TODO(restructure): delete this function. "dataset" is retired (LEXICON.md) — there is
# no longer a comp_mnk file to resolve. What replaces it is filtering the loaded table
# on the queue and input_method columns, which analyse.trim should do.
# returns "comp_mnk" if no dataset is specified, otherwise checks that the dataset is valid
def resolve_dataset(dataset: str | None) -> str:

    if dataset is None:
        return "comp_mnk"

    if dataset not in constants.DATASETS:
        raise ValueError(f"{dataset!r} is not a valid dataset. Valid datasets are: {constants.DATASETS!r}")

    return dataset

# TODO(restructure): one snapshot is now one scrape.json holding all four queue x input
# combinations, so this loses its `dataset` argument and just takes a date. It is also
# the only function in the project that should ever open a scraped file.
# loads the json snapshot into a dict 
def read_snapshot(dataset: str | None = None, date: str | None = None) -> dict:

    dataset = resolve_dataset(dataset)
    date = resolve_date(date)

    with open(DATA_DIR / date / f"{dataset}.json") as f:
        snapshot = json.load(f)

    return snapshot

# TODO(restructure): rows now carry `queue`, `input_method` and `hero_id` as columns.
# Two things to decide while you are in here:
#   - make `tier` an ordered categorical on load (constants.RANKS + "all"), so every
#     graph gets competitive order for free instead of calling order_ranks defensively
#   - `hero_roles` is now `heroes`, and each entry holds BOTH role and hero_id:
#         "heroes": {"Soldier: 76": {"role": "damage", "hero_id": "soldier-76"}}
#     so the one existing .map() becomes two. Keeping the slug in the lookup rather
#     than on every row is how `role` already works, and saves repeating it 3180
#     times per file. hero_id is still a column on the DataFrame, as agreed.
#   - snapshots migrated from the old layout have no hero_id (the old files never
#     captured it). It appears the first time each day is re-scraped, so don't
#     assume the column is fully populated on historical dates.
# converts that dict into a pd.DataFrame
def parse_snapshot(snapshot: dict) -> pd.DataFrame:
    data = pd.DataFrame(snapshot["rows"])
    data["role"] = data["hero"].map(snapshot["hero_roles"]) # adds in an extra column marking each hero's role 
    return data

# TODO(restructure): signature changes. `dataset` goes; the question is whether this
# takes queue/input_method filters or always returns the whole table and lets
# analyse.trim narrow it. Recommend the latter — one way in, one way to filter — but
# it means every caller in graphs/ must trim before pivoting or it gets four datasets
# stacked on top of each other.
# the function that the scripts can call to just get the pd.DataFrame that they want
def load_snapshot(dataset: str | None = None, date: str | None = None) -> pd.DataFrame:
    return parse_snapshot(read_snapshot(dataset, date))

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
