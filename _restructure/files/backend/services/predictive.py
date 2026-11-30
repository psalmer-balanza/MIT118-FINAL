"""Predictive tab: shortfall-classifier fits, threshold sweeps, diagnostics and what-if rescoring.

The model (backend.models.shortfall) produces out-of-fold scores. They are registered in DuckDB as the
view `preds`, and every diagnostic table (sweep, lift, region errors, timeline, outlook) is aggregated
from it in SQL (backend/etl/sql/predictive/*.sql).
"""
from __future__ import annotations

import pickle
from dataclasses import dataclass
from functools import lru_cache

import numpy as np
import pandas as pd

from backend import config, db
from backend.models import shortfall
from backend.services.charts import code_name, response, year_bounds

DROPS = shortfall.DROPS
MAX_SPAN = 10
MARGIN = 0.10
OUTLOOK_TOP = 20
COLUMNS = ["region", "region_code", "province", "year", "score", "score_lo", "score_hi", "shortfall",
           "is_outlook", "yield", "yield_base", "yield_anom"]


@dataclass(frozen=True)
class Params:
    crop: str = "Palay"
    horizon: int = 2
    model: str = "logit"
    flex: int = 3
    drop: float = 0.05
    year_from: int = 2016
    year_to: int = 2025
    threshold: float = 0.30
    cost_fp: float = 1.0
    cost_fn: float = 4.0

    @property
    def fit_key(self) -> tuple:
        return shortfall.key(self.crop, self.horizon, self.drop, self.model, self.flex)

    def window(self) -> tuple[int, int, bool]:
        """Evaluation years: inside the test years, at most MAX_SPAN long (the end year wins)."""
        _, last = year_bounds()
        y0, y1 = sorted((int(self.year_from), int(self.year_to)))
        y1 = max(shortfall.FIRST_TEST_YEAR, min(y1, last))
        y0 = max(shortfall.FIRST_TEST_YEAR, min(y0, y1))
        capped = y1 - y0 + 1 > MAX_SPAN
        return (y1 - MAX_SPAN + 1 if capped else y0), y1, capped


def load_artifacts() -> None:
    path = config.ARTIFACT_DIR / "shortfall.pkl"
    if path.exists():
        with open(path, "rb") as f:
            shortfall.preload(pickle.load(f))


def fit(p: Params) -> dict:
    return shortfall.fit(*p.fit_key)


def preds_frame(p: Params) -> pd.DataFrame:
    return fit(p)["preds"][COLUMNS + ["pc1", "pc2"]]


def _run(name: str, p: Params, extra: dict | None = None):
    y0, y1, _ = p.window()
    params = {"year_from": y0, "year_to": y1, "threshold": float(p.threshold), "cost_fp": float(p.cost_fp),
              "cost_fn": float(p.cost_fn), "drop": float(p.drop), **(extra or {})}
    return db.run_sql(f"predictive/{name}", params, register={"preds": preds_frame(p)})


@lru_cache(maxsize=64)
def _sweep(p: Params):
    return _run("sweep", p)


def nearest(rows: list[dict], threshold: float) -> dict:
    return min(rows, key=lambda r: abs(r["threshold"] - threshold))


def _bands(p: Params) -> dict:
    y0, y1, _ = p.window()
    b = shortfall.bands(*p.fit_key, y0, y1)
    return {k: (v.tolist() if isinstance(v, np.ndarray) else db.clean(v)) for k, v in b.items()}


def pct(x) -> str:
    return "n/a" if x is None else f"{x:.0%}"


def label_years(p: Params) -> dict:
    y0, y1, capped = p.window()
    return {"year_from": y0, "year_to": y1, "capped": capped, "max_span": MAX_SPAN,
            "first_test_year": shortfall.FIRST_TEST_YEAR}


