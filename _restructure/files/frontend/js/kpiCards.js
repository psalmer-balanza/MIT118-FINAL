// Context-aware metric cards. Each card: {key, label, value, note, tone?, metric_active?, region?}.
import { esc } from './palette.js';

export function render(containerId, cards, { onClick } = {}) {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.innerHTML = cards.map((c, i) => `
    <div class="metric-card ${c.tone ? 'tone-' + c.tone : ''} ${c.metric_active ? 'is-active' : ''} ${onClick && c.region ? 'is-link' : ''}"
         data-i="${i}" ${onClick && c.region ? 'role="link" tabindex="0" title="Highlight this region"' : ''}>
      <div class="metric-label">${esc(c.label)}</div>
      <div class="metric-value" title="${esc(c.value)}">${esc(c.value)}</div>
      <div class="metric-note">${esc(c.note || '')}</div>
    </div>`).join('');
  if (onClick) {
    el.querySelectorAll('.metric-card.is-link').forEach(node => {
      const card = cards[+node.dataset.i];
      node.addEventListener('click', () => onClick(card));
      node.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(card); } });
    });
  }
}

// Merge cards from several responses (meta.cards) in a fixed order.
export function collect(responses, order) {
  const all = responses.flatMap(r => (r && r.meta && r.meta.cards) || []);
  return order.map(k => all.find(c => c.key === k)).filter(Boolean);
}
