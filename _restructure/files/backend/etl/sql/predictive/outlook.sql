-- Open-year outlook: the riskiest provinces with their 80% bootstrap range.
SELECT region, region_code, province, year, score, score_lo, score_hi,
       score >= $threshold AS flagged,
       score_lo >= $threshold AS flagged_low_end,
       COUNT(*) OVER () AS provinces,
       COUNT(*) FILTER (WHERE score >= $threshold) OVER () AS flagged_total,
       COUNT(*) FILTER (WHERE score_lo >= $threshold) OVER () AS flagged_sure
FROM preds
WHERE is_outlook
ORDER BY score DESC
LIMIT $top_n
