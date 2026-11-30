"""Prophet forecast used as a comparison baseline in the rolling-origin backtests.

Prophet (additive trend + changepoints) is fitted on log production of each annual series with
seasonality switched off, since the series are annual. It is a strong off-the-shelf benchmark, so
reporting its backtest error next to the damped-trend model shows whether the custom model earns its place.
Prophet is optional at runtime: if it is not installed, the backtest simply omits this baseline.
"""
from __future__ import annotations

import logging

import numpy as np

for _name in ("prophet", "prophet.plot", "cmdstanpy"):
    logging.getLogger(_name).disabled = True

try:
    import pandas as pd
    from prophet import Prophet

    AVAILABLE = True
except Exception:  # pragma: no cover - depends on the local install
    AVAILABLE = False


def forecast(years: np.ndarray, values: np.ndarray, h: int, interval: float = 0.8) -> dict | None:
    """Median and interval for the next h years after years[-1]. Returns None if Prophet is unavailable."""
    if not AVAILABLE or len(years) < 6:
        return None
    df = pd.DataFrame({"ds": pd.to_datetime([f"{int(y)}-12-31" for y in years]), "y": np.log(values)})
    m = Prophet(yearly_seasonality=False, weekly_seasonality=False, daily_seasonality=False,
                interval_width=interval, changepoint_prior_scale=0.1, uncertainty_samples=200)
    m.fit(df)
    future = pd.DataFrame({"ds": pd.to_datetime([f"{int(years[-1]) + k}-12-31" for k in range(1, h + 1)])})
    out = m.predict(future)
    return {"year": [int(years[-1]) + k for k in range(1, h + 1)],
            "median": np.exp(out.yhat.to_numpy()).tolist(),
            "lo": np.exp(out.yhat_lower.to_numpy()).tolist(),
            "hi": np.exp(out.yhat_upper.to_numpy()).tolist()}
