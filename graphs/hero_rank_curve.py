from overgraphs import parse, analyse, constants
import matplotlib.pyplot as plt

def plot(hero: str, rate: str, region: str):

    data = parse.load_snapshot()
    data = analyse.order_ranks(data)

    analyse.trim_data(data, region, ) 

    fig, ax = plt.subplots()
    ax.plot(data.tier, data[rate])

    return fig

def main():
    plot()

if __name__ == "__main__":
    main()