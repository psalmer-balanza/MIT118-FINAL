// Windows 7 desktop shell. Every page (Overview, More insights, Predictive model, Forecast) and the
// Filters panel is its own desktop window: drag by the title bar, resize from the corner, snap to a
// screen edge, minimize / maximize / close. Title bars never scroll away; each window body scrolls.
// Chart windows inside a page keep their own controls (maximize, minimize to taskbar, close to the
// Recycle Bin, drag out to float). Also: logon landing screen, taskbar with hover previews and Aero
// Peek, Start menu, desktop icons, tray clock, Show desktop, animated wallpaper.
import * as forecast from './charts/forecast.js';
import * as api from './api.js';
import { state, setFilters } from './state.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const isMobile = () => matchMedia('(max-width: 700px)').matches;
const canDrag = () => matchMedia('(min-width: 701px) and (hover: hover) and (pointer: fine)').matches;
const store = {
  get(k, s = localStorage) { try { return s.getItem(k); } catch (e) { return null; } },
  set(k, v, s = localStorage) { try { s.setItem(k, v); } catch (e) { /* storage blocked */ } },
};
const session = (() => { try { return sessionStorage; } catch (e) { return null; } })();

const PAGES = ['overview', 'insights', 'predictive', 'forecast'];
const WINS = [...PAGES];
const TITLE = { overview: 'Overview', insights: 'More insights', predictive: 'Predictive model', forecast: 'Forecast' };
const TASKBAR_H = 40;

const taskbar = $('.taskbar');
const tasks = $('.taskbar .tasks');
let zTop = 100;
let backdrop = null;

/* ---------- icons ---------- */
const frame = inner => `<svg viewBox="0 0 40 40" aria-hidden="true"><rect x="3" y="5" width="34" height="28" rx="3" fill="#eaf4fd" stroke="#3c7fb1"/><rect x="3" y="5" width="34" height="6" rx="2" fill="#5aa3e6"/>${inner}</svg>`;
const ICON = {
  app: '<img src="assets/favicon.svg" alt="">',
  filters: frame('<path d="M9 15h22l-8 8v7l-6 3V23z" fill="#257de0" opacity=".85"/>'),
  overview: frame('<rect x="9" y="22" width="5" height="8" fill="#257de0"/><rect x="17" y="17" width="5" height="13" fill="#f47230"/><rect x="25" y="14" width="5" height="16" fill="#00b894"/>'),
  insights: frame('<path d="M7 28 L14 21 L20 24 L27 15 L33 17" fill="none" stroke="#257de0" stroke-width="2.4" stroke-linejoin="round"/>'),
  predictive: frame('<circle cx="14" cy="22" r="5" fill="#ec4647" opacity=".8"/><circle cx="25" cy="20" r="6" fill="#00b894" opacity=".8"/><path d="M8 30 Q20 12 33 28" fill="none" stroke="#1e395b" stroke-width="1.6" stroke-dasharray="3 2"/>'),
  forecast: frame('<path d="M18 22 L34 14 L34 30 Z" fill="#00b894" opacity=".35"/><path d="M6 26 L12 23 L18 22 L34 22" fill="none" stroke="#257de0" stroke-width="2.2"/>'),
  office: '<svg viewBox="0 0 40 40" aria-hidden="true"><rect x="5" y="5" width="30" height="23" rx="3" fill="#e2dcc8" stroke="#6b6655"/><rect x="9" y="8.5" width="22" height="15" fill="#1b3a5c"/><path d="M11 20 L16 15 L20 18 L27 11" fill="none" stroke="#7cd07a" stroke-width="1.8"/><path d="M14 28 h12 l2 5 H12 z" fill="#cfc8b2" stroke="#6b6655"/><rect x="8" y="33" width="24" height="3" rx="1" fill="#e9e4d2" stroke="#6b6655"/></svg>',
  bin: '<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M9 11 h22 l-2.5 24 h-17 z" fill="rgba(220,240,255,.75)" stroke="#5f7f9e"/><rect x="7" y="7" width="26" height="5" rx="2" fill="#c9dcec" stroke="#5f7f9e"/><path d="M15 15 l1 16 M20 15 v16 M25 15 l-1 16" stroke="#7d9ab5"/></svg>',
  binFull: '<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M9 11 h22 l-2.5 24 h-17 z" fill="rgba(220,240,255,.75)" stroke="#5f7f9e"/><rect x="12" y="4" width="12" height="9" fill="#fff" stroke="#8a8f98" transform="rotate(-12 18 8)"/><rect x="19" y="5" width="11" height="8" fill="#fef7d6" stroke="#8a8f98" transform="rotate(10 24 9)"/><rect x="7" y="9" width="26" height="4" rx="2" fill="#c9dcec" stroke="#5f7f9e"/><path d="M15 16 l1 15 M20 16 v15 M25 16 l-1 15" stroke="#7d9ab5"/></svg>',
};

/* ---------- chart resizing ---------- */
const fitTimers = new WeakMap();
function visible(el) { return !!el && el.offsetParent !== null; }
function fitCharts(win) {
  if (!window.Plotly) return;
  $$('.js-plotly-plot', win).forEach(el => {
    if (!el._fullLayout || !visible(el)) return;
    const big = el.closest('.chart-window.is-max, .chart-window.is-float');
    if (big && el.classList.contains('chart')) {
      if (!el.dataset.h0) el.dataset.h0 = el._fullLayout.height;
      const h = Math.max(200, Math.floor(el.clientHeight));
      const w = Math.floor(el.clientWidth);
      if (Math.abs(el._fullLayout.height - h) > 2 || Math.abs(el._fullLayout.width - w) > 2) window.Plotly.relayout(el, { height: h, width: w });
    } else if (el.dataset.h0) {
      const h0 = +el.dataset.h0;
      delete el.dataset.h0;
      window.Plotly.relayout(el, { height: h0, width: null }).then(() => window.Plotly.Plots.resize(el));
    } else {
      window.Plotly.Plots.resize(el);
    }
  });
  if (win.querySelector('.d3-chart') && visible(win)) forecast.redraw();
}
function refit(win, delay = 60) {
  clearTimeout(fitTimers.get(win));
  fitTimers.set(win, setTimeout(() => requestAnimationFrame(() => fitCharts(win)), delay));
}
// Keep an enlarged Plotly chart filling its window after the chart module re-renders it.
function watchPlot(win) {
  $$('.chart', win).forEach(el => {
    if (el.dataset.watch) return;
    el.dataset.watch = '1';
    const hook = () => {
      if (!el.on) return false;
      el.on('plotly_afterplot', () => {
        if (!el.closest('.chart-window.is-max, .chart-window.is-float')) return;
        const h = Math.max(200, Math.floor(el.clientHeight));
        const w = Math.floor(el.clientWidth);
        if (Math.abs(el._fullLayout.height - h) > 2 || Math.abs(el._fullLayout.width - w) > 2) {
          setTimeout(() => window.Plotly.relayout(el, { height: h, width: w }), 0);
        }
      });
      return true;
    };
    if (!hook()) {
      const mo = new MutationObserver(() => { if (hook()) mo.disconnect(); });
      mo.observe(el, { childList: true });
    }
  });
}
// Size classes let the dashboard grid respond to the window width, not the screen width.
const ro = new ResizeObserver(entries => entries.forEach(e => {
  const t = e.target;
  if (t.classList.contains('page-window')) {
    const w = e.contentRect.width;
    // The filter pane takes ~244px, so the chart grid breakpoints sit that much wider.
    t.classList.toggle('pw-stack', w < 900);
    const main = w < 900 ? w : w - 244;
    t.classList.toggle('pw-mid', main < 1200);
    t.classList.toggle('pw-narrow', main < 1000);
    t.classList.toggle('pw-phone', w < 600);
  }
  refit(t, 140);
}));

