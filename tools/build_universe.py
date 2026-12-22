"""Builds collector/universe.csv: one home listing per share for every EU/EEA exchange
found in FinanceDatabase (MIT licence, github.com/JerBouma/FinanceDatabase).

  python tools/build_universe.py path/to/compression/equities.parquet
"""
import json
import re
import sys
from pathlib import Path

import pandas as pd

HERE = Path(__file__).resolve().parent.parent / "collector"
# Yahoo suffix: (country of the exchange, ISIN prefix, venue that also relists foreign shares)
VENUES = {"OL": ("Norway", "NO", 0), "ST": ("Sweden", "SE", 0), "CO": ("Denmark", "DK", 0), "HE": ("Finland", "FI", 0),
          "IC": ("Iceland", "IS", 0), "PA": ("France", "FR", 0), "AS": ("Netherlands", "NL", 0), "BR": ("Belgium", "BE", 0),
          "LS": ("Portugal", "PT", 0), "MC": ("Spain", "ES", 0), "IR": ("Ireland", "IE", 0), "AT": ("Greece", "GR", 0),
          "WA": ("Poland", "PL", 0), "PR": ("Czech Republic", "CZ", 0), "BD": ("Hungary", "HU", 0), "TL": ("Estonia", "EE", 0),
          "RG": ("Latvia", "LV", 0), "VS": ("Lithuania", "LT", 0), "RO": ("Romania", "RO", 0),
          "DE": ("Germany", "DE", 1), "VI": ("Austria", "AT", 1), "MI": ("Italy", "IT", 1), "F": ("Germany", "DE", 1)}
EEA = {v[0] for v in VENUES.values()} | {"Luxembourg", "Cyprus", "Malta", "Croatia", "Slovenia", "Slovakia", "Bulgaria", "Liechtenstein"}
EEA_ISIN = {v[1] for v in VENUES.values()} | {"LU", "CY", "MT", "HR", "SI", "SK", "BG", "LI"}


def main(path):
    d = pd.read_parquet(path).reset_index()
    d["suf"] = d.symbol.astype(str).str.extract(r"\.([A-Z]+)$")[0]
    d = d[d.suf.isin(VENUES) & ~d.delisted.fillna(False).astype(bool) & d.name.notna()].copy()
    d["prefix"] = d["isin"].astype("string").str[:2]
    d["home"] = [c == VENUES[s][0] or p == VENUES[s][1] for c, p, s in zip(d.country, d.prefix.fillna(""), d.suf)]
    relists = d.suf.map(lambda s: VENUES[s][2] == 1)
    eea = d.country.isin(EEA) | d.prefix.isin(EEA_ISIN)
    d = d[(~relists & (d.country != "United States")) | d.home | (relists & eea)]
    # Frankfurt floor: only German shares with nothing better, everything else there is a relisting.
    d = d[(d.suf != "F") | (d.prefix == "DE")]
    # A relisting without an ISIN cannot be matched to its home share, so leave it out.
    d = d[~d.suf.isin(["DE", "VI", "MI"]) | d.home | d["isin"].notna()]
    d["rank"] = (~d.home) * 10 + d.suf.map(lambda s: 5 if s == "F" else VENUES[s][2])
    d["order"] = d.suf.map({"PA": 0, "AS": 1}).fillna(2)  # main venue when no listing is at home
    d = d.sort_values(["rank", "order", "symbol"])
    for key in ("isin", "shareclass_figi"):
        d = d[d[key].isna() | ~d.duplicated(key)]
    # Relisting rows often lack an ISIN, so compare company names as a last check on those.
    d["key"] = d.name.str.lower().str.replace(r"[^a-z0-9]+", "", regex=True)
    settled = set(d[(d["rank"] == 0)].key)
    d = d[(d["rank"] == 0) | ~d.key.isin(settled) | ((d["rank"] == 1) & d.home)]
    core = {s["symbol"] for s in json.loads((HERE / "symbols.json").read_text(encoding="utf-8"))}
    d = d[~d.symbol.isin(core)]
    d["id"] = d.symbol.map(lambda s: re.sub(r"[^A-Za-z0-9]+", "_", s).strip("_"))
    d = d[~d.duplicated("id")]
    d["listed"] = d.suf.map(lambda s: VENUES[s][0])
    d["name"] = d.name.str.replace(r"\s+", " ", regex=True).str.strip()
    out = d[["symbol", "name", "listed", "currency"]].rename(columns={"listed": "country"}).sort_values(["country", "name"])
    out.to_csv(HERE / "universe.csv", index=False, lineterminator="\n")
    print(len(out)); print(out.country.value_counts().to_string()); print(d.suf.value_counts().to_dict())


main(sys.argv[1])
