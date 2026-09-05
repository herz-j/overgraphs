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


# needs to already be filtered for dataset and rank_order
def hero_rank_curve(data: pd.DataFrame, hero:str, rate: str):
    data = analyse.trim(data, hero_id=hero)
    fig, ax = plt.subplots()
    ax.plot(data.tier, data[rate])

    return fig

def scatter(data:pd.DataFrame, x_rate: str, y_rate:str, region: str, tier: str):
    data = analyse.trim(data, region=region, tier=tier)
    data = analyse.add_presence_column(data)

    fig, ax = plt.subplots()
    ax.scatter(data[x_rate], data[y_rate])
    return fig