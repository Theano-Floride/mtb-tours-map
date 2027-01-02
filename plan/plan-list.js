// Tour plans in a list, drawn the same way on the guide's and the agency's page. Needs profile/level-card.js.
const tourDay = (date) => (date
  ? new Date(`${date}T12:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })
  : 'No date yet');

function planRow({ id, title, tour_date: date, schedule }, who) {
  const facts = [tourDay(date), `${number(schedule.dh, 1)} km down`, `${number(schedule.cl)} m up`].join(' · ');
  const open = el('a', { className: 'button', href: `../plan/?id=${id}`, textContent: 'Open' });
  open.setAttribute('aria-label', `Open ${title}`);
  return el('li', {},
    el('div', {}, el('b', { textContent: title }),
      el('div', { className: 'muted', textContent: facts }), el('div', { className: 'muted', textContent: who })),
    open);
}
