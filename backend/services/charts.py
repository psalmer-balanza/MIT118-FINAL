"""Overview and More-insights charts: run the chart SQL, add titles and plain-language insight sentences.

Every function returns {"rows": [...], "sql": "<rendered SQL>", "meta": {...}}.
"""
from __future__ import annotations

import re
import statistics
from functools import lru_cache

from backend import config, db

BIN_WIDTH = 0.25
SPECIAL_CODES = ("BARMM", "CAR", "MIMAROPA", "NIR")


@lru_cache(maxsize=1)
def regions() -> list[dict]:
    rows, _ = db.run_sql("meta/regions")
    for r in rows:
        r["label"] = region_label(r["region"], r["region_code"])
    return rows


@lru_cache(maxsize=1)
def year_bounds() -> tuple[int, int]:
    rows, _ = db.run_sql("meta/years")
    return int(rows[0]["first_year"]), int(rows[0]["last_year"])


def region_label(name: str, code: str) -> str:
    inner = re.search(r"\((.+)\)", name)
    title = (inner.group(1) if inner else name).title().replace("Region", "").strip()
    title = {"Barmm": "Bangsamoro", "Car": "Cordillera", "Mimaropa": "MIMAROPA", "Negros Island": "Negros Island",
             "Calabarzon": "CALABARZON", "Soccsksargen": "SOCCSKSARGEN"}.get(title, title)
    if code in SPECIAL_CODES:
        return f"{code} · {title}" if code != "MIMAROPA" else "MIMAROPA"
    return f"Region {code} · {title}"


def code_name(code: str) -> str:
    return code if code in SPECIAL_CODES else f"Region {code}"


def place_name(region: str) -> str:
    if region == "ALL":
        return "the Philippines"
    match = next((r for r in regions() if r["region"] == region), None)
    return region_label(region, match["region_code"]) if match else region


def is_region(region: str) -> bool:
    return region == "ALL" or any(r["region"] == region for r in regions())


def clamp_years(year_from: int, year_to: int) -> tuple[int, int]:
    first, last = year_bounds()
    y0, y1 = sorted((int(year_from), int(year_to)))
    return max(first, min(y0, last)), max(first, min(y1, last))


def response(rows: list[dict], sql: str, **meta) -> dict:
    meta["row_count"] = len(rows)
    return {"rows": rows, "sql": sql, "meta": meta}


def pct(x, digits=0, sign=False) -> str:
    if x is None:
        return "n/a"
    return f"{x:+.{digits}%}" if sign else f"{x:.{digits}%}"


def fmt_value(metric: str, v) -> str:
    if v is None:
        return "n/a"
    if metric == "yield_mt_per_ha":
        return f"{v:.2f} t/ha"
    unit = " t" if metric == "production_mt" else " ha"
    if abs(v) >= 1e6:
        return f"{v / 1e6:.2f}M{unit}"
    return f"{v:,.0f}{unit}"


# ---------------------------------------------------------------------------- Overview

def overview_trend(crop, region, year_from, year_to, metric):
    y0, y1 = clamp_years(year_from, year_to)
    rows, sql = db.run_sql("overview/trend", {"crop": crop, "region": region, "year_from": y0, "year_to": y1,
                                              "metric": metric})
    label = config.METRICS[metric]
    noun = label.split(" (")[0].lower()
    insight = "No data for this selection."
    if rows:
        first, last = rows[0], rows[-1]
        change = last["value"] / first["value"] - 1 if first["value"] else None
        low = [r["year"] for r in rows if r["below_threshold"]]
        slope, r2 = rows[0]["slope_per_year"], rows[0]["r2"]
        trend = (f" The least-squares trend adds {fmt_value(metric, slope)} a year (R² {r2:.2f})."
                 if slope is not None and r2 is not None else "")
        dips = (f" {len(low)} year{'s' if len(low) != 1 else ''} fell below 95% of the 5-year average"
                f"{', most recently ' + str(low[-1]) if low else ''}." if low else
                " No year fell below 95% of the 5-year average.")
        insight = (f"{crop} {noun} in {place_name(region)} went from {fmt_value(metric, first['value'])} in "
                   f"{first['year']} to {fmt_value(metric, last['value'])} in {last['year']} ({pct(change, 0, True)})."
                   + trend + dips)
    return response(rows, sql, title=f"{crop} {noun}, {y0}–{y1}", metric=metric, metric_label=label,
                    place=place_name(region),
                    subtitle="Line with 5-year moving average, least-squares trendline and years that fell "
                             "below 95% of the moving average.",
                    insight=insight)


