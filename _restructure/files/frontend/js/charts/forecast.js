// Forecast tab (D3 v7): fan chart, target risk curve, outcome distribution, SHAP beeswarm and waterfall,
// partial dependence, cross-validation, backtest accuracy and calibration, and the backtest error map
// (Plotly with Vista bubbles). Reads the shared filters (crop, region, years, measure) and the scenario
// sliders in state.forecast; all data comes from /api/forecast, /api/explain and /api/backtest.
import * as api from '../api.js';
import { state, setFilters, setGroup, setHighlight, geoOf, regionOf } from '../state.js';
import { C as P, layout, plot, titleFont } from '../palette.js';
import { setSql, setText } from '../sqlPreview.js';
import * as kpi from '../kpiCards.js';
import { syncForecast } from '../whatif.js';
import { bindClick } from './overview.js';

const QI = { lo95: 0, lo90: 1, lo80: 2, lo50: 3, med: 4, hi50: 5, hi80: 6, hi90: 7, hi95: 8 };
const $ = id => document.getElementById(id);
const d3 = () => window.d3;

let META = null, FC = null, EX = null, BT = null, BTP = [];

const K = {
  text: P.ink, text2: P.ink2, muted: P.neutral, grid: P.grid, axis: P.axis, surface: P.surface, ctx: '#b9bcc4',
  up: P.blue, down: P.red, mid: '#ececec', model: P.aqua, warn: P.yellow, Palay: P.blue, Corn: P.orange,
};

// ------------------------------------------------------------------------- view of the shared state
const S = {
  get geo() { return geoOf(state.region); },
  get crop() { return state.crop; },
  get metric() { return { production_mt: 'prod', yield_mt_per_ha: 'yield', area_harvested_ha: 'area' }[state.metric]; },
  get f() { return state.forecast; },
};

function params() {
  const f = S.f;
  return {
    geo: S.geo, crop: S.crop, horizon: f.horizon, phi: f.phi, trend_weight: f.tw / 100, yield_growth: f.yg,
    area_growth: f.ag, share_delta: f.sd, shock_year: f.sp > 0 ? f.sy : null, shock_pct: f.sp, target: f.ton ? targetValue() : null,
  };
}

// ------------------------------------------------------------------------- formatting
const fT = v => (v == null || !isFinite(v) ? '–' : Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(2) + 'M'
  : Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : Math.round(v).toLocaleString('en-US'));
const fY = v => (v == null || !isFinite(v) ? '–' : v.toFixed(2));
const fP = (v, d = 0) => (v == null || !isFinite(v) ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d) + '%');
const fPr = v => (v == null ? '–' : v >= 0.98 ? '>97%' : v <= 0.02 ? '<3%' : Math.round(v * 100) + '%');
const UNIT = { prod: 't', yield: 't/ha', area: 'ha' }, MLAB = { prod: 'Production', yield: 'Yield', area: 'Area harvested' };
const fM = (m, v) => (m === 'yield' ? fY(v) + ' t/ha' : fT(v) + ' ' + UNIT[m]);
const poss = s => s + (/s$/i.test(s) ? "'" : "'s");
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cc = () => K[S.crop];
const geoName = g => ((META.geos || []).find(x => x.id === g) || { name: g }).name;
const lastHist = () => FC.history[FC.history.length - 1];
const targetValue = () => (FC && FC.geo === S.geo && FC.crop === S.crop ? lastHist().prod * (1 + S.f.tp / 100) : null);
const shareWord = () => (S.crop === 'Palay' ? 'Irrigated share' : 'Yellow-corn share');
const div = c => (c < 0.5 ? d3().interpolateLab(K.up, K.mid)(c * 2) : d3().interpolateLab(K.mid, K.down)((c - 0.5) * 2));

// ------------------------------------------------------------------------- chart helpers
function frame(key, h, m) {
  const el = $(`${key}-graph`);
  el.innerHTML = '';
  const w = Math.max(280, el.clientWidth);
  const svg = d3().select(el).append('svg').attr('width', w).attr('height', h);
  return { el, svg, g: svg.append('g').attr('transform', `translate(${m.l},${m.t})`), w, h, iw: w - m.l - m.r, ih: h - m.t - m.b };
}
function empty(key, h, msg) { $(`${key}-graph`).innerHTML = `<div class="chart-empty" style="min-height:${h}px">${msg}</div>`; }
function gridY(f, y, n, fmt) {
  const a = f.g.append('g').attr('class', 'ax').call(d3().axisLeft(y).ticks(n).tickSize(-f.iw).tickFormat(fmt).tickPadding(8));
  a.select('.domain').remove(); a.selectAll('.tick line').attr('stroke', K.grid); a.selectAll('text').attr('fill', K.muted); return a;
}
function axisX(f, ax) {
  const a = f.g.append('g').attr('class', 'ax').attr('transform', `translate(0,${f.ih})`).call(ax.tickSizeOuter(0).tickPadding(7));
  a.select('.domain').attr('stroke', K.axis); a.selectAll('.tick line').attr('stroke', K.axis); a.selectAll('text').attr('fill', K.muted); return a;
}
function txt(f, x, y, s, o = {}) {
  return f.g.append('text').attr('x', x).attr('y', y).attr('fill', o.fill || K.muted).attr('text-anchor', o.anchor || 'start')
    .attr('class', o.halo ? 'halo' : null).style('font-size', (o.size || 11) + 'px').style('font-weight', o.bold ? 600 : 400).text(s);
}
function legend(key, items) {
  $(`${key}-legend`).innerHTML = items.map(([c, t, k]) => (k === 'dash' ? `<span><i class="dash" style="border-top-color:${c}"></i>${t}</span>`
    : k === 'band' ? `<span><i style="background:${c};width:16px"></i>${t}</span>` : k === 'html' ? `<span>${t}</span>`
      : `<span><i class="${k === 'dot' ? 'dot' : ''}" style="background:${c}"></i>${t}</span>`)).join('');
}
const TIP = () => $('tip');
function tip(ev, html) {
  const el = TIP();
  el.innerHTML = html; el.classList.add('on');
  const r = el.getBoundingClientRect(); let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 14;
  if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - 14;
  el.style.transform = `translate(${Math.max(4, x)}px,${Math.max(4, y)}px)`;
}
const hideTip = () => TIP().classList.remove('on');
const th = t => `<div class="th">${t}</div>`;
const row = (k, v, sw) => `<div class="tr"><span>${sw ? `<i style="background:${sw}"></i>` : ''}${k}</span><b>${v}</b></div>`;
const tf = t => `<div class="tf">${t}</div>`;

