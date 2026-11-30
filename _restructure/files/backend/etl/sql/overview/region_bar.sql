-- Production by region and subtype for the last year of the range, with share and change vs the prior year.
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
    cur.production_mt / NULLIF(prev.prev_mt, 0) - 1 AS yoy_change,
    SUM(cur.production_mt) OVER (PARTITION BY cur.region) AS region_total
FROM cur
LEFT JOIN prev USING (region, crop_subtype)
ORDER BY region_total DESC, cur.crop_subtype
