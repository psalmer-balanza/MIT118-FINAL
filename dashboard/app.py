"""Palay & Corn dashboard: five basic visualizations over the combined PSA dataset."""
import re
import threading

import dash
from dash import Dash, Input, Output, State, ctx, dcc, html

from charts import figures, model, model_figures, model_sql, queries

FIRST_YEAR, LAST_YEAR = queries.year_bounds()
BIN_WIDTH = 0.25
GRAPH_CONFIG = {"responsive": True, "displaylogo": False,
                "modeBarButtonsToRemove": ["lasso2d", "select2d", "autoScale2d"]}


def region_label(name, code):
    inner = re.search(r"\((.+)\)", name)
    title = (inner.group(1) if inner else name).title().replace("Region", "").strip()
    title = {"Barmm": "Bangsamoro", "Car": "Cordillera", "Mimaropa": "MIMAROPA", "Negros Island": "Negros Island",
             "Calabarzon": "CALABARZON", "Soccsksargen": "SOCCSKSARGEN"}.get(title, title)
    if code in ("BARMM", "CAR", "MIMAROPA", "NIR"):
        return f"{code} · {title}" if code != "MIMAROPA" else "MIMAROPA"
    return f"Region {code} · {title}"


REGION_OPTIONS = [{"label": "Philippines (all regions)", "value": "ALL"}] + [
    {"label": region_label(r.region, r.region_code), "value": r.region}
    for r in queries.regions().itertuples()
]
REGION_NAMES = {o["value"]: o["label"] for o in REGION_OPTIONS}


def chart_window(key, title, wide=False):
    return html.Div(className=f"window active chart-window {'span-wide' if wide else ''}", children=[
        html.Div(className="title-bar", children=[
            html.Div(id=f"{key}-title", className="title-bar-text", children=title),
        ]),
        html.Div(className="window-body has-space", children=[
            html.P(id=f"{key}-subtitle", className="chart-subtitle"),
            dcc.Loading(type="dot", color="#257de0", children=dcc.Graph(id=f"{key}-graph", config=GRAPH_CONFIG,
                                                                         className="chart")),
            html.Details(className="sql-preview", children=[
                html.Summary("View SQL query"),
                html.Pre(id=f"{key}-sql", className="sql-code"),
            ]),
        ]),
        html.Div(className="status-bar", children=[
            html.P(id=f"{key}-rows", className="status-bar-field"),
            html.P("DuckDB · crops", className="status-bar-field"),
        ]),
    ])


def crop_tab(crop, selected):
    return html.Button(crop, id=f"tab-{crop.lower()}", role="tab", n_clicks=0,
                       **{"aria-selected": "true" if selected else "false", "aria-controls": "charts"})


def card(key, label):
    return html.Div(className="metric-card", children=[
        html.Div(label, className="metric-label"),
        html.Div(id=f"card-{key}", className="metric-value"),
        html.Div(id=f"card-{key}-note", className="metric-note"),
    ])


