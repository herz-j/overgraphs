from overgraphs import parse, analyse, constants
import matplotlib.pyplot as plt

def plot(region: str, hero:str, rate: str):

    data = parse.load_snapshot()
    data = analyse.order_ranks(data)

    data = analyse.trim(data, region, hero) 

    fig, ax = plt.subplots()
    ax.plot(data.tier, data[rate])

    return fig

def test():
    plot('europe', 'Ana', 'winrate')