/* ---------- animation helpers ---------- */
function animate(el, frames, ms = 180) {
  if (reduceMotion() || !el.animate) return Promise.resolve();
  return el.animate(frames, { duration: ms, easing: 'cubic-bezier(.2,.7,.3,1)' }).finished.catch(() => {});
}
function toward(el, target) {
  const a = el.getBoundingClientRect();
  const b = (target || taskbar).getBoundingClientRect();
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + Math.min(a.height, innerHeight) / 2);
  const s = Math.max(0.06, Math.min(0.3, 160 / Math.max(1, a.width)));
  return `translate(${dx}px, ${dy}px) scale(${s})`;
}

/* ---------- title-bar controls ---------- */
function addControls(win, handlers) {
  const bar = $(':scope > .title-bar', win);
  if (!bar || $(':scope > .title-bar-controls', bar)) return;
  const c = document.createElement('div');
  c.className = 'title-bar-controls';
  c.innerHTML = '<button type="button" aria-label="Minimize" title="Minimize"></button>'
    + '<button type="button" aria-label="Maximize" title="Maximize"></button>'
    + '<button type="button" aria-label="Close" title="Close"></button>';
  const [mi, ma, cl] = c.children;
  mi.addEventListener('click', e => { e.stopPropagation(); handlers.min(); });
  ma.addEventListener('click', e => { e.stopPropagation(); handlers.max(); });
  cl.addEventListener('click', e => { e.stopPropagation(); handlers.close(); });
  c.addEventListener('pointerdown', e => e.stopPropagation());
  c.addEventListener('dblclick', e => e.stopPropagation());
  bar.appendChild(c);
  bar.addEventListener('dblclick', e => { if (e.target.closest('.title-bar') === bar) handlers.max(); });
}
function setMaxButton(win, isMax) {
  const b = $(':scope > .title-bar .title-bar-controls button:nth-child(2)', win);
  if (!b) return;
  b.setAttribute('aria-label', isMax ? 'Restore' : 'Maximize');
  b.title = isMax ? 'Restore Down' : 'Maximize';
}

/* =====================================================================
   Desktop windows (Filters + one per page)
   ===================================================================== */
const W = name => document.getElementById(`win-${name}`);
const taskBtn = name => $(`.taskbar .task[data-win="${name}"]`);
const isPage = name => PAGES.includes(name);
const shown = name => { const w = W(name); return !!w && !w.classList.contains('is-min') && !w.classList.contains('is-closed'); };
const nameOf = win => win.dataset.win;

