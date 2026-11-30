// What-if engine: model inputs and hyperparameters on sliders.
//   Predictive tab: horizon, model type, flexibility, shortfall threshold X, projection, decision threshold, costs
//     (GET /api/predictive/*), and per-feature sliders for one province-year (POST /api/predictive/whatif).
//   Forecast tab: horizon, damping phi, trend weight, growth assumptions, shock year and size, target
//     (GET /api/forecast). All calls are debounced so dragging a slider redraws live without flooding the API.
import * as api from './api.js';
import { state, on, setGroup, predictiveParams, PREDICTIVE_DEFAULTS, FORECAST_DEFAULTS } from './state.js';
import { C, layout, plot, esc } from './palette.js';
import { setSql, setText } from './sqlPreview.js';
import { showWhatIf } from './charts/predictive.js';

const $ = id => document.getElementById(id);

export function debounce(fn, ms) {
  let t = null;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// Debounced setGroup that merges every change made while the timer runs, so no slider move is lost.
function batched(group, ms, topic = group) {
  let pending = {};
  const flush = debounce(() => { const patch = pending; pending = {}; setGroup(group, patch, topic); }, ms);
  return patch => { Object.assign(pending, patch); flush(); };
}

// --------------------------------------------------------------------------------- predictive controls
export function initPredictive(meta) {
  const P = meta.predictive;
  $('p-model').innerHTML = Object.entries(P.models).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  $('p-drop').innerHTML = P.drops.map(d => `<option value="${d}">${Math.round(d * 100)}% under the 3-yr average</option>`).join('');
  const flexLabel = (flex = state.predictive.flex) => {
    const p = state.predictive;
    $('o-flex').textContent = p.model === 'logit' ? `Regularisation C = ${P.flex.logit[flex]}` : `Tree depth = ${P.flex.gbm[flex]}`;
  };
  const sync = () => {
    const p = state.predictive;
    document.querySelectorAll('#p-horizon button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.value === p.horizon)));
    $('p-model').value = p.model;
    $('p-flex').value = p.flex;
    $('p-drop').value = String(p.drop);
    $('p-projection').value = p.projection;
    $('p-threshold').value = p.threshold;
    $('o-threshold').textContent = p.threshold.toFixed(2);
    $('p-cost-fp').value = p.costFp;
    $('p-cost-fn').value = p.costFn;
    flexLabel();
  };
  const set = batched('predictive', 160);
  $('p-horizon').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setGroup('predictive', { horizon: +b.dataset.value }); });
  $('p-model').addEventListener('change', e => setGroup('predictive', { model: e.target.value }));
  $('p-flex').addEventListener('input', e => { flexLabel(+e.target.value); set({ flex: +e.target.value }); });
  $('p-drop').addEventListener('change', e => setGroup('predictive', { drop: +e.target.value }));
  $('p-projection').addEventListener('change', e => setGroup('predictive', { projection: e.target.value }));
  $('p-threshold').addEventListener('input', e => {
    $('o-threshold').textContent = (+e.target.value).toFixed(2);
    set({ threshold: Math.round(+e.target.value * 100) / 100 });
  });
  const cost = (id, key, def) => $(id).addEventListener('change', e => {
    const v = parseFloat(e.target.value);
    setGroup('predictive', { [key]: Number.isFinite(v) && v >= 0 ? v : def });
  });
  cost('p-cost-fp', 'costFp', PREDICTIVE_DEFAULTS.costFp);
  cost('p-cost-fn', 'costFn', PREDICTIVE_DEFAULTS.costFn);
  on('predictive', sync);
  sync();

  $('whatif-reset').addEventListener('click', () => { state.whatif.overrides = {}; runWhatIf(); });
}

// --------------------------------------------------------------------------------- what-if panel
let current = null;
const runDebounced = debounce(() => runWhatIf(), 180);

export async function runWhatIf() {
  const h = state.highlight;
  const p = predictiveParams();
  const body = {
    crop: p.crop, horizon: p.horizon, model: p.model, flex: p.flex, drop: p.drop, threshold: p.threshold,
    region: h.region || (state.region !== 'ALL' ? state.region : null), province: h.province, year: h.year,
    overrides: state.whatif.overrides,
  };
  $('whatif-graph').classList.add('is-loading');
  try {
    const resp = await api.post('predictive/whatif', body, { key: 'whatif' });
    current = resp;
    drawWhatIf(resp);
  } catch (err) {
    if (!api.isAbort(err)) { setText('whatif', { insight: `Could not score: ${esc(err.message)}` }); console.error(err); }
  }
}

