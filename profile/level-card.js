// The level summary, drawn the same way for the rider and for the guide's shared page.
const LEVELS = ['Beginner', 'Intermediate', 'Advanced', 'Expert'];
const CONFIDENCE = { low: 'low', medium: 'medium', high: 'high' };
const number = (x, digits = 0) => Number(x).toLocaleString('en-GB', { maximumFractionDigits: digits });
const day = (x) => new Date(x).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function scoreRow(label, score, cls, detail) {
  const fill = el('i', { className: cls });
  fill.style.width = `${((score ?? 0) / 4) * 100}%`;
  const text = score == null
    ? 'not enough data'
    : `${number(score, 1)} out of 4${detail ? ` · ${detail}` : ''}`;
  return el('div', { className: 'bar-row' },
    el('span', { textContent: label }), el('div', { className: 'track' }, fill), el('small', { textContent: text }));
}

function levelCard(p) {
  const stat = (value, label) => el('div', {}, el('b', { textContent: value }), el('span', { textContent: label }));
  const notes = [];
  if (p.level) {
    notes.push(`Confidence: ${CONFIDENCE[p.confidence]}`);
    notes.push(p.trails_only ? 'from trails only' : 'from all surfaces, including roads');
  }
  if (p.ebike) notes.push('on an e-bike');
  return el('div', {},
    el('div', { className: 'muted', textContent: 'Level' }),
    el('div', { className: 'level', textContent: p.level ? LEVELS[p.level - 1] : '–' }),
    el('p', { className: 'muted', textContent: notes.join(' · ') }),
    el('div', { className: 'bars' },
      scoreRow('Climbing', p.climb_score, 'climb', p.climb_vam && `${number(p.climb_vam)} m of climbing per hour`),
      scoreRow('Descending', p.descent_score, '', p.steepest_descent && `steepest section ${number(p.steepest_descent)} %`)),
    el('div', { className: 'stats' },
      stat(number(p.ride_count), 'rides'), stat(`${number(p.km, 1)} km`, 'distance'),
      stat(`${number(p.ascent)} m`, 'ascent'), stat(`${number(p.descent)} m`, 'descent')));
}
