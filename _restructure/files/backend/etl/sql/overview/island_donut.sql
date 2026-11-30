-- Share of production by island group (Luzon, Visayas, Mindanao) for the last year of the range.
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
    production_mt / NULLIF(prev_mt, 0) - 1 AS yoy_change,
    regions
FROM grp
WHERE production_mt IS NOT NULL
ORDER BY CASE island_group WHEN 'Luzon' THEN 1 WHEN 'Visayas' THEN 2 ELSE 3 END
