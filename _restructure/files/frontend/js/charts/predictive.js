// Predictive tab: decision surface, ROC / PR / lift / cost, errors by region, province timeline, outlook,
// statsmodels coefficients. Clicking a point or bar cross-filters the other views through state.highlight.
import * as api from '../api.js';
import { state, predictiveParams, setHighlight } from '../state.js';
import { C, layout, plot, empty, loading, titleFont, codeName } from '../palette.js';
import { fill, showError, setText } from '../sqlPreview.js';
import * as kpi from '../kpiCards.js';
import { bindClick } from './overview.js';

const OUTCOME = {
  TN: { name: 'Correct: no shortfall', color: '#9aa1ab', symbol: 'circle', size: 7 },
  TP: { name: 'Correct: shortfall caught', color: C.blue, symbol: 'circle', size: 9 },
  FP: { name: 'False alarm', color: C.yellow, symbol: 'triangle-up', size: 11 },
  FN: { name: 'Missed shortfall', color: C.red, symbol: 'x', size: 11 },
  Outlook: { name: 'Open year (no outcome yet)', color: C.ink, symbol: 'star', size: 11 },
};
const last = {};
let whatifPoint = null;

const hRegion = () => state.highlight.region || (state.region !== 'ALL' ? state.region : null);

function selectionParams() {
  const h = state.highlight;
  return { region: h.region || (state.region !== 'ALL' ? state.region : null), province: h.province, year: h.year };
}

async function load(key, path, params, draw) {
  loading(`${key}-graph`);
  try {
    const resp = await api.get(path, params, { key: `pr-${key}` });
    last[key] = resp;
    fill(key, resp);
    draw(resp);
    return resp;
  } catch (err) {
    if (!api.isAbort(err)) { showError(key, err); console.error(err); }
    return null;
  }
}

export async function render() {
  const p = predictiveParams();
  const sel = selectionParams();
  const results = await Promise.all([
    load('surface', 'predictive/surface', { ...p, projection: state.predictive.projection }, drawSurface),
    load('roc', 'predictive/roc', p, drawRoc),
    load('pr', 'predictive/pr', p, drawPr),
    load('lift', 'predictive/lift', p, drawLift),
    load('cost', 'predictive/cost', p, drawCost),
    load('region_errors', 'predictive/region_errors', { ...p, region: hRegion() }, drawErrors),
    load('timeline', 'predictive/timeline', { ...p, ...sel }, drawTimeline),
    load('outlook', 'predictive/outlook', p, drawOutlook),
    load('coefficients', 'predictive/coefficients', p, drawCoefficients),
  ]);
  kpi.render('kpi-predictive', kpi.collect(results, ['auc', 'recall', 'precision', 'cost', 'outlook']));
  const s = results[0] && results[0].meta;
  if (s) {
    document.getElementById('pred-years-note').textContent =
      `Evaluation years ${s.year_from}–${s.year_to}` + (s.capped ? ` (the sidebar range is capped to the last ${s.max_span} years)` : '') +
      `, taken from the sidebar year range (test years start in ${s.first_test_year}).`;
  }
}

// Cross-filter update: only the views that depend on the highlighted province or region.
export async function highlight() {
  const p = predictiveParams();
  if (last.surface) drawSurface(last.surface);
  if (last.outlook) drawOutlook(last.outlook);
  if (last.roc) drawRoc(last.roc);
  if (last.pr) drawPr(last.pr);
  if (last.cost) drawCost(last.cost);
  await Promise.all([
    load('region_errors', 'predictive/region_errors', { ...p, region: hRegion() }, drawErrors),
    load('timeline', 'predictive/timeline', { ...p, ...selectionParams() }, drawTimeline),
  ]);
}

export function showWhatIf(point) {
  whatifPoint = point;
  if (last.surface) drawSurface(last.surface);
}

// ------------------------------------------------------------------------------------------- surface
function surfaceScale(t) {
  t = Math.min(Math.max(t, 0.02), 0.98);
  return [[0, '#bcd6f6'], [t * 0.6, '#dbe8fa'], [t, '#f3f3f3'], [t + (1 - t) * 0.4, '#fbdccf'], [1, '#f6b8a1']];
}

