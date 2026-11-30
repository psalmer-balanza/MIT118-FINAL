"""DuckDB SQL for each chart. Every aggregation happens here; Python only draws."""
import os
import threading
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[2]
CANDIDATES = [
    ROOT / "palay_corn_combined.csv",
    ROOT / "dataset" / "palay_corn_combined.csv",
    ROOT / "combined_dataset" / "palay_corn_combined.csv",
]
DATA_PATH = Path(os.environ.get("PALAY_CORN_CSV") or next((c for c in CANDIDATES if c.exists()), CANDIDATES[0]))

_lock = threading.Lock()
_con = None


def connection():
    global _con
    with _lock:
        if _con is None:
            con = duckdb.connect()
            con.execute(
                "CREATE TABLE crops AS SELECT * FROM read_csv(?, header = true)",
                [str(DATA_PATH)],
            )
            con.execute(REGION_LOOKUP_SQL)
            _con = con
    return _con


REGION_LOOKUP_SQL = """
CREATE OR REPLACE TABLE region_lookup AS
SELECT
    region,
    CASE
        WHEN region LIKE 'BANGSAMORO%' THEN 'BARMM'
        WHEN region LIKE 'CORDILLERA%' THEN 'CAR'
        WHEN region = 'MIMAROPA REGION' THEN 'MIMAROPA'
        WHEN region = 'NEGROS ISLAND REGION' THEN 'NIR'
        ELSE regexp_extract(region, '^REGION ([IVX]+(-A)?)', 1)
    END AS region_code,
    CASE
        WHEN region LIKE 'BANGSAMORO%' OR region LIKE 'REGION IX %' OR region LIKE 'REGION X %'
          OR region LIKE 'REGION XI %' OR region LIKE 'REGION XII %' OR region LIKE 'REGION XIII %'
            THEN 'Mindanao'
        WHEN region = 'NEGROS ISLAND REGION' OR region LIKE 'REGION VI %'
          OR region LIKE 'REGION VII %' OR region LIKE 'REGION VIII %'
            THEN 'Visayas'
        ELSE 'Luzon'
    END AS island_group
FROM (SELECT DISTINCT region FROM crops WHERE geo_level = 'region')
"""

# 1. Line: annual trend with 5-year moving average, OLS trendline and shortfall markers.
TREND_SQL = """
WITH series AS (
    SELECT year, SUM({metric}) AS value
    FROM crops
    WHERE crop = $crop
      AND crop_subtype = 'All'
      AND period_type = 'annual'
      AND year BETWEEN $year_from AND $year_to
      AND (($region = 'ALL' AND geo_level = 'national')
           OR (geo_level = 'region' AND geolocation = $region))
    GROUP BY year
    HAVING SUM({metric}) IS NOT NULL
),
stats AS (
    SELECT
        year,
        value,
        AVG(value) OVER (ORDER BY year ROWS BETWEEN 4 PRECEDING AND CURRENT ROW) AS moving_avg_5y,
        REGR_INTERCEPT(value, year) OVER () + REGR_SLOPE(value, year) OVER () * year AS trend,
        REGR_SLOPE(value, year) OVER () AS slope_per_year,
        REGR_R2(value, year) OVER () AS r2,
        value / LAG(value) OVER (ORDER BY year) - 1 AS yoy_change
    FROM series
)
SELECT *,
       value < 0.95 * moving_avg_5y AS below_threshold
FROM stats
ORDER BY year
"""

# 2. Grouped bar: production by region and subtype for one year.
REGION_BAR_SQL = """
WITH cur AS (
    SELECT c.region, l.region_code, c.crop_subtype, c.production_mt
    FROM crops c
    JOIN region_lookup l USING (region)
    WHERE c.crop = $crop
      AND c.crop_subtype <> 'All'
      AND c.geo_level = 'region'
      AND c.period_type = 'annual'
      AND c.year = $year
      AND c.production_mt IS NOT NULL
),
prev AS (
    SELECT region, crop_subtype, production_mt AS prev_mt
    FROM crops
    WHERE crop = $crop
      AND crop_subtype <> 'All'
      AND geo_level = 'region'
      AND period_type = 'annual'
      AND year = $year - 1
)
SELECT
    cur.region,
    cur.region_code,
    cur.crop_subtype,
    cur.production_mt,
    cur.production_mt / SUM(cur.production_mt) OVER (PARTITION BY cur.crop_subtype) AS share_of_subtype,
    cur.production_mt / prev.prev_mt - 1 AS yoy_change,
    SUM(cur.production_mt) OVER (PARTITION BY cur.region) AS region_total
FROM cur
LEFT JOIN prev USING (region, crop_subtype)
ORDER BY region_total DESC, cur.crop_subtype
"""

