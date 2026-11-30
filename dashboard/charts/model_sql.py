"""DuckDB SQL for the shortfall early-warning model: feature engineering and evaluation tables.

Features are built in SQL from the quarterly series. Out-of-fold predictions from model.py are
registered as a DuckDB view named preds, and every diagnostic chart table is aggregated from it in SQL.
"""
from . import queries

# Province-year feature table. Only data known by the end of quarter $cutoff of each year is used
# (plus complete earlier years). Target: full-year yield below (1 - $drop) x the prior 3-year average.
FEATURES_SQL = """
WITH q AS (
    SELECT crop_subtype, geo_level, region, geolocation, year, period_no, production_mt, area_harvested_ha
    FROM crops
    WHERE crop = $crop AND period_type = 'quarter'
),
ytd AS (
    SELECT region, geolocation, year,
           SUM(production_mt) FILTER (WHERE period_no <= $cutoff)
             / NULLIF(SUM(area_harvested_ha) FILTER (WHERE period_no <= $cutoff), 0) AS ytd_yield,
           SUM(area_harvested_ha) FILTER (WHERE period_no <= $cutoff) AS ytd_area,
           SUM(area_harvested_ha) FILTER (WHERE period_no > $cutoff)
             / NULLIF(SUM(area_harvested_ha), 0) AS late_area_share,
           CASE WHEN COUNT(production_mt) = 4 THEN SUM(production_mt) / NULLIF(SUM(area_harvested_ha), 0) END AS yield
    FROM q
    WHERE crop_subtype = 'All' AND geo_level = 'province'
    GROUP BY ALL
),
sub AS (
    SELECT region, geolocation, year,
           SUM(area_harvested_ha) FILTER (WHERE crop_subtype IN ('Irrigated', 'Yellow'))
             / NULLIF(SUM(area_harvested_ha), 0) AS sub_share
    FROM q
    WHERE crop_subtype <> 'All' AND geo_level = 'province' AND period_no <= $cutoff
    GROUP BY ALL
),
wider AS (
    SELECT CASE WHEN geo_level = 'region' THEN geolocation END AS region, year,
           SUM(production_mt) / NULLIF(SUM(area_harvested_ha), 0) AS ytd_yield
    FROM q
    WHERE crop_subtype = 'All' AND geo_level IN ('region', 'national') AND period_no <= $cutoff
    GROUP BY ALL
),
wider_hist AS (
    SELECT region, year,
           ytd_yield / AVG(ytd_yield) OVER (PARTITION BY region ORDER BY year
                                            ROWS BETWEEN 3 PRECEDING AND 1 PRECEDING) - 1 AS anom
    FROM wider
),
hist AS (
    SELECT y.*, sub.sub_share,
        AVG(ytd_yield)       OVER w3 AS ytd_yield_base,
        AVG(ytd_area)        OVER w3 AS ytd_area_base,
        AVG(yield)           OVER w3 AS yield_base,
        AVG(late_area_share) OVER w3 AS late_share_base,
        LAG(yield)           OVER w  AS yield_prev,
        AVG(yield) OVER (w ROWS BETWEEN 4 PRECEDING AND 2 PRECEDING) AS yield_prev_base,
        STDDEV_SAMP(yield)   OVER w5 / NULLIF(AVG(yield) OVER w5, 0) AS yield_cv,
        REGR_SLOPE(yield, year) OVER w5 / NULLIF(AVG(yield) OVER w5, 0) AS yield_trend,
        COUNT(yield)         OVER w3 AS n_hist
    FROM ytd y
    LEFT JOIN sub USING (region, geolocation, year)
    WINDOW w  AS (PARTITION BY y.region, y.geolocation ORDER BY y.year),
           w3 AS (w ROWS BETWEEN 3 PRECEDING AND 1 PRECEDING),
           w5 AS (w ROWS BETWEEN 5 PRECEDING AND 1 PRECEDING)
)
SELECT
    h.region, l.region_code, h.geolocation AS province, h.year,
    h.ytd_yield / NULLIF(h.ytd_yield_base, 0) - 1 AS ytd_yield_anom,
    h.ytd_area / NULLIF(h.ytd_area_base, 0) - 1 AS ytd_area_anom,
    r.anom AS region_ytd_anom,
    n.anom AS national_ytd_anom,
    h.yield_prev / NULLIF(h.yield_prev_base, 0) - 1 AS prev_year_anom,
    h.yield_trend,
    h.yield_cv,
    h.late_share_base AS late_area_share,
    h.sub_share AS irrigated_share,
    h.yield, h.yield_base,
    h.yield / NULLIF(h.yield_base, 0) - 1 AS yield_anom,
    CASE WHEN h.yield IS NOT NULL THEN (h.yield < (1 - $drop) * h.yield_base)::INT END AS shortfall
FROM hist h
JOIN region_lookup l USING (region)
LEFT JOIN wider_hist r ON r.region = h.region AND r.year = h.year
LEFT JOIN wider_hist n ON n.region IS NULL AND n.year = h.year
WHERE h.n_hist = 3 AND h.ytd_yield IS NOT NULL AND h.ytd_yield_base > 0 AND h.yield_prev_base > 0
  AND h.yield_cv IS NOT NULL
ORDER BY h.year, h.region, h.geolocation
"""

