"""Plotly figure builders. Each takes the DataFrame its SQL returned."""
import plotly.graph_objects as go

BLUE = "#257de0"
ORANGE = "#f47230"
AQUA = "#00b894"
YELLOW = "#f2a600"
RED = "#ec4647"
INK = "#1e1e1e"
INK_2 = "#5a5a5a"
GRID = "#e6e9ef"
NEUTRAL = "#8a8f98"

SUBTYPE_COLORS = {
    "Irrigated": BLUE,
    "Rainfed": ORANGE,
    "White": BLUE,
    "Yellow": YELLOW,
}
ISLAND_COLORS = {"Luzon": BLUE, "Visayas": ORANGE, "Mindanao": AQUA}

FONT = "Segoe UI, Tahoma, Geneva, Verdana, sans-serif"
UNITS = {"production_mt": " t", "area_harvested_ha": " ha", "yield_mt_per_ha": " t/ha"}
VALUE_FORMATS = {"production_mt": ",.0f", "area_harvested_ha": ",.0f", "yield_mt_per_ha": ".2f"}


def _base(fig, height=340, legend=True):
    fig.update_layout(
        height=height,
        autosize=True,
        margin=dict(l=8, r=12, t=36 if legend else 12, b=8),
        font=dict(family=FONT, size=12, color=INK),
        paper_bgcolor="#ffffff",
        plot_bgcolor="#ffffff",
        hoverlabel=dict(bgcolor="#ffffff", bordercolor="#8e9aaf", font=dict(family=FONT, size=12, color=INK)),
        showlegend=legend,
        legend=dict(orientation="h", yanchor="bottom", y=1.02, xanchor="left", x=0, font=dict(size=11)),
    )
    fig.update_xaxes(showgrid=False, linecolor="#b9c0cc", tickfont=dict(color=INK_2), automargin=True)
    fig.update_yaxes(gridcolor=GRID, zeroline=False, linecolor="#b9c0cc", tickfont=dict(color=INK_2), automargin=True)
    return fig


def empty(message="No data for this selection"):
    fig = go.Figure()
    fig.add_annotation(text=message, showarrow=False, font=dict(color=INK_2, size=13),
                       x=0.5, y=0.5, xref="paper", yref="paper")
    fig.update_xaxes(visible=False)
    fig.update_yaxes(visible=False)
    return _base(fig, legend=False)


def trend_line(df, metric, metric_label, place):
    if df.empty:
        return empty()
    unit = UNITS[metric]
    vf = VALUE_FORMATS[metric]
    name = metric_label.split(" (")[0]
    fig = go.Figure()
    fig.add_trace(go.Scatter(
        x=df.year, y=df.trend, name="Linear trend", mode="lines",
        line=dict(color=NEUTRAL, width=1.5, dash="dash"),
        hovertemplate="Trend: %{y:" + vf + "}" + unit + "<extra></extra>",
    ))
    fig.add_trace(go.Scatter(
        x=df.year, y=df.moving_avg_5y, name="5-year moving average", mode="lines",
        line=dict(color=ORANGE, width=2),
        hovertemplate="5-yr avg: %{y:" + vf + "}" + unit + "<extra></extra>",
    ))
    fig.add_trace(go.Scatter(
        x=df.year, y=df.value, name=name, mode="lines+markers",
        line=dict(color=BLUE, width=2), marker=dict(size=6, color=BLUE, line=dict(color="#ffffff", width=1)),
        customdata=df[["yoy_change"]].fillna(0).values,
        hovertemplate=name + ": %{y:" + vf + "}" + unit
                      + "<br>Change vs prior year: %{customdata[0]:+.1%}<extra></extra>",
    ))
    low = df[df.below_threshold.fillna(False).astype(bool)]
    if not low.empty:
        fig.add_trace(go.Scatter(
            x=low.year, y=low.value, name="Below 95% of 5-yr average", mode="markers",
            marker=dict(symbol="triangle-down", size=11, color=RED, line=dict(color="#ffffff", width=1)),
            customdata=(low.value / low.moving_avg_5y - 1).values.reshape(-1, 1),
            hovertemplate="Shortfall: %{customdata[0]:+.1%} vs 5-yr average<extra></extra>",
        ))
    peak = df.loc[df.value.idxmax()]
    fig.add_annotation(
        x=peak.year, y=peak.value, text=f"Peak {int(peak.year)}", showarrow=True, arrowhead=0,
        ax=0, ay=-22, font=dict(size=11, color=INK_2), arrowcolor=INK_2,
    )
    slope = df.slope_per_year.iloc[0]
    r2 = df.r2.iloc[0]
    stats = f"Trend {slope:+{vf}}{unit} per year · R² {r2:.2f}" if slope == slope else "Not enough years for a trend"
    fig.add_annotation(
        xref="paper", yref="paper", x=0.01, y=0.98, xanchor="left", yanchor="top", showarrow=False,
        align="left", bgcolor="rgba(255,255,255,0.85)", bordercolor=GRID, borderwidth=1,
        text=f"{place}<br>{stats}", font=dict(size=11, color=INK_2),
    )
    fig.update_layout(hovermode="x unified")
    fig.update_xaxes(showspikes=True, spikemode="across", spikethickness=1, spikecolor="#b9c0cc", spikedash="solid")
    fig.update_yaxes(title_text=metric_label, title_font=dict(size=11, color=INK_2), rangemode="tozero")
    return _base(fig, height=380)


