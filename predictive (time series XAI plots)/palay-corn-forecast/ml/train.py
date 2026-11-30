"""Train + evaluate everything and write artifacts/ (run once, or in CI).

    python -m ml.train

Outputs
  artifacts/explain.json    SHAP values, PDP curves, CV scores, share-response curves
  artifacts/driver_gbm.pkl  fitted gradient-boosting driver model
  artifacts/backtest.json   rolling-origin forecast diagnostics + interval calibration
  artifacts/config.json     forecast settings used by the API (calibration factor, defaults)
"""
from __future__ import annotations

import json
import pickle
import time
from pathlib import Path

from etl.db import Engine
from ml import backtest, explain

ART = Path(__file__).resolve().parents[1] / "artifacts"


def main() -> None:
    t0 = time.time()
    ART.mkdir(exist_ok=True)
    eng = Engine().build()
    print(f"[etl] engine={eng.kind}  features={eng.query('SELECT COUNT(*) n FROM features')[0]['n']} rows")

    rows = eng.query("SELECT * FROM features")
    ex = explain.run(rows)
    model = ex.pop("model")
    with open(ART / "driver_gbm.pkl", "wb") as f:
        pickle.dump(model, f)
    (ART / "explain.json").write_text(json.dumps(ex))
    print(f"[explain] CV MAPE gbm={ex['cv']['overall']['gbm']['mape']}%  ridge={ex['cv']['overall']['ridge']['mape']}%")

    small = eng.query("SELECT geo, crop, year, prod_t, area_ha FROM features")
    cal = backtest.calibrate(small, trend_weight=0.5)
    bt = backtest.summarize(backtest.run(small, trend_weight=0.5, width_k=cal["k"]))
    bt["calibration"] = cal
    (ART / "backtest.json").write_text(json.dumps(bt))
    print(f"[backtest] k={cal['k']}  MAPE model={bt['overall']['holt']}% naive={bt['overall']['naive']}%  "
          f"cover80={bt['overall']['cover80']}% cover95={bt['overall']['cover95']}%")

    cfg = {"interval_k": cal["k"], "trend_weight": 0.5, "phi_options": ["auto", 0.8, 0.9, 0.98],
           "horizon_max": 2050, "n_paths": 2000, "quantiles": [0.025, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95, 0.975],
           "trained_at": time.strftime("%Y-%m-%d %H:%M"), "engine": eng.kind}
    (ART / "config.json").write_text(json.dumps(cfg, indent=2))
    print(f"[done] {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
