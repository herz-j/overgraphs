from overgraphs import constants, parse
import statistics

# will have to see if this is useful as well
def arithmatic_mean(input: list) -> float | None:
    values = [value for value in input if value is not None]

    if values != []:
        return statistics.mean(values)
    else:
        return None

# returns a dictionary with all the rate types i.e. {"pick rate" : 12.1, "ban_rate" : etc.
def find_hero_region_rank_rates(rows: list[dict], hero: str, rank: str, region: str) -> dict | None:
    matching_row = next(
        (row for row in rows if row["hero"] == hero and row["region"] == region and row["tier"] == rank), 
        None
        )
    if matching_row:
        output = {rate_type: matching_row.get(rate_type) for rate_type in constants.RATE_TYPES}
        return output
    else: 
        return None
    
# returns a specific value  i.e. ana's win_rate
def find_hero_region_rank_rate(rows: list[dict], hero:str, rate_type: str, rank: str, region: str) -> float:
    matching_row = next(
        (row for row in rows if row["hero"] == hero and row["region"] == region and row["tier"] == rank), 
        None)
    if matching_row:
        return matching_row.get(rate_type)
    else:
        return None

def find_hero_rates(rows: list[dict], hero: str, rank: str | None, region: str | None) -> dict:

    tier = "all" if rank is None else rank

    # this part might be easier if you just fetched the rates individually as numbers rather than in a dict with all the others 
    if region is None:

        output = {}

        for rate_type in constants.RATE_TYPES:
            rates = []
            for r in constants.REGIONS: rates.append(find_hero_region_rank_rate(rows, hero, rate_type, tier, r))
            output[rate_type] = statistics.mean(rates)

        return output if output != {} else None
    else:
        return find_hero_region_rank_rates(rows, hero, tier, region)

# so you want a table of heroes with their average values
# so you'll need to iterate through all the heroes
def heroes_averages(dataset: parse.Dataset, rank: str | None, region: str | None) -> dict[dict]:
    table: dict = {}
    for hero in dataset.hero_roles:
        table[hero] = find_hero_rates(dataset.rows, hero, rank, region)
    return table