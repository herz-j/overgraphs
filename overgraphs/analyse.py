from overgraphs import constants, parse
import pandas as pd

def trim(
        data: pd.DataFrame,
        region: str | None = None, 
        hero: str | None = None, 
        tier: str | None = None
        ) -> pd.DataFrame:

    if region is not None:
        data = data[data.region == region]

    if hero is not None:
        data = data[data.hero == hero]

    if tier is not None:
        data = data[data.tier == tier]

    return data