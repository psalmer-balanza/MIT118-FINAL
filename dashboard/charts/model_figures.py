"""Plotly builders for the predictive tab. Each takes the tables model.py / model_sql.py returned."""
import numpy as np
import plotly.graph_objects as go
from plotly.subplots import make_subplots

from .figures import BLUE, GRID, INK, INK_2, NEUTRAL, ORANGE, RED, YELLOW, _base, empty

OUTCOME_STYLE = {
    "TN": dict(name="Correct: no shortfall", color="#9aa1ab", symbol="circle", size=7),
    "TP": dict(name="Correct: shortfall caught", color=BLUE, symbol="circle", size=9),
    "FP": dict(name="False alarm", color=YELLOW, symbol="triangle-up", size=11),
    "FN": dict(name="Missed shortfall", color=RED, symbol="x", size=11),
    "Outlook": dict(name="Open year (no outcome yet)", color=INK, symbol="star", size=11),
}


def _surface_scale(threshold):
    t = min(max(threshold, 0.02), 0.98)
    return [[0.0, "#bcd6f6"], [t * 0.6, "#dbe8fa"], [t, "#f3f3f3"], [t + (1 - t) * 0.4, "#fbdccf"], [1.0, "#f6b8a1"]]


def _hover_points(df):
    return np.c_[df.region_code, df.province, df.year, df.score, df.yield_anom.fillna(np.nan), df.region,
                 df.outcome.map(lambda o: OUTCOME_STYLE[o]["name"])]


POINT_HOVER = ("<b>%{customdata[1]}</b>, %{customdata[2]}<br>Region %{customdata[0]}"
               "<br>Predicted risk: %{customdata[3]:.0%}"
               "<br>Actual yield vs 3-yr avg: %{customdata[4]:+.1%}"
               "<br>%{customdata[6]}<extra></extra>")


def decision_surface(pts, gx, gy, z, labels, threshold, margin, selected=None, region=None):
    if pts.empty:
        return empty()
    fig = go.Figure()
    fig.add_trace(go.Contour(
        x=gx, y=gy, z=z, zmin=0, zmax=1, colorscale=_surface_scale(threshold), showscale=True,
        contours=dict(coloring="fill", start=0, end=1, size=0.1, showlines=False), line=dict(width=0),
        colorbar=dict(title=dict(text="Risk", side="right", font=dict(size=11, color=INK_2)), thickness=10,
                      len=0.75, tickformat=".0%", tickfont=dict(size=10, color=INK_2), outlinewidth=0),
        hovertemplate="Model risk here: %{z:.0%}<extra></extra>", name="Risk surface", showlegend=False,
    ))
    for level, dash, width, label in ((max(threshold - margin, 0.005), "dot", 1.2, "Margin"),
                                      (threshold, "solid", 2.2, "Boundary"),
                                      (min(threshold + margin, 0.995), "dot", 1.2, "Margin")):
        fig.add_trace(go.Contour(
            x=gx, y=gy, z=z, showscale=False, hoverinfo="skip", showlegend=False,
            contours=dict(coloring="none", start=level, end=level, size=1, showlabels=label == "Boundary",
                          labelfont=dict(size=10, color=INK)),
            line=dict(color=INK if label == "Boundary" else INK_2, width=width, dash=dash),
        ))
    errors = pts[pts.outcome.isin(["FP", "FN"])]
    if len(errors) >= 8:
        fig.add_trace(go.Histogram2dContour(
            x=errors.x, y=errors.y, ncontours=4, showscale=False, hoverinfo="skip",
            contours=dict(coloring="none"), line=dict(color=RED, width=1, dash="dash"),
            name="Error clusters (density)", showlegend=True,
        ))
    for outcome in ("TN", "TP", "FP", "FN", "Outlook"):
        part = pts[pts.outcome == outcome]
        if part.empty:
            continue
        st = OUTCOME_STYLE[outcome]
        dim = (part.region != region) if region else np.zeros(len(part), bool)
        near = (part.score - threshold).abs() < margin
        opacity = np.where(dim, 0.18, np.where(near & (outcome == "TN"), 0.55, 0.95))
        fig.add_trace(go.Scatter(
            x=part.x, y=part.y, mode="markers", name=st["name"],
            marker=dict(symbol=st["symbol"], size=st["size"], color=st["color"], opacity=opacity,
                        line=dict(color="#ffffff" if outcome not in ("FN",) else st["color"],
                                  width=1 if outcome != "FN" else 2)),
            customdata=_hover_points(part), hovertemplate=POINT_HOVER,
        ))
    if selected is not None:
        sel = pts[(pts.region == selected["region"]) & (pts.province == selected["province"])]
        if not sel.empty:
            fig.add_trace(go.Scatter(
                x=sel.x, y=sel.y, mode="lines", line=dict(color=INK, width=1, dash="dot"), hoverinfo="skip",
                name=f"{selected['province']} across years", showlegend=True,
            ))
            cur = sel[sel.year == selected["year"]]
            fig.add_trace(go.Scatter(
                x=cur.x, y=cur.y, mode="markers", hoverinfo="skip", showlegend=False,
                marker=dict(size=22, color="rgba(0,0,0,0)", line=dict(color=INK, width=2.5)),
            ))
    fig.update_xaxes(title_text=labels[0], title_font=dict(size=11, color=INK_2), zeroline=False,
                     range=[gx[0], gx[-1]])
    fig.update_yaxes(title_text=labels[1], title_font=dict(size=11, color=INK_2), range=[gy[0], gy[-1]])
    fig.update_layout(clickmode="event")
    _base(fig, height=520)
    fig.update_layout(legend=dict(y=-0.16, yanchor="top", x=0, orientation="h"), margin=dict(t=12, b=8))
    return fig


