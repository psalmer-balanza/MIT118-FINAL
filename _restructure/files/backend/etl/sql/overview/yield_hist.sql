-- Distribution of provincial annual yield, binned in SQL, with mean, median and standard deviation.
WITH prov AS (
    SELECT geolocation, yield_mt_per_ha AS yield
    FROM crops
    WHERE crop = $crop
      AND crop_subtype = 'All'
      AND geo_level = 'province'
      AND period_type = 'annual'
      AND year = $year
      AND yield_mt_per_ha IS NOT NULL
      AND ($region = 'ALL' OR region = $region)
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
