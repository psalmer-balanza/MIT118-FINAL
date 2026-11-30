"""More-insights tab: six advanced charts."""
from __future__ import annotations

from fastapi import APIRouter, Depends

from backend.routers.overview import Filters
from backend.schemas import ChartResponse
from backend.services import charts

router = APIRouter(prefix="/api/insights", tags=["insights"])


@router.get("/harvest_calendar", response_model=ChartResponse)
def harvest_calendar(f: Filters = Depends()):
    return charts.insights_harvest_calendar(f.crop, f.year_from, f.year_to)


@router.get("/subtype_mix", response_model=ChartResponse)
def subtype_mix(f: Filters = Depends()):
    return charts.insights_subtype_mix(f.crop, f.year_from, f.year_to)


@router.get("/yoy_heatmap", response_model=ChartResponse)
def yoy_heatmap(f: Filters = Depends()):
    return charts.insights_yoy_heatmap(f.crop, f.year_from, f.year_to)


@router.get("/dumbbell", response_model=ChartResponse)
def dumbbell(f: Filters = Depends()):
    return charts.insights_dumbbell(f.crop, f.year_from, f.year_to)


@router.get("/waterfall", response_model=ChartResponse)
def waterfall(f: Filters = Depends()):
    return charts.insights_waterfall(f.crop, f.year_from, f.year_to)


@router.get("/treemap", response_model=ChartResponse)
def treemap(f: Filters = Depends()):
    return charts.insights_treemap(f.crop, f.year_from, f.year_to)
