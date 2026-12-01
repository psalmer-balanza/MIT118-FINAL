-- Share of production by island group (Luzon, Visayas, Mindanao) summed over the year range, with change
-- from the base year (first year of the range, or the prior year when the range is a single year) to the last year.
WITH grp AS (
    SELECT l.island_group,
           SUM(c.production_mt) FILTER (WHERE c.year BETWEEN $year_from AND $year_to) AS production_mt,
           SUM(c.production_mt) FILTER (WHERE c.year = $year_to) AS last_mt,
           SUM(c.production_mt) FILTER (WHERE c.year = $base_year) AS base_mt,
           COUNT(DISTINCT c.region) FILTER (WHERE c.year = $year_to AND c.production_mt IS NOT NULL) AS regions
    FROM crops c
    JOIN region_lookup l USING (region)
    WHERE c.crop = $crop
      AND c.crop_subtype = 'All'
      AND c.geo_level = 'region'
      AND c.period_type = 'annual'
      AND c.year BETWEEN LEAST($year_from, $base_year) AND $year_to
    GROUP BY l.island_group
)
SELECT
    island_group,
    production_mt,
    production_mt / SUM(production_mt) OVER () AS share,
    last_mt / NULLIF(base_mt, 0) - 1 AS change,
    regions
FROM grp
WHERE production_mt IS NOT NULL
ORDER BY CASE island_group WHEN 'Luzon' THEN 1 WHEN 'Visayas' THEN 2 ELSE 3 END
