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

// Each page lives in its own desktop window (desktop.js). A page renders only while its window is
// open and not minimized; otherwise it is marked dirty and re-queries when the window comes back.
function isOpen(tab) {
  const w = $(`win-${tab}`);
  return !!w && !w.classList.contains('is-min') && !w.classList.contains('is-closed')
    && !document.body.classList.contains('logged-out');
}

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
        ${node.dataset.nosql === 'true' ? '' : `<details class="sql-preview"><summary>View SQL query</summary><pre class="sql-code" id="${key}-sql"></pre></details>`}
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

// The focused page window sets the active tab (sidebar hints follow it).
function showTab(tab) {
  if (!TABS[tab]) return;
  setTab(tab);
  openTab(tab);
  try { history.replaceState(null, '', `#${tab}`); } catch (e) { /* file:// or sandboxed */ }
}

// A page window was opened or restored: render it if it is stale.
function openTab(tab) {
  if (!TABS[tab] || !state.meta || !isOpen(tab)) return;
  if (dirty.has(tab)) renderTab(tab);
}

async function renderTab(tab) {
  dirty.delete(tab);
  await TABS[tab].render();
  if (tab === 'predictive') whatif.runWhatIf();
}

function invalidate(tabs = Object.keys(TABS)) {
  tabs.forEach(t => dirty.add(t));
  [...dirty].filter(isOpen).forEach(renderTab);
}

function wire() {
  document.addEventListener('page:focus', e => showTab(e.detail.tab));
  document.addEventListener('page:open', e => openTab(e.detail.tab));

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
    if (isOpen('predictive')) {
      predictive.highlight();
      whatif.resetWhatIfForSelection();
    } else {
      dirty.add('predictive');
    }
  });
  // Model settings: predictive tab only.
  on('predictive', () => invalidate(['predictive']));
  // Forecast scenario sliders re-fit the forecast; view toggles only redraw.
  on('forecast', () => { if (isOpen('forecast')) forecast.reloadForecast(); else dirty.add('forecast'); });
  on('forecast-view', () => forecast.redraw());
}

function apiStatus({ ok, ms, error }) {
  const text = ok ? `API connected · last response ${ms} ms` : `API error: ${error}`;
  document.querySelectorAll('.st-api').forEach(el => { el.textContent = text; });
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
    document.querySelectorAll('.st-api').forEach(el => { el.textContent = 'Cannot reach the API. Start it with: uvicorn backend.main:app'; });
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
  if (TABS[initial]) setTab(initial);
  invalidate([]);
}

boot();
