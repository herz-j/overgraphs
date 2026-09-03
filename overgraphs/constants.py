# TODO(restructure): this file is the vocabulary; LEXICON.md is now the authority
# on which word means what. Where the two disagree, LEXICON.md wins.

ROLE_COLORS = {
    "tank":    "#5B9BD5",
    "damage":  "#E87722",
    "support": "#70AD47",
}

ROLES = ("tank", "damage", "support")

ROLE_DISPLAY = {
    "tank" : "Tank",
    "damage" : "Damage",
    "support" : "Support"
}

REGIONS = ("americas", "asia", "europe")

REGION_DISPLAY = {
    "americas" : "Americas",
    "europe" : "Europe",
    "asia" : "Asia",
    "all" : "All Regions"
}

RANKS = ("bronze", "silver", "gold", "platinum", "emerald", "diamond", "master", "grandmaster")

# TODO(restructure): rename to TIER_DISPLAY. Per LEXICON.md a *rank* is one of the
# eight competitive divisions and a *tier* is those eight plus "all" — and this map
# has nine keys, so it is a tier map. RANKS (the 8-tuple above) keeps its name.
# Callers to update: theme/draw code and anything doing RANK_DISPLAY[...].
RANK_DISPLAY = {
    "bronze" : "Bronze",
    "silver" : "Silver",
    "gold" : "Gold",
    "platinum" : "Platinum",
    "emerald" : "Emerald",
    "diamond" : "Diamond",
    "master" : "Masters",
    "grandmaster" : "GM+",
    "all" : "All Ranks"
}

# TODO(restructure): "dataset" is retired — comp_mnk et al are no longer files, they
# are two column values. Replace this with the two axes themselves:
#     QUEUES = ("comp", "qp")
#     INPUT_METHODS = ("mnk", "controller")
# plus QUEUE_DISPLAY / INPUT_DISPLAY maps for axis labels ("Competitive", "Quick Play",
# "Mouse & Keyboard", "Controller" — the site's own labels).
DATASETS = {"comp_mnk", "comp_controller", "qp_mnk", "qp_controller"}

