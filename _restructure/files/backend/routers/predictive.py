"""Predictive tab: shortfall early-warning model, its diagnostics and the what-if engine."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from backend.schemas import ChartResponse, Crop, ModelKind, Projection, WhatIfRequest
from backend.services import charts, predictive

router = APIRouter(prefix="/api/predictive", tags=["predictive"])


@dataclass
class ModelParams:
    crop: Crop = "Palay"
    horizon: int = Query(2, ge=2, le=3, description="quarter the forecast is made after: 2 (July) or 3 (October)")
    model: ModelKind = "logit"
    flex: int = Query(3, ge=1, le=5, description="regularisation (logit) or tree depth (gbm) step")
    drop: float = Query(0.05, description="shortfall = yield this far below its 3-yr average: 0.05, 0.10 or 0.15")
    year_from: int = Query(2016, ge=1900, le=2100)
    year_to: int = Query(2025, ge=1900, le=2100)
    threshold: float = Query(0.30, ge=0.01, le=0.99)
    cost_fp: float = Query(1.0, ge=0, le=1000)
    cost_fn: float = Query(4.0, ge=0, le=1000)

    def __post_init__(self):
        if round(self.drop, 2) not in predictive.DROPS:
            raise HTTPException(422, f"drop must be one of {predictive.DROPS}")

    def params(self) -> predictive.Params:
        return predictive.Params(self.crop, int(self.horizon), self.model, int(self.flex), round(float(self.drop), 2),
                                 int(self.year_from), int(self.year_to), round(float(self.threshold), 2),
                                 float(self.cost_fp), float(self.cost_fn))


def region_param(region: Optional[str] = Query(None, description="region to highlight")) -> Optional[str]:
    if region in (None, "", "ALL"):
        return None
    if not charts.is_region(region):
        raise HTTPException(422, f"unknown region: {region}")
    return region


@router.get("/surface", response_model=ChartResponse)
def surface(m: ModelParams = Depends(), projection: Projection = "pca"):
    return predictive.surface(m.params(), projection)


@router.get("/roc", response_model=ChartResponse)
def roc(m: ModelParams = Depends()):
    return predictive.roc(m.params())


@router.get("/pr", response_model=ChartResponse)
def pr(m: ModelParams = Depends()):
    return predictive.pr(m.params())


@router.get("/lift", response_model=ChartResponse)
def lift(m: ModelParams = Depends()):
    return predictive.lift(m.params())


@router.get("/cost", response_model=ChartResponse)
def cost(m: ModelParams = Depends()):
    return predictive.cost(m.params())


@router.get("/region_errors", response_model=ChartResponse)
def region_errors(m: ModelParams = Depends(), region: Optional[str] = Depends(region_param)):
    return predictive.region_errors(m.params(), region)


@router.get("/timeline", response_model=ChartResponse)
def timeline(m: ModelParams = Depends(), region: Optional[str] = Depends(region_param),
             province: Optional[str] = None, year: Optional[int] = None):
    return predictive.timeline(m.params(), region, province, year)


@router.get("/outlook", response_model=ChartResponse)
def outlook(m: ModelParams = Depends()):
    return predictive.outlook(m.params())


@router.get("/coefficients", response_model=ChartResponse)
def coefficients(m: ModelParams = Depends()):
    return predictive.coefficients(m.params())


@router.post("/whatif", response_model=ChartResponse)
def whatif(body: WhatIfRequest):
    region = None if body.region in (None, "", "ALL") else body.region
    if region and not charts.is_region(region):
        raise HTTPException(422, f"unknown region: {region}")
    if round(body.drop, 2) not in predictive.DROPS:
        raise HTTPException(422, f"drop must be one of {predictive.DROPS}")
    p = predictive.Params(body.crop, int(body.horizon), body.model, int(body.flex), round(float(body.drop), 2),
                          threshold=round(float(body.threshold), 2))
    return predictive.whatif(p, region, body.province, body.year, body.overrides)