def roc_curve(sweep, bands, threshold, score_mark=None):
    if sweep.empty:
        return empty()
    fig = go.Figure()
    g = bands["grid"]
    fig.add_trace(go.Scatter(x=np.r_[g, g[::-1]], y=np.r_[bands["tpr_hi"], bands["tpr_lo"][::-1]],
                             fill="toself", fillcolor="rgba(37,125,224,0.16)", line=dict(width=0),
                             hoverinfo="skip", name="90% bootstrap band"))
    fig.add_trace(go.Scatter(x=[0, 1], y=[0, 1], mode="lines", line=dict(color=NEUTRAL, dash="dash", width=1),
                             hoverinfo="skip", name="No skill"))
    s = sweep.sort_values("threshold", ascending=False)
    fig.add_trace(go.Scatter(
        x=np.r_[0, s.fpr, 1], y=np.r_[0, s.tpr, 1], mode="lines", line=dict(color=BLUE, width=2),
        name=f"Model (AUC {bands['auc']:.2f})",
        customdata=np.r_[[[1.0, 0, 0]], s[["threshold", "tp", "fp"]].to_numpy(), [[0.0, 0, 0]]],
        hovertemplate="Threshold %{customdata[0]:.2f}<br>True-positive rate %{y:.0%}"
                      "<br>False-positive rate %{x:.0%}<extra></extra>",
    ))
    _threshold_marker(fig, sweep, threshold, "fpr", "tpr")
    if score_mark is not None:
        _threshold_marker(fig, sweep, score_mark, "fpr", "tpr", selected=True)
    fig.update_xaxes(title_text="False-positive rate (false alarms / non-shortfalls)", range=[0, 1],
                     tickformat=".0%", title_font=dict(size=11, color=INK_2))
    fig.update_yaxes(title_text="True-positive rate (recall)", range=[0, 1.02], tickformat=".0%",
                     title_font=dict(size=11, color=INK_2))
    return _base(fig, height=340)