function desk() { return { w: innerWidth, h: innerHeight - TASKBAR_H }; }
function defaultGeom(name) {
  const { w, h } = desk();
  const i = PAGES.indexOf(name);
  const off = i * 32;
  const left = Math.max(8, Math.min(110, w * 0.07)) + off;
  return { left, top: 8 + off, width: Math.max(560, w - left - 24 - (3 - i) * 8), height: Math.max(320, h - 16 - off - (3 - i) * 6) };
}
function applyGeom(win, g) {
  const { w, h } = desk();
  const width = Math.min(g.width, w);
  const height = Math.min(g.height, h);
  const left = Math.max(Math.min(g.left, w - 120), 120 - width);
  const top = Math.max(0, Math.min(g.top, h - 32));
  Object.assign(win.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
}
function geomOf(win) {
  const r = win.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

function emit(type, name) { if (isPage(name)) document.dispatchEvent(new CustomEvent(type, { detail: { tab: name } })); }

function focusWin(name) {
  const win = W(name);
  if (!win || !shown(name)) return;
  if (zTop > 1e6) { zTop = 100; $$('.desk-window').forEach(w => { w.style.zIndex = String(++zTop); }); }
  win.style.zIndex = String(++zTop);
  $$('.desk-window').forEach(w => w.classList.toggle('active', w === win));
  emit('page:focus', name);
  syncTaskbar();
}
function topmost(except) {
  return WINS.filter(n => n !== except && shown(n)).sort((a, b) => (+W(b).style.zIndex || 0) - (+W(a).style.zIndex || 0))[0];
}

async function openWin(name, { focus = true, animateIt = true } = {}) {
  const win = W(name);
  if (!win) return;
  const wasHidden = !shown(name);
  const wasMin = win.classList.contains('is-min');
  if (!win.style.width) applyGeom(win, defaultGeom(name));
  // A page opened from closed fills the screen above the taskbar, as the single big window used to.
  // Restore Down returns it to the cascade size; minimizing and restoring keeps whatever the user set.
  const fresh = win.classList.contains('is-closed') && !isMobile();
  if (fresh && !win.classList.contains('is-max')) {
    win.dataset.prev = JSON.stringify(defaultGeom(name));
    win.classList.add('is-max');
    setMaxButton(win, true);
  }
  win.classList.remove('is-closed', 'is-min');
  if (focus) focusWin(name); else syncTaskbar();
  emit('page:open', name);
  if (wasHidden && animateIt) {
    const from = wasMin ? toward(win, taskBtn(name)) : 'scale(.9)';
    await animate(win, [{ transform: from, opacity: 0 }, { transform: 'none', opacity: 1 }], 200);
  }
  refit(win, 0);
}
async function minimizeDesk(name) {
  const win = W(name);
  if (!shown(name)) return;
  closeStart();
  win.dataset.pw = win.offsetWidth;
  win.dataset.ph = win.offsetHeight;
  await animate(win, [{ transform: 'none', opacity: 1 }, { transform: toward(win, taskBtn(name)), opacity: 0 }], 200);
  win.classList.add('is-min');
  const next = topmost(name);
  if (next) focusWin(next); else syncTaskbar();
}
async function closeDesk(name) {
  const win = W(name);
  if (!shown(name) && !win.classList.contains('is-min')) return;
  $$('.chart-window.is-max', win).forEach(c => unmaximize(c, true));
  $$('.chart-window.is-float', win).forEach(dock);
  await animate(win, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.92)', opacity: 0 }], 150);
  win.classList.add('is-closed');
  win.classList.remove('is-min', 'is-max');
  setMaxButton(win, false);
  if (win.dataset.prev) { applyGeom(win, JSON.parse(win.dataset.prev)); delete win.dataset.prev; }
  const next = topmost(name);
  if (next) focusWin(next); else syncTaskbar();
}
function toggleMaxDesk(name) {
  const win = W(name);
  if (isMobile()) return;
  const on = !win.classList.contains('is-max');
  if (on) {
    if (!win.dataset.snap) win.dataset.prev = JSON.stringify(geomOf(win));
    win.classList.add('is-max');
  } else {
    win.classList.remove('is-max');
    if (win.dataset.prev) { applyGeom(win, JSON.parse(win.dataset.prev)); delete win.dataset.prev; }
  }
  delete win.dataset.snap;
  setMaxButton(win, on);
  focusWin(name);
  animate(win, [{ transform: on ? 'scale(.97)' : 'scale(1.02)', opacity: .8 }, { transform: 'none', opacity: 1 }], 150);
}
function snap(name, side) {
  const win = W(name);
  const { w, h } = desk();
  if (!win.dataset.prev) win.dataset.prev = JSON.stringify(geomOf(win));
  win.classList.remove('is-max');
  setMaxButton(win, false);
  win.dataset.snap = side;
  applyGeom(win, { left: side === 'left' ? 0 : Math.floor(w / 2), top: 0, width: Math.ceil(w / 2), height: h });
}

/* drag with Aero Snap */
let snapPreview = null;
function showSnap(kind) {
  if (!kind) { snapPreview?.remove(); snapPreview = null; return; }
  if (!snapPreview) { snapPreview = document.createElement('div'); snapPreview.className = 'snap-preview'; document.body.appendChild(snapPreview); }
  const { w, h } = desk();
  const g = kind === 'max' ? [0, 0, w, h] : kind === 'left' ? [0, 0, w / 2, h] : [w / 2, 0, w / 2, h];
  Object.assign(snapPreview.style, { left: g[0] + 'px', top: g[1] + 'px', width: g[2] + 'px', height: g[3] + 'px' });
}
function enableDeskDrag(win) {
  const name = nameOf(win);
  const bar = $(':scope > .title-bar', win);
  bar.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !canDrag() || e.target.closest('.title-bar') !== bar) return;
    const start = { x: e.clientX, y: e.clientY };
    let off = { x: e.clientX - win.offsetLeft, y: e.clientY - win.offsetTop };
    let moving = false;
    let kind = null;
    bar.setPointerCapture(e.pointerId);
    const move = ev => {
      if (!moving) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return;
        moving = true;
        win.classList.add('is-dragging');
        if (win.classList.contains('is-max') || win.dataset.snap) {
          // Dragging a maximized or snapped window restores it under the cursor, as Windows does.
          const prev = win.dataset.prev ? JSON.parse(win.dataset.prev) : defaultGeom(name);
          const ratio = (ev.clientX - win.offsetLeft) / win.offsetWidth;
          win.classList.remove('is-max');
          setMaxButton(win, false);
          delete win.dataset.prev;
          delete win.dataset.snap;
          applyGeom(win, { ...prev, left: ev.clientX - prev.width * ratio, top: 0 });
          off = { x: prev.width * ratio, y: Math.min(off.y, 14) };
        }
      }
      win.style.left = Math.min(innerWidth - 80, Math.max(80 - win.offsetWidth, ev.clientX - off.x)) + 'px';
      win.style.top = Math.min(innerHeight - TASKBAR_H - 30, Math.max(0, ev.clientY - off.y)) + 'px';
      kind = ev.clientY <= 2 ? 'max' : ev.clientX <= 2 ? 'left' : ev.clientX >= innerWidth - 3 ? 'right' : null;
      showSnap(kind);
    };
    const up = () => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
      win.classList.remove('is-dragging');
      showSnap(null);
      if (!moving) return;
      if (kind === 'max') { delete win.dataset.snap; win.dataset.prev = JSON.stringify({ ...geomOf(win), top: 40 }); toggleMaxDesk(name); }
      else if (kind) snap(name, kind);
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
  });
  win.addEventListener('pointerdown', () => { if (!win.classList.contains('active')) focusWin(name); }, true);
}

function layoutDefault() {
  WINS.forEach(n => {
    const win = W(n);
    win.classList.remove('is-max', 'is-min');
    delete win.dataset.prev;
    delete win.dataset.snap;
    setMaxButton(win, false);
    applyGeom(win, defaultGeom(n));
  });
}

/* =====================================================================
   Chart windows inside a page
   ===================================================================== */
const closed = new Set();
const minimized = new Map(); // chart window -> taskbar button

const pageOf = win => win.closest('.desk-window')?.dataset.win;
function titleOf(win) { return $(':scope > .title-bar .title-bar-text', win)?.textContent.trim() || 'Window'; }

