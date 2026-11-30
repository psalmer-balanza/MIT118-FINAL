-- Provinces with the region they report under (provinces that moved region appear under both).
SELECT DISTINCT c.region, l.region_code, c.geolocation AS province
FROM crops c
JOIN region_lookup l USING (region)
WHERE c.geo_level = 'province' AND c.period_type = 'annual' AND c.production_mt IS NOT NULL
ORDER BY l.region_code, province
