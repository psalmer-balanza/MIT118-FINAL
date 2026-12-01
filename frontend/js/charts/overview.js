// Overview tab: five basic charts and the metric cards.
import * as api from '../api.js';
import { state, filterParams, setHighlight } from '../state.js';
import { C, SUBTYPE_COLORS, ISLAND_COLORS, UNITS, VALUE_FORMATS, layout, plot, empty, loading, titleFont } from '../palette.js';
import { fill, showError } from '../sqlPreview.js';
import * as kpi from '../kpiCards.js';

const KEYS = ['trend', 'region_bar', 'island_donut', 'yield_hist', 'quarter_box'];
let last = {};

export async function render() {
  const params = filterParams();
  KEYS.forEach(k => loading(`${k}-graph`));
  const tasks = [
    api.get('overview/kpis', params, { key: 'ov-kpis' }).then(drawCards),
    ...KEYS.map(k => api.get(`overview/${k}`, params, { key: `ov-${k}` }).then(resp => {
      last[k] = resp;
      fill(k, resp);
      DRAW[k](resp);
    }).catch(err => { if (!api.isAbort(err)) { showError(k, err); console.error(err); } })),
  ];
  await Promise.allSettled(tasks);
}

// Cross-filter: re-style the region bar without a new request.
export function highlight() {
  if (last.region_bar) DRAW.region_bar(last.region_bar);
}

function drawCards(resp) {
  kpi.render('kpi-overview', resp.meta.cards || [], {
    onClick: card => setHighlight({ region: card.region, source: 'kpi' }),
  });
}

const selectedRegion = () => state.highlight.region || (state.region !== 'ALL' ? state.region : null);

