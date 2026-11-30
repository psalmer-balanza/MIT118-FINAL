"""Damped-trend exponential smoothing (Holt / ETS(A,Ad,N)) with simulated prediction intervals.

Why this model
- Annual crop series are short (39 points) and trending; damped Holt is a strong,
  well-studied baseline for exactly that case (Gardner & McKenzie, 1985).
- The damping factor phi stops the trend from compounding forever, which matters
  for a 25-year horizon. phi is exposed in the UI as a retraining parameter.
- We model log(yield) and log(area) separately and multiply them back:
  production = yield x area. That keeps forecasts positive and lets the What-If
  engine change yield and area independently.

Prediction intervals come from simulating future paths with bootstrapped in-sample
one-step errors (same years drawn for yield and area, so their correlation is kept).
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.optimize import minimize

QUANTILES = (0.025, 0.05, 0.10, 0.25, 0.50, 0.75, 0.90, 0.95, 0.975)


@dataclass
class HoltFit:
    alpha: float
    beta: float
    phi: float
    level: float
    trend: float
    resid: np.ndarray
    sse: float

    def as_dict(self) -> dict:
        return {"alpha": round(self.alpha, 4), "beta": round(self.beta, 4), "phi": round(self.phi, 4),
                "resid_sd": round(float(np.std(self.resid, ddof=1)), 5)}


def _filter(y: np.ndarray, alpha: float, beta: float, phi: float, l0: float, b0: float):
    l, b = l0, b0
    resid = np.empty(len(y))
    for t in range(len(y)):
        f = l + phi * b
        e = y[t] - f
        resid[t] = e
        l = f + alpha * e
        b = phi * b + beta * e
    return l, b, resid


def fit(y: np.ndarray, phi: float | None = None) -> HoltFit:
    """Fit alpha, beta, initial level/trend (and phi unless fixed) by minimising one-step squared error."""
    y = np.asarray(y, dtype=float)
    if len(y) < 6:
        raise ValueError("need at least 6 observations")
    g0 = float(np.polyfit(np.arange(len(y)), y, 1)[0])          # average growth as a starting trend

    def unpack(p):
        a, bs = p[0], p[1] * p[0]                               # beta = beta* x alpha keeps beta <= alpha
        ph = phi if phi is not None else p[2]
        l0, b0 = p[-2], p[-1]
        return a, bs, ph, l0, b0

    def sse(p):
        r = _filter(y, *unpack(p))[2]
        return float(r @ r)

    mid = [] if phi is not None else [0.9]
    bounds = [(0.05, 0.99), (0.0, 1.0)] + ([] if phi is not None else [(0.80, 0.98)]) \
        + [(y[0] - 0.5, y[0] + 0.5), (-0.15, 0.15)]
    best = None
    for a0, b0s in ((0.5, 0.1), (0.2, 0.05), (0.8, 0.3)):
        res = minimize(sse, [a0, b0s] + mid + [y[0], g0], bounds=bounds, method="L-BFGS-B")
        if best is None or res.fun < best.fun:
            best = res
    a, bs, ph, l0, b0 = unpack(best.x)
    l, b, r = _filter(y, a, bs, ph, l0, b0)
    return HoltFit(float(a), float(bs), float(ph), float(l), float(b), r, float(r @ r))


def point_forecast(m: HoltFit, h: int) -> np.ndarray:
    k = np.arange(1, h + 1)
    damp = np.cumsum(m.phi ** k) if m.phi != 1 else k.astype(float)
    return m.level + damp * m.trend


def simulate(m: HoltFit, h: int, shocks: np.ndarray) -> np.ndarray:
    """shocks: (n_paths, h) innovations. Returns (n_paths, h) simulated log values."""
    n = shocks.shape[0]
    l = np.full(n, m.level)
    b = np.full(n, m.trend)
    out = np.empty((n, h))
    for t in range(h):
        f = l + m.phi * b
        e = shocks[:, t]
        out[:, t] = f + e
        l = f + m.alpha * e
        b = m.phi * b + m.beta * e
    return out


def joint_paths(log_yield: np.ndarray, log_area: np.ndarray, h: int, n: int = 2000,
                phi: float | None = None, seed: int = 7):
    """Fit both series and simulate them jointly. Returns (fit_y, fit_a, yield_paths, area_paths)."""
    fy, fa = fit(log_yield, phi), fit(log_area, phi)
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, len(fy.resid), size=(n, h))      # same residual year for both -> keeps correlation
    ey, ea = fy.resid[idx], fa.resid[idx]
    ey = ey - fy.resid.mean()                               # centre the bootstrap
    ea = ea - fa.resid.mean()
    return fy, fa, np.exp(simulate(fy, h, ey)), np.exp(simulate(fa, h, ea))


def quantiles(paths: np.ndarray, qs=QUANTILES) -> np.ndarray:
    return np.quantile(paths, qs, axis=0)                  # (len(qs), h)


def forecast_paths(log_yield: np.ndarray, log_area: np.ndarray, h: int, *, phi: float | None = None,
                   trend_weight: float = 0.5, k: float = 1.0, n: int = 2000, seed: int = 7):
    """Production forecast used by the dashboard.

    1. Damped-trend model on log yield and log area, simulated jointly (bootstrap residuals).
    2. Forecast combination: the centre of every path is moved toward a "no-change"
       (random-walk) forecast:  log centre = w * trend + (1 - w) * last value.
       w = trend_weight (UI slider). Combining forecasts is more robust than either alone.
    3. Interval calibration: spread around the median is multiplied by k, a factor
       estimated from backtests so that the 80% / 95% bands cover about 80% / 95%.
    Returns (fit_yield, fit_area, yield_paths, area_paths) in original units.
    """
    fy, fa, Y, A = joint_paths(log_yield, log_area, h, n=n, phi=phi, seed=seed)
    out = []
    for f, P, last in ((fy, Y, log_yield[-1]), (fa, A, log_area[-1])):
        L = np.log(P)
        shift = (1 - trend_weight) * (last - point_forecast(f, h))       # move toward no-change
        L = L + shift
        med = np.median(L, axis=0)
        out.append(np.exp(med + k * (L - med)))
    return fy, fa, out[0], out[1]
