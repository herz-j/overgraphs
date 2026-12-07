// Reading data/ from disk. Kept apart from src/lib/ because the browser can't
// read files: everything in lib/ works on data already loaded.

import { readFileSync } from "node:fs";
import type { Snapshot } from "./lib/types.ts";

export const DATA_DIR = new URL("../data/", import.meta.url);

interface IndexEntry {
  date: string;
  path: string;
  weights?: string;
}

interface Index {
  latest: string;
  snapshots: IndexEntry[];
}

const readJson = <T>(relative: string): T => JSON.parse(readFileSync(new URL(relative, DATA_DIR), "utf-8"));

export const readIndex = () => readJson<Index>("index.json");

/** A snapshot by date, or the latest if no date is given. */
export function readSnapshot(date?: string): Snapshot {
  const index = readIndex();
  const wanted = date ?? index.latest;
  const entry = index.snapshots.find((s) => s.date === wanted);
  if (!entry) throw new Error(`no snapshot for ${wanted}`);
  return readJson<Snapshot>(entry.path);
}
