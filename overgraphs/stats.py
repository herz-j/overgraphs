import overgraphs
import statistics

def arithmatic_mean(input: list) -> float | None:
    values = []
    
    for value in input:
        if value is not None:
            values.append(value)

    if values != []:
        return statistics.mean(values)
    else:
        return None

def from_rank(rows: list[dict], rank: str | None) -> list[dict] | None:

    if rank is not None and rank not in overgraphs.constants.RANKS:
        print("Input error in from_rank: rank string not valid")
        return None
    
    output = []
    check = rank if rank is not None else "all"
    output = [element for element in rows if element["rank"] == check]

    return output if output else None
    
def from_region(rows: list[dict], region: str | None) -> list[dict]:

    if region is None:
        return rows

    if region not in overgraphs.constants.REGIONS:
        print("Input error in from_region: region string not valid")
        return None
    
    output = [element for element in rows if element["region"] == region]

    return output if output else None
