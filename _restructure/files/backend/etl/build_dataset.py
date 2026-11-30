"""Build the processed dataset: run backend/etl/sql/00-03 in order and write data/processed.

    python -m backend.etl.build_dataset

Steps
  00_combine.sql            two raw PSA OpenSTAT CSVs -> long combined table `crops` (183,120 rows)
  01_clean_annual.sql       annual rows only, cast, drop empty duplicates -> `annual`
  02_harmonize_regions.sql  provinces re-mapped to their latest region -> `panel`; region codes -> `region_lookup`
  03_features.sql           yield, shares, LAG / moving-average window features -> `features`

Outputs
  data/processed/<table>.parquet for crops, annual, panel, features, region_lookup
  data/processed/palay_corn_combined.csv (rewritten only when its contents change)
"""
from __future__ import annotations

import time

import duckdb

from backend import config, db

STEPS = ("00_combine", "01_clean_annual", "02_harmonize_regions", "03_features")
EXPORT = ("crops", "annual", "panel", "features", "region_lookup")


def _sql_path(path) -> str:
    return str(path).replace("'", "''")


def build(con: duckdb.DuckDBPyConnection) -> None:
    if config.SOURCE_CSV:
        con.execute("CREATE OR REPLACE TABLE crops AS SELECT * FROM read_csv($p, header = true)",
                    {"p": str(config.SOURCE_CSV)})
        steps = STEPS[1:]
    else:
        steps = STEPS
    params = {"production_csv": str(config.RAW_PRODUCTION_CSV), "area_csv": str(config.RAW_AREA_CSV)}
    for name in steps:
        t0 = time.perf_counter()
        db.run_script(con, db.sql_text(name), params)
        print(f"[etl] {name:<24} {time.perf_counter() - t0:5.2f}s")


def csv_matches(con: duckdb.DuckDBPyConnection, path) -> bool:
    if not path.exists():
        return False
    con.execute(f"CREATE OR REPLACE TEMP VIEW existing AS SELECT * FROM read_csv('{_sql_path(path)}', header = true)")
    diff = con.execute("SELECT (SELECT COUNT(*) FROM (SELECT * FROM crops EXCEPT ALL SELECT * FROM existing))"
                       " + (SELECT COUNT(*) FROM (SELECT * FROM existing EXCEPT ALL SELECT * FROM crops))").fetchone()[0]
    return diff == 0


def main() -> None:
    t0 = time.perf_counter()
    config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    build(con)
    for table in EXPORT:
        con.execute(f"COPY {table} TO '{_sql_path(db.parquet_path(table))}' (FORMAT parquet)")
        n = con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        print(f"[etl] wrote {table}.parquet ({n:,} rows)")
    if csv_matches(con, config.COMBINED_CSV):
        print(f"[etl] {config.COMBINED_CSV.name} already up to date")
    else:
        con.execute(f"COPY crops TO '{_sql_path(config.COMBINED_CSV)}' (HEADER, DELIMITER ',')")
        print(f"[etl] wrote {config.COMBINED_CSV.name}")
    con.close()
    db.reset()
    print(f"[etl] done in {time.perf_counter() - t0:.1f}s")


if __name__ == "__main__":
    main()
