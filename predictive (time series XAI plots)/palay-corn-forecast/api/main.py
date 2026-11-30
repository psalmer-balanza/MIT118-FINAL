"""FastAPI backend: serves real-time forecasts, explanations and diagnostics + the D3 front-end.

Run locally:   uvicorn api.main:app --reload
Docs:          http://localhost:8000/docs   (auto-generated OpenAPI)
"""
from __future__ import annotations

from pathlib import Path
from typing import Literal, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .service import Service

WEB = Path(__file__).resolve().parents[1] / "web"

app = FastAPI(title="Palay & Corn Forecast API", version="1.0",
              description="DuckDB ETL + damped-trend forecasts with calibrated intervals, What-If scenarios, "
                          "exact SHAP explanations and backtest diagnostics for PSA palay & corn data.")
app.add_middleware(GZipMiddleware, minimum_size=1000)
svc = Service()

Crop = Literal["Palay", "Corn"]


@app.get("/api/meta")
def meta():
    return svc.meta()


@app.get("/api/forecast")
def forecast(geo: str = "PHILIPPINES", crop: Crop = "Palay",
             horizon: int = Query(2050, ge=2026, le=2050),
             phi: str = Query("auto", description="'auto' or a damping factor 0.8-1.0"),
             trend_weight: float = Query(0.5, ge=0, le=1),
             yield_growth: float = Query(0, ge=-5, le=5, description="extra yield growth, % per year"),
             area_growth: float = Query(0, ge=-5, le=5, description="extra area growth, % per year"),
             share_delta: float = Query(0, ge=-30, le=30, description="change in irrigated/yellow share by 2050, % points"),
             shock_year: Optional[int] = Query(None, ge=2026, le=2050),
             shock_pct: float = Query(0, ge=0, le=60, description="one-year yield loss, %"),
             target: Optional[float] = Query(None, gt=0, description="production target in tonnes")):
    if phi != "auto":
        try:
            p = float(phi)
        except ValueError:
            raise HTTPException(422, "phi must be 'auto' or a number")
        if not 0.5 <= p <= 1.0:
            raise HTTPException(422, "phi must be between 0.5 and 1.0")
    try:
        return svc.forecast(geo, crop, horizon, phi, trend_weight, yield_growth, area_growth, share_delta,
                            shock_year, shock_pct, target)
    except KeyError as e:
        raise HTTPException(404, str(e))


@app.get("/api/explain")
def explain(crop: Crop = "Palay", geo: Optional[str] = None, year: Optional[int] = None):
    return svc.explain(crop, geo, year)


@app.get("/api/backtest")
def backtest(geo: Optional[str] = None, crop: Optional[Crop] = None):
    return svc.backtest(geo, crop)


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(WEB / "index.html")


app.mount("/web", StaticFiles(directory=WEB), name="web")
