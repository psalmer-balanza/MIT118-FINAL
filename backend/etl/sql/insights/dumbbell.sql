-- Regional yield in the first and last year of the range, with the national reference.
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
SELECT r.*, yield_end - yield_start AS gain, yield_end / NULLIF(yield_start, 0) - 1 AS gain_pct,
       nat.national_start, nat.national_end
FROM r CROSS JOIN nat
WHERE yield_start IS NOT NULL AND yield_end IS NOT NULL
ORDER BY gain