def pr_curve(sweep, bands, threshold, score_mark=None):
    if sweep.empty:
        return empty()
    fig = go.Figure()
    g = bands["grid"]
    fig.add_trace(go.Scatter(x=np.r_[g, g[::-1]], y=np.r_[bands["prec_hi"], bands["prec_lo"][::-1]],
                             fill="toself", fillcolor="rgba(37,125,224,0.16)", line=dict(width=0),
                             hoverinfo="skip", name="90% bootstrap band"))
    fig.add_trace(go.Scatter(x=[0, 1], y=[bands["base_rate"]] * 2, mode="lines",
                             line=dict(color=NEUTRAL, dash="dash", width=1), hoverinfo="skip",
                             name=f"Base rate {bands['base_rate']:.0%}"))
    s = sweep[sweep.precision.notna()]
    fig.add_trace(go.Scatter(
        x=s.tpr, y=s.precision, mode="lines", line=dict(color=BLUE, width=2),
        name=f"Model (AP {bands['ap']:.2f})", customdata=s[["threshold", "tp", "fp"]].to_numpy(),
        hovertemplate="Threshold %{customdata[0]:.2f}<br>Precision %{y:.0%}<br>Recall %{x:.0%}"
                      "<br>%{customdata[1]} caught, %{customdata[2]} false alarms<extra></extra>",
    ))
    _threshold_marker(fig, sweep, threshold, "tpr", "precision")
    if score_mark is not None:
        _threshold_marker(fig, sweep, score_mark, "tpr", "precision", selected=True)
    fig.update_xaxes(title_text="Recall (share of shortfalls caught)", range=[0, 1], tickformat=".0%",
                     title_font=dict(size=11, color=INK_2))
    fig.update_yaxes(title_text="Precision (flags that were real)", range=[0, 1.02], tickformat=".0%",
                     title_font=dict(size=11, color=INK_2))
    return _base(fig, height=340)


def _threshold_marker(fig, sweep, threshold, xcol, ycol, selected=False):
    row = sweep.iloc[(sweep.threshold - threshold).abs().argmin()]
    if row[xcol] != row[xcol] or row[ycol] != row[ycol]:
        return
    fig.add_trace(go.Scatter(
        x=[row[xcol]], y=[row[ycol]], mode="markers",
        marker=dict(size=13 if not selected else 12, color=ORANGE if not selected else INK,
                    symbol="circle" if not selected else "diamond-open",
                    line=dict(color="#ffffff" if not selected else INK, width=2)),
        name=f"Threshold {row.threshold:.2f}" if not selected else "Selected point's score",
        hovertemplate=f"Threshold {row.threshold:.2f}<br>{int(row.tp)} caught · {int(row.fp)} false alarms"
                      f"<br>{int(row.fn)} missed · {int(row.tn)} correct all-clear<extra></extra>",
    ))


def lift_chart(lift, threshold_share):
    if lift.empty:
        return empty()
    fig = go.Figure()
    fig.add_trace(go.Bar(
        x=lift.pct_targeted, y=lift.lift, name="Cumulative lift", width=3.4,
        marker=dict(color=BLUE, cornerradius=3, line=dict(color="#ffffff", width=1)),
        customdata=lift[["gain", "min_score", "bucket_rate"]].to_numpy(),
        hovertemplate="Top %{x}% riskiest province-years<br>Lift %{y:.1f}× the base rate"
                      "<br>Catches %{customdata[0]:.0%} of all shortfalls"
                      "<br>Shortfall rate in this 5% slice: %{customdata[2]:.0%}"
                      "<br>Lowest score in slice: %{customdata[1]:.2f}<extra></extra>",
    ))
    fig.add_hline(y=1, line=dict(color=INK_2, dash="dash", width=1))
    if threshold_share is not None:
        fig.add_vline(x=threshold_share * 100, line=dict(color=ORANGE, width=2),
                      annotation_text=f"Flagged at threshold: {threshold_share:.0%}",
                      annotation_position="top left" if threshold_share > 0.5 else "top right",
                      annotation_font=dict(size=10, color=INK))
    fig.update_xaxes(title_text="Share of province-years targeted, riskiest first (%)",
                     title_font=dict(size=11, color=INK_2), range=[0, 102], dtick=10)
    fig.update_yaxes(title_text="Lift (× base rate)", title_font=dict(size=11, color=INK_2), rangemode="tozero")
    return _base(fig, height=340, legend=False)