def overview_raw_quarters():
    rows, sql = db.run_sql("overview/raw_quarters")
    last = rows[-1] if rows else None
    return response(rows, sql, title="Raw PSA data: national production per quarter",
                    subtitle="Every quarterly row for the Philippines, palay and corn, as published.",
                    last_period=f"{last['year']} Q{last['quarter']}" if last else None)


def base_year(y0: int, y1: int) -> int:
    """Year the change is measured from: the first year of the range, or the prior year for a single-year range."""
    return y0 if y1 > y0 else y1 - 1


def span(y0: int, y1: int) -> str:
    return str(y1) if y0 == y1 else f"{y0}–{y1}"


def overview_region_bar(crop, region, year_from, year_to):
    y0, y1 = clamp_years(year_from, year_to)
    b0 = base_year(y0, y1)
    rows, sql = db.run_sql("overview/region_bar", {"crop": crop, "year_from": y0, "year_to": y1, "base_year": b0})
    subtypes = "irrigated vs rainfed" if crop == "Palay" else "white vs yellow"
    insight = "No data for this selection."
    if rows:
        totals = {}
        for r in rows:
            totals.setdefault(r["region"], (r["region_code"], r["region_total"]))
        ranked = sorted(totals.items(), key=lambda kv: -kv[1][1])
        grand = sum(v[1] for _, v in ranked)
        top_code, top_total = ranked[0][1]
        when = f"in {y1}" if y0 == y1 else f"over {y0}–{y1}"
        insight = (f"{code_name(top_code)} produced the most {crop.lower()} {when}: {top_total / 1e6:.2f}M t, "
                   f"{top_total / grand:.0%} of the regional total. The top three regions account for "
                   f"{sum(v[1] for _, v in ranked[:3]) / grand:.0%}.")
        if region != "ALL" and region in totals:
            rank = [k for k, _ in ranked].index(region) + 1
            insight += f" {code_name(totals[region][0])} ranks #{rank} of {len(ranked)}."
    summed = "" if y0 == y1 else f" Bars sum production over {y0}–{y1}."
    return response(rows, sql, title=f"{crop} production by region, {span(y0, y1)}", year=y1, year_from=y0,
                    base_year=b0, selected_region=region,
                    median_region_total=statistics.median({r["region"]: r["region_total"] for r in rows}.values())
                    if rows else None,
                    subtitle=f"Grouped bars compare {subtypes} output per region, sorted by regional total."
                             + summed
                             + ("" if region == "ALL" else " The selected region is highlighted."),
                    insight=insight)


def overview_island_donut(crop, year_from, year_to):
    y0, y1 = clamp_years(year_from, year_to)
    b0 = base_year(y0, y1)
    rows, sql = db.run_sql("overview/island_donut", {"crop": crop, "year_from": y0, "year_to": y1, "base_year": b0})
    insight = "No data for this selection."
    if rows:
        top = max(rows, key=lambda r: r["share"])
        moves = [r for r in rows if r["change"] is not None]
        mover = max(moves, key=lambda r: abs(r["change"])) if moves else None
        when = f"in {y1}" if y0 == y1 else f"over {y0}–{y1}"
        insight = (f"{top['island_group']} produced {top['share']:.0%} of the country's {crop.lower()} {when}."
                   + (f" {mover['island_group']} changed the most from {b0} to {y1} ({pct(mover['change'], 1, True)})."
                      if mover else ""))
    return response(rows, sql, title=f"{crop} share by island group, {span(y0, y1)}", year=y1, year_from=y0,
                    base_year=b0, period_label=span(y0, y1),
                    total=sum(r["production_mt"] for r in rows) if rows else None,
                    subtitle="Donut of national production split across Luzon, Visayas and Mindanao"
                             + ("." if y0 == y1 else f", summed over {y0}–{y1}."),
                    insight=insight)