# 3. Donut: share of production by island group for one year.
ISLAND_SHARE_SQL = """
WITH grp AS (
    SELECT l.island_group,
           SUM(c.production_mt) FILTER (WHERE c.year = $year) AS production_mt,
           SUM(c.production_mt) FILTER (WHERE c.year = $year - 1) AS prev_mt,
           COUNT(DISTINCT c.region) FILTER (WHERE c.year = $year AND c.production_mt IS NOT NULL) AS regions
    FROM crops c
    JOIN region_lookup l USING (region)
    WHERE c.crop = $crop
      AND c.crop_subtype = 'All'
      AND c.geo_level = 'region'
      AND c.period_type = 'annual'
      AND c.year IN ($year, $year - 1)
    GROUP BY l.island_group
)
SELECT
    island_group,
    production_mt,
    production_mt / SUM(production_mt) OVER () AS share,
    production_mt / prev_mt - 1 AS yoy_change,
    regions
FROM grp
WHERE production_mt IS NOT NULL
ORDER BY CASE island_group WHEN 'Luzon' THEN 1 WHEN 'Visayas' THEN 2 ELSE 3 END
"""

# 4. Histogram: distribution of provincial annual yield, binned in SQL.
YIELD_HIST_SQL = """
WITH prov AS (
    SELECT geolocation, yield_mt_per_ha AS yield
    FROM crops
    WHERE crop = $crop
      AND crop_subtype = 'All'
      AND geo_level = 'province'
      AND period_type = 'annual'
      AND year = $year
      AND yield_mt_per_ha IS NOT NULL
      AND ($region = 'ALL' OR region = $region)
),
summary AS (
    SELECT AVG(yield) AS mean_yield,
           MEDIAN(yield) AS median_yield,
           STDDEV_SAMP(yield) AS sd_yield,
           COUNT(*) AS provinces
    FROM prov
),
binned AS (
    SELECT FLOOR(yield / $bin_width) * $bin_width AS bin_start,
           COUNT(*) AS provinces_in_bin,
           STRING_AGG(geolocation, ', ' ORDER BY yield DESC) AS province_list
    FROM prov
    GROUP BY 1
)
SELECT b.bin_start,
       b.bin_start + $bin_width AS bin_end,
       b.provinces_in_bin,
       b.province_list,
       s.mean_yield, s.median_yield, s.sd_yield, s.provinces
FROM binned b CROSS JOIN summary s
ORDER BY b.bin_start
"""

# 5. Box plot: quarterly provincial yield, five-number summary computed in SQL.
QUARTER_BOX_SQL = """
WITH prov AS (
    SELECT period, geolocation, yield_mt_per_ha AS yield
    FROM crops
    WHERE crop = $crop
      AND crop_subtype = 'All'
      AND geo_level = 'province'
      AND period_type = 'quarter'
      AND year = $year
      AND yield_mt_per_ha IS NOT NULL
      AND ($region = 'ALL' OR region = $region)
),
q AS (
    SELECT period,
           QUANTILE_CONT(yield, 0.25) AS q1,
           MEDIAN(yield) AS median,
           QUANTILE_CONT(yield, 0.75) AS q3,
           AVG(yield) AS mean,
           COUNT(*) AS provinces
    FROM prov
    GROUP BY period
),
fenced AS (
    SELECT q.*,
           MIN(p.yield) FILTER (WHERE p.yield >= q.q1 - 1.5 * (q.q3 - q.q1)) AS lower_fence,
           MAX(p.yield) FILTER (WHERE p.yield <= q.q3 + 1.5 * (q.q3 - q.q1)) AS upper_fence
    FROM q JOIN prov p USING (period)
    GROUP BY ALL
)
SELECT f.*,
       (SELECT AVG(yield) FROM prov) AS overall_mean,
       COALESCE(LIST(p.yield ORDER BY p.yield) FILTER (WHERE p.yield < f.lower_fence OR p.yield > f.upper_fence), []) AS outliers,
       COALESCE(LIST(p.geolocation ORDER BY p.yield) FILTER (WHERE p.yield < f.lower_fence OR p.yield > f.upper_fence), []) AS outlier_names
FROM fenced f JOIN prov p USING (period)
GROUP BY ALL
ORDER BY period
"""

REGIONS_SQL = """
SELECT DISTINCT c.geolocation AS region, l.region_code
FROM crops c JOIN region_lookup l ON l.region = c.geolocation
WHERE c.geo_level = 'region'
ORDER BY c.geolocation
"""

YEARS_SQL = """
SELECT MIN(year) AS first_year, MAX(year) AS last_year
FROM crops
WHERE period_type = 'annual' AND production_mt IS NOT NULL
"""

METRICS = {
    "production_mt": "Production (metric tons)",
    "area_harvested_ha": "Area harvested (hectares)",
    "yield_mt_per_ha": "Yield (t/ha)",
}


