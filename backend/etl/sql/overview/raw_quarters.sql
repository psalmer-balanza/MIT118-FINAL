-- Raw PSA quarterly production for the whole country, both crops, straight from the combined table
-- (no smoothing or aggregation). Drawn on the whiteboard in the 3D office.
SELECT crop,
       year,
       period_no AS quarter,
       production_mt
FROM crops
WHERE crop_subtype = 'All'
  AND geo_level = 'national'
  AND period_type = 'quarter'
  AND production_mt IS NOT NULL
ORDER BY crop, year, quarter
