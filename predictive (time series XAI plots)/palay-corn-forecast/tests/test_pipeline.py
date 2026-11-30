"""Run with:  python -m pytest -q   (needs artifacts: python -m ml.train)"""
import numpy as np

from api.service import Service
from etl.db import Engine
from ml import holt

ENG = Engine().build()


def test_regions_sum_to_national():
    rows = ENG.query("""SELECT year,
        SUM(CASE WHEN level='region' THEN prod_t END) reg,
        SUM(CASE WHEN level='national' THEN prod_t END) nat
        FROM panel WHERE croptype='Palay' GROUP BY year""")
    for r in rows:
        assert abs(r["reg"] - r["nat"]) / r["nat"] < 1e-6


def test_nir_has_full_history_after_harmonization():
    n = ENG.query("SELECT COUNT(*) n FROM features WHERE geo='NEGROS ISLAND REGION' AND crop='Palay'")[0]["n"]
    assert n == 39


def test_feature_table_is_small():
    assert ENG.query("SELECT COUNT(*) n FROM features")[0]["n"] < 2000


def test_holt_fit_and_intervals_ordered():
    y = np.log(np.linspace(100, 200, 30)) + np.random.default_rng(0).normal(0, .02, 30)
    _, _, Y, A = holt.forecast_paths(y, y * 0 + 5, 10, n=500)
    q = holt.quantiles(Y * A)
    assert np.all(np.diff(q, axis=0) >= 0)
    assert np.all(q[8] - q[0] > 0)


def test_forecast_response_contract():
    s = Service()
    r = s.forecast("PHILIPPINES", "Palay", horizon=2040, target=2.5e7, yield_growth=0.5)
    assert r["forecast"][-1]["year"] == 2040
    assert len(r["history"]) + len(r["forecast"]) < 1000
    assert 0 <= r["summary"]["p_target_end"] <= 1


def test_shap_adds_up():
    s = Service()
    e = s.explain("Palay", "REGION III (CENTRAL LUZON)", 2025)
    sel = e["selected"]
    assert abs(np.exp(e["base"] + sum(sel["shap"])) - sel["pred"]) < 0.02
