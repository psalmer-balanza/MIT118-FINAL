"""Driver model + Explainable-AI outputs (SHAP, PDP) for regional yield.

Forecasting answers "what will happen"; this model answers "why is yield what it is".
It deliberately has NO lagged yield: with last year's yield as an input, the model just
learns persistence and SHAP would only say "because it was high last year". Without it,
the model has to explain yield levels from structural drivers (irrigation, technology
trend, scale, island group, crop), which is what a policy maker can act on.
- Model: scikit-learn HistGradientBoostingRegressor on log(yield), one row per
  region x crop x year. Baselines: Ridge regression and a naive "same as last year".
- Validation: rolling-origin (expanding window) cross-validation by year, so the
  model is never tested on years it has already seen.
- SHAP: EXACT interventional Shapley values. With 6 features there are only 2^6 = 64
  coalitions, so we enumerate them all against a background sample instead of
  approximating (this is what the `shap` library's exact/interventional explainer
  computes). Values are in log-yield units: 0.05 ~= +5% yield.
- PDP: partial dependence curves (average prediction while one feature is varied).
- What-If link: the same model gives the yield response to changing the irrigated
  (palay) or yellow (corn) share, used by the scenario slider.
"""
from __future__ import annotations

from itertools import product
from math import factorial

import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

ISLAND = {
    "CORDILLERA ADMINISTRATIVE REGION (CAR)": 0, "REGION I (ILOCOS REGION)": 0, "REGION II (CAGAYAN VALLEY)": 0,
    "REGION III (CENTRAL LUZON)": 0, "REGION IV-A (CALABARZON)": 0, "MIMAROPA REGION": 0, "REGION V (BICOL REGION)": 0,
    "REGION VI (WESTERN VISAYAS)": 1, "NEGROS ISLAND REGION": 1, "REGION VII (CENTRAL VISAYAS)": 1, "REGION VIII (EASTERN VISAYAS)": 1,
    "REGION IX (ZAMBOANGA PENINSULA)": 2, "REGION X (NORTHERN MINDANAO)": 2, "REGION XI (DAVAO REGION)": 2,
    "REGION XII (SOCCSKSARGEN)": 2, "REGION XIII (CARAGA)": 2, "BANGSAMORO AUTONOMOUS REGION IN MUSLIM MINDANAO (BARMM)": 2,
}
ISLAND_NAMES = ["Luzon", "Visayas", "Mindanao"]
FEATURES = ["year", "main_share", "log_area", "area_yoy", "crop", "island"]
LABELS = {
    "year": "Year (technology trend)",
    "main_share": "Irrigated / yellow share",
    "log_area": "Area harvested (log ha)",
    "area_yoy": "Area change vs last year",
    "crop": "Crop (0 palay, 1 corn)",
    "island": "Island group",
}
CAT = [FEATURES.index("crop"), FEATURES.index("island")]


def design(rows: list[dict]) -> tuple[np.ndarray, np.ndarray, list[dict]]:
    keep, X, y = [], [], []
    for r in rows:
        if r["level"] != "region" or r["geo"] not in ISLAND:
            continue
        need = (r["yield_t_ha"], r["main_share"], r["area_yoy"])
        if any(v is None for v in need) or r["yield_t_ha"] <= 0 or r["area_ha"] <= 0:
            continue
        X.append([r["year"], r["main_share"], np.log(r["area_ha"]),
                  float(np.clip(r["area_yoy"], -0.6, 1.0)), 1.0 if r["crop"] == "Corn" else 0.0,
                  float(ISLAND[r["geo"]])])
        y.append(np.log(r["yield_t_ha"]))
        keep.append(r)
    return np.array(X), np.array(y), keep


def make_gbm() -> HistGradientBoostingRegressor:
    # Domain constraints: more irrigation (or yellow corn) and later years cannot LOWER predicted yield.
    mono = [1 if f in ("year", "main_share") else 0 for f in FEATURES]
    return HistGradientBoostingRegressor(max_iter=400, learning_rate=0.04, max_depth=4, min_samples_leaf=20,
                                         l2_regularization=1.0, categorical_features=CAT, monotonic_cst=mono,
                                         random_state=0)


def make_ridge():
    return make_pipeline(StandardScaler(), Ridge(alpha=1.0))


def rolling_cv(X, y, years, naive, origins=(2005, 2010, 2015, 2020), span=5) -> dict:
    """Expanding-window CV: train on years <= origin, test on the next `span` years."""
    out = {"gbm": [], "ridge": [], "naive": []}
    folds = []
    for o in origins:
        tr, te = years <= o, (years > o) & (years <= o + span)
        if te.sum() == 0:
            continue
        g, r = make_gbm().fit(X[tr], y[tr]), make_ridge().fit(X[tr], y[tr])
        actual = np.exp(y[te])
        preds = {"gbm": np.exp(g.predict(X[te])), "ridge": np.exp(r.predict(X[te])), "naive": naive[te]}
        fold = {"origin": int(o), "test_years": f"{o + 1}-{min(o + span, int(years.max()))}", "n": int(te.sum())}
        ok = ~np.isnan(preds["naive"])
        for k, p in preds.items():
            p, act = p[ok], actual[ok]
            mae = float(np.mean(np.abs(p - act)))
            mape = float(np.mean(np.abs(p - act) / act) * 100)
            out[k].append((mae, mape, int(ok.sum())))
            fold[k] = {"mae": round(mae, 3), "mape": round(mape, 2)}
        folds.append(fold)
    summ = {}
    for k, v in out.items():
        n = sum(x[2] for x in v)
        summ[k] = {"mae": round(sum(x[0] * x[2] for x in v) / n, 3), "mape": round(sum(x[1] * x[2] for x in v) / n, 2)}
    return {"folds": folds, "overall": summ}


