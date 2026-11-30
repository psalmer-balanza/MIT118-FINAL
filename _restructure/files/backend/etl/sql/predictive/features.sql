-- Province-year feature table for the shortfall early-warning model.
-- Only data known by the end of quarter $cutoff of each year is used (plus complete earlier years).
-- Target: full-year yield below (1 - $drop) x the prior 3-year average.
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
