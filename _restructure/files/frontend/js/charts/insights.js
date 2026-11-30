// More-insights tab: six advanced charts.
import * as api from '../api.js';
import { state, filterParams, setHighlight } from '../state.js';
import { C, SUBTYPE_COLORS, ISLAND_COLORS, BLUE_RAMP, DIVERGING, FONT, layout, plot, empty, loading, titleFont } from '../palette.js';
import { fill, showError } from '../sqlPreview.js';
import { bindClick } from './overview.js';

const KEYS = ['harvest_calendar', 'subtype_mix', 'yoy_heatmap', 'dumbbell', 'waterfall', 'treemap'];
const last = {};

export async function render() {
  const params = filterParams();
  KEYS.forEach(k => loading(`${k}-graph`));
  await Promise.allSettled(KEYS.map(k => api.get(`insights/${k}`, params, { key: `in-${k}` }).then(resp => {
    last[k] = resp;
    fill(k, resp);
    DRAW[k](resp);
  }).catch(err => { if (!api.isAbort(err)) { showError(k, err); console.error(err); } })));
}

export function highlight() {
  ['yoy_heatmap', 'dumbbell', 'waterfall', 'treemap'].forEach(k => { if (last[k]) DRAW[k](last[k]); });
}

const selectedRegion = () => state.highlight.region || (state.region !== 'ALL' ? state.region : null);
const toggleRegion = (region, source) =>
  setHighlight(state.highlight.region === region && !state.highlight.province ? {} : { region, source });

function pivot(rows, rowKey, colKey, valKey) {
  const rowsK = [...new Set(rows.map(r => r[rowKey]))];
  const colsK = [...new Set(rows.map(r => r[colKey]))].sort((a, b) => a - b);
  const idx = new Map(rows.map(r => [`${r[rowKey]}|${r[colKey]}`, r[valKey]]));
  return { rowsK, colsK, z: rowsK.map(rk => colsK.map(ck => idx.get(`${rk}|${ck}`) ?? null)) };
}

