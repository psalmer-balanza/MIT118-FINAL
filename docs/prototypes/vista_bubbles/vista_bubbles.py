"""Vista-style bubble chart helper and demo (palay/corn regional bubbles)."""
from pathlib import Path

import duckdb
import plotly.graph_objects as go

HERE = Path(__file__).resolve().parent
DATA = next((c for c in (HERE.parent / "palay_corn_combined.csv",
                         HERE.parent / "combined_dataset" / "palay_corn_combined.csv") if c.exists()),
            HERE.parent / "palay_corn_combined.csv")

RIMS = {"Luzon": "#56B4E9", "Visayas": "#E69F00", "Mindanao": "#CC79A7"}

REGION_BUBBLES_SQL = """
WITH lookup AS (
    SELECT DISTINCT region,
        CASE
            WHEN region LIKE 'BANGSAMORO%' THEN 'BARMM'
            WHEN region LIKE 'CORDILLERA%' THEN 'CAR'
            WHEN region = 'MIMAROPA REGION' THEN 'MIMAROPA'
            WHEN region = 'NEGROS ISLAND REGION' THEN 'NIR'
            ELSE regexp_extract(region, '^REGION ([IVX]+(-A)?)', 1)
        END AS region_code,
        CASE
            WHEN region LIKE 'BANGSAMORO%' OR region LIKE 'REGION IX %' OR region LIKE 'REGION X %'
              OR region LIKE 'REGION XI %' OR region LIKE 'REGION XII %' OR region LIKE 'REGION XIII %'
                THEN 'Mindanao'
            WHEN region = 'NEGROS ISLAND REGION' OR region LIKE 'REGION VI %'
              OR region LIKE 'REGION VII %' OR region LIKE 'REGION VIII %'
                THEN 'Visayas'
            ELSE 'Luzon'
        END AS island_group
    FROM read_csv($path, header = true)
    WHERE geo_level = 'region'
)
SELECT l.region_code, l.island_group, c.region,
       c.area_harvested_ha, c.production_mt, c.yield_mt_per_ha
FROM read_csv($path, header = true) c
JOIN lookup l USING (region)
WHERE c.geo_level = 'region'
  AND c.period_type = 'annual'
  AND c.crop = $crop
  AND c.crop_subtype = 'All'
  AND c.year = $year
  AND c.production_mt IS NOT NULL
ORDER BY c.production_mt DESC
"""


def vista_bubble_trace(x, y, size, rim, name, max_px=70, size_max=None, **kwargs):
    """Scatter trace tagged for vista_bubbles.js; marker colors are fallbacks without the script."""
    size_max = size_max or max(size)
    return go.Scatter(
        x=x, y=y, name=name, mode="markers", meta="vista-bubble",
        marker=dict(
            size=size, sizemode="area", sizeref=2.0 * size_max / (max_px ** 2), sizemin=6,
            color=rim, opacity=0.9,
            gradient=dict(type="radial", color="rgba(0,0,0,0)"),
            line=dict(color=rim, width=1.5),
        ),
        **kwargs,
    )


def region_bubbles(crop="Palay", year=2025):
    df = duckdb.execute(REGION_BUBBLES_SQL, {"path": str(DATA), "crop": crop, "year": year}).df()
    size_max = df.production_mt.max()
    fig = go.Figure()
    for group, rim in RIMS.items():
        d = df[df.island_group == group]
        fig.add_trace(vista_bubble_trace(
            d.area_harvested_ha, d.yield_mt_per_ha, d.production_mt, rim, group, size_max=size_max,
            text=d.region_code, customdata=d[["region", "production_mt"]],
            hovertemplate="<b>%{customdata[0]}</b><br>Area: %{x:,.0f} ha<br>Yield: %{y:.2f} t/ha"
                          "<br>Production: %{customdata[1]:,.0f} t<extra></extra>",
        ))
        fig.add_trace(go.Scatter(
            x=d.area_harvested_ha, y=d.yield_mt_per_ha, text=d.region_code, mode="text",
            textfont=dict(color="#e8eef5", size=11), showlegend=False, hoverinfo="skip",
        ))
    fig.update_layout(
        title=dict(text=f"{crop} {year}: regional area vs yield (bubble = production)", x=0.02),
        paper_bgcolor="#000000", plot_bgcolor="#000000", font=dict(family="Segoe UI, sans-serif", color="#cfd8e3"),
        legend=dict(title="Island group", orientation="h", y=-0.15),
        margin=dict(l=70, r=30, t=60, b=80), height=560,
        xaxis=dict(title="Area harvested (ha)", gridcolor="#1c232c", zeroline=False),
        yaxis=dict(title="Yield (t/ha)", gridcolor="#1c232c", zeroline=False),
    )
    return fig


if __name__ == "__main__":
    js = (HERE / "vista_bubbles.js").read_text(encoding="utf-8")
    for crop in ("Palay", "Corn"):
        html = region_bubbles(crop).to_html(include_plotlyjs="cdn", full_html=True)
        html = html.replace("</body>", f"<script>{js}</script></body>")
        (HERE / f"demo_{crop.lower()}.html").write_text(html, encoding="utf-8")
