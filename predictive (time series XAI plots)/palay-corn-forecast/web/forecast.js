/* Palay & Corn forecast page (D3 v7).
   Talks to the FastAPI backend (/api/...). If window.__DEMO__ is present (offline demo build),
   the same calls are answered from a precomputed bundle instead. */
(function () {
'use strict';

const DEMO = window.__DEMO__ || null;
const Q = [0.025, 0.05, 0.10, 0.25, 0.50, 0.75, 0.90, 0.95, 0.975];
const QI = { lo95: 0, lo90: 1, lo80: 2, lo50: 3, med: 4, hi50: 5, hi80: 6, hi90: 7, hi95: 8 };
const $ = s => document.querySelector(s);

/* ---------------- state ---------------- */
const DEF = { geo: 'PHILIPPINES', crop: 'Palay', metric: 'prod', horizon: 2050, phi: 'auto', tw: 50, yg: 0, ag: 0, sd: 0, sp: 0, sy: 2030, ton: false, tp: 25 };
const S = Object.assign({}, DEF, { overlay: false, origin: 2015, sel: null, pdp: 'main_share' });
let META, FC, EX, BT, BTP = [];

/* ---------------- API layer ---------------- */
const qs = o => Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
async function getJSON(url) { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); }
function params() {
  return { geo: S.geo, crop: S.crop, horizon: S.horizon, phi: S.phi, trend_weight: S.tw / 100, yield_growth: S.yg, area_growth: S.ag,
    share_delta: S.sd, shock_year: S.sp > 0 ? S.sy : null, shock_pct: S.sp, target: S.ton ? targetValue() : null };
}
const api = {
  meta: () => DEMO ? Promise.resolve(DEMO.meta) : getJSON('api/meta'),
  forecast: p => DEMO ? Promise.resolve(demoForecast(p)) : getJSON('api/forecast?' + qs(p)),
  explain: (crop, geo, year) => DEMO ? Promise.resolve(demoExplain(crop, geo, year)) : getJSON('api/explain?' + qs({ crop, geo, year })),
  backtest: (geo, crop) => DEMO ? Promise.resolve(demoBacktest(geo, crop)) : getJSON('api/backtest?' + qs({ geo, crop })),
};

/* demo mode: identical maths to api/service.py, applied to precomputed quantiles */
function cdfAbove(qv, T) {
  if (T <= qv[0]) return 0.985;
  if (T >= qv[8]) return 0.015;
  for (let i = 0; i < 8; i++) if (T >= qv[i] && T <= qv[i + 1]) { const f = Q[i] + (Q[i + 1] - Q[i]) * (T - qv[i]) / ((qv[i + 1] - qv[i]) || 1); return 1 - f; }
  return 0.5;
}
function shareMult(key, d) {
  const g = DEMO.share.deltas, m = DEMO.share.by[key];
  if (!m) return 1;
  if (d <= g[0]) return m[0]; if (d >= g[g.length - 1]) return m[m.length - 1];
  for (let i = 0; i < g.length - 1; i++) if (d >= g[i] && d <= g[i + 1]) return m[i] + (m[i + 1] - m[i]) * (d - g[i]) / (g[i + 1] - g[i]);
  return 1;
}
function demoForecast(p) {
  const key = `${p.geo}|${p.crop}`, F = DEMO.fc[`${key}|${p.phi}`], H = DEMO.hist[key];
  const last = H[H.length - 1].year, h = Math.min(p.horizon, 2050) - last, w = p.trend_weight;
  const fc = [];
  for (let i = 0; i < h; i++) {
    const t = i + 1, yr = last + t;
    const wy = Math.exp((1 - w) * F.dy[i]), wa = Math.exp((1 - w) * F.da[i]);
    let my = Math.pow(1 + p.yield_growth / 100, t) * shareMult(key, p.share_delta * Math.min(1, t / (2050 - last)));
    if (p.shock_pct && p.shock_year === yr) my *= 1 - p.shock_pct / 100;
    const ma = Math.pow(1 + p.area_growth / 100, t);
    const prod = F.qp.map(q => q[i] * wy * wa * my * ma);
    fc.push({ year: yr, prod, yield: F.qy.map(q => q[i] * wy * my), area: F.qa.map(q => q[i] * wa * ma),
      base_prod_median: F.qp[4][i] * wy * wa, p_target: p.target ? cdfAbove(prod, p.target) : null });
  }
  const end = fc[fc.length - 1].prod, lastP = H[H.length - 1].prod;
  return { geo: p.geo, crop: p.crop, history: H, forecast: fc, quantiles: Q, demo: true,
    summary: { horizon: p.horizon, median: end[4], p10: end[2], p90: end[6], p025: end[0], p975: end[8],
      cagr_pct: (Math.pow(end[4] / lastP, 1 / h) - 1) * 100, p_target_end: p.target ? cdfAbove(end, p.target) : null,
      first_cross: p.target ? (fc.find(r => r.prod[4] >= p.target) || {}).year || null : null },
    model: Object.assign({}, F.model, { trend_weight: w, interval_k: DEMO.meta.config.interval_k, n_paths: 2000, phi_mode: p.phi === 'auto' ? 'auto' : 'fixed' }),
    sql: { query: DEMO.series_sql, params: [p.geo, p.crop] }, ms: 0 };
}
function demoExplain(crop, geo, year) {
  const E = DEMO.explain[crop];
  let sel = null;
  if (geo) { const c = E.beeswarm.filter(i => i.geo === geo); if (c.length) sel = c.find(i => i.year === year) || c.reduce((a, b) => b.year > a.year ? b : a); }
  return Object.assign({}, E, { selected: sel });
}
function demoBacktest(geo, crop) {
  const B = Object.assign({}, DEMO.backtest);
  B.paths = (DEMO.backtest.paths_all[`${geo}|${crop}`] || []).map(p => ({ origin: p[0], year: p[1], median: p[2], lo80: p[3], hi80: p[4], actual: p[5] }));
  return B;
}

/* ---------------- formatting & colors ---------------- */
const fT = v => v == null || !isFinite(v) ? '–' : Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : Math.round(v).toLocaleString('en-US');
const fY = v => v == null || !isFinite(v) ? '–' : v.toFixed(2);
const fP = (v, d = 0) => v == null || !isFinite(v) ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d) + '%';
const fPr = v => v == null ? '–' : v >= 0.98 ? '>97%' : v <= 0.02 ? '<3%' : Math.round(v * 100) + '%';
const UNIT = { prod: 't', yield: 't/ha', area: 'ha' }, MLAB = { prod: 'Production', yield: 'Yield', area: 'Area harvested' };
const fM = (m, v) => m === 'yield' ? fY(v) + ' t/ha' : fT(v) + ' ' + UNIT[m];
const poss = s => s + (/s$/i.test(s) ? "'" : "'s");
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let C = {};
function readColors() {
  const cs = getComputedStyle(document.documentElement), v = k => cs.getPropertyValue(k).trim();
  C = { text: v('--text'), text2: v('--text2'), muted: v('--muted'), grid: v('--grid'), axis: v('--axis'), surface: v('--surface'), ctx: v('--ctx'),
    up: v('--up'), down: v('--down'), mid: v('--mid'), model: v('--model'), warn: v('--warn'),
    Palay: v('--palay'), Palay2: v('--palay2'), Corn: v('--corn'), Corn2: v('--corn2') };
}
const cc = () => C[S.crop];
const geoName = g => (META.geos.find(x => x.id === g) || { name: g }).name;
const lastHist = () => FC.history[FC.history.length - 1];
const targetValue = () => FC ? lastHist().prod * (1 + S.tp / 100) : null;
const shareWord = () => S.crop === 'Palay' ? 'Irrigated share' : 'Yellow-corn share';
const div = (c, v) => c < 0.5 ? d3.interpolateLab(C.up, C.mid)(c * 2) : d3.interpolateLab(C.mid, C.down)((c - 0.5) * 2);

