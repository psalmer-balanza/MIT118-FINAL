// Filter panels, one inside each page window, all bound to the same global state: crop, region,
// year range, measure, cross-filter chip. Changing one panel updates every other panel.
import { state, on, setFilters, clearHighlight, DEFAULTS } from './state.js';
import { codeName, esc } from './palette.js';

const $ = id => document.getElementById(id);

const REGION_HINT = {
  overview: 'Trend, histogram, box plot and cards follow the region; the bar chart highlights it.',
  insights: 'These charts compare all regions; the selected region is highlighted.',
  predictive: 'Highlights the region and opens its riskiest province in the timeline.',
  forecast: 'Area of the forecast series (Philippines = national total).',
};
const YEARS_HINT = {
  overview: 'Trend range; the other charts use the last year.',
  insights: 'Heatmaps and mix use the range; waterfall and treemap use the last year.',
  predictive: 'Evaluation years for the diagnostics (2000 on, at most 10, ending at the last year).',
  forecast: 'History is drawn from the first year; the forecast starts after the last actual year.',
};
const TAB_HINT = {
  overview: 'Descriptive view of the PSA series.',
  insights: 'Seasonality, structure and shocks.',
  predictive: 'Early warning: will a province end the year with a yield shortfall?',
  forecast: 'Production, yield and area to 2050 with What-If scenarios.',
};

export function regionLabel(region) {
  if (region === 'ALL' || !region) return 'Philippines';
  const r = (state.meta.regions || []).find(x => x.region === region);
  return r ? r.label : region;
}

const panels = () => [...document.querySelectorAll('.sidebar[data-tab]')];
const f = (panel, name) => panel.querySelector(`[data-f="${name}"]`);

export function init(meta) {
  const { first_year: first, last_year: last } = meta;
  const groups = ['Luzon', 'Visayas', 'Mindanao'];
  const regionOptions = '<option value="ALL">Philippines (all regions)</option>' + groups.map(g =>
    `<optgroup label="${g}">` + meta.regions.filter(r => r.island_group === g)
      .map(r => `<option value="${esc(r.region)}">${esc(r.label)}</option>`).join('') + '</optgroup>').join('');
  const metricOptions = Object.entries(meta.metrics).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');

  panels().forEach(panel => {
    const tab = panel.dataset.tab;
    f(panel, 'region').innerHTML = regionOptions;
    if (f(panel, 'metric')) f(panel, 'metric').innerHTML = metricOptions;
    for (const k of ['year-from', 'year-to']) { f(panel, k).min = first; f(panel, k).max = last; }
    f(panel, 'region-hint').textContent = REGION_HINT[tab] || '';
    f(panel, 'years-hint').textContent = YEARS_HINT[tab] || '';
    f(panel, 'tab-hint').textContent = TAB_HINT[tab] || '';

    f(panel, 'crop').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) setFilters({ crop: b.dataset.value });
    });
    f(panel, 'region').addEventListener('change', e => setFilters({ region: e.target.value }));
    f(panel, 'metric')?.addEventListener('change', e => setFilters({ metric: e.target.value }));

    let t = null;
    const years = () => {
      let a = +f(panel, 'year-from').value, b = +f(panel, 'year-to').value;
      if (a > b) [a, b] = [b, a];
      f(panel, 'years').textContent = `${a}–${b}`;
      clearTimeout(t);
      t = setTimeout(() => setFilters({ yearFrom: a, yearTo: b }), 220);
    };
    f(panel, 'year-from').addEventListener('input', years);
    f(panel, 'year-to').addEventListener('input', years);

    f(panel, 'reset').addEventListener('click', () => {
      clearHighlight();
      setFilters({ ...DEFAULTS, yearFrom: first, yearTo: last });
    });
    f(panel, 'hl-clear').addEventListener('click', clearHighlight);
  });

  on('filters', sync);
  on('highlight', syncHighlight);
  sync();
  syncHighlight();
}

export function sync() {
  panels().forEach(panel => {
    panel.querySelectorAll('[data-f="crop"] button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.value === state.crop)));
    f(panel, 'region').value = state.region;
    if (f(panel, 'metric')) f(panel, 'metric').value = state.metric;
    f(panel, 'year-from').value = state.yearFrom;
    f(panel, 'year-to').value = state.yearTo;
    f(panel, 'years').textContent = `${state.yearFrom}–${state.yearTo}`;
  });
  const sel = `${state.crop} · ${regionLabel(state.region)} · ${state.yearFrom}–${state.yearTo}`;
  document.querySelectorAll('.st-selection').forEach(el => { el.textContent = sel; });
}

function syncHighlight() {
  const h = state.highlight;
  let text = '';
  if (h.region || h.province) {
    const r = (state.meta.regions || []).find(x => x.region === h.region);
    const where = h.province ? `${h.province}${h.year ? ' ' + h.year : ''}` : (r ? codeName(r.region_code) : h.region);
    text = `Highlighting ${where}${h.province && r ? ` (${codeName(r.region_code)})` : ''}`;
  }
  panels().forEach(panel => {
    f(panel, 'hl-box').hidden = !text;
    f(panel, 'hl-text').textContent = text;
  });
}