function drawSurface(resp) {
  const pts = resp.rows, m = resp.meta;
  if (!pts.length) return empty('surface-graph');
  const { gx, gy, z, threshold: t, margin } = m;
  const region = hRegion(), sel = state.highlight;
  const traces = [{
    type: 'contour', x: gx, y: gy, z, zmin: 0, zmax: 1, colorscale: surfaceScale(t), showscale: true, showlegend: false,
    contours: { coloring: 'fill', start: 0, end: 1, size: 0.1, showlines: false }, line: { width: 0 },
    colorbar: { title: { text: 'Risk', side: 'right', font: titleFont }, thickness: 10, len: 0.75, tickformat: '.0%',
      tickfont: { size: 10, color: C.ink2 }, outlinewidth: 0 },
    hovertemplate: 'Model risk here: %{z:.0%}<extra></extra>', name: 'Risk surface',
  }];
  [[Math.max(t - margin, 0.005), 'dot', 1.2, false], [t, 'solid', 2.2, true], [Math.min(t + margin, 0.995), 'dot', 1.2, false]]
    .forEach(([level, dash, width, main]) => traces.push({
      type: 'contour', x: gx, y: gy, z, showscale: false, hoverinfo: 'skip', showlegend: false,
      contours: { coloring: 'none', start: level, end: level, size: 1, showlabels: main, labelfont: { size: 10, color: C.ink } },
      line: { color: main ? C.ink : C.ink2, width, dash },
    }));
  const errors = pts.filter(p => p.outcome === 'FP' || p.outcome === 'FN');
  if (errors.length >= 8) traces.push({
    type: 'histogram2dcontour', x: errors.map(p => p.x), y: errors.map(p => p.y), ncontours: 4, showscale: false,
    hoverinfo: 'skip', contours: { coloring: 'none' }, line: { color: C.red, width: 1, dash: 'dash' },
    name: 'Error clusters (density)', showlegend: true,
  });
  for (const [outcome, st] of Object.entries(OUTCOME)) {
    const part = pts.filter(p => p.outcome === outcome);
    if (!part.length) continue;
    const opacity = part.map(p => (region && p.region !== region ? 0.15
      : (Math.abs(p.score - t) < margin && outcome === 'TN' ? 0.55 : 0.95)));
    traces.push({
      type: 'scatter', x: part.map(p => p.x), y: part.map(p => p.y), mode: 'markers', name: st.name,
      marker: { symbol: st.symbol, size: st.size, color: st.color, opacity,
        line: { color: outcome === 'FN' ? st.color : '#fff', width: outcome === 'FN' ? 2 : 1 } },
      customdata: part.map(p => [p.region_code, p.province, p.year, p.score, p.yield_anom, p.region, st.name]),
      hovertemplate: '<b>%{customdata[1]}</b>, %{customdata[2]}<br>Region %{customdata[0]}<br>Predicted risk: %{customdata[3]:.0%}' +
        '<br>Actual yield vs 3-yr avg: %{customdata[4]:+.1%}<br>%{customdata[6]}<br><i>Click to trace this province</i><extra></extra>',
    });
  }
  if (sel.province) {
    const track = pts.filter(p => p.province === sel.province && (!sel.region || p.region === sel.region)).sort((a, b) => a.year - b.year);
    if (track.length) {
      traces.push({ type: 'scatter', x: track.map(p => p.x), y: track.map(p => p.y), mode: 'lines', hoverinfo: 'skip',
        line: { color: C.ink, width: 1, dash: 'dot' }, name: `${sel.province} across years` });
      const cur = track.filter(p => p.year === sel.year);
      if (cur.length) traces.push({ type: 'scatter', x: cur.map(p => p.x), y: cur.map(p => p.y), mode: 'markers', hoverinfo: 'skip',
        showlegend: false, marker: { size: 22, color: 'rgba(0,0,0,0)', line: { color: C.ink, width: 2.5 } } });
    }
  }
  if (whatifPoint && m.projection === 'pca') {
    traces.push({ type: 'scatter', x: [whatifPoint.base.x, whatifPoint.scenario.x], y: [whatifPoint.base.y, whatifPoint.scenario.y],
      mode: 'lines+markers', name: 'What-if move', line: { color: C.aqua, width: 2.5 },
      marker: { size: [9, 15], symbol: ['circle-open', 'diamond'], color: C.aqua, line: { color: C.ink, width: 1 } },
      hovertemplate: ['Observed inputs: %{text}', 'What-if inputs: %{text}'].map(s => s + '<extra></extra>'),
      text: [`${(whatifPoint.base.score * 100).toFixed(0)}% risk`, `${(whatifPoint.scenario.score * 100).toFixed(0)}% risk`] });
  }
  const el = plot('surface-graph', traces, layout(540, {
    clickmode: 'event', margin: { t: 12, b: 8 },
    legend: { y: -0.14, yanchor: 'top', x: 0, orientation: 'h' },
    xaxis: { title: { text: m.labels[0], font: titleFont }, zeroline: false, range: [gx[0], gx[gx.length - 1]] },
    yaxis: { title: { text: m.labels[1], font: titleFont }, range: [gy[0], gy[gy.length - 1]] },
  }));
  bindClick(el, pt => {
    const cd = pt.customdata;
    if (!Array.isArray(cd) || cd.length < 6) return;
    setHighlight({ region: cd[5], province: cd[1], year: +cd[2], source: 'surface' });
  });
  document.getElementById('surface-rows').textContent = `${pts.length} points · ${m.surface_cells} surface cells`;
}

