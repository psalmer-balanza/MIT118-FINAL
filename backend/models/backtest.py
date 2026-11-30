"""Rolling-origin backtest of the production forecasts (the model-diagnostic layer).

For each origin year (2000, 2005, 2010, 2015) every series is re-fitted on data up to
that year only, then forecast 1..10 years ahead and compared with what actually
happened. These models are compared:
  holt     damped-trend x no-change combination on log yield x log area, with
           calibrated intervals (what the dashboard uses; see holt.forecast_paths)
  naive    production stays at the last observed value
  trend    log-linear trend fitted on all years up to the origin
  ets      statsmodels damped-trend exponential smoothing on log production (library cross-check)
  prophet  Prophet on log production (see prophet_baseline.py), when Prophet is installed
We also measure interval CALIBRATION: how often the actual value fell inside the
80% and 95% bands. Well-calibrated bands should contain it ~80% / ~95% of the time.
"""
from __future__ import annotations

import warnings

import numpy as np

from . import holt, prophet_baseline

ORIGINS = (2000, 2005, 2010, 2015)
HMAX = 10


def series(rows: list[dict]) -> dict:
    out: dict = {}
    for r in rows:
        if r["prod_t"] and r["area_ha"]:
            out.setdefault((r["geo"], r["crop"]), []).append((r["year"], r["prod_t"], r["area_ha"]))
    return {k: sorted(v) for k, v in out.items()}


def ets_forecast(values: np.ndarray, h: int) -> np.ndarray:
    """statsmodels ExponentialSmoothing with a damped additive trend on log values."""
    from statsmodels.tsa.holtwinters import ExponentialSmoothing

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        fit = ExponentialSmoothing(np.log(values), trend="add", damped_trend=True,
                                   initialization_method="estimated").fit()
    return np.exp(fit.forecast(h))


def run(rows: list[dict], n_paths: int = 600, trend_weight: float = 0.5, width_k: float = 1.0,
        origins=ORIGINS, baselines: bool = False) -> list[dict]:
    """Backtest records. baselines=True adds the statsmodels ETS and Prophet comparisons."""
    recs = []
    for (geo, crop), s in series(rows).items():
        yrs = np.array([x[0] for x in s]); prod = np.array([x[1] for x in s]); area = np.array([x[2] for x in s])
        last_year = int(yrs.max())
        for o in origins:
            tr = yrs <= o
            if tr.sum() < 10:
                continue
            h = min(HMAX, last_year - o)
            ly, la = np.log(prod[tr] / area[tr]), np.log(area[tr])
            _, _, Y, A = holt.forecast_paths(ly, la, h, trend_weight=trend_weight, k=width_k, n=n_paths, seed=o)
            q = holt.quantiles(Y * A)
            t = np.arange(tr.sum())
            slope, icpt = np.polyfit(t, np.log(prod[tr]), 1)
            ets = ets_forecast(prod[tr], h) if baselines else None
            pro = prophet_baseline.forecast(yrs[tr], prod[tr], h) if baselines else None
            for k in range(h):
                yr = o + k + 1
                m = yrs == yr
                if not m.any():
                    continue
                act = float(prod[m][0])
                recs.append({"geo": geo, "crop": crop, "origin": o, "year": yr, "h": k + 1, "actual": act,
                             "holt": float(q[4, k]), "lo80": float(q[2, k]), "hi80": float(q[6, k]),
                             "lo95": float(q[0, k]), "hi95": float(q[8, k]),
                             "naive": float(prod[tr][-1]), "trend": float(np.exp(icpt + slope * (len(t) + k))),
                             "ets": float(ets[k]) if ets is not None else None,
                             "prophet": float(pro["median"][k]) if pro else None})
    return recs


