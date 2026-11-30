-- Regions with their code, island group and number of provinces.
SELECT l.region, l.region_code, l.island_group,
       COUNT(DISTINCT c.geolocation) FILTER (WHERE c.geo_level = 'province') AS provinces
FROM region_lookup l
LEFT JOIN crops c ON c.region = l.region AND c.period_type = 'annual' AND c.crop_subtype = 'All'
GROUP BY l.region, l.region_code, l.island_group
ORDER BY CASE l.island_group WHEN 'Luzon' THEN 1 WHEN 'Visayas' THEN 2 ELSE 3 END, l.region