const DRAW = {
  trend(resp) {
    const rows = resp.rows, m = resp.meta;
    if (!rows.length) return empty('trend-graph');
    const metric = m.metric, unit = UNITS[metric], vf = VALUE_FORMATS[metric];
    const name = m.metric_label.split(' (')[0];
    const yrs = rows.map(r => r.year);
    const traces = [
      { x: yrs, y: rows.map(r => r.trend), name: 'Linear trend', mode: 'lines', type: 'scatter',
        line: { color: C.neutral, width: 1.5, dash: 'dash' }, hovertemplate: `Trend: %{y:${vf}}${unit}<extra></extra>` },
      { x: yrs, y: rows.map(r => r.moving_avg_5y), name: '5-year moving average', mode: 'lines', type: 'scatter',
        line: { color: C.orange, width: 2 }, hovertemplate: `5-yr avg: %{y:${vf}}${unit}<extra></extra>` },
      { x: yrs, y: rows.map(r => r.value), name, mode: 'lines+markers', type: 'scatter',
        line: { color: C.blue, width: 2 }, marker: { size: 6, color: C.blue, line: { color: '#fff', width: 1 } },
        customdata: rows.map(r => [r.yoy_change ?? 0]),
        hovertemplate: `${name}: %{y:${vf}}${unit}<br>Change vs prior year: %{customdata[0]:+.1%}<extra></extra>` },
    ];
    const low = rows.filter(r => r.below_threshold);
    if (low.length) {
      traces.push({ x: low.map(r => r.year), y: low.map(r => r.value), name: 'Below 95% of 5-yr average', mode: 'markers',
        type: 'scatter', marker: { symbol: 'triangle-down', size: 11, color: C.red, line: { color: '#fff', width: 1 } },
        customdata: low.map(r => [r.value / r.moving_avg_5y - 1]),
        hovertemplate: 'Shortfall: %{customdata[0]:+.1%} vs 5-yr average<extra></extra>' });
    }
    const peak = rows.reduce((a, b) => (b.value > a.value ? b : a));
    const slope = rows[0].slope_per_year, r2 = rows[0].r2;
    const fmt = v => (metric === 'yield_mt_per_ha' ? v.toFixed(2) : Math.round(v).toLocaleString('en-US'));
    const stats = slope != null ? `Trend ${slope >= 0 ? '+' : ''}${fmt(slope)}${unit} per year · R² ${r2.toFixed(2)}` : 'Not enough years for a trend';
    plot('trend-graph', traces, layout(380, {
      hovermode: 'x unified',
      xaxis: { showspikes: true, spikemode: 'across', spikethickness: 1, spikecolor: C.axis, spikedash: 'solid' },
      yaxis: { title: { text: m.metric_label, font: titleFont }, rangemode: 'tozero' },
      annotations: [
        { x: peak.year, y: peak.value, text: `Peak ${peak.year}`, showarrow: true, arrowhead: 0, ax: 0, ay: -22,
          font: { size: 11, color: C.ink2 }, arrowcolor: C.ink2 },
        { xref: 'paper', yref: 'paper', x: 0.01, y: 0.98, xanchor: 'left', yanchor: 'top', showarrow: false, align: 'left',
          bgcolor: 'rgba(255,255,255,0.85)', bordercolor: C.grid, borderwidth: 1,
          text: `${m.place.replace(/^the /, '').replace(/^./, c => c.toUpperCase())}<br>${stats}`,
          font: { size: 11, color: C.ink2 } },
      ],
    }));
  },

  region_bar(resp) {
    const rows = resp.rows;
    if (!rows.length) return empty('region_bar-graph');
    const sel = selectedRegion();
    const order = [...new Set(rows.map(r => r.region_code))];
    const subtypes = [...new Set(rows.map(r => r.crop_subtype))].sort();
    const traces = subtypes.map(st => {
      const part = rows.filter(r => r.crop_subtype === st);
      return {
        type: 'bar', x: part.map(r => r.region_code), y: part.map(r => r.production_mt), name: st,
        marker: { color: SUBTYPE_COLORS[st] || C.blue, opacity: part.map(r => (sel && r.region !== sel ? 0.3 : 1)),
                  line: { color: '#fff', width: 1 }, cornerradius: 3 },
        customdata: part.map(r => [r.region, r.share_of_subtype, pctChange(r.change)]),
        hovertemplate: `<b>%{customdata[0]}</b><br>${st}: %{y:,.0f} t<br>Share of national ${st.toLowerCase()}: %{customdata[1]:.1%}` +
          `<br>Change ${resp.meta.base_year}–${resp.meta.year}: %{customdata[2]}<br><i>Click to highlight this region</i><extra></extra>`,
      };
    });
    const el = plot('region_bar-graph', traces, layout(340, {
      barmode: 'group', bargap: 0.25, bargroupgap: 0.08,
      xaxis: { categoryorder: 'array', categoryarray: order },
      yaxis: { title: { text: 'Production (metric tons)', font: titleFont } },
      annotations: [{ xref: 'paper', yref: 'paper', x: 0.99, y: 0.98, xanchor: 'right', yanchor: 'top', showarrow: false,
        text: `Median region total: ${Math.round(resp.meta.median_region_total).toLocaleString('en-US')} t`,
        font: { size: 11, color: C.ink2 }, bgcolor: 'rgba(255,255,255,0.85)' }],
    }));
    bindClick(el, pt => {
      const region = pt.customdata[0];
      setHighlight(state.highlight.region === region ? {} : { region, source: 'region_bar' });
    });
  },

  island_donut(resp) {
    const rows = resp.rows;
    if (!rows.length) return empty('island_donut-graph');
    plot('island_donut-graph', [{
      type: 'pie', labels: rows.map(r => r.island_group), values: rows.map(r => r.production_mt), hole: 0.62, sort: false,
      direction: 'clockwise', marker: { colors: rows.map(r => ISLAND_COLORS[r.island_group]), line: { color: '#fff', width: 2 } },
      textinfo: 'label+percent', textposition: 'outside', automargin: true, textfont: { size: 12, color: C.ink },
      customdata: rows.map(r => [pctChange(r.change), r.regions]),
      hovertemplate: `<b>%{label}</b><br>%{value:,.0f} t (%{percent})<br>Change ${resp.meta.base_year}–${resp.meta.year}: %{customdata[0]}` +
        '<br>Regions reporting: %{customdata[1]}<extra></extra>',
    }], layout(340, {
      legend: { orientation: 'h', y: -0.05, yanchor: 'top', x: 0.5, xanchor: 'center' },
      margin: { l: 24, r: 24, t: 24, b: 24 },
      annotations: [{ text: `<b>${(resp.meta.total / 1e6).toFixed(2)}M t</b><br><span style="font-size:11px;color:${C.ink2}">${resp.meta.period_label} total</span>`,
        showarrow: false, x: 0.5, y: 0.5, font: { size: 16, color: C.ink } }],
    }));
  },

  yield_hist(resp) {
    const rows = resp.rows;
    if (!rows.length) return empty('yield_hist-graph');
    const bw = resp.meta.bin_width, r0 = rows[0];
    const { mean_yield: mean, median_yield: median, sd_yield: sd, provinces: n } = r0;
    const top = Math.max(...rows.map(r => r.provinces_in_bin));
    const shapes = [
      { type: 'line', x0: mean, x1: mean, yref: 'paper', y0: 0, y1: 1, line: { color: C.ink, width: 1.5, dash: 'dash' } },
      { type: 'line', x0: median, x1: median, yref: 'paper', y0: 0, y1: 1, line: { color: C.orange, width: 2, dash: 'dot' } },
    ];
    if (sd != null) shapes.unshift({ type: 'rect', x0: mean - sd, x1: mean + sd, yref: 'paper', y0: 0, y1: 1,
      fillcolor: C.blue, opacity: 0.07, line: { width: 0 }, layer: 'below' });
    plot('yield_hist-graph', [{
      type: 'bar', x: rows.map(r => r.bin_start + bw / 2), y: rows.map(r => r.provinces_in_bin), width: bw * 0.92,
      name: 'Provinces', marker: { color: C.blue, cornerradius: 3 },
      customdata: rows.map(r => [r.bin_start, r.bin_end, r.province_list]),
      hovertemplate: '<b>%{customdata[0]:.2f}–%{customdata[1]:.2f} t/ha</b><br>%{y} province(s)' +
        '<br><span style="font-size:11px">%{customdata[2]}</span><extra></extra>',
    }], layout(340, {
      legend: false, shapes,
      xaxis: { title: { text: 'Yield (t/ha)', font: titleFont } },
      yaxis: { title: { text: 'Provinces', font: titleFont }, range: [0, top * 1.45], dtick: Math.max(1, Math.round(top / 5)) },
      annotations: [{ xref: 'paper', yref: 'paper', x: 0.99, y: 0.99, xanchor: 'right', yanchor: 'top', showarrow: false,
        align: 'right', font: { size: 11, color: C.ink2 }, bgcolor: 'rgba(255,255,255,0.85)',
        text: `n = ${n} provinces<br>Mean ${mean.toFixed(2)} t/ha (dashed)<br>Median ${median.toFixed(2)} t/ha (dotted)` +
          (sd != null ? `<br>Shaded band: ±1 SD (${sd.toFixed(2)})` : '') }],
    }));
  },

  quarter_box(resp) {
    const rows = resp.rows;
    if (!rows.length) return empty('quarter_box-graph');
    const traces = [
      { type: 'box', x: rows.map(r => r.period), q1: rows.map(r => r.q1), median: rows.map(r => r.median),
        q3: rows.map(r => r.q3), mean: rows.map(r => r.mean), lowerfence: rows.map(r => r.lower_fence),
        upperfence: rows.map(r => r.upper_fence), boxmean: true, name: 'Provincial yield',
        fillcolor: 'rgba(37,125,224,0.18)', line: { color: C.blue, width: 2 }, whiskerwidth: 0.4, hoverinfo: 'skip' },
      { type: 'scatter', x: rows.map(r => r.period), y: rows.map(r => r.median), mode: 'markers',
        marker: { size: 40, opacity: 0, color: C.blue }, showlegend: false,
        customdata: rows.map(r => [r.q1, r.median, r.q3, r.mean, r.lower_fence, r.upper_fence, r.provinces]),
        hovertemplate: '<b>%{x}</b> · %{customdata[6]} provinces<br>Median %{customdata[1]:.2f} t/ha<br>Mean %{customdata[3]:.2f} t/ha' +
          '<br>IQR %{customdata[0]:.2f}–%{customdata[2]:.2f}<br>Whiskers %{customdata[4]:.2f}–%{customdata[5]:.2f}<extra></extra>' },
    ];
    const xs = [], ys = [], names = [];
    rows.forEach(r => r.outliers.forEach((v, i) => { xs.push(r.period); ys.push(v); names.push(r.outlier_names[i]); }));
    if (xs.length) traces.push({ type: 'scatter', x: xs, y: ys, mode: 'markers', name: 'Outlier province',
      marker: { symbol: 'circle-open', size: 8, color: C.red, line: { width: 2 } }, text: names,
      hovertemplate: '<b>%{text}</b><br>%{x}: %{y:.2f} t/ha<extra></extra>' });
    const overall = rows[0].overall_mean;
    traces.push({ type: 'scatter', x: [null], y: [null], mode: 'lines', name: `Mean ${overall.toFixed(2)} t/ha`,
      line: { color: C.orange, width: 1.5, dash: 'dot' }, hoverinfo: 'skip' });
    plot('quarter_box-graph', traces, layout(340, {
      shapes: [{ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: overall, y1: overall, line: { color: C.orange, width: 1.5, dash: 'dot' } }],
      xaxis: { categoryorder: 'array', categoryarray: ['Q1', 'Q2', 'Q3', 'Q4'] },
      yaxis: { title: { text: 'Yield (t/ha)', font: titleFont }, rangemode: 'tozero' },
    }));
  },
};

export function bindClick(el, fn) {
  if (!el || el.__clickBound) return;
  el.__clickBound = true;
  el.on('plotly_click', ev => {
    const pt = ev.points && ev.points[0];
    if (pt && pt.customdata) fn(pt);
  });
}

function pctChange(v) {
  return v == null ? 'n/a' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;
}

export const regionFromCode = code => (state.meta.regions.find(r => r.region_code === code) || {}).region;
