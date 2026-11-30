// Colorblind-safe palette, shared Plotly layout defaults and small formatting helpers.

export const C = {
  blue: '#257de0',
  orange: '#f47230',
  aqua: '#00b894',
  yellow: '#f2a600',
  red: '#ec4647',
  ink: '#1e1e1e',
  ink2: '#5a5a5a',
  grid: '#e6e9ef',
  neutral: '#8a8f98',
  axis: '#b9c0cc',
  surface: '#ffffff',
};

export const CROP_COLORS = { Palay: C.blue, Corn: C.orange };
export const SUBTYPE_COLORS = { Irrigated: C.blue, Rainfed: C.orange, White: C.blue, Yellow: C.yellow };
export const ISLAND_COLORS = { Luzon: C.blue, Visayas: C.orange, Mindanao: C.aqua };
export const BLUE_RAMP = [[0, '#f3f8fe'], [0.2, '#cce3fd'], [0.4, '#84b9f3'], [0.6, '#338ced'], [0.8, '#1b64be'], [1, '#0e3d7e']];
export const DIVERGING = [[0, '#b8292b'], [0.25, '#ec4647'], [0.5, '#efefef'], [0.75, '#338ced'], [1, '#1757ac']];
export const FONT = 'Segoe UI, Tahoma, Geneva, Verdana, sans-serif';
export const SPECIAL_CODES = ['BARMM', 'CAR', 'MIMAROPA', 'NIR'];

export const isPhone = () => window.matchMedia('(max-width: 600px)').matches;

export const CONFIG = {
  responsive: true,
  displaylogo: false,
  modeBarButtonsToRemove: ['lasso2d', 'select2d', 'autoScale2d'],
};

const titleFont = { size: 11, color: C.ink2 };
export { titleFont };

// Base layout used by every Plotly chart (mirrors the Dash figures' _base()).
export function layout(height = 340, { legend = true, ...extra } = {}) {
  const phone = isPhone();
  const base = {
    height: phone ? Math.min(height, 360) : height,
    autosize: true,
    margin: { l: 8, r: 12, t: legend ? 36 : 12, b: 8 },
    font: { family: FONT, size: 12, color: C.ink },
    paper_bgcolor: '#ffffff',
    plot_bgcolor: '#ffffff',
    hoverlabel: { bgcolor: '#ffffff', bordercolor: '#8e9aaf', font: { family: FONT, size: 12, color: C.ink } },
    showlegend: legend,
    legend: { orientation: 'h', yanchor: 'bottom', y: 1.02, xanchor: 'left', x: 0, font: { size: 11 } },
    xaxis: { showgrid: false, linecolor: C.axis, tickfont: { color: C.ink2 }, automargin: true },
    yaxis: { gridcolor: C.grid, zeroline: false, linecolor: C.axis, tickfont: { color: C.ink2 }, automargin: true },
  };
  return deepMerge(base, extra);
}

export function deepMerge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])
      ? deepMerge(a[k], v) : v;
  }
  return out;
}

export function plot(id, traces, lay, config = {}) {
  const el = typeof id === 'string' ? document.getElementById(id) : id;
  if (!el) return null;
  el.classList.remove('is-loading');
  if (el.querySelector('.chart-empty')) el.innerHTML = '';
  window.Plotly.react(el, traces, lay, { ...CONFIG, ...config });
  return el;
}

export function empty(id, message = 'No data for this selection') {
  const el = typeof id === 'string' ? document.getElementById(id) : id;
  if (!el) return;
  if (window.Plotly && el.classList.contains('js-plotly-plot')) window.Plotly.purge(el);
  el.classList.remove('is-loading');
  el.innerHTML = `<div class="chart-empty">${message}</div>`;
}

export function loading(id, on = true) {
  const el = document.getElementById(id);
  if (el) el.classList.toggle('is-loading', on);
}

// Formatting
export const fmtInt = v => (v == null ? 'n/a' : Math.round(v).toLocaleString('en-US'));
export const fmtPct = (v, d = 0, sign = false) =>
  v == null || !isFinite(v) ? 'n/a' : `${sign && v > 0 ? '+' : ''}${(v * 100).toFixed(d)}%`;
export const fmtTons = v => (v == null ? 'n/a' : Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(2)}M t` : `${fmtInt(v)} t`);
export const codeName = code => (SPECIAL_CODES.includes(code) ? code : `Region ${code}`);
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const UNITS = { production_mt: ' t', area_harvested_ha: ' ha', yield_mt_per_ha: ' t/ha' };
export const VALUE_FORMATS = { production_mt: ',.0f', area_harvested_ha: ',.0f', yield_mt_per_ha: '.2f' };

// Highlight helper: opacity for a mark that belongs to `region` when `selected` is the active region.
export const dim = (region, selected, on = 1, off = 0.3) => (selected && region !== selected ? off : on);