function focusChart(win) {
  if (!win.classList.contains('is-float') && !win.classList.contains('is-max')) return;
  win.style.zIndex = String(++zTop);
  $$('.chart-window.is-float').forEach(w => w.classList.toggle('active', w === win));
  win.classList.add('active');
}
async function minimizeChart(win) {
  if (win.classList.contains('is-max')) unmaximize(win, true);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'task win-task';
  btn.textContent = titleOf(win);
  btn.title = `${titleOf(win)} (${TITLE[pageOf(win)] || ''})`;
  btn.addEventListener('click', () => restoreChart(win));
  btn._target = win;
  ensureSep();
  tasks.appendChild(btn);
  minimized.set(win, btn);
  win.dataset.pw = win.offsetWidth;
  win.dataset.ph = win.offsetHeight;
  await animate(win, [{ transform: 'none', opacity: 1 }, { transform: toward(win, btn), opacity: 0 }], 200);
  win.classList.add('is-min');
  syncSep();
}
async function restoreChart(win) {
  const page = pageOf(win);
  if (page && !shown(page)) await openWin(page);
  else if (page) focusWin(page);
  const btn = minimized.get(win);
  win.classList.remove('is-min');
  hidePeek(true);
  if (btn) {
    minimized.delete(win);
    await animate(win, [{ transform: toward(win, btn), opacity: 0 }, { transform: 'none', opacity: 1 }], 200);
    btn.remove();
  }
  syncSep();
  focusChart(win);
  if (!win.classList.contains('is-float')) win.scrollIntoView({ block: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' });
  refit(win, 0);
}
function maximize(win) {
  const page = pageOf(win);
  if (page) focusWin(page);
  win.dataset.prevFloat = win.classList.contains('is-float') ? '1' : '';
  win.classList.add('is-max');
  win.style.zIndex = '';
  setMaxButton(win, true);
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.className = 'win-backdrop';
    backdrop.addEventListener('click', () => $$('.chart-window.is-max').forEach(w => unmaximize(w)));
  }
  win.parentElement.insertBefore(backdrop, win);
  animate(win, [{ transform: 'scale(.96)', opacity: .6 }, { transform: 'none', opacity: 1 }], 170);
  refit(win, 20);
}
function unmaximize(win, quiet) {
  win.classList.remove('is-max');
  setMaxButton(win, false);
  backdrop?.remove();
  if (win.dataset.prevFloat) focusChart(win);
  if (!quiet) animate(win, [{ transform: 'scale(1.03)', opacity: .7 }, { transform: 'none', opacity: 1 }], 150);
  refit(win, 20);
}
function toggleMaxChart(win) { win.classList.contains('is-max') ? unmaximize(win) : maximize(win); }
async function closeChart(win) {
  if (win.classList.contains('is-max')) unmaximize(win, true);
  await animate(win, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.92)', opacity: 0 }], 150);
  if (win.classList.contains('is-float')) dock(win);
  win.classList.add('is-closed');
  closed.add(win);
  updateBin();
}
function reopenClosed() {
  if (!closed.size) return;
  const pages = new Set([...closed].map(pageOf));
  closed.forEach(w => w.classList.remove('is-closed'));
  closed.clear();
  pages.forEach(p => p && openWin(p));
  updateBin();
}
function restoreAllMinimized() {
  [...minimized.keys()].forEach(restoreChart);
  WINS.filter(n => W(n).classList.contains('is-min')).forEach(n => openWin(n));
}

/* floating (undocked) chart windows */
function ghostFor(win) { return win.previousElementSibling?.classList.contains('win-ghost') ? win.previousElementSibling : null; }
function undock(win, rect) {
  const ghost = document.createElement('div');
  ghost.className = win.className.split(/\s+/).filter(c => /^(span-\d|w-)/.test(c)).concat('win-ghost').join(' ');
  ghost.style.minHeight = Math.min(rect.height, 420) + 'px';
  ghost.innerHTML = `<div><p>“${titleOf(win)}” is undocked.</p><button type="button">Dock here</button></div>`;
  $('button', ghost).addEventListener('click', () => dock(win));
  win.parentElement.insertBefore(ghost, win);
  win.classList.add('is-float');
  const w = Math.min(rect.width, 760, innerWidth - 16);
  const h = Math.min(rect.height, 560, innerHeight - 60);
  Object.assign(win.style, {
    left: Math.max(8, Math.min(rect.left, innerWidth - w - 8)) + 'px',
    top: Math.max(0, Math.min(rect.top, innerHeight - h - 48)) + 'px',
    width: w + 'px', height: h + 'px',
  });
  ro.observe(win);
  focusChart(win);
}
function dock(win) {
  ghostFor(win)?.remove();
  ro.unobserve(win);
  win.classList.remove('is-float', 'is-dragging');
  win.classList.add('active');
  ['left', 'top', 'width', 'height', 'zIndex'].forEach(p => { win.style[p] = ''; });
  refit(win, 20);
}
function dockAll() { $$('.chart-window.is-float').forEach(dock); }
function enableChartDrag(win) {
  const bar = $(':scope > .title-bar', win);
  bar.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !canDrag() || win.classList.contains('is-max')) return;
    const start = { x: e.clientX, y: e.clientY };
    const rect = win.getBoundingClientRect();
    let off = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    let moving = win.classList.contains('is-float');
    if (moving) { focusChart(win); win.classList.add('is-dragging'); }
    bar.setPointerCapture(e.pointerId);
    const move = ev => {
      if (!moving) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return;
        undock(win, rect);
        win.classList.add('is-dragging');
        moving = true;
        const r = win.getBoundingClientRect();
        off = { x: Math.min(off.x, r.width * 0.5), y: Math.min(off.y, 20) };
      }
      win.style.left = Math.min(innerWidth - 60, Math.max(60 - win.offsetWidth, ev.clientX - off.x)) + 'px';
      win.style.top = Math.min(innerHeight - 70, Math.max(0, ev.clientY - off.y)) + 'px';
      const g = ghostFor(win);
      if (g) {
        const r = g.getBoundingClientRect();
        g.classList.toggle('is-target', ev.clientX > r.left && ev.clientX < r.right && ev.clientY > r.top && ev.clientY < r.bottom);
      }
    };
    const up = () => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
      win.classList.remove('is-dragging');
      const g = ghostFor(win);
      if (g?.classList.contains('is-target')) dock(win);
      else if (moving) refit(win, 0);
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
    e.stopPropagation();
  });
  win.addEventListener('pointerdown', () => focusChart(win));
}

/* =====================================================================
   Taskbar: buttons, hover previews (thumbnails + Aero Peek), tray
   ===================================================================== */
function ensureSep() {
  if (!$('.task-sep', tasks)) {
    const s = document.createElement('span');
    s.className = 'task-sep';
    tasks.appendChild(s);
  }
}
function syncSep() { const s = $('.task-sep', tasks); if (s) s.hidden = minimized.size === 0; }

function syncTaskbar() {
  const top = topmost();
  WINS.forEach(n => {
    const b = taskBtn(n);
    if (!b) return;
    const win = W(n);
    b.classList.toggle('is-open', !win.classList.contains('is-closed'));
    b.setAttribute('aria-current', String(n === top && win.classList.contains('active')));
    b.title = win.classList.contains('is-closed') ? `Open ${TITLE[n]}` : TITLE[n];
  });
}
function onTaskClick(name) {
  hidePeek(true);
  const win = W(name);
  if (win.classList.contains('is-closed') || win.classList.contains('is-min')) openWin(name);
  else if (topmost() === name && win.classList.contains('active')) minimizeDesk(name);
  else focusWin(name);
}

