# Palay & Corn Production Explorer, Philippines (MIT 118 Final Project)

An interactive analytics dashboard for Philippine palay (rice) and corn production, built on the
**Custom Web Stack** track: DuckDB SQL ETL → Python models (scikit-learn, statsmodels, Prophet) →
FastAPI serving real-time predictions as JSON → static HTML / JS front end with Plotly.js and D3.js,
styled with 7.css (Windows 7).

Four tabs share one set of sidebar filters (crop, region, year range, measure):

| Tab              | What it answers                                                                                                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview         | How much is produced, where, how yield is distributed, and how it moves through the year (5 basic charts + metric cards)                                                                                                                                      |
| More insights    | Seasonality, subtype mix, weather-like yield shocks, regional gains, what drove the latest change, concentration (6 advanced charts)                                                                                                                          |
| Predictive model | Early warning: by July (Q2) or October (Q3), which provinces will end the year with a yield shortfall? Decision surface, ROC / PR / lift / cost with a threshold slider, errors by region, province timeline, 2026 outlook, coefficients and a what-if engine |
| Forecast         | Production, yield and area to 2050 with 80% / 95% fans, What-If scenarios, SHAP / PDP explanations and backtest diagnostics                                                                                                                                   |

Every chart has an insight sentence, tooltips and a "View SQL query" panel that shows the exact SQL it ran.

## Data source

Philippine Statistics Authority (PSA) OpenSTAT:

* *Palay and Corn: Volume of Production in Metric Tons by Ecosystem/Croptype, Quarter, Semester, Region and Province, 1987-2026*
* *Palay and Corn: Area Harvested in Hectares by Ecosystem/Croptype, Quarter, Semester, Region and Province, 1987-2026*

The two exports are in `data/raw/`. `backend/etl/sql/00_combine.sql` turns them into one long table
(`data/processed/palay_corn_combined.csv`, 183,120 rows: 6 croptypes × 109 areas × 40 years × 7 periods).
2026 has Q1–Q3 only.

## ER diagram

```mermaid
erDiagram
  RAW_PRODUCTION ||--|| CROPS : "00 unpivot + join"
  RAW_AREA ||--|| CROPS : "00 unpivot + join"
  CROPS ||--o{ ANNUAL : "01 annual rows"
  CROPS ||--o{ REGION_LOOKUP : "02 region codes"
  ANNUAL ||--o{ BOUNDARY_ADJ : "02 provinces that moved region"
  ANNUAL ||--o{ PANEL : "02 region + national series"
  BOUNDARY_ADJ ||--o{ PANEL : "added / subtracted"
  PANEL ||--o{ FEATURES : "03 window features"
  CROPS ||--o{ SHORTFALL_FEATURES : "predictive/features.sql"
  SHORTFALL_FEATURES ||--o{ PREDS : "classifier scores"
  FEATURES ||--o{ FORECAST_ARTIFACTS : "train"

  CROPS {
    text crop
    text crop_subtype
    text geo_level
    text region
    text geolocation
    int year
    text period_type
    text period
    double production_mt
    double area_harvested_ha
    double yield_mt_per_ha
  }
  FEATURES {
    text geo
    text crop
    int year
    double yield_t_ha
    double main_share
    double yield_lag1
    double prod_ma5
  }
  SHORTFALL_FEATURES {
    text province
    int year
    double ytd_yield_anom
    double prev_year_anom
    int shortfall
  }
  PREDS {
    text province
    int year
    double score
    double score_lo
    double score_hi
  }
  FORECAST_ARTIFACTS {
    json explain
    json backtest
    json config
  }
```

Full column list: [docs/er_diagram.md](docs/er_diagram.md). Pipeline diagram and design rationale:
[docs/architecture.md](docs/architecture.md).

## ETL steps

| Step | SQL file | Output | Rows |
|---|---|---|---|
| Extract + combine | `backend/etl/sql/00_combine.sql` | `crops`: long table from the two wide PSA files; dots → geo level, footnotes split off, `..` → NULL, yield = production ÷ area | 183,120 |
| Clean | `01_clean_annual.sql` | `annual`: annual rows only, empty duplicate province rows dropped | 23,424 |
| Transform | `02_harmonize_regions.sql` | `panel`: provinces re-mapped to their latest region (Negros Island Region, 2024); `region_lookup` | 4,212 |
| Features | `03_features.sql` | `features`: yield, irrigated / yellow share, LAG, growth, 5-year moving average | 1,404 |
| Model features | `predictive/features.sql` | quarterly year-to-date anomalies per province-year (built on request) | ~2,900 |

`python -m backend.etl.build_dataset` runs steps 00-03 and writes `data/processed/*.parquet`
(the combined CSV is rewritten only if its contents change). Chart queries live in
`backend/etl/sql/overview/`, `insights/`, `predictive/`, `forecast/` and `meta/`.

## Models

| Model | Library | Validation |
|---|---|---|
| Yield-shortfall classifier (logistic regression or gradient boosting) | scikit-learn | expanding-window CV by year; bootstrap bands on ROC / PR / AUC; 80% outlook ranges |
| Odds ratios with 95% CIs | statsmodels `Logit` | |
| Damped-trend forecast of log yield × log area, 2,000 simulations | NumPy / SciPy | rolling-origin backtests from 2000, 2005, 2010, 2015; interval width calibrated on early origins |
| Forecast baselines | statsmodels `ExponentialSmoothing`, Prophet | same backtests |
| Yield driver model with exact SHAP and PDP | scikit-learn | rolling-origin CV |