def region_bars(df, selected_region):
    if df.empty:
        return empty()
    fig = go.Figure()
    order = list(dict.fromkeys(df.region_code))
    for subtype, part in df.groupby("crop_subtype", sort=True):
        opacity = [1.0 if selected_region in ("ALL", r) else 0.3 for r in part.region]
        fig.add_trace(go.Bar(
            x=part.region_code, y=part.production_mt, name=subtype,
            marker=dict(color=SUBTYPE_COLORS.get(subtype, BLUE), opacity=opacity,
                        line=dict(color="#ffffff", width=1), cornerradius=3),
            customdata=part[["region", "share_of_subtype", "yoy_change"]].fillna({"yoy_change": 0}).values,
            hovertemplate="<b>%{customdata[0]}</b><br>" + subtype + ": %{y:,.0f} t"
                          "<br>Share of national " + subtype.lower() + ": %{customdata[1]:.1%}"
                          "<br>Change vs prior year: %{customdata[2]:+.1%}<extra></extra>",
        ))
    median_total = df.drop_duplicates("region").region_total.median()
    fig.update_layout(barmode="group", bargap=0.25, bargroupgap=0.08)
    fig.add_annotation(
        xref="paper", yref="paper", x=0.99, y=0.98, xanchor="right", yanchor="top", showarrow=False,
        text=f"Median region total: {median_total:,.0f} t", font=dict(size=11, color=INK_2),
        bgcolor="rgba(255,255,255,0.85)",
    )
    fig.update_xaxes(categoryorder="array", categoryarray=order)
    fig.update_yaxes(title_text="Production (metric tons)", title_font=dict(size=11, color=INK_2))
    return _base(fig)


def island_donut(df, year):
    if df.empty:
        return empty()
    total = df.production_mt.sum()
    fig = go.Figure(go.Pie(
        labels=df.island_group, values=df.production_mt, hole=0.62, sort=False, direction="clockwise",
        marker=dict(colors=[ISLAND_COLORS[g] for g in df.island_group], line=dict(color="#ffffff", width=2)),
        textinfo="label+percent", textposition="outside", textfont=dict(size=12, color=INK),
        customdata=df[["yoy_change", "regions"]].fillna({"yoy_change": 0}).values,
        hovertemplate="<b>%{label}</b><br>%{value:,.0f} t (%{percent})"
                      "<br>Change vs prior year: %{customdata[0]:+.1%}"
                      "<br>Regions reporting: %{customdata[1]}<extra></extra>",
    ))
    fig.add_annotation(
        text=f"<b>{total / 1e6:,.2f}M t</b><br><span style='font-size:11px;color:{INK_2}'>{year} total</span>",
        showarrow=False, x=0.5, y=0.5, font=dict(size=16, color=INK),
    )
    fig = _base(fig)
    fig.update_layout(legend=dict(orientation="h", y=-0.05, yanchor="top", x=0.5, xanchor="center"),
                      margin=dict(l=24, r=24, t=24, b=24))
    return fig