def predictive_layout():
    return html.Div(id="predictive", style={"display": "none"}, children=[
        dcc.Store(id="pred-selected"),
        dcc.Store(id="pred-region"),
        html.Div(className="toolbar toolbar-predict", children=[
            html.Div(className="field", children=[
                html.Label("Forecast made after"),
                html.Div(role="tablist", className="crop-tabs", children=[
                    html.Button("Q2 (July)", id="horizon-2", role="tab", n_clicks=0, **{"aria-selected": "true"}),
                    html.Button("Q3 (October)", id="horizon-3", role="tab", n_clicks=0, **{"aria-selected": "false"}),
                ]),
                dcc.Store(id="horizon", data=2),
            ]),
            html.Div(className="field field-model", children=[
                html.Label("Model", htmlFor="pred-model"),
                dcc.Dropdown(id="pred-model", value="logit", clearable=False, searchable=False,
                             options=[{"label": v, "value": k} for k, v in model.MODELS.items()]),
            ]),
            html.Div(className="field field-flex", children=[
                html.Label(id="flex-label"),
                dcc.Slider(id="pred-flex", min=1, max=5, step=1, value=3,
                           marks={1: "Simple", 3: "3", 5: "Flexible"}),
            ]),
            html.Div(className="field field-drop", children=[
                html.Label("Shortfall means yield below", htmlFor="pred-drop"),
                dcc.Dropdown(id="pred-drop", value=0.05, clearable=False, searchable=False,
                             options=[{"label": f"{p}% under the 3-yr average", "value": p / 100}
                                      for p in (5, 10, 15)]),
            ]),
            html.Div(className="field field-proj", children=[
                html.Label("Projection", htmlFor="pred-proj"),
                dcc.Dropdown(id="pred-proj", value="pca", clearable=False, searchable=False,
                             options=[{"label": "PCA (model surface)", "value": "pca"},
                                      {"label": "t-SNE (neighbourhood map)", "value": "tsne"}]),
            ]),
            html.Div(className="field field-years", children=[
                html.Label(id="pred-years-label"),
                dcc.RangeSlider(id="pred-years", min=model.FIRST_TEST_YEAR, max=LAST_YEAR, step=1,
                                value=[LAST_YEAR - 9, LAST_YEAR], allowCross=False,
                                marks={y: str(y) for y in range(model.FIRST_TEST_YEAR, LAST_YEAR + 1)
                                       if y % 5 == 0 or y == LAST_YEAR}),
            ]),
        ]),
        html.Div(className="toolbar toolbar-predict", children=[
            html.Div(className="field field-threshold", children=[
                html.Label(id="threshold-label"),
                dcc.Slider(id="pred-threshold", min=0.01, max=0.99, step=0.01, value=0.30, updatemode="drag",
                           marks={0.1: "0.1", 0.3: "0.3", 0.5: "0.5", 0.7: "0.7", 0.9: "0.9"}),
            ]),
            html.Div(className="field field-cost", children=[
                html.Label("Cost of a false alarm", htmlFor="cost-fp"),
                dcc.Input(id="cost-fp", type="number", min=0, step=0.5, value=1, debounce=True),
            ]),
            html.Div(className="field field-cost", children=[
                html.Label("Cost of a missed shortfall", htmlFor="cost-fn"),
                dcc.Input(id="cost-fn", type="number", min=0, step=0.5, value=4, debounce=True),
            ]),
            html.Div(className="field", children=[
                html.Label("Highlight"),
                html.Button("Clear selection", id="pred-clear", n_clicks=0),
            ]),
        ]),
        html.Div(className="metric-row", children=[
            card("auc", "Ranking skill (ROC AUC)"),
            card("recall", "Shortfalls caught"),
            card("precision", "Flags that were real"),
            card("cost", "Total cost"),
            card("outlook", "Open-year outlook"),
        ]),
        html.Div(className="chart-grid predict-grid", children=[
            chart_window("surface", "Decision surface"),
            chart_window("errors", "Errors by region"),
            chart_window("roc", "ROC curve"),
            chart_window("pr", "Precision–recall curve"),
            chart_window("lift", "Lift"),
            chart_window("cost", "Cost of each threshold"),
            chart_window("timeline", "Province history"),
        ]),
    ])


app = Dash(__name__, title="Palay & Corn Explorer")
server = app.server

