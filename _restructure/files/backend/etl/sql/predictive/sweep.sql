-- Threshold sweep over the out-of-fold predictions: confusion counts and cost at every cut-off from 0.01 to 0.99.
WITH t AS (
    SELECT i / 100 AS threshold FROM range(1, 100) r(i)
),
scored AS (
    SELECT score, shortfall FROM preds
    WHERE shortfall IS NOT NULL AND year BETWEEN $year_from AND $year_to
),
counts AS (
    SELECT t.threshold,
           COUNT(*) FILTER (WHERE s.score >= t.threshold AND s.shortfall = 1) AS tp,
           COUNT(*) FILTER (WHERE s.score >= t.threshold AND s.shortfall = 0) AS fp,
           COUNT(*) FILTER (WHERE s.score <  t.threshold AND s.shortfall = 1) AS fn,
           COUNT(*) FILTER (WHERE s.score <  t.threshold AND s.shortfall = 0) AS tn
    FROM t CROSS JOIN scored s
    GROUP BY t.threshold
)
SELECT *,
       tp / NULLIF(tp + fn, 0) AS tpr,
       fp / NULLIF(fp + tn, 0) AS fpr,
       tp / NULLIF(tp + fp, 0) AS precision,
       (tp + fp) / (tp + fp + fn + tn) AS flagged_share,
       fp * $cost_fp + fn * $cost_fn AS cost,
       (tp + fn) * $cost_fn AS cost_flag_none,
       (fp + tn) * $cost_fp AS cost_flag_all
FROM counts
ORDER BY threshold
