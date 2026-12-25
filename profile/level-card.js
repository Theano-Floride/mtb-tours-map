// The level summary, drawn the same way for the rider and for the guide's shared page.
const LEVELS = ['Beginner', 'Intermediate', 'Advanced', 'Expert'];
const CONFIDENCE = { low: 'χαμηλή', medium: 'μέτρια', high: 'υψηλή' };
const number = (x, digits = 0) => Number(x).toLocaleString('el-GR', { maximumFractionDigits: digits });
const day = (x) => new Date(x).toLocaleDateString('el-GR', { day: 'numeric', month: 'long', year: 'numeric' });

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function scoreRow(label, score, cls, detail) {
  const fill = el('i', { className: cls });
  fill.style.width = `${((score ?? 0) / 4) * 100}%`;
  const text = score == null
    ? 'δεν φτάνουν τα δεδομένα'
    : `${number(score, 1)} στα 4${detail ? ` · ${detail}` : ''}`;
  return el('div', { className: 'bar-row' },
    el('span', { textContent: label }), el('div', { className: 'track' }, fill), el('small', { textContent: text }));
}

function levelCard(p) {
  const stat = (value, label) => el('div', {}, el('b', { textContent: value }), el('span', { textContent: label }));
  const notes = [];
  if (p.level) {
    notes.push(`Σιγουριά εκτίμησης: ${CONFIDENCE[p.confidence]}`);
    notes.push(p.trails_only ? 'μόνο από μονοπάτια' : 'από όλες τις επιφάνειες, μαζί με δρόμους');
  }
  if (p.ebike) notes.push('με e-bike');
  return el('div', {},
    el('div', { className: 'muted', textContent: 'Επίπεδο' }),
    el('div', { className: 'level', textContent: p.level ? LEVELS[p.level - 1] : '–' }),
    el('p', { className: 'muted', textContent: notes.join(' · ') }),
    el('div', { className: 'bars' },
      scoreRow('Ανάβαση', p.climb_score, 'climb', p.climb_vam && `${number(p.climb_vam)} μ. υψομετρικά την ώρα`),
      scoreRow('Κατάβαση', p.descent_score, '', p.steepest_descent && `πιο απότομο κομμάτι ${number(p.steepest_descent)} %`)),
    el('div', { className: 'stats' },
      stat(number(p.ride_count), 'βόλτες'), stat(`${number(p.km, 1)} km`, 'απόσταση'),
      stat(`${number(p.ascent)} m`, 'ανάβαση'), stat(`${number(p.descent)} m`, 'κατάβαση')));
}