// ------------------------------------------------------------------------- KPIs
function renderKPIs() {
  const m = S.metric, endRow = FC.forecast[FC.forecast.length - 1], q = endRow[m], last = lastHist()[m];
  const ser = (BT.by_series || []).find(s => s.geo === S.geo && s.crop === S.crop);
  const y = lastHist().year, f = S.f;
  const k4 = f.ton && m === 'prod'
    ? { key: 'target', label: `Chance of reaching target by ${f.horizon}`, value: fPr(endRow.p_target),
        note: `Target ${fT(targetValue())} t (${fP(f.tp)} vs ${y})` }
    : { key: 'backtest', label: 'Backtest error, this series', value: ser ? ser.mape_holt.toFixed(1) + '%' : '–',
        note: ser ? `1–5 yrs ahead · 95% band held ${ser.cover95.toFixed(0)}% of the time` : '' };
  const fmtQ = v => (m === 'yield' ? fY(v) : fT(v));
  kpi.render('kpi-forecast', [
    { key: 'median', label: `${MLAB[m]} in ${f.horizon} (median)`, value: fM(m, q[4]),
      note: `${fP((q[4] / last - 1) * 100)} vs ${y} (${fM(m, last)})`, tone: q[4] >= last ? 'up' : 'down' },
    { key: 'pi80', label: '80% prediction interval', value: `${fmtQ(q[2])} – ${fmtQ(q[6])}`, note: `4 in 5 simulated futures land here (${UNIT[m]})` },
    { key: 'pi95', label: '95% prediction interval', value: `${fmtQ(q[0])} – ${fmtQ(q[8])}`,
      note: `Growth ${FC.summary.cagr_pct != null ? fP(FC.summary.cagr_pct, 2) : '–'} per year (median production)` },
    k4,
  ]);
}

// ------------------------------------------------------------------------- 1. fan chart
function renderFan() {
  const key = 'fan', H = 380, M = { t: 22, r: 92, b: 28, l: 60 }, m = S.metric, f0 = S.f;
  const from = Math.min(state.yearFrom, lastHist().year - 5);
  const hist = FC.history.filter(r => r.year >= from).map(r => ({ y: r.year, v: r[m], ma: r.ma5, adj: r.adjusted }));
  const fc = FC.forecast;
  const last = hist[hist.length - 1];
  const scen = f0.yg || f0.ag || f0.sd || f0.sp;
  const ov = f0.overlay && m === 'prod' ? BTP.filter(p => p.origin === f0.origin) : [];
  legend(key, [[cc(), 'Actual', 'dot'], ...(m === 'prod' ? [[K.muted, '5-yr moving average', 'dash']] : []), [cc(), 'Median forecast'],
    [d3().color(cc()).copy({ opacity: 0.45 }), '80% interval', 'band'], [d3().color(cc()).copy({ opacity: 0.18 }), '95% interval', 'band'],
    ...(scen && m === 'prod' ? [[K.text2, 'Baseline (no scenario)', 'dash']] : []), ...(f0.ton && m === 'prod' ? [[K.warn, 'Target', 'dash']] : []),
    ...(ov.length ? [[K.model, `Forecast made in ${f0.origin}`, 'dash']] : [])]);
  const f = frame(key, H, M);
  const x = d3().scaleLinear([hist[0].y, f0.horizon], [0, f.iw]);
  const top = d3().max([...hist.map(d => d.v), ...fc.map(r => r[m][8]), ...(f0.ton && m === 'prod' ? [targetValue()] : []), ...ov.map(p => p.hi80)]);
  const cap = d3().max(hist, d => d.v) * 3, clipped = top > cap;
  const y = d3().scaleLinear([0, Math.min(top, cap) * 1.05], [f.ih, 0]).nice();
  gridY(f, y, 6, m === 'yield' ? d => d.toFixed(1) : fT);
  const cid = 'fanclip';
  f.svg.append('clipPath').attr('id', cid).append('rect').attr('x', 0).attr('y', -2).attr('width', f.iw + 1).attr('height', f.ih + 2);
  axisX(f, d3().axisBottom(x).ticks(Math.min(14, f.iw / 60)).tickFormat(d3().format('d')));
  txt(f, -M.l + 4, -8, `${MLAB[m]} (${UNIT[m]})`);
  f.g.append('rect').attr('x', x(last.y)).attr('width', f.iw - x(last.y)).attr('height', f.ih).attr('fill', K.grid).attr('opacity', 0.35);
  f.g.append('line').attr('x1', x(last.y)).attr('x2', x(last.y)).attr('y2', f.ih).attr('stroke', K.axis).attr('stroke-dasharray', '3 3');
  txt(f, x(last.y) + 6, 12, 'Forecast →', { fill: K.text2 });
  const anchor = { year: last.y, q: Array(9).fill(last.v) };
  const pts = [anchor, ...fc.map(r => ({ year: r.year, q: r[m] }))];
  const band = (lo, hi, op) => f.g.append('path').datum(pts).attr('clip-path', `url(#${cid})`).attr('fill', cc()).attr('opacity', op)
    .attr('d', d3().area().x(d => x(d.year)).y0(d => y(d.q[lo])).y1(d => y(d.q[hi])).curve(d3().curveMonotoneX));
  band(QI.lo95, QI.hi95, 0.16); band(QI.lo80, QI.hi80, 0.32);
  if (scen && m === 'prod') f.g.append('path').datum([{ year: last.y, v: last.v }, ...fc.map(r => ({ year: r.year, v: r.base_prod_median }))])
    .attr('fill', 'none').attr('stroke', K.text2).attr('stroke-width', 1.5).attr('stroke-dasharray', '5 4')
    .attr('d', d3().line().x(d => x(d.year)).y(d => y(d.v)));
  f.g.append('path').datum(pts).attr('fill', 'none').attr('stroke', cc()).attr('stroke-width', 2.4)
    .attr('d', d3().line().x(d => x(d.year)).y(d => y(d.q[4])).curve(d3().curveMonotoneX));
  if (m === 'prod') f.g.append('path').datum(hist.filter(d => d.ma != null)).attr('fill', 'none').attr('stroke', K.muted).attr('stroke-width', 1.5)
    .attr('stroke-dasharray', '4 3').attr('d', d3().line().x(d => x(d.y)).y(d => y(d.ma)));
  f.g.append('path').datum(hist).attr('fill', 'none').attr('stroke', cc()).attr('stroke-width', 1.4).attr('opacity', 0.55)
    .attr('d', d3().line().x(d => x(d.y)).y(d => y(d.v)));
  f.g.selectAll('circle.h').data(hist).join('circle').attr('class', 'h').attr('cx', d => x(d.y)).attr('cy', d => y(d.v)).attr('r', 3)
    .attr('fill', cc()).attr('stroke', K.surface).attr('stroke-width', 1);
  if (ov.length) {
    const o0 = FC.history.find(d => d.year === f0.origin);
    const op = [{ year: f0.origin, median: o0.prod, lo80: o0.prod, hi80: o0.prod }, ...ov];
    f.g.append('path').datum(op).attr('fill', K.model).attr('opacity', 0.15).attr('d', d3().area().x(d => x(d.year)).y0(d => y(d.lo80)).y1(d => y(d.hi80)));
    f.g.append('path').datum(op).attr('fill', 'none').attr('stroke', K.model).attr('stroke-width', 2).attr('stroke-dasharray', '6 3')
      .attr('d', d3().line().x(d => x(d.year)).y(d => y(d.median)));
    f.g.selectAll('circle.ov').data(ov).join('circle').attr('class', 'ov').attr('cx', d => x(d.year)).attr('cy', d => y(d.actual)).attr('r', 6)
      .attr('fill', 'none').attr('stroke', d => (d.actual < d.lo80 || d.actual > d.hi80 ? K.down : K.model)).attr('stroke-width', 1.8);
    if (f0.origin >= hist[0].y) {
      f.g.append('line').attr('x1', x(f0.origin)).attr('x2', x(f0.origin)).attr('y2', f.ih).attr('stroke', K.model).attr('stroke-dasharray', '2 3');
      txt(f, x(f0.origin) + 4, f.ih - 6, `forecast made in ${f0.origin}`, { fill: K.model, halo: true });
    }
  }
  if (f0.ton && m === 'prod') {
    const T = targetValue();
    f.g.append('line').attr('x1', 0).attr('x2', f.iw).attr('y1', y(T)).attr('y2', y(T)).attr('stroke', K.warn).attr('stroke-width', 1.5).attr('stroke-dasharray', '6 4');
    txt(f, f.iw + 6, y(T) + 4, `Target ${fT(T)}`, { fill: K.warn, bold: true });
    const fx = FC.summary.first_cross;
    if (fx) {
      f.g.append('circle').attr('cx', x(fx)).attr('cy', y(T)).attr('r', 5).attr('fill', K.warn).attr('stroke', K.surface).attr('stroke-width', 2);
      txt(f, x(fx) - 8, y(T) - 10, `median reaches it in ${fx}`, { fill: K.text, anchor: 'end', halo: true, bold: true });
    }
  }
  if (f0.sp > 0 && f0.sy <= f0.horizon) {
    f.g.append('line').attr('x1', x(f0.sy)).attr('x2', x(f0.sy)).attr('y2', f.ih).attr('stroke', K.down).attr('stroke-dasharray', '2 3');
    txt(f, x(f0.sy), f.ih - 6, `−${f0.sp}% shock`, { fill: K.down, anchor: 'middle', halo: true });
  }
  const e = fc[fc.length - 1][m];
  txt(f, f.iw + 6, y(e[4]) + 4, fM(m, e[4]).replace(' ' + UNIT[m], ''), { fill: K.text, bold: true });
  if (!clipped) txt(f, f.iw + 6, y(e[8]) + 4, '95%', {});
  txt(f, f.iw + 6, y(e[0]) + 4, '95%', {});
  if (clipped) txt(f, f.iw - 4, 12, `↑ 95% band continues to ${m === 'yield' ? fY(top) : fT(top)} (axis capped)`, { anchor: 'end', fill: K.text2, halo: true });
  const hv = f.g.append('line').attr('y2', f.ih).attr('stroke', K.text2).style('display', 'none').style('pointer-events', 'none');
  f.g.append('rect').attr('width', f.iw).attr('height', f.ih).attr('fill', 'transparent')
    .on('mousemove', ev => {
      const yr = Math.round(x.invert(d3().pointer(ev)[0])); hv.style('display', null).attr('x1', x(yr)).attr('x2', x(yr));
      const hr = hist.find(d => d.y === yr), fr = fc.find(r => r.year === yr), o = ov.find(p => p.year === yr);
      if (hr) tip(ev, th(`${yr} · actual`) + row(MLAB[m], fM(m, hr.v), cc()) + (m === 'prod' && hr.ma ? row('5-yr average', fT(hr.ma) + ' t') : '')
        + (o ? row(`Forecast made in ${f0.origin}`, fT(o.median) + ' t', K.model) + row('Error', fP((o.median / o.actual - 1) * 100, 1)) : '')
        + (hr.adj ? tf('Region boundary harmonized to the 2024 map') : ''));
      else if (fr) tip(ev, th(`${yr} · forecast`) + row('Median', fM(m, fr[m][4]), cc()) + row('80% interval', `${fM(m, fr[m][2])} – ${fM(m, fr[m][6])}`)
        + row('95% interval', `${fM(m, fr[m][0])} – ${fM(m, fr[m][8])}`) + (scen && m === 'prod' ? row('Baseline median', fT(fr.base_prod_median) + ' t', K.text2) : '')
        + (fr.p_target != null && m === 'prod' ? row('P(≥ target)', fPr(fr.p_target)) : ''));
    }).on('mouseleave', () => { hv.style('display', 'none'); hideTip(); });
  const med = e[4], ch = (med / last.v - 1) * 100;
  let ins = `By <b>${f0.horizon}</b>, ${esc(poss(geoName(S.geo)))} ${S.crop.toLowerCase()} ${MLAB[m].toLowerCase()} is most likely around <b>${fM(m, med)}</b> (${fP(ch)} vs ${last.y}), with an 80% chance of falling between ${fM(m, e[2])} and ${fM(m, e[6])}.`;
  if (scen && m === 'prod') ins += ` Your scenario moves the ${f0.horizon} median by <b>${fP((med / fc[fc.length - 1].base_prod_median - 1) * 100)}</b> against the baseline.`;
  if (ov.length) {
    const mape = d3().mean(ov, d => Math.abs(d.median / d.actual - 1) * 100);
    ins += ` The ${f0.origin} backtest missed by <b>${mape.toFixed(1)}%</b> on average; ${ov.filter(d => d.actual < d.lo80 || d.actual > d.hi80).length} of ${ov.length} actual years fell outside its 80% band (red rings).`;
  }
  setText(key, { title: `${S.crop} ${MLAB[m].toLowerCase()}, ${geoName(S.geo)}: forecast with 80% and 95% intervals`, insight: ins });
  const md = FC.model;
  $('fan-model').innerHTML = `Damped-trend exponential smoothing on log yield and log area (production = yield × area), combined ${Math.round(md.trend_weight * 100)}/${100 - Math.round(md.trend_weight * 100)} with a no-change forecast; ${md.n_paths.toLocaleString()} bootstrap simulations, interval width calibrated ×${md.interval_k} on backtests. Fitted here: yield α=${md.yield.alpha}, φ=${md.yield.phi}; area α=${md.area.alpha}, φ=${md.area.phi}${md.phi_mode === 'fixed' ? ' (φ fixed by you)' : ''}.`;
  setSql(key, FC.sql, FC.history.length + FC.forecast.length);
}

