"""Forecast tab: damped-trend forecasts with What-If scenarios, SHAP / PDP explanations and backtests.

Pure Python, no web framework, so it is easy to test. Every public method returns plain dicts, keeps
lists under 1,000 rows, and includes the SQL that produced its data for the SQL preview panels.
"""
from __future__ import annotations

import json
import time
from functools import lru_cache

import numpy as np

from backend import config, db
from backend.models import holt
from backend.models.explain import ISLAND, ISLAND_NAMES

SHORT = {
    "PHILIPPINES": "Philippines", "CORDILLERA ADMINISTRATIVE REGION (CAR)": "Cordillera (CAR)",
    "REGION I (ILOCOS REGION)": "Ilocos Region", "REGION II (CAGAYAN VALLEY)": "Cagayan Valley",
    "REGION III (CENTRAL LUZON)": "Central Luzon", "REGION IV-A (CALABARZON)": "CALABARZON", "MIMAROPA REGION": "MIMAROPA",
    "REGION V (BICOL REGION)": "Bicol Region", "REGION VI (WESTERN VISAYAS)": "Western Visayas",
    "NEGROS ISLAND REGION": "Negros Island Region", "REGION VII (CENTRAL VISAYAS)": "Central Visayas",
    "REGION VIII (EASTERN VISAYAS)": "Eastern Visayas", "REGION IX (ZAMBOANGA PENINSULA)": "Zamboanga Peninsula",
    "REGION X (NORTHERN MINDANAO)": "Northern Mindanao", "REGION XI (DAVAO REGION)": "Davao Region",
    "REGION XII (SOCCSKSARGEN)": "SOCCSKSARGEN", "REGION XIII (CARAGA)": "Caraga",
    "BANGSAMORO AUTONOMOUS REGION IN MUSLIM MINDANAO (BARMM)": "BARMM",
}
PIPELINE = ("00_combine", "01_clean_annual", "02_harmonize_regions", "03_features")


def _r(v, d=0):
    return None if v is None or not np.isfinite(v) else round(float(v), d)


class ArtifactsMissing(RuntimeError):
    pass