/* ---------------- chart helpers ---------------- */
function frame(id, h, m) {
  const el = document.getElementById(id); el.innerHTML = '';
  const w = Math.max(280, el.clientWidth);
  const svg = d3.select(el).append('svg').attr('width', w).attr('height', h);
  return { el, svg, g: svg.append('g').attr('transform', `translate(${m.l},${m.t})`), w, h, iw: w - m.l - m.r, ih: h - m.t - m.b };
}
function empty(id, h, msg) { document.getElementById(id).innerHTML = `<div class="empty" style="height:${h}px">${msg}</div>`; }
function gridY(f, y, n, fmt) {
  const a = f.g.append('g').attr('class', 'ax').call(d3.axisLeft(y).ticks(n).tickSize(-f.iw).tickFormat(fmt).tickPadding(8));
  a.select('.domain').remove(); a.selectAll('.tick line').attr('stroke', C.grid); a.selectAll('text').attr('fill', C.muted); return a;
}
function axisX(f, ax) {
  const a = f.g.append('g').attr('class', 'ax').attr('transform', `translate(0,${f.ih})`).call(ax.tickSizeOuter(0).tickPadding(7));
  a.select('.domain').attr('stroke', C.axis); a.selectAll('.tick line').attr('stroke', C.axis); a.selectAll('text').attr('fill', C.muted); return a;
}
function txt(f, x, y, s, o = {}) {
  return f.g.append('text').attr('x', x).attr('y', y).attr('fill', o.fill || C.muted).attr('text-anchor', o.anchor || 'start')
    .attr('class', o.halo ? 'halo' : null).style('font-size', (o.size || 11) + 'px').style('font-weight', o.bold ? 600 : 400).text(s);
}
function legend(id, items) {
  document.getElementById(id).innerHTML = items.map(([c, t, k]) => k === 'dash' ? `<span><i class="sw dash" style="border-top-color:${c}"></i>${t}</span>`
    : k === 'band' ? `<span><i class="sw band" style="background:${c}"></i>${t}</span>` : k === 'html' ? `<span>${t}</span>`
      : `<span><i class="sw" style="background:${c};${k === 'dot' ? 'border-radius:50%' : ''}"></i>${t}</span>`).join('');
}
const TIP = $('#tip');
function tip(ev, html) {
  TIP.innerHTML = html; TIP.classList.add('on');
  const r = TIP.getBoundingClientRect(); let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 14; if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - 14;
  TIP.style.transform = `translate(${Math.max(4, x)}px,${Math.max(4, y)}px)`;
}
const hideTip = () => TIP.classList.remove('on');
const th = t => `<div class="th">${t}</div>`, row = (k, v, sw) => `<div class="tr"><span>${sw ? `<i style="background:${sw}"></i>` : ''}${k}</span><b>${v}</b></div>`, tf = t => `<div class="tf">${t}</div>`;
const sqlFill = (q, ps) => { let i = 0; return q.replace(/\?/g, () => `'${String(ps[i++]).replace(/'/g, "''")}'`); };

/* ---------------- KPIs ---------------- */
function renderKPIs() {
  const m = S.metric, endRow = FC.forecast[FC.forecast.length - 1], q = endRow[m], last = lastHist()[m];
  const ser = (BT.by_series || []).find(s => s.geo === S.geo && s.crop === S.crop);
  const k4 = S.ton && m === 'prod'
    ? { l: `Chance of reaching target by ${S.horizon}`, v: fPr(endRow.p_target), s: `Target ${fT(targetValue())} t (${fP(S.tp)} vs ${lastHist().year})` }
    : { l: 'Backtest error, this series', v: ser ? ser.mape_holt.toFixed(1) + '%' : '–', s: ser ? `1–5 yrs ahead · 95% band held ${ser.cover95.toFixed(0)}% of the time` : '' };
  const cards = [
    { l: `${MLAB[m]} in ${S.horizon} (median)`, v: fM(m, q[4]), s: `${fP((q[4] / last - 1) * 100)} vs ${lastHist().year} (${fM(m, last)})` },
    { l: '80% prediction interval', v: `${m === 'yield' ? fY(q[2]) : fT(q[2])} – ${m === 'yield' ? fY(q[6]) : fT(q[6])}`, s: `4 in 5 simulated futures land here (${UNIT[m]})` },
    { l: '95% prediction interval', v: `${m === 'yield' ? fY(q[0]) : fT(q[0])} – ${m === 'yield' ? fY(q[8]) : fT(q[8])}`, s: `Growth ${FC.summary.cagr_pct != null ? fP(FC.summary.cagr_pct, 2) : '–'} per year (median production)` },
    k4];
  $('#kpis').innerHTML = cards.map(c => `<div class="kpi"><div class="l">${c.l}</div><div class="v">${c.v}</div><div class="s">${c.s}</div></div>`).join('');
}

