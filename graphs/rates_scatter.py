import pandas as pd
import matplotlib.pyplot as plt

from overgraphs import parse, analyse

def plot(x_rate: str, y_rate:str, region: str, tier: str) -> None:
    data = parse.load_snapshot()
    data = analyse.trim(data, region=region, tier=tier)
    data = analyse.add_presence(data)

    fig, ax = plt.subplots()
    ax.scatter(data[x_rate], data[y_rate])
    return fig