def overview_yield_hist(crop, region, year_from, year_to):
    y0, y1 = clamp_years(year_from, year_to)
    rows, sql = db.run_sql("overview/yield_hist", {"crop": crop, "region": region, "year_from": y0, "year_to": y1,
                                                   "bin_width": BIN_WIDTH})
    where = "the Philippines" if region == "ALL" else place_name(region)
    insight = "No data for this selection."
    if rows:
        r0 = rows[0]
        lo, hi = rows[0], rows[-1]
        when = f"in {y1}" if y0 == y1 else f"over {y0}–{y1}"
        insight = (f"Across {r0['provinces']} provinces the typical {crop.lower()} yield {when} was "
                   f"{r0['median_yield']:.2f} t/ha. "
                   f"The weakest bin starts at {lo['bin_start']:.2f} t/ha ({lo['province_list'].split(', ')[0]}) and "
                   f"the strongest reaches {hi['bin_end']:.2f} t/ha ({hi['province_list'].split(', ')[0]}).")
        if r0["sd_yield"] is not None:
            insight += f" One standard deviation is {r0['sd_yield']:.2f} t/ha."
    basis = ("annual yield" if y0 == y1 else
             f"yield over {y0}–{y1} (total production ÷ total area harvested)")
    return response(rows, sql, title=f"{crop} provincial yield, {span(y0, y1)}", year=y1, year_from=y0,
                    bin_width=BIN_WIDTH,
                    subtitle=f"Histogram of {basis} across provinces in {where} ({BIN_WIDTH} t/ha bins) "
                             "with mean, median and ±1 SD.",
                    insight=insight)


def overview_quarter_box(crop, region, year_from, year_to):
    y0, y1 = clamp_years(year_from, year_to)
    rows, sql = db.run_sql("overview/quarter_box", {"crop": crop, "region": region, "year_from": y0, "year_to": y1})
    where = "the Philippines" if region == "ALL" else place_name(region)
    insight = "No quarterly data for this selection."
    if rows:
        best = max(rows, key=lambda r: r["median"])
        worst = min(rows, key=lambda r: r["median"])
        n_out = sum(len(r["outliers"]) for r in rows)
        unit = "province-quarter" if y0 == y1 else "province-year-quarter"
        insight = (f"{best['period']} had the highest median yield ({best['median']:.2f} t/ha) and {worst['period']} "
                   f"the lowest ({worst['median']:.2f} t/ha). {n_out} {unit}{'s' if n_out != 1 else ''} "
                   "sit outside 1.5 × IQR.")
    points = "" if y0 == y1 else f", one point per province and year over {y0}–{y1}"
    return response(rows, sql, title=f"{crop} yield by quarter, {span(y0, y1)}", year=y1, year_from=y0,
                    period_label=span(y0, y1),
                    subtitle=f"Box plot of provincial yield per quarter in {where}{points}; diamonds mark the mean, "
                             "circles mark outliers.",
                    insight=insight)


