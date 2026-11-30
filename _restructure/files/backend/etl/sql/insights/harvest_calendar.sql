-- Share of each year's national harvest that falls in each quarter (complete years only).
WITH q AS (
    SELECT year, period, SUM(production_mt) AS production_mt
    FROM crops
    WHERE crop = $crop
      AND crop_subtype = 'All'
      AND geo_level = 'national'
      AND period_type = 'quarter'
      AND year BETWEEN $year_from AND $year_to
    GROUP BY year, period
),
complete AS (
    SELECT year FROM q WHERE production_mt IS NOT NULL GROUP BY year HAVING COUNT(*) = 4
)
SELECT q.year, q.period, q.production_mt,
       q.production_mt / SUM(q.production_mt) OVER (PARTITION BY q.year) AS share
FROM q JOIN complete USING (year)
ORDER BY q.year, q.period
