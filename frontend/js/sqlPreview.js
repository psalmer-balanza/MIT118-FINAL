// Chart window text: title, subtitle, insight sentence, expandable SQL panel and the row-count status field.
import { esc } from './palette.js';

const $ = id => document.getElementById(id);

export function setText(key, { title, subtitle, insight } = {}) {
  if (title !== undefined && $(`${key}-title`)) $(`${key}-title`).textContent = title;
  if (subtitle !== undefined && $(`${key}-subtitle`)) $(`${key}-subtitle`).textContent = subtitle || '';
  if (insight !== undefined && $(`${key}-insight`)) $(`${key}-insight`).innerHTML = insight || '';
}

export function setSql(key, sql, rowCount) {
  const pre = $(`${key}-sql`);
  if (pre) pre.textContent = sql || '';
  const rows = $(`${key}-rows`);
  if (rows) rows.textContent = rowCount == null ? '' : `${rowCount.toLocaleString('en-US')} row${rowCount === 1 ? '' : 's'} returned`;
}

// Fill a window from a ChartResponse ({rows, sql, meta}).
export function fill(key, resp, overrides = {}) {
  const m = resp.meta || {};
  setText(key, {
    title: overrides.title ?? m.title,
    subtitle: overrides.subtitle ?? m.subtitle ?? '',
    insight: overrides.insight ?? (m.insight ? esc(m.insight) : ''),
  });
  setSql(key, resp.sql, overrides.rowCount ?? m.row_count ?? (resp.rows ? resp.rows.length : null));
}

export function showError(key, err) {
  setText(key, { insight: `<span style="color:#b8292b">Could not load this chart: ${esc(err.message || err)}</span>` });
}