// ------------------------------------------------------------------------------------------- diagnostics
function thresholdMarker(rows, t, xcol, ycol, selected = false) {
  const row = rows.reduce((a, b) => (Math.abs(b.threshold - t) < Math.abs(a.threshold - t) ? b : a));
  if (row[xcol] == null || row[ycol] == null) return null;
  return {
    type: 'scatter', x: [row[xcol]], y: [row[ycol]], mode: 'markers',
    marker: { size: selected ? 12 : 13, color: selected ? C.ink : C.orange, symbol: selected ? 'diamond-open' : 'circle',
      line: { color: selected ? C.ink : '#fff', width: 2 } },
    name: selected ? "Selected point's score" : `Threshold ${row.threshold.toFixed(2)}`,
    hovertemplate: `Threshold ${row.threshold.toFixed(2)}<br>${row.tp} caught · ${row.fp} false alarms<br>${row.fn} missed · ` +
      `${row.tn} correct all-clear<extra></extra>`,
  };
}

function selectedScore() {
  const s = last.surface, h = state.highlight;
  if (!s || !h.province) return null;
  const p = s.rows.find(r => r.province === h.province && r.year === h.year && (!h.region || r.region === h.region));
  return p ? p.score : null;
}

function drawRoc(resp) {
  const rows = resp.rows, b = resp.meta.bands, t = state.predictive.threshold;
  if (!rows.length) return empty('roc-graph');
  const s = [...rows].sort((a, c) => c.threshold - a.threshold);
  const traces = [
    { type: 'scatter', x: [...b.grid, ...[...b.grid].reverse()], y: [...b.tpr_hi, ...[...b.tpr_lo].reverse()], fill: 'toself',
      fillcolor: 'rgba(37,125,224,0.16)', line: { width: 0 }, hoverinfo: 'skip', name: '90% bootstrap band' },
    { type: 'scatter', x: [0, 1], y: [0, 1], mode: 'lines', line: { color: C.neutral, dash: 'dash', width: 1 }, hoverinfo: 'skip', name: 'No skill' },
    { type: 'scatter', x: [0, ...s.map(r => r.fpr), 1], y: [0, ...s.map(r => r.tpr), 1], mode: 'lines', line: { color: C.blue, width: 2 },
      name: `Model (AUC ${b.auc.toFixed(2)})`, customdata: [[1, 0, 0], ...s.map(r => [r.threshold, r.tp, r.fp]), [0, 0, 0]],
      hovertemplate: 'Threshold %{customdata[0]:.2f}<br>True-positive rate %{y:.0%}<br>False-positive rate %{x:.0%}<extra></extra>' },
  ];
  const m1 = thresholdMarker(rows, t, 'fpr', 'tpr'); if (m1) traces.push(m1);
  const sc = selectedScore(); if (sc != null) { const m2 = thresholdMarker(rows, sc, 'fpr', 'tpr', true); if (m2) traces.push(m2); }
  plot('roc-graph', traces, layout(340, {
    xaxis: { title: { text: 'False-positive rate (false alarms / non-shortfalls)', font: titleFont }, range: [0, 1], tickformat: '.0%' },
    yaxis: { title: { text: 'True-positive rate (recall)', font: titleFont }, range: [0, 1.02], tickformat: '.0%' },
  }));
}