def _literal(v):
    if isinstance(v, str):
        return "'" + v.replace("'", "''") + "'"
    return str(v)


def render(sql, params):
    """SQL as it runs, with parameter values inlined for the query preview."""
    out = sql
    for key in sorted(params, key=len, reverse=True):
        out = out.replace("$" + key, _literal(params[key]))
    return out.strip()


def run(sql, params=None):
    params = params or {}
    used = {k: v for k, v in params.items() if "$" + k in sql}
    cur = connection().cursor()
    try:
        return cur.execute(sql, used).df()
    finally:
        cur.close()


def trend(crop, region, year_from, year_to, metric):
    if metric not in METRICS:
        metric = "production_mt"
    sql = TREND_SQL.format(metric=metric)
    p = {"crop": crop, "region": region, "year_from": year_from, "year_to": year_to}
    return run(sql, p), render(sql, p)


def region_bar(crop, year):
    p = {"crop": crop, "year": year}
    return run(REGION_BAR_SQL, p), render(REGION_BAR_SQL, p)


def island_share(crop, year):
    p = {"crop": crop, "year": year}
    return run(ISLAND_SHARE_SQL, p), render(ISLAND_SHARE_SQL, p)


def yield_hist(crop, region, year, bin_width=0.25):
    p = {"crop": crop, "region": region, "year": year, "bin_width": bin_width}
    return run(YIELD_HIST_SQL, p), render(YIELD_HIST_SQL, p)


def quarter_box(crop, region, year):
    p = {"crop": crop, "region": region, "year": year}
    return run(QUARTER_BOX_SQL, p), render(QUARTER_BOX_SQL, p)


def regions():
    return run(REGIONS_SQL)


def year_bounds():
    row = run(YEARS_SQL).iloc[0]
    return int(row.first_year), int(row.last_year)


# ---------------------------------------------------------------------------
# More insights tab
# ---------------------------------------------------------------------------

# 6. Heatmap: share of each year's harvest that falls in each quarter.
SEASON_HEATMAP_SQL = """
WITH q AS (
    SELECT year, period, SUM(production_mt) AS production_mt
    FROM crops
    WHERE crop = $crop
      AND crop_subtype = 'All'
      AND geo_level = 'national'
      AND period_type = 'quarter'
      AND year BETWEEN $year_from AND $year_to
    GROUP BY year, period
),
complete AS (
    SELECT year FROM q WHERE production_mt IS NOT NULL GROUP BY year HAVING COUNT(*) = 4
)
SELECT q.year, q.period, q.production_mt,
       q.production_mt / SUM(q.production_mt) OVER (PARTITION BY q.year) AS share
FROM q JOIN complete USING (year)
ORDER BY q.year, q.period
"""

# 7. 100% stacked area: subtype mix of production and area over time.
SUBTYPE_MIX_SQL = """
SELECT year, crop_subtype,
       production_mt,
       area_harvested_ha,
       yield_mt_per_ha,
       production_mt / SUM(production_mt) OVER (PARTITION BY year) AS production_share,
       area_harvested_ha / SUM(area_harvested_ha) OVER (PARTITION BY year) AS area_share
FROM crops
WHERE crop = $crop
  AND crop_subtype <> 'All'
  AND geo_level = 'national'
  AND period_type = 'annual'
  AND year BETWEEN $year_from AND $year_to
  AND production_mt IS NOT NULL
ORDER BY year, crop_subtype
"""

# 8. Dumbbell: regional yield in the first vs last year of the range.
YIELD_DUMBBELL_SQL = """
WITH r AS (
    SELECT c.geolocation AS region, l.region_code,
           MAX(c.yield_mt_per_ha) FILTER (WHERE c.year = $year_from) AS yield_start,
           MAX(c.yield_mt_per_ha) FILTER (WHERE c.year = $year_to) AS yield_end
    FROM crops c
    JOIN region_lookup l ON l.region = c.geolocation
    WHERE c.crop = $crop
      AND c.crop_subtype = 'All'
      AND c.geo_level = 'region'
      AND c.period_type = 'annual'
      AND c.year IN ($year_from, $year_to)
    GROUP BY ALL
),
nat AS (
    SELECT MAX(yield_mt_per_ha) FILTER (WHERE year = $year_from) AS national_start,
           MAX(yield_mt_per_ha) FILTER (WHERE year = $year_to) AS national_end
    FROM crops
    WHERE crop = $crop AND crop_subtype = 'All' AND geo_level = 'national'
      AND period_type = 'annual' AND year IN ($year_from, $year_to)
)
SELECT r.*, yield_end - yield_start AS gain, yield_end / yield_start - 1 AS gain_pct,
       nat.national_start, nat.national_end
FROM r CROSS JOIN nat
WHERE yield_start IS NOT NULL AND yield_end IS NOT NULL
ORDER BY gain
"""

