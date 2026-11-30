# Architecture, pipeline and design rationale

## 1. Pipeline (ETL → model → API → UI)

```mermaid
flowchart LR
  A[PSA CSV<br/>183,120 rows] -->|read_csv_auto| B[(DuckDB in-memory)]
  B --> C[01 clean annual<br/>23,424 rows]
  C --> D[02 harmonize regions<br/>panel 4,212 rows]
  D --> E[03 features<br/>window functions<br/>1,404 rows]
  E --> F[ml/train.py]
  F --> G[driver GBM + exact SHAP + PDP]
  F --> H[backtests + interval calibration k]
  G & H --> I[(artifacts/*.json, *.pkl)]
  E --> J[FastAPI service]
  I --> J
  J -->|"/api/forecast: live re-fit + 2,000 simulations"| K[D3.js forecast page]
  J -->|/api/explain, /api/backtest| K
```

**Data hygiene:** every transformation is SQL (`etl/sql`). Python receives only the 1,404-row
feature table and API responses stay under 1,000 rows.

## 2. ER diagram (logical schema)

```mermaid
erDiagram
  RAW ||--o{ ANNUAL : "filter period_type = annual"
  ANNUAL ||--o{ PROV_PARENT : "latest region per province"
  ANNUAL ||--o{ BOUNDARY_ADJ : "provinces that moved region"
  ANNUAL ||--o{ PANEL : "region rows + adjustments"
  BOUNDARY_ADJ ||--o{ PANEL : "added / subtracted"
  PANEL ||--o{ FEATURES : "Palay & Corn + window features"
  RAW { text crop text croptype text geo_level text region text geolocation int year text period_type double production_mt double area_harvested_ha }
  ANNUAL { text geo_level text region text geo text croptype int year double prod_t double area_ha }
  PROV_PARENT { text geo PK text latest_region }
  BOUNDARY_ADJ { text region text croptype int year double d_prod double d_area }
  PANEL { text geo text level text croptype int year double prod_t double area_ha int boundary_adjusted }
  FEATURES { text geo text crop int year double yield_t_ha double main_share double yield_lag1 double area_yoy double prod_yoy double prod_ma5 }
```

## 3. Edge cases handled
| Issue in the raw data | Handling |
|---|---|
| Quarter, semester and annual rows mixed in one column | only `annual` rows for modelling; quarters are used for seasonality in the descriptive dashboard |
| National, region and province rows mixed | one level per query; regions are verified to sum to national (test) |
| Negros Island Region created in 2024; its provinces listed under two regions | `02_harmonize_regions.sql` re-maps each province to its latest region for all years |
| Empty duplicate province rows | filtered in `01_clean_annual.sql` |
| `yield_mt_per_ha` ~18% blank | yield recomputed as production ÷ area |
| 2026 partial (Q1–Q3) | excluded from training and forecasts |
| Zero / missing area | yield = NULL via `NULLIF` |

## 4. Model choices (and why)
* **Forecast:** damped-trend exponential smoothing (ETS A,Ad,N) on log yield and log area,
  production = yield × area. The series are short (39 points) and trending, so a parsimonious
  model is safer than deep learning. Damping (φ) stops 25-year trends from compounding.
* **Forecast combination:** a 50/50 blend with a no-change forecast. In backtests, pure damped
  trend scored 21.5% MAPE, no-change 18.3% and the blend 18.7% with the best median error.
  Blending is a well-known way to make forecasts robust.
* **Uncertainty:** 2,000 joint bootstrap simulations (the same residual year for yield and area,
  so their correlation is kept), widened by a factor k calibrated on the 2000/2005 backtests and
  checked on 2010/2015.
* **Driver model / XAI:** HistGradientBoosting on log yield with monotonic constraints (more
  irrigation or a later year can never lower predicted yield). There is deliberately no lagged yield,
  so the explanation is about structural drivers, not persistence. SHAP values are computed exactly
  (all 2^6 coalitions, interventional, background of 64 rows), so they add up to the prediction.
* **What-If:** sliders apply deterministic multipliers to every simulated path, so the intervals
  move with the scenario. The irrigated/yellow share slider uses the driver model's response curve.

## 5. How the guidelines are covered
| Requirement | Where |
|---|---|
| ≥1 predictive visualization | fan chart (80/95%), risk curve, outcome distribution |
| XAI plots | SHAP beeswarm, SHAP waterfall, partial dependence |
| What-If engine (4a) | sidebar sliders → `/api/forecast`, ~70 ms re-fit + simulation |
| Cross-filtering & model sync (4b) | click a high-error bubble → fan chart loads that series with its worst backtest overlaid and misses ringed in red; click a SHAP dot → region and year sync across views |
| Horizon & parameter control (4c) | horizon slider, damping φ, trend weight, target threshold |
| Uncertainty encoding (4d) | fans, quantile bars, P(≥ target) curve, no single-point outputs |
| SQL previews for auditors | "Show SQL" on each card + all three ETL scripts |
| Statistical annotations | 5-yr moving average, target threshold line, shock marker, 50% line |
| CV methodology | rolling-origin CV (driver model) + rolling-origin backtests (forecasts) |
