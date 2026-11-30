"""Shared fixtures. The dataset and model artifacts are built on first use if they are missing."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from backend import config, db


def _ensure_dataset() -> None:
    if not all(db.parquet_path(t).exists() for t in db.TABLES):
        from backend.etl import build_dataset
        build_dataset.main()


def _ensure_artifacts() -> None:
    needed = ("config.json", "explain.json", "backtest.json", "shortfall.pkl")
    if not all((config.ARTIFACT_DIR / n).exists() for n in needed):
        from backend.models import train
        train.main()


@pytest.fixture(scope="session", autouse=True)
def built():
    _ensure_dataset()
    _ensure_artifacts()


@pytest.fixture(scope="session")
def client(built):
    from backend.main import app

    with TestClient(app) as c:
        yield c
