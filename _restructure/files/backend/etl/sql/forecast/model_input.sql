-- Feature table used to train the driver model and run the forecast backtests (one row per area x crop x year).
SELECT geo, level, crop, year, prod_t, area_ha, yield_t_ha, boundary_adjusted, main_share,
       yield_lag1, area_yoy, prod_yoy, prod_ma5
FROM features
ORDER BY geo, crop, year