// Hover previews: a live snapshot of the window, rendered in a shadow root so it never collides
// with ids, observers or the build effect on the real page.
let peek = null;
let peekTimer = null;
let hideTimer = null;
const PEEK_CSS = ['css/7.css', 'css/dashboard.css', 'css/desktop.css'];
// Plotly injects its own rules through the CSSOM; copy them so cloned charts lay out the same.
function plotlyCss() {
  let out = '';
  for (const sh of document.styleSheets) {
    const id = sh.ownerNode && sh.ownerNode.id || '';
    if (!id.startsWith('plotly')) continue;
    try { out += [...sh.cssRules].map(r => r.cssText).join('\n'); } catch (e) { /* cross-origin sheet */ }
  }
  return out;
}
function thumbnail(win, maxW = 220, maxH = 140) {
  const live = win.offsetParent !== null || win.classList.contains('desk-window') && !win.classList.contains('is-min') && !win.classList.contains('is-closed');
  const w = live ? win.offsetWidth : +win.dataset.pw || 600;
  const h = live ? win.offsetHeight : +win.dataset.ph || 400;
  const s = Math.min(maxW / w, maxH / h);
  const host = document.createElement('div');
  host.className = 'peek-thumb';
  host.style.width = Math.round(w * s) + 'px';
  host.style.height = Math.round(h * s) + 'px';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = PEEK_CSS.map(href => `<link rel="stylesheet" href="${href}">`).join('')
    + `<style>:host{display:block;overflow:hidden;contain:strict}.scaler{transform:scale(${s});transform-origin:0 0;width:${w}px;height:${h}px;position:relative;pointer-events:none}
       .scaler>.window{position:absolute!important;inset:0!important;width:${w}px!important;height:${h}px!important;margin:0!important;display:flex!important;resize:none!important;animation:none!important}
       .scaler>.chart-window{display:block!important;overflow:hidden}
       .win-backdrop{display:none}${plotlyCss()}</style>`;
  const scaler = document.createElement('div');
  scaler.className = 'scaler';
  const clone = win.cloneNode(true);
  clone.classList.remove('is-min', 'is-closed', 'is-max', 'is-float', 'is-dragging');
  clone.removeAttribute('id');
  clone.style.cssText = '';
  $$('[id]', clone).forEach(n => n.removeAttribute('id'));
  scaler.appendChild(clone);
  root.appendChild(scaler);
  // Keep the preview scrolled to where the real window is.
  const src = $$('.window-body, .page-main', win);
  const dst = $$('.window-body, .page-main', clone);
  requestAnimationFrame(() => src.forEach((el, k) => { if (dst[k] && el.scrollTop) dst[k].scrollTop = el.scrollTop; }));
  return host;
}
function peekTargetOf(btn) {
  if (btn._target) return { win: btn._target, title: titleOf(btn._target), chart: true };
  const name = btn.dataset.win;
  const win = W(name);
  if (!win || win.classList.contains('is-closed')) return null;
  return { win, title: TITLE[name], name };
}
function showPeek(btn) {
  const t = peekTargetOf(btn);
  hidePeek(true);
  if (!t) return;
  const p = document.createElement('div');
  p.className = 'peek';
  p.innerHTML = '<div class="peek-head"><span></span><button type="button" aria-label="Close" title="Close">×</button></div>';
  $('.peek-head span', p).textContent = t.title;
  const thumb = thumbnail(t.win);
  p.appendChild(thumb);
  document.body.appendChild(p);
  const r = btn.getBoundingClientRect();
  const pw = p.offsetWidth;
  p.style.left = Math.max(4, Math.min(innerWidth - pw - 4, r.left + r.width / 2 - pw / 2)) + 'px';
  $('.peek-head button', p).addEventListener('click', e => {
    e.stopPropagation();
    hidePeek(true);
    if (t.chart) { minimized.get(t.win)?.remove(); minimized.delete(t.win); syncSep(); t.win.classList.remove('is-min'); closeChart(t.win); }
    else closeDesk(t.name);
  });
  p.addEventListener('click', () => { hidePeek(true); t.chart ? restoreChart(t.win) : (shown(t.name) ? focusWin(t.name) : openWin(t.name)); });
  // Aero Peek: hovering the preview fades every other window so the real one shows through.
  thumb.addEventListener('pointerenter', () => {
    const target = t.chart ? null : t.win;
    if (!target || !shown(t.name)) return;
    document.body.classList.add('peeking');
    target.classList.add('peek-target');
  });
  thumb.addEventListener('pointerleave', endAeroPeek);
  p.addEventListener('pointerenter', () => clearTimeout(hideTimer));
  p.addEventListener('pointerleave', () => hidePeek());
  peek = p;
  animate(p, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], 140);
}
function endAeroPeek() {
  document.body.classList.remove('peeking');
  $$('.peek-target').forEach(n => n.classList.remove('peek-target'));
}
function hidePeek(now) {
  clearTimeout(peekTimer);
  clearTimeout(hideTimer);
  const go = () => { peek?.remove(); peek = null; endAeroPeek(); };
  if (now) go(); else hideTimer = setTimeout(go, 280);
}
function wirePeek() {
  tasks.addEventListener('pointerover', e => {
    const btn = e.target.closest('.task');
    if (!btn || e.pointerType !== 'mouse' || startMenu) return;
    clearTimeout(hideTimer);
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => showPeek(btn), peek ? 60 : 420);
  });
  tasks.addEventListener('pointerout', e => {
    if (e.target.closest('.task') && !e.relatedTarget?.closest?.('.task')) { clearTimeout(peekTimer); hidePeek(); }
  });
}

function buildTray() {
  const tray = document.createElement('div');
  tray.className = 'tray';
  const apiEl = $('#taskbar-api');
  if (apiEl) tray.appendChild(apiEl);
  const clock = document.createElement('button');
  clock.type = 'button';
  clock.className = 'tray-clock';
  const tick = () => {
    const d = new Date();
    clock.innerHTML = `<span class="clk-time">${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span><br class="clk-date"><span class="clk-date">${d.toLocaleDateString()}</span>`;
    clock.title = d.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  };
  tick();
  setInterval(tick, 15000);
  const show = document.createElement('button');
  show.type = 'button';
  show.className = 'show-desktop';
  show.title = 'Show desktop';
  show.setAttribute('aria-label', 'Show desktop');
  show.addEventListener('click', toggleDesktop);
  tray.append(clock, show);
  taskbar.appendChild(tray);
  $$('.taskbar .task[data-win]').forEach(b => {
    const n = b.dataset.win;
    b.insertAdjacentHTML('afterbegin', `<span class="task-ico">${ICON[n]}</span>`);
    b.addEventListener('click', () => onTaskClick(n));
  });
}
let hiddenByDesktop = [];
function toggleDesktop() {
  const open = WINS.filter(shown);
  if (open.length) { hiddenByDesktop = open; open.forEach(minimizeDesk); }
  else { hiddenByDesktop.forEach(n => openWin(n, { focus: false })); const t = hiddenByDesktop.at(-1); if (t) focusWin(t); hiddenByDesktop = []; }
}

/* =====================================================================
   Start menu
   ===================================================================== */
let startMenu = null;
const orb = () => $('#start-orb');
function closeStart() {
  if (!startMenu) return;
  startMenu.remove();
  startMenu = null;
  orb()?.classList.remove('is-open');
  orb()?.setAttribute('aria-expanded', 'false');
}
function openStart() {
  closeStart();
  hidePeek(true);
  const anim = !document.documentElement.classList.contains('wp-still');
  const m = document.createElement('div');
  m.className = 'start-menu';
  m.setAttribute('aria-label', 'Start menu');
  m.innerHTML = `
    <div class="sm-left"><ul>
      ${WINS.map(n => `<li><button data-go="${n}"><span class="ico">${ICON[n]}</span><span>${TITLE[n]}</span></button></li>`).join('')}
      <li><hr></li>
      <li><button data-act="reopen" aria-disabled="${!closed.size}"><span class="ico">${closed.size ? ICON.binFull : ICON.bin}</span><span>Reopen closed charts<small>${closed.size} in the Recycle Bin</small></span></button></li>
      <li><button data-act="restore" aria-disabled="${!minimized.size && !WINS.some(n => W(n).classList.contains('is-min'))}"><span class="ico">${ICON.overview}</span><span>Restore minimized windows</span></button></li>
      <li><button data-act="dock" aria-disabled="${!$('.chart-window.is-float')}"><span class="ico">${ICON.insights}</span><span>Dock all charts</span></button></li>
    </ul></div>
    <div class="sm-right">
      <div class="sm-user"><span class="sm-avatar">${state.crop === 'Corn' ? '🌽' : '🌾'}</span>${state.crop}</div>
      <button data-act="cascade">Cascade windows</button>
      <button data-act="side">Show pages side by side</button>
      <button data-act="desk">Show desktop</button>
      <button data-act="bg">Desktop background…</button>
      <button data-act="wall">Animation: ${anim ? 'On' : 'Off'}</button>
      <button data-act="office" class="crt-only">Back to the office</button>
      <span class="sm-spacer"></span>
      <button data-act="switch">Switch crop…</button>
      <button data-act="logoff" class="sm-power">Log off</button>
    </div>`;
  m.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    closeStart();
    if (b.dataset.go) return openWin(b.dataset.go);
    ({
      reopen: reopenClosed,
      restore: restoreAllMinimized,
      dock: dockAll,
      cascade: () => { layoutDefault(); WINS.forEach(n => { if (shown(n)) refit(W(n)); }); syncTaskbar(); },
      side: sideBySide,
      desk: toggleDesktop,
      bg: openPersonalize,
      wall: toggleWallpaper,
      office: toOffice,
      switch: () => logOff(),
      logoff: () => logOff(),
    })[b.dataset.act]?.();
  });
  document.body.appendChild(m);
  startMenu = m;
  orb()?.classList.add('is-open');
  orb()?.setAttribute('aria-expanded', 'true');
  $('button', m)?.focus({ preventScroll: true });
}
function sideBySide() {
  const open = PAGES.filter(shown);
  if (!open.length) return;
  const { w, h } = desk();
  const side = 0;
  const cols = open.length <= 2 ? open.length : 2;
  const rows = Math.ceil(open.length / cols);
  open.forEach((n, i) => {
    const win = W(n);
    win.classList.remove('is-max');
    setMaxButton(win, false);
    delete win.dataset.prev;
    delete win.dataset.snap;
    const cw = (w - side) / cols;
    const rh = h / rows;
    applyGeom(win, { left: side + (i % cols) * cw, top: Math.floor(i / cols) * rh, width: cw, height: rh });
  });
}