app.layout = html.Div(className="desktop", children=[
    dcc.Store(id="crop", data="Palay"),
    html.Div(className="window glass active main-window", children=[
        html.Div(className="title-bar", children=[
            html.Div("Palay & Corn Production Explorer, Philippines", className="title-bar-text"),
        ]),
        html.Div(className="window-body has-space", children=[
            html.Div(role="tablist", className="page-tabs", children=[
                html.Button("Overview", id="page-overview", role="tab", n_clicks=0,
                            **{"aria-selected": "true", "aria-controls": "charts"}),
                html.Button("More insights", id="page-insights", role="tab", n_clicks=0,
                            **{"aria-selected": "false", "aria-controls": "insights"}),
                html.Button("Predictive model", id="page-predict", role="tab", n_clicks=0,
                            **{"aria-selected": "false", "aria-controls": "predictive"}),
            ]),
            html.Div(className="toolbar", children=[
                html.Div(className="field", children=[
                    html.Label("Crop"),
                    html.Div(role="tablist", className="crop-tabs", children=[
                        crop_tab("Palay", True), crop_tab("Corn", False),
                    ]),
                ]),
                html.Div(id="field-region", className="field field-region", children=[
                    html.Label("Region", htmlFor="region"),
                    dcc.Dropdown(id="region", options=REGION_OPTIONS, value="ALL", clearable=False, searchable=True),
                ]),
                html.Div(id="field-metric", className="field field-metric", children=[
                    html.Label("Trend measure", htmlFor="metric"),
                    dcc.Dropdown(id="metric", clearable=False, searchable=False, value="production_mt",
                                 options=[{"label": v, "value": k} for k, v in queries.METRICS.items()]),
                ]),
                html.Div(id="field-years", className="field field-years", children=[
                    html.Label(id="years-label"),
                    dcc.RangeSlider(id="years", min=FIRST_YEAR, max=LAST_YEAR, step=1,
                                    value=[FIRST_YEAR, LAST_YEAR], allowCross=False,
                                    marks={y: str(y) for y in range(FIRST_YEAR, LAST_YEAR + 1)
                                           if y % 5 == 0 or y in (FIRST_YEAR, LAST_YEAR)},
                                    tooltip={"placement": "bottom", "always_visible": False}),
                ]),
            ]),
            html.Div(id="charts", className="chart-grid", children=[
                chart_window("trend", "Annual trend", wide=True),
                chart_window("bar", "Production by region"),
                chart_window("donut", "Share by island group"),
                chart_window("hist", "Provincial yield distribution"),
                chart_window("box", "Quarterly yield spread"),
            ]),
            html.Div(id="insights", className="chart-grid", style={"display": "none"}, children=[
                chart_window("season", "Harvest calendar"),
                chart_window("mix", "Subtype mix"),
                chart_window("shock", "Yield shocks by region"),
                chart_window("dumbbell", "Regional yield gains"),
                chart_window("waterfall", "What drove the change"),
                chart_window("treemap", "Where production is concentrated"),
            ]),
            predictive_layout(),
        ]),
        html.Div(className="status-bar", children=[
            html.P("Source: PSA OpenSTAT palay and corn production and area harvested", className="status-bar-field"),
            html.P(id="status-year", className="status-bar-field"),
        ]),
    ]),
])


@app.callback(
    Output("crop", "data"),
    Output("tab-palay", "aria-selected"),
    Output("tab-corn", "aria-selected"),
    Input("tab-palay", "n_clicks"),
    Input("tab-corn", "n_clicks"),
    State("crop", "data"),
)
def pick_crop(_p, _c, current):
    crop = {"tab-palay": "Palay", "tab-corn": "Corn"}.get(ctx.triggered_id, current)
    return crop, str(crop == "Palay").lower(), str(crop == "Corn").lower()


@app.callback(
    Output("page-overview", "aria-selected"),
    Output("page-insights", "aria-selected"),
    Output("page-predict", "aria-selected"),
    Output("charts", "style"),
    Output("insights", "style"),
    Output("predictive", "style"),
    Output("field-region", "style"),
    Output("field-metric", "style"),
    Output("field-years", "style"),
    Input("page-overview", "n_clicks"),
    Input("page-insights", "n_clicks"),
    Input("page-predict", "n_clicks"),
)
def pick_page(_o, _i, _p):
    page = {"page-insights": "insights", "page-predict": "predict"}.get(ctx.triggered_id, "overview")
    show, hide = {}, {"display": "none"}
    return (str(page == "overview").lower(), str(page == "insights").lower(), str(page == "predict").lower(),
            show if page == "overview" else hide, show if page == "insights" else hide,
            show if page == "predict" else hide,
            show if page == "overview" else hide, show if page == "overview" else hide,
            hide if page == "predict" else show)