def cost_curve(sweep, threshold, cost_fp, cost_fn, score_mark=None):
    if sweep.empty:
        return empty()
    fig = go.Figure()
    fig.add_trace(go.Scatter(x=sweep.threshold, y=sweep.cost_flag_none, mode="lines",
                             line=dict(color=NEUTRAL, dash="dash", width=1), name="Never flag",
                             hovertemplate="Never flag: %{y:,.0f}<extra></extra>"))
    fig.add_trace(go.Scatter(x=sweep.threshold, y=sweep.cost_flag_all, mode="lines",
                             line=dict(color=NEUTRAL, dash="dot", width=1), name="Flag everyone",
                             hovertemplate="Flag everyone: %{y:,.0f}<extra></extra>"))
    fig.add_trace(go.Scatter(
        x=sweep.threshold, y=sweep.cost, mode="lines", line=dict(color=BLUE, width=2), name="Model",
        customdata=sweep[["fp", "fn"]].to_numpy(),
        hovertemplate="Threshold %{x:.2f}<br>Total cost %{y:,.0f}"
                      f"<br>%{{customdata[0]}} false alarms × {cost_fp:g}"
                      f"<br>%{{customdata[1]}} missed × {cost_fn:g}<extra></extra>",
    ))
    best = sweep.loc[sweep.cost.idxmin()]
    fig.add_trace(go.Scatter(x=[best.threshold], y=[best.cost], mode="markers+text", name="Lowest cost",
                             marker=dict(size=10, color=INK, symbol="diamond", line=dict(color="#ffffff", width=1)),
                             text=[f"Best {best.threshold:.2f}"], textposition="bottom center",
                             textfont=dict(size=10, color=INK),
                             hovertemplate=f"Lowest cost at threshold {best.threshold:.2f}: {best.cost:,.0f}<extra></extra>"))
    cur = sweep.iloc[(sweep.threshold - threshold).abs().argmin()]
    fig.add_trace(go.Scatter(x=[cur.threshold], y=[cur.cost], mode="markers", name="Current threshold",
                             marker=dict(size=13, color=ORANGE, line=dict(color="#ffffff", width=2)),
                             hovertemplate=f"Current threshold {cur.threshold:.2f}: {cur.cost:,.0f}<extra></extra>"))
    if score_mark is not None:
        fig.add_vline(x=score_mark, line=dict(color=INK, width=1, dash="dot"),
                      annotation_text="Selected point's score", annotation_font=dict(size=10, color=INK_2),
                      annotation_position="top left" if score_mark > 0.5 else "top right")
    fig.update_xaxes(title_text="Decision threshold (flag if risk ≥ threshold)", range=[0, 1],
                     title_font=dict(size=11, color=INK_2))
    fig.update_yaxes(title_text="Total cost (cost units)", title_font=dict(size=11, color=INK_2),
                     rangemode="tozero")
    return _base(fig, height=400)


def region_errors(df, region=None):
    if df.empty:
        return empty()
    d = df.sort_values("error_rate")
    fig = go.Figure()
    for col, name, color in (("fn", "Missed shortfalls", RED), ("fp", "False alarms", YELLOW)):
        opacity = [1.0 if region in (None, r) else 0.3 for r in d.region]
        fig.add_trace(go.Bar(
            y=d.region_code, x=d[col] / d.n, orientation="h", name=name,
            marker=dict(color=color, opacity=opacity, line=dict(color="#ffffff", width=1)),
            customdata=np.c_[d.region, d[col], d.n, d.error_rate, d.shortfalls],
            hovertemplate="<b>%{customdata[0]}</b><br>" + name + ": %{customdata[1]} of %{customdata[2]}"
                          " province-years<br>Total error rate %{customdata[3]:.0%}"
                          "<br>Actual shortfalls: %{customdata[4]}<extra></extra>",
        ))
    fig.update_layout(barmode="stack", bargap=0.3, clickmode="event")
    fig.update_xaxes(title_text="Share of province-years misclassified", tickformat=".0%",
                     title_font=dict(size=11, color=INK_2), showgrid=True, gridcolor=GRID)
    fig.update_yaxes(showgrid=False, tickfont=dict(size=10, color=INK_2))
    return _base(fig, height=520)