Results after training (`python -m backend.models.train`):

| | Value |
|---|---|
| Shortfall classifier, palay, after Q2, 2016–2025 | ROC AUC 0.84 (90% range 0.78–0.88); base rate 16% |
| Forecast backtest MAPE, 1–10 years ahead | damped trend 18.7%, no change 18.3%, statsmodels ETS 22.1%, trend 32.0%, Prophet 33.5% |
| 80% / 95% band coverage in backtests | 89.7% / 95.4% |
| Driver model rolling-CV MAPE | 12.2% (ridge regression 21.5%) |

## API

FastAPI serves the JSON API under `/api` and the front end at `/`. Interactive docs: `/docs`.
Chart endpoints return `{"rows": [...], "sql": "...", "meta": {...}}` with fewer than 1,000 rows.

| Endpoint | Returns |
|---|---|
| `GET /api/health` | status, dataset row count, whether artifacts exist |
| `GET /api/meta` | crops, regions, provinces, year range, palette, model options, forecast settings, ETL SQL |
| `GET /api/overview/{trend, region_bar, island_donut, yield_hist, quarter_box, kpis}` | Overview charts and metric cards. Params: `crop`, `region`, `year_from`, `year_to`, `metric` |
| `GET /api/insights/{harvest_calendar, subtype_mix, yoy_heatmap, dumbbell, waterfall, treemap}` | More-insights charts. Same params |
| `GET /api/predictive/{surface, roc, pr, lift, cost, region_errors, timeline, outlook, coefficients}` | Classifier views. Params: `crop`, `horizon` (2 or 3), `model` (logit or gbm), `flex` (1–5), `drop` (0.05, 0.10, 0.15), `year_from`, `year_to`, `threshold`, `cost_fp`, `cost_fn`; `projection` (pca or tsne) for the surface; `region`, `province`, `year` for the timeline |
| `POST /api/predictive/whatif` | Re-scores one province-year with changed inputs: risk, 80% range, per-feature effect, position on the surface |
| `GET /api/forecast` | History and 9 quantiles per year for production, yield and area. Params: `geo`, `crop`, `horizon`, `phi`, `trend_weight`, `yield_growth`, `area_growth`, `share_delta`, `shock_year`, `shock_pct`, `target` |
| `GET /api/explain` | SHAP values, waterfall for one region-year, PDP curves, CV scores. Params: `crop`, `geo`, `year` |
| `GET /api/backtest` | Error by horizon and model, interval coverage, error map, past forecast paths. Params: `geo`, `crop` |

## Setup and run (Anaconda Prompt)

```bat
cd "C:\path\to\MIT118-FINAL"
conda env create -f environment.yml
conda activate mit118

python -m backend.etl.build_dataset
python -m backend.models.train
uvicorn backend.main:app --reload
```

Open http://localhost:8000 for the dashboard and http://localhost:8000/docs for the API.
If the environment already exists, use `conda env update -f environment.yml --prune` instead of `create`.
Training takes one to two minutes (most of it is the Prophet and statsmodels backtests).

Tests (they build the dataset and train the models first if those outputs are missing):

```bat
python -m pytest -q
```

Notebooks: `notebooks/01_eda.ipynb` (exploration of the combined dataset) and
`notebooks/02_model_training.ipynb` (classifier and forecast experiments). Open them with the `mit118` kernel.

Environment variables (all optional): `PORT`, `PALAY_CORN_CSV` (build from an already combined CSV instead
of the raw PSA files), `DATA_DIR`, `ARTIFACT_DIR`, `CORS_ORIGINS`.

## Deploy to Render

1. Push the repository to GitHub.
2. In Render: **New → Blueprint**, pick the repository. `render.yaml` defines one Python 3.12 web service.
3. Build: `pip install -r backend/requirements.txt`, then the ETL and model training. Start:
   `uvicorn backend.main:app --host 0.0.0.0 --port $PORT`. Health check: `/api/health`.

The same service serves the API and the front end, so there is nothing else to deploy.

## Repository layout

```
backend/            FastAPI app, DuckDB access, ETL SQL, models, services, routers
  etl/sql/          00-03 pipeline + one .sql file per chart
  models/           shortfall.py, holt.py, prophet_baseline.py, explain.py, backtest.py, train.py
  services/         charts.py, predictive.py, forecast.py
  routers/          meta, overview, insights, predictive, forecast
frontend/           index.html, css/ (7.css + dashboard.css), js/ (state, api, filters, what-if, charts/)
data/raw/           the two PSA OpenSTAT exports
data/processed/     combined CSV (+ Parquet tables built by the ETL)
notebooks/          EDA and model experiments
tests/              ETL, model and API tests
docs/               architecture, ER diagram, screenshots, prototypes, paper and slides
```

## Limitations

The PSA data has no climate, price, input or policy variables, so forecast scenarios are user assumptions and
the driver model shows association, not cause. Long-range intervals are wide by design, and corn is more volatile
than palay. 2026 is partial (Q1–Q3): it is excluded from training and scored as the open-year outlook.
