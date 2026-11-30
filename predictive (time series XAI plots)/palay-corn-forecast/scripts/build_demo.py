"""Build a single-file, offline demo of the forecast page (no server needed).

    python -m scripts.build_demo [path/to/d3.min.js]

It calls the same Service the API uses and stores, for every area x crop x damping option,
the forecast quantiles at trend_weight = 1 plus the log-gap to the no-change forecast.
The page then reproduces every What-If / trend-weight change exactly (they are deterministic
multipliers on the simulated paths). Only "live re-training" with new data needs the API.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from api.service import SERIES_SQL, Service  # noqa: E402
from ml import holt  # noqa: E402


def main(d3_path: str | None = None) -> None:
    svc = Service()
    meta = svc.meta()
    cfg = meta["config"]
    fc, hist, share = {}, {}, {"deltas": list(range(-30, 31, 5)), "by": {}}
    for g in svc.geos:
        for crop in ("Palay", "Corn"):
            key = f"{g}|{crop}"
            rows = svc._series(g, crop)
            base = svc.forecast(g, crop, trend_weight=1.0)
            hist[key] = base["history"]
            share["by"][key] = [round(float(v), 4) for v in svc.share_multiplier(g, crop, np.array(share["deltas"], float))]
            last = rows[-1]["year"]
            h = cfg["horizon_max"] - last
            ly = np.log([r["prod_t"] / r["area_ha"] for r in rows]); la = np.log([r["area_ha"] for r in rows])
            for phi in cfg["phi_options"]:
                ph = None if phi == "auto" else float(phi)
                r = svc.forecast(g, crop, phi=phi, trend_weight=1.0)
                fy, fa = holt.fit(ly, ph), holt.fit(la, ph)
                dy = (ly[-1] - holt.point_forecast(fy, h)).round(5).tolist()
                da = (la[-1] - holt.point_forecast(fa, h)).round(5).tolist()
                qp = [[row["prod"][i] for row in r["forecast"]] for i in range(9)]
                qy = [[row["yield"][i] for row in r["forecast"]] for i in range(9)]
                qa = [[row["area"][i] for row in r["forecast"]] for i in range(9)]
                fc[f"{key}|{phi}"] = {"qp": qp, "qy": qy, "qa": qa, "dy": dy, "da": da,
                                      "model": {"yield": r["model"]["yield"], "area": r["model"]["area"]}}
    explain = {c: {k: v for k, v in svc.explain(c).items() if k != "selected"} for c in ("Palay", "Corn")}
    bt = svc.backtest()
    bt["paths_all"] = svc.backtest_art["paths"]
    bundle = {"meta": meta, "fc": fc, "hist": hist, "share": share, "explain": explain, "backtest": bt, "series_sql": SERIES_SQL}

    html = (ROOT / "web" / "index.html").read_text()
    js = (ROOT / "web" / "forecast.js").read_text()
    data = json.dumps(bundle, separators=(",", ":")).replace("</", "<\\/")
    if d3_path:
        d3 = Path(d3_path).read_text().replace("</script", "<\\/script")
        html = html.replace('<script src="https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js"></script>', f"<script>{d3}</script>")
    html = html.replace('<script src="web/forecast.js"></script>', f"<script>window.__DEMO__={data};</script>\n<script>{js}</script>")
    out = ROOT / "dist"; out.mkdir(exist_ok=True)
    (out / "forecast_demo.html").write_text(html)
    print("wrote", out / "forecast_demo.html", f"{len(html) / 1e6:.2f} MB")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else None)