/* ---------------- 1. Fan chart ---------------- */
function renderFan() {
  const id = 'ch-fan', H = 380, M = { t: 22, r: 92, b: 28, l: 60 }, m = S.metric;
  const hist = FC.history.map(r => ({ y: r.year, v: r[m], ma: r.ma5, adj: r.adjusted })), fc = FC.forecast;
  const last = hist[hist.length - 1];
  const scen = S.yg || S.ag || S.sd || S.sp;
  const ov = S.overlay && m === 'prod' ? BTP.filter(p => p.origin === S.origin) : [];
  legend('lg-fan', [[cc(), 'Actual', 'dot'], ...(m === 'prod' ? [[C.muted, '5-yr moving average', 'dash']] : []), [cc(), 'Median forecast'],
    [d3.color(cc()).copy({ opacity: .45 }), '80% interval', 'band'], [d3.color(cc()).copy({ opacity: .18 }), '95% interval', 'band'],
    ...(scen && m === 'prod' ? [[C.text2, 'Baseline (no scenario)', 'dash']] : []), ...(S.ton && m === 'prod' ? [[C.warn, 'Target', 'dash']] : []),
    ...(ov.length ? [[C.model, `Forecast made in ${S.origin}`, 'dash']] : [])]);
  const f = frame(id, H, M);
  const x = d3.scaleLinear([hist[0].y, S.horizon], [0, f.iw]);
  const top = d3.max([...hist.map(d => d.v), ...fc.map(r => r[m][8]), ...(S.ton && m === 'prod' ? [targetValue()] : []), ...ov.map(p => p.hi80)]);
  const cap = d3.max(hist, d => d.v) * 3, clipped = top > cap;               // keep history readable when bands explode
  const y = d3.scaleLinear([0, Math.min(top, cap) * 1.05], [f.ih, 0]).nice();
  gridY(f, y, 6, m === 'yield' ? d => d.toFixed(1) : fT);
  const cid = 'fanclip'; f.svg.append('clipPath').attr('id', cid).append('rect').attr('x', 0).attr('y', -2).attr('width', f.iw + 1).attr('height', f.ih + 2);
  axisX(f, d3.axisBottom(x).ticks(Math.min(14, f.iw / 60)).tickFormat(d3.format('d')));
  txt(f, -M.l + 4, -8, `${MLAB[m]} (${UNIT[m]})`);
  // forecast region background + divider
  f.g.append('rect').attr('x', x(last.y)).attr('width', f.iw - x(last.y)).attr('height', f.ih).attr('fill', C.grid).attr('opacity', .35);
  f.g.append('line').attr('x1', x(last.y)).attr('x2', x(last.y)).attr('y2', f.ih).attr('stroke', C.axis).attr('stroke-dasharray', '3 3');
  txt(f, x(last.y) + 6, 12, 'Forecast →', { fill: C.text2 });
  // fans (anchored at the last actual value)
  const anchor = { year: last.y, q: Array(9).fill(last.v) };
  const pts = [anchor, ...fc.map(r => ({ year: r.year, q: r[m] }))];
  const band = (lo, hi, op) => f.g.append('path').datum(pts).attr('clip-path', `url(#${cid})`).attr('fill', cc()).attr('opacity', op)
    .attr('d', d3.area().x(d => x(d.year)).y0(d => y(d.q[lo])).y1(d => y(d.q[hi])).curve(d3.curveMonotoneX));
  band(QI.lo95, QI.hi95, .16); band(QI.lo80, QI.hi80, .32);
  if (scen && m === 'prod') f.g.append('path').datum([{ year: last.y, v: last.v }, ...fc.map(r => ({ year: r.year, v: r.base_prod_median }))])
    .attr('fill', 'none').attr('stroke', C.text2).attr('stroke-width', 1.5).attr('stroke-dasharray', '5 4').attr('d', d3.line().x(d => x(d.year)).y(d => y(d.v)));
  f.g.append('path').datum(pts).attr('fill', 'none').attr('stroke', cc()).attr('stroke-width', 2.4).attr('d', d3.line().x(d => x(d.year)).y(d => y(d.q[4])).curve(d3.curveMonotoneX));
  // history
  if (m === 'prod') f.g.append('path').datum(hist.filter(d => d.ma != null)).attr('fill', 'none').attr('stroke', C.muted).attr('stroke-width', 1.5).attr('stroke-dasharray', '4 3')
    .attr('d', d3.line().x(d => x(d.y)).y(d => y(d.ma)));
  f.g.append('path').datum(hist).attr('fill', 'none').attr('stroke', cc()).attr('stroke-width', 1.4).attr('opacity', .55).attr('d', d3.line().x(d => x(d.y)).y(d => y(d.v)));
  f.g.selectAll('circle.h').data(hist).join('circle').attr('class', 'h').attr('cx', d => x(d.y)).attr('cy', d => y(d.v)).attr('r', 3).attr('fill', cc()).attr('stroke', C.surface).attr('stroke-width', 1);
  // backtest overlay (cross-filter target)
  if (ov.length) {
    const op = [{ year: S.origin, median: hist.find(d => d.y === S.origin).v, lo80: hist.find(d => d.y === S.origin).v, hi80: hist.find(d => d.y === S.origin).v }, ...ov];
    f.g.append('path').datum(op).attr('fill', C.model).attr('opacity', .15).attr('d', d3.area().x(d => x(d.year)).y0(d => y(d.lo80)).y1(d => y(d.hi80)));
    f.g.append('path').datum(op).attr('fill', 'none').attr('stroke', C.model).attr('stroke-width', 2).attr('stroke-dasharray', '6 3').attr('d', d3.line().x(d => x(d.year)).y(d => y(d.median)));
    f.g.selectAll('circle.ov').data(ov).join('circle').attr('class', 'ov').attr('cx', d => x(d.year)).attr('cy', d => y(d.actual)).attr('r', 6)
      .attr('fill', 'none').attr('stroke', d => d.actual < d.lo80 || d.actual > d.hi80 ? C.down : C.model).attr('stroke-width', 1.8);
    f.g.append('line').attr('x1', x(S.origin)).attr('x2', x(S.origin)).attr('y2', f.ih).attr('stroke', C.model).attr('stroke-dasharray', '2 3');
    txt(f, x(S.origin) + 4, f.ih - 6, `forecast made in ${S.origin}`, { fill: C.model, halo: true });
  }
  // target + shock annotations
  if (S.ton && m === 'prod') {
    const T = targetValue();
    f.g.append('line').attr('x1', 0).attr('x2', f.iw).attr('y1', y(T)).attr('y2', y(T)).attr('stroke', C.warn).attr('stroke-width', 1.5).attr('stroke-dasharray', '6 4');
    txt(f, f.iw + 6, y(T) + 4, `Target ${fT(T)}`, { fill: C.warn, bold: true });
    const fx = FC.summary.first_cross;
    if (fx) { f.g.append('circle').attr('cx', x(fx)).attr('cy', y(T)).attr('r', 5).attr('fill', C.warn).attr('stroke', C.surface).attr('stroke-width', 2);
      txt(f, x(fx) - 8, y(T) - 10, `median reaches it in ${fx}`, { fill: C.text, anchor: 'end', halo: true, bold: true }); }
  }
  if (S.sp > 0 && S.sy <= S.horizon) {
    f.g.append('line').attr('x1', x(S.sy)).attr('x2', x(S.sy)).attr('y2', f.ih).attr('stroke', C.down).attr('stroke-dasharray', '2 3');
    txt(f, x(S.sy), f.ih - 6, `−${S.sp}% shock`, { fill: C.down, anchor: 'middle', halo: true });
  }
  // end labels
  const e = fc[fc.length - 1][m];
  txt(f, f.iw + 6, y(e[4]) + 4, fM(m, e[4]).replace(' ' + UNIT[m], ''), { fill: C.text, bold: true });
  if (!clipped) txt(f, f.iw + 6, y(e[8]) + 4, '95%', {}); txt(f, f.iw + 6, y(e[0]) + 4, '95%', {});
  if (clipped) txt(f, f.iw - 4, 12, `↑ 95% band continues to ${m === 'yield' ? fY(top) : fT(top)} (axis capped)`, { anchor: 'end', fill: C.text2, halo: true });
  // hover
  const hv = f.g.append('line').attr('y2', f.ih).attr('stroke', C.text2).style('display', 'none').style('pointer-events', 'none');
  f.g.append('rect').attr('width', f.iw).attr('height', f.ih).attr('fill', 'transparent')
    .on('mousemove', ev => {
      const yr = Math.round(x.invert(d3.pointer(ev)[0])); hv.style('display', null).attr('x1', x(yr)).attr('x2', x(yr));
      const hr = hist.find(d => d.y === yr), fr = fc.find(r => r.year === yr), o = ov.find(p => p.year === yr);
      if (hr) tip(ev, th(`${yr} · actual`) + row(MLAB[m], fM(m, hr.v), cc()) + (m === 'prod' && hr.ma ? row('5-yr average', fT(hr.ma) + ' t') : '')
        + (o ? row(`Forecast made in ${S.origin}`, fT(o.median) + ' t', C.model) + row('Error', fP((o.median / o.actual - 1) * 100, 1)) : '')
        + (hr.adj ? tf('Region boundary harmonized to the 2024 map') : ''));
      else if (fr) tip(ev, th(`${yr} · forecast`) + row('Median', fM(m, fr[m][4]), cc()) + row('80% interval', `${fM(m, fr[m][2])} – ${fM(m, fr[m][6])}`)
        + row('95% interval', `${fM(m, fr[m][0])} – ${fM(m, fr[m][8])}`) + (scen && m === 'prod' ? row('Baseline median', fT(fr.base_prod_median) + ' t', C.text2) : '')
        + (fr.p_target != null && m === 'prod' ? row('P(≥ target)', fPr(fr.p_target)) : ''));
    }).on('mouseleave', () => { hv.style('display', 'none'); hideTip(); });
  // text
  const s = FC.summary, med = e[4], ch = (med / last.v - 1) * 100;
  let ins = `By <b>${S.horizon}</b>, ${esc(poss(geoName(S.geo)))} ${S.crop.toLowerCase()} ${MLAB[m].toLowerCase()} is most likely around <b>${fM(m, med)}</b> (${fP(ch)} vs ${last.y}), with an 80% chance of falling between ${fM(m, e[2])} and ${fM(m, e[6])}.`;
  if (scen && m === 'prod') ins += ` Your scenario moves the ${S.horizon} median by <b>${fP((med / fc[fc.length - 1].base_prod_median - 1) * 100)}</b> against the baseline.`;
  if (ov.length) { const mape = d3.mean(ov, d => Math.abs(d.median / d.actual - 1) * 100); ins += ` The ${S.origin} backtest missed by <b>${mape.toFixed(1)}%</b> on average; ${ov.filter(d => d.actual < d.lo80 || d.actual > d.hi80).length} of ${ov.length} actual years fell outside its 80% band (red rings).`; }
  $('#in-fan').innerHTML = ins;
  $('#ctx-fan').textContent = `${S.crop} · ${geoName(S.geo)} · ${hist[0].y}–${S.horizon}`;
  const md = FC.model;
  $('#fan-model').innerHTML = `Damped-trend exponential smoothing on log yield and log area (production = yield × area), combined ${Math.round(md.trend_weight * 100)}/${100 - Math.round(md.trend_weight * 100)} with a no-change forecast; ${md.n_paths.toLocaleString()} bootstrap simulations, interval width calibrated ×${md.interval_k} on backtests. Fitted here: yield α=${md.yield.alpha}, φ=${md.yield.phi}; area α=${md.area.alpha}, φ=${md.area.phi}${md.phi_mode === 'fixed' ? ' (φ fixed by you)' : ''}.`;
  $('#sql-fan').textContent = `-- ${FC.demo ? 'demo bundle (same query, precomputed)' : `executed by ${META.engine} in the API`} · returns ${FC.history.length} rows\n` + sqlFill(FC.sql.query, FC.sql.params);
}

