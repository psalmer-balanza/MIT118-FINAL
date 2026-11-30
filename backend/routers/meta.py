"""GET /api/meta: crops, regions, provinces, year range, palette and the model settings."""
from __future__ import annotations

from fastapi import APIRouter

from backend.services import charts, predictive
from backend.services.forecast import service

router = APIRouter(prefix="/api", tags=["meta"])


@router.get("/meta")
def meta():
    return {**service().meta(), **charts.meta(), "predictive": predictive.meta()}