function drawPr(resp) {
  const rows = resp.rows, b = resp.meta.bands, t = state.predictive.threshold;
  if (!rows.length) return empty('pr-graph');
  const s = rows.filter(r => r.precision != null);
  const traces = [
    { type: 'scatter', x: [...b.grid, ...[...b.grid].reverse()], y: [...b.prec_hi, ...[...b.prec_lo].reverse()], fill: 'toself',
      fillcolor: 'rgba(37,125,224,0.16)', line: { width: 0 }, hoverinfo: 'skip', name: '90% bootstrap band' },
    { type: 'scatter', x: [0, 1], y: [b.base_rate, b.base_rate], mode: 'lines', line: { color: C.neutral, dash: 'dash', width: 1 },
      hoverinfo: 'skip', name: `Base rate ${(b.base_rate * 100).toFixed(0)}%` },
    { type: 'scatter', x: s.map(r => r.tpr), y: s.map(r => r.precision), mode: 'lines', line: { color: C.blue, width: 2 },
      name: `Model (AP ${b.ap.toFixed(2)})`, customdata: s.map(r => [r.threshold, r.tp, r.fp]),
      hovertemplate: 'Threshold %{customdata[0]:.2f}<br>Precision %{y:.0%}<br>Recall %{x:.0%}<br>%{customdata[1]} caught, ' +
        '%{customdata[2]} false alarms<extra></extra>' },
  ];
  const m1 = thresholdMarker(rows, t, 'tpr', 'precision'); if (m1) traces.push(m1);
  const sc = selectedScore(); if (sc != null) { const m2 = thresholdMarker(rows, sc, 'tpr', 'precision', true); if (m2) traces.push(m2); }
  plot('pr-graph', traces, layout(340, {
    xaxis: { title: { text: 'Recall (share of shortfalls caught)', font: titleFont }, range: [0, 1], tickformat: '.0%' },
    yaxis: { title: { text: 'Precision (flags that were real)', font: titleFont }, range: [0, 1.02], tickformat: '.0%' },
  }));
}

function drawLift(resp) {
  const rows = resp.rows, share = resp.meta.flagged_share;
  if (!rows.length) return empty('lift-graph');
  const shapes = [{ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: 1, y1: 1, line: { color: C.ink2, dash: 'dash', width: 1 } }];
  const annotations = [];
  if (share != null) {
    shapes.push({ type: 'line', x0: share * 100, x1: share * 100, yref: 'paper', y0: 0, y1: 1, line: { color: C.orange, width: 2 } });
    annotations.push({ x: share * 100, y: 1, yref: 'paper', yanchor: 'bottom', xanchor: share > 0.5 ? 'right' : 'left', showarrow: false,
      text: `Flagged at threshold: ${(share * 100).toFixed(0)}%`, font: { size: 10, color: C.ink } });
  }
  plot('lift-graph', [{
    type: 'bar', x: rows.map(r => r.pct_targeted), y: rows.map(r => r.lift), width: 3.4, name: 'Cumulative lift',
    marker: { color: C.blue, cornerradius: 3, line: { color: '#fff', width: 1 } },
    customdata: rows.map(r => [r.gain, r.min_score, r.bucket_rate]),
    hovertemplate: 'Top %{x}% riskiest province-years<br>Lift %{y:.1f}× the base rate<br>Catches %{customdata[0]:.0%} of all shortfalls' +
      '<br>Shortfall rate in this 5% slice: %{customdata[2]:.0%}<br>Lowest score in slice: %{customdata[1]:.2f}<extra></extra>',
  }], layout(340, {
    legend: false, shapes, annotations,
    xaxis: { title: { text: 'Share of province-years targeted, riskiest first (%)', font: titleFont }, range: [0, 102], dtick: 10 },
    yaxis: { title: { text: 'Lift (× base rate)', font: titleFont }, rangemode: 'tozero' },
  }));
}

