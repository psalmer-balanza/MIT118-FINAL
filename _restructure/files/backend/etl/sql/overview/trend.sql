-- Annual trend of the chosen measure with a 5-year moving average, least-squares trendline
-- and years that fell below 95% of the moving average.
WITH series AS (
    SELECT year,
           SUM(CASE $metric
                   WHEN 'area_harvested_ha' THEN area_harvested_ha
                   WHEN 'yield_mt_per_ha' THEN yield_mt_per_ha
                   ELSE production_mt END) AS value
    FROM crops
    WHERE crop = $crop
      AND crop_subtype = 'All'
      AND period_type = 'annual'
      AND year BETWEEN $year_from AND $year_to
      AND (($region = 'ALL' AND geo_level = 'national')
           OR (geo_level = 'region' AND geolocation = $region))
    GROUP BY year
    HAVING value IS NOT NULL
),
stats AS (
    SELECT
        year,
        value,
        AVG(value) OVER (ORDER BY year ROWS BETWEEN 4 PRECEDING AND CURRENT ROW) AS moving_avg_5y,
        REGR_INTERCEPT(value, year) OVER () + REGR_SLOPE(value, year) OVER () * year AS trend,
        REGR_SLOPE(value, year) OVER () AS slope_per_year,
        REGR_R2(value, year) OVER () AS r2,
        value / NULLIF(LAG(value) OVER (ORDER BY year), 0) - 1 AS yoy_change
    FROM series
)
SELECT *,
       value < 0.95 * moving_avg_5y AS below_threshold
FROM stats
ORDER BY year
