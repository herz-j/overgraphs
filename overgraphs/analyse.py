from overgraphs import constants, parse
import statistics

# clears out the Nones and then takes the mean of those
def arithmatic_mean(input: list) -> float | None:
    values = [value for value in input if value is not None]

    if values != []:
        return statistics.mean(values)
    else:
        return None