function drawCost(resp) {
  const rows = resp.rows, m = resp.meta;
  if (!rows.length) return empty('cost-graph');
  const x = rows.map(r => r.threshold);
  const shapes = [], annotations = [];
  const sc = selectedScore();
  if (sc != null) {
    shapes.push({ type: 'line', x0: sc, x1: sc, yref: 'paper', y0: 0, y1: 1, line: { color: C.ink, width: 1, dash: 'dot' } });
    annotations.push({ x: sc, y: 1, yref: 'paper', yanchor: 'bottom', showarrow: false, xanchor: sc > 0.5 ? 'right' : 'left',
      text: "Selected point's score", font: { size: 10, color: C.ink2 } });
  }
  plot('cost-graph', [
    { type: 'scatter', x, y: rows.map(r => r.cost_flag_none), mode: 'lines', line: { color: C.neutral, dash: 'dash', width: 1 },
      name: 'Never flag', hovertemplate: 'Never flag: %{y:,.0f}<extra></extra>' },
    { type: 'scatter', x, y: rows.map(r => r.cost_flag_all), mode: 'lines', line: { color: C.neutral, dash: 'dot', width: 1 },
      name: 'Flag everyone', hovertemplate: 'Flag everyone: %{y:,.0f}<extra></extra>' },
    { type: 'scatter', x, y: rows.map(r => r.cost), mode: 'lines', line: { color: C.blue, width: 2 }, name: 'Model',
      customdata: rows.map(r => [r.fp, r.fn]),
      hovertemplate: `Threshold %{x:.2f}<br>Total cost %{y:,.0f}<br>%{customdata[0]} false alarms × ${m.cost_fp}` +
        `<br>%{customdata[1]} missed × ${m.cost_fn}<extra></extra>` },
    { type: 'scatter', x: [m.best.threshold], y: [m.best.cost], mode: 'markers+text', name: 'Lowest cost',
      marker: { size: 10, color: C.ink, symbol: 'diamond', line: { color: '#fff', width: 1 } },
      text: [`Best ${m.best.threshold.toFixed(2)}`], textposition: 'bottom center', textfont: { size: 10, color: C.ink },
      hovertemplate: `Lowest cost at threshold ${m.best.threshold.toFixed(2)}: ${Math.round(m.best.cost).toLocaleString('en-US')}<extra></extra>` },
    { type: 'scatter', x: [m.current.threshold], y: [m.current.cost], mode: 'markers', name: 'Current threshold',
      marker: { size: 13, color: C.orange, line: { color: '#fff', width: 2 } },
      hovertemplate: `Current threshold ${m.current.threshold.toFixed(2)}: ${Math.round(m.current.cost).toLocaleString('en-US')}<extra></extra>` },
  ], layout(400, {
    shapes, annotations,
    xaxis: { title: { text: 'Decision threshold (flag if risk ≥ threshold)', font: titleFont }, range: [0, 1] },
    yaxis: { title: { text: 'Total cost (cost units)', font: titleFont }, rangemode: 'tozero' },
  }));
}

function drawErrors(resp) {
  const rows = resp.rows;
  if (!rows.length) return empty('region_errors-graph');
  const region = hRegion();
  const d = [...rows].sort((a, b) => a.error_rate - b.error_rate);
  const el = plot('region_errors-graph', [['fn', 'Missed shortfalls', C.red], ['fp', 'False alarms', C.yellow]].map(([col, name, color]) => ({
    type: 'bar', orientation: 'h', y: d.map(r => r.region_code), x: d.map(r => r[col] / r.n), name,
    marker: { color, opacity: d.map(r => (region && r.region !== region ? 0.3 : 1)), line: { color: '#fff', width: 1 } },
    customdata: d.map(r => [r.region, r[col], r.n, r.error_rate, r.shortfalls]),
    hovertemplate: `<b>%{customdata[0]}</b><br>${name}: %{customdata[1]} of %{customdata[2]} province-years` +
      '<br>Total error rate %{customdata[3]:.0%}<br>Actual shortfalls: %{customdata[4]}<br><i>Click to highlight</i><extra></extra>',
  })), layout(540, {
    barmode: 'stack', bargap: 0.3, clickmode: 'event',
    xaxis: { title: { text: 'Share of province-years misclassified', font: titleFont }, tickformat: '.0%', showgrid: true, gridcolor: C.grid },
    yaxis: { showgrid: false, tickfont: { size: 10, color: C.ink2 } },
  }));
  bindClick(el, pt => {
    const r = pt.customdata[0];
    setHighlight(state.highlight.region === r && !state.highlight.province ? {} : { region: r, source: 'region_errors' });
  });
}