/* ---------------- 2. Risk curve ---------------- */
function renderRisk() {
  const id = 'ch-risk', H = 230, M = { t: 14, r: 16, b: 28, l: 44 };
  $('#ctx-risk').textContent = S.ton ? `target ${fT(targetValue())} t` : '';
  if (!S.ton) { empty(id, H, 'Turn on “Production target” in the sidebar to see the probability of reaching it.'); $('#in-risk').innerHTML = ''; return; }
  const d = FC.forecast.map(r => ({ y: r.year, p: r.p_target }));
  const f = frame(id, H, M);
  const x = d3.scaleLinear([d[0].y, d[d.length - 1].y], [0, f.iw]), y = d3.scaleLinear([0, 1], [f.ih, 0]);
  gridY(f, y, 4, d3.format('.0%')); axisX(f, d3.axisBottom(x).ticks(6).tickFormat(d3.format('d')));
  f.g.append('path').datum(d).attr('fill', C.warn).attr('opacity', .15).attr('d', d3.area().x(v => x(v.y)).y0(f.ih).y1(v => y(v.p)));
  f.g.append('path').datum(d).attr('fill', 'none').attr('stroke', C.warn).attr('stroke-width', 2.2).attr('d', d3.line().x(v => x(v.y)).y(v => y(v.p)));
  f.g.append('line').attr('x2', f.iw).attr('y1', y(.5)).attr('y2', y(.5)).attr('stroke', C.text2).attr('stroke-dasharray', '4 3');
  txt(f, 4, y(.5) - 5, '50%: as likely as not', { fill: C.text2 });
  const cross = d.find(v => v.p >= .5);
  if (cross) { f.g.append('circle').attr('cx', x(cross.y)).attr('cy', y(cross.p)).attr('r', 4.5).attr('fill', C.warn).attr('stroke', C.surface).attr('stroke-width', 2); }
  f.g.append('rect').attr('width', f.iw).attr('height', f.ih).attr('fill', 'transparent').on('mousemove', ev => {
    const yr = Math.round(x.invert(d3.pointer(ev)[0])), r = d.find(v => v.y === yr); if (r) tip(ev, th(String(yr)) + row('P(production ≥ target)', fPr(r.p)));
  }).on('mouseleave', hideTip);
  const pe = d[d.length - 1].p;
  $('#in-risk').innerHTML = cross ? `Reaching <b>${fT(targetValue())} t</b> becomes more likely than not in <b>${cross.y}</b>; by ${d[d.length - 1].y} the chance is <b>${fPr(pe)}</b>.`
    : `Under these settings the target stays unlikely: the chance is only <b>${fPr(pe)}</b> by ${d[d.length - 1].y}.`;
}

/* ---------------- 3. Distribution at horizon ---------------- */
function renderDist() {
  const id = 'ch-dist', H = 210, M = { t: 18, r: 20, b: 30, l: 96 };
  const end = FC.forecast[FC.forecast.length - 1], L = lastHist();
  const rows = ['prod', 'yield', 'area'].map(k => ({ k, q: end[k].map(v => (v / L[k] - 1) * 100) }));
  $('#t-dist').textContent = S.horizon; $('#ctx-dist').textContent = `% change vs ${L.year}`;
  const f = frame(id, H, M);
  const lo = Math.min(-10, d3.min(rows, r => r.q[0])), hi = Math.max(10, d3.max(rows, r => r.q[8]));
  const x = d3.scaleLinear([lo, hi], [0, f.iw]).nice(), yb = d3.scaleBand(rows.map(r => r.k), [0, f.ih]).padding(.35);
  axisX(f, d3.axisBottom(x).ticks(7).tickFormat(v => (v > 0 ? '+' : '') + v + '%'));
  f.g.append('line').attr('x1', x(0)).attr('x2', x(0)).attr('y2', f.ih).attr('stroke', C.text2).attr('stroke-dasharray', '3 3');
  txt(f, x(0), -6, `${L.year} level`, { anchor: 'middle', fill: C.text2 });
  const g = f.g.selectAll('g.r').data(rows).join('g').attr('transform', r => `translate(0,${yb(r.k)})`);
  const bh = yb.bandwidth();
  [[0, 8, .18], [2, 6, .38], [3, 5, .7]].forEach(([a, b, o]) => g.append('rect').attr('x', r => x(r.q[a])).attr('width', r => Math.max(1, x(r.q[b]) - x(r.q[a]))).attr('height', bh).attr('rx', 3).attr('fill', cc()).attr('opacity', o));
  g.append('rect').attr('x', r => x(r.q[4]) - 1.5).attr('width', 3).attr('y', -3).attr('height', bh + 6).attr('fill', C.text);
  g.append('text').attr('x', -10).attr('y', bh / 2).attr('dy', '.35em').attr('text-anchor', 'end').attr('fill', C.text2).style('font-size', '12px').text(r => MLAB[r.k]);
  g.append('text').attr('x', r => x(r.q[8]) + 6).attr('y', bh / 2).attr('dy', '.35em').attr('fill', C.text).style('font-size', '11.5px').text(r => fP(r.q[4]));
  g.append('rect').attr('x', -M.l).attr('width', f.w).attr('height', bh).attr('fill', 'transparent').on('mousemove', (ev, r) => tip(ev, th(`${MLAB[r.k]} in ${S.horizon}`)
    + row('Median', `${fM(r.k, end[r.k][4])} (${fP(r.q[4])})`) + row('50% range', `${fP(r.q[3])} to ${fP(r.q[5])}`) + row('80% range', `${fP(r.q[2])} to ${fP(r.q[6])}`) + row('95% range', `${fP(r.q[0])} to ${fP(r.q[8])}`)))
    .on('mouseleave', hideTip);
  const pr = rows[0].q, pDown = FC.forecast.length ? cdfBelow0(end.prod, L.prod) : null;
  $('#in-dist').innerHTML = `Median production change by ${S.horizon}: <b>${fP(pr[4])}</b>. Chance that production ends <i>below</i> today's level: <b>${fPr(pDown)}</b>. Yield carries most of the growth${rows[2].q[4] < rows[1].q[4] ? ', while area adds less' : ''}.`;
}
function cdfBelow0(qv, T) { return 1 - cdfAbove(qv, T); }

