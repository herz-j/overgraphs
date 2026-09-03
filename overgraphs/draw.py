import pandas as pd
import matplotlib.pyplot as plt
from dataclasses import dataclass
from overgraphs import parse, analyse

# TODO(restructure): rename Chart -> Graph. LEXICON.md picks one word, and the project
# is called overgraphs with its scripts in graphs/, so "graph" is the one that wins.
# Also worth deciding what `series` and `colour_by` hold now that queue and
# input_method are columns — a region-comparison graph would set series="region",
# and a controller-vs-mouse graph series="input_method". They may just be column names.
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

# TODO(restructure): `pd.Dataframe` is a typo for `pd.DataFrame` — it is only in an
# annotation so Python never evaluates it, which is why nothing has complained yet.
# TODO(restructure): needs queue and input_method too. This one is comp-only by nature
# (quickplay has no rank breakdown), so it can hardcode queue="comp" and take just the
# input_method — but say so in a comment, because "why is there no queue argument" is
# exactly the question you will ask yourself in a year.
def hero_rank_curve(data: pd.Dataframe, region: str, hero:str, rate: str):
    data = analyse.order_ranks(data)

    data = analyse.trim(data, region=region, hero=hero) 

    fig, ax = plt.subplots()
    ax.plot(data.tier, data[rate])

    return fig

# TODO(restructure): two problems. It calls parse.load_snapshot() itself, so it cannot
# be handed a frame the caller already has; and with the merged table that bare call
# now returns all four queue x input combinations rather than comp_mnk. Take `data` as
# the first argument like hero_rank_curve does, and let the graph script in graphs/ do
# the loading — that is also what makes the same function reusable for the site build.
def scatter(x_rate: str, y_rate:str, region: str, tier: str) -> None:
    data = parse.load_snapshot()
    data = analyse.trim(data, region=region, tier=tier)
    data = analyse.add_presence(data)

    fig, ax = plt.subplots()
    ax.scatter(data[x_rate], data[y_rate])
    return fig