const DRAW = {
  harvest_calendar(resp) {
    const rows = resp.rows;
    if (!rows.length) return empty('harvest_calendar-graph');
    const order = ['Q4', 'Q3', 'Q2', 'Q1'];
    const share = pivot(rows, 'period', 'year', 'share');
    const prod = pivot(rows, 'period', 'year', 'production_mt');
    const reorder = p => order.map(q => p.z[p.rowsK.indexOf(q)]);
    plot('harvest_calendar-graph', [{
      type: 'heatmap', x: share.colsK, y: order, z: reorder(share).map(r => r.map(v => (v == null ? null : v * 100))),
      customdata: reorder(prod), colorscale: BLUE_RAMP, zmin: 0, zmax: 50, xgap: 1, ygap: 2,
      colorbar: { title: { text: "Share of the year's harvest", side: 'top', font: titleFont }, ticksuffix: '%',
        orientation: 'h', y: -0.12, yanchor: 'top', thickness: 10, len: 0.6, outlinewidth: 0, tickfont: { size: 10, color: C.ink2 } },
      hovertemplate: "<b>%{y} %{x}</b><br>%{z:.1f}% of the year's harvest<br>%{customdata:,.0f} t<extra></extra>",
    }], layout(360, { legend: false, xaxis: { dtick: 5 }, yaxis: { showgrid: false } }));
  },

  subtype_mix(resp) {
    const rows = resp.rows;
    if (!rows.length) return empty('subtype_mix-graph');
    const subtypes = [...new Set(rows.map(r => r.crop_subtype))].sort();
    plot('subtype_mix-graph', subtypes.map(st => {
      const part = rows.filter(r => r.crop_subtype === st);
      const color = SUBTYPE_COLORS[st] || C.blue;
      return { type: 'scatter', x: part.map(r => r.year), y: part.map(r => r.production_share * 100), name: st,
        mode: 'lines', stackgroup: 'mix', line: { color, width: 1.5 }, fillcolor: color,
        customdata: part.map(r => [r.production_mt, r.area_share, r.yield_mt_per_ha]),
        hovertemplate: `${st}: %{y:.1f}% of output (%{customdata[0]:,.0f} t)<br>%{customdata[1]:.1%} of harvested area · ` +
          'yield %{customdata[2]:.2f} t/ha<extra></extra>' };
    }), layout(360, { hovermode: 'x unified',
      yaxis: { range: [0, 100], ticksuffix: '%', title: { text: 'Share of production', font: titleFont } } }));
  },

  yoy_heatmap(resp) {
    const rows = resp.rows;
    if (!rows.length) return empty('yoy_heatmap-graph');
    const sel = selectedRegion();
    const p = pivot(rows, 'region_code', 'year', 'yoy');
    const names = Object.fromEntries(rows.map(r => [r.region_code, r.region]));
    const shapes = [];
    if (sel) {
      const code = (rows.find(r => r.region === sel) || {}).region_code;
      const i = p.rowsK.indexOf(code);
      if (i >= 0) shapes.push({ type: 'rect', xref: 'paper', x0: 0, x1: 1, y0: i - 0.5, y1: i + 0.5,
        line: { color: C.ink, width: 2 }, fillcolor: 'rgba(0,0,0,0)' });
    }
    const el = plot('yoy_heatmap-graph', [{
      type: 'heatmap', x: p.colsK, y: p.rowsK, z: p.z.map(r => r.map(v => (v == null ? null : v * 100))),
      customdata: p.rowsK.map(rk => p.colsK.map(() => names[rk])), colorscale: DIVERGING, zmid: 0, zmin: -20, zmax: 20,
      xgap: 1, ygap: 1, hoverongaps: false,
      colorbar: { title: { text: 'Yield vs prior year', side: 'top', font: titleFont }, ticksuffix: '%', orientation: 'h',
        y: -0.08, yanchor: 'top', thickness: 10, len: 0.6, outlinewidth: 0, tickfont: { size: 10, color: C.ink2 } },
      hovertemplate: '<b>%{customdata}</b><br>%{x}: %{z:+.1f}% yield vs prior year<br><i>Click to highlight this region</i><extra></extra>',
    }], layout(500, {
      legend: false, margin: { l: 8, r: 12, t: 28, b: 8 }, shapes,
      xaxis: { dtick: 5 }, yaxis: { showgrid: false, autorange: 'reversed', tickfont: { size: 10, color: C.ink2 } },
      annotations: resp.meta.worst_year ? [{ x: resp.meta.worst_year, y: 1, yref: 'paper', yanchor: 'bottom', showarrow: false,
        text: `Worst year ${resp.meta.worst_year}: ${(resp.meta.worst_value * 100).toFixed(0)}%`, font: { size: 10, color: C.ink } }] : [],
    }));
    bindClick(el, pt => toggleRegion(pt.customdata, 'yoy_heatmap'));
  },

  dumbbell(resp) {
    const rows = resp.rows;
    if (!rows.length) return empty('dumbbell-graph');
    const { year_from: y0, year_to: y1 } = resp.meta;
    const sel = selectedRegion();
    const xs = [], ys = [];
    rows.forEach(r => { xs.push(r.yield_start, r.yield_end, null); ys.push(r.region_code, r.region_code, null); });
    const hover = rows.map(r => [r.region, r.yield_start, r.yield_end, r.gain, r.gain_pct]);
    const tpl = `<b>%{customdata[0]}</b><br>${y0}: %{customdata[1]:.2f} t/ha<br>${y1}: %{customdata[2]:.2f} t/ha` +
      '<br>Gain %{customdata[3]:+.2f} t/ha (%{customdata[4]:+.0%})<extra></extra>';
    const op = rows.map(r => (sel && r.region !== sel ? 0.3 : 1));
    const nat = rows[0].national_end;
    const el = plot('dumbbell-graph', [
      { type: 'scatter', x: xs, y: ys, mode: 'lines', line: { color: '#c4cad4', width: 3 }, hoverinfo: 'skip', showlegend: false },
      { type: 'scatter', x: rows.map(r => r.yield_start), y: rows.map(r => r.region_code), mode: 'markers', name: String(y0),
        marker: { size: 10, color: C.neutral, opacity: op, line: { color: '#fff', width: 1.5 } }, customdata: hover, hovertemplate: tpl },
      { type: 'scatter', x: rows.map(r => r.yield_end), y: rows.map(r => r.region_code), mode: 'markers', name: String(y1),
        marker: { size: 11, color: C.blue, opacity: op, line: { color: sel ? rows.map(r => (r.region === sel ? C.ink : '#fff')) : '#fff', width: 1.5 } },
        customdata: hover, hovertemplate: tpl },
    ], layout(460, {
      shapes: nat != null ? [{ type: 'line', x0: nat, x1: nat, yref: 'paper', y0: 0, y1: 1, line: { color: C.ink2, width: 1, dash: 'dash' } }] : [],
      annotations: nat != null ? [{ x: nat, y: 1, yref: 'paper', yanchor: 'bottom', showarrow: false, xanchor: 'left', xshift: 4,
        text: `National ${y1}: ${nat.toFixed(2)}`, font: { size: 11, color: C.ink2 } }] : [],
      xaxis: { title: { text: 'Yield (t/ha)', font: titleFont }, showgrid: true, gridcolor: C.grid },
      yaxis: { showgrid: false, categoryorder: 'array', categoryarray: rows.map(r => r.region_code) },
    }));
    bindClick(el, pt => toggleRegion(pt.customdata[0], 'dumbbell'));
  },

  waterfall(resp) {
    const rows = resp.rows;
    if (!rows.length) return empty('waterfall-graph');
    const year = resp.meta.year, sel = selectedRegion();
    const prev = rows[0].total_prev, cur = rows[0].total_cur;
    const x = [String(year - 1), ...rows.map(r => r.region_code), String(year)];
    const y = [prev, ...rows.map(r => r.change_mt), cur];
    const measure = ['absolute', ...rows.map(() => 'relative'), 'total'];
    const names = [`Sum of regions, ${year - 1}`, ...rows.map(r => r.region), `Sum of regions, ${year}`];
    let run = prev, lo = Math.min(prev, cur), hi = Math.max(prev, cur);
    rows.forEach(r => { run += r.change_mt; lo = Math.min(lo, run); hi = Math.max(hi, run); });
    const pad = Math.max((hi - lo) * 0.25, hi * 0.005);
    const selIdx = sel ? rows.findIndex(r => r.region === sel) : -1;
    const el = plot('waterfall-graph', [{
      type: 'waterfall', x, y, measure,
      increasing: { marker: { color: C.blue } }, decreasing: { marker: { color: C.red } }, totals: { marker: { color: C.neutral } },
      connector: { line: { color: '#c4cad4', width: 1 } },
      text: y.map((v, i) => (measure[i] !== 'relative' ? `${(v / 1e6).toFixed(2)}M` : '')),
      textposition: 'outside', textfont: { size: 11, color: C.ink },
      customdata: names,
      hovertext: y.map((v, i) => `<b>${names[i]}</b><br>${measure[i] === 'relative' ? (v >= 0 ? '+' : '') : ''}${Math.round(v).toLocaleString('en-US')} t`),
      hoverinfo: 'text',
    }], layout(360, {
      legend: false,
      shapes: selIdx >= 0 ? [{ type: 'rect', x0: selIdx + 0.5, x1: selIdx + 1.5, yref: 'paper', y0: 0, y1: 1,
        fillcolor: 'rgba(242,166,0,0.15)', line: { width: 0 }, layer: 'below' }] : [],
      yaxis: { range: [lo - pad * 3, hi + pad], title: { text: 'Production (metric tons)', font: titleFont } },
      xaxis: { tickfont: { size: 10, color: C.ink2 } },
    }));
    bindClick(el, pt => { const r = rows[pt.pointNumber - 1]; if (r) toggleRegion(r.region, 'waterfall'); });
  },

  treemap(resp) {
    const rows = resp.rows;
    if (!rows.length) return empty('treemap-graph');
    const sel = selectedRegion(), selProv = state.highlight.province;
    const regions = [];
    const byRegion = new Map();
    rows.forEach(r => {
      if (!byRegion.has(r.region)) { byRegion.set(r.region, { ...r, production_mt: 0, share: 0 }); regions.push(byRegion.get(r.region)); }
      const g = byRegion.get(r.region); g.production_mt += r.production_mt; g.share += r.share;
    });
    const total = rows.reduce((s, r) => s + r.production_mt, 0);
    const colorOf = (island, region, province) => {
      const base = ISLAND_COLORS[island];
      if (!sel && !selProv) return base;
      const hit = selProv ? province === selProv : region === sel;
      return hit ? base : `${base}55`;
    };
    plot('treemap-graph', [{
      type: 'treemap', branchvalues: 'total', maxdepth: 3,
      ids: ['root', ...regions.map(r => r.region), ...rows.map(r => `${r.region}|${r.province}`)],
      labels: ['Philippines', ...regions.map(r => r.region_code), ...rows.map(r => r.province)],
      parents: ['', ...regions.map(() => 'root'), ...rows.map(r => r.region)],
      values: [total, ...regions.map(r => r.production_mt), ...rows.map(r => r.production_mt)],
      marker: { colors: ['#ffffff', ...regions.map(r => colorOf(r.island_group, r.region, null)),
        ...rows.map(r => colorOf(r.island_group, r.region, r.province))], line: { color: '#fff', width: 1.5 } },
      customdata: ['All provinces', ...regions.map(r => `${(r.share * 100).toFixed(1)}% of national output`),
        ...rows.map(r => `${(r.share * 100).toFixed(1)}% of national output<br>Rank #${r.rank} · yield ${r.yield_mt_per_ha?.toFixed(2) ?? 'n/a'} t/ha`)],
      textfont: { family: FONT, color: '#ffffff' }, texttemplate: '<b>%{label}</b><br>%{percentRoot:.1%}',
      hovertemplate: '<b>%{label}</b><br>%{value:,.0f} t<br>%{customdata}<extra></extra>',
      root: { color: '#ffffff' }, pathbar: { visible: true, textfont: { family: FONT, size: 11 } },
    }], layout(420, { legend: false, margin: { l: 4, r: 4, t: 28, b: 4 } }));
  },
};
