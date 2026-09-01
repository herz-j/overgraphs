from overgraphs import parse, analyse, constants
import matplotlib.pyplot as plt

def plot(hero='Ana', rate='winrate', region='americas'):

    data = parse.load_snapshot()

    data = analyse.trim(data, hero, rate, region)

    fig, ax = plt.subplots()
    ax.plot(data.tier, data[rate])

def main():
    plot()

if __name__ == "__main__":
    main()