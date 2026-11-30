-- Region > province share of production, with rank, cumulative share and how many provinces make half.
WITH p AS (
    SELECT c.region, l.region_code, l.island_group, c.geolocation AS province,
           c.production_mt, c.yield_mt_per_ha
    FROM crops c
    JOIN region_lookup l USING (region)
    WHERE c.crop = $crop
      AND c.crop_subtype = 'All'
      AND c.geo_level = 'province'
      AND c.period_type = 'annual'
      AND c.year = $year
      AND c.production_mt > 0
),
ranked AS (
    SELECT *,
           production_mt / SUM(production_mt) OVER () AS share,
           SUM(production_mt) OVER (ORDER BY production_mt DESC ROWS UNBOUNDED PRECEDING)
               / SUM(production_mt) OVER () AS cumulative_share,
           ROW_NUMBER() OVER (ORDER BY production_mt DESC) AS rank
    FROM p
)
SELECT *,
       COUNT(*) OVER () AS provinces,
       MIN(rank) FILTER (WHERE cumulative_share >= 0.5) OVER () AS provinces_for_half
FROM ranked
ORDER BY production_mt DESC