// ------------------------------------------------------------------------- 2. target risk curve
function renderRisk() {
  const key = 'risk', H = 230, M = { t: 14, r: 16, b: 28, l: 44 }, f0 = S.f;
  setSql(key, FC.sql, FC.forecast.length);
  if (!f0.ton) {
    empty(key, H, 'Turn on “Production target” in the toolbar to see the probability of reaching it.');
    setText(key, { insight: '' }); return;
  }
  setText(key, { title: `Chance of reaching ${fT(targetValue())} t` });
  const d = FC.forecast.map(r => ({ y: r.year, p: r.p_target }));
  const f = frame(key, H, M);
  const x = d3().scaleLinear([d[0].y, d[d.length - 1].y], [0, f.iw]), y = d3().scaleLinear([0, 1], [f.ih, 0]);
  gridY(f, y, 4, d3().format('.0%')); axisX(f, d3().axisBottom(x).ticks(6).tickFormat(d3().format('d')));
  f.g.append('path').datum(d).attr('fill', K.warn).attr('opacity', 0.15).attr('d', d3().area().x(v => x(v.y)).y0(f.ih).y1(v => y(v.p)));
  f.g.append('path').datum(d).attr('fill', 'none').attr('stroke', K.warn).attr('stroke-width', 2.2).attr('d', d3().line().x(v => x(v.y)).y(v => y(v.p)));
  f.g.append('line').attr('x2', f.iw).attr('y1', y(0.5)).attr('y2', y(0.5)).attr('stroke', K.text2).attr('stroke-dasharray', '4 3');
  txt(f, 4, y(0.5) - 5, '50%: as likely as not', { fill: K.text2 });
  const cross = d.find(v => v.p >= 0.5);
  if (cross) f.g.append('circle').attr('cx', x(cross.y)).attr('cy', y(cross.p)).attr('r', 4.5).attr('fill', K.warn).attr('stroke', K.surface).attr('stroke-width', 2);
  f.g.append('rect').attr('width', f.iw).attr('height', f.ih).attr('fill', 'transparent').on('mousemove', ev => {
    const yr = Math.round(x.invert(d3().pointer(ev)[0])), r = d.find(v => v.y === yr);
    if (r) tip(ev, th(String(yr)) + row('P(production ≥ target)', fPr(r.p)));
  }).on('mouseleave', hideTip);
  const pe = d[d.length - 1].p;
  setText(key, { insight: cross
    ? `Reaching <b>${fT(targetValue())} t</b> becomes more likely than not in <b>${cross.y}</b>; by ${d[d.length - 1].y} the chance is <b>${fPr(pe)}</b>.`
    : `Under these settings the target stays unlikely: the chance is only <b>${fPr(pe)}</b> by ${d[d.length - 1].y}.` });
}

