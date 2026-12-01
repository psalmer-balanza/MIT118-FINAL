-- Quarterly provincial yield over the year range (one point per province and year): five-number summary,
-- mean and 1.5 x IQR outliers per quarter.
WITH prov AS (
    SELECT period, year, geolocation, yield_mt_per_ha AS yield
    FROM crops
    WHERE crop = $crop
      AND crop_subtype = 'All'
      AND geo_level = 'province'
      AND period_type = 'quarter'
      AND year BETWEEN $year_from AND $year_to
      AND yield_mt_per_ha IS NOT NULL
      AND ($region = 'ALL' OR region = $region)
),
q AS (
    SELECT period,
           QUANTILE_CONT(yield, 0.25) AS q1,
           MEDIAN(yield) AS median,
           QUANTILE_CONT(yield, 0.75) AS q3,
           AVG(yield) AS mean,
           COUNT(DISTINCT geolocation) AS provinces,
           COUNT(*) AS observations
    FROM prov
    GROUP BY period
),
fenced AS (
    SELECT q.*,
           MIN(p.yield) FILTER (WHERE p.yield >= q.q1 - 1.5 * (q.q3 - q.q1)) AS lower_fence,
           MAX(p.yield) FILTER (WHERE p.yield <= q.q3 + 1.5 * (q.q3 - q.q1)) AS upper_fence
    FROM q JOIN prov p USING (period)
    GROUP BY ALL
)
SELECT f.*,
       (SELECT AVG(yield) FROM prov) AS overall_mean,
       COALESCE(LIST(p.yield ORDER BY p.yield) FILTER (WHERE p.yield < f.lower_fence OR p.yield > f.upper_fence), []) AS outliers,
       COALESCE(LIST(p.geolocation || ' ' || p.year ORDER BY p.yield) FILTER (WHERE p.yield < f.lower_fence OR p.yield > f.upper_fence), []) AS outlier_names
FROM fenced f JOIN prov p USING (period)
GROUP BY ALL
ORDER BY period
