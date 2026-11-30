// Bootstraps the app: builds the chart windows, wires tabs, loads /api/meta, routes state changes to the
// chart modules and only renders the tab that is visible (other tabs re-query when they are opened).
import * as api from './api.js';
import { state, on, setTab } from './state.js';
import * as filters from './filters.js';
import * as whatif from './whatif.js';
import * as overview from './charts/overview.js';
import * as insights from './charts/insights.js';
import * as predictive from './charts/predictive.js';
import * as forecast from './charts/forecast.js';

const TABS = { overview, insights, predictive, forecast };
const dirty = new Set(Object.keys(TABS));
const $ = id => document.getElementById(id);

// Turn <div class="chart-window" data-chart="key" data-title="..."> into a 7.css window with
// title bar, subtitle, chart, insight, expandable SQL preview and a status bar.
function mountWindows() {
  document.querySelectorAll('.chart-window[data-chart]').forEach(node => {
    const key = node.dataset.chart;
    const before = [...node.querySelectorAll(':scope > .before-chart')];
    const after = [...node.querySelectorAll(':scope > .after-chart')];
    const custom = node.dataset.custom === 'true' ? [...node.children].filter(c => !before.includes(c) && !after.includes(c)) : [];
    node.classList.add('window', 'active', `w-${key.replace(/_/g, '-')}`);
    node.innerHTML = `
      <div class="title-bar"><div class="title-bar-text" id="${key}-title">${node.dataset.title || ''}</div></div>
      <div class="window-body has-space">
        <p class="chart-subtitle" id="${key}-subtitle"></p>
        <div class="slot-before"></div>
        ${custom.length ? '<div class="slot-custom"></div>' : `
        <div class="chart-legend" id="${key}-legend"></div>
        <div class="${node.dataset.kind === 'd3' ? 'd3-chart' : 'chart'}" id="${key}-graph"></div>
        <p class="insight" id="${key}-insight"></p>`}
        <div class="slot-after"></div>
        <details class="sql-preview"><summary>View SQL query</summary><pre class="sql-code" id="${key}-sql"></pre></details>
      </div>
      <div class="status-bar">
        <p class="status-bar-field" id="${key}-rows"></p>
        <p class="status-bar-field">${node.dataset.source || 'DuckDB · crops'}</p>
      </div>`;
    before.forEach(c => node.querySelector('.slot-before').appendChild(c));
    after.forEach(c => node.querySelector('.slot-after').appendChild(c));
    custom.forEach(c => node.querySelector('.slot-custom').appendChild(c));
  });
}

function showTab(tab) {
  document.querySelectorAll('[role=tab]').forEach(b => b.setAttribute('aria-selected', String(b.id === `tabbtn-${tab}`)));
  document.querySelectorAll('.tab-panel').forEach(p => { p.hidden = p.id !== `tab-${tab}`; });
  document.querySelectorAll('.taskbar .task').forEach(b => b.setAttribute('aria-current', String(b.dataset.tab === tab)));
  setTab(tab);
  if (dirty.has(tab)) renderTab(tab);
  else resizeVisible();
  try { history.replaceState(null, '', `#${tab}`); } catch (e) { /* file:// or sandboxed */ }
}

async function renderTab(tab) {
  dirty.delete(tab);
  await TABS[tab].render();
  if (tab === 'predictive') whatif.runWhatIf();
}

function resizeVisible() {
  requestAnimationFrame(() => {
    document.querySelectorAll(`#tab-${state.tab} .js-plotly-plot`).forEach(el => window.Plotly.Plots.resize(el));
    if (state.tab === 'forecast') forecast.redraw();
  });
}

function invalidate(tabs = Object.keys(TABS)) {
  tabs.forEach(t => dirty.add(t));
  if (dirty.has(state.tab)) renderTab(state.tab);
}

function wire() {
  document.querySelectorAll('[role=tab]').forEach(b => b.addEventListener('click', () => showTab(b.id.replace('tabbtn-', ''))));
  document.querySelectorAll('.taskbar .task').forEach(b => b.addEventListener('click', () => {
    showTab(b.dataset.tab);
    document.querySelector('.main-window').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  $('start-orb').addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

  // Global filters: every tab re-queries (lazily for hidden tabs).
  on('filters', () => {
    state.whatif.overrides = {};
    invalidate();
  });
  // Cross-filter highlight: cheap re-style everywhere, plus the dependent predictive queries.
  on('highlight', () => {
    overview.highlight();
    insights.highlight();
    forecast.highlight();
    if (state.tab === 'predictive') {
      predictive.highlight();
      whatif.resetWhatIfForSelection();
    } else {
      dirty.add('predictive');
    }
  });
  // Model settings: predictive tab only.
  on('predictive', () => invalidate(['predictive']));
  // Forecast scenario sliders re-fit the forecast; view toggles only redraw.
  on('forecast', () => { if (state.tab === 'forecast') forecast.reloadForecast(); else dirty.add('forecast'); });
  on('forecast-view', () => forecast.redraw());

  let lastW = 0, t = null;
  new ResizeObserver(entries => {
    const w = Math.round(entries[0].contentRect.width);
    if (w === lastW) return;
    lastW = w;
    clearTimeout(t);
    t = setTimeout(() => { if (state.tab === 'forecast') forecast.redraw(); }, 150);
  }).observe(document.querySelector('main'));
}

function apiStatus({ ok, ms, error }) {
  const text = ok ? `API connected · last response ${ms} ms` : `API error: ${error}`;
  $('status-api').textContent = text;
  $('taskbar-api').textContent = ok ? `API ${ms} ms` : 'API error';
  $('taskbar-api').classList.toggle('is-error', !ok);
}

async function boot() {
  mountWindows();
  api.onStatus(apiStatus);
  let meta;
  try {
    meta = await api.get('meta');
  } catch (err) {
    $('status-api').textContent = 'Cannot reach the API. Start it with: uvicorn backend.main:app';
    console.error(err);
    return;
  }
  state.meta = meta;
  state.yearFrom = meta.first_year;
  state.yearTo = meta.last_year;
  filters.init(meta);
  whatif.initPredictive(meta);
  whatif.initForecast();
  await forecast.init(meta);
  wire();
  const initial = (location.hash || '').replace('#', '');
  showTab(TABS[initial] ? initial : 'overview');
}

boot();