/* ---------------- 4. SHAP beeswarm ---------------- */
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
  legend('lg-swarm', [[0, `<span>Feature value: low</span><i class="sw" style="width:90px;height:8px;background:linear-gradient(90deg,${div(0)},${div(.5)},${div(1)})"></i><span>high</span>`, 'html'], [C.text, 'Selected region-year', 'dot']]);
  const f = frame('ch-swarm', H, M);
  const all = E.beeswarm.flatMap(i => rowsF.map(fn => i.shap[F.indexOf(fn)]));
  const ext = d3.max(all, v => Math.abs(v)) * 1.05;
  const x = d3.scaleLinear([-ext, ext], [0, f.iw]);
  axisX(f, d3.axisBottom(x).ticks(7).tickFormat(v => (v > 0 ? '+' : '') + Math.round(v * 100) + '%'));
  txt(f, f.iw, f.ih + 28, 'SHAP value (≈ % change in predicted yield) →', { anchor: 'end' });
  f.g.append('line').attr('x1', x(0)).attr('x2', x(0)).attr('y2', f.ih).attr('stroke', C.axis);
  const R = 2.6, sel = E.selected;
  rowsF.forEach((fn, ri) => {
    const j = F.indexOf(fn), vals = E.beeswarm.map(i => i.x[j]), [vmin, vmax] = d3.extent(vals);
    const cy = ri * RH + RH / 2;
    f.g.append('line').attr('x2', f.iw).attr('y1', cy).attr('y2', cy).attr('stroke', C.grid);
    f.g.append('text').attr('x', -10).attr('y', cy).attr('dy', '.35em').attr('text-anchor', 'end').attr('fill', C.text2).style('font-size', '12px').text(E.labels[fn]);
    // dodge layout
    const pts = E.beeswarm.map(i => ({ i, px: x(i.shap[j]), c: (i.x[j] - vmin) / ((vmax - vmin) || 1) })).sort((a, b) => a.px - b.px);
    const placed = [];
    pts.forEach(p => {
      let off = 0, k = 0;
      for (;;) {
        const tryY = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * R * 1.9;
        if (!placed.some(q => Math.abs(q.px - p.px) < R * 2 && Math.abs(q.oy - tryY) < R * 1.9)) { off = tryY; break; }
        if (++k > 40) { off = (Math.random() - .5) * RH * .8; break; }
      }
      p.oy = Math.max(-RH / 2 + R, Math.min(RH / 2 - R, off));
      placed.push(p); if (placed.length > 60) placed.shift();
    });
    f.g.append('g').selectAll('circle').data(pts).join('circle').attr('cx', p => p.px).attr('cy', p => cy + p.oy).attr('r', R)
      .attr('fill', p => div(p.c)).attr('opacity', .85).style('cursor', 'pointer')
      .on('mousemove', (ev, p) => tip(ev, th(`${esc(p.i.name)} · ${p.i.year}`) + row(E.labels[fn], featVal(fn, p.i.x[j], E)) + row('Effect on yield', fP(p.i.shap[j] * 100, 1))
        + row('Predicted / actual', `${fY(p.i.pred)} / ${fY(p.i.actual)} t/ha`) + tf('Click to select this region and year')))
      .on('mouseleave', hideTip).on('click', (ev, p) => { hideTip(); selectInstance(p.i.geo, p.i.year); });
    if (sel) { const p = pts.find(q => q.i.geo === sel.geo && q.i.year === sel.year);
      if (p) f.g.append('circle').attr('cx', p.px).attr('cy', cy + p.oy).attr('r', 5.5).attr('fill', 'none').attr('stroke', C.text).attr('stroke-width', 2).style('pointer-events', 'none'); }
  });
  const top = rowsF[0], j = F.indexOf('main_share');
  const hiS = d3.mean(E.beeswarm.filter(i => i.x[j] >= d3.quantile(E.beeswarm.map(q => q.x[j]), .75)), i => i.shap[j]);
  const loS = d3.mean(E.beeswarm.filter(i => i.x[j] <= d3.quantile(E.beeswarm.map(q => q.x[j]), .25)), i => i.shap[j]);
  $('#in-swarm').innerHTML = `<b>${E.labels[top]}</b> is the strongest driver of ${S.crop.toLowerCase()} yield. Regions in the top quarter of ${shareWord().toLowerCase()} get about <b>${fP(hiS * 100)}</b> from it, while the bottom quarter lose about <b>${fP(loS * 100)}</b>.`;
  $('#ctx-swarm').textContent = `${S.crop} · ${E.beeswarm.length} region-years`;
  $('#sql-swarm').textContent = sqlFill(E.sql ? E.sql.query : '', E.sql ? E.sql.params : []);
}

/* ---------------- 5. SHAP waterfall ---------------- */
function renderWF() {
  const E = EX, sel = E.selected;
  if (!sel) { empty('ch-wf', 260, `No driver-model rows for ${esc(geoName(S.geo))}. Pick a region (the national total is not part of the regional model).`); $('#in-wf').innerHTML = ''; $('#ctx-wf').textContent = ''; return; }
  const F = E.features, order = F.map((fn, j) => ({ fn, j, s: sel.shap[j] })).sort((a, b) => Math.abs(b.s) - Math.abs(a.s));
  let cum = E.base; const steps = [{ label: 'Average, all regions', v0: 0, v1: Math.exp(E.base), total: true }];
  order.forEach(o => { steps.push({ label: E.labels[o.fn].replace(/ \(.*\)/, ''), val: featVal(o.fn, sel.x[o.j], E), v0: Math.exp(cum), v1: Math.exp(cum + o.s), s: o.s }); cum += o.s; });
  steps.push({ label: 'Predicted yield', v0: 0, v1: Math.exp(cum), total: true });
  const RH = 30, M = { t: 6, r: 70, b: 26, l: 190 }, H = steps.length * RH + M.t + M.b;
  const f = frame('ch-wf', H, M);
  const vals = steps.flatMap(s => s.total ? [s.v1] : [s.v0, s.v1]).concat([sel.actual]);
  const x = d3.scaleLinear([Math.min(...vals) * .85, Math.max(...vals) * 1.05], [0, f.iw]);
  const yb = d3.scaleBand(steps.map((s, i) => i), [0, f.ih]).padding(.25), bh = yb.bandwidth();
  axisX(f, d3.axisBottom(x).ticks(5).tickFormat(v => v.toFixed(1)));
  txt(f, f.iw, f.ih + 24, 't/ha', { anchor: 'end' });
  const g = f.g.selectAll('g.s').data(steps).join('g').attr('transform', (d, i) => `translate(0,${yb(i)})`);
  g.append('rect').attr('x', d => d.total ? 0 : x(Math.min(d.v0, d.v1))).attr('width', d => Math.max(2, d.total ? x(d.v1) : Math.abs(x(d.v1) - x(d.v0)))).attr('height', bh).attr('rx', 3)
    .attr('fill', d => d.total ? C.ctx : d.s >= 0 ? C.up : C.down);
  g.append('text').attr('x', -10).attr('y', bh / 2 - (0)).attr('dy', d => d.total ? '.35em' : '-.15em').attr('text-anchor', 'end').attr('fill', d => d.total ? C.text : C.text2).style('font-size', '12px').style('font-weight', d => d.total ? 600 : 400).text(d => d.label);
  g.filter(d => !d.total).append('text').attr('x', -10).attr('y', bh / 2).attr('dy', '1.05em').attr('text-anchor', 'end').attr('fill', C.muted).style('font-size', '11px').text(d => '= ' + d.val);
  g.append('text').attr('x', d => x(Math.max(d.v0, d.v1)) + 6).attr('y', bh / 2).attr('dy', '.35em').attr('fill', C.text).style('font-size', '11.5px')
    .text(d => d.total ? fY(d.v1) + ' t/ha' : fP((Math.exp(d.s) - 1) * 100, 1));
  const ia = steps.length - 1;
  f.g.append('line').attr('x1', x(sel.actual)).attr('x2', x(sel.actual)).attr('y1', yb(ia) - 4).attr('y2', yb(ia) + bh + 4).attr('stroke', C.text).attr('stroke-width', 2);
  txt(f, x(sel.actual), yb(ia) - 7, `actual ${fY(sel.actual)}`, { anchor: 'middle', fill: C.text, halo: true });
  const pos = order.filter(o => o.s > 0)[0], neg = order.filter(o => o.s < 0)[0];
  $('#ctx-wf').textContent = `${sel.name} · ${S.crop} · ${sel.year}`;
  $('#in-wf').innerHTML = `${esc(sel.name)} ${sel.year}: predicted <b>${fY(sel.pred)} t/ha</b> (actual ${fY(sel.actual)}). ${pos ? `Biggest lift: <b>${E.labels[pos.fn].replace(/ \(.*\)/, '')}</b> (${fP((Math.exp(pos.s) - 1) * 100)}).` : ''} ${neg ? `Biggest drag: <b>${E.labels[neg.fn].replace(/ \(.*\)/, '')}</b> (${fP((Math.exp(neg.s) - 1) * 100)}).` : ''}`;
}