// ------------------------------------------------------------------------- 3. distribution at horizon
function cdfAbove(qv, T) {
  const Q = FC.quantiles;
  if (T <= qv[0]) return 0.985;
  if (T >= qv[8]) return 0.015;
  for (let i = 0; i < 8; i++) if (T >= qv[i] && T <= qv[i + 1]) return 1 - (Q[i] + (Q[i + 1] - Q[i]) * (T - qv[i]) / ((qv[i + 1] - qv[i]) || 1));
  return 0.5;
}
function renderDist() {
  const key = 'dist', H = 210, M = { t: 18, r: 20, b: 30, l: 96 };
  const end = FC.forecast[FC.forecast.length - 1], L = lastHist();
  const rows = ['prod', 'yield', 'area'].map(k => ({ k, q: end[k].map(v => (v / L[k] - 1) * 100) }));
  setText(key, { title: `Spread of outcomes in ${S.f.horizon} (% change vs ${L.year})` });
  setSql(key, FC.sql, FC.forecast.length);
  const f = frame(key, H, M);
  const lo = Math.min(-10, d3().min(rows, r => r.q[0])), hi = Math.max(10, d3().max(rows, r => r.q[8]));
  const x = d3().scaleLinear([lo, hi], [0, f.iw]).nice(), yb = d3().scaleBand(rows.map(r => r.k), [0, f.ih]).padding(0.35);
  axisX(f, d3().axisBottom(x).ticks(7).tickFormat(v => (v > 0 ? '+' : '') + v + '%'));
  f.g.append('line').attr('x1', x(0)).attr('x2', x(0)).attr('y2', f.ih).attr('stroke', K.text2).attr('stroke-dasharray', '3 3');
  txt(f, x(0), -6, `${L.year} level`, { anchor: 'middle', fill: K.text2 });
  const g = f.g.selectAll('g.r').data(rows).join('g').attr('transform', r => `translate(0,${yb(r.k)})`);
  const bh = yb.bandwidth();
  [[0, 8, 0.18], [2, 6, 0.38], [3, 5, 0.7]].forEach(([a, b, o]) => g.append('rect').attr('x', r => x(r.q[a]))
    .attr('width', r => Math.max(1, x(r.q[b]) - x(r.q[a]))).attr('height', bh).attr('rx', 3).attr('fill', cc()).attr('opacity', o));
  g.append('rect').attr('x', r => x(r.q[4]) - 1.5).attr('width', 3).attr('y', -3).attr('height', bh + 6).attr('fill', K.text);
  g.append('text').attr('x', -10).attr('y', bh / 2).attr('dy', '.35em').attr('text-anchor', 'end').attr('fill', K.text2).style('font-size', '12px').text(r => MLAB[r.k]);
  g.append('text').attr('x', r => x(r.q[8]) + 6).attr('y', bh / 2).attr('dy', '.35em').attr('fill', K.text).style('font-size', '11.5px').text(r => fP(r.q[4]));
  g.append('rect').attr('x', -M.l).attr('width', f.w).attr('height', bh).attr('fill', 'transparent').on('mousemove', (ev, r) => tip(ev, th(`${MLAB[r.k]} in ${S.f.horizon}`)
    + row('Median', `${fM(r.k, end[r.k][4])} (${fP(r.q[4])})`) + row('50% range', `${fP(r.q[3])} to ${fP(r.q[5])}`)
    + row('80% range', `${fP(r.q[2])} to ${fP(r.q[6])}`) + row('95% range', `${fP(r.q[0])} to ${fP(r.q[8])}`))).on('mouseleave', hideTip);
  const pr = rows[0].q, pDown = 1 - cdfAbove(end.prod, L.prod);
  setText(key, { insight: `Median production change by ${S.f.horizon}: <b>${fP(pr[4])}</b>. Chance that production ends <i>below</i> today's level: <b>${fPr(pDown)}</b>. Yield carries most of the growth${rows[2].q[4] < rows[1].q[4] ? ', while area adds less' : ''}.` });
}

