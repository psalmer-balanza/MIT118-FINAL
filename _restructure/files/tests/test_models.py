"""Models: cross-validation runs, skill above baseline, intervals ordered, SHAP adds up."""
from __future__ import annotations

import numpy as np

from backend.models import backtest, holt, prophet_baseline, shortfall
from backend.services import predictive
from backend.services.forecast import service


def test_shortfall_cv_uses_only_past_years():
    res = shortfall.fit("Palay", 2, 0.05, "logit", 3)
    oof = res["preds"][~res["preds"].is_outlook]
    assert oof.year.min() >= shortfall.FIRST_TEST_YEAR
    assert res["outlook_year"] == res["last_year"] + 1
    assert oof.score.between(0, 1).all()


def test_shortfall_auc_above_baseline():
    for crop in ("Palay", "Corn"):
        res = shortfall.fit(crop, 2, 0.05, "logit", 3)
        b = shortfall.bootstrap_bands(res["preds"], 2016, 2025, n_boot=50)
        assert b["auc"] > 0.6, crop                       # no-skill ranking is 0.5
        assert b["ap"] > b["base_rate"], crop               # precision beats the base rate
        assert b["auc_lo"] <= b["auc"] <= b["auc_hi"]


def test_gbm_variant_runs():
    res = shortfall.fit("Corn", 3, 0.10, "gbm", 2)
    assert len(res["boot_models"]) > 0 and res["preds"].score.notna().all()


def test_outlook_intervals_ordered():
    p = shortfall.fit("Palay", 2, 0.05, "logit", 3)["preds"]
    out = p[p.is_outlook]
    assert len(out) > 0
    assert (out.score_lo <= out.score_hi).all()


def test_whatif_moves_risk_in_the_right_direction():
    p = predictive.Params()
    base = predictive.whatif(p, None, None, None, {})["meta"]
    worse = predictive.whatif(p, None, None, None, {"ytd_yield_anom": -0.4})["meta"]
    assert worse["scenario"]["score"] > base["scenario"]["score"]
    assert worse["scenario"]["lo"] <= worse["scenario"]["score"] <= worse["scenario"]["hi"]


def test_statsmodels_coefficients_have_confidence_intervals():
    rows = shortfall.coefficients("Palay", 2, 0.05)
    assert len(rows) == len(shortfall.FEATURES)
    assert all(r["lo"] <= r["coef"] <= r["hi"] for r in rows)


def test_holt_fit_and_intervals_ordered():
    y = np.log(np.linspace(100, 200, 30)) + np.random.default_rng(0).normal(0, .02, 30)
    _, _, Y, A = holt.forecast_paths(y, y * 0 + 5, 10, n=500)
    q = holt.quantiles(Y * A)
    assert np.all(np.diff(q, axis=0) >= 0)
    assert np.all(q[8] - q[0] > 0)


def test_forecast_response_contract():
    r = service().forecast("PHILIPPINES", "Palay", horizon=2040, target=2.5e7, yield_growth=0.5)
    assert r["forecast"][-1]["year"] == 2040
    assert len(r["history"]) + len(r["forecast"]) < 1000
    assert 0 <= r["summary"]["p_target_end"] <= 1
    for row in r["forecast"]:
        assert row["prod"] == sorted(row["prod"])           # 2.5% ... 97.5% quantiles ordered


def test_shap_adds_up():
    e = service().explain("Palay", "REGION III (CENTRAL LUZON)", 2025)
    sel = e["selected"]
    assert abs(np.exp(e["base"] + sum(sel["shap"])) - sel["pred"]) < 0.02


def test_backtest_includes_baselines():
    bt = service().backtest()
    assert {"holt", "naive", "trend"} <= set(bt["models"])
    assert bt["overall"]["cover95"] > 80


def test_ets_and_prophet_baselines_forecast():
    years = np.arange(1990, 2012)
    values = np.linspace(1e6, 2e6, len(years))
    ets = backtest.ets_forecast(values, 3)
    assert ets.shape == (3,) and np.all(ets > 0)
    pro = prophet_baseline.forecast(years, values, 3)
    if prophet_baseline.AVAILABLE:
        assert len(pro["median"]) == 3 and all(lo <= m <= hi for lo, m, hi in zip(pro["lo"], pro["median"], pro["hi"]))
    else:
        assert pro is None