/* ---------------- 6. PDP ---------------- */
function renderPDP() {
  const E = EX, fn = S.pdp, P = E.pdp[fn], j = E.features.indexOf(fn);
  const H = 260, M = { t: 14, r: 18, b: 36, l: 48 };
  const f = frame('ch-pdp', H, M);
  const xv = E.beeswarm.map(i => i.x[j]);
  const x = d3.scaleLinear(d3.extent([...P.x, ...xv]), [0, f.iw]);
  const y = d3.scaleLinear([d3.min(P.y) * .95, d3.max(P.y) * 1.05], [f.ih, 0]).nice();
  gridY(f, y, 5, v => v.toFixed(1));
  axisX(f, d3.axisBottom(x).ticks(6).tickFormat(v => featVal(fn, v, E)));
  txt(f, -M.l + 4, -4, 'Predicted yield (t/ha)'); txt(f, f.iw, f.ih + 32, E.labels[fn] + ' →', { anchor: 'end' });
  f.g.append('g').selectAll('line').data(xv).join('line').attr('x1', v => x(v)).attr('x2', v => x(v)).attr('y1', f.ih).attr('y2', f.ih - 6).attr('stroke', C.muted).attr('opacity', .25);
  const pts = P.x.map((v, i) => ({ v, y: P.y[i] }));
  f.g.append('path').datum(pts).attr('fill', 'none').attr('stroke', C.model).attr('stroke-width', 2.4).attr('d', d3.line().x(d => x(d.v)).y(d => y(d.y)).curve(d3.curveStepAfter));
  const sel = E.selected;
  if (sel) { const sv = sel.x[j], yy = pts.reduce((a, b) => Math.abs(b.v - sv) < Math.abs(a.v - sv) ? b : a).y;
    f.g.append('circle').attr('cx', x(sv)).attr('cy', y(yy)).attr('r', 5).attr('fill', cc()).attr('stroke', C.surface).attr('stroke-width', 2);
    txt(f, x(sv), y(yy) - 10, `${sel.name} ${sel.year}`, { anchor: 'middle', fill: C.text, halo: true }); }
  f.g.append('rect').attr('width', f.iw).attr('height', f.ih).attr('fill', 'transparent').on('mousemove', ev => {
    const v = x.invert(d3.pointer(ev)[0]), p = pts.reduce((a, b) => Math.abs(b.v - v) < Math.abs(a.v - v) ? b : a);
    tip(ev, th(`${E.labels[fn]} = ${featVal(fn, p.v, E)}`) + row('Average predicted yield', fY(p.y) + ' t/ha'));
  }).on('mouseleave', hideTip);
  const dy = (P.y[P.y.length - 1] / P.y[0] - 1) * 100;
  $('#in-pdp').innerHTML = `Moving <b>${E.labels[fn].replace(/ \(.*\)/, '').toLowerCase()}</b> from ${featVal(fn, P.x[0], E)} to ${featVal(fn, P.x[P.x.length - 1], E)} changes average predicted ${S.crop.toLowerCase()} yield from ${fY(P.y[0])} to ${fY(P.y[P.y.length - 1])} t/ha (<b>${fP(dy)}</b>), holding everything else as observed.`;
}

/* ---------------- 7. CV ---------------- */
function renderCV() {
  const cv = EX.cv, H = 240, M = { t: 14, r: 10, b: 28, l: 40 };
  const keys = [['gbm', 'Gradient boosting (driver model)', C.model], ['ridge', 'Ridge regression', C.ctx], ['naive', "Last year's yield (reference)", C.muted]];
  const f = frame('ch-cv', H, M);
  const x0 = d3.scaleBand(cv.folds.map(d => d.test_years), [0, f.iw]).padding(.25), x1 = d3.scaleBand(keys.map(k => k[0]), [0, x0.bandwidth()]).padding(.12);
  const y = d3.scaleLinear([0, d3.max(cv.folds, d => Math.max(...keys.map(k => d[k[0]].mape))) * 1.15], [f.ih, 0]).nice();
  gridY(f, y, 4, v => v + '%'); axisX(f, d3.axisBottom(x0).tickSize(0));
  const g = f.g.selectAll('g.f').data(cv.folds).join('g').attr('transform', d => `translate(${x0(d.test_years)},0)`);
  keys.forEach(([k, , c]) => g.append('rect').attr('x', x1(k)).attr('width', x1.bandwidth()).attr('y', d => y(d[k].mape)).attr('height', d => f.ih - y(d[k].mape)).attr('rx', 2)
    .attr('fill', k === 'naive' ? 'none' : c).attr('stroke', k === 'naive' ? c : 'none').attr('stroke-dasharray', k === 'naive' ? '3 2' : null)
    .on('mousemove', (ev, d) => tip(ev, th(`Test years ${d.test_years}`) + keys.map(([kk, l, cl]) => row(l, d[kk].mape.toFixed(1) + '% MAPE', cl)).join('') + row('Rows tested', d.n))).on('mouseleave', hideTip));
  txt(f, -M.l + 2, -4, 'MAPE');
  const o = cv.overall;
  $('#in-cv').innerHTML = `Out-of-sample error: gradient boosting <b>${o.gbm.mape}%</b> vs ridge regression ${o.ridge.mape}%, so the non-linear model explains yields about ${Math.round((1 - o.gbm.mape / o.ridge.mape) * 100)}% better. Persistence ("${o.naive.mape}%") is lower because it simply copies last year and explains nothing.`;
  document.getElementById('ch-cv').insertAdjacentHTML('beforeend', `<div class="legend">${keys.map(([, l, c], i) => `<span><i class="sw" style="${i === 2 ? `border:1.5px dashed ${c};background:none` : `background:${c}`}"></i>${l}</span>`).join('')}</div>`);
}

