import pandas as pd
import matplotlib.pyplot as plt
from dataclasses import dataclass
from overgraphs import parse, analyse, constants, theme

@dataclass(frozen=True)
class Graph:
    data: pd.DataFrame
    x: str
    y: str
    series: str | None      # for graphs with e.g. multiple lines
    colour_by: str
    kind: str               # e.g. 'line', 'scatter'
    title: str
    subtitle: str = ""
    footer: str = ""

# the most convient structure might just be to have a single data pd.DataFrame loaded and then have the scripts do the work of trimming, adding additional context etc.

def hero_rank_curve(
        input: pd.DataFrame, rate:str, queue:str, input_method: str, region: str, hero_id:str
    ):

    data = input.copy()

    data = analyse.shape_data(data, queue=queue, input_method=input_method, region=region, hero_id=hero_id)
    if rate == 'presence': data = analyse.add_presence_column(data)
    data = analyse.add_roles_column(data)

    fig, ax = plt.subplots()
    ax.plot(data.tier, data[rate])

    return fig

def scatter(
        input:pd.DataFrame, x_rate: str, y_rate:str, queue:str, input_method: str, region: str, tier: str
    ):

    data = input.copy()

    data = analyse.shape_data(data, queue=queue, input_method=input_method, region=region, tier=tier)
    if x_rate == 'presence' or y_rate == 'presence': data = analyse.add_presence_column(data)

    fig, ax = plt.subplots()
    ax.scatter(data[x_rate], data[y_rate])
    return fig

def breakdown(
        input: pd.DataFrame,
        queue: str,
        input_method: str,
        region: str,
        tier: str
    ) -> pd.DataFrame: 

    input = analyse.shape_data(parse.fetch_snapshot(), queue='comp', input_method='mnk', region='all', tier='all')
    input = input.drop(columns=['queue', 'input_method', 'tier', 'region'])
    input = analyse.add_presence_column(input)    

    output = pd.DataFrame()

    output['max_winrate'] = input.loc[input['winrate'].idxmax()]
    output['min_winrate'] = input.loc[input['winrate'].idxmin()]
    output['max_pickrate'] = input.loc[input['pickrate'].idxmax()]
    output['min_pickrate'] = input.loc[input['pickrate'].idxmin()]
    output['max_banrate'] = input.loc[input['banrate'].idxmax()]
    output['min_banrate'] = input.loc[input['banrate'].idxmin()]
    output['max_presence'] = input.loc[input['presence'].idxmax()]
    output['min_presence'] = input.loc[input['presence'].idxmin()]

    return output

def hero_breakdown(
        input: pd.DataFrame,
        hero_id: str
    ) -> pd.DataFrame:

    input = analyse.shape_data(parse.fetch_snapshot(), hero_id='ana')
    input = analyse.add_presence_column(input)
    input = input.drop(columns='hero_id')

    output = pd.DataFrame()

    output['max_winrate'] = input.loc[input['winrate'].idxmax()]
    output['min_winrate'] = input.loc[input['winrate'].idxmin()]
    output['max_pickrate'] = input.loc[input['pickrate'].idxmax()]
    output['min_pickrate'] = input.loc[input['pickrate'].idxmin()]
    output['max_banrate'] = input.loc[input['banrate'].idxmax()]
    output['min_banrate'] = input.loc[input['banrate'].idxmin()]
    output['max_presence'] = input.loc[input['presence'].idxmax()]
    output['min_presence'] = input.loc[input['presence'].idxmin()]

    return output