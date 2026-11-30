"""Minimal Starlette server with the SAME routes as api/main.py.

Only for environments where FastAPI cannot be installed (it was used to test this
project in a sandbox). Production and the class demo use api/main.py:
    python -m api.dev_server        # http://localhost:8000
"""
from __future__ import annotations

from pathlib import Path

from starlette.applications import Starlette
from starlette.responses import FileResponse, JSONResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from .service import Service

WEB = Path(__file__).resolve().parents[1] / "web"
svc = Service()


def _f(q, k, cast=float, default=None):
    v = q.get(k)
    return default if v in (None, "", "null") else cast(v)


async def meta(req):
    return JSONResponse(svc.meta())


async def forecast(req):
    q = req.query_params
    return JSONResponse(svc.forecast(
        q.get("geo", "PHILIPPINES"), q.get("crop", "Palay"), _f(q, "horizon", int, 2050), q.get("phi", "auto"),
        _f(q, "trend_weight", float, 0.5), _f(q, "yield_growth", float, 0), _f(q, "area_growth", float, 0),
        _f(q, "share_delta", float, 0), _f(q, "shock_year", int), _f(q, "shock_pct", float, 0), _f(q, "target", float)))


async def explain(req):
    q = req.query_params
    return JSONResponse(svc.explain(q.get("crop", "Palay"), q.get("geo"), _f(q, "year", int)))


async def backtest(req):
    q = req.query_params
    return JSONResponse(svc.backtest(q.get("geo"), q.get("crop")))


async def index(req):
    return FileResponse(WEB / "index.html")


app = Starlette(routes=[Route("/api/meta", meta), Route("/api/forecast", forecast), Route("/api/explain", explain),
                        Route("/api/backtest", backtest), Route("/", index), Mount("/web", StaticFiles(directory=WEB))])

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
