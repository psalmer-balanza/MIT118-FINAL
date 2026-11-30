"""API: every endpoint returns 200, under 1,000 rows, and the SQL it ran."""
from __future__ import annotations

import pytest

MAX_ROWS = 1000
REGION = "REGION III (CENTRAL LUZON)"
FILTERS = {"crop": "Palay", "region": "ALL", "year_from": 1987, "year_to": 2025, "metric": "production_mt"}
MODEL = {"crop": "Palay", "horizon": 2, "model": "logit", "flex": 3, "drop": 0.05, "year_from": 2016, "year_to": 2025,
         "threshold": 0.3}

CHART_ENDPOINTS = [
    *[(f"/api/overview/{k}", FILTERS) for k in ("trend", "region_bar", "island_donut", "yield_hist", "quarter_box", "kpis")],
    *[(f"/api/overview/{k}", {**FILTERS, "region": REGION, "metric": "yield_mt_per_ha", "crop": "Corn"})
      for k in ("trend", "yield_hist", "quarter_box", "kpis")],
    *[(f"/api/insights/{k}", FILTERS) for k in ("harvest_calendar", "subtype_mix", "yoy_heatmap", "dumbbell", "waterfall", "treemap")],
    *[(f"/api/predictive/{k}", MODEL) for k in ("surface", "roc", "pr", "lift", "cost", "region_errors", "timeline",
                                                "outlook", "coefficients")],
    ("/api/predictive/surface", {**MODEL, "projection": "tsne"}),
    ("/api/predictive/roc", {**MODEL, "model": "gbm", "horizon": 3, "drop": 0.1, "crop": "Corn"}),
    ("/api/predictive/timeline", {**MODEL, "region": REGION, "province": "Nueva Ecija", "year": 2020}),
]

OTHER_ENDPOINTS = [
    ("/api/meta", {}),
    ("/api/health", {}),
    ("/api/forecast", {}),
    ("/api/forecast", {"geo": REGION, "crop": "Corn", "horizon": 2040, "phi": "0.9", "trend_weight": 0.3,
                       "yield_growth": 1, "area_growth": -0.5, "share_delta": 10, "shock_year": 2030, "shock_pct": 20,
                       "target": 500000}),
    ("/api/explain", {"crop": "Corn", "geo": REGION, "year": 2020}),
    ("/api/backtest", {"geo": "PHILIPPINES", "crop": "Palay"}),
]


def longest_list(obj) -> int:
    if isinstance(obj, list):
        return max([len(obj)] + [longest_list(v) for v in obj if isinstance(v, (list, dict))])
    if isinstance(obj, dict):
        return max([longest_list(v) for v in obj.values()] + [0])
    return 0


@pytest.mark.parametrize("url,params", CHART_ENDPOINTS)
def test_chart_endpoint(client, url, params):
    r = client.get(url, params=params)
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) >= {"rows", "sql", "meta"}
    assert 0 < len(body["rows"]) < MAX_ROWS
    assert longest_list(body) < MAX_ROWS
    assert body["sql"].strip()
    assert body["meta"]["row_count"] == len(body["rows"])


@pytest.mark.parametrize("url,params", OTHER_ENDPOINTS)
def test_other_endpoint(client, url, params):
    r = client.get(url, params=params)
    assert r.status_code == 200, r.text
    assert longest_list(r.json()) < MAX_ROWS


@pytest.mark.parametrize("url", ["/api/forecast", "/api/explain", "/api/backtest"])
def test_forecast_endpoints_return_sql(client, url):
    assert client.get(url).json()["sql"].strip()


def test_whatif(client):
    r = client.post("/api/predictive/whatif", json={**{k: v for k, v in MODEL.items() if k not in ("year_from", "year_to")},
                                                    "overrides": {"ytd_yield_anom": -0.3}})
    assert r.status_code == 200, r.text
    m = r.json()["meta"]
    assert 0 <= m["scenario"]["lo"] <= m["scenario"]["score"] <= m["scenario"]["hi"] <= 1


@pytest.mark.parametrize("url,params", [
    ("/api/overview/trend", {"region": "NOT A REGION"}),
    ("/api/overview/trend", {"metric": "rainfall"}),
    ("/api/predictive/roc", {"drop": 0.2}),
    ("/api/predictive/roc", {"horizon": 4}),
    ("/api/forecast", {"phi": "1.5"}),
    ("/api/forecast", {"geo": "ATLANTIS"}),
])
def test_bad_input_is_rejected(client, url, params):
    assert client.get(url, params=params).status_code in (404, 422)


def test_frontend_is_served(client):
    r = client.get("/")
    assert r.status_code == 200 and "Palay &amp; Corn" in r.text
    assert client.get("/js/main.js").status_code == 200
