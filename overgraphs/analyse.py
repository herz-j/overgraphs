from overgraphs import constants, parse
import pandas as pd
import numpy as np

REGION_ALL_KEY = ['queue', 'input_method', 'tier', 'hero_id', 'role']

def shape_data(
        input: pd.DataFrame,
        queue: str | None = None,
        input_method: str | None = None,
        region: str | None = None,
        tier: str | None = None,
        hero_id: str | None = None,
        role: str | None = None,
    ) -> pd.DataFrame:

    data = input.copy()

    # trim
    if queue is not None: data = data[data['queue'] == queue]
    if input_method is not None: data = data[data['input_method'] == input_method]
    if region is not None and region != 'all': data = data[data['region'] == region]
    if tier is not None: data = data[data['tier'] == tier]
    if hero_id is not None: data = data[data['hero_id'] == hero_id]
    if role is not None: data = data[data['role'] == role]

    # add 'all' region
    if region == 'all':
        data = generate_region_all_data(data)
        data['region'] = 'all'

    return data

def add_presence_column(data:pd.DataFrame) -> pd.DataFrame:
    data['presence'] = data['pickrate'] + data['banrate']
    return data

def add_availability_adjusted_pickrate_column(data: pd.DataFrame) -> pd.DataFrame:
    data['AAPR'] = ( (data['pickrate'] / (100 - data['banrate'])) * 100 ).round(1)
    return data

def add_fear_factor_column(data: pd.DataFrame) -> pd.DataFrame:
    keys = ['queue', 'input_method', 'region', 'tier']
    ranks = data.groupby(keys)[['winrate', 'banrate']].rank(ascending=True)
    data['fear_factor'] = (((ranks['banrate'] - ranks['winrate']) / data['hero_id'].nunique()) * 100).round(1)
    return data

def add_roles_column(data: pd.DataFrame, hero_dict: dict) -> pd.DataFrame:
    heroes = list( hero_dict.keys() )
    roles = {h : hero_dict[h]['role'] for h in heroes}
    data['role'] = data['hero_id'].map(roles)
    return data

def order_tiers(data: pd.DataFrame) -> pd.DataFrame:
    data['tier'] = pd.Categorical(data['tier'], categories=(['all'] + list(constants.RANKS)), ordered=True)
    return data

def generate_rank_weights(data: pd.DataFrame, queue: str, input_method: str, region: str):
    wide = shape_data(data, queue, input_method, region).pivot(index='hero_id', columns='tier', values='pickrate')
    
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

def generate_region_all_data(data: pd.DataFrame):
    return data.groupby(REGION_ALL_KEY).mean(numeric_only=True).round(1).reset_index()


