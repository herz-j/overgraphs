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
    if x_rate == 'presence'  or y_rate == 'presence': data = analyse.add_presence_column(data)

    fig, ax = plt.subplots()
    ax.scatter(data[x_rate], data[y_rate])
    return fig