def yield_histogram(df, bin_width):
    if df.empty:
        return empty()
    mean, median = df.mean_yield.iloc[0], df.median_yield.iloc[0]
    sd, n = df.sd_yield.iloc[0], int(df.provinces.iloc[0])
    fig = go.Figure()
    if sd == sd:
        fig.add_vrect(x0=mean - sd, x1=mean + sd, fillcolor=BLUE, opacity=0.07, line_width=0, layer="below")
    fig.add_trace(go.Bar(
        x=(df.bin_start + bin_width / 2), y=df.provinces_in_bin, width=bin_width * 0.92, name="Provinces",
        marker=dict(color=BLUE, cornerradius=3),
        customdata=df[["bin_start", "bin_end", "province_list"]].values,
        hovertemplate="<b>%{customdata[0]:.2f}–%{customdata[1]:.2f} t/ha</b><br>%{y} province(s)"
                      "<br><span style='font-size:11px'>%{customdata[2]}</span><extra></extra>",
    ))
    fig.add_vline(x=mean, line=dict(color=INK, width=1.5, dash="dash"))
    fig.add_vline(x=median, line=dict(color=ORANGE, width=2, dash="dot"))
    top = df.provinces_in_bin.max()
    sd_text = f"<br>Shaded band: ±1 SD ({sd:.2f})" if sd == sd else ""
    fig.add_annotation(xref="paper", yref="paper", x=0.99, y=0.99, xanchor="right", yanchor="top", showarrow=False,
                       align="right", font=dict(size=11, color=INK_2), bgcolor="rgba(255,255,255,0.85)",
                       text=f"n = {n} provinces<br>Mean {mean:.2f} t/ha (dashed)<br>Median {median:.2f} t/ha (dotted)"
                            + sd_text)
    fig.update_xaxes(title_text="Yield (t/ha)", title_font=dict(size=11, color=INK_2))
    fig.update_yaxes(title_text="Provinces", title_font=dict(size=11, color=INK_2),
                     range=[0, top * 1.45], dtick=max(1, round(top / 5)))
    return _base(fig, legend=False)


def quarter_boxes(df):
    if df.empty:
        return empty()
    fig = go.Figure()
    fig.add_trace(go.Box(
        x=df.period, q1=df.q1, median=df["median"], q3=df.q3, mean=df["mean"],
        lowerfence=df.lower_fence, upperfence=df.upper_fence, boxmean=True, name="Provincial yield",
        fillcolor="rgba(37,125,224,0.18)", line=dict(color=BLUE, width=2), whiskerwidth=0.4,
        hoverinfo="skip",
    ))
    fig.add_trace(go.Scatter(
        x=df.period, y=df["median"], mode="markers", marker=dict(size=40, opacity=0, color=BLUE),
        customdata=df[["q1", "median", "q3", "mean", "lower_fence", "upper_fence", "provinces"]].values,
        hovertemplate="<b>%{x}</b> · %{customdata[6]} provinces<br>Median %{customdata[1]:.2f} t/ha"
                      "<br>Mean %{customdata[3]:.2f} t/ha<br>IQR %{customdata[0]:.2f}–%{customdata[2]:.2f}"
                      "<br>Whiskers %{customdata[4]:.2f}–%{customdata[5]:.2f}<extra></extra>",
        showlegend=False,
    ))
    xs, ys, names = [], [], []
    for row in df.itertuples():
        if len(row.outliers):
            xs += [row.period] * len(row.outliers)
            ys += list(row.outliers)
            names += list(row.outlier_names)
    if xs:
        fig.add_trace(go.Scatter(
            x=xs, y=ys, mode="markers", name="Outlier province",
            marker=dict(symbol="circle-open", size=8, color=RED, line=dict(width=2)),
            text=names, hovertemplate="<b>%{text}</b><br>%{x}: %{y:.2f} t/ha<extra></extra>",
        ))
    overall = df.overall_mean.iloc[0]
    fig.add_hline(y=overall, line=dict(color=ORANGE, width=1.5, dash="dot"))
    fig.add_trace(go.Scatter(
        x=[None], y=[None], mode="lines", name=f"Year mean {overall:.2f} t/ha",
        line=dict(color=ORANGE, width=1.5, dash="dot"), hoverinfo="skip",
    ))
    fig.update_xaxes(categoryorder="array", categoryarray=["Q1", "Q2", "Q3", "Q4"])
    fig.update_yaxes(title_text="Yield (t/ha)", title_font=dict(size=11, color=INK_2), rangemode="tozero")
    return _base(fig)


# ---------------------------------------------------------------------------
# More insights tab
# ---------------------------------------------------------------------------

BLUE_RAMP = [[0, "#f3f8fe"], [0.2, "#cce3fd"], [0.4, "#84b9f3"], [0.6, "#338ced"], [0.8, "#1b64be"], [1, "#0e3d7e"]]
DIVERGING = [[0, "#b8292b"], [0.25, "#ec4647"], [0.5, "#efefef"], [0.75, "#338ced"], [1, "#1757ac"]]


