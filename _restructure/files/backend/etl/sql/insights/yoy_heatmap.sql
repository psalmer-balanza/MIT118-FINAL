-- Year-on-year change in regional yield. Years where many regions drop together point to weather shocks.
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
           yield / NULLIF(LAG(yield) OVER (PARTITION BY region ORDER BY year), 0) - 1 AS yoy
    FROM r
)
SELECT chg.*,
       AVG(yoy) OVER (PARTITION BY year) AS year_avg_yoy,
       AVG(yield) OVER (PARTITION BY region) AS region_avg_yield
FROM chg
WHERE year >= $year_from AND yoy IS NOT NULL
ORDER BY region_avg_yield DESC, year