def overview_kpis(crop, region, year_from, year_to, metric):
    y0, y1 = clamp_years(year_from, year_to)
    rows, sql = db.run_sql("overview/kpis", {"crop": crop, "region": region, "year_from": y0, "year_to": y1})
    k = rows[0] if rows else {}
    cards = []
    if k.get("production_mt") is not None:
        prev = k.get("production_prev")
        cards.append({"key": "production", "label": f"Production {y1}", "value": fmt_value("production_mt", k["production_mt"]),
                      "note": f"{pct(k['production_mt'] / prev - 1, 1, True)} vs {y1 - 1}" if prev else "",
                      "tone": "up" if prev and k["production_mt"] >= prev else "down"})
        if k.get("yield_t_ha") is not None:
            avg = k.get("yield_avg5")
            cards.append({"key": "yield", "label": f"Yield {y1}", "value": f"{k['yield_t_ha']:.2f} t/ha",
                          "note": f"{pct(k['yield_t_ha'] / avg - 1, 1, True)} vs 5-yr average ({avg:.2f})" if avg else "",
                          "tone": "up" if avg and k["yield_t_ha"] >= avg else "down"})
        if k.get("area_ha") is not None:
            ap = k.get("area_prev")
            cards.append({"key": "area", "label": f"Area harvested {y1}", "value": fmt_value("area_harvested_ha", k["area_ha"]),
                          "note": f"{pct(k['area_ha'] / ap - 1, 1, True)} vs {y1 - 1}" if ap else "",
                          "tone": "up" if ap and k["area_ha"] >= ap else "down"})
        start = k.get("production_start")
        if start and y1 > y0:
            cagr = (k["production_mt"] / start) ** (1 / (y1 - y0)) - 1
            cards.append({"key": "growth", "label": f"Growth {y0}–{y1}", "value": pct(cagr, 2, True) + " / yr",
                          "note": f"{pct(k['production_mt'] / start - 1, 0, True)} in total", "tone": "up" if cagr >= 0 else "down"})
        share_word = "irrigated" if crop == "Palay" else "yellow corn"
        if region == "ALL":
            cards.append({"key": "share", "label": "Top region", "value": code_name(k["top_region_code"] or ""),
                          "note": f"{pct(k['top_region_share'], 0)} of national output · {pct(k['main_share'], 0)} {share_word} area",
                          "region": k["top_region"]})
        else:
            cards.append({"key": "share", "label": "Share of national output", "value": pct(k["share_of_national"], 1),
                          "note": f"{pct(k['main_share'], 0)} of area is {share_word}"})
    for c in cards:
        c["metric_active"] = (c["key"] == {"production_mt": "production", "yield_mt_per_ha": "yield",
                                           "area_harvested_ha": "area"}.get(metric))
    return response(rows, sql, title=f"{crop} at a glance, {place_name(region)}", cards=cards, year=y1)


# ---------------------------------------------------------------------------- More insights

def _range(year_from, year_to):
    first, _ = year_bounds()
    y0, y1 = clamp_years(year_from, year_to)
    if y0 == y1:
        y0 = max(first, y1 - 1)
    return y0, y1


def insights_harvest_calendar(crop, year_from, year_to):
    y0, y1 = _range(year_from, year_to)
    rows, sql = db.run_sql("insights/harvest_calendar", {"crop": crop, "year_from": y0, "year_to": y1})
    note = "Share of each year's harvest that falls in each quarter."
    if rows:
        first, last = rows[0]["year"], rows[-1]["year"]
        a = {r["period"]: r["share"] for r in rows if r["year"] == first}
        b = {r["period"]: r["share"] for r in rows if r["year"] == last}
        peak = max(a, key=a.get)
        spread = "more evenly across the year" if b.get(peak, 0) < a[peak] else "even more into that quarter"
        note = (f"The {peak} harvest made up {a[peak]:.0%} of {crop.lower()} output in {first} "
                f"and {b.get(peak, 0):.0%} in {last}, so the harvest is now spread {spread}.")
    return response(rows, sql, title=f"{crop} harvest calendar, {y0}–{y1}", insight=note,
                    subtitle="Heatmap of each quarter's share of the year's national harvest.")


def insights_subtype_mix(crop, year_from, year_to):
    y0, y1 = _range(year_from, year_to)
    rows, sql = db.run_sql("insights/subtype_mix", {"crop": crop, "year_from": y0, "year_to": y1})
    note = "Share of national production by subtype."
    top = "Irrigated" if crop == "Palay" else "Yellow"
    part = [r for r in rows if r["crop_subtype"] == top]
    if part:
        note = (f"{top} {crop.lower()} went from {part[0]['production_share']:.0%} of output in {part[0]['year']} "
                f"to {part[-1]['production_share']:.0%} in {part[-1]['year']}. Hover for each subtype's area share and yield.")
    return response(rows, sql, title=f"{crop} subtype mix, {y0}–{y1}", insight=note,
                    subtitle="100% stacked area of national production by subtype.")


