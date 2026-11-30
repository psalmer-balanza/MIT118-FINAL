"""Query engine: DuckDB in-memory, reading the raw CSV directly.

All transformation happens in the SQL files under etl/sql/ (cleaning, boundary
harmonization, window-function features). Python only receives the small,
aggregated results (< 1,000 rows per API response).

If DuckDB is not installed (e.g. a locked-down CI box), the same SQL runs on
SQLite >= 3.28 so tests still work. Production uses DuckDB.
"""
from __future__ import annotations

import csv
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SQL_DIR = Path(__file__).resolve().parent / "sql"
DEFAULT_CSV = Path(os.environ.get("PALAY_CSV", ROOT / "data" / "raw" / "palay_corn_combined.csv"))
PIPELINE = ["01_clean_annual.sql", "02_harmonize_regions.sql", "03_features.sql"]


class Engine:
    """Tiny wrapper so the rest of the code does not care which engine runs the SQL."""

    def __init__(self, csv_path: Path | str = DEFAULT_CSV):
        self.csv_path = str(csv_path)
        try:
            import duckdb  # type: ignore
            self.kind = "duckdb"
            self.con = duckdb.connect()
            path = self.csv_path.replace("'", "''")
            self.con.execute(f"CREATE VIEW raw AS SELECT * FROM read_csv_auto('{path}', header=true)")
        except ImportError:
            import sqlite3
            self.kind = "sqlite"
            self.con = sqlite3.connect(":memory:", check_same_thread=False)
            self._load_csv_sqlite()

    def _load_csv_sqlite(self) -> None:
        with open(self.csv_path, newline="", encoding="utf-8") as f:
            rd = csv.reader(f)
            cols = next(rd)
            self.con.execute(f"CREATE TABLE raw ({', '.join(cols)})")
            ph = ", ".join("?" * len(cols))
            self.con.executemany(f"INSERT INTO raw VALUES ({ph})",
                                 ([v if v != "" else None for v in r] for r in rd))

    def run_script(self, sql: str) -> None:
        code = "\n".join(l.split("--", 1)[0] for l in sql.splitlines())  # drop comments first
        for stmt in code.split(";"):
            if stmt.strip():
                self.con.execute(stmt)

    def query(self, sql: str, params: tuple | list = ()) -> list[dict]:
        cur = self.con.execute(sql, params)
        names = [d[0] for d in cur.description]
        return [dict(zip(names, r)) for r in cur.fetchall()]

    def build(self) -> "Engine":
        for name in PIPELINE:
            self.run_script((SQL_DIR / name).read_text())
        return self


def sql_text(name: str) -> str:
    return (SQL_DIR / name).read_text()


if __name__ == "__main__":
    e = Engine().build()
    print("engine:", e.kind)
    for t in ("annual", "panel", "features"):
        print(t, e.query(f"SELECT COUNT(*) AS n FROM {t}")[0]["n"], "rows")
