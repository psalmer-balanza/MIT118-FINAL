# Palay & Corn Forecast to 2050: Predictive Analytics (MIT 118 Final Project)

Custom Web Stack track: **DuckDB SQL → Python (NumPy/SciPy/scikit-learn) → FastAPI → D3.js**

Forecasts Philippine palay (rice) and corn production, yield and area to 2050 for the
whole country and all 17 regions, with calibrated 80% / 95% prediction intervals,
a What-If scenario engine, explainable-AI plots (exact SHAP, partial dependence) and
backtest diagnostics. Data: Philippine Statistics Authority (PSA) palay & corn statistics,
1987–2025 (183,120 rows).

## Quick start

```bash
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
# put the PSA file at data/raw/palay_corn_combined.csv (or set PALAY_CSV=/path/to/file.csv)
python -m ml.train            # ETL + model training + backtests  -> artifacts/   (~1 min)
uvicorn api.main:app --reload # open http://localhost:8000   (API docs: /docs)
python -m pytest -q           # tests
```

Offline demo (no server, for the presentation laptop): `python -m scripts.build_demo` writes
`dist/forecast_demo.html`, which embeds precomputed results and reproduces every slider exactly.
Only live re-training on new data needs the API.

## Deploy (Render)
Push the repo to GitHub → Render → New → Blueprint → pick the repo. `render.yaml` installs the
requirements, trains the models at build time and starts `uvicorn api.main:app`.

## Repository layout

```
etl/
  sql/01_clean_annual.sql        extract + clean (annual rows, casts, drop empty duplicates)
  sql/02_harmonize_regions.sql   re-map provinces to the 2024 regional map (NIR fix)
  sql/03_features.sql            yield, shares, LAG / moving-average window features
  db.py                          DuckDB engine (SQLite fallback for locked-down test boxes)
ml/
  holt.py        damped-trend forecasting, joint bootstrap simulation, forecast combination
  explain.py     gradient-boosting driver model, rolling CV, exact SHAP, PDP, What-If response
  backtest.py    rolling-origin backtests + interval calibration
  train.py       runs everything, writes artifacts/
api/
  service.py     business logic (pure Python, tested)
  main.py        FastAPI routes          dev_server.py  same routes on bare Starlette
web/
  index.html, forecast.js               D3.js forecast page (fan chart, What-If, XAI, diagnostics)
  palay_corn_dashboard.html             descriptive dashboard (5 basic + 6 advanced charts)
scripts/build_demo.py                   single-file offline demo
tests/test_pipeline.py                  data, model and API-contract tests
docs/architecture.md                    pipeline + ER diagram + design rationale
```

## API

| Endpoint | What it returns | Typical latency |
|---|---|---|
| `GET /api/meta` | areas, crops, config, the three pipeline SQL scripts | < 5 ms |
| `GET /api/forecast?geo&crop&horizon&phi&trend_weight&yield_growth&area_growth&share_delta&shock_year&shock_pct&target` | history + 9 quantiles per year for production, yield and area, P(≥ target), fitted parameters, the SQL used | ~70 ms (re-fit + 2,000 simulations) |
| `GET /api/explain?crop&geo&year` | SHAP values for every region-year of that crop, waterfall for one instance, PDP curves, CV scores | < 20 ms |
| `GET /api/backtest?geo&crop` | error by horizon, interval coverage, error map, past forecast paths for one series | < 10 ms |

All responses stay under 1,000 rows, as the project rules require.

## Results (from `python -m ml.train`)

| | Value |
|---|---|
| Forecast backtest MAPE, 1–10 yrs ahead (1,440 forecasts) | 18.7% (no-change 18.3%, straight trend 32.0%) |
| 80% / 95% band coverage (backtests) | 89.7% / 95.4% (k = 2.0 chosen on 2000/2005 origins only) |
| Driver model rolling-CV MAPE | 12.2% gradient boosting vs 21.5% ridge |
| National palay 2050, baseline | median ≈ 22.8M t (80%: 15.7–32.0M t) vs 19.7M t in 2025 |

## Limitations
The PSA file has no climate, price, input or policy variables, so scenarios are user assumptions
and the driver model shows association, not proven cause. Long-range (25-year) intervals are wide
by design. Corn series are volatile and less predictable than palay. 2026 is partial (Q1–Q3) and is
excluded from training.
