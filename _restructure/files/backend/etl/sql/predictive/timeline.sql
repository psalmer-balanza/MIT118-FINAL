-- One province's history: actual yield, shortfall line and model risk per year, including the open year.
SELECT year, yield, yield_base,
       (1 - $drop) * yield_base AS shortfall_line,
       yield_anom, shortfall, score, score_lo, score_hi, is_outlook
FROM preds
WHERE region = $region AND province = $province
ORDER BY year
