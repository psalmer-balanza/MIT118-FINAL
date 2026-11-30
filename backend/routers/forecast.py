"""Forecast tab: damped-trend forecasts to 2050, SHAP / PDP explanations and backtest diagnostics."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from backend.schemas import Crop
from backend.services.forecast import service

router = APIRouter(prefix="/api", tags=["forecast"])


@router.get("/forecast")
def forecast(geo: str = "PHILIPPINES", crop: Crop = "Palay",
             horizon: int = Query(2050, ge=2026, le=2050),
             phi: str = Query("auto", description="'auto' or a damping factor 0.5-1.0"),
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
        return service().forecast(geo, crop, horizon, phi, trend_weight, yield_growth, area_growth, share_delta,
                                  shock_year, shock_pct, target)
    except KeyError as e:
        raise HTTPException(404, str(e))


@router.get("/explain")
def explain(crop: Crop = "Palay", geo: Optional[str] = None, year: Optional[int] = None):
    return service().explain(crop, geo, year)


@router.get("/backtest")
def backtest(geo: Optional[str] = None, crop: Optional[Crop] = None):
    return service().backtest(geo, crop)
