"""Rebuild the offline quiz facts from a pinned PokéAPI CSV revision."""
import csv
import io
import json
from pathlib import Path
from urllib.request import urlopen

REVISION = "5787c890a4d0650e4c624bf1d17e5e7286b4500c"
BASE = f"https://raw.githubusercontent.com/PokeAPI/pokeapi/{REVISION}/"
OUT = Path(__file__).resolve().parents[1] / "lib" / "data"


def download(file):
    with urlopen(BASE + file, timeout=45) as response:
        return response.read().decode("utf-8-sig")


def rows(table):
    return csv.DictReader(io.StringIO(download(f"data/v2/csv/{table}.csv")))


def names(table, key, languages):
    result = {}
    for row in rows(table):
        if int(row["local_language_id"]) in languages:
            result.setdefault(int(row[key]), {})[int(row["local_language_id"])] = row["name"]
    return result


def build():
    species = names("pokemon_species_names", "pokemon_species_id", {4, 9, 12})
    types = names("type_names", "type_id", {12})
    forms = {int(r["species_id"]): int(r["id"]) for r in rows("pokemon") if r["is_default"] == "1"}
    typing, stats = {}, {}
    for row in rows("pokemon_types"):
        typing.setdefault(int(row["pokemon_id"]), {})[int(row["slot"])] = types[int(row["type_id"])][12]
    for row in rows("pokemon_stats"):
        stats.setdefault(int(row["pokemon_id"]), {})[int(row["stat_id"])] = int(row["base_stat"])
    records = []
    for row in sorted(rows("pokemon_species"), key=lambda r: int(r["id"])):
        sid = int(row["id"])
        form, local = forms[sid], species[sid]
        slots, values = typing[form], stats[form]
        assert len(slots) in (1, 2) and set(values) == set(range(1, 7))
        records.append([sid, local[12], local[4], local[9], int(row["generation_id"]),
                        [slots[k] for k in sorted(slots)], [values[k] for k in range(1, 7)]])
    license_text = download("LICENSE.md")
    OUT.mkdir(exist_ok=True)
    # Keep one species per line so future data updates can be reviewed.
    encoded = [json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in records]
    (OUT / "pokemon-dex.json").write_text("[\n" + ",\n".join(encoded) + "\n]\n", encoding="utf-8", newline="\n")
    (OUT / "POKEAPI-LICENSE.md").write_text(license_text, encoding="utf-8", newline="\n")
    print(f"{len(records)} species, ending at #{records[-1][0]}")


if __name__ == "__main__":
    build()