/* ---------------- 8. Diagnostics ---------------- */
function renderAcc() {
  const d = BT.by_h, H = 250, M = { t: 14, r: 70, b: 30, l: 40 };
  legend('lg-acc', [[C.model, 'Our model'], [C.muted, 'No change (naive)', 'dash'], [C.ctx, 'Straight-line trend']]);
  const f = frame('ch-acc', H, M);
  const x = d3.scaleLinear([1, d.length], [0, f.iw]), y = d3.scaleLinear([0, d3.max(d, r => Math.max(r.mape_holt, r.mape_naive, r.mape_trend)) * 1.1], [f.ih, 0]).nice();
  gridY(f, y, 5, v => v + '%'); axisX(f, d3.axisBottom(x).ticks(d.length).tickFormat(v => v + 'y'));
  txt(f, f.iw, f.ih + 28, 'years ahead →', { anchor: 'end' });
  [['mape_trend', C.ctx, null, 'Trend'], ['mape_naive', C.muted, '5 4', 'Naive'], ['mape_holt', C.model, null, 'Model']].forEach(([k, c, dash, lab]) => {
    f.g.append('path').datum(d).attr('fill', 'none').attr('stroke', c).attr('stroke-width', k === 'mape_holt' ? 2.6 : 1.8).attr('stroke-dasharray', dash).attr('d', d3.line().x(r => x(r.h)).y(r => y(r[k])));
    txt(f, f.iw + 6, y(d[d.length - 1][k]) + 4, `${lab} ${d[d.length - 1][k].toFixed(0)}%`, { fill: k === 'mape_holt' ? C.text : C.muted, bold: k === 'mape_holt' });
  });
  f.g.append('rect').attr('width', f.iw).attr('height', f.ih).attr('fill', 'transparent').on('mousemove', ev => {
    const h = Math.round(x.invert(d3.pointer(ev)[0])), r = d.find(v => v.h === h);
    if (r) tip(ev, th(`${h} year${h > 1 ? 's' : ''} ahead · ${r.n} forecasts`) + row('Our model', r.mape_holt + '%', C.model) + row('No change', r.mape_naive + '%', C.muted) + row('Trend', r.mape_trend + '%', C.ctx));
  }).on('mouseleave', hideTip);
  const o = BT.overall;
  $('#in-acc').innerHTML = `Across ${o.n.toLocaleString()} backtest forecasts, our model's error is <b>${o.holt}%</b>, level with the hard-to-beat no-change baseline (${o.naive}%) and far better than a straight-line trend (${o.trend}%). It also adds what no-change cannot: a trend and honest uncertainty.`;
}
function renderCov() {
  const d = BT.by_h, H = 250, M = { t: 14, r: 12, b: 30, l: 40 };
  legend('lg-cov', [[d3.color(C.model).copy({ opacity: .45 }), '80% band held'], [C.model, '95% band held'], [C.text2, 'Target (80% / 95%)', 'dash']]);
  const f = frame('ch-cov', H, M);
  const x0 = d3.scaleBand(d.map(r => r.h), [0, f.iw]).padding(.25), x1 = d3.scaleBand(['cover80', 'cover95'], [0, x0.bandwidth()]).padding(.1), y = d3.scaleLinear([0, 100], [f.ih, 0]);
  gridY(f, y, 5, v => v + '%'); axisX(f, d3.axisBottom(x0).tickFormat(v => v + 'y'));
  const g = f.g.selectAll('g.h').data(d).join('g').attr('transform', r => `translate(${x0(r.h)},0)`);
  g.append('rect').attr('x', x1('cover80')).attr('width', x1.bandwidth()).attr('y', r => y(r.cover80)).attr('height', r => f.ih - y(r.cover80)).attr('fill', C.model).attr('opacity', .45);
  g.append('rect').attr('x', x1('cover95')).attr('width', x1.bandwidth()).attr('y', r => y(r.cover95)).attr('height', r => f.ih - y(r.cover95)).attr('fill', C.model);
  [80, 95].forEach(v => f.g.append('line').attr('x2', f.iw).attr('y1', y(v)).attr('y2', y(v)).attr('stroke', C.text2).attr('stroke-dasharray', '4 3'));
  g.append('rect').attr('width', x0.bandwidth()).attr('height', f.ih).attr('fill', 'transparent').on('mousemove', (ev, r) => tip(ev, th(`${r.h} years ahead`) + row('Inside 80% band', r.cover80 + '%') + row('Inside 95% band', r.cover95 + '%'))).on('mouseleave', hideTip);
  const o = BT.overall, cal = BT.calibration;
  $('#in-cov').innerHTML = `Overall the bands held <b>${o.cover80}%</b> (80% band) and <b>${o.cover95}%</b> (95% band) of the time. Width factor k = ${cal.k} was chosen on the ${cal.fitted_on_origins.join('/')} backtests; on the unseen 2010/2015 backtests the bands held ${o.holdout_cover80}% / ${o.holdout_cover95}%, so they are slightly cautious.`;
}
function renderErr() {
  const d = BT.by_series, H = 380, M = { t: 16, r: 24, b: 40, l: 48 };
  legend('lg-err', [[C.Palay, 'Palay', 'dot'], [C.Corn, 'Corn', 'dot'], [C.text, 'Selected series', 'dot']]);
  const f = frame('ch-err', H, M);
  const x = d3.scaleLinear([0, d3.max(d, s => s.mape_holt) * 1.08], [0, f.iw]).nice(), y = d3.scaleLinear([Math.min(40, d3.min(d, s => s.cover95) - 5), 102], [f.ih, 0]);
  const r = d3.scaleSqrt([0, d3.max(d, s => s.prod_last)], [3, 26]);
  gridY(f, y, 6, v => v + '%'); axisX(f, d3.axisBottom(x).ticks(8).tickFormat(v => v + '%'));
  txt(f, f.iw, f.ih + 34, 'Forecast error, 1–5 years ahead (MAPE) →', { anchor: 'end' }); txt(f, -M.l + 2, -6, '↑ 95% band held');
  f.g.append('line').attr('x2', f.iw).attr('y1', y(95)).attr('y2', y(95)).attr('stroke', C.text2).attr('stroke-dasharray', '4 3');
  const mx = d3.median(d, s => s.mape_holt);
  f.g.append('line').attr('x1', x(mx)).attr('x2', x(mx)).attr('y2', f.ih).attr('stroke', C.axis).attr('stroke-dasharray', '2 3');
  txt(f, x(mx) + 4, f.ih - 6, 'median error', { fill: C.muted });
  const dd = d.slice().sort((a, b) => b.prod_last - a.prod_last);
  f.g.append('g').selectAll('circle').data(dd).join('circle').attr('cx', s => x(s.mape_holt)).attr('cy', s => y(s.cover95)).attr('r', s => r(s.prod_last))
    .attr('fill', s => C[s.crop]).attr('fill-opacity', .55).attr('stroke', s => s.geo === S.geo && s.crop === S.crop ? C.text : C.surface).attr('stroke-width', s => s.geo === S.geo && s.crop === S.crop ? 2.5 : 1).style('cursor', 'pointer')
    .on('mousemove', (ev, s) => tip(ev, th(`${esc(s.name)} · ${s.crop}`) + row('Model error (1–5 yrs)', s.mape_holt + '%') + row('No-change error', s.mape_naive + '%') + row('95% band held', s.cover95 + '%')
      + row('Worst miss', `${s.worst_ape}% in ${s.worst_year} (forecast from ${s.worst_origin})`) + tf('Click to load it in the fan chart with that backtest')))
    .on('mouseleave', hideTip)
    .on('click', (ev, s) => { hideTip(); S.geo = s.geo; S.crop = s.crop; S.metric = 'prod'; S.overlay = true; S.origin = s.worst_origin; S.sel = null; syncControls(); reloadAll(true); });
  d.slice().sort((a, b) => b.mape_holt - a.mape_holt).slice(0, 4).forEach(s => txt(f, x(s.mape_holt), y(s.cover95) - r(s.prod_last) - 4, `${s.name} ${s.crop.toLowerCase()}`, { anchor: 'middle', fill: C.text2, halo: true }));
  const worst = d.slice().sort((a, b) => b.mape_holt - a.mape_holt)[0], best = d.slice().sort((a, b) => a.mape_holt - b.mape_holt)[0];
  $('#in-err').innerHTML = `Palay is far more predictable than corn. Hardest series: <b>${esc(worst.name)} ${worst.crop.toLowerCase()}</b> (${worst.mape_holt}% error, worst miss ${worst.worst_ape}% in ${worst.worst_year}). Easiest: <b>${esc(best.name)} ${best.crop.toLowerCase()}</b> (${best.mape_holt}%). Click any bubble to inspect it.`;
}

/* ---------------- model card ---------------- */
function renderCard() {
  const c = META.config, o = BT.overall, cv = EX.cv.overall;
  $('#modelcard').innerHTML = `
  <div><h4>1 · Extract &amp; clean (DuckDB SQL)</h4><p>${META.engine === 'duckdb' ? 'DuckDB' : 'SQL engine'} reads the raw PSA CSV in-memory. Only annual rows are kept, numbers are cast, and empty duplicate rows are removed (183,120 → ~23k rows).</p></div>
  <div><h4>2 · Transform: harmonize boundaries</h4><p>Negros Island Region exists only from 2024. Provinces are re-mapped to their latest region for every year, so each region has one consistent 1987–2025 series, and regions still add up exactly to the national total.</p></div>
  <div><h4>3 · Features (window functions)</h4><p>Yield = production ÷ area, irrigated or yellow share, lags, year-on-year growth and a 5-year moving average, all computed with SQL <code>LAG</code>/<code>AVG OVER</code>. Output: 1,404 rows (18 areas × 2 crops × 39 years).</p></div>
  <div><h4>4 · Forecast model</h4><p>Damped-trend exponential smoothing on log yield and log area, combined 50/50 with a no-change forecast. 2,000 joint bootstrap simulations per request, re-fitted live in ~70 ms. Horizon up to ${c.horizon_max}.</p></div>
  <div><h4>5 · Uncertainty</h4><p>80% and 95% intervals come from the simulations. Their width is calibrated (k = ${c.interval_k}) on early backtests; overall the bands held ${o.cover80}% / ${o.cover95}% of the time.</p></div>
  <div><h4>6 · Driver model &amp; XAI</h4><p>Histogram gradient boosting on log yield with monotonic constraints (irrigated share and year never lower yield). Rolling-origin CV MAPE ${cv.gbm.mape}% (ridge ${cv.ridge.mape}%). Exact interventional SHAP over all 64 feature subsets; partial dependence for the main drivers.</p></div>
  <div><h4>7 · What-If engine</h4><p>Sliders apply deterministic multipliers to every simulated path: extra yield/area growth, a one-year shock, and an irrigated/yellow share change whose yield effect comes from the driver model. Damping φ and trend weight re-fit the model.</p></div>
  <div><h4>Limitations</h4><p>No climate, price, input or policy variables are in the data, so scenarios are assumptions, not causal predictions. 25-year forecasts are wide by design. Corn series are volatile (bigger errors). 2026 is partial (Q1–Q3) and is not used.</p></div>`;
  ['01', '02', '03'].forEach(n => { $('#sql-' + n).textContent = META.pipeline_sql[Object.keys(META.pipeline_sql).find(k => k.startsWith(n))]; });
}