// ------------------------------------------------------------------------- 4. SHAP beeswarm
function featVal(fname, v, E) {
  if (fname === 'year') return String(Math.round(v));
  if (fname === 'main_share') return (v * 100).toFixed(0) + '%';
  if (fname === 'log_area') return fT(Math.exp(v)) + ' ha';
  if (fname === 'area_yoy') return fP(v * 100, 1);
  if (fname === 'crop') return v ? 'Corn' : 'Palay';
  if (fname === 'island') return E.islands[Math.round(v)] || '–';
  return String(v);
}
function renderSwarm() {
  const E = EX, F = E.features, rowsF = F.filter(fn => fn !== 'crop').sort((a, b) => E.importance[b] - E.importance[a]);
  const RH = 54, M = { t: 10, r: 16, b: 32, l: 170 }, H = rowsF.length * RH + M.t + M.b;
  legend('swarm', [[0, `<span>Feature value: low</span><i style="width:90px;height:8px;background:linear-gradient(90deg,${div(0)},${div(0.5)},${div(1)})"></i><span>high</span>`, 'html'],
    [K.text, 'Selected region-year', 'dot']]);
  const f = frame('swarm', H, M);
  const all = E.beeswarm.flatMap(i => rowsF.map(fn => i.shap[F.indexOf(fn)]));
  const ext = d3().max(all, v => Math.abs(v)) * 1.05;
  const x = d3().scaleLinear([-ext, ext], [0, f.iw]);
  axisX(f, d3().axisBottom(x).ticks(7).tickFormat(v => (v > 0 ? '+' : '') + Math.round(v * 100) + '%'));
  txt(f, f.iw, f.ih + 28, 'SHAP value (≈ % change in predicted yield) →', { anchor: 'end' });
  f.g.append('line').attr('x1', x(0)).attr('x2', x(0)).attr('y2', f.ih).attr('stroke', K.axis);
  const R = 2.6, sel = E.selected;
  rowsF.forEach((fn, ri) => {
    const j = F.indexOf(fn), vals = E.beeswarm.map(i => i.x[j]), [vmin, vmax] = d3().extent(vals);
    const cy = ri * RH + RH / 2;
    f.g.append('line').attr('x2', f.iw).attr('y1', cy).attr('y2', cy).attr('stroke', K.grid);
    f.g.append('text').attr('x', -10).attr('y', cy).attr('dy', '.35em').attr('text-anchor', 'end').attr('fill', K.text2).style('font-size', '12px').text(E.labels[fn]);
    const pts = E.beeswarm.map(i => ({ i, px: x(i.shap[j]), c: (i.x[j] - vmin) / ((vmax - vmin) || 1) })).sort((a, b) => a.px - b.px);
    const placed = [];
    pts.forEach(p => {
      let off = 0, k = 0;
      for (;;) {
        const tryY = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * R * 1.9;
        if (!placed.some(q => Math.abs(q.px - p.px) < R * 2 && Math.abs(q.oy - tryY) < R * 1.9)) { off = tryY; break; }
        if (++k > 40) { off = ((p.px * 7919) % 1 - 0.5) * RH * 0.8; break; }
      }
      p.oy = Math.max(-RH / 2 + R, Math.min(RH / 2 - R, off));
      placed.push(p); if (placed.length > 60) placed.shift();
    });
    f.g.append('g').selectAll('circle').data(pts).join('circle').attr('cx', p => p.px).attr('cy', p => cy + p.oy).attr('r', R)
      .attr('fill', p => div(p.c)).attr('opacity', p => (state.highlight.region && p.i.geo !== state.highlight.region ? 0.35 : 0.85)).style('cursor', 'pointer')
      .on('mousemove', (ev, p) => tip(ev, th(`${esc(p.i.name)} · ${p.i.year}`) + row(E.labels[fn], featVal(fn, p.i.x[j], E)) + row('Effect on yield', fP(p.i.shap[j] * 100, 1))
        + row('Predicted / actual', `${fY(p.i.pred)} / ${fY(p.i.actual)} t/ha`) + tf('Click to select this region and year')))
      .on('mouseleave', hideTip).on('click', (ev, p) => { hideTip(); selectInstance(p.i.geo, p.i.year); });
    if (sel) {
      const p = pts.find(q => q.i.geo === sel.geo && q.i.year === sel.year);
      if (p) f.g.append('circle').attr('cx', p.px).attr('cy', cy + p.oy).attr('r', 5.5).attr('fill', 'none').attr('stroke', K.text).attr('stroke-width', 2).style('pointer-events', 'none');
    }
  });
  const top = rowsF[0], j = F.indexOf('main_share');
  const qs = E.beeswarm.map(q => q.x[j]);
  const hiS = d3().mean(E.beeswarm.filter(i => i.x[j] >= d3().quantile(qs, 0.75)), i => i.shap[j]);
  const loS = d3().mean(E.beeswarm.filter(i => i.x[j] <= d3().quantile(qs, 0.25)), i => i.shap[j]);
  setText('swarm', { title: `SHAP summary: what pushes ${S.crop.toLowerCase()} yield up or down (${E.beeswarm.length} region-years)`,
    insight: `<b>${E.labels[top]}</b> is the strongest driver of ${S.crop.toLowerCase()} yield. Regions in the top quarter of ${shareWord().toLowerCase()} get about <b>${fP(hiS * 100)}</b> from it, while the bottom quarter lose about <b>${fP(loS * 100)}</b>.` });
  setSql('swarm', EX.sql, E.beeswarm.length);
}

// ------------------------------------------------------------------------- 5. SHAP waterfall
function renderWF() {
  const E = EX, sel = E.selected;
  setSql('wf', EX.sql, sel ? 1 : 0);
  if (!sel) {
    empty('wf', 260, `No driver-model rows for ${esc(geoName(S.geo))}. Pick a region: the national total is not part of the regional model.`);
    setText('wf', { title: 'One prediction, explained', insight: '' }); return;
  }
  const F = E.features, order = F.map((fn, j) => ({ fn, j, s: sel.shap[j] })).sort((a, b) => Math.abs(b.s) - Math.abs(a.s));
  let cum = E.base;
  const steps = [{ label: 'Average, all regions', v0: 0, v1: Math.exp(E.base), total: true }];
  order.forEach(o => { steps.push({ label: E.labels[o.fn].replace(/ \(.*\)/, ''), val: featVal(o.fn, sel.x[o.j], E), v0: Math.exp(cum), v1: Math.exp(cum + o.s), s: o.s }); cum += o.s; });
  steps.push({ label: 'Predicted yield', v0: 0, v1: Math.exp(cum), total: true });
  const RH = 30, M = { t: 6, r: 70, b: 26, l: 160 }, H = steps.length * RH + M.t + M.b;
  const f = frame('wf', H, M);
  const vals = steps.flatMap(s => (s.total ? [s.v1] : [s.v0, s.v1])).concat([sel.actual]);
  const x = d3().scaleLinear([Math.min(...vals) * 0.85, Math.max(...vals) * 1.05], [0, f.iw]);
  const yb = d3().scaleBand(steps.map((s, i) => i), [0, f.ih]).padding(0.25), bh = yb.bandwidth();
  axisX(f, d3().axisBottom(x).ticks(5).tickFormat(v => v.toFixed(1)));
  txt(f, f.iw, f.ih + 24, 't/ha', { anchor: 'end' });
  const g = f.g.selectAll('g.s').data(steps).join('g').attr('transform', (d, i) => `translate(0,${yb(i)})`);
  g.append('rect').attr('x', d => (d.total ? 0 : x(Math.min(d.v0, d.v1)))).attr('width', d => Math.max(2, d.total ? x(d.v1) : Math.abs(x(d.v1) - x(d.v0))))
    .attr('height', bh).attr('rx', 3).attr('fill', d => (d.total ? K.ctx : d.s >= 0 ? K.up : K.down));
  g.append('text').attr('x', -10).attr('y', bh / 2).attr('dy', d => (d.total ? '.35em' : '-.15em')).attr('text-anchor', 'end')
    .attr('fill', d => (d.total ? K.text : K.text2)).style('font-size', '12px').style('font-weight', d => (d.total ? 600 : 400)).text(d => d.label);
  g.filter(d => !d.total).append('text').attr('x', -10).attr('y', bh / 2).attr('dy', '1.05em').attr('text-anchor', 'end').attr('fill', K.muted).style('font-size', '11px').text(d => '= ' + d.val);
  g.append('text').attr('x', d => x(Math.max(d.v0, d.v1)) + 6).attr('y', bh / 2).attr('dy', '.35em').attr('fill', K.text).style('font-size', '11.5px')
    .text(d => (d.total ? fY(d.v1) + ' t/ha' : fP((Math.exp(d.s) - 1) * 100, 1)));
  const ia = steps.length - 1;
  f.g.append('line').attr('x1', x(sel.actual)).attr('x2', x(sel.actual)).attr('y1', yb(ia) - 4).attr('y2', yb(ia) + bh + 4).attr('stroke', K.text).attr('stroke-width', 2);
  txt(f, x(sel.actual), yb(ia) - 7, `actual ${fY(sel.actual)}`, { anchor: 'middle', fill: K.text, halo: true });
  const pos = order.filter(o => o.s > 0)[0], neg = order.filter(o => o.s < 0)[0];
  setText('wf', { title: `One prediction, explained: ${sel.name} ${sel.year}`,
    insight: `${esc(sel.name)} ${sel.year}: predicted <b>${fY(sel.pred)} t/ha</b> (actual ${fY(sel.actual)}). ${pos ? `Biggest lift: <b>${E.labels[pos.fn].replace(/ \(.*\)/, '')}</b> (${fP((Math.exp(pos.s) - 1) * 100)}).` : ''} ${neg ? `Biggest drag: <b>${E.labels[neg.fn].replace(/ \(.*\)/, '')}</b> (${fP((Math.exp(neg.s) - 1) * 100)}).` : ''}` });
}

