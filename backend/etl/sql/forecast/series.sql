-- One harmonized annual series (national or one region) for the forecast model.
SELECT year, prod_t, area_ha, yield_t_ha, main_share, prod_ma5, boundary_adjusted
FROM features
WHERE geo = $geo AND crop = $crop
ORDER BY year