def insights_yoy_heatmap(crop, year_from, year_to):
    y0, y1 = _range(year_from, year_to)
    rows, sql = db.run_sql("insights/yoy_heatmap", {"crop": crop, "year_from": y0, "year_to": y1})
    note = "Year-on-year change in regional yield. Red years are shocks that hit many regions at once."
    yearly = {}
    for r in rows:
        yearly.setdefault(r["year"], r["year_avg_yoy"])
    if yearly:
        bad = sorted((v, y) for y, v in yearly.items() if v is not None)[:3]
        note = (f"Red cells are yield drops. The worst years were {', '.join(str(y) for _, y in bad)}, when yields fell "
                "in many regions at once, which points to weather shocks rather than local problems.")
    worst = min(((v, y) for y, v in yearly.items() if v is not None), default=None)
    return response(rows, sql, title=f"{crop} yield shocks by region, {y0}–{y1}", insight=note,
                    worst_year=worst[1] if worst else None, worst_value=worst[0] if worst else None,
                    subtitle="Diverging heatmap of year-on-year change in regional yield.")


def insights_dumbbell(crop, year_from, year_to):
    y0, y1 = _range(year_from, year_to)
    rows, sql = db.run_sql("insights/dumbbell", {"crop": crop, "year_from": y0, "year_to": y1})
    note = "Regional yield at the start and end of the selected range."
    if rows:
        best, worst = rows[-1], rows[0]
        if all(r["gain"] > 0 for r in rows):
            note = (f"Every region improved, but unevenly: {code_name(best['region_code'])} gained {best['gain']:+.2f} t/ha "
                    f"while {code_name(worst['region_code'])} gained {worst['gain']:+.2f} t/ha.")
        else:
            note = (f"{code_name(best['region_code'])} gained the most ({best['gain']:+.2f} t/ha); "
                    f"{code_name(worst['region_code'])} changed {worst['gain']:+.2f} t/ha.")
    return response(rows, sql, title=f"{crop} regional yield, {y0} vs {y1}", insight=note, year_from=y0, year_to=y1,
                    subtitle="Dumbbell of each region's yield in the first and last year of the range.")


def insights_waterfall(crop, year_from, year_to):
    _, y1 = _range(year_from, year_to)
    rows, sql = db.run_sql("insights/waterfall", {"crop": crop, "year": y1})
    note = "How each region added to or subtracted from national production versus the prior year."
    if rows:
        up, down = rows[0], rows[-1]
        total = rows[0]["total_cur"] - rows[0]["total_prev"]
        drop = "fell the most" if down["change_mt"] < 0 else "grew the least"
        note = (f"Output changed {total:+,.0f} t from {y1 - 1} to {y1}. {code_name(up['region_code'])} added the "
                f"most ({up['change_mt']:+,.0f} t) and {code_name(down['region_code'])} {drop} ({down['change_mt']:+,.0f} t).")
    return response(rows, sql, title=f"{crop} production change by region, {y1 - 1}–{y1}", insight=note, year=y1,
                    subtitle="Waterfall from last year's regional total to this year's, one step per region.")


def insights_treemap(crop, year_from, year_to):
    _, y1 = _range(year_from, year_to)
    rows, sql = db.run_sql("insights/treemap", {"crop": crop, "year": y1})
    note = "Production by region and province, colored by island group."
    if rows:
        note = (f"Just {rows[0]['provinces_for_half']} of {rows[0]['provinces']} provinces produce half of all "
                f"{crop.lower()}, led by {rows[0]['province']} ({rows[0]['share']:.1%}). Click a region to zoom in.")
    return response(rows, sql, title=f"{crop} production concentration, {y1}", insight=note, year=y1,
                    subtitle="Treemap of region > province production, colored by island group.")


# ---------------------------------------------------------------------------- meta

def meta() -> dict:
    first, last = year_bounds()
    provinces, _ = db.run_sql("meta/provinces")
    return {"crops": list(config.CROPS), "regions": regions(), "provinces": provinces,
            "first_year": first, "last_year": last, "metrics": config.METRICS, "palette": config.PALETTE}
