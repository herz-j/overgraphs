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

    fig, ax = plt.subplots()
    ax.plot(data.tier, data[rate])

def scatter(
        input:pd.DataFrame, x_rate: str, y_rate:str, queue:str, input_method: str, region: str, tier: str
    ):

    data = analyse.shape_data(input, queue=queue, input_method=input_method, region=region, tier=tier)

    fig, ax = plt.subplots()
    ax.scatter(data[x_rate], data[y_rate])

def bar(
        input: pd.DataFrame,
        rate: str,
        queue: str,
        input_method: str,
        region: str,
        tier: str
    ):

    data = analyse.shape_data(input,queue=queue, input_method=input_method, region=region, tier=tier)

    fig, ax = plt.subplots()
    ax.bar(x=data['hero_id'], height=data[rate])

def overview(
        input: pd.DataFrame,
        queue: str,
        input_method: str,
        region: str,
        tier: str,
        role: str
    ) -> pd.DataFrame: 

    input = analyse.shape_data(input, queue=queue, input_method=input_method, region=region, tier=tier)
    input = analyse.add_fear_factor_column(input)
    input = analyse.shape_data(input, role=role)
    input = input.drop(columns=['queue', 'input_method', 'tier', 'region', 'role'])

    output = pd.DataFrame()

    output['max_winrate'] = input.loc[input['winrate'].idxmax()]
    output['min_winrate'] = input.loc[input['winrate'].idxmin()]
    output['max_pickrate'] = input.loc[input['pickrate'].idxmax()]
    output['min_pickrate'] = input.loc[input['pickrate'].idxmin()]

    if queue == 'comp':
        output['max_banrate'] = input.loc[input['banrate'].idxmax()]
        output['min_banrate'] = input.loc[input['banrate'].idxmin()]
        output['max_fear_factor'] = input.loc[input['fear_factor'].idxmax()]
        output['min_fear_factor'] = input.loc[input['fear_factor'].idxmin()]
        #output['max_presence'] = input.loc[input['presence'].idxmax()]
        #output['min_presence'] = input.loc[input['presence'].idxmin()]

    return output

def hero_overview(
        input: pd.DataFrame,
        hero_id: str
    ) -> pd.DataFrame:

    input = analyse.shape_data(input, hero_id=hero_id)
    input = input.drop(columns='hero_id')

    output = pd.DataFrame()

    output['max_winrate'] = input.loc[input['winrate'].idxmax()]
    output['min_winrate'] = input.loc[input['winrate'].idxmin()]
    output['max_pickrate'] = input.loc[input['pickrate'].idxmax()]
    output['min_pickrate'] = input.loc[input['pickrate'].idxmin()]

    data = analyse.shape_data(input, queue='comp')
    
    output['max_banrate'] = data.loc[data['banrate'].idxmax()]
    output['min_banrate'] = data.loc[data['banrate'].idxmin()]
    output['max_fear_factor'] = data.loc[data['fear_factor'].idxmax()]
    output['min_fear_factor'] = data.loc[data['fear_factor'].idxmin()]
    #output['max_presence'] = comp.loc[comp['presence'].idxmax()]
    #output['min_presence'] = comp.loc[comp['presence'].idxmin()]

    return output