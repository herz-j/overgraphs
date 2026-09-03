from overgraphs import constants
import pandas as pd
import numpy as np

# maybe this should return a copy? idk
def trim(
        data: pd.DataFrame,
        queue: str | None = None,
        input_method: str | None = None,
        region: str | None = None,
        tier: str | None = None,
        hero_id: str | None = None,
        role: str | None = None,
        ) -> pd.DataFrame:


    if queue is not None: data = data[data['queue'] == queue]
    if input_method is not None: data = data[data['input_method'] == input_method]
    if region is not None: data = data[data['region'] == region]
    if tier is not None: data = data[data['tier'] == tier]
    if hero_id is not None: data = data[data['hero_id'] == hero_id]
    if role is not None: data = data[data['role'] == role]

    return data

def add_presence(data:pd.DataFrame) -> pd.DataFrame:
    data['presence'] = data['pickrate'] + data['banrate']
    return data

# TODO(restructure): this WILL break on the merged table. The pivot below assumes one
# row per (hero, tier); with comp+qp and mnk+controller stacked there are up to four,
# and pandas raises "Index contains duplicate entries" rather than guessing. Take
# queue and input_method as arguments and pass them through to trim().
# TODO(restructure): pivot on index='hero_id' rather than index='hero'. The error you
# get otherwise is a KeyError, which is at least loud.
def rank_weights(data: pd.DataFrame, region: str):
    wide = trim(data, region=region).pivot(index='hero', columns='tier', values='pickrate')

    # checks for missing data
    holes = wide[wide.isna().any(axis=1)].index.tolist()
    if holes:
        raise ValueError(f"{region}: missing rates for {', '.join(holes)}")

    A = wide[list(constants.RANKS)]
    b = wide['all']

    # solves for min val of x in ||Ax-b||^2 (which is why the vars are named like that)
    weights, *_ = np.linalg.lstsq(A, b)
    weights = pd.Series(weights, index=list(constants.RANKS))

    fit = {
        'heroes' : int(len(wide)),
        'sum' : round(float(weights.sum()), 6),
        'max_residual': round(float(np.abs(b - A @ weights).max()), 6)
    }

    return weights, fit