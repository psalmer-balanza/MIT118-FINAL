-- Cumulative gains and lift by risk ventile (top 5%, 10%, ... of province-years by score).
WITH scored AS (
    SELECT score, shortfall,
           NTILE(20) OVER (ORDER BY score DESC, province, year) AS bucket
    FROM preds
    WHERE shortfall IS NOT NULL AND year BETWEEN $year_from AND $year_to
),
b AS (
    SELECT bucket, COUNT(*) AS n, SUM(shortfall) AS hits, MIN(score) AS min_score
    FROM scored GROUP BY bucket
)
SELECT bucket,
       bucket * 5 AS pct_targeted,
       min_score,
       SUM(hits) OVER (ORDER BY bucket) / SUM(hits) OVER () AS gain,
       (SUM(hits) OVER (ORDER BY bucket) / SUM(n) OVER (ORDER BY bucket))
         / (SUM(hits) OVER () / SUM(n) OVER ()) AS lift,
       hits / n AS bucket_rate
FROM b
ORDER BY bucket