/* ---------------- controls & loading ---------------- */
function syncControls() {
  $('#f-geo').value = S.geo;
  document.querySelectorAll('#f-crop button').forEach(b => b.classList.toggle('on', b.dataset.v === S.crop));
  document.querySelectorAll('#f-metric button').forEach(b => b.classList.toggle('on', b.dataset.v === S.metric));
  const set = (id, v) => { $(id).value = v; };
  set('#f-h', S.horizon); set('#f-phi', S.phi); set('#f-tw', S.tw); set('#f-yg', S.yg); set('#f-ag', S.ag); set('#f-sd', S.sd); set('#f-sp', S.sp); set('#f-sy', S.sy); set('#f-tp', S.tp);
  $('#f-ton').checked = S.ton; $('#f-ov').checked = S.overlay; $('#f-ovo').value = S.origin; $('#f-ovo').disabled = !S.overlay;
  $('#o-h').textContent = S.horizon; $('#o-tw').textContent = S.tw + '%'; $('#o-yg').textContent = fP(+S.yg, 1) + '/yr'; $('#o-ag').textContent = fP(+S.ag, 1) + '/yr';
  $('#o-sd').textContent = (S.sd > 0 ? '+' : S.sd < 0 ? '−' : '±') + Math.abs(S.sd) + ' pts'; $('#o-sp').textContent = S.sp > 0 ? '−' + S.sp + '% yield' : 'off'; $('#o-sy').textContent = S.sy;
  $('#o-tp').textContent = fP(+S.tp) + (FC ? ` (${fT(targetValue())} t)` : ''); $('#f-tp').disabled = !S.ton;
  $('#l-sd').textContent = `${shareWord()} by 2050`;
}
let timer = null, seq = 0;
function schedule() { clearTimeout(timer); timer = setTimeout(() => loadForecast(), 140); }
async function loadForecast() {
  const my = ++seq; $('#ch-fan').classList.add('busy');
  try {
    const stale = !FC || FC.geo !== S.geo || FC.crop !== S.crop;          // target is relative to this series' 2025 value
    const t0 = performance.now(); const fc = await api.forecast(params()); if (my !== seq) return;
    FC = fc;
    if (S.ton && stale) { const fc2 = await api.forecast(params()); if (my !== seq) return; FC = fc2; }
    status(FC.demo ? 'Demo mode · precomputed bundle' : `Live API · model ${FC.ms} ms · round trip ${Math.round(performance.now() - t0)} ms`, !!FC.demo);
    syncControls(); renderKPIs(); renderFan(); renderRisk(); renderDist();
  } catch (e) { status('API error: ' + e.message, true); console.error(e); }
  $('#ch-fan').classList.remove('busy');
}
async function loadExplain() { EX = await api.explain(S.crop, S.geo, S.sel); renderSwarm(); renderWF(); renderPDP(); renderCV(); }
async function loadBacktest() { const b = await api.backtest(S.geo, S.crop); BT = b; BTP = b.paths || []; renderAcc(); renderCov(); renderErr(); }
async function reloadAll(scroll) {
  await loadBacktest(); await loadForecast(); await loadExplain();
  if (scroll) document.querySelector('#ch-fan').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function selectInstance(geo, year) { const ch = geo !== S.geo; S.geo = geo; S.sel = year; syncControls(); if (ch) reloadAll(false); else loadExplain(); }
function status(t, demo) { $('#status-t').textContent = t; $('#status').classList.toggle('demo', !!demo); }

function wire() {
  const num = (id, key, fn) => $(id).addEventListener('input', e => { S[key] = fn ? fn(e.target.value) : +e.target.value; syncControls(); schedule(); });
  num('#f-h', 'horizon'); num('#f-tw', 'tw'); num('#f-yg', 'yg'); num('#f-ag', 'ag'); num('#f-sd', 'sd'); num('#f-sp', 'sp'); num('#f-sy', 'sy'); num('#f-tp', 'tp');
  $('#f-phi').addEventListener('change', e => { S.phi = e.target.value; schedule(); });
  $('#f-ton').addEventListener('change', e => { S.ton = e.target.checked; if (S.ton) S.metric = 'prod'; syncControls(); schedule(); });
  $('#f-geo').addEventListener('change', e => { S.geo = e.target.value; S.sel = null; reloadAll(); });
  $('#f-crop').addEventListener('click', e => { const b = e.target.closest('button'); if (b && b.dataset.v !== S.crop) { S.crop = b.dataset.v; S.sel = null; syncControls(); reloadAll(); } });
  $('#f-metric').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { S.metric = b.dataset.v; syncControls(); renderKPIs(); renderFan(); } });
  $('#f-ov').addEventListener('change', e => { S.overlay = e.target.checked; syncControls(); renderFan(); });
  $('#f-ovo').addEventListener('change', e => { S.origin = +e.target.value; renderFan(); });
  $('#f-pdp').addEventListener('change', e => { S.pdp = e.target.value; renderPDP(); });
  $('#btn-reset').addEventListener('click', () => { Object.assign(S, { phi: 'auto', tw: 50, yg: 0, ag: 0, sd: 0, sp: 0, sy: 2030, ton: false, tp: 25, horizon: 2050 }); syncControls(); schedule(); });
  $('#btn-theme').addEventListener('click', () => { const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = t;
    try { localStorage.setItem('pc-theme', t); } catch (e) { /* ignore */ } renderEverything(); });
  let lw = 0, rt; new ResizeObserver(en => { const w = Math.round(en[0].contentRect.width); if (w !== lw) { lw = w; clearTimeout(rt); rt = setTimeout(renderEverything, 150); } }).observe(document.querySelector('main'));
}
function renderEverything() { readColors(); if (!FC) return; renderKPIs(); renderFan(); renderRisk(); renderDist(); if (EX) { renderSwarm(); renderWF(); renderPDP(); renderCV(); } if (BT) { renderAcc(); renderCov(); renderErr(); } }

async function init() {
  let t = null; try { t = localStorage.getItem('pc-theme'); } catch (e) { /* ignore */ }
  document.documentElement.dataset.theme = t || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  readColors();
  try { META = await api.meta(); } catch (e) { status('Cannot reach the API. Start it with: uvicorn api.main:app', true); return; }
  const isl = ['Luzon', 'Visayas', 'Mindanao'];
  $('#f-geo').innerHTML = `<option value="PHILIPPINES">Philippines (national)</option>` + isl.map(i => `<optgroup label="${i}">` + META.geos.filter(g => g.island === i).map(g => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('') + '</optgroup>').join('');
  $('#f-ovo').innerHTML = [2000, 2005, 2010, 2015].map(o => `<option value="${o}">from ${o}</option>`).join('');
  $('#f-pdp').innerHTML = [['main_share', 'Irrigated / yellow share'], ['year', 'Year (technology trend)'], ['log_area', 'Area harvested'], ['area_yoy', 'Area change vs last year']].map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  if (DEMO) $('#link-dash').setAttribute('href', 'palay_corn_dashboard.html');
  syncControls(); wire();
  await reloadAll(); renderCard();
}
init();
window.__fc = { S, reloadAll, get FC() { return FC; } };
})();
