from overgraphs import constants

def is_valid_region(string: str) -> bool:
    if string is None or string in constants.REGIONS:
        return True
    else:
        print("Input error: region string not valid")
        return False
    
def is_valid_rank(string: str) -> bool:
    if string is None or string == "all" or string in constants.RANKS:
        return True
    else:
        print("Input error: rank string not valid")
        return False