def code_name(code):
    return code if code in ("BARMM", "CAR", "MIMAROPA", "NIR") else f"Region {code}"


def rows_text(df):
    return f"{len(df)} rows returned"


@app.callback(
    Output("trend-graph", "figure"), Output("trend-sql", "children"), Output("trend-rows", "children"),
    Output("trend-title", "children"), Output("trend-subtitle", "children"),
    Output("bar-graph", "figure"), Output("bar-sql", "children"), Output("bar-rows", "children"),
    Output("bar-title", "children"), Output("bar-subtitle", "children"),
    Output("donut-graph", "figure"), Output("donut-sql", "children"), Output("donut-rows", "children"),
    Output("donut-title", "children"), Output("donut-subtitle", "children"),
    Output("hist-graph", "figure"), Output("hist-sql", "children"), Output("hist-rows", "children"),
    Output("hist-title", "children"), Output("hist-subtitle", "children"),
    Output("box-graph", "figure"), Output("box-sql", "children"), Output("box-rows", "children"),
    Output("box-title", "children"), Output("box-subtitle", "children"),
    Output("years-label", "children"), Output("status-year", "children"),
    Input("crop", "data"), Input("region", "value"), Input("metric", "value"), Input("years", "value"),
)
def update(crop, region, metric, years):
    y0, y1 = int(years[0]), int(years[1])
    place = REGION_NAMES.get(region, "Philippines")
    place_short = "Philippines" if region == "ALL" else place
    metric_label = queries.METRICS[metric]
    noun = metric_label.split(" (")[0].lower()

    t_df, t_sql = queries.trend(crop, region, y0, y1, metric)
    b_df, b_sql = queries.region_bar(crop, y1)
    d_df, d_sql = queries.island_share(crop, y1)
    h_df, h_sql = queries.yield_hist(crop, region, y1, BIN_WIDTH)
    x_df, x_sql = queries.quarter_box(crop, region, y1)

    subtypes = "irrigated vs rainfed" if crop == "Palay" else "white vs yellow"
    return (
        figures.trend_line(t_df, metric, metric_label, place_short), t_sql, rows_text(t_df),
        f"{crop} {noun}, {y0}–{y1}",
        "Line with 5-year moving average, least-squares trendline and years that fell below 95% of the moving average.",

        figures.region_bars(b_df, region), b_sql, rows_text(b_df),
        f"{crop} production by region, {y1}",
        f"Grouped bars compare {subtypes} output per region, sorted by regional total."
        + ("" if region == "ALL" else " The selected region is highlighted."),

        figures.island_donut(d_df, y1), d_sql, rows_text(d_df),
        f"{crop} share by island group, {y1}",
        "Donut of national production split across Luzon, Visayas and Mindanao.",

        figures.yield_histogram(h_df, BIN_WIDTH), h_sql, rows_text(h_df),
        f"{crop} provincial yield, {y1}",
        f"Histogram of annual yield across provinces in {place_short} ({BIN_WIDTH} t/ha bins) with mean, median and ±1 SD.",

        figures.quarter_boxes(x_df), x_sql, rows_text(x_df),
        f"{crop} yield by quarter, {y1}",
        f"Box plot of provincial yield per quarter in {place_short}; diamonds mark the mean, circles mark outliers.",

        f"Years: {y0}–{y1}", f"Snapshot year: {y1}",
    )


