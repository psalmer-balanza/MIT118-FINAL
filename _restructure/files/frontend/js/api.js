// Fetch wrapper for /api/*. GET responses are cached by query string; a newer request with the same
// key aborts the older one, so only the latest selection is ever drawn.

const cache = new Map();
const MAX_CACHE = 300;
const inflight = new Map();
let statusHook = () => {};

export function onStatus(fn) { statusHook = fn; }

export function qs(params = {}) {
  return Object.entries(params)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}

export function isAbort(err) {
  return err && (err.name === 'AbortError' || err.aborted);
}

async function request(url, options, key) {
  if (key && inflight.has(key)) inflight.get(key).abort();
  const ctrl = new AbortController();
  if (key) inflight.set(key, ctrl);
  const t0 = performance.now();
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    if (!res.ok) {
      let detail = res.statusText;
      try { detail = JSON.stringify((await res.json()).detail); } catch (e) { /* keep status text */ }
      throw new Error(`${res.status} ${detail}`);
    }
    const data = await res.json();
    statusHook({ ok: true, ms: Math.round(performance.now() - t0), url });
    return data;
  } catch (err) {
    if (!isAbort(err)) statusHook({ ok: false, error: err.message, url });
    throw err;
  } finally {
    if (key && inflight.get(key) === ctrl) inflight.delete(key);
  }
}

export async function get(path, params = {}, { key = path, fresh = false } = {}) {
  const q = qs(params);
  const url = `api/${path}${q ? '?' + q : ''}`;
  if (!fresh && cache.has(url)) return cache.get(url);
  const data = await request(url, {}, key);
  cache.set(url, data);
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
  return data;
}

export function post(path, body, { key = path } = {}) {
  return request(`api/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, key);
}
