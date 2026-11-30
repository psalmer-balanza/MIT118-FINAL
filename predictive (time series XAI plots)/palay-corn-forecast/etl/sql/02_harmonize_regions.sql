-- 02  TRANSFORM: harmonize regional boundaries to the latest map
-- Negros Island Region (NIR) only exists from 2024. Before that its provinces were
-- reported under Western Visayas (Negros Occidental) and Central Visayas
-- (Negros Oriental, Siquijor). A forecasting model needs one consistent series per
-- region, so every past year is re-mapped to each province's LATEST region:
--   harmonized(region, year) = reported(region, year)
--                            + provinces that belong here now but were elsewhere then
--                            - provinces that were here then but belong elsewhere now

-- latest region of every province (region of its last year with data)
DROP TABLE IF EXISTS prov_parent;
CREATE TABLE prov_parent AS
WITH last_year AS (
    SELECT geo, MAX(year) AS y
    FROM annual
    WHERE geo_level = 'province' AND prod_t IS NOT NULL
    GROUP BY geo
)
SELECT DISTINCT a.geo, a.region AS latest_region
FROM annual a
JOIN last_year l ON a.geo = l.geo AND a.year = l.y
WHERE a.geo_level = 'province' AND a.prod_t IS NOT NULL;

-- signed adjustments per region x croptype x year
DROP TABLE IF EXISTS boundary_adj;
CREATE TABLE boundary_adj AS
SELECT region, croptype, year,
       SUM(d_prod) AS d_prod,
       SUM(d_area) AS d_area
FROM (
    SELECT p.latest_region AS region, a.croptype, a.year,
           a.prod_t AS d_prod, a.area_ha AS d_area
    FROM annual a JOIN prov_parent p ON a.geo = p.geo
    WHERE a.geo_level = 'province' AND a.region <> p.latest_region
    UNION ALL
    SELECT a.region, a.croptype, a.year,
           -a.prod_t, -a.area_ha
    FROM annual a JOIN prov_parent p ON a.geo = p.geo
    WHERE a.geo_level = 'province' AND a.region <> p.latest_region
) moves
GROUP BY region, croptype, year;

-- harmonized panel: 17 regions + national, 6 croptypes, every year
DROP TABLE IF EXISTS panel;
CREATE TABLE panel AS
WITH reg AS (
    SELECT geo AS region, croptype, year, prod_t, area_ha
    FROM annual WHERE geo_level = 'region'
),
keys AS (
    SELECT region, croptype, year FROM reg
    UNION
    SELECT region, croptype, year FROM boundary_adj
)
SELECT k.region                                       AS geo,
       'region'                                       AS level,
       k.croptype,
       k.year,
       COALESCE(r.prod_t, 0)  + COALESCE(b.d_prod, 0) AS prod_t,
       COALESCE(r.area_ha, 0) + COALESCE(b.d_area, 0) AS area_ha,
       CASE WHEN b.region IS NULL THEN 0 ELSE 1 END   AS boundary_adjusted
FROM keys k
LEFT JOIN reg r          ON r.region = k.region AND r.croptype = k.croptype AND r.year = k.year
LEFT JOIN boundary_adj b ON b.region = k.region AND b.croptype = k.croptype AND b.year = k.year
UNION ALL
SELECT geo, 'national', croptype, year, prod_t, area_ha, 0
FROM annual
WHERE geo_level = 'national';
