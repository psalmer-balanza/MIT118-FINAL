-- Input rows of the driver model behind the SHAP and partial dependence plots.
SELECT geo, crop, year, yield_t_ha, main_share, area_ha, area_yoy
FROM features
WHERE level = 'region' AND crop = $crop AND main_share IS NOT NULL AND area_yoy IS NOT NULL
ORDER BY geo, year
