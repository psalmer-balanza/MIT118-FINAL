"""Train and evaluate every model, write backend/artifacts/ (run once after the ETL, or at deploy).

    python -m backend.models.train

Outputs
  explain.json     SHAP values, PDP curves, CV scores, share-response curves (driver model)
  driver_gbm.pkl   fitted gradient-boosting driver model
  backtest.json    rolling-origin forecast diagnostics, interval calibration, ETS and Prophet baselines
  config.json      forecast settings used by the API (calibration factor, defaults)
  shortfall.pkl    default shortfall-classifier fits (both crops, Q2 and Q3) so the first page view is fast
"""
from __future__ import annotations

import json
import pickle
import time

from backend import config, db
from backend.models import backtest, explain, prophet_baseline, shortfall

QUANTILES = [0.025, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95, 0.975]


def main() -> None:
    t0 = time.time()
    art = config.ARTIFACT_DIR
    art.mkdir(parents=True, exist_ok=True)
    rows, _ = db.run_sql("forecast/model_input")
    print(f"[etl] features: {len(rows)} rows")

    ex = explain.run(rows)
    model = ex.pop("model")
    with open(art / "driver_gbm.pkl", "wb") as f:
        pickle.dump(model, f)
    (art / "explain.json").write_text(json.dumps(ex))
    print(f"[explain] CV MAPE gbm={ex['cv']['overall']['gbm']['mape']}%  ridge={ex['cv']['overall']['ridge']['mape']}%")

    small = [{k: r[k] for k in ("geo", "crop", "year", "prod_t", "area_ha")} for r in rows]
    cal = backtest.calibrate(small, trend_weight=0.5)
    bt = backtest.summarize(backtest.run(small, trend_weight=0.5, width_k=cal["k"], baselines=True))
    bt["calibration"] = cal
    (art / "backtest.json").write_text(json.dumps(bt))
    o = bt["overall"]
    extra = "  ".join(f"{m}={o[m]}%" for m in ("ets", "prophet") if m in o)
    print(f"[backtest] k={cal['k']}  MAPE model={o['holt']}% naive={o['naive']}% trend={o['trend']}% {extra}  "
          f"cover80={o['cover80']}% cover95={o['cover95']}%"
          + ("" if prophet_baseline.AVAILABLE else "  (Prophet not installed, baseline skipped)"))

    cfg = {"interval_k": cal["k"], "trend_weight": 0.5, "phi_options": ["auto", 0.8, 0.9, 0.98],
           "horizon_max": 2050, "n_paths": 2000, "quantiles": QUANTILES,
           "trained_at": time.strftime("%Y-%m-%d %H:%M"), "engine": "duckdb"}
    (art / "config.json").write_text(json.dumps(cfg, indent=2))

    fits = {}
    for crop in config.CROPS:
        for horizon in (2, 3):
            k = shortfall.key(crop, horizon, 0.05, "logit", 3)
            fits[k] = shortfall.fit(*k)
    with open(art / "shortfall.pkl", "wb") as f:
        pickle.dump(fits, f)
    print(f"[shortfall] {len(fits)} default fits saved")
    print(f"[done] {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
