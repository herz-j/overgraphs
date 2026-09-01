from overgraphs import constants
import pandas as pd

def trim(
        data: pd.DataFrame,
        region: str | None = None, 
        hero: str | None = None, 
        tier: str | None = None
        ) -> pd.DataFrame:

    if region is not None: data = data.loc[data.region == region]
    if hero is not None: data = data[data.hero == hero]
    if tier is not None: data = data[data.tier == tier]

    return data

# removes tier='all' and orders by rank
def order_ranks(data: pd.DataFrame) -> pd.DataFrame:
    data["tier"] = pd.Categorical(data["tier"], categories=constants.RANKS, ordered=True)
    data = data.dropna(subset='tier')
    return data

def presence(data: pd.DataFrame) -> pd.Series: return data.pickrate + data.banrate

def add_presence(data:pd.DataFrame) -> pd.DataFrame:
    data['presence'] = presence(data)
    return data