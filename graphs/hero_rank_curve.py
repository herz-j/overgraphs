from overgraphs import parse, analyse
import matplotlib.pyplot as plt
import pandas as pd

def plot(data: pd.Dataframe, region: str, hero:str, rate: str):
    data = analyse.order_ranks(data)

    data = analyse.trim(data, region=region, hero=hero) 

    fig, ax = plt.subplots()
    ax.plot(data.tier, data[rate])

    return fig