@app.callback(
    Output("season-graph", "figure"), Output("season-sql", "children"), Output("season-rows", "children"),
    Output("season-title", "children"), Output("season-subtitle", "children"),
    Output("mix-graph", "figure"), Output("mix-sql", "children"), Output("mix-rows", "children"),
    Output("mix-title", "children"), Output("mix-subtitle", "children"),
    Output("shock-graph", "figure"), Output("shock-sql", "children"), Output("shock-rows", "children"),
    Output("shock-title", "children"), Output("shock-subtitle", "children"),
    Output("dumbbell-graph", "figure"), Output("dumbbell-sql", "children"), Output("dumbbell-rows", "children"),
    Output("dumbbell-title", "children"), Output("dumbbell-subtitle", "children"),
    Output("waterfall-graph", "figure"), Output("waterfall-sql", "children"), Output("waterfall-rows", "children"),
    Output("waterfall-title", "children"), Output("waterfall-subtitle", "children"),
    Output("treemap-graph", "figure"), Output("treemap-sql", "children"), Output("treemap-rows", "children"),
    Output("treemap-title", "children"), Output("treemap-subtitle", "children"),
    Input("crop", "data"), Input("years", "value"),
)
def update_insights(crop, years):
    y0, y1 = int(years[0]), int(years[1])
    if y0 == y1:
        y0 = max(FIRST_YEAR, y1 - 1)

    s_df, s_sql = queries.season_heatmap(crop, y0, y1)
    m_df, m_sql = queries.subtype_mix(crop, y0, y1)
    k_df, k_sql = queries.yield_shocks(crop, y0, y1)
    d_df, d_sql = queries.yield_dumbbell(crop, y0, y1)
    w_df, w_sql = queries.region_waterfall(crop, y1)
    t_df, t_sql = queries.concentration_treemap(crop, y1)

    season_note = "Share of each year's harvest that falls in each quarter."
    if not s_df.empty:
        first, last = s_df.year.min(), s_df.year.max()
        a = s_df[s_df.year == first].set_index("period").share
        b = s_df[s_df.year == last].set_index("period").share
        peak = a.idxmax()
        season_note = (f"The {peak} harvest made up {a[peak]:.0%} of {crop.lower()} output in {first} "
                       f"and {b[peak]:.0%} in {last}, so the harvest is now spread more evenly across the year.")

    mix_note = "Share of national production by subtype."
    if not m_df.empty:
        top = "Irrigated" if crop == "Palay" else "Yellow"
        part = m_df[m_df.crop_subtype == top].set_index("year")
        if not part.empty:
            mix_note = (f"{top} {crop.lower()} went from {part.production_share.iloc[0]:.0%} of output in "
                        f"{part.index[0]} to {part.production_share.iloc[-1]:.0%} in {part.index[-1]}. "
                        "Hover for each subtype's area share and yield.")

    shock_note = "Year-on-year change in regional yield. Red years are shocks that hit many regions at once."
    if not k_df.empty:
        yearly = k_df.drop_duplicates("year").set_index("year").year_avg_yoy
        worst = yearly.idxmin()
        bad = ", ".join(str(y) for y in yearly.nsmallest(3).index)
        shock_note = (f"Red cells are yield drops. The worst years were {bad}, when yields fell in many regions at "
                      "once, which points to weather shocks rather than local problems.")

    dumb_note = "Regional yield at the start and end of the selected range."
    if not d_df.empty:
        best = d_df.iloc[-1]
        worst = d_df.iloc[0]
        dumb_note = (f"Every region improved, but unevenly: {code_name(best.region_code)} gained {best.gain:+.2f} t/ha "
                     f"while {code_name(worst.region_code)} gained {worst.gain:+.2f} t/ha." if (d_df.gain > 0).all() else
                     f"{code_name(best.region_code)} gained the most ({best.gain:+.2f} t/ha); "
                     f"{code_name(worst.region_code)} changed {worst.gain:+.2f} t/ha.")

    water_note = "How each region added to or subtracted from national production versus the prior year."
    if not w_df.empty:
        up = w_df.iloc[0]
        down = w_df.iloc[-1]
        total = w_df.total_cur.iloc[0] - w_df.total_prev.iloc[0]
        drop = "fell the most" if down.change_mt < 0 else "grew the least"
        water_note = (f"Output changed {total:+,.0f} t from {y1 - 1} to {y1}. {code_name(up.region_code)} added the "
                      f"most ({up.change_mt:+,.0f} t) and {code_name(down.region_code)} {drop} ({down.change_mt:+,.0f} t).")

    tree_note = "Production by region and province, colored by island group."
    if not t_df.empty:
        tree_note = (f"Just {int(t_df.provinces_for_half.iloc[0])} of {int(t_df.provinces.iloc[0])} provinces "
                     f"produce half of all {crop.lower()}, led by {t_df.province.iloc[0]} "
                     f"({t_df.share.iloc[0]:.1%}). Click a region to zoom in.")

    return (
        figures.season_heatmap(s_df), s_sql, rows_text(s_df), f"{crop} harvest calendar, {y0}–{y1}", season_note,
        figures.subtype_mix(m_df), m_sql, rows_text(m_df), f"{crop} subtype mix, {y0}–{y1}", mix_note,
        figures.yield_shocks(k_df), k_sql, rows_text(k_df), f"{crop} yield shocks by region, {y0}–{y1}", shock_note,
        figures.yield_dumbbell(d_df, y0, y1), d_sql, rows_text(d_df), f"{crop} regional yield, {y0} vs {y1}", dumb_note,
        figures.region_waterfall(w_df, y1), w_sql, rows_text(w_df), f"{crop} production change by region, {y1 - 1}–{y1}",
        water_note,
        figures.concentration_treemap(t_df), t_sql, rows_text(t_df), f"{crop} production concentration, {y1}", tree_note,
    )


