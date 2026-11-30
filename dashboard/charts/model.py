"""Shortfall early-warning classifier: time-aware cross-validation, outlook, projections, bootstrap bands.

Pure Python + scikit-learn, no Dash imports, so the same functions can back a FastAPI endpoint.
"""
import threading
from functools import lru_cache

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.decomposition import PCA
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.manifold import TSNE
from sklearn.metrics import average_precision_score, roc_auc_score
from sklearn.neighbors import KNeighborsRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from . import model_sql

FEATURES = {
    "ytd_yield_anom": "Year-to-date yield vs 3-yr avg",
    "ytd_area_anom": "Year-to-date area vs 3-yr avg",
    "region_ytd_anom": "Regional year-to-date yield vs 3-yr avg",
    "national_ytd_anom": "National year-to-date yield vs 3-yr avg",
    "prev_year_anom": "Last year's yield vs its 3-yr avg",
    "yield_trend": "5-yr yield trend (% per year)",
    "yield_cv": "5-yr yield volatility (CV)",
    "late_area_share": "Usual share of area harvested later in the year",
    "irrigated_share": "Irrigated (palay) or yellow (corn) area share",
}
MODELS = {"logit": "Logistic regression", "gbm": "Gradient boosting"}
FLEX = {
    "logit": {1: 0.01, 2: 0.1, 3: 1.0, 4: 10.0, 5: 100.0},
    "gbm": {1: 1, 2: 2, 3: 3, 4: 4, 5: 6},
}
FIRST_TEST_YEAR = 2000
GRID = 31
SEED = 118


def make_model(kind, flex):
    if kind == "gbm":
        clf = HistGradientBoostingClassifier(max_depth=FLEX["gbm"][flex], learning_rate=0.08, max_iter=100,
                                             l2_regularization=1.0, random_state=SEED)
    else:
        clf = LogisticRegression(C=FLEX["logit"][flex], max_iter=2000)
    return Pipeline([("impute", SimpleImputer(strategy="median")), ("scale", StandardScaler()), ("clf", clf)])


@lru_cache(maxsize=8)
def feature_table(crop, cutoff, drop):
    df, sql = model_sql.features(crop, cutoff, drop)
    cols = list(FEATURES)
    df[cols] = df[cols].astype(float).replace([np.inf, -np.inf], np.nan)
    return df, sql


_fit_lock = threading.Lock()


def fit(crop, cutoff, drop, kind, flex):
    """Cached model results. Fits run one at a time so parallel callbacks reuse the cache instead of competing."""
    with _fit_lock:
        return _fit(crop, cutoff, drop, kind, flex)


@lru_cache(maxsize=16)
def _fit(crop, cutoff, drop, kind, flex):
    """Expanding-window CV: for each test year, train on all earlier labelled years only."""
    df, sql = feature_table(crop, cutoff, drop)
    X_cols = list(FEATURES)
    labelled = df[df.shortfall.notna()].copy()
    labelled["shortfall"] = labelled.shortfall.astype(int)
    last_year = int(labelled.year.max())

    folds = []
    for year in range(FIRST_TEST_YEAR, last_year + 1):
        train = labelled[labelled.year < year]
        test = labelled[labelled.year == year]
        if test.empty or train.shortfall.nunique() < 2:
            continue
        m = make_model(kind, flex).fit(train[X_cols], train.shortfall)
        folds.append(pd.Series(m.predict_proba(test[X_cols])[:, 1], index=test.index))
    oof = labelled.loc[pd.concat(folds).index].copy()
    oof["score"] = pd.concat(folds)
    oof["is_outlook"] = False

    final = make_model(kind, flex).fit(labelled[X_cols], labelled.shortfall)

    outlook = df[df.shortfall.isna() & (df.year > last_year)].copy()
    if not outlook.empty:
        outlook["score"] = final.predict_proba(outlook[X_cols])[:, 1]
        rng = np.random.default_rng(SEED)
        boots = []
        for _ in range(30 if kind == "logit" else 8):
            idx = rng.integers(0, len(labelled), len(labelled))
            sample = labelled.iloc[idx]
            boots.append(make_model(kind, flex).fit(sample[X_cols], sample.shortfall).predict_proba(outlook[X_cols])[:, 1])
        boots = np.vstack(boots)
        outlook["score_lo"] = np.quantile(boots, 0.1, axis=0)
        outlook["score_hi"] = np.quantile(boots, 0.9, axis=0)
        outlook["is_outlook"] = True

    preds = pd.concat([oof, outlook], ignore_index=True)
    preds["shortfall"] = preds.shortfall.astype(float)
    for col in ("score_lo", "score_hi"):
        if col not in preds:
            preds[col] = np.nan

    # Projection axes are fixed per crop/horizon so points do not jump when the window moves.
    pre = Pipeline(final.steps[:2])
    Z = pre.transform(preds[X_cols])
    pca = PCA(n_components=2, random_state=SEED).fit(pre.transform(labelled[X_cols]))
    preds[["pc1", "pc2"]] = pca.transform(Z)

    return {
        "preds": preds, "sql": sql, "final": final, "pca": pca, "kind": kind,
        "last_year": last_year, "outlook_year": int(outlook.year.max()) if not outlook.empty else None,
        "first_test_year": int(oof.year.min()),
    }


def axis_label(pca, i):
    load = pca.components_[i]
    top = np.argsort(-np.abs(load))[:2]
    names = list(FEATURES.values())
    parts = [("+" if load[j] > 0 else "−") + names[j].split(" vs ")[0].split(" (")[0].lower() for j in top]
    return f"PC{i + 1} ({pca.explained_variance_ratio_[i]:.0%} of variance): " + ", ".join(parts)


