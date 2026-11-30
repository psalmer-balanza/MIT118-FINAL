# Architecture, pipeline and design rationale

## 1. Pipeline (ETL → models → API → front end)

```mermaid
flowchart LR
  R1[PSA CSV: volume of production] --> C
  R2[PSA CSV: area harvested] --> C
  C[00 combine<br/>unpivot + join<br/>crops: 183,120 rows] --> A[01 clean annual<br/>23,424 rows]
  A --> P[02 harmonize regions<br/>panel: 4,212 rows]
  P --> F[03 features<br/>window functions<br/>1,404 rows]
  C --> Q[predictive/features.sql<br/>quarterly year-to-date features]
  F --> T[backend.models.train]
  Q --> T
  T --> AR[(backend/artifacts<br/>explain, backtest, config,<br/>shortfall fits)]
  C --> API[FastAPI services]
  F --> API
  Q --> API
  AR --> API
  API -->|"/api/overview, /api/insights"| FE[Plotly.js + D3.js front end]
  API -->|"/api/predictive (live re-fit, what-if)"| FE
  API -->|"/api/forecast (2,000 simulations per request), /api/explain, /api/backtest"| FE
```

`python -m backend.etl.build_dataset` runs `backend/etl/sql/00-03` in DuckDB and writes `data/processed/*.parquet`.
At runtime `backend/db.py` registers DuckDB views over those files. Every chart query is a `.sql` file under
`backend/etl/sql/`, loaded by name with `run_sql(name, params)`, which returns the rows and the file's SQL
with the parameters filled in. The front end shows that text in the "View SQL query" panel under each chart.

**Data hygiene:** every transformation of raw rows is SQL. Python receives aggregated results only: chart
rows, the 1,404-row feature table, and the 2,800–2,900-row province-year feature table for the classifier.
The classifier's out-of-fold predictions are registered back into DuckDB as the view `preds`, so the
threshold sweep, lift, error and outlook tables are SQL too. Every API response is under 1,000 rows
(checked by `tests/test_api.py`).

## 2. Code layout

| Layer | Folder | Rule |
|---|---|---|
| SQL | `backend/etl/sql/` | All SQL lives here as `.sql` files |
| Data access | `backend/db.py` | DuckDB connection, `run_sql()`, rendering for the SQL preview |
| Models | `backend/models/` | scikit-learn, statsmodels, Prophet; no FastAPI imports |
| Services | `backend/services/` | Business logic and insight sentences; call `db` and `models` |
| Routers | `backend/routers/` | Parse and validate parameters, call services |
| Front end | `frontend/` | Static HTML / JS; chart modules read only from `api.js` and `state.js` |

## 3. ER diagram

See [er_diagram.md](er_diagram.md).

## 4. Edge cases handled

| Issue in the raw data | Handling |
|---|---|
| Wide PSA export: one column per year and period | `00_combine.sql` unpivots both files and joins them on line and column |
| Geography encoded with leading dots, footnotes such as `a/` appended to names | dots → `geo_level`, region taken from the row above, footnote split into its own column |
| Quarter, semester and annual rows in one column | every query filters one `period_type`; tests check quarters add up to the annual row and are never summed with it |
| National, region and province rows mixed | one level per query; regions verified to sum to national |
| Negros Island Region created in 2024; provinces listed under two regions | `02_harmonize_regions.sql` re-maps provinces to their latest region for the forecast series |
| `..` blanks and zero area | NULL; yield is NULL when area is 0 |
| 2026 partial (Q1–Q3) | excluded from training; scored as the open-year outlook by the classifier |
| DuckDB returns `inf` / `NaN` for some divisions | `NULLIF` in SQL and a final clean-up in `db.clean()` before JSON |

## 5. Model choices

* **Shortfall early warning (classifier):** will a province finish the year more than X% below its own 3-year
  average yield, judged at the end of Q2 or Q3? Logistic regression and histogram gradient boosting with one
  flexibility knob each. Validation is expanding-window by year, so no test year is ever seen in training.
  ROC / PR / AUC carry 90% bands from resampling whole years; the open-year outlook carries an 80% range from
  bootstrap refits. statsmodels Logit gives odds ratios with 95% confidence intervals.
* **Decision surface:** PCA plane with the model evaluated on it (other directions at the mean), or t-SNE with a
  k-NN-smoothed risk background, since t-SNE has no inverse map.
* **Forecast:** damped-trend exponential smoothing (ETS A,Ad,N) on log yield and log area, production = yield ×
  area, blended 50/50 with a no-change forecast. 2,000 joint bootstrap simulations, interval width calibrated
  (k = 2.0) on the 2000/2005 backtests and checked on 2010/2015.
* **Baselines:** no change, straight-line trend, statsmodels `ExponentialSmoothing` and Prophet are backtested on
  the same origins. Backtest MAPE: damped trend 18.7%, no change 18.3%, statsmodels ETS 22.1%, straight-line
  trend 32.0%, Prophet 33.5%. The blend matches the hard-to-beat no-change error while adding a trend and
  calibrated uncertainty.
* **Driver model / XAI:** gradient boosting on log yield with monotonic constraints and no lagged yield, so SHAP
  explains structural drivers rather than persistence. Exact interventional SHAP over all 64 coalitions; partial
  dependence for the main drivers. Rolling-origin CV MAPE 12.2% vs 21.5% for ridge regression.

## 6. How the brief is covered

| Requirement | Where |
|---|---|
| 5 basic charts | Overview: trend line, grouped bar, donut, histogram, box plot |
| 5+ advanced charts | More insights: heatmap, 100% stacked area, diverging heatmap, dumbbell, waterfall, treemap; Forecast: SHAP beeswarm, Vista bubble error map |
| Predictive visualizations | Decision surface (PCA / t-SNE), ROC / PR / lift / cost with threshold slider, fan chart, SHAP, PDP |
| Global sidebar filters | crop, region, year range, measure (`frontend/js/filters.js`, one state in `state.js`) |
| What-if engine (4a) | model sliders and per-feature what-if (`POST /api/predictive/whatif`), forecast scenario sliders (`/api/forecast`) |
| Cross-filtering (4b) | click a misclassified point, error bar or outlook row → province timeline, region highlight in every view; click an error-map bubble → crop, region and backtest overlay change everywhere |
| Horizon and parameter control (4c) | Q2 / Q3 horizon, model type, flexibility, shortfall threshold X, decision threshold, costs; forecast horizon, damping φ, trend weight |
| Uncertainty (4d) | 80% / 95% fans, bootstrap bands on ROC / PR, 80% outlook ranges, 95% CIs on coefficients |
| SQL previews | "View SQL query" under every chart, plus the four ETL scripts in the model card |
| Statistical annotations | moving average, trendline, threshold markers, mean / median / ±1 SD, 50% line, decision boundary and margins |
| Colorblind-safe palette | blue #257de0, orange #f47230, aqua #00b894, yellow #f2a600, red #ec4647 |
