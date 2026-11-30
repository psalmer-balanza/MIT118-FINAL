-- 03  FEATURE ENGINEERING (window functions)
-- One row per geo x crop (Palay, Corn) x year with:
--   yield_t_ha        production / area (recomputed; the published yield column is ~18% blank)
--   main_share        irrigated share of palay, or yellow share of corn
--   yield_lag1        last year's yield                       (LAG)
--   area_yoy          growth of area harvested vs last year   (LAG)
--   prod_yoy          growth of production vs last year       (LAG)
--   prod_ma5          5-year trailing moving average           (AVG OVER ROWS)
DROP TABLE IF EXISTS features;
CREATE TABLE features AS
WITH base AS (
    SELECT geo, level, croptype AS crop, year, prod_t, area_ha, boundary_adjusted,
           prod_t / NULLIF(area_ha, 0) AS yield_t_ha
    FROM panel
    WHERE croptype IN ('Palay', 'Corn') AND prod_t > 0
),
sub AS (
    SELECT t.geo, t.croptype AS crop, t.year,
           s.prod_t / NULLIF(t.prod_t, 0) AS main_share
    FROM panel t
    JOIN panel s
      ON s.geo = t.geo AND s.year = t.year
     AND s.croptype = CASE t.croptype WHEN 'Palay' THEN 'Irrigated Palay' ELSE 'Yellow Corn' END
    WHERE t.croptype IN ('Palay', 'Corn')
)
SELECT b.geo, b.level, b.crop, b.year, b.prod_t, b.area_ha, b.yield_t_ha, b.boundary_adjusted,
       s.main_share,
       LAG(b.yield_t_ha) OVER w                         AS yield_lag1,
       b.area_ha / NULLIF(LAG(b.area_ha) OVER w, 0) - 1 AS area_yoy,
       b.prod_t  / NULLIF(LAG(b.prod_t)  OVER w, 0) - 1 AS prod_yoy,
       AVG(b.prod_t) OVER (PARTITION BY b.geo, b.crop ORDER BY b.year
                           ROWS BETWEEN 4 PRECEDING AND CURRENT ROW) AS prod_ma5
FROM base b
LEFT JOIN sub s ON s.geo = b.geo AND s.crop = b.crop AND s.year = b.year
WINDOW w AS (PARTITION BY b.geo, b.crop ORDER BY b.year)
ORDER BY b.geo, b.crop, b.year;