def season_heatmap(df):
    if df.empty:
        return empty()
    wide = df.pivot(index="period", columns="year", values="share").reindex(["Q4", "Q3", "Q2", "Q1"])
    prod = df.pivot(index="period", columns="year", values="production_mt").reindex(wide.index)
    fig = go.Figure(go.Heatmap(
        z=wide.values * 100, x=wide.columns, y=wide.index, customdata=prod.values,
        colorscale=BLUE_RAMP, zmin=0, zmax=50, xgap=1, ygap=2,
        colorbar=dict(title=dict(text="Share of the year's harvest", side="top", font=dict(size=11, color=INK_2)),
                      ticksuffix="%", orientation="h", y=-0.12, yanchor="top", thickness=10, len=0.6,
                      outlinewidth=0, tickfont=dict(size=10, color=INK_2)),
        hovertemplate="<b>%{y} %{x}</b><br>%{z:.1f}% of the year's harvest<br>%{customdata:,.0f} t<extra></extra>",
    ))
    fig.update_xaxes(dtick=5, showgrid=False)
    fig.update_yaxes(showgrid=False, title_text=None)
    return _base(fig, height=360, legend=False)


def subtype_mix(df):
    if df.empty:
        return empty()
    fig = go.Figure()
    for subtype, part in df.groupby("crop_subtype", sort=True):
        fig.add_trace(go.Scatter(
            x=part.year, y=part.production_share * 100, name=subtype, mode="lines", stackgroup="mix",
            line=dict(color=SUBTYPE_COLORS.get(subtype, BLUE), width=1.5),
            fillcolor=SUBTYPE_COLORS.get(subtype, BLUE),
            customdata=part[["production_mt", "area_share", "yield_mt_per_ha"]].values,
            hovertemplate=subtype + ": %{y:.1f}% of output (%{customdata[0]:,.0f} t)"
                          "<br>%{customdata[1]:.1%} of harvested area · yield %{customdata[2]:.2f} t/ha<extra></extra>",
        ))
    fig.update_layout(hovermode="x unified")
    fig.update_yaxes(range=[0, 100], ticksuffix="%", title_text="Share of production", title_font=dict(size=11, color=INK_2))
    return _base(fig, height=320)


def yield_dumbbell(df, year_from, year_to):
    if df.empty:
        return empty()
    fig = go.Figure()
    xs, ys = [], []
    for row in df.itertuples():
        xs += [row.yield_start, row.yield_end, None]
        ys += [row.region_code, row.region_code, None]
    fig.add_trace(go.Scatter(x=xs, y=ys, mode="lines", line=dict(color="#c4cad4", width=3),
                             hoverinfo="skip", showlegend=False))
    hover = df[["region", "yield_start", "yield_end", "gain", "gain_pct"]].values
    template = ("<b>%{customdata[0]}</b><br>" + f"{year_from}: " + "%{customdata[1]:.2f} t/ha<br>" + f"{year_to}: "
                + "%{customdata[2]:.2f} t/ha<br>Gain %{customdata[3]:+.2f} t/ha (%{customdata[4]:+.0%})<extra></extra>")
    fig.add_trace(go.Scatter(x=df.yield_start, y=df.region_code, mode="markers", name=str(year_from),
                             marker=dict(size=10, color=NEUTRAL, line=dict(color="#ffffff", width=1.5)),
                             customdata=hover, hovertemplate=template))
    fig.add_trace(go.Scatter(x=df.yield_end, y=df.region_code, mode="markers", name=str(year_to),
                             marker=dict(size=11, color=BLUE, line=dict(color="#ffffff", width=1.5)),
                             customdata=hover, hovertemplate=template))
    nat = df.national_end.iloc[0]
    if nat == nat:
        fig.add_vline(x=nat, line=dict(color=INK_2, width=1, dash="dash"))
        fig.add_annotation(x=nat, y=1, yref="paper", yanchor="bottom", showarrow=False, xanchor="left", xshift=4,
                           text=f"National {year_to}: {nat:.2f}", font=dict(size=11, color=INK_2))
    fig.update_xaxes(title_text="Yield (t/ha)", title_font=dict(size=11, color=INK_2), showgrid=True, gridcolor=GRID)
    fig.update_yaxes(showgrid=False, categoryorder="array", categoryarray=list(df.region_code))
    return _base(fig, height=460)