def selection(p: Params, region: str | None, province: str | None, year: int | None) -> dict:
    preds = fit(p)["preds"]
    if province:
        rows = preds[(preds.province == province) & ((preds.region == region) if region else True)]
        if not rows.empty:
            row = rows[rows.year == year].iloc[0] if year is not None and (rows.year == year).any() \
                else rows.sort_values("year").iloc[-1]
            return {"region": row.region, "province": row.province, "year": int(row.year)}
    pool = preds[preds.is_outlook]
    if region:
        in_region = pool[pool.region == region]
        pool = in_region if not in_region.empty else pool
    top = (pool if not pool.empty else preds).sort_values("score").iloc[-1]
    return {"region": top.region, "province": top.province, "year": int(top.year)}


# ---------------------------------------------------------------------------- charts

def surface(p: Params, projection: str = "pca"):
    res = fit(p)
    y0, y1, _ = p.window()
    pts, gx, gy, z, labels = shortfall.projection(*p.fit_key, y0, y1, projection)
    pts = pts.assign(outcome=shortfall.classify(pts, p.threshold))
    rows = [{k: db.clean(v) for k, v in r.items()} for r in
            pts[["x", "y", "region", "region_code", "province", "year", "score", "yield_anom", "shortfall",
                 "outcome"]].to_dict("records")]
    counts = pts.outcome.value_counts().to_dict()
    misses = counts.get("FP", 0) + counts.get("FN", 0)
    note = (f"Each dot is a province-year from {y0}–{y1}, scored by a model trained only on earlier years. "
            f"The solid line is the {p.threshold:.2f} decision boundary, dotted lines are ±{MARGIN:.2f} confidence "
            f"margins, red dashed rings mark where the {misses} errors cluster. Click a dot to trace that province "
            "in the other views.")
    if projection == "tsne":
        note = note.replace("The solid line", "The background is the average risk of nearby points (t-SNE has no "
                                              "inverse map). The solid line")
    return response(rows, res["sql"], title=f"{p.crop} shortfall risk, {shortfall.MODELS[p.model].lower()}, "
                                             f"forecast after Q{p.horizon}",
                    insight=note, gx=gx.tolist(), gy=gy.tolist(), z=np.round(z, 4).tolist(), labels=list(labels),
                    threshold=p.threshold, margin=MARGIN, projection=projection, outcomes=counts,
                    surface_cells=int(z.size), outlook_year=res["outlook_year"], **label_years(p))


def roc(p: Params):
    rows, sql = _sweep(p)
    b = _bands(p)
    row = nearest(rows, p.threshold)
    tp, fp, fn = row["tp"], row["fp"], row["fn"]
    cards = [
        {"key": "auc", "label": "Ranking skill (ROC AUC)", "value": f"{b['auc']:.2f}",
         "note": f"90% range {b['auc_lo']:.2f}–{b['auc_hi']:.2f} · {b['n']} province-years"},
        {"key": "recall", "label": "Shortfalls caught", "value": f"{tp} of {tp + fn}",
         "note": f"{pct(row['tpr'])} recall · {fn} missed"},
        {"key": "precision", "label": "Flags that were real", "value": pct(row["precision"]),
         "note": f"{fp} false alarms of {tp + fp} flags"},
    ]
    y0, y1, _ = p.window()
    note = (f"Shaded band is the 90% range from 200 bootstrap resamples of whole years. At threshold "
            f"{p.threshold:.2f} the model catches {pct(row['tpr'])} of shortfalls with a {pct(row['fpr'])} "
            "false-alarm rate.")
    return response(rows, sql, title=f"ROC curve, {y0}–{y1}", insight=note, bands=b, current=row, cards=cards,
                    **label_years(p))


def pr(p: Params):
    rows, sql = _sweep(p)
    b = _bands(p)
    row = nearest(rows, p.threshold)
    y0, y1, _ = p.window()
    note = (f"Only {b['base_rate']:.0%} of province-years had a shortfall, so precision is the honest measure. "
            f"At {p.threshold:.2f}, {pct(row['precision'])} of flags were real.")
    return response(rows, sql, title=f"Precision–recall curve, {y0}–{y1}", insight=note, bands=b, current=row,
                    **label_years(p))