function drawTimeline(resp) {
  const rows = resp.rows, m = resp.meta;
  if (!rows.length) return empty('timeline-graph', 'Click a point in the decision surface to see that province here');
  const t = m.threshold, sel = m.selected;
  const hist = rows.filter(r => !r.is_outlook);
  const flagged = hist.filter(r => r.score >= t);
  const traces = [
    { type: 'scatter', x: rows.map(r => r.year), y: rows.map(r => r.shortfall_line), mode: 'lines', name: 'Shortfall line',
      line: { color: C.red, width: 1.5, dash: 'dash' }, hovertemplate: 'Shortfall line: %{y:.2f} t/ha<extra></extra>' },
    { type: 'scatter', x: hist.map(r => r.year), y: hist.map(r => r.yield), mode: 'lines+markers', name: 'Actual yield',
      line: { color: C.blue, width: 2 }, marker: { size: 7, color: C.blue, line: { color: '#fff', width: 1 } },
      customdata: hist.map(r => [r.yield_anom]), hovertemplate: 'Yield %{y:.2f} t/ha (%{customdata[0]:+.1%} vs 3-yr avg)<extra></extra>' },
  ];
  if (flagged.length) traces.push({ type: 'scatter', x: flagged.map(r => r.year), y: flagged.map(r => r.yield), mode: 'markers',
    name: 'Flagged by model', marker: { size: 15, symbol: 'circle-open', color: C.orange, line: { width: 2.5 } }, hoverinfo: 'skip' });
  traces.push({
    type: 'bar', x: rows.map(r => r.year), y: rows.map(r => r.score), xaxis: 'x', yaxis: 'y2', name: 'Model risk', showlegend: false,
    marker: { color: rows.map(r => (r.shortfall === 1 ? C.red : r.shortfall === 0 ? C.neutral : C.ink)), cornerradius: 2 },
    error_y: { type: 'data', symmetric: false, array: rows.map(r => (r.score_hi != null ? r.score_hi - r.score : 0)),
      arrayminus: rows.map(r => (r.score_lo != null ? r.score - r.score_lo : 0)), color: C.ink, thickness: 1.5, width: 4 },
    customdata: rows.map(r => [r.shortfall === 1 ? 'shortfall happened' : r.shortfall === 0 ? 'no shortfall' : 'outcome not known yet, bar shows 80% range']),
    hovertemplate: 'Model risk %{y:.0%}, %{customdata[0]}<extra></extra>',
  });
  const shapes = [{ type: 'line', xref: 'x', yref: 'y2', x0: rows[0].year - 0.5, x1: rows[rows.length - 1].year + 0.5, y0: t, y1: t,
    line: { color: C.orange, width: 1.5 } }];
  if (sel && sel.year) shapes.push({ type: 'rect', x0: sel.year - 0.45, x1: sel.year + 0.45, yref: 'paper', y0: 0, y1: 1,
    fillcolor: 'rgba(30,30,30,0.08)', line: { width: 0 } });
  const out = rows.find(r => r.is_outlook);
  plot('timeline-graph', traces, layout(400, {
    hovermode: 'x unified', shapes,
    xaxis: { anchor: 'y2' },
    yaxis: { domain: [0.42, 1], title: { text: 'Yield (t/ha)', font: titleFont } },
    yaxis2: { anchor: 'x', domain: [0, 0.34], range: [0, 1.25], tickvals: [0, 0.5, 1], tickformat: '.0%', gridcolor: C.grid,
      title: { text: 'Risk', font: titleFont }, automargin: true, tickfont: { color: C.ink2 } },
    annotations: out ? [{ x: out.year, y: 1.08, xref: 'x', yref: 'y2', showarrow: false, yanchor: 'bottom', xanchor: 'right',
      font: { size: 10, color: C.ink }, bgcolor: 'rgba(255,255,255,0.9)',
      text: `${out.year}: ${(out.score * 100).toFixed(0)}% (${(out.score_lo * 100).toFixed(0)}–${(out.score_hi * 100).toFixed(0)}%)` }] : [],
  }));
  if (sel) setText('timeline', { title: `${sel.province} history and risk` });
}

