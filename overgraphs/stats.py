from overgraphs import constants
import statistics

def arithmatic_mean(input: list) -> float | None:

    values = [value for value in input if value is not None]

    if values != []:
        return statistics.mean(values)
    else:
        return None

def narrow_rank(rows: list[dict], rank: str | None) -> list[dict] | None:
    
    check = rank if rank is not None else "all"
    output = [row for row in rows if row["tier"] == check]

    return output if output else None
    
def narrow_region(rows: list[dict], region: str | None) -> list[dict]:

    if region is None:
        return rows
    
    output = [row for row in rows if row["region"] == region]

    return output if output else None

def find_hero_region_rank_rates(rows: list[dict], hero: str, rank: str, region: str) -> dict:
    output = None
    matching_row = next(
        (row for row in rows if row["hero"] == hero and row["region"] == region and row["tier"] == rank), 
        None
        )
    if matching_row:
        output = {rate_type: matching_row.get(rate_type) for rate_type in constants.RATE_TYPES}
        return output
    else: 
        return None

def find_hero_rates(rows: list[dict], hero: str, rank: str | None, region: str | None) -> dict:

    if rank is None:
        tier = "all"
    else:
        tier = rank

    if region is None:
        # creates a list of dictionaries with the rates for the hero each region 
        per_region_rates = [
            find_hero_region_rank_rates(rows, hero, tier, region) for region in constants.REGIONS
        ]

        # for each rate type, creates a list of the values over the regions and takes the mean
        output = {}
        for rate_type in constants.RATE_TYPES:
            values = [entry[rate_type] for entry in per_region_rates]
            output[rate_type] = statistics.mean(values)
        return output if output != {} else None
    else:
        return find_hero_region_rank_rates(rows, hero, tier, region)

def heroes_averages(row: list[dict], tier: str | None, region: str | None) -> dict[dict]:

    pass