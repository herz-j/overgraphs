// The project's vocabulary: what exists, what it is called, and what order it
// goes in. Order matters: sorting these as strings gives bronze/diamond/gold.
// See LEXICON.md for why each word is the word.

export const ROLES = ["tank", "damage", "support"] as const;
export const REGIONS = ["americas", "asia", "europe"] as const;
export const RANKS = [
  "bronze", "silver", "gold", "platinum", "emerald", "diamond", "master", "grandmaster",
] as const;
export const QUEUES = ["comp", "qp"] as const;
export const INPUT_METHODS = ["mnk", "controller"] as const;

export type Role = (typeof ROLES)[number];
export type Region = (typeof REGIONS)[number];
export type Rank = (typeof RANKS)[number];
export type Queue = (typeof QUEUES)[number];
export type InputMethod = (typeof INPUT_METHODS)[number];

// "all" means opposite things on these two axes. Tier "all" comes from
// Blizzard and is not the average of the ranks. Region "all" is ours: the
// unweighted average of the three regions (see averageRegions).
export type Tier = Rank | "all";
export type RegionOrAll = Region | "all";

export const TIERS: readonly Tier[] = ["all", ...RANKS];

export const ROLE_DISPLAY: Record<Role, string> = {
  tank: "Tank",
  damage: "Damage",
  support: "Support",
};

export const REGION_DISPLAY: Record<RegionOrAll, string> = {
  americas: "Americas",
  europe: "Europe",
  asia: "Asia",
  all: "All Regions",
};

export const TIER_DISPLAY: Record<Tier, string> = {
  all: "All Ranks",
  bronze: "Bronze",
  silver: "Silver",
  gold: "Gold",
  platinum: "Platinum",
  emerald: "Emerald",
  diamond: "Diamond",
  master: "Masters",
  grandmaster: "GM+",
};

export const QUEUE_DISPLAY: Record<Queue, string> = {
  comp: "Ranked",
  qp: "Quickplay",
};

export const INPUT_METHOD_DISPLAY: Record<InputMethod, string> = {
  mnk: "Mouse & Keyboard",
  controller: "Controller",
};
