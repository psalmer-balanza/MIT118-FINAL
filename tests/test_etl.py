"""ETL: the combine step reproduces the PSA data, keys are unique, and quarter/annual rows are never mixed."""
from __future__ import annotations

import duckdb
import pytest

from backend import config, db
from backend.etl import build_dataset


def q(sql: str, params: dict | None = None):
    return db.execute(sql, params)


def test_combined_row_count():
    assert q("SELECT COUNT(*) AS n FROM crops")[0]["n"] == 183_120


def test_combined_shape():
    r = q("""SELECT COUNT(DISTINCT croptype) AS croptypes, MIN(year) AS y0, MAX(year) AS y1,
                    COUNT(DISTINCT period) AS periods FROM crops""")[0]
    assert (r["croptypes"], r["y0"], r["y1"], r["periods"]) == (6, 1987, 2026, 7)


def test_combined_key_is_unique():
    dup = q("""SELECT COUNT(*) AS n FROM (
                 SELECT croptype, geo_level, region, geolocation, year, period, COUNT(*) AS k
                 FROM crops GROUP BY ALL HAVING k > 1)""")[0]["n"]
    assert dup == 0


def test_raw_rebuild_matches_processed_csv():
    if config.SOURCE_CSV or not config.RAW_PRODUCTION_CSV.exists():
        pytest.skip("raw PSA files not used in this environment")
    con = duckdb.connect()
    build_dataset.build(con)
    assert build_dataset.csv_matches(con, config.COMBINED_CSV)


def test_quarters_add_up_to_annual_without_mixing():
    """Sums of the four quarters equal the annual row; annual rows are never added to quarters."""
    rows = q("""
        WITH qsum AS (
            SELECT croptype, geolocation, region, year, SUM(production_mt) AS q_total, COUNT(production_mt) AS nq
            FROM crops WHERE period_type = 'quarter' AND geo_level = 'national' GROUP BY ALL
        )
        SELECT q.year, q.q_total, a.production_mt AS annual
        FROM qsum q JOIN crops a USING (croptype, geolocation, region, year)
        WHERE a.period_type = 'annual' AND q.nq = 4 AND a.production_mt IS NOT NULL""")
    assert rows
    for r in rows:
        assert abs(r["q_total"] - r["annual"]) <= max(1.0, 1e-4 * r["annual"])


def test_model_tables_use_annual_rows_only():
    assert q("SELECT COUNT(*) AS n FROM annual")[0]["n"] == q(
        """SELECT COUNT(*) AS n FROM crops WHERE period_type = 'annual'
           AND (production_mt IS NOT NULL OR area_harvested_ha IS NOT NULL)""")[0]["n"]


def test_regions_sum_to_national_after_harmonization():
    rows = q("""SELECT year,
                SUM(CASE WHEN level = 'region' THEN prod_t END) AS reg,
                SUM(CASE WHEN level = 'national' THEN prod_t END) AS nat
                FROM panel WHERE croptype = 'Palay' GROUP BY year""")
    for r in rows:
        assert abs(r["reg"] - r["nat"]) / r["nat"] < 1e-6


def test_nir_has_full_history_after_harmonization():
    n = q("SELECT COUNT(*) AS n FROM features WHERE geo = 'NEGROS ISLAND REGION' AND crop = 'Palay'")[0]["n"]
    assert n == 39


def test_feature_table_is_small():
    assert q("SELECT COUNT(*) AS n FROM features")[0]["n"] < 2000


def test_every_sql_file_renders_its_parameters():
    params = {"crop": "Palay", "region": "ALL", "year_from": 2010, "year_to": 2025, "metric": "production_mt",
              "year": 2025, "bin_width": 0.25}
    for name in ("overview/trend", "overview/kpis", "insights/treemap"):
        rows, sql = db.run_sql(name, params)
        assert rows and "$" not in db.strip_comments(sql)