function drawOutlook(resp) {
  const rows = resp.rows, m = resp.meta;
  if (!rows.length) return empty('outlook-graph', 'No open year to score');
  const region = hRegion(), prov = state.highlight.province;
  const d = [...rows].reverse();
  const label = r => `${r.province} (${codeName(r.region_code)})`;
  const op = d.map(r => ((prov ? r.province === prov : !region || r.region === region) ? 1 : 0.3));
  const el = plot('outlook-graph', [{
    type: 'scatter', mode: 'markers', y: d.map(label), x: d.map(r => r.score), name: `${m.outlook_year} risk`,
    marker: { size: 10, color: d.map(r => (r.flagged ? C.red : C.blue)), opacity: op, line: { color: '#fff', width: 1 } },
    error_x: { type: 'data', symmetric: false, array: d.map(r => r.score_hi - r.score), arrayminus: d.map(r => r.score - r.score_lo),
      color: C.ink2, thickness: 1.5, width: 3 },
    customdata: d.map(r => [r.region, r.province, r.year, r.score_lo, r.score_hi]),
    hovertemplate: '<b>%{customdata[1]}</b> %{customdata[2]}<br>Risk %{x:.0%} (80% range %{customdata[3]:.0%}–%{customdata[4]:.0%})' +
      '<br><i>Click to trace this province</i><extra></extra>',
  }], layout(Math.max(340, 20 * d.length + 80), {
    legend: false,
    shapes: [{ type: 'line', x0: m.threshold, x1: m.threshold, yref: 'paper', y0: 0, y1: 1, line: { color: C.orange, width: 2 } }],
    annotations: [{ x: m.threshold, y: 1, yref: 'paper', yanchor: 'bottom', showarrow: false, text: `Threshold ${m.threshold.toFixed(2)}`,
      font: { size: 10, color: C.ink } }],
    xaxis: { title: { text: `Shortfall risk in ${m.outlook_year} (80% range)`, font: titleFont }, range: [0, 1], tickformat: '.0%',
      showgrid: true, gridcolor: C.grid },
    yaxis: { tickfont: { size: 10, color: C.ink2 }, automargin: true },
  }));
  bindClick(el, pt => setHighlight({ region: pt.customdata[0], province: pt.customdata[1], year: +pt.customdata[2], source: 'outlook' }));
}

function drawCoefficients(resp) {
  const rows = resp.rows;
  if (!rows.length) return empty('coefficients-graph');
  const d = [...rows].reverse();
  plot('coefficients-graph', [{
    type: 'scatter', mode: 'markers', y: d.map(r => r.label), x: d.map(r => r.odds_ratio),
    marker: { size: 10, color: d.map(r => (r.lo > 0 ? C.red : r.hi < 0 ? C.blue : C.neutral)), line: { color: '#fff', width: 1 } },
    error_x: { type: 'data', symmetric: false, array: d.map(r => Math.exp(r.hi) - r.odds_ratio),
      arrayminus: d.map(r => r.odds_ratio - Math.exp(r.lo)), color: C.ink2, thickness: 1.5, width: 3 },
    customdata: d.map(r => [Math.exp(r.lo), Math.exp(r.hi), r.p_value]),
    hovertemplate: '<b>%{y}</b><br>Odds × %{x:.2f} per 1 SD (95% CI %{customdata[0]:.2f}–%{customdata[1]:.2f})' +
      '<br>p = %{customdata[2]:.3f}<extra></extra>', name: 'Odds ratio',
  }], layout(360, {
    legend: false,
    shapes: [{ type: 'line', x0: 1, x1: 1, yref: 'paper', y0: 0, y1: 1, line: { color: C.ink2, dash: 'dash', width: 1 } }],
    xaxis: { title: { text: 'Odds ratio per 1 SD increase (log scale, 95% CI)', font: titleFont }, type: 'log', showgrid: true, gridcolor: C.grid },
    yaxis: { tickfont: { size: 10, color: C.ink2 }, automargin: true },
  }));
}

