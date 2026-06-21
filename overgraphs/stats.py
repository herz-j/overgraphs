from overgraphs import constants
import statistics

def arithmatic_mean(input: list) -> float | None:

    values = [value for value in input if value is not None]

    if values != []:
        return statistics.mean(values)
    else:
        return None

def narrow_rank(rows: list[dict], rank: str | None) -> list[dict] | None:

    if rank is not None and rank not in constants.RANKS:
        print("Input error in from_rank: rank string not valid")
        return None
    
    check = rank if rank is not None else "all"
    output = [row for row in rows if row["tier"] == check]

    return output if output else None
    
def narrow_region(rows: list[dict], region: str | None) -> list[dict]:

    if region is None:
        return rows

    if region not in constants.REGIONS:
        print("Input error in from_region: region string not valid")
        return None
    
    output = [row for row in rows if row["region"] == region]

    return output if output else None

# so you have a few cases here that you need to be able to handle
# firstly, if you get a hero name as input, you output a dict with just six keys: three lists of rates by rank and three floats of the average values
# then you need the only the specified region, unless that is None, in which case it's the average of the three regions
# so actually the best way to do this is probably just to create a function that creates a table for one hero and then just reuse that for create the multihero table
# actually just break this one down into a bunch of subfunctions, probably the easiest
# actually you could just 


#TODO add input checking
def find_hero_region_rank_rates(rows: list[dict], hero: str, rank: str, region: str) -> dict:
    matching_row = next(
        (row for row in rows if row["hero"] == hero and row["region"] == region and row["tier"] == "all"), None
        )
    if matching_row:
        output = {rate_type: matching_row[rate_type] for rate_type in constants.RATE_TYPES}

def find_hero_average_rates(rows: list[dict], hero: str, region: str | None) -> dict:

    if region is None:
        # creates a list of dictionaries with the rates for the hero each region and drops 
        per_region_rates = [
            find_hero_region_rank_rates(rows, hero, "all", region) for region in constants.REGIONS
        ]

        # for each rate type, creates a list of the values over the regions and takes the mean
        output = {}
        for rate_type in constants.RATE_TYPES:
            values = [entry[rate_type] for entry in per_region_rates]
            output[rate_type] = statistics.mean(values)

    else:
        return find_hero_region_rank_rates(rows, hero, "all", region)


def hero_stats_table(rows: list[dict], hero, region: str | None):
    pass
    