// ------------------------------------------------------------------------- 6. PDP
function renderPDP() {
  const E = EX, fn = S.f.pdp, Pd = E.pdp[fn], j = E.features.indexOf(fn);
  const H = 260, M = { t: 14, r: 18, b: 36, l: 48 };
  setSql('pdp', EX.sql, Pd.x.length);
  const f = frame('pdp', H, M);
  const xv = E.beeswarm.map(i => i.x[j]);
  const x = d3().scaleLinear(d3().extent([...Pd.x, ...xv]), [0, f.iw]);
  const y = d3().scaleLinear([d3().min(Pd.y) * 0.95, d3().max(Pd.y) * 1.05], [f.ih, 0]).nice();
  gridY(f, y, 5, v => v.toFixed(1));
  axisX(f, d3().axisBottom(x).ticks(6).tickFormat(v => featVal(fn, v, E)));
  txt(f, -M.l + 4, -4, 'Predicted yield (t/ha)'); txt(f, f.iw, f.ih + 32, E.labels[fn] + ' →', { anchor: 'end' });
  f.g.append('g').selectAll('line').data(xv).join('line').attr('x1', v => x(v)).attr('x2', v => x(v)).attr('y1', f.ih).attr('y2', f.ih - 6).attr('stroke', K.muted).attr('opacity', 0.25);
  const pts = Pd.x.map((v, i) => ({ v, y: Pd.y[i] }));
  f.g.append('path').datum(pts).attr('fill', 'none').attr('stroke', K.model).attr('stroke-width', 2.4).attr('d', d3().line().x(d => x(d.v)).y(d => y(d.y)).curve(d3().curveStepAfter));
  const sel = E.selected;
  if (sel) {
    const sv = sel.x[j], yy = pts.reduce((a, b) => (Math.abs(b.v - sv) < Math.abs(a.v - sv) ? b : a)).y;
    f.g.append('circle').attr('cx', x(sv)).attr('cy', y(yy)).attr('r', 5).attr('fill', cc()).attr('stroke', K.surface).attr('stroke-width', 2);
    txt(f, x(sv), y(yy) - 10, `${sel.name} ${sel.year}`, { anchor: 'middle', fill: K.text, halo: true });
  }
  f.g.append('rect').attr('width', f.iw).attr('height', f.ih).attr('fill', 'transparent').on('mousemove', ev => {
    const v = x.invert(d3().pointer(ev)[0]), p = pts.reduce((a, b) => (Math.abs(b.v - v) < Math.abs(a.v - v) ? b : a));
    tip(ev, th(`${E.labels[fn]} = ${featVal(fn, p.v, E)}`) + row('Average predicted yield', fY(p.y) + ' t/ha'));
  }).on('mouseleave', hideTip);
  const dy = (Pd.y[Pd.y.length - 1] / Pd.y[0] - 1) * 100;
  setText('pdp', { title: `Partial dependence: ${E.labels[fn].replace(/ \(.*\)/, '').toLowerCase()}`,
    insight: `Moving <b>${E.labels[fn].replace(/ \(.*\)/, '').toLowerCase()}</b> from ${featVal(fn, Pd.x[0], E)} to ${featVal(fn, Pd.x[Pd.x.length - 1], E)} changes average predicted ${S.crop.toLowerCase()} yield from ${fY(Pd.y[0])} to ${fY(Pd.y[Pd.y.length - 1])} t/ha (<b>${fP(dy)}</b>), holding everything else as observed.` });
}

// ------------------------------------------------------------------------- 7. CV
function renderCV() {
  const cv = EX.cv, H = 240, M = { t: 14, r: 10, b: 28, l: 40 };
  const keys = [['gbm', 'Gradient boosting (driver model)', K.model], ['ridge', 'Ridge regression', K.ctx], ['naive', "Last year's yield (reference)", K.muted]];
  legend('cv', keys.map(([, l, c], i) => [c, l, i === 2 ? 'dash' : 'bar']));
  setSql('cv', EX.sql, cv.folds.length);
  const f = frame('cv', H, M);
  const x0 = d3().scaleBand(cv.folds.map(d => d.test_years), [0, f.iw]).padding(0.25), x1 = d3().scaleBand(keys.map(k => k[0]), [0, x0.bandwidth()]).padding(0.12);
  const y = d3().scaleLinear([0, d3().max(cv.folds, d => Math.max(...keys.map(k => d[k[0]].mape))) * 1.15], [f.ih, 0]).nice();
  gridY(f, y, 4, v => v + '%'); axisX(f, d3().axisBottom(x0).tickSize(0));
  const g = f.g.selectAll('g.f').data(cv.folds).join('g').attr('transform', d => `translate(${x0(d.test_years)},0)`);
  keys.forEach(([k, , c]) => g.append('rect').attr('x', x1(k)).attr('width', x1.bandwidth()).attr('y', d => y(d[k].mape)).attr('height', d => f.ih - y(d[k].mape)).attr('rx', 2)
    .attr('fill', k === 'naive' ? 'none' : c).attr('stroke', k === 'naive' ? c : 'none').attr('stroke-dasharray', k === 'naive' ? '3 2' : null)
    .on('mousemove', (ev, d) => tip(ev, th(`Test years ${d.test_years}`) + keys.map(([kk, l, cl]) => row(l, d[kk].mape.toFixed(1) + '% MAPE', cl)).join('') + row('Rows tested', d.n)))
    .on('mouseleave', hideTip));
  txt(f, -M.l + 2, -4, 'MAPE');
  const o = cv.overall;
  setText('cv', { insight: `Out-of-sample error: gradient boosting <b>${o.gbm.mape}%</b> vs ridge regression ${o.ridge.mape}%, so the non-linear model explains yields about ${Math.round((1 - o.gbm.mape / o.ridge.mape) * 100)}% better. Persistence (${o.naive.mape}%) is lower because it simply copies last year and explains nothing.` });
}

