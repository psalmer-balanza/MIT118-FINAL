// Sidebar controls bound to the global state: crop, region, year range, measure, cross-filter chip.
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

export function init(meta) {
  const { first_year: first, last_year: last } = meta;
  // Region select grouped by island
  const groups = ['Luzon', 'Visayas', 'Mindanao'];
  $('f-region').innerHTML = '<option value="ALL">Philippines (all regions)</option>' + groups.map(g =>
    `<optgroup label="${g}">` + meta.regions.filter(r => r.island_group === g)
      .map(r => `<option value="${esc(r.region)}">${esc(r.label)}</option>`).join('') + '</optgroup>').join('');
  $('f-metric').innerHTML = Object.entries(meta.metrics).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  for (const id of ['f-year-from', 'f-year-to']) { $(id).min = first; $(id).max = last; }

  $('f-crop').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b) setFilters({ crop: b.dataset.value });
  });
  $('f-region').addEventListener('change', e => setFilters({ region: e.target.value }));
  $('f-metric').addEventListener('change', e => setFilters({ metric: e.target.value }));

  let t = null;
  const years = () => {
    let a = +$('f-year-from').value, b = +$('f-year-to').value;
    if (a > b) [a, b] = [b, a];
    $('o-years').textContent = `${a}–${b}`;
    clearTimeout(t);
    t = setTimeout(() => setFilters({ yearFrom: a, yearTo: b }), 220);
  };
  $('f-year-from').addEventListener('input', years);
  $('f-year-to').addEventListener('input', years);

  $('f-reset').addEventListener('click', () => {
    clearHighlight();
    setFilters({ ...DEFAULTS, yearFrom: first, yearTo: last });
  });
  $('highlight-clear').addEventListener('click', clearHighlight);

  on('filters', sync);
  on('highlight', syncHighlight);
  on('tab', syncTab);
  sync();
  syncHighlight();
  syncTab();
}

export function sync() {
  document.querySelectorAll('#f-crop button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.value === state.crop)));
  $('f-region').value = state.region;
  $('f-metric').value = state.metric;
  $('f-year-from').value = state.yearFrom;
  $('f-year-to').value = state.yearTo;
  $('o-years').textContent = `${state.yearFrom}–${state.yearTo}`;
  $('status-selection').textContent = `${state.crop} · ${regionLabel(state.region)} · ${state.yearFrom}–${state.yearTo}`;
}

function syncHighlight() {
  const h = state.highlight;
  const box = $('highlight-box');
  if (!h.region && !h.province) { box.hidden = true; return; }
  const r = (state.meta.regions || []).find(x => x.region === h.region);
  const where = h.province ? `${h.province}${h.year ? ' ' + h.year : ''}` : (r ? codeName(r.region_code) : h.region);
  $('highlight-text').textContent = `Highlighting ${where}${h.province && r ? ` (${codeName(r.region_code)})` : ''}`;
  box.hidden = false;
}

function syncTab() {
  const tab = state.tab;
  document.querySelectorAll('#sidebar fieldset[data-tabs]').forEach(fs => {
    const used = fs.dataset.tabs.split(' ').includes(tab);
    fs.classList.toggle('is-unused', !used);
    fs.title = used ? '' : 'Not used on this tab';
  });
  $('f-region-hint').textContent = REGION_HINT[tab] || '';
  $('f-years-hint').textContent = YEARS_HINT[tab] || '';
  $('tab-hint').textContent = TAB_HINT[tab] || '';
}