# 9. Waterfall: how each region moved national production from the prior year.
REGION_WATERFALL_SQL = """
WITH r AS (
    SELECT c.geolocation AS region, l.region_code,
           MAX(c.production_mt) FILTER (WHERE c.year = $year - 1) AS prev_mt,
           MAX(c.production_mt) FILTER (WHERE c.year = $year) AS cur_mt
    FROM crops c
    JOIN region_lookup l ON l.region = c.geolocation
    WHERE c.crop = $crop
      AND c.crop_subtype = 'All'
      AND c.geo_level = 'region'
      AND c.period_type = 'annual'
      AND c.year IN ($year - 1, $year)
    GROUP BY ALL
)
SELECT region, region_code,
       COALESCE(prev_mt, 0) AS prev_mt,
       COALESCE(cur_mt, 0) AS cur_mt,
       COALESCE(cur_mt, 0) - COALESCE(prev_mt, 0) AS change_mt,
       SUM(COALESCE(prev_mt, 0)) OVER () AS total_prev,
       SUM(COALESCE(cur_mt, 0)) OVER () AS total_cur
FROM r
ORDER BY change_mt DESC
"""

# 10. Treemap: region > province share of production, with concentration stats.
CONCENTRATION_TREEMAP_SQL = """
WITH p AS (
    SELECT c.region, l.region_code, l.island_group, c.geolocation AS province,
           c.production_mt, c.yield_mt_per_ha
    FROM crops c
    JOIN region_lookup l USING (region)
    WHERE c.crop = $crop
      AND c.crop_subtype = 'All'
      AND c.geo_level = 'province'
      AND c.period_type = 'annual'
      AND c.year = $year
      AND c.production_mt > 0
),
ranked AS (
    SELECT *,
           production_mt / SUM(production_mt) OVER () AS share,
           SUM(production_mt) OVER (ORDER BY production_mt DESC ROWS UNBOUNDED PRECEDING)
               / SUM(production_mt) OVER () AS cumulative_share,
           ROW_NUMBER() OVER (ORDER BY production_mt DESC) AS rank
    FROM p
)
SELECT *,
       COUNT(*) OVER () AS provinces,
       MIN(rank) FILTER (WHERE cumulative_share >= 0.5) OVER () AS provinces_for_half
FROM ranked
ORDER BY production_mt DESC
"""

# 11. Diverging heatmap: year-on-year change in regional yield (weather shocks).
YIELD_SHOCK_SQL = """
WITH r AS (
    SELECT c.geolocation AS region, l.region_code, c.year, c.yield_mt_per_ha AS yield
    FROM crops c
    JOIN region_lookup l ON l.region = c.geolocation
    WHERE c.crop = $crop
      AND c.crop_subtype = 'All'
      AND c.geo_level = 'region'
      AND c.period_type = 'annual'
      AND c.year BETWEEN $year_from - 1 AND $year_to
      AND c.yield_mt_per_ha IS NOT NULL
),
chg AS (
    SELECT region, region_code, year, yield,
           yield / LAG(yield) OVER (PARTITION BY region ORDER BY year) - 1 AS yoy
    FROM r
)
SELECT chg.*,
       AVG(yoy) OVER (PARTITION BY year) AS year_avg_yoy,
       AVG(yield) OVER (PARTITION BY region) AS region_avg_yield
FROM chg
WHERE year >= $year_from AND yoy IS NOT NULL
ORDER BY region_avg_yield DESC, year
"""


def season_heatmap(crop, year_from, year_to):
    p = {"crop": crop, "year_from": year_from, "year_to": year_to}
    return run(SEASON_HEATMAP_SQL, p), render(SEASON_HEATMAP_SQL, p)


def subtype_mix(crop, year_from, year_to):
    p = {"crop": crop, "year_from": year_from, "year_to": year_to}
    return run(SUBTYPE_MIX_SQL, p), render(SUBTYPE_MIX_SQL, p)


def yield_dumbbell(crop, year_from, year_to):
    p = {"crop": crop, "year_from": year_from, "year_to": year_to}
    return run(YIELD_DUMBBELL_SQL, p), render(YIELD_DUMBBELL_SQL, p)


def region_waterfall(crop, year):
    p = {"crop": crop, "year": year}
    return run(REGION_WATERFALL_SQL, p), render(REGION_WATERFALL_SQL, p)


def concentration_treemap(crop, year):
    p = {"crop": crop, "year": year}
    return run(CONCENTRATION_TREEMAP_SQL, p), render(CONCENTRATION_TREEMAP_SQL, p)


def yield_shocks(crop, year_from, year_to):
    p = {"crop": crop, "year_from": year_from, "year_to": year_to}
    return run(YIELD_SHOCK_SQL, p), render(YIELD_SHOCK_SQL, p)
