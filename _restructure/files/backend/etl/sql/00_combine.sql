-- 00  EXTRACT + COMBINE
-- The two PSA OpenSTAT exports (volume of production, area harvested) are wide tables:
-- one row per croptype x geolocation, one column per "<year> Quarter|Semester <n>" or "<year> Annual".
-- This script turns them into one long table with one row per croptype x geolocation x year x period.
--   geo_level   from the leading dots: none = national, ".." = region, "...." = province
--   region      the region row above each province (provinces that moved region appear under both)
--   footnote    the "a/" .. "d/" markers PSA appends to some names
--   ".." / "/s" PSA blanks become NULL; yield = production / area, NULL when area is 0
-- The output reproduces data/processed/palay_corn_combined.csv exactly (183,120 rows).

CREATE OR REPLACE TABLE raw_production AS
SELECT row_number() OVER () AS line_no, *
FROM read_csv($production_csv, skip = 1, header = true, all_varchar = true);

CREATE OR REPLACE TABLE raw_area AS
SELECT row_number() OVER () AS line_no, *
FROM read_csv($area_csv, skip = 1, header = true, all_varchar = true);

CREATE OR REPLACE TABLE crops AS
WITH labelled AS (
    SELECT line_no,
           "Ecosystem/Croptype" AS croptype,
           CASE WHEN "Geolocation" LIKE '....%' THEN 'province'
                WHEN "Geolocation" LIKE '..%' THEN 'region'
                ELSE 'national' END AS geo_level,
           trim(regexp_replace(ltrim("Geolocation", '.'), '\s*[a-z]/$', '')) AS geolocation,
           NULLIF(regexp_extract("Geolocation", '([a-z])/$', 1), '') AS footnote
    FROM raw_production
),
with_region AS (
    SELECT *,
           CASE WHEN geo_level = 'province'
                THEN last_value(CASE WHEN geo_level <> 'province' THEN geolocation END IGNORE NULLS)
                         OVER (ORDER BY line_no ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
                ELSE geolocation END AS region
    FROM labelled
),
long_production AS (
    UNPIVOT (SELECT * EXCLUDE ("Ecosystem/Croptype", "Geolocation") FROM raw_production)
    ON COLUMNS(* EXCLUDE (line_no)) INTO NAME col VALUE production
),
long_area AS (
    UNPIVOT (SELECT * EXCLUDE ("Ecosystem/Croptype", "Geolocation") FROM raw_area)
    ON COLUMNS(* EXCLUDE (line_no)) INTO NAME col VALUE area
)
SELECT
    CASE WHEN r.croptype LIKE '%Palay' THEN 'Palay' ELSE 'Corn' END AS crop,
    CASE WHEN r.croptype IN ('Palay', 'Corn') THEN 'All' ELSE split_part(r.croptype, ' ', 1) END AS crop_subtype,
    r.croptype,
    r.geo_level,
    r.region,
    r.geolocation,
    r.footnote,
    CAST(split_part(p.col, ' ', 1) AS BIGINT) AS year,
    lower(split_part(p.col, ' ', 2)) AS period_type,
    TRY_CAST(split_part(p.col, ' ', 3) AS BIGINT) AS period_no,
    CASE split_part(p.col, ' ', 2)
        WHEN 'Quarter' THEN 'Q' || split_part(p.col, ' ', 3)
        WHEN 'Semester' THEN 'S' || split_part(p.col, ' ', 3)
        ELSE 'Annual' END AS period,
    TRY_CAST(p.production AS DOUBLE) AS production_mt,
    TRY_CAST(a.area AS DOUBLE) AS area_harvested_ha,
    ROUND(TRY_CAST(p.production AS DOUBLE) / NULLIF(TRY_CAST(a.area AS DOUBLE), 0), 4) AS yield_mt_per_ha
FROM with_region r
JOIN long_production p USING (line_no)
JOIN long_area a ON a.line_no = p.line_no AND a.col = p.col
ORDER BY r.line_no, year,
         CASE period_type WHEN 'quarter' THEN period_no WHEN 'semester' THEN 4 + period_no ELSE 7 END;

DROP TABLE raw_production;
DROP TABLE raw_area;