def window(result, year_from, year_to):
    p = result["preds"]
    return p[(p.is_outlook) | p.year.between(year_from, year_to)].copy()


def classify(points, threshold):
    out = np.where(points.shortfall.isna(), "Outlook",
          np.where(points.score >= threshold,
                   np.where(points.shortfall == 1, "TP", "FP"),
                   np.where(points.shortfall == 1, "FN", "TN")))
    return pd.Series(out, index=points.index)


@lru_cache(maxsize=16)
def _tsne(crop, cutoff, drop, kind, flex, year_from, year_to):
    pts = window(fit(crop, cutoff, drop, kind, flex), year_from, year_to)
    pre = Pipeline(fit(crop, cutoff, drop, kind, flex)["final"].steps[:2])
    Z = pre.transform(pts[list(FEATURES)])
    emb = TSNE(n_components=2, perplexity=30, init="pca", random_state=SEED).fit_transform(Z)
    return pts.index.to_numpy(), emb


def projection(crop, cutoff, drop, kind, flex, year_from, year_to, method):
    """Points in 2-D plus a GRID x GRID probability surface.

    PCA: the surface is the final model evaluated on the PCA plane (other directions held at the mean).
    t-SNE: no inverse map exists, so the surface is a distance-weighted k-NN average of model scores.
    """
    res = fit(crop, cutoff, drop, kind, flex)
    pts = window(res, year_from, year_to)
    if method == "tsne":
        idx, emb = _tsne(crop, cutoff, drop, kind, flex, year_from, year_to)
        pts = pts.loc[idx]
        pts["x"], pts["y"] = emb[:, 0], emb[:, 1]
    else:
        pts["x"], pts["y"] = pts.pc1, pts.pc2

    pad_x = (pts.x.max() - pts.x.min()) * 0.04
    pad_y = (pts.y.max() - pts.y.min()) * 0.04
    gx = np.linspace(pts.x.quantile(0.005) - pad_x, pts.x.quantile(0.995) + pad_x, GRID)
    gy = np.linspace(pts.y.quantile(0.005) - pad_y, pts.y.quantile(0.995) + pad_y, GRID)
    xx, yy = np.meshgrid(gx, gy)
    plane = np.c_[xx.ravel(), yy.ravel()]
    if method == "tsne":
        knn = KNeighborsRegressor(n_neighbors=15, weights="distance").fit(pts[["x", "y"]].to_numpy(), pts.score.to_numpy())
        z = knn.predict(plane)
    else:
        z = res["final"].named_steps["clf"].predict_proba(res["pca"].inverse_transform(plane))[:, 1]
    labels = ("t-SNE 1", "t-SNE 2") if method == "tsne" else (axis_label(res["pca"], 0), axis_label(res["pca"], 1))
    return pts, gx, gy, z.reshape(GRID, GRID), labels


def bootstrap_bands(preds, year_from, year_to, n_boot=200):
    """Percentile bands (5-95%) for ROC, PR and AUC by resampling whole years (keeps within-year correlation)."""
    p = preds[preds.shortfall.notna() & preds.year.between(year_from, year_to)]
    y, s, years = p.shortfall.to_numpy(int), p.score.to_numpy(), p.year.to_numpy()
    grid = np.linspace(0, 1, 51)
    rng = np.random.default_rng(SEED)
    uniq = np.unique(years)
    by_year = {yr: np.flatnonzero(years == yr) for yr in uniq}
    tprs, precs, aucs, aps = [], [], [], []
    for _ in range(n_boot):
        idx = np.concatenate([by_year[yr] for yr in rng.choice(uniq, len(uniq))])
        yb, sb = y[idx], s[idx]
        if yb.min() == yb.max():
            continue
        aucs.append(roc_auc_score(yb, sb))
        aps.append(average_precision_score(yb, sb))
        order = np.argsort(-sb)
        tp = np.cumsum(yb[order])
        fp = np.cumsum(1 - yb[order])
        tpr, fpr = tp / tp[-1], fp / fp[-1]
        prec = tp / (tp + fp)
        tprs.append(np.interp(grid, np.r_[0, fpr], np.r_[0, tpr]))
        rec_grid = np.maximum.accumulate(prec[::-1])[::-1]
        precs.append(np.interp(grid, tpr, rec_grid, left=rec_grid[0]))
    tprs, precs = np.array(tprs), np.array(precs)
    auc = roc_auc_score(y, s) if y.min() != y.max() else np.nan
    ap = average_precision_score(y, s) if y.min() != y.max() else np.nan
    return {
        "grid": grid,
        "tpr_lo": np.quantile(tprs, 0.05, axis=0), "tpr_hi": np.quantile(tprs, 0.95, axis=0),
        "prec_lo": np.quantile(precs, 0.05, axis=0), "prec_hi": np.quantile(precs, 0.95, axis=0),
        "auc": auc, "auc_lo": np.quantile(aucs, 0.05), "auc_hi": np.quantile(aucs, 0.95),
        "ap": ap, "ap_lo": np.quantile(aps, 0.05), "ap_hi": np.quantile(aps, 0.95),
        "base_rate": y.mean(), "n": len(y),
    }


def warm(crops=("Palay", "Corn"), horizons=(2, 3), drop=0.05):
    """Pre-fit the default model for each crop and horizon so the first page view is instant."""
    for crop in crops:
        for h in horizons:
            fit(crop, h, drop, "logit", 3)
