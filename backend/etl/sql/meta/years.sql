-- First and last year with annual production data.
SELECT MIN(year) AS first_year, MAX(year) AS last_year
FROM crops
WHERE period_type = 'annual' AND production_mt IS NOT NULL