function fmtFeature(name, v) {
  if (v == null) return 'n/a';
  if (['late_area_share', 'irrigated_share', 'yield_cv'].includes(name)) return `${(v * 100).toFixed(0)}%`;
  return `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;
}

function drawWhatIf(resp) {
  const m = resp.meta, sel = m.selected;
  const key = `${sel.region}|${sel.province}|${sel.year}`;
  const box = $('whatif-sliders');
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    state.whatif.overrides = Object.fromEntries(Object.entries(state.whatif.overrides).filter(([k]) => resp.rows.some(r => r.feature === k)));
    box.innerHTML = resp.rows.map(f => {
      const share = ['late_area_share', 'irrigated_share'].includes(f.feature);
      let lo = Math.min(f.min, f.base ?? f.min), hi = Math.max(f.max, f.base ?? f.max);
      const pad = (hi - lo) * 0.25;
      lo = share ? Math.max(0, lo - pad) : lo - pad;
      hi = share ? Math.min(1, hi + pad) : hi + pad;
      const step = Math.max((hi - lo) / 100, 1e-4);
      return `<div class="field" data-feature="${f.feature}">
        <label for="wi-${f.feature}">${esc(f.label)} <span><output id="wo-${f.feature}"></output></span></label>
        <input type="range" id="wi-${f.feature}" min="${lo}" max="${hi}" step="${step}" value="${f.value ?? f.median}">
      </div>`;
    }).join('');
    box.querySelectorAll('input[type=range]').forEach(input => input.addEventListener('input', e => {
      const name = e.target.id.slice(3);
      state.whatif.overrides[name] = +e.target.value;
      $(`wo-${name}`).textContent = fmtFeature(name, +e.target.value);
      e.target.closest('.field').classList.add('is-changed');
      runDebounced();
    }));
  }
  resp.rows.forEach(f => {
    const input = $(`wi-${f.feature}`);
    if (!input) return;
    if (document.activeElement !== input) input.value = f.value ?? f.median;
    $(`wo-${f.feature}`).textContent = `${fmtFeature(f.feature, f.value)}${f.value !== f.base ? ` (observed ${fmtFeature(f.feature, f.base)})` : ''}`;
    input.closest('.field').classList.toggle('is-changed', f.value !== f.base && f.base != null);
  });
  $('whatif-intro').innerHTML = `Drag the inputs for <b>${esc(sel.province)} ${sel.year}</b> and the model re-scores it live, with an 80% range ` +
    'from bootstrap refits. Click any point in the surface, outlook or errors chart to choose another province.';
  setText('whatif', { title: m.title });
  $('whatif-insight').textContent = m.insight;
  $('whatif-effects').innerHTML = m.effects.slice(0, 4).map(e =>
    `<li>${esc(e.label)} alone: ${e.delta >= 0 ? '+' : ''}${(e.delta * 100).toFixed(1)} points of risk</li>`).join('');
  setSql('whatif', resp.sql, resp.rows.length);
  const b = m.base, s = m.scenario;
  plot('whatif-graph', [
    { type: 'bar', orientation: 'h', y: ['Observed inputs', 'What-if inputs'], x: [b.score, s.score], name: 'Risk',
      marker: { color: [C.neutral, s.flagged ? C.red : C.blue] },
      error_x: { type: 'data', symmetric: false, array: [b.hi - b.score, s.hi - s.score], arrayminus: [b.score - b.lo, s.score - s.lo],
        color: C.ink, thickness: 1.5, width: 5 },
      customdata: [[b.lo, b.hi], [s.lo, s.hi]],
      hovertemplate: '%{y}: %{x:.0%} risk (80% range %{customdata[0]:.0%}–%{customdata[1]:.0%})<extra></extra>' },
  ], layout(170, {
    legend: false, margin: { l: 8, r: 16, t: 26, b: 8 },
    shapes: [{ type: 'line', x0: m.threshold, x1: m.threshold, yref: 'paper', y0: 0, y1: 1, line: { color: C.orange, width: 2 } }],
    annotations: [{ x: m.threshold, y: 1, yref: 'paper', yanchor: 'bottom', showarrow: false, text: `Threshold ${m.threshold.toFixed(2)}`,
      font: { size: 10, color: C.ink } }],
    xaxis: { range: [0, 1], tickformat: '.0%', showgrid: true, gridcolor: C.grid, title: { text: 'Shortfall risk', font: { size: 11, color: C.ink2 } } },
  }));
  const moved = Object.keys(state.whatif.overrides).length > 0;
  showWhatIf(moved ? { base: b, scenario: s } : null);
}

export function resetWhatIfForSelection() {
  state.whatif.overrides = {};
  $('whatif-sliders').dataset.key = '';
  runWhatIf();
}

// --------------------------------------------------------------------------------- forecast controls
const shareWord = () => (state.crop === 'Palay' ? 'Irrigated share' : 'Yellow-corn share');
const signed = (v, d = 1) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(d)}`;

let lastActual = null;

export function syncForecast(actual = lastActual, f = state.forecast) {
  lastActual = actual;
  $('fc-h').value = f.horizon; $('o-fc-h').textContent = f.horizon;
  $('fc-phi').value = String(f.phi);
  $('fc-tw').value = f.tw; $('o-fc-tw').textContent = `${f.tw}%`;
  $('fc-yg').value = f.yg; $('o-fc-yg').textContent = `${signed(+f.yg)}%/yr`;
  $('fc-ag').value = f.ag; $('o-fc-ag').textContent = `${signed(+f.ag)}%/yr`;
  $('fc-sd').value = f.sd; $('o-fc-sd').textContent = `${signed(+f.sd, 0)} pts`;
  $('fc-sp').value = f.sp; $('o-fc-sp').textContent = f.sp > 0 ? `−${f.sp}% yield` : 'off';
  $('fc-sy').value = f.sy; $('o-fc-sy').textContent = f.sy; $('fc-sy').disabled = !(f.sp > 0);
  $('fc-ton').checked = f.ton; $('fc-tp').disabled = !f.ton;
  $('fc-tp').value = f.tp;
  $('o-fc-tp').textContent = `${f.tp > 0 ? '+' : ''}${f.tp}%` + (lastActual ? ` (${(lastActual * (1 + f.tp / 100) / 1e6).toFixed(2)}M t)` : '');
  $('l-fc-sd').textContent = `${shareWord()} by 2050`;
  $('fc-ov').checked = f.overlay; $('fc-ovo').value = f.origin; $('fc-ovo').disabled = !f.overlay;
}

export function initForecast() {
  $('fc-ovo').innerHTML = [2000, 2005, 2010, 2015].map(o => `<option value="${o}">from ${o}</option>`).join('');
  const commit = batched('forecast', 140);
  const num = (id, key) => $(id).addEventListener('input', e => {
    syncForecast(lastActual, { ...state.forecast, [key]: +e.target.value });   // labels now, request debounced
    commit({ [key]: +e.target.value });
  });
  [['fc-h', 'horizon'], ['fc-tw', 'tw'], ['fc-yg', 'yg'], ['fc-ag', 'ag'], ['fc-sd', 'sd'], ['fc-sp', 'sp'], ['fc-sy', 'sy'], ['fc-tp', 'tp']]
    .forEach(([id, key]) => num(id, key));
  $('fc-phi').addEventListener('change', e => setGroup('forecast', { phi: e.target.value }));
  $('fc-ton').addEventListener('change', e => setGroup('forecast', { ton: e.target.checked }));
  $('fc-ov').addEventListener('change', e => setGroup('forecast', { overlay: e.target.checked }, 'forecast-view'));
  $('fc-ovo').addEventListener('change', e => setGroup('forecast', { origin: +e.target.value }, 'forecast-view'));
  $('fc-reset').addEventListener('click', () => setGroup('forecast', { ...FORECAST_DEFAULTS }));
  ['forecast', 'forecast-view', 'forecast-quiet'].forEach(topic => on(topic, () => syncForecast()));
}