// ------------------------------------------------------------------------- 8. diagnostics
const BASELINES = {
  mape_holt: ['Our model', K.model, null], mape_naive: ['No change', K.muted, '5 4'], mape_trend: ['Straight-line trend', K.ctx, null],
  mape_ets: ['statsmodels ETS', P.orange, '2 3'], mape_prophet: ['Prophet', P.yellow, '7 3'],
};
function renderAcc() {
  const d = BT.by_h, H = 250, M = { t: 14, r: 110, b: 30, l: 40 };
  const keys = Object.keys(BASELINES).filter(k => d[0][k] != null);
  legend('acc', keys.map(k => [BASELINES[k][1], BASELINES[k][0], BASELINES[k][2] ? 'dash' : 'bar']));
  setSql('acc', BT.sql, d.length);
  const f = frame('acc', H, M);
  const x = d3().scaleLinear([1, d.length], [0, f.iw]), y = d3().scaleLinear([0, d3().max(d, r => Math.max(...keys.map(k => r[k]))) * 1.1], [f.ih, 0]).nice();
  gridY(f, y, 5, v => v + '%'); axisX(f, d3().axisBottom(x).ticks(d.length).tickFormat(v => v + 'y'));
  txt(f, f.iw, f.ih + 28, 'years ahead →', { anchor: 'end' });
  const ends = keys.map(k => ({ k, v: d[d.length - 1][k] })).sort((a, b) => b.v - a.v);
  let lastY = -Infinity;
  ends.forEach(e => { e.ly = Math.max(y(e.v) + 4, lastY + 12); lastY = e.ly; });
  [...keys].reverse().forEach(k => {
    const [lab, c, dash] = BASELINES[k];
    f.g.append('path').datum(d).attr('fill', 'none').attr('stroke', c).attr('stroke-width', k === 'mape_holt' ? 2.6 : 1.8).attr('stroke-dasharray', dash)
      .attr('d', d3().line().x(r => x(r.h)).y(r => y(r[k])));
    const e = ends.find(z => z.k === k);
    txt(f, f.iw + 6, e.ly, `${lab} ${e.v.toFixed(0)}%`, { fill: k === 'mape_holt' ? K.text : K.muted, bold: k === 'mape_holt' });
  });
  f.g.append('rect').attr('width', f.iw).attr('height', f.ih).attr('fill', 'transparent').on('mousemove', ev => {
    const h = Math.round(x.invert(d3().pointer(ev)[0])), r = d.find(v => v.h === h);
    if (r) tip(ev, th(`${h} year${h > 1 ? 's' : ''} ahead · ${r.n} forecasts`) + keys.map(k => row(BASELINES[k][0], r[k] + '%', BASELINES[k][1])).join(''));
  }).on('mouseleave', hideTip);
  const o = BT.overall;
  const extra = [o.ets != null ? `statsmodels ETS ${o.ets}%` : null, o.prophet != null ? `Prophet ${o.prophet}%` : null].filter(Boolean).join(', ');
  setText('acc', { insight: `Across ${o.n.toLocaleString()} backtest forecasts, our model's error is <b>${o.holt}%</b>, level with the hard-to-beat no-change baseline (${o.naive}%) and far better than a straight-line trend (${o.trend}%)${extra ? ` and the library baselines (${extra})` : ''}. It also adds what no-change cannot: a trend and honest uncertainty.` });
}
function renderCov() {
  const d = BT.by_h, H = 250, M = { t: 14, r: 12, b: 30, l: 40 };
  legend('cov', [[d3().color(K.model).copy({ opacity: 0.45 }), '80% band held'], [K.model, '95% band held'], [K.text2, 'Target (80% / 95%)', 'dash']]);
  setSql('cov', BT.sql, d.length);
  const f = frame('cov', H, M);
  const x0 = d3().scaleBand(d.map(r => r.h), [0, f.iw]).padding(0.25), x1 = d3().scaleBand(['cover80', 'cover95'], [0, x0.bandwidth()]).padding(0.1), y = d3().scaleLinear([0, 100], [f.ih, 0]);
  gridY(f, y, 5, v => v + '%'); axisX(f, d3().axisBottom(x0).tickFormat(v => v + 'y'));
  const g = f.g.selectAll('g.h').data(d).join('g').attr('transform', r => `translate(${x0(r.h)},0)`);
  g.append('rect').attr('x', x1('cover80')).attr('width', x1.bandwidth()).attr('y', r => y(r.cover80)).attr('height', r => f.ih - y(r.cover80)).attr('fill', K.model).attr('opacity', 0.45);
  g.append('rect').attr('x', x1('cover95')).attr('width', x1.bandwidth()).attr('y', r => y(r.cover95)).attr('height', r => f.ih - y(r.cover95)).attr('fill', K.model);
  [80, 95].forEach(v => f.g.append('line').attr('x2', f.iw).attr('y1', y(v)).attr('y2', y(v)).attr('stroke', K.text2).attr('stroke-dasharray', '4 3'));
  g.append('rect').attr('width', x0.bandwidth()).attr('height', f.ih).attr('fill', 'transparent')
    .on('mousemove', (ev, r) => tip(ev, th(`${r.h} years ahead`) + row('Inside 80% band', r.cover80 + '%') + row('Inside 95% band', r.cover95 + '%'))).on('mouseleave', hideTip);
  const o = BT.overall, cal = BT.calibration;
  setText('cov', { insight: `Overall the bands held <b>${o.cover80}%</b> (80% band) and <b>${o.cover95}%</b> (95% band) of the time. Width factor k = ${cal.k} was chosen on the ${cal.fitted_on_origins.join('/')} backtests; on the unseen 2010/2015 backtests the bands held ${o.holdout_cover80}% / ${o.holdout_cover95}%, so they are slightly cautious.` });
}

