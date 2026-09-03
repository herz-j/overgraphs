from overgraphs import constants
import pandas as pd
import numpy as np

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

def rank_weights(data: pd.DataFrame, region: str):
    wide = trim(data, region=region).pivot(index='hero', columns='tier', values='pickrate')

    # checks for missing data
    # TODO: check this
    holes = wide[wide.isna().any(axis=1)].index.tolist()
    if holes:
        raise ValueError(f"{region}: missing rates for {', '.join(holes)}")

    A = wide[list(constants.RANKS)]
    b = wide['all']

    # solves for min val of x in |Ax-b|^2 (which is why the vars are named like that)
    weights, *_ = np.linalg.lstsq(A, b)
    weights = pd.Series(weights, index=list(constants.RANKS))

    # TODO: check this
    fit = {
        'heroes' : int(len(wide)),
        'sum' : round(float(weights.sum()), 6),
        'max_residual': round(float(np.abs(b - A @ weights).max()), 6)
    }

    return weights, fit