MAX_SPAN = 10
MARGIN = 0.10


@app.callback(
    Output("horizon", "data"), Output("horizon-2", "aria-selected"), Output("horizon-3", "aria-selected"),
    Input("horizon-2", "n_clicks"), Input("horizon-3", "n_clicks"), State("horizon", "data"),
)
def pick_horizon(_a, _b, current):
    h = {"horizon-2": 2, "horizon-3": 3}.get(ctx.triggered_id, current)
    return h, str(h == 2).lower(), str(h == 3).lower()


@app.callback(
    Output("pred-selected", "data"),
    Input("surface-graph", "clickData"), Input("pred-clear", "n_clicks"), Input("crop", "data"),
    prevent_initial_call=True,
)
def pick_point(click, _clear, _crop):
    if ctx.triggered_id != "surface-graph" or not click:
        return None
    cd = click["points"][0].get("customdata")
    if not cd:
        return dash.no_update
    return {"region": cd[5], "province": cd[1], "year": int(cd[2])}


@app.callback(
    Output("pred-region", "data"),
    Input("errors-graph", "clickData"), Input("pred-clear", "n_clicks"), Input("crop", "data"),
    State("pred-region", "data"),
    prevent_initial_call=True,
)
def pick_region(click, _clear, _crop, current):
    if ctx.triggered_id != "errors-graph" or not click:
        return None
    region = click["points"][0]["customdata"][0]
    return None if region == current else region


def pct(x):
    return "n/a" if x != x else f"{x:.0%}"


@app.callback(
    [Output(f"{k}-{p}", "children" if p != "graph" else "figure")
     for k in ("surface", "errors", "roc", "pr", "lift", "cost", "timeline")
     for p in ("graph", "sql", "rows", "title", "subtitle")],
    Output("card-auc", "children"), Output("card-auc-note", "children"),
    Output("card-recall", "children"), Output("card-recall-note", "children"),
    Output("card-precision", "children"), Output("card-precision-note", "children"),
    Output("card-cost", "children"), Output("card-cost-note", "children"),
    Output("card-outlook", "children"), Output("card-outlook-note", "children"),
    Output("pred-years-label", "children"), Output("threshold-label", "children"), Output("flex-label", "children"),
    Input("crop", "data"), Input("horizon", "data"), Input("pred-model", "value"), Input("pred-flex", "value"),
    Input("pred-drop", "value"), Input("pred-proj", "value"), Input("pred-years", "value"),
    Input("pred-threshold", "value"), Input("cost-fp", "value"), Input("cost-fn", "value"),
    Input("pred-selected", "data"), Input("pred-region", "data"),
)
def update_predictive(crop, horizon, kind, flex, drop, proj, years, threshold, cost_fp, cost_fn, selected, region):
    y0, y1 = int(years[0]), int(years[1])
    if y1 - y0 + 1 > MAX_SPAN:
        y0 = y1 - MAX_SPAN + 1
    threshold = round(float(threshold), 2)
    cost_fp = float(cost_fp if cost_fp is not None else 1)
    cost_fn = float(cost_fn if cost_fn is not None else 4)
    q = f"Q{horizon}"

    res = model.fit(crop, horizon, drop, kind, flex)
    preds = res["preds"]
    pts, gx, gy, z, labels = model.projection(crop, horizon, drop, kind, flex, y0, y1, proj)
    pts["outcome"] = model.classify(pts, threshold)

    sweep, sweep_sql = model_sql.sweep(preds, y0, y1, cost_fp, cost_fn)
    lift, lift_sql = model_sql.lift(preds, y0, y1)
    errs, errs_sql = model_sql.region_errors(preds, y0, y1, threshold)
    bands = model.bootstrap_bands(preds, y0, y1)

    outlook = preds[preds.is_outlook]
    if not selected:
        top = outlook.sort_values("score").iloc[-1] if not outlook.empty else preds.sort_values("score").iloc[-1]
        selected = {"region": top.region, "province": top.province, "year": int(top.year)}
    tl, tl_sql = model_sql.timeline(preds, selected["region"], selected["province"], drop)
    sel_row = preds[(preds.region == selected["region"]) & (preds.province == selected["province"])
                    & (preds.year == selected["year"])]
    score_mark = float(sel_row.score.iloc[0]) if not sel_row.empty else None

    row = sweep.iloc[(sweep.threshold - threshold).abs().argmin()]
    best = sweep.loc[sweep.cost.idxmin()]
    tp, fp, fn = int(row.tp), int(row.fp), int(row.fn)
    n_out = int((outlook.score >= threshold).sum())
    out_year = res["outlook_year"]
    sure = int((outlook.score_lo >= threshold).sum())

    flex_label = (f"Regularisation C = {model.FLEX['logit'][flex]:g}" if kind == "logit"
                  else f"Tree depth = {model.FLEX['gbm'][flex]}")
    misses = pts[pts.outcome.isin(["FP", "FN"])]
    worst = errs.iloc[0] if not errs.empty else None
    base = bands["base_rate"]

    surface_note = (f"Each dot is a province-year from {y0}–{y1}, scored by a model trained only on earlier years. "
                    f"The solid line is the {threshold:.2f} decision boundary, dotted lines are ±{MARGIN:.2f} "
                    f"confidence margins, red dashed rings mark where the {len(misses)} errors cluster. "
                    "Click a dot to trace that province in the other views.")
    if proj == "tsne":
        surface_note = surface_note.replace("The solid line", "The background is the average risk of nearby "
                                            "points (t-SNE has no inverse map). The solid line")
    region_note = ("Missed shortfalls and false alarms as a share of each region's province-years. "
                   + (f"{worst.region_code if worst.region_code in ('BARMM', 'CAR', 'MIMAROPA', 'NIR') else 'Region ' + worst.region_code}"
                      f" is hardest to call ({worst.error_rate:.0%} wrong). " if worst is not None else "")
                   + "Click a bar to highlight that region in the surface.")
    roc_note = (f"Shaded band is the 90% range from 200 bootstrap resamples of whole years. "
                f"At threshold {threshold:.2f} the model catches {pct(row.tpr)} of shortfalls with a "
                f"{pct(row.fpr)} false-alarm rate.")
    pr_note = (f"Only {base:.0%} of province-years had a shortfall, so precision is the honest measure. "
               f"At {threshold:.2f}, {pct(row.precision)} of flags were real.")
    lift_val = lift.lift.iloc[1] if len(lift) > 1 else float("nan")
    lift_note = (f"Inspecting the riskiest 10% of province-years finds shortfalls {lift_val:.1f}× more often than "
                 f"picking at random (dashed line), and covers {lift.gain.iloc[1]:.0%} of all shortfalls."
                 if len(lift) > 1 else "")
    cost_note = (f"Total cost = false alarms × {cost_fp:g} + missed shortfalls × {cost_fn:g}. "
                 f"The cheapest threshold is {best.threshold:.2f} ({best.cost:,.0f} vs {row.cost:,.0f} now). "
                 "Raise the cost of a miss to see the best threshold move left.")
    tl_note = (f"{selected['province']}: yield against its shortfall line, with the model's risk below. "
               f"Grey bars are years without a shortfall, red bars years with one; the black bar is the "
               f"{out_year} outlook with its 80% bootstrap range." if out_year else "")

    model_name = model.MODELS[kind]
    return (
        model_figures.decision_surface(pts, gx, gy, z, labels, threshold, MARGIN, selected, region),
        res["sql"], f"{len(pts)} points · {len(z) * len(z[0])} surface cells",
        f"{crop} shortfall risk, {model_name.lower()}, forecast after {q}", surface_note,

        model_figures.region_errors(errs, region), errs_sql, rows_text(errs),
        f"Errors by region at threshold {threshold:.2f}", region_note,

        model_figures.roc_curve(sweep, bands, threshold, score_mark), sweep_sql, rows_text(sweep),
        f"ROC curve, {y0}–{y1}", roc_note,

        model_figures.pr_curve(sweep, bands, threshold, score_mark), sweep_sql, rows_text(sweep),
        f"Precision–recall curve, {y0}–{y1}", pr_note,

        model_figures.lift_chart(lift, row.flagged_share), lift_sql, rows_text(lift),
        f"Cumulative lift, {y0}–{y1}", lift_note,

        model_figures.cost_curve(sweep, threshold, cost_fp, cost_fn, score_mark), sweep_sql, rows_text(sweep),
        f"Cost of each threshold, {y0}–{y1}", cost_note,

        model_figures.timeline(tl, selected["province"], selected["year"], threshold), tl_sql, rows_text(tl),
        f"{selected['province']} history and risk", tl_note,

        f"{bands['auc']:.2f}", f"90% range {bands['auc_lo']:.2f}–{bands['auc_hi']:.2f} · {bands['n']} province-years",
        f"{tp} of {tp + fn}", f"{pct(row.tpr)} recall · {fn} missed",
        pct(row.precision), f"{fp} false alarms of {tp + fp} flags",
        f"{row.cost:,.0f}", f"Lowest possible {best.cost:,.0f} at {best.threshold:.2f}",
        f"{n_out} provinces" if out_year else "n/a",
        (f"flagged for {out_year} · {sure} even at the low end of their range" if out_year else ""),
        f"Evaluation years: {y0}–{y1}" + (" (max 10)" if int(years[1]) - int(years[0]) + 1 > MAX_SPAN else ""),
        f"Decision threshold: flag if risk ≥ {threshold:.2f}",
        f"Model flexibility · {flex_label}",
    )


threading.Thread(target=model.warm, daemon=True).start()

if __name__ == "__main__":
    app.run(debug=False, host="127.0.0.1", port=8050)