def cost(p: Params):
    rows, sql = _sweep(p)
    row = nearest(rows, p.threshold)
    best = min(rows, key=lambda r: r["cost"])
    y0, y1, _ = p.window()
    note = (f"Total cost = false alarms × {p.cost_fp:g} + missed shortfalls × {p.cost_fn:g}. The cheapest threshold "
            f"is {best['threshold']:.2f} ({best['cost']:,.0f} vs {row['cost']:,.0f} now). Raise the cost of a miss "
            "to see the best threshold move left.")
    cards = [{"key": "cost", "label": "Total cost", "value": f"{row['cost']:,.0f}",
              "note": f"Lowest possible {best['cost']:,.0f} at {best['threshold']:.2f}"}]
    return response(rows, sql, title=f"Cost of each threshold, {y0}–{y1}", insight=note, current=row, best=best,
                    cost_fp=p.cost_fp, cost_fn=p.cost_fn, cards=cards, **label_years(p))


def lift(p: Params):
    rows, sql = _run("lift", p)
    sweep_rows, _ = _sweep(p)
    row = nearest(sweep_rows, p.threshold)
    y0, y1, _ = p.window()
    note = (f"Inspecting the riskiest 10% of province-years finds shortfalls {rows[1]['lift']:.1f}× more often than "
            f"picking at random (dashed line), and covers {rows[1]['gain']:.0%} of all shortfalls."
            if len(rows) > 1 and rows[1]["lift"] is not None else "")
    return response(rows, sql, title=f"Cumulative lift, {y0}–{y1}", insight=note,
                    flagged_share=row["flagged_share"], **label_years(p))


def region_errors(p: Params, highlight: str | None = None):
    rows, sql = _run("region_errors", p)
    worst = rows[0] if rows else None
    note = ("Missed shortfalls and false alarms as a share of each region's province-years. "
            + (f"{code_name(worst['region_code'])} is hardest to call ({worst['error_rate']:.0%} wrong). " if worst else "")
            + "Click a bar to highlight that region in the other views.")
    return response(rows, sql, title=f"Errors by region at threshold {p.threshold:.2f}", insight=note,
                    highlight=highlight, **label_years(p))


def timeline(p: Params, region: str | None, province: str | None, year: int | None):
    sel = selection(p, region, province, year)
    rows, sql = _run("timeline", p, {"region": sel["region"], "province": sel["province"]})
    out_year = fit(p)["outlook_year"]
    note = (f"{sel['province']}: yield against its shortfall line, with the model's risk below. Grey bars are years "
            f"without a shortfall, red bars years with one; the black bar is the {out_year} outlook with its 80% "
            "bootstrap range." if out_year else f"{sel['province']}: yield against its shortfall line.")
    return response(rows, sql, title=f"{sel['province']} history and risk", insight=note, selected=sel,
                    threshold=p.threshold, **label_years(p))


def outlook(p: Params):
    rows, sql = _run("outlook", p, {"top_n": OUTLOOK_TOP})
    res = fit(p)
    out_year = res["outlook_year"]
    first = rows[0] if rows else {}
    cards = [{"key": "outlook", "label": "Open-year outlook",
              "value": f"{first.get('flagged_total', 0)} provinces" if out_year else "n/a",
              "note": (f"flagged for {out_year} · {first.get('flagged_sure', 0)} even at the low end of their range"
                       if out_year else "")}]
    note = (f"{out_year} is still open (data to Q{p.horizon}). These are the {len(rows)} riskiest provinces with the "
            f"80% range from bootstrap refits. {first.get('flagged_total', 0)} of {first.get('provinces', 0)} provinces "
            f"are above the {p.threshold:.2f} threshold; {first.get('flagged_sure', 0)} stay above it even at the low "
            "end of their range." if out_year and rows else "No open year to score.")
    return response(rows, sql, title=f"{p.crop} shortfall outlook, {out_year}" if out_year else "Outlook",
                    insight=note, outlook_year=out_year, threshold=p.threshold, cards=cards)


