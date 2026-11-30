"""DuckDB connection factory and the run_sql() helper every service uses.

Views are registered over the Parquet files in data/processed (built by backend.etl.build_dataset).
SQL lives in backend/etl/sql as .sql files and is loaded by name, e.g. run_sql("overview/trend", params).
run_sql returns the result rows and the file's SQL with the parameter values filled in, which the
front end shows in the expandable SQL preview under each chart.
"""
from __future__ import annotations

import datetime as dt
import decimal
import math
import re
import threading
from functools import lru_cache

import duckdb

from backend import config

TABLES = ("crops", "annual", "panel", "features", "region_lookup")

_lock = threading.Lock()
_con: duckdb.DuckDBPyConnection | None = None


def parquet_path(table: str):
    return config.PROCESSED_DIR / f"{table}.parquet"


def _ensure_built() -> None:
    if not all(parquet_path(t).exists() for t in TABLES):
        from backend.etl import build_dataset
        build_dataset.main()


def connect() -> duckdb.DuckDBPyConnection:
    """Shared in-memory DuckDB connection with one view per processed table. Use cursor() per request."""
    global _con
    with _lock:
        if _con is None:
            _ensure_built()
            con = duckdb.connect()
            for table in TABLES:
                path = str(parquet_path(table)).replace("'", "''")
                con.execute(f"CREATE OR REPLACE VIEW {table} AS SELECT * FROM read_parquet('{path}')")
            _con = con
    return _con


def reset() -> None:
    """Drop the shared connection (used after the dataset is rebuilt)."""
    global _con
    with _lock:
        if _con is not None:
            _con.close()
        _con = None
    sql_text.cache_clear()


@lru_cache(maxsize=None)
def sql_text(name: str) -> str:
    """Contents of backend/etl/sql/<name>.sql."""
    path = (config.SQL_DIR / f"{name}.sql").resolve()
    if config.SQL_DIR.resolve() not in path.parents:
        raise ValueError(f"invalid SQL name: {name}")
    return path.read_text(encoding="utf-8")


def strip_comments(sql: str) -> str:
    return "\n".join(line.split("--", 1)[0] for line in sql.splitlines())


def _literal(value) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, str):
        return "'" + value.replace("'", "''") + "'"
    return repr(value) if isinstance(value, float) else str(value)


def render(sql: str, params: dict | None = None) -> str:
    """The SQL as it runs, with parameter values inlined for the preview."""
    out = sql
    for key in sorted(params or {}, key=len, reverse=True):
        out = re.sub(r"\$" + re.escape(key) + r"\b", lambda _m, k=key: _literal(params[k]), out)
    return out.strip()


def used_params(sql: str, params: dict | None) -> dict:
    body = strip_comments(sql)
    return {k: v for k, v in (params or {}).items() if re.search(r"\$" + re.escape(k) + r"\b", body)}


def clean(value):
    """JSON-safe scalar: NaN and infinity become None, decimals and dates become plain types."""
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, decimal.Decimal):
        f = float(value)
        return f if math.isfinite(f) else None
    if isinstance(value, (list, tuple)):
        return [clean(v) for v in value]
    if isinstance(value, (dt.date, dt.datetime)):
        return value.isoformat()
    if hasattr(value, "item"):
        return clean(value.item())
    return value


def execute(sql: str, params: dict | None = None, register: dict | None = None) -> list[dict]:
    """Run SQL text on a fresh cursor. register maps view names to small DataFrames (model outputs)."""
    cur = connect().cursor()
    try:
        for name, frame in (register or {}).items():
            cur.register(name, frame)
        result = cur.execute(strip_comments(sql), used_params(sql, params))
        names = [d[0] for d in result.description]
        return [dict(zip(names, (clean(v) for v in row))) for row in result.fetchall()]
    finally:
        cur.close()


def run_sql(name: str, params: dict | None = None, register: dict | None = None) -> tuple[list[dict], str]:
    """Rows and rendered SQL for backend/etl/sql/<name>.sql."""
    sql = sql_text(name)
    return execute(sql, params, register), render(sql, params)


def query_df(name: str, params: dict | None = None):
    """DataFrame and rendered SQL. Used by the models for their (already aggregated) feature tables."""
    sql = sql_text(name)
    cur = connect().cursor()
    try:
        df = cur.execute(strip_comments(sql), used_params(sql, params)).df()
    finally:
        cur.close()
    return df, render(sql, params)


def run_script(con: duckdb.DuckDBPyConnection, sql: str, params: dict | None = None) -> None:
    """Execute a multi-statement ETL script statement by statement."""
    for stmt in strip_comments(sql).split(";"):
        if stmt.strip():
            con.execute(stmt, used_params(stmt, params))
