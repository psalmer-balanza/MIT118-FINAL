"""Paths, environment variables and shared constants."""
from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT / "backend"
SQL_DIR = BACKEND_DIR / "etl" / "sql"
FRONTEND_DIR = ROOT / "frontend"

DATA_DIR = Path(os.environ.get("DATA_DIR") or ROOT / "data")
RAW_DIR = DATA_DIR / "raw"
PROCESSED_DIR = DATA_DIR / "processed"
ARTIFACT_DIR = Path(os.environ.get("ARTIFACT_DIR") or BACKEND_DIR / "artifacts")

RAW_PRODUCTION_CSV = RAW_DIR / (
    "Palay-and-Corn-Volume-of-Production-in-Metric-Tons-by-Ecosystem-Croptype-"
    "Quarter-Semester-Region-and-Province-1987-2026.csv")
RAW_AREA_CSV = RAW_DIR / (
    "Palay-and-Corn-Area-Harvested-in-Hectares-by-Ecosystem-Croptype-"
    "Quarter-Semester-Region-and-Province-1987-2026.csv")

COMBINED_CSV = PROCESSED_DIR / "palay_corn_combined.csv"
# Optional override: build from an already combined CSV instead of the two raw PSA files.
SOURCE_CSV = os.environ.get("PALAY_CORN_CSV") or os.environ.get("PALAY_CSV") or None

PORT = int(os.environ.get("PORT", "8000"))
CORS_ORIGINS = [o.strip() for o in os.environ.get("CORS_ORIGINS", "*").split(",") if o.strip()]

MAX_ROWS = 1000
CROPS = ("Palay", "Corn")
NATIONAL = "PHILIPPINES"

METRICS = {
    "production_mt": "Production (metric tons)",
    "area_harvested_ha": "Area harvested (hectares)",
    "yield_mt_per_ha": "Yield (t/ha)",
}

PALETTE = {
    "blue": "#257de0",
    "orange": "#f47230",
    "aqua": "#00b894",
    "yellow": "#f2a600",
    "red": "#ec4647",
    "ink": "#1e1e1e",
    "ink2": "#5a5a5a",
    "neutral": "#8a8f98",
    "grid": "#e6e9ef",
}