class Service:
    def __init__(self):
        art = config.ARTIFACT_DIR
        missing = [n for n in ("config.json", "explain.json", "backtest.json") if not (art / n).exists()]
        if missing:
            raise ArtifactsMissing(f"missing {', '.join(missing)} in {art}; run: python -m backend.models.train")
        self.cfg = json.loads((art / "config.json").read_text())
        self.explain_art = json.loads((art / "explain.json").read_text())
        self.backtest_art = json.loads((art / "backtest.json").read_text())
        self.geos = [g["geo"] for g in db.run_sql("forecast/geos")[0]]
        self.Q = self.cfg["quantiles"]

    # ------------------------------------------------------------------ meta
    def meta(self) -> dict:
        geos = [{"id": g, "name": SHORT.get(g, g), "island": ISLAND_NAMES[ISLAND[g]] if g in ISLAND else None,
                 "level": "national" if g == config.NATIONAL else "region"} for g in self.geos]
        geos.sort(key=lambda d: (d["level"] != "national", list(SHORT).index(d["id"]) if d["id"] in SHORT else 99))
        yrs = db.run_sql("forecast/years")[0][0]
        return {"geos": geos, "first_year": yrs["a"], "last_year": yrs["b"], "config": self.cfg, "engine": "duckdb",
                "pipeline_sql": {n: db.sql_text(n) for n in PIPELINE}}

    # ------------------------------------------------------------------ data
    @lru_cache(maxsize=64)
    def _series(self, geo: str, crop: str):
        rows, sql = db.run_sql("forecast/series", {"geo": geo, "crop": crop})
        if not rows:
            raise KeyError(f"no data for {geo} / {crop}")
        return rows, sql

    def share_multiplier(self, geo: str, crop: str, delta_pts: np.ndarray) -> np.ndarray:
        """Yield multiplier for a change in irrigated (palay) / yellow (corn) share, from the driver model."""
        sr = self.explain_art["share_response"]
        grid = np.array(sr["deltas_pts"], float)
        if f"{geo}|{crop}" in sr["by_series"]:
            mult = np.array(sr["by_series"][f"{geo}|{crop}"]["mult"])
        else:  # national: production-weighted average of the regions
            ws, ms = [], []
            for g in self.geos:
                k = f"{g}|{crop}"
                if k in sr["by_series"]:
                    ws.append(self._series(g, crop)[0][-1]["prod_t"])
                    ms.append(sr["by_series"][k]["mult"])
            mult = np.average(np.array(ms), axis=0, weights=ws)
        return np.interp(delta_pts, grid, mult)

    # ------------------------------------------------------------------ forecast
    def forecast(self, geo: str, crop: str, horizon: int = 2050, phi="auto", trend_weight: float | None = None,
                 yield_growth: float = 0.0, area_growth: float = 0.0, share_delta: float = 0.0,
                 shock_year: int | None = None, shock_pct: float = 0.0, target: float | None = None,
                 n_paths: int | None = None, seed: int = 7) -> dict:
        t0 = time.perf_counter()
        rows, sql = self._series(geo, crop)
        last = rows[-1]["year"]
        horizon = int(min(max(horizon, last + 1), self.cfg["horizon_max"]))
        h = horizon - last
        years = np.arange(last + 1, horizon + 1)
        w = self.cfg["trend_weight"] if trend_weight is None else float(trend_weight)
        ph = None if phi in (None, "auto") else float(phi)
        ly = np.log([r["prod_t"] / r["area_ha"] for r in rows])
        la = np.log([r["area_ha"] for r in rows])
        fy, fa, Y, A = holt.forecast_paths(ly, la, h, phi=ph, trend_weight=w, k=self.cfg["interval_k"],
                                           n=n_paths or self.cfg["n_paths"], seed=seed)
        base_P = Y * A

        # What-If scenario: deterministic multipliers applied to every simulated path
        t = years - last
        my = (1 + yield_growth / 100) ** t
        ma = (1 + area_growth / 100) ** t
        ramp = np.clip(t / (2050 - last), 0, 1)                    # share change is phased in by 2050
        my = my * self.share_multiplier(geo, crop, share_delta * ramp)
        if shock_year and last < shock_year <= horizon and shock_pct:
            my = my * np.where(years == shock_year, 1 - shock_pct / 100, 1.0)
        Ys, As = Y * my, A * ma
        P = Ys * As

        qs = self.Q
        qp, qy, qa = (np.quantile(M, qs, axis=0) for M in (P, Ys, As))
        qb = np.quantile(base_P, 0.5, axis=0)
        fc = []
        for i, yr in enumerate(years):
            fc.append({"year": int(yr),
                       "prod": [_r(v) for v in qp[:, i]], "yield": [_r(v, 4) for v in qy[:, i]],
                       "area": [_r(v) for v in qa[:, i]], "base_prod_median": _r(qb[i]),
                       "p_target": _r(float((P[:, i] >= target).mean()), 4) if target else None})
        hist = [{"year": r["year"], "prod": _r(r["prod_t"]), "area": _r(r["area_ha"]), "yield": _r(r["yield_t_ha"], 4),
                 "share": _r(r["main_share"], 4), "ma5": _r(r["prod_ma5"]), "adjusted": r["boundary_adjusted"]}
                for r in rows]
        end = P[:, -1]
        cagr = (np.median(end) / rows[-1]["prod_t"]) ** (1 / h) - 1
        return {
            "geo": geo, "name": SHORT.get(geo, geo), "crop": crop, "quantiles": qs, "history": hist, "forecast": fc,
            "summary": {"horizon": horizon, "median": _r(np.median(end)), "p10": _r(np.quantile(end, .1)),
                        "p90": _r(np.quantile(end, .9)), "p025": _r(np.quantile(end, .025)),
                        "p975": _r(np.quantile(end, .975)), "cagr_pct": _r(cagr * 100, 2),
                        "p_target_end": _r(float((end >= target).mean()), 4) if target else None,
                        "first_cross": next((int(r["year"]) for r in fc
                                             if r["p_target"] is not None and r["p_target"] >= 0.5), None)},
            "model": {"yield": fy.as_dict(), "area": fa.as_dict(), "trend_weight": w, "interval_k": self.cfg["interval_k"],
                      "phi_mode": "auto" if ph is None else "fixed", "n_paths": int(P.shape[0])},
            "scenario": {"yield_growth": yield_growth, "area_growth": area_growth, "share_delta": share_delta,
                         "shock_year": shock_year, "shock_pct": shock_pct, "target": target,
                         "yield_mult_end": _r(my[-1], 4), "area_mult_end": _r(ma[-1], 4)},
            "sql": sql,
            "meta": {"row_count": len(hist) + len(fc)},
            "ms": round((time.perf_counter() - t0) * 1000, 1),
        }

    # ------------------------------------------------------------------ explain
    def explain(self, crop: str, geo: str | None = None, year: int | None = None) -> dict:
        ex = self.explain_art
        inst = [i for i in ex["instances"] if i["crop"] == crop]                  # ~650 rows (< 1,000)
        sel = None
        if geo:
            cand = [i for i in inst if i["geo"] == geo]
            if cand:
                sel = next((i for i in cand if i["year"] == year), max(cand, key=lambda i: i["year"]))
        return {"features": ex["features"], "labels": ex["labels"], "islands": ex["islands"], "base": ex["base_log_yield"],
                "importance": ex["importance"], "cv": ex["cv"], "pdp": ex["pdp"][crop],
                "beeswarm": [{"geo": i["geo"], "name": SHORT.get(i["geo"], i["geo"]), "year": i["year"], "x": i["x"],
                              "shap": i["shap"], "pred": i["pred"], "actual": i["actual"]} for i in inst],
                "selected": sel and {**sel, "name": SHORT.get(sel["geo"], sel["geo"])},
                "sql": db.render(db.sql_text("forecast/driver_input"), {"crop": crop}),
                "meta": {"row_count": len(inst)}}

    # ------------------------------------------------------------------ diagnostics
    def backtest(self, geo: str | None = None, crop: str | None = None) -> dict:
        bt = self.backtest_art
        out = {k: bt[k] for k in ("origins", "hmax", "overall", "by_h", "calibration")}
        out["models"] = bt.get("models", ["holt", "naive", "trend"])
        out["by_series"] = [{**s, "name": SHORT.get(s["geo"], s["geo"]),
                             "prod_last": _r(self._series(s["geo"], s["crop"])[0][-1]["prod_t"])} for s in bt["by_series"]]
        if geo and crop:
            out["paths"] = [dict(zip(("origin", "year", "median", "lo80", "hi80", "actual"), p))
                            for p in bt["paths"].get(f"{geo}|{crop}", [])]
        out["sql"] = db.render(db.sql_text("forecast/model_input"))
        out["meta"] = {"row_count": max(len(out["by_series"]), len(out.get("paths", [])), len(out["by_h"]))}
        return out


_service: Service | None = None


def service() -> Service:
    global _service
    if _service is None:
        _service = Service()
    return _service