def timeline(df, province, selected_year, threshold):
    """Province history: yield vs its shortfall line (top) and model risk per year with outlook range (bottom)."""
    if df.empty:
        return empty("Click a point in the decision surface to see that province here")
    fig = make_subplots(rows=2, cols=1, shared_xaxes=True, row_heights=[0.62, 0.38], vertical_spacing=0.06)
    hist = df[~df.is_outlook]
    fig.add_trace(go.Scatter(x=df.year, y=df.shortfall_line, mode="lines", name="Shortfall line",
                             line=dict(color=RED, width=1.5, dash="dash"),
                             hovertemplate="Shortfall line: %{y:.2f} t/ha<extra></extra>"), row=1, col=1)
    fig.add_trace(go.Scatter(
        x=hist.year, y=hist["yield"], mode="lines+markers", name="Actual yield",
        line=dict(color=BLUE, width=2), marker=dict(size=7, color=BLUE, line=dict(color="#ffffff", width=1)),
        customdata=np.c_[hist.yield_anom],
        hovertemplate="Yield %{y:.2f} t/ha (%{customdata[0]:+.1%} vs 3-yr avg)<extra></extra>",
    ), row=1, col=1)
    flagged = hist[hist.score >= threshold]
    if not flagged.empty:
        fig.add_trace(go.Scatter(
            x=flagged.year, y=flagged["yield"], mode="markers", name="Flagged by model",
            marker=dict(size=15, symbol="circle-open", color=ORANGE, line=dict(width=2.5)),
            hoverinfo="skip",
        ), row=1, col=1)
    colors = [RED if s == 1 else (NEUTRAL if s == s else INK) for s in df.shortfall]
    fig.add_trace(go.Bar(
        x=df.year, y=df.score, marker=dict(color=colors, cornerradius=2), name="Model risk", showlegend=False,
        error_y=dict(type="data", symmetric=False, array=(df.score_hi - df.score).fillna(0).to_numpy(),
                     arrayminus=(df.score - df.score_lo).fillna(0).to_numpy(), color=INK, thickness=1.5, width=4),
        customdata=np.c_[df.shortfall.map({1: "shortfall happened", 0: "no shortfall"})
                         .fillna("outcome not known yet, bar shows 80% range")],
        hovertemplate="Model risk %{y:.0%}, %{customdata[0]}<extra></extra>",
    ), row=2, col=1)
    fig.add_hline(y=threshold, line=dict(color=ORANGE, width=1.5), row=2, col=1)
    out = df[df.is_outlook]
    if not out.empty:
        r = out.iloc[0]
        fig.add_annotation(x=r.year, y=1.08, showarrow=False, yanchor="bottom", xanchor="right",
                           font=dict(size=10, color=INK), bgcolor="rgba(255,255,255,0.9)", row=2, col=1,
                           text=f"{int(r.year)}: {r.score:.0%} ({r.score_lo:.0%}–{r.score_hi:.0%})")
    if selected_year is not None:
        fig.add_vrect(x0=selected_year - 0.45, x1=selected_year + 0.45, fillcolor="rgba(30,30,30,0.08)",
                      line_width=0)
    fig.update_layout(hovermode="x unified")
    fig.update_yaxes(title_text="Yield (t/ha)", title_font=dict(size=11, color=INK_2), row=1, col=1)
    fig.update_yaxes(title_text="Risk", range=[0, 1.25], tickvals=[0, 0.5, 1], tickformat=".0%", title_font=dict(size=11, color=INK_2),
                     row=2, col=1)
    return _base(fig, height=400)
