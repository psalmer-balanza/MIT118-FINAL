-- Distribution of provincial yield over the year range (total production / total area harvested per province),
-- binned in SQL, with mean, median and standard deviation.
WITH prov AS (
    SELECT geolocation,
           SUM(production_mt) / NULLIF(SUM(area_harvested_ha), 0) AS yield,
           COUNT(DISTINCT year) AS years
    FROM crops
    WHERE crop = $crop
      AND crop_subtype = 'All'
      AND geo_level = 'province'
      AND period_type = 'annual'
      AND year BETWEEN $year_from AND $year_to
      AND production_mt IS NOT NULL
      AND area_harvested_ha > 0
      AND ($region = 'ALL' OR region = $region)
    GROUP BY geolocation
    HAVING yield IS NOT NULL
),
summary AS (
    SELECT AVG(yield) AS mean_yield,
           MEDIAN(yield) AS median_yield,
           STDDEV_SAMP(yield) AS sd_yield,
           COUNT(*) AS provinces
    FROM prov
),
binned AS (
    SELECT FLOOR(yield / $bin_width) * $bin_width AS bin_start,
           COUNT(*) AS provinces_in_bin,
           STRING_AGG(geolocation, ', ' ORDER BY yield DESC) AS province_list
    FROM prov
    GROUP BY 1
)
SELECT b.bin_start,
       b.bin_start + $bin_width AS bin_end,
       b.provinces_in_bin,
       b.province_list,
       s.mean_yield, s.median_yield, s.sd_yield, s.provinces
FROM binned b CROSS JOIN summary s
ORDER BY b.bin_start
