"""Overview tab: five basic charts and the metric cards."""
from __future__ import annotations

from dataclasses import dataclass

from fastapi import APIRouter, Depends, HTTPException, Query

from backend.schemas import ChartResponse, Crop, Metric
from backend.services import charts

router = APIRouter(prefix="/api/overview", tags=["overview"])


@dataclass
class Filters:
    crop: Crop = "Palay"
    region: str = Query("ALL", description="'ALL' or a region name from /api/meta")
    year_from: int = Query(1987, ge=1900, le=2100)
    year_to: int = Query(2025, ge=1900, le=2100)
    metric: Metric = "production_mt"

    def __post_init__(self):
        if not charts.is_region(self.region):
            raise HTTPException(422, f"unknown region: {self.region}")


@router.get("/trend", response_model=ChartResponse)
def trend(f: Filters = Depends()):
    return charts.overview_trend(f.crop, f.region, f.year_from, f.year_to, f.metric)


@router.get("/region_bar", response_model=ChartResponse)
def region_bar(f: Filters = Depends()):
    return charts.overview_region_bar(f.crop, f.region, f.year_from, f.year_to)


@router.get("/island_donut", response_model=ChartResponse)
def island_donut(f: Filters = Depends()):
    return charts.overview_island_donut(f.crop, f.year_from, f.year_to)


@router.get("/yield_hist", response_model=ChartResponse)
def yield_hist(f: Filters = Depends()):
    return charts.overview_yield_hist(f.crop, f.region, f.year_from, f.year_to)


@router.get("/quarter_box", response_model=ChartResponse)
def quarter_box(f: Filters = Depends()):
    return charts.overview_quarter_box(f.crop, f.region, f.year_from, f.year_to)


@router.get("/kpis", response_model=ChartResponse)
def kpis(f: Filters = Depends()):
    return charts.overview_kpis(f.crop, f.region, f.year_from, f.year_to, f.metric)


@router.get("/raw_quarters", response_model=ChartResponse)
def raw_quarters():
    return charts.overview_raw_quarters()
