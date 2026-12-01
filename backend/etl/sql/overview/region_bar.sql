-- Production by region and subtype summed over the year range, with share and change from the base year
-- (first year of the range, or the prior year when the range is a single year) to the last year.
WITH annual AS (
    SELECT c.region, l.region_code, c.crop_subtype, c.year, c.production_mt
    FROM crops c
    JOIN region_lookup l USING (region)
    WHERE c.crop = $crop
      AND c.crop_subtype <> 'All'
      AND c.geo_level = 'region'
      AND c.period_type = 'annual'
      AND c.year BETWEEN LEAST($year_from, $base_year) AND $year_to
      AND c.production_mt IS NOT NULL
),
cur AS (
    SELECT region, region_code, crop_subtype,
           SUM(production_mt) FILTER (WHERE year BETWEEN $year_from AND $year_to) AS production_mt,
           SUM(production_mt) FILTER (WHERE year = $year_to) AS last_mt,
           SUM(production_mt) FILTER (WHERE year = $base_year) AS base_mt,
           COUNT(DISTINCT year) FILTER (WHERE year BETWEEN $year_from AND $year_to) AS years
    FROM annual
    GROUP BY ALL
    HAVING production_mt IS NOT NULL
)
SELECT
    region,
    region_code,
    crop_subtype,
    production_mt,
    production_mt / SUM(production_mt) OVER (PARTITION BY crop_subtype) AS share_of_subtype,
    last_mt / NULLIF(base_mt, 0) - 1 AS change,
    years,
    SUM(production_mt) OVER (PARTITION BY region) AS region_total
FROM cur
ORDER BY region_total DESC, crop_subtype