def exact_shap(predict, X: np.ndarray, background: np.ndarray, batch: int = 40) -> tuple[np.ndarray, float]:
    """Exact interventional Shapley values for every row of X."""
    M = X.shape[1]
    masks = np.array(list(product([0, 1], repeat=M)), dtype=bool)          # (2^M, M)
    size = masks.sum(1)
    w = np.array([factorial(s) * factorial(M - s - 1) / factorial(M) if s < M else 0.0 for s in size])
    index = {tuple(m): i for i, m in enumerate(masks)}
    with_i = np.zeros((M, len(masks)), dtype=int)
    for j in range(M):
        for k, m in enumerate(masks):
            mm = m.copy(); mm[j] = True
            with_i[j, k] = index[tuple(mm)]
    B = background.shape[0]
    phi = np.zeros_like(X, dtype=float)
    for s in range(0, len(X), batch):
        xb = X[s:s + batch]
        n = len(xb)
        Z = np.broadcast_to(background, (n, len(masks), B, M)).copy()
        sel = np.broadcast_to(masks[None, :, None, :], Z.shape)
        Z[sel] = np.broadcast_to(xb[:, None, None, :], Z.shape)[sel]
        v = predict(Z.reshape(-1, M)).reshape(n, len(masks), B).mean(2)      # value of every coalition
        for j in range(M):
            not_j = ~masks[:, j]
            phi[s:s + n, j] = ((v[:, with_i[j, not_j]] - v[:, not_j]) * w[not_j]).sum(1)
    base = float(predict(background).mean())
    return phi, base


def pdp(predict, X: np.ndarray, j: int, grid: np.ndarray) -> np.ndarray:
    out = []
    for g in grid:
        Z = X.copy(); Z[:, j] = g
        out.append(float(np.exp(predict(Z)).mean()))
    return np.array(out)


def run(rows: list[dict], seed: int = 0) -> dict:
    X, y, keep = design(rows)
    years = X[:, 0]
    naive = np.array([r["yield_lag1"] if r["yield_lag1"] is not None else np.nan for r in keep])
    cv = rolling_cv(X, y, years, naive)
    model = make_gbm().fit(X, y)
    ridge = make_ridge().fit(X, y)
    rng = np.random.default_rng(seed)
    bg = X[rng.choice(len(X), size=min(64, len(X)), replace=False)]
    phi, base = exact_shap(model.predict, X, bg)
    pred = model.predict(X)
    assert np.allclose(phi.sum(1) + base, pred, atol=1e-6), "Shapley values must add up to the prediction"

    instances = []
    for r, x, p, ph, yy in zip(keep, X, pred, phi, y):
        instances.append({"geo": r["geo"], "crop": r["crop"], "year": int(r["year"]),
                          "x": [round(float(v), 4) for v in x], "shap": [round(float(v), 5) for v in ph],
                          "pred": round(float(np.exp(p)), 4), "actual": round(float(np.exp(yy)), 4)})

    pdps = {}
    for crop_flag, crop in ((0.0, "Palay"), (1.0, "Corn")):
        Xc = X[X[:, FEATURES.index("crop")] == crop_flag]
        pdps[crop] = {}
        for f in ("year", "main_share", "log_area", "area_yoy"):
            j = FEATURES.index(f)
            grid = np.unique(np.quantile(Xc[:, j], np.linspace(0.02, 0.98, 24)))
            pdps[crop][f] = {"x": [round(float(g), 4) for g in grid], "y": [round(float(v), 4) for v in pdp(model.predict, Xc, j, grid)]}

    # yield response to the irrigated / yellow share for the What-If slider (latest year per region)
    deltas = list(range(-30, 31, 5))
    last = {}
    for r, x in zip(keep, X):
        k = (r["geo"], r["crop"])
        if k not in last or x[0] > last[k][0]:
            last[k] = x
    share_resp = {}
    for (g, c), x in last.items():
        Z = np.repeat(x[None, :], len(deltas), 0)
        j = FEATURES.index("main_share")
        Z[:, j] = np.clip(x[j] + np.array(deltas) / 100, 0, 1)
        f = np.exp(model.predict(Z))
        share_resp[f"{g}|{c}"] = {"share": round(float(x[j]), 4), "mult": [round(float(v), 4) for v in f / np.exp(model.predict(x[None, :]))[0]]}

    lin = ridge[-1].coef_ / ridge[0].scale_
    return {
        "features": FEATURES, "labels": LABELS, "islands": ISLAND_NAMES, "base_log_yield": round(base, 5),
        "cv": cv, "instances": instances, "pdp": pdps,
        "share_response": {"deltas_pts": deltas, "by_series": share_resp},
        "ridge_coef_per_unit": {f: round(float(c), 5) for f, c in zip(FEATURES, lin)},
        "importance": {f: round(float(np.abs(phi[:, j]).mean()), 5) for j, f in enumerate(FEATURES)},
        "model": model,
    }
