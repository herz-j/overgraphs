from overgraphs import parse, analyse, constants
import matplotlib.pyplot as plt

def plot(region: str, hero:str, rate: str):

    data = parse.load_snapshot()
    data = analyse.order_ranks(data)

    data = analyse.trim_data(data, region, hero) 

    fig, ax = plt.subplots()
    ax.plot(data.tier, data[rate])

    return fig

def main():
    plot('europe', 'Ana', 'winrate')

if __name__ == "__main__":
    main()