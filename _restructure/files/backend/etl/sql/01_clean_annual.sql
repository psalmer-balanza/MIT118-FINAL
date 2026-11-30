-- 01  CLEAN (annual model input)
-- Keep only annual rows (quarters/semesters are sub-totals of the same year),
-- cast measures to numbers and drop rows that carry no values at all.
-- Provinces that changed region (e.g. Negros Occidental -> NIR in 2024) are listed
-- under BOTH regions with values only in the years they belonged there; the
-- "IS NOT NULL" filter removes the empty duplicates.
DROP TABLE IF EXISTS annual;
CREATE TABLE annual AS
SELECT
    geo_level,
    region,
    geolocation                       AS geo,
    croptype,
    CAST(year AS INTEGER)             AS year,
    CAST(production_mt AS DOUBLE)     AS prod_t,
    CAST(area_harvested_ha AS DOUBLE) AS area_ha
FROM crops
WHERE period_type = 'annual'
  AND (production_mt IS NOT NULL OR area_harvested_ha IS NOT NULL);
