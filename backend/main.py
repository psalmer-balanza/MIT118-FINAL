"""FastAPI app: JSON API under /api and the static front end at /.

Run from the repository root:
    uvicorn backend.main:app --reload        http://localhost:8000   (API docs: /docs)
"""
from __future__ import annotations

import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles

from backend import config, db
from backend.models import shortfall
from backend.routers import forecast, insights, meta, overview, predictive
from backend.schemas import Health
from backend.services import predictive as predictive_service


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.connect()
    predictive_service.load_artifacts()
    threading.Thread(target=shortfall.warm, daemon=True).start()
    yield


app = FastAPI(
    title="Palay & Corn Analytics API",
    version="2.0",
    description="DuckDB ETL over PSA OpenSTAT palay and corn data, a yield-shortfall early-warning classifier, "
                "damped-trend forecasts with calibrated intervals and What-If scenarios, exact SHAP explanations "
                "and backtest diagnostics. Every chart endpoint returns under 1,000 rows plus the SQL it ran.",
    lifespan=lifespan,
)
app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(CORSMiddleware, allow_origins=config.CORS_ORIGINS, allow_methods=["GET", "POST"],
                   allow_headers=["*"])

for module in (meta, overview, insights, predictive, forecast):
    app.include_router(module.router)


@app.get("/api/health", response_model=Health, tags=["meta"])
def health():
    rows = db.run_sql("meta/row_count")[0][0]["n"]
    return {"status": "ok", "dataset_rows": rows, "artifacts": (config.ARTIFACT_DIR / "config.json").exists()}


app.mount("/", StaticFiles(directory=config.FRONTEND_DIR, html=True), name="frontend")