def calibrate(rows: list[dict], trend_weight: float = 0.5, grid=(1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5)) -> dict:
    """Pick the interval-width factor k on EARLY origins (2000, 2005) so 95% bands cover ~95%,
    then report coverage on the LATER origins (2010, 2015) that were not used to pick k."""
    trials = []
    for k in grid:
        r = run(rows, n_paths=400, trend_weight=trend_weight, width_k=k, origins=(2000, 2005))
        c80 = float(np.mean([x["lo80"] <= x["actual"] <= x["hi80"] for x in r])) * 100
        c95 = float(np.mean([x["lo95"] <= x["actual"] <= x["hi95"] for x in r])) * 100
        trials.append({"k": k, "cover80": round(c80, 1), "cover95": round(c95, 1)})
    best = min(trials, key=lambda t: abs(t["cover95"] - 95) + 0.5 * abs(t["cover80"] - 80))
    return {"k": best["k"], "trials": trials, "fitted_on_origins": [2000, 2005]}


def ape(p, a):
    return abs(p - a) / a * 100


def models_in(recs: list[dict]) -> tuple[str, ...]:
    extra = tuple(m for m in ("ets", "prophet") if recs and all(x.get(m) is not None for x in recs))
    return ("holt", "naive", "trend") + extra


def summarize(recs: list[dict], holdout_origins=(2010, 2015)) -> dict:
    models = models_in(recs)
    by_h = []
    for h in range(1, HMAX + 1):
        r = [x for x in recs if x["h"] == h]
        if not r:
            continue
        by_h.append({"h": h, "n": len(r),
                     **{f"mape_{m}": round(float(np.mean([ape(x[m], x["actual"]) for x in r])), 2) for m in models},
                     "cover80": round(float(np.mean([x["lo80"] <= x["actual"] <= x["hi80"] for x in r])) * 100, 1),
                     "cover95": round(float(np.mean([x["lo95"] <= x["actual"] <= x["hi95"] for x in r])) * 100, 1)})
    by_series = []
    keys = sorted({(x["geo"], x["crop"]) for x in recs})
    for g, c in keys:
        r = [x for x in recs if x["geo"] == g and x["crop"] == c and x["h"] <= 5]
        worst = max(r, key=lambda x: ape(x["holt"], x["actual"]))
        by_series.append({"geo": g, "crop": c, "n": len(r),
                          "mape_holt": round(float(np.mean([ape(x["holt"], x["actual"]) for x in r])), 2),
                          "mape_naive": round(float(np.mean([ape(x["naive"], x["actual"]) for x in r])), 2),
                          "cover95": round(float(np.mean([x["lo95"] <= x["actual"] <= x["hi95"] for x in r])) * 100, 1),
                          "worst_year": worst["year"], "worst_origin": worst["origin"],
                          "worst_ape": round(ape(worst["holt"], worst["actual"]), 1)})
    overall = {m: round(float(np.mean([ape(x[m], x["actual"]) for x in recs])), 2) for m in models}
    overall["cover80"] = round(float(np.mean([x["lo80"] <= x["actual"] <= x["hi80"] for x in recs])) * 100, 1)
    overall["cover95"] = round(float(np.mean([x["lo95"] <= x["actual"] <= x["hi95"] for x in recs])) * 100, 1)
    overall["n"] = len(recs)
    ho = [x for x in recs if x["origin"] in holdout_origins]
    overall["holdout_cover80"] = round(float(np.mean([x["lo80"] <= x["actual"] <= x["hi80"] for x in ho])) * 100, 1)
    overall["holdout_cover95"] = round(float(np.mean([x["lo95"] <= x["actual"] <= x["hi95"] for x in ho])) * 100, 1)
    paths = {}
    for x in recs:
        paths.setdefault(f'{x["geo"]}|{x["crop"]}', []).append(
            [x["origin"], x["year"], round(x["holt"]), round(x["lo80"]), round(x["hi80"]), round(x["actual"])])
    return {"origins": list(ORIGINS), "hmax": HMAX, "models": list(models), "overall": overall, "by_h": by_h,
            "by_series": by_series, "paths": paths}