def coefficients(p: Params):
    rows = shortfall.coefficients(p.crop, p.horizon, p.drop)
    _, sql = shortfall.feature_table(p.crop, p.horizon, round(float(p.drop), 2))
    top = rows[0] if rows else None
    note = ("statsmodels logistic regression on standardised features: bars show how a one-standard-deviation "
            "increase changes the odds of a shortfall, with 95% confidence intervals. "
            + (f"{top['label']} matters most (odds × {top['odds_ratio']:.2f} per SD)." if top else ""))
    return response(rows, sql, title=f"What drives {p.crop.lower()} shortfall risk", insight=note)


# ---------------------------------------------------------------------------- what-if

def whatif(p: Params, region: str | None, province: str | None, year: int | None, overrides: dict) -> dict:
    """Re-score one province-year after changing its model inputs."""
    res = fit(p)
    sel = selection(p, region, province, year)
    feats, _ = shortfall.feature_table(p.crop, p.horizon, round(float(p.drop), 2))
    base = feats[(feats.region == sel["region"]) & (feats.province == sel["province"]) & (feats.year == sel["year"])]
    base = base.iloc[[0]][list(shortfall.FEATURES)].astype(float)
    changed = base.copy()
    for name, value in (overrides or {}).items():
        if name in shortfall.FEATURES and value is not None:
            changed[name] = float(value)
    s0, lo0, hi0 = shortfall.score_rows(res, base)
    s1, lo1, hi1 = shortfall.score_rows(res, changed)
    effects = []
    for name in shortfall.FEATURES:
        if not np.isclose(changed[name].iloc[0], base[name].iloc[0], equal_nan=True):
            only = base.copy()
            only[name] = changed[name].iloc[0]
            effects.append({"feature": name, "label": shortfall.FEATURES[name],
                            "delta": float(shortfall.score_rows(res, only)[0][0] - s0[0])})
    pos0, pos1 = shortfall.project(res, base)[0], shortfall.project(res, changed)[0]
    ranges = res["ranges"]
    features = [{"feature": n, "label": shortfall.FEATURES[n], "base": db.clean(float(base[n].iloc[0])),
                 "value": db.clean(float(changed[n].iloc[0])), **ranges[n]} for n in shortfall.FEATURES]
    flagged = bool(s1[0] >= p.threshold)
    sql = db.render(db.sql_text("predictive/features"), {"crop": p.crop, "cutoff": p.horizon, "drop": p.drop})
    return response(features, sql, title=f"What-if: {sel['province']} {sel['year']}", selected=sel,
                    base={"score": float(s0[0]), "lo": float(lo0[0]), "hi": float(hi0[0]),
                          "x": float(pos0[0]), "y": float(pos0[1])},
                    scenario={"score": float(s1[0]), "lo": float(lo1[0]), "hi": float(hi1[0]),
                              "x": float(pos1[0]), "y": float(pos1[1]), "flagged": flagged},
                    effects=sorted(effects, key=lambda e: -abs(e["delta"])), threshold=p.threshold,
                    insight=(f"With these inputs the model puts {sel['province']}'s {sel['year']} shortfall risk at "
                             f"{s1[0]:.0%} (80% range {lo1[0]:.0%}–{hi1[0]:.0%}), "
                             f"{'above' if flagged else 'below'} the {p.threshold:.2f} threshold; the observed inputs "
                             f"gave {s0[0]:.0%}."))


def meta() -> dict:
    return {"models": shortfall.MODELS, "flex": shortfall.FLEX, "drops": list(shortfall.DROPS),
            "features": shortfall.FEATURES, "first_test_year": shortfall.FIRST_TEST_YEAR, "max_span": MAX_SPAN}