def region_waterfall(df, year):
    if df.empty:
        return empty()
    prev_total, cur_total = df.total_prev.iloc[0], df.total_cur.iloc[0]
    x = [str(year - 1)] + list(df.region_code) + [str(year)]
    y = [prev_total] + list(df.change_mt) + [cur_total]
    measure = ["absolute"] + ["relative"] * len(df) + ["total"]
    names = [f"Sum of regions, {year - 1}"] + list(df.region) + [f"Sum of regions, {year}"]
    fig = go.Figure(go.Waterfall(
        x=x, y=y, measure=measure,
        increasing=dict(marker=dict(color=BLUE)), decreasing=dict(marker=dict(color=RED)),
        totals=dict(marker=dict(color=NEUTRAL)),
        connector=dict(line=dict(color="#c4cad4", width=1)),
        text=[f"{v / 1e6:.2f}M" if m != "relative" else "" for v, m in zip(y, measure)],
        textposition="outside", textfont=dict(size=11, color=INK),
        hovertext=[f"<b>{n}</b><br>{v:,.0f} t" if m != "relative" else f"<b>{n}</b><br>{v:+,.0f} t"
                   for n, v, m in zip(names, y, measure)],
        hoverinfo="text",
    ))
    running = prev_total + df.change_mt.cumsum()
    lo = min(running.min(), prev_total, cur_total)
    hi = max(running.max(), prev_total, cur_total)
    pad = max((hi - lo) * 0.25, hi * 0.005)
    fig.update_yaxes(range=[lo - pad * 3, hi + pad],
                     title_text="Production (metric tons)", title_font=dict(size=11, color=INK_2))
    fig.update_xaxes(tickfont=dict(size=10, color=INK_2))
    return _base(fig, height=360, legend=False)


def concentration_treemap(df):
    if df.empty:
        return empty()
    regions = df.groupby(["region", "region_code", "island_group"], as_index=False).agg(
        production_mt=("production_mt", "sum"), share=("share", "sum"))
    ids = ["root"] + list(regions.region) + [f"{r}|{p}" for r, p in zip(df.region, df.province)]
    labels = ["Philippines"] + list(regions.region_code) + list(df.province)
    parents = [""] + ["root"] * len(regions) + list(df.region)
    values = [df.production_mt.sum()] + list(regions.production_mt) + list(df.production_mt)
    colors = (["#ffffff"] + [ISLAND_COLORS[g] for g in regions.island_group]
              + [ISLAND_COLORS[g] for g in df.island_group])
    hover = (["All provinces"]
             + [f"{s:.1%} of national output" for s in regions.share]
             + [f"{s:.1%} of national output<br>Rank #{r} · yield {y:.2f} t/ha"
                for s, r, y in zip(df.share, df["rank"], df.yield_mt_per_ha)])
    fig = go.Figure(go.Treemap(
        ids=ids, labels=labels, parents=parents, values=values, branchvalues="total",
        marker=dict(colors=colors, line=dict(color="#ffffff", width=1.5)),
        customdata=hover, textfont=dict(family=FONT, color="#ffffff"),
        texttemplate="<b>%{label}</b><br>%{percentRoot:.1%}",
        hovertemplate="<b>%{label}</b><br>%{value:,.0f} t<br>%{customdata}<extra></extra>",
        root=dict(color="#ffffff"), pathbar=dict(visible=True, textfont=dict(family=FONT, size=11)), maxdepth=3,
    ))
    fig = _base(fig, height=420, legend=False)
    fig.update_layout(margin=dict(l=4, r=4, t=28, b=4))
    return fig


def yield_shocks(df):
    if df.empty:
        return empty()
    order = list(dict.fromkeys(df.region_code))
    wide = df.pivot(index="region_code", columns="year", values="yoy").reindex(order)
    names = df.drop_duplicates("region_code").set_index("region_code").region.reindex(order)
    custom = [[names[r]] * wide.shape[1] for r in order]
    fig = go.Figure(go.Heatmap(
        z=wide.values * 100, x=wide.columns, y=order, customdata=custom,
        colorscale=DIVERGING, zmid=0, zmin=-20, zmax=20, xgap=1, ygap=1,
        colorbar=dict(title=dict(text="Yield vs prior year", side="top", font=dict(size=11, color=INK_2)),
                      ticksuffix="%", orientation="h", y=-0.08, yanchor="top", thickness=10, len=0.6,
                      outlinewidth=0, tickfont=dict(size=10, color=INK_2)),
        hovertemplate="<b>%{customdata}</b><br>%{x}: %{z:+.1f}% yield vs prior year<extra></extra>",
        hoverongaps=False,
    ))
    yearly = df.drop_duplicates("year").set_index("year").year_avg_yoy
    worst = yearly.nsmallest(1)
    for yr, val in worst.items():
        fig.add_annotation(x=yr, y=1, yref="paper", yanchor="bottom", showarrow=False,
                           text=f"Worst year {yr}: {val:+.0%}", font=dict(size=10, color=INK))
    fig.update_xaxes(dtick=5, showgrid=False)
    fig.update_yaxes(showgrid=False, autorange="reversed", tickfont=dict(size=10, color=INK_2))
    fig = _base(fig, height=500, legend=False)
    fig.update_layout(margin=dict(l=8, r=12, t=28, b=8))
    return fig
