-- How each region moved the sum of regional production from the prior year to the selected year.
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
