// Global filter state and a small publish/subscribe bus for cross-filtering.
// Topics: "filters" (crop, region, years, measure), "highlight" (cross-filter selection),
// "predictive" (model and threshold settings), "forecast" (scenario settings), "tab".

export const DEFAULTS = {
  crop: 'Palay',
  region: 'ALL',
  metric: 'production_mt',
};

export const PREDICTIVE_DEFAULTS = {
  horizon: 2, model: 'logit', flex: 3, drop: 0.05, projection: 'pca', threshold: 0.30, costFp: 1, costFn: 4,
};

export const FORECAST_DEFAULTS = {
  horizon: 2050, phi: 'auto', tw: 50, yg: 0, ag: 0, sd: 0, sp: 0, sy: 2030, ton: false, tp: 25,
};

export const state = {
  meta: null,
  tab: 'overview',
  ...DEFAULTS,
  yearFrom: 1987,
  yearTo: 2025,
  highlight: { region: null, province: null, year: null, source: null },
  predictive: { ...PREDICTIVE_DEFAULTS },
  whatif: { overrides: {} },
  forecast: { ...FORECAST_DEFAULTS, overlay: false, origin: 2015, sel: null, pdp: 'main_share' },
};

const listeners = new Map();

export function on(topic, fn) {
  if (!listeners.has(topic)) listeners.set(topic, new Set());
  listeners.get(topic).add(fn);
  return () => listeners.get(topic).delete(fn);
}

export function emit(topic, detail = {}) {
  (listeners.get(topic) || []).forEach(fn => {
    try { fn(detail); } catch (err) { console.error(err); }
  });
}

// Update top-level filters (crop, region, yearFrom, yearTo, metric) and notify once.
export function setFilters(patch, source = 'sidebar') {
  const changed = Object.keys(patch).filter(k => state[k] !== patch[k]);
  if (!changed.length) return;
  Object.assign(state, patch);
  if (state.yearFrom > state.yearTo) [state.yearFrom, state.yearTo] = [state.yearTo, state.yearFrom];
  emit('filters', { changed, source });
}

export function setGroup(group, patch, topic = group) {
  const target = state[group];
  const changed = Object.keys(patch).filter(k => target[k] !== patch[k]);
  if (!changed.length) return;
  Object.assign(target, patch);
  emit(topic, { changed });
}

export function setHighlight(h) {
  const next = { region: null, province: null, year: null, source: null, ...h };
  const cur = state.highlight;
  if (cur.region === next.region && cur.province === next.province && cur.year === next.year) return;
  state.highlight = next;
  emit('highlight', next);
}

export function clearHighlight() {
  setHighlight({});
}

export function setTab(tab) {
  if (state.tab === tab) return;
  state.tab = tab;
  emit('tab', { tab });
}

// Shared query parameters for chart endpoints.
export function filterParams() {
  return { crop: state.crop, region: state.region, year_from: state.yearFrom, year_to: state.yearTo, metric: state.metric };
}

export function predictiveParams() {
  const p = state.predictive;
  return {
    crop: state.crop, horizon: p.horizon, model: p.model, flex: p.flex, drop: p.drop,
    year_from: state.yearFrom, year_to: state.yearTo, threshold: p.threshold, cost_fp: p.costFp, cost_fn: p.costFn,
  };
}

export const geoOf = region => (region === 'ALL' ? 'PHILIPPINES' : region);
export const regionOf = geo => (geo === 'PHILIPPINES' ? 'ALL' : geo);