/* =====================================================================
   Desktop icons, balloon, wallpaper
   ===================================================================== */
let binIcon = null;
// Leave the desk: crt.js flies the camera back out to the 3D office.
function toOffice() { document.dispatchEvent(new CustomEvent('crt:stand')); }
function buildIcons() {
  const wrap = document.createElement('div');
  wrap.className = 'desk-icons';
  wrap.setAttribute('aria-label', 'Desktop');
  const items = [
    ...PAGES.map(n => [TITLE[n], ICON[n], () => openWin(n)]),
    ['Recycle Bin', ICON.bin, reopenClosed],
    ['Office', ICON.office, toOffice],
  ];
  items.forEach(([label, icon, run]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = label === 'Office' ? 'desk-icon crt-only' : 'desk-icon';
    b.innerHTML = `${icon}<span>${label}</span>`;
    b.title = label === 'Recycle Bin' ? 'Double-click to put closed charts back'
      : label === 'Office' ? 'Double-click to stand up and go back to the office' : `Double-click to open ${label}`;
    b.addEventListener('click', e => {
      $$('.desk-icon', wrap).forEach(x => x.classList.toggle('is-sel', x === b));
      if (e.pointerType === 'touch' || e.detail === 0) run();
    });
    b.addEventListener('dblclick', run);
    wrap.appendChild(b);
    if (label === 'Recycle Bin') binIcon = b;
  });
  document.body.insertBefore(wrap, $('.desk-window'));
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest('.desk-icon')) $$('.desk-icon', wrap).forEach(x => x.classList.remove('is-sel'));
  });
}
function updateBin() {
  if (!binIcon) return;
  binIcon.querySelector('svg').outerHTML = closed.size ? ICON.binFull : ICON.bin;
}

let balloonTimer = null;
function balloon(title, text) {
  $('.balloon')?.remove();
  const b = document.createElement('div');
  b.className = 'balloon';
  b.setAttribute('role', 'status');
  b.innerHTML = '<b></b><span></span><button type="button" aria-label="Close">×</button>';
  b.querySelector('b').textContent = title;
  b.querySelector('span').textContent = text;
  b.querySelector('button').addEventListener('click', () => b.remove());
  document.body.appendChild(b);
  clearTimeout(balloonTimer);
  balloonTimer = setTimeout(() => b.remove(), 7000);
}

function buildWallpaper() {
  const wp = document.createElement('div');
  wp.className = 'wallpaper';
  wp.setAttribute('aria-hidden', 'true');
  let html = '<div class="ribbon r3"></div><div class="ribbon r1"></div><div class="streak"></div><div class="ribbon r2"></div><div class="hills"></div>';
  const n = innerWidth < 600 ? 7 : 14;
  for (let i = 0; i < n; i++) {
    const size = 14 + Math.round(Math.random() * 46);
    html += `<i class="bubble" style="left:${(Math.random() * 96).toFixed(1)}%;width:${size}px;height:${size}px;`
      + `--d:${(18 + Math.random() * 22).toFixed(1)}s;--dl:-${(Math.random() * 30).toFixed(1)}s;--sway:${Math.round(Math.random() * 80 - 40)}px"></i>`;
  }
  wp.innerHTML = html;
  document.body.prepend(wp);
  if (store.get('w7-wallpaper') === 'still') document.documentElement.classList.add('wp-still');
  applyBackground(savedBackground());
}
function toggleWallpaper() {
  const still = document.documentElement.classList.toggle('wp-still');
  store.set('w7-wallpaper', still ? 'still' : 'anim');
}

/* ---------- Desktop background picker (Personalize window) ---------- */
const BACKGROUNDS = [
  { id: 'rice', name: 'Paddy field', group: 'Pictures', img: 'assets/rice-field.jpg', color: '#c98a4a' },
  { id: 'terraces', name: 'Rice terraces', group: 'Pictures', img: 'assets/rice-terraces.svg', color: '#2f7fd0' },
  { id: 'aero', name: 'Aero (animated)', group: 'Pictures' },
  { id: 'c-blue', name: 'Windows blue', group: 'Solid colors', color: '#3a6ea5' },
  { id: 'c-green', name: 'Paddy green', group: 'Solid colors', color: '#3f7d3a' },
  { id: 'c-harvest', name: 'Harvest gold', group: 'Solid colors', color: '#c28a2c' },
  { id: 'c-slate', name: 'Slate', group: 'Solid colors', color: '#3b4654' },
];
const BG_FITS = { fill: 'Fill', fit: 'Fit', stretch: 'Stretch', center: 'Center' };
const BG_SIZE = { fill: 'cover', fit: 'contain', stretch: '100% 100%', center: 'auto' };
function savedBackground() {
  const id = store.get('w7-bg') || 'rice';
  const fit = BG_FITS[store.get('w7-bg-fit')] ? store.get('w7-bg-fit') : 'fill';
  if (id === 'custom') {
    const img = store.get('w7-bg-custom');
    return img ? { id, img, fit } : { id: 'rice', fit };
  }
  return { id: BACKGROUNDS.some(b => b.id === id) ? id : 'rice', fit };
}
function bgOption(id, customImg) {
  if (id === 'custom') return { id, name: 'Your picture', img: customImg, color: '#1e2a38' };
  return BACKGROUNDS.find(b => b.id === id) || BACKGROUNDS[0];
}
function applyBackground(sel) {
  const wp = $('.wallpaper');
  if (!wp) return;
  const opt = bgOption(sel.id, sel.img);
  wp.classList.remove('wp-rice', 'wp-photo', 'wp-solid');
  wp.style.removeProperty('--wp-img');
  wp.style.removeProperty('--wp-color');
  wp.style.removeProperty('--wp-size');
  wp.style.removeProperty('--wp-pos');
  wp.dataset.bg = opt.id;
  if (opt.img) {
    wp.classList.add('wp-photo');
    if (opt.id === 'rice') wp.classList.add('wp-rice');
    wp.style.setProperty('--wp-img', `url("${new URL(opt.img, document.baseURI).href}")`);
    wp.style.setProperty('--wp-color', opt.color);
    wp.style.setProperty('--wp-size', BG_SIZE[sel.fit] || 'cover');
    if (sel.fit !== 'fill' || opt.id !== 'rice') wp.style.setProperty('--wp-pos', 'center');
  } else if (opt.color) {
    wp.classList.add('wp-solid');
    wp.style.setProperty('--wp-color', opt.color);
  }
}
function saveBackground(sel) {
  let ok = true;
  if (sel.id === 'custom') {
    try { localStorage.setItem('w7-bg-custom', sel.img); } catch (e) { ok = false; }
  }
  store.set('w7-bg', ok ? sel.id : 'rice');
  store.set('w7-bg-fit', sel.fit);
  return ok;
}
// Downscale a chosen picture so it fits in localStorage and keeps the desktop light.
function readPicture(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const k = Math.min(1, 1920 / im.naturalWidth, 1200 / im.naturalHeight);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.naturalWidth * k));
      c.height = Math.max(1, Math.round(im.naturalHeight * k));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable')); };
    im.src = url;
  });
}

