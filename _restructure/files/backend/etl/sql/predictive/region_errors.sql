-- Errors by region at the chosen threshold (structural view for cross-filtering).
SELECT region, region_code,
       COUNT(*) AS n,
       SUM(shortfall) AS shortfalls,
       COUNT(*) FILTER (WHERE score >= $threshold AND shortfall = 1) AS tp,
       COUNT(*) FILTER (WHERE score >= $threshold AND shortfall = 0) AS fp,
       COUNT(*) FILTER (WHERE score <  $threshold AND shortfall = 1) AS fn,
       (COUNT(*) FILTER (WHERE score >= $threshold AND shortfall = 0)
        + COUNT(*) FILTER (WHERE score < $threshold AND shortfall = 1)) / COUNT(*) AS error_rate
FROM preds
WHERE shortfall IS NOT NULL AND year BETWEEN $year_from AND $year_to
GROUP BY region, region_code
ORDER BY error_rate DESC, region_code
