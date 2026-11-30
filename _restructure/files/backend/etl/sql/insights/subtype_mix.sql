-- Subtype mix (irrigated vs rainfed palay, white vs yellow corn) of national production and area.
SELECT year, crop_subtype,
       production_mt,
       area_harvested_ha,
       yield_mt_per_ha,
       production_mt / SUM(production_mt) OVER (PARTITION BY year) AS production_share,
       area_harvested_ha / SUM(area_harvested_ha) OVER (PARTITION BY year) AS area_share
FROM crops
WHERE crop = $crop
  AND crop_subtype <> 'All'
  AND geo_level = 'national'
  AND period_type = 'annual'
  AND year BETWEEN $year_from AND $year_to
  AND production_mt IS NOT NULL
ORDER BY year, crop_subtype