let personalize = null;
function closePersonalize(revert) {
  if (!personalize) return;
  if (revert) applyBackground(personalize.original);
  personalize.el.remove();
  personalize = null;
}
function openPersonalize() {
  closeStart();
  closeDeskMenu();
  if (personalize) { personalize.el.querySelector('.bg-option[aria-checked=true]')?.focus(); return; }
  const original = savedBackground();
  const sel = { ...original };
  let custom = original.id === 'custom' ? original.img : store.get('w7-bg-custom');
  const el = document.createElement('div');
  el.className = 'window active personalize ab-skip ab-done';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Desktop Background');
  const thumb = o => o.img
    ? `<span class="bg-thumb" style="background-image:url('${o.img}')"></span>`
    : o.color ? `<span class="bg-thumb" style="background:${o.color}"></span>`
    : '<span class="bg-thumb bg-thumb-aero"></span>';
  const groups = [...new Set(BACKGROUNDS.map(b => b.group))];
  el.innerHTML = `
    <div class="title-bar">
      <div class="title-bar-text">Desktop Background</div>
      <div class="title-bar-controls"><button aria-label="Close" data-pz="cancel"></button></div>
    </div>
    <div class="window-body has-space">
      <p class="pz-lead">Choose your desktop background</p>
      <p class="pz-sub">Click a picture to preview it on your desktop, then save.</p>
      <div class="pz-list" role="radiogroup" aria-label="Backgrounds">
        ${groups.map(g => `<div class="pz-group">${g}</div><div class="pz-grid">
          ${BACKGROUNDS.filter(b => b.group === g).map(b => `<button type="button" class="bg-option" role="radio" data-bg="${b.id}">${thumb(b)}<span class="bg-name">${b.name}</span></button>`).join('')}
        </div>`).join('')}
        <div class="pz-group">Your pictures</div>
        <div class="pz-grid pz-custom"></div>
      </div>
      <div class="pz-row">
        <label for="pz-fit">Picture position:</label>
        <select id="pz-fit">${Object.entries(BG_FITS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
        <button type="button" data-pz="browse">Browse…</button>
        <input type="file" accept="image/*" hidden>
      </div>
      <p class="pz-status" role="status"></p>
      <section class="field-row pz-actions">
        <button type="button" data-pz="save" class="default">Save changes</button>
        <button type="button" data-pz="cancel">Cancel</button>
      </section>
    </div>`;
  const fitSel = $('#pz-fit', el);
  const status = $('.pz-status', el);
  const fileIn = $('input[type=file]', el);
  const renderCustom = () => {
    $('.pz-custom', el).innerHTML = custom
      ? `<button type="button" class="bg-option" role="radio" data-bg="custom"><span class="bg-thumb" style="background-image:url('${custom}')"></span><span class="bg-name">Your picture</span></button>`
      : '<p class="pz-empty">Use Browse… to add a picture from your computer.</p>';
  };
  const sync = () => {
    $$('.bg-option', el).forEach(b => {
      const on = b.dataset.bg === sel.id;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    fitSel.value = sel.fit;
    const opt = bgOption(sel.id, custom);
    fitSel.disabled = !opt.img;
    applyBackground({ ...sel, img: custom });
  };
  renderCustom();
  sync();
  el.addEventListener('click', e => {
    const opt = e.target.closest('.bg-option');
    if (opt) { sel.id = opt.dataset.bg; status.textContent = ''; sync(); return; }
    const act = e.target.closest('[data-pz]')?.dataset.pz;
    if (act === 'cancel') closePersonalize(true);
    else if (act === 'browse') fileIn.click();
    else if (act === 'save') {
      const ok = saveBackground({ ...sel, img: custom });
      if (!ok) { status.textContent = 'That picture is too large to keep after a reload. Try a smaller one.'; return; }
      closePersonalize(false);
    }
  });
  el.addEventListener('keydown', e => {
    const opts = $$('.bg-option', el);
    const i = opts.indexOf(document.activeElement);
    if (i < 0 || !['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const next = opts[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length];
    sel.id = next.dataset.bg; sync(); next.focus();
  });
  fitSel.addEventListener('change', () => { sel.fit = fitSel.value; sync(); });
  fileIn.addEventListener('change', async () => {
    const f = fileIn.files[0];
    fileIn.value = '';
    if (!f) return;
    status.textContent = 'Loading picture…';
    try {
      custom = await readPicture(f);
      sel.id = 'custom';
      status.textContent = '';
      renderCustom();
      sync();
    } catch (e) {
      status.textContent = 'That file could not be opened as a picture.';
    }
  });
  enablePersonalizeDrag(el);
  document.body.appendChild(el);
  personalize = { el, original };
  $('.bg-option[aria-checked=true]', el)?.focus({ preventScroll: true });
}
function enablePersonalizeDrag(el) {
  const bar = $('.title-bar', el);
  bar.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    const r = el.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    el.style.transform = 'none';
    el.style.left = `${r.left}px`; el.style.top = `${r.top}px`;
    bar.setPointerCapture(e.pointerId);
    const move = ev => {
      el.style.left = `${Math.min(innerWidth - 80, Math.max(-r.width + 80, ev.clientX - dx))}px`;
      el.style.top = `${Math.min(innerHeight - 70, Math.max(0, ev.clientY - dy))}px`;
    };
    const up = () => { bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
  });
}

// Right-click on the empty desktop opens a small menu with Personalize, as in Windows 7.
let deskMenu = null;
function closeDeskMenu() { deskMenu?.remove(); deskMenu = null; }
function onDesktopContext(e) {
  const t = e.target;
  if (!(t === document.body || t === document.documentElement || t.classList?.contains('desk-icons'))) return;
  e.preventDefault();
  closeDeskMenu();
  closeStart();
  const m = document.createElement('div');
  m.className = 'desk-menu';
  m.setAttribute('role', 'menu');
  m.innerHTML = '<button type="button" role="menuitem" data-dm="desk">Show desktop</button><hr><button type="button" role="menuitem" data-dm="pz">Personalize</button>';
  document.body.appendChild(m);
  m.style.left = `${Math.min(e.clientX, innerWidth - m.offsetWidth - 4)}px`;
  m.style.top = `${Math.min(e.clientY, innerHeight - m.offsetHeight - 44)}px`;
  m.addEventListener('click', ev => {
    const a = ev.target.closest('[data-dm]')?.dataset.dm;
    if (!a) return;
    closeDeskMenu();
    if (a === 'pz') openPersonalize(); else toggleDesktop();
  });
  deskMenu = m;
  $('button', m).focus({ preventScroll: true });
}

/* =====================================================================
   Logon screen (landing page)
   ===================================================================== */
const logon = $('#logon');
async function fillLogon() {
  try {
    const meta = await api.get('meta', {}, { key: 'logon-meta' });
    const data = $('#logon-data');
    if (data) {
      data.textContent = `PSA OpenSTAT quarterly volume of production and area harvested, ${meta.first_year}–${meta.last_year}: `
        + `${meta.regions.length} regions and ${meta.provinces.length} provinces, for palay and corn.`;
    }
    await Promise.all(['Palay', 'Corn'].map(async crop => {
      const r = await api.get('overview/kpis', { crop, region: 'ALL', year_from: meta.first_year, year_to: meta.last_year, metric: 'production_mt' }, { key: `logon-${crop}` });
      const cards = (r.meta && r.meta.cards) || [];
      const pick = k => cards.find(c => c.key === k);
      const el = $(`.tile-stats[data-stats="${crop}"]`);
      if (!el) return;
      const p = pick('production');
      const y = pick('yield');
      const g = pick('growth');
      const s = pick('share');
      el.innerHTML = [
        p && `<span><b>${p.value}</b> ${p.label.replace('Production', 'in')}</span>`,
        y && `<span><b>${y.value}</b> average yield</span>`,
        g && `<span><b>${g.value}</b> growth since ${meta.first_year}</span>`,
        s && `<span>Top: <b>${s.value}</b></span>`,
      ].filter(Boolean).join('');
    }));
  } catch (err) {
    $$('.tile-stats').forEach(el => { el.textContent = 'Start the API to see the latest figures.'; });
  }
}
function showLogon() {
  document.body.classList.add('logged-out');
  logon.hidden = false;
  $('#logon-pick').hidden = false;
  $('#logon-welcome').hidden = true;
  closeStart();
  hidePeek(true);
  animate(logon, [{ opacity: 0 }, { opacity: 1 }], 300);
  $('.logon-tile', logon)?.focus({ preventScroll: true });
}
function logOff() {
  $$('.chart-window.is-max').forEach(w => unmaximize(w, true));
  showLogon();
}
async function signIn(crop, { instant = false } = {}) {
  if (crop) setFilters({ crop });
  if (session) store.set('w7-session', '1', session);
  const skip = $('#logon-skip');
  if (skip && !instant) store.set('w7-skip-logon', skip.checked ? '1' : '');
  if (!instant) {
    $('#logon-pick').hidden = true;
    $('#logon-welcome').hidden = false;
    await new Promise(r => setTimeout(r, reduceMotion() ? 250 : 1100));
    await animate(logon, [{ opacity: 1 }, { opacity: 0 }], 350);
  }
  logon.hidden = true;
  document.body.classList.remove('logged-out');
  const first = !WINS.some(n => W(n).style.width);
  if (first) firstLayout();
  else WINS.filter(shown).forEach(n => emit('page:open', n));
  const top = topmost();
  if (top) focusWin(top);
  syncTaskbar();
}
// After sign-in the desktop starts empty: pages open from the taskbar, desktop icons or Start menu.
function firstLayout() {
  layoutDefault();
  WINS.forEach(n => W(n).classList.add('is-closed'));
  if (!session || !store.get('w7-tip', session)) {
    store.set('w7-tip', '1', session || localStorage);
    setTimeout(() => balloon('Open a page to begin', isMobile()
      ? 'Tap a page on the taskbar or a desktop icon.'
      : 'Double-click a desktop icon or click a page on the taskbar. Each page opens in its own window with its filters built in.'), 700);
  }
}

/* =====================================================================
   boot
   ===================================================================== */
function init() {
  if (!taskbar) return;
  buildWallpaper();
  buildIcons();
  buildTray();
  wirePeek();

  $$('.desk-window').forEach(win => {
    const n = nameOf(win);
    addControls(win, { min: () => minimizeDesk(n), max: () => toggleMaxDesk(n), close: () => closeDesk(n) });
    enableDeskDrag(win);
    ro.observe(win);
  });
  $$('.chart-window.window').forEach(win => {
    addControls(win, { min: () => minimizeChart(win), max: () => toggleMaxChart(win), close: () => closeChart(win) });
    enableChartDrag(win);
    watchPlot(win);
  });

  const o = orb();
  if (o) {
    o.setAttribute('aria-label', 'Start');
    o.setAttribute('aria-haspopup', 'true');
    o.setAttribute('aria-expanded', 'false');
    o.title = 'Start';
    o.addEventListener('click', e => { e.stopPropagation(); startMenu ? closeStart() : openStart(); });
  }
  document.addEventListener('pointerdown', e => {
    if (startMenu && !e.target.closest('.start-menu, #start-orb')) closeStart();
    if (deskMenu && !e.target.closest('.desk-menu')) closeDeskMenu();
  });
  document.addEventListener('contextmenu', onDesktopContext);
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (deskMenu) { closeDeskMenu(); return; }
    if (startMenu) { closeStart(); orb()?.focus(); return; }
    if (personalize) { closePersonalize(true); return; }
    const m = $('.chart-window.is-max');
    if (m) unmaximize(m);
  });
  addEventListener('resize', () => {
    if (!canDrag()) dockAll();
    WINS.forEach(n => {
      const win = W(n);
      if (!win.style.width) return;
      if (win.dataset.snap) snap(n, win.dataset.snap);
      else applyGeom(win, geomOf(win));
    });
  });

  // Logon
  $$('.logon-tile').forEach(t => t.addEventListener('click', () => signIn(t.dataset.crop)));
  const skipBox = $('#logon-skip');
  if (skipBox) skipBox.checked = store.get('w7-skip-logon') === '1';
  fillLogon();
  const skip = /[?&]nologin\b/.test(location.search) || store.get('w7-skip-logon') === '1'
    || (session && store.get('w7-session', session) === '1');
  if (skip) signIn(null, { instant: true });
  else showLogon();
}

init();