// Error map: Plotly bubble chart with Vista bubbles; clicking a bubble cross-filters everything.
function renderErr() {
  const d = BT.by_series, maxP = d3().max(d, s => s.prod_last);
  const region = state.highlight.region;
  const traces = ['Palay', 'Corn'].map(crop => {
    const part = d.filter(s => s.crop === crop);
    return {
      type: 'scatter', mode: 'markers', name: crop, meta: 'vista-bubble',
      x: part.map(s => s.mape_holt), y: part.map(s => s.cover95),
      marker: { size: part.map(s => s.prod_last), sizemode: 'area', sizeref: (2 * maxP) / (56 ** 2), sizemin: 9,
        color: K[crop], opacity: part.map(s => (region ? (s.geo === region ? 1 : 0.3) : 0.9)), line: { color: K[crop], width: 1.5 } },
      customdata: part.map(s => [s.geo, s.crop, s.name, s.mape_naive, s.worst_ape, s.worst_year, s.worst_origin, s.prod_last]),
      hovertemplate: '<b>%{customdata[2]} · %{customdata[1]}</b><br>Model error (1–5 yrs): %{x}%<br>No-change error: %{customdata[3]}%' +
        '<br>95% band held: %{y}%<br>Worst miss: %{customdata[4]}% in %{customdata[5]} (forecast from %{customdata[6]})' +
        '<br>Last-year production: %{customdata[7]:,.0f} t<br><i>Click to load it everywhere</i><extra></extra>',
    };
  });
  const cur = d.find(s => s.geo === S.geo && s.crop === S.crop);
  if (cur) traces.push({ type: 'scatter', mode: 'markers', name: 'Selected series', x: [cur.mape_holt], y: [cur.cover95], hoverinfo: 'skip',
    marker: { size: [cur.prod_last], sizemode: 'area', sizeref: (2 * maxP) / (56 ** 2), sizemin: 9, symbol: 'circle-open',
      color: K.text, line: { width: 2.5, color: K.text } } });
  const top = [...d].sort((a, b) => b.mape_holt - a.mape_holt).slice(0, 4);
  const med = d3().median(d, s => s.mape_holt);
  const el = plot('err-graph', traces, layout(420, {
    xaxis: { title: { text: 'Forecast error, 1–5 years ahead (MAPE, %)', font: titleFont }, rangemode: 'tozero', showgrid: true, gridcolor: P.grid },
    yaxis: { title: { text: "95% band held (%)", font: titleFont }, range: [d3().min(d, s => s.cover95) - 8, 104] },
    shapes: [
      { type: 'line', xref: 'paper', x0: 0, x1: 1, y0: 95, y1: 95, line: { color: K.text2, dash: 'dash', width: 1 } },
      { type: 'line', x0: med, x1: med, yref: 'paper', y0: 0, y1: 1, line: { color: K.axis, dash: 'dot', width: 1 } },
    ],
    annotations: [
      ...top.map(s => ({ x: s.mape_holt, y: s.cover95, text: `${s.name} ${s.crop.toLowerCase()}`, showarrow: false, yshift: 16,
        font: { size: 10, color: K.text2 }, bgcolor: 'rgba(255,255,255,0.7)' })),
      { x: med, y: 0, yref: 'paper', yanchor: 'bottom', xanchor: 'left', xshift: 4, showarrow: false, text: 'median error', font: { size: 10, color: K.muted } },
    ],
  }));
  bindClick(el, pt => {
    const [geo, crop, , , , , origin] = pt.customdata;
    setGroup('forecast', { overlay: true, origin, sel: null }, 'forecast-quiet');
    setHighlight({ region: geo === 'PHILIPPINES' ? null : geo, source: 'error_map' });
    setFilters({ crop, region: regionOf(geo), metric: 'production_mt' }, 'error_map');
    $('fan-graph').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  setSql('err', BT.sql, d.length);
  const worst = top[0], best = [...d].sort((a, b) => a.mape_holt - b.mape_holt)[0];
  setText('err', { insight: `Palay is far more predictable than corn. Hardest series: <b>${esc(worst.name)} ${worst.crop.toLowerCase()}</b> (${worst.mape_holt}% error, worst miss ${worst.worst_ape}% in ${worst.worst_year}). Easiest: <b>${esc(best.name)} ${best.crop.toLowerCase()}</b> (${best.mape_holt}%). Click any bubble to inspect it.` });
}

// ------------------------------------------------------------------------- model card
function renderCard() {
  const c = META.config, o = BT.overall, cv = EX.cv.overall;
  const base = [o.ets != null ? `statsmodels ETS ${o.ets}%` : null, o.prophet != null ? `Prophet ${o.prophet}%` : null].filter(Boolean).join(', ');
  $('modelcard').innerHTML = `
  <div><h4>0 · Extract &amp; combine (DuckDB SQL)</h4><p>The two PSA OpenSTAT exports (production, area harvested) are unpivoted from wide year-period columns into one long table: 183,120 rows by croptype, region, province, year and quarter / semester / annual period.</p></div>
  <div><h4>1 · Clean</h4><p>Only annual rows feed the forecast model (quarters and semesters are sub-totals of the same year); numbers are cast and empty duplicate rows dropped (about 23k rows).</p></div>
  <div><h4>2 · Harmonize boundaries</h4><p>Negros Island Region exists only from 2024. Provinces are re-mapped to their latest region for every year, so each region has one consistent 1987–2025 series that still adds up to the national total.</p></div>
  <div><h4>3 · Features (window functions)</h4><p>Yield = production ÷ area, irrigated or yellow share, lags, year-on-year growth and a 5-year moving average with SQL <code>LAG</code> / <code>AVG OVER</code>: 1,404 rows (18 areas × 2 crops × 39 years).</p></div>
  <div><h4>4 · Forecast model</h4><p>Damped-trend exponential smoothing on log yield and log area, combined with a no-change forecast; ${c.n_paths.toLocaleString()} joint bootstrap simulations re-fitted live per request. Horizon up to ${c.horizon_max}.</p></div>
  <div><h4>5 · Uncertainty</h4><p>80% and 95% intervals come from the simulations; width calibrated (k = ${c.interval_k}) on early backtests. Overall the bands held ${o.cover80}% / ${o.cover95}% of the time.</p></div>
  <div><h4>6 · Baselines</h4><p>Backtest MAPE: our model ${o.holt}%, no change ${o.naive}%, straight-line trend ${o.trend}%${base ? `, ${base}` : ''}.</p></div>
  <div><h4>7 · Driver model &amp; XAI</h4><p>Histogram gradient boosting on log yield with monotonic constraints. Rolling-origin CV MAPE ${cv.gbm.mape}% (ridge ${cv.ridge.mape}%). Exact interventional SHAP over all 64 feature subsets; partial dependence for the main drivers.</p></div>
  <div><h4>8 · What-If engine</h4><p>Sliders apply deterministic multipliers to every simulated path: extra yield / area growth, a one-year shock and an irrigated / yellow share change whose effect comes from the driver model. Damping φ and trend weight re-fit the model.</p></div>
  <div><h4>Limitations</h4><p>No climate, price, input or policy variables are in the data, so scenarios are assumptions, not causal predictions. 25-year forecasts are wide by design; corn series are volatile. 2026 is partial (Q1–Q3) and not used for training.</p></div>`;
  const sqlNames = Object.keys(META.pipeline_sql);
  ['00', '01', '02', '03'].forEach(n => { $('sql-' + n).textContent = META.pipeline_sql[sqlNames.find(k => k.startsWith(n))] || ''; });
}

// ------------------------------------------------------------------------- loading
function status(t) { $('fc-status').textContent = t; }

let seq = 0;
async function loadForecast() {
  const my = ++seq;
  $('fan-graph').classList.add('is-loading');
  try {
    const t0 = performance.now();
    let fc = await api.get('forecast', params(), { key: 'fc-forecast' });
    if (my !== seq) return;
    const stale = !FC || FC.geo !== fc.geo || FC.crop !== fc.crop;
    FC = fc;
    if (S.f.ton && stale) { fc = await api.get('forecast', params(), { key: 'fc-forecast' }); if (my !== seq) return; FC = fc; }
    status(`Live API · model ${FC.ms} ms · round trip ${Math.round(performance.now() - t0)} ms · ${FC.model.n_paths.toLocaleString()} simulated paths`);
    syncForecast(lastHist().prod);
    drawForecast();
  } catch (err) {
    if (!api.isAbort(err)) { status('API error: ' + err.message); console.error(err); }
  } finally {
    $('fan-graph').classList.remove('is-loading');
  }
}
function drawForecast() { if (!FC || !BT) return; renderKPIs(); renderFan(); renderRisk(); renderDist(); }
async function loadExplain() {
  EX = await api.get('explain', { crop: S.crop, geo: S.geo === 'PHILIPPINES' ? null : S.geo, year: S.f.sel }, { key: 'fc-explain' });
  renderSwarm(); renderWF(); renderPDP(); renderCV();
}
async function loadBacktest() {
  BT = await api.get('backtest', { geo: S.geo, crop: S.crop }, { key: 'fc-backtest' });
  BTP = BT.paths || [];
  renderAcc(); renderCov(); renderErr();
}

function selectInstance(geo, year) {
  setGroup('forecast', { sel: year }, 'forecast-quiet');
  setHighlight({ region: geo, source: 'shap' });
  if (regionOf(geo) !== state.region) setFilters({ region: regionOf(geo) }, 'shap');
  else loadExplain().catch(err => { if (!api.isAbort(err)) console.error(err); });
}

export async function init(meta) {
  META = meta;
  $('fc-pdp').innerHTML = [['main_share', 'Irrigated / yellow share'], ['year', 'Year (technology trend)'], ['log_area', 'Area harvested'],
    ['area_yoy', 'Area change vs last year']].map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  $('fc-pdp').addEventListener('change', e => { setGroup('forecast', { pdp: e.target.value }, 'forecast-quiet'); if (EX) renderPDP(); });
  syncForecast();
}

let cardDone = false;
export async function render() {
  try {
    await loadBacktest();
    await Promise.all([loadForecast(), loadExplain()]);
    if (!cardDone && EX && BT) { renderCard(); cardDone = true; }
  } catch (err) {
    if (!api.isAbort(err)) { status('API error: ' + err.message); console.error(err); }
  }
}

export const reloadForecast = () => loadForecast();
export function redraw() {
  if (FC && BT) drawForecast();
  if (EX) { renderSwarm(); renderWF(); renderPDP(); renderCV(); }
  if (BT) { renderAcc(); renderCov(); renderErr(); }
}
export function highlight() { if (EX) renderSwarm(); if (BT) renderErr(); }
