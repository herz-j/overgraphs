from overgraphs import constants
import pandas as pd
import numpy as np

# TODO(restructure): this now needs `queue` and `input_method` parameters. It is the
# most important change in the file: with all four combinations in one table, anything
# that does not trim first is silently working on 4x the rows it thinks it has.
# Consider making it return a copy (`.copy()`), not a view — see order_ranks below.
def trim(
        data: pd.DataFrame,
        region: str | None = None, 
        hero: str | None = None, 
        tier: str | None = None
        ) -> pd.DataFrame:

    if region is not None: data = data.loc[data.region == region]
    if hero is not None: data = data[data.hero == hero]
    if tier is not None: data = data[data.tier == tier]

    return data

# TODO(restructure): this assigns into `data`, which after a trim() is a *slice* of the
# caller's table, not a table of its own. pandas will either warn (SettingWithCopy) or
# quietly write into the original — and once every graph shares one merged table, that
# means one graph's tier ordering leaking into another's. Fix with `data = data.copy()`
# first, or by making tier categorical once in parse.parse_snapshot and deleting the
# assignment here. Same issue in add_presence below.
# removes tier='all' and orders by rank
def order_ranks(data: pd.DataFrame) -> pd.DataFrame:
    data["tier"] = pd.Categorical(data["tier"], categories=constants.RANKS, ordered=True)
    data = data.dropna(subset='tier')
    return data

def presence(data: pd.DataFrame) -> pd.Series: 
    return data.pickrate + data.banrate

def add_presence(data:pd.DataFrame) -> pd.DataFrame:
    data['presence'] = presence(data)
    return data

# TODO(restructure): this WILL break on the merged table. The pivot below assumes one
# row per (hero, tier); with comp+qp and mnk+controller stacked there are up to four,
# and pandas raises "Index contains duplicate entries" rather than guessing. Take
# queue and input_method as arguments and pass them through to trim().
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