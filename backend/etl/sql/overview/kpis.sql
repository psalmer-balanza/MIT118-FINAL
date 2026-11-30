-- Metric cards for the current selection: last year of the range against the prior year,
-- the 5-year average, the first year of the range, and the area's share of national output.
WITH area AS (
    SELECT year, production_mt, area_harvested_ha, yield_mt_per_ha
    FROM crops
    WHERE crop = $crop
      AND crop_subtype = 'All'
      AND period_type = 'annual'
      AND (($region = 'ALL' AND geo_level = 'national')
           OR (geo_level = 'region' AND geolocation = $region))
      AND year BETWEEN $year_from - 4 AND $year_to
),
nat AS (
    SELECT year, production_mt AS national_mt
    FROM crops
    WHERE crop = $crop AND crop_subtype = 'All' AND period_type = 'annual'
      AND geo_level = 'national' AND year = $year_to
),
top_region AS (
    SELECT c.geolocation AS region, l.region_code,
           c.production_mt / SUM(c.production_mt) OVER () AS share
    FROM crops c
    JOIN region_lookup l ON l.region = c.geolocation
    WHERE c.crop = $crop AND c.crop_subtype = 'All' AND c.period_type = 'annual'
      AND c.geo_level = 'region' AND c.year = $year_to AND c.production_mt IS NOT NULL
    QUALIFY ROW_NUMBER() OVER (ORDER BY c.production_mt DESC) = 1
),
irrigated AS (
    SELECT SUM(area_harvested_ha) FILTER (WHERE crop_subtype IN ('Irrigated', 'Yellow'))
             / NULLIF(SUM(area_harvested_ha), 0) AS main_share
    FROM crops
    WHERE crop = $crop AND crop_subtype <> 'All' AND period_type = 'annual' AND year = $year_to
      AND (($region = 'ALL' AND geo_level = 'national')
           OR (geo_level = 'region' AND geolocation = $region))
)
SELECT
    $year_to AS year,
    $year_from AS year_from,
    MAX(production_mt) FILTER (WHERE year = $year_to) AS production_mt,
    MAX(production_mt) FILTER (WHERE year = $year_to - 1) AS production_prev,
    MAX(production_mt) FILTER (WHERE year = $year_from) AS production_start,
    MAX(area_harvested_ha) FILTER (WHERE year = $year_to) AS area_ha,
    MAX(area_harvested_ha) FILTER (WHERE year = $year_to - 1) AS area_prev,
    MAX(yield_mt_per_ha) FILTER (WHERE year = $year_to) AS yield_t_ha,
    AVG(yield_mt_per_ha) FILTER (WHERE year BETWEEN $year_to - 5 AND $year_to - 1) AS yield_avg5,
    (SELECT main_share FROM irrigated) AS main_share,
    MAX(production_mt) FILTER (WHERE year = $year_to) / NULLIF((SELECT national_mt FROM nat), 0) AS share_of_national,
    (SELECT region FROM top_region) AS top_region,
    (SELECT region_code FROM top_region) AS top_region_code,
    (SELECT share FROM top_region) AS top_region_share
FROM area
