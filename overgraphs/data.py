import json
from dataclasses import dataclass
from datetime import date

@dataclass
class Dataset:
    rows: list[dict]
    hero_roles: dict[str, str]
    patch: str | None
    fetched: date | None

def load_data(path: str) -> Dataset:
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
        return Dataset(
            rows = data["rows"],
            hero_roles = data.get("hero_roles", {}),
            patch = data.get("patch_note"),
            fetched = date.fromisoformat(data.get("fetched_at")[:10])
        )

    