# Threshold sweep: confusion counts at every cut-off from 0.01 to 0.99.
SWEEP_SQL = """
WITH t AS (
    SELECT i / 100 AS threshold FROM range(1, 100) r(i)
),
scored AS (
    SELECT score, shortfall FROM preds
    WHERE shortfall IS NOT NULL AND year BETWEEN $year_from AND $year_to
),
counts AS (
    SELECT t.threshold,
           COUNT(*) FILTER (WHERE s.score >= t.threshold AND s.shortfall = 1) AS tp,
           COUNT(*) FILTER (WHERE s.score >= t.threshold AND s.shortfall = 0) AS fp,
           COUNT(*) FILTER (WHERE s.score <  t.threshold AND s.shortfall = 1) AS fn,
           COUNT(*) FILTER (WHERE s.score <  t.threshold AND s.shortfall = 0) AS tn
    FROM t CROSS JOIN scored s
    GROUP BY t.threshold
)
SELECT *,
       tp / NULLIF(tp + fn, 0) AS tpr,
       fp / NULLIF(fp + tn, 0) AS fpr,
       tp / NULLIF(tp + fp, 0) AS precision,
       (tp + fp) / (tp + fp + fn + tn) AS flagged_share,
       fp * $cost_fp + fn * $cost_fn AS cost,
       (tp + fn) * $cost_fn AS cost_flag_none,
       (fp + tn) * $cost_fp AS cost_flag_all
FROM counts
ORDER BY threshold
"""

# Cumulative gains and lift by risk ventile (top 5%, 10%, ... of province-years by score).
LIFT_SQL = """
WITH scored AS (
    SELECT score, shortfall,
           NTILE(20) OVER (ORDER BY score DESC, province, year) AS bucket
    FROM preds
    WHERE shortfall IS NOT NULL AND year BETWEEN $year_from AND $year_to
),
b AS (
    SELECT bucket, COUNT(*) AS n, SUM(shortfall) AS hits, MIN(score) AS min_score
    FROM scored GROUP BY bucket
)
SELECT bucket,
       bucket * 5 AS pct_targeted,
       min_score,
       SUM(hits) OVER (ORDER BY bucket) / SUM(hits) OVER () AS gain,
       (SUM(hits) OVER (ORDER BY bucket) / SUM(n) OVER (ORDER BY bucket))
         / (SUM(hits) OVER () / SUM(n) OVER ()) AS lift,
       hits / n AS bucket_rate
FROM b
ORDER BY bucket
"""

# Errors by region at the chosen threshold (structural view for cross-filtering).
REGION_ERRORS_SQL = """
SELECT region, region_code,
       COUNT(*) AS n,
       SUM(shortfall) AS shortfalls,
       COUNT(*) FILTER (WHERE score >= $threshold AND shortfall = 1) AS tp,
       COUNT(*) FILTER (WHERE score >= $threshold AND shortfall = 0) AS fp,
       COUNT(*) FILTER (WHERE score <  $threshold AND shortfall = 1) AS fn,
       (COUNT(*) FILTER (WHERE score >= $threshold AND shortfall = 0)
        + COUNT(*) FILTER (WHERE score < $threshold AND shortfall = 1)) / COUNT(*) AS error_rate
FROM preds
WHERE shortfall IS NOT NULL AND year BETWEEN $year_from AND $year_to
GROUP BY region, region_code
ORDER BY error_rate DESC, region_code
"""

# One province's history: actual yield, shortfall line and model risk per year (incl. the open year).
TIMELINE_SQL = """
SELECT year, yield, yield_base,
       (1 - $drop) * yield_base AS shortfall_line,
       yield_anom, shortfall, score, score_lo, score_hi, is_outlook
FROM preds
WHERE region = $region AND province = $province
ORDER BY year
"""


def features(crop, cutoff, drop):
    params = {"crop": crop, "cutoff": int(cutoff), "drop": float(drop)}
    return queries.run(FEATURES_SQL, params), queries.render(FEATURES_SQL, params)


def run_on(preds, sql, params):
    """Run SQL against the predictions DataFrame, registered as the view preds."""
    used = {k: v for k, v in params.items() if "$" + k in sql}
    cur = queries.connection().cursor()
    try:
        cur.register("preds", preds)
        return cur.execute(sql, used).df(), queries.render(sql, params)
    finally:
        cur.close()


def sweep(preds, year_from, year_to, cost_fp, cost_fn):
    return run_on(preds, SWEEP_SQL, {"year_from": year_from, "year_to": year_to,
                                     "cost_fp": float(cost_fp), "cost_fn": float(cost_fn)})


def lift(preds, year_from, year_to):
    return run_on(preds, LIFT_SQL, {"year_from": year_from, "year_to": year_to})


def region_errors(preds, year_from, year_to, threshold):
    return run_on(preds, REGION_ERRORS_SQL, {"year_from": year_from, "year_to": year_to,
                                             "threshold": float(threshold)})


def timeline(preds, region, province, drop):
    return run_on(preds, TIMELINE_SQL, {"region": region, "province": province, "drop": float(drop)})
