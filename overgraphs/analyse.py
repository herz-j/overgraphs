from overgraphs import constants, parse
import pandas as pd
import numpy as np

REGION_ALL_KEY = ['queue', 'input_method', 'tier', 'hero_id', 'role']

def insert_column_after(data: pd.DataFrame, column_name: str, column: pd.Series, insert_after: str) -> pd.DataFrame:
    data = data.copy()
    location = data.columns.get_loc(insert_after) + 1 # type: ignore
    data.insert(location, column_name, column) # type: ignore
    return data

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
    data = data.copy()
    presence_col = data['pickrate'] + data['banrate']
    data = insert_column_after(data, 'presence', presence_col, 'banrate')
    return data

def add_availability_adjusted_pickrate_column(data: pd.DataFrame) -> pd.DataFrame:
    data = data.copy()
    aapr = ( (data['pickrate'] / (100 - data['banrate'])) * 100 ).round(1)
    data = insert_column_after(data, 'aapr', aapr, 'pickrate')
    return data

def add_fear_factor_column(data: pd.DataFrame) -> pd.DataFrame:
    data = data.copy()
    keys = ['queue', 'input_method', 'region', 'tier']
    ranks = data.groupby(keys)[['winrate', 'banrate']].rank(ascending=True)
    fear_factor = (((ranks['banrate'] - ranks['winrate']) / data['hero_id'].nunique()) * 100).round(1)
    data.insert(len(data.columns), "fear_factor", fear_factor)
    return data

def add_roles_column(data: pd.DataFrame, hero_dict: dict) -> pd.DataFrame:
    data = data.copy()
    heroes = list( hero_dict.keys() )
    roles = {h : hero_dict[h]['role'] for h in heroes}
    role_column = data['hero_id'].map(roles)
    data = insert_column_after(data, 'role', role_column, 'hero_id')
    return data

def order_tiers(data: pd.DataFrame) -> pd.DataFrame:
    data['tier'] = pd.Categorical(data['tier'], categories=(['all'] + list(constants.RANKS)), ordered=True)
    return data

def generate_rank_weights(data: pd.DataFrame, queue: str, input_method: str, region: str):
    wide = shape_data(data, queue, input_method, region).pivot(index='hero_id', columns='tier', values='pickrate')
    
    # checks for missing data
    holes = wide[wide.isna().any(axis=1)].index.tolist()
    if holes:
        return None, {'heroes': int(len(wide)), 'missing': holes}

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
    return data.groupby(REGION_ALL_KEY).mean(numeric_only=True, skipna=False).round(1).reset_index()

def get_full_rank_range(rank_range: list[str]) -> list[str]:

    if len(rank_range) != 2: 
        raise ValueError(f"Argument 'rank_range' must be a list of length 2. Length of range is: {len(rank_range)}")

    r1 = constants.RANKS.index(rank_range[0])
    r2 = constants.RANKS.index(rank_range[1])

    lower_rank = min(r1, r2)
    higher_rank = max(r1, r2)

    return list(constants.RANKS[lower_rank: higher_rank + 1])

def calculate_weighted_average_over_rank_range(
        data: pd.DataFrame,
        weights: pd.Series,
        range: list[str],
        rate: str,
        input_method: str,
        region: str,
        hero_id: str):
    """Takes a precut weights Series as the weights argument."""

    # if not isinstance(weights, dict) and not isinstance(weights, pd.Series):
    #     raise ValueError(f"Argument `weights` must be a `dict` or `pandas.Series`. `weights` is {type(weights)}.")

    # if type(weights) == 'dict': weights = parse.parse_weights(weights, input_method, region) # type: ignore

    rank_range = get_full_rank_range(range)
    raw_values = shape_data(data, queue='comp', input_method=input_method, region=region, hero_id=hero_id).set_index('tier')[rate]

    adjusted_weights = weights.loc[range] / weights.loc[range].sum()

    weighted_elements = {}
    for rank in rank_range:
        weighted_elements[rank] = raw_values[rank] * adjusted_weights[rank]

    return pd.Series(weighted_elements).sum() # type: ignore
