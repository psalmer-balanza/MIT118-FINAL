"""Pydantic models for API responses and request bodies."""
from __future__ import annotations

from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

Crop = Literal["Palay", "Corn"]
Metric = Literal["production_mt", "area_harvested_ha", "yield_mt_per_ha"]
ModelKind = Literal["logit", "gbm"]
Projection = Literal["pca", "tsne"]


class ChartResponse(BaseModel):
    """Rows for one chart (always under 1,000), the SQL that produced them, and titles / insight text."""
    rows: list[dict[str, Any]]
    sql: str
    meta: dict[str, Any] = Field(default_factory=dict)


class WhatIfRequest(BaseModel):
    """Inputs for re-scoring one province-year with changed model inputs."""
    crop: Crop = "Palay"
    horizon: int = Field(2, ge=2, le=3)
    model: ModelKind = "logit"
    flex: int = Field(3, ge=1, le=5)
    drop: float = Field(0.05, description="0.05, 0.10 or 0.15")
    threshold: float = Field(0.30, ge=0.01, le=0.99)
    region: Optional[str] = None
    province: Optional[str] = None
    year: Optional[int] = None
    overrides: dict[str, Optional[float]] = Field(default_factory=dict,
                                                  description="feature name -> value to use instead of the observed one")


class Health(BaseModel):
    status: str
    dataset_rows: int
    artifacts: bool
