// The agency's tours: what is booked, what is missing, and the money. Kept in agency_tours.
// With ?sample it runs on made-up tours and saves nothing.
{
  const $ = (id) => document.getElementById(id);
  const form = $('tourForm');
  const field = form.elements;
  let db = null;
  let tours = [];
  let editing = null; // the tour in the form, null for a new one
  document.querySelector('[data-site-name]').textContent = SITE.name;

  // ---------- dates, as yyyy-mm-dd in the person's own time zone ----------
  const iso = (d) => [d.getFullYear(), `${d.getMonth() + 1}`.padStart(2, '0'), `${d.getDate()}`.padStart(2, '0')].join('-');
  const fromToday = (days) => { const d = new Date(); d.setHours(12); d.setDate(d.getDate() + days); return iso(d); };
  const at = (date) => new Date(`${date}T12:00`);
  const daysUntil = (date) => Math.round((at(date) - at(fromToday(0))) / 864e5);
  const thisYear = new Date().getFullYear();
  const write = (date, month = true) => at(date).toLocaleDateString('en-GB', {
    day: 'numeric', ...(month && { month: 'short' }), ...(month && at(date).getFullYear() !== thisYear && { year: 'numeric' }) });
  const range = ({ starts_on: a, ends_on: b }) => (a === b ? write(a) : `${write(a, a.slice(0, 7) !== b.slice(0, 7))} – ${write(b)}`);

  const money = (x) => `€${Number(x).toLocaleString('en-GB', { minimumFractionDigits: x % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
  const count = (n, one, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;
  const owed = (t) => Math.max(0, Math.round((t.price - t.received) * 100) / 100);
  const isPaid = (t) => t.price > 0 && !owed(t);
  const isPast = (t) => t.ends_on < fromToday(0);

  const TICKS = [
    ['accommodation_done', 'Accommodation', () => 'Book accommodation'],
    ['bikes_done', 'Bikes', () => 'Book bikes'],
    ['guide_done', 'Guide', (t) => (t.guide ? `Confirm ${t.guide} as guide` : 'Find a guide')],
  ];

  function say(text, isError = false) {
    $('message').textContent = text;
    $('message').classList.toggle('error', isError);
    $('message').hidden = !text;
    if (isError) $('message').scrollIntoView({ block: 'nearest' });
  }

  // ---------- saving ----------
  const must = async (call) => {
    const { data, error } = await call;
    if (error) throw error;
    return data;
  };
  const clean = (t) => ({ ...t, price: Number(t.price), received: Number(t.received) });

  async function loadTours() {
    const all = [];
    for (let page = { length: 1000 }; page.length === 1000;) { // Supabase answers with at most 1000 rows at a time
      page = await must(db.from('agency_tours').select('*').order('starts_on').order('id').range(all.length, all.length + 999));
      all.push(...page);
    }
    return all.map(clean);
  }

  // Changes one tour, or adds one when `tour` is null.
  async function store(tour, changes) {
    let saved = { ...tour, ...changes, id: tour?.id ?? `sample-${Date.now()}` };
    if (db) {
      const table = db.from('agency_tours');
      saved = clean(await must((tour ? table.update(changes).eq('id', tour.id) : table.insert(changes)).select().single()));
    }
    tours = [...tours.filter((t) => t.id !== saved.id), saved];
    draw();
  }

  // ---------- drawing ----------
  // A tick that saves itself. Afterwards focus returns to the same box, if it is still on the page.
  function tick(key, checked, label, save) {
    const box = el('input', { type: 'checkbox', checked });
    box.dataset.key = key;
    box.onchange = async () => {
      const wanted = box.checked;
      box.checked = checked; // stays as saved until the change really is saved
      box.disabled = true;
      say('');
      try { await save(wanted); } catch { say('That wasn’t saved. Check your connection and try again.', true); }
      box.disabled = false;
      if (!$('editor').open) document.querySelector(`[data-key="${key}"]`)?.focus();
    };
    return el('label', { className: 'check' }, box, label);
  }

  // Ticking “paid” records the full price. Taking the tick off opens the tour, to correct the amount.
  const setPaid = (t) => (wanted) => (wanted && t.price > 0
    ? store(t, { received: t.price })
    : openEditor(t, wanted ? 'price' : 'received'));

  function tourRow(t) {
    const label = (text) => el('span', { textContent: text });
    const edit = el('button', { className: 'link edit', type: 'button', textContent: 'Edit' });
    edit.setAttribute('aria-label', `Edit ${t.title}`);
    edit.onclick = () => openEditor(t);
    const row = el('div', { className: 'tour' },
      el('div', {}, el('b', { textContent: t.title }),
        el('div', { className: 'muted', textContent: `${count(t.riders, 'rider')} · ${t.guide || 'no guide yet'}` })),
      el('div', { className: 'dates', textContent: range(t) }),
      ...TICKS.map(([name, text]) => tick(`${t.id}-${name}`, t[name], label(text), (on) => store(t, { [name]: on }))),
      tick(`${t.id}-paid`, isPaid(t), label('Paid'), setPaid(t)),
      el('div', { className: 'money', textContent: t.price || t.received ? `${money(t.received)} of ${money(t.price)}` : 'no price yet' }),
      edit);
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', t.title);
    return row;
  }

  function drawList(box, list) {
    const head = el('div', { className: 'tour-head' }, ...['Tour', 'Dates', 'Accommodation', 'Bikes', 'Guide', 'Paid', 'Received', '']
      .map((textContent, i) => el('span', { textContent, className: i > 1 && i < 6 ? 'mid' : i === 6 ? 'money' : '' })));
    head.setAttribute('aria-hidden', 'true');
    box.replaceChildren(...(list.length ? [head, ...list.map(tourRow)] : []));
  }

  // Everything without a tick, soonest tour first. After a tour is over only its money still matters.
  function todos(list) {
    return list.flatMap((t) => [
      ...(isPast(t) ? [] : TICKS.filter(([name]) => !t[name])
        .map(([name, , text]) => ({ t, name, text: text(t), save: (on) => store(t, { [name]: on }) }))),
      ...(owed(t) ? [{ t, name: 'paid', text: `Collect ${money(owed(t))}`, save: setPaid(t) }] : []),
      ...(!t.price && !isPast(t) ? [{ t, name: 'paid', text: 'Set the price', save: setPaid(t) }] : []),
    ]);
  }

  function draw() {
    tours.sort((a, b) => a.starts_on.localeCompare(b.starts_on) || a.title.localeCompare(b.title));
    const upcoming = tours.filter((t) => !isPast(t));
    const past = tours.filter(isPast).reverse();
    const jobs = todos(tours);
    const debtors = tours.filter(owed);
    $('empty').hidden = tours.length > 0;
    $('board').hidden = !tours.length;

    const [next] = upcoming;
    const days = next && daysUntil(next.starts_on);
    const tile = (label, value, note) => el('div', {}, el('span', { textContent: label }), el('b', { textContent: value }), el('span', { textContent: note }));
    $('tiles').replaceChildren(
      tile('Next tour', !next ? 'None' : days < 0 ? 'on now' : days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${number(days)} days`, next?.title ?? 'nothing planned'),
      tile('Coming up', count(upcoming.length, 'tour'), count(upcoming.reduce((sum, t) => sum + t.riders, 0), 'rider')),
      tile('Still to collect', money(debtors.reduce((sum, t) => sum + owed(t), 0)), debtors.length ? `from ${count(debtors.length, 'tour')}` : 'all paid'),
      tile('To do', count(jobs.length, 'thing'), jobs.length ? `first for ${jobs[0].t.title}` : 'nothing missing'));

    $('noUpcoming').hidden = upcoming.length > 0;
    drawList($('tours'), upcoming);
    $('allDone').hidden = jobs.length > 0;
    $('todo').replaceChildren(...jobs.map(({ t, name, text, save }) => el('li', {},
      tick(`todo-${t.id}-${name}`, false, el('span', {}, el('b', { textContent: text }), el('span', { className: 'muted', textContent: t.title })), save),
      el('span', { className: 'muted', textContent: isPast(t) ? `ended ${write(t.ends_on)}` : write(t.starts_on) }))));
    $('pastBox').hidden = !past.length;
    drawList($('past'), past);
  }

  // ---------- the form ----------
  let sureToDelete = false;
  function askDelete(sure) {
    sureToDelete = sure;
    $('remove').textContent = sure ? 'Yes, delete for good' : 'Delete tour';
  }
  function formError(text, input) {
    $('formError').textContent = text;
    $('formError').hidden = !text;
    input?.focus();
  }

  function openEditor(tour, focus = 'title') {
    editing = tour;
    form.reset();
    formError('');
    askDelete(false);
    $('editorTitle').textContent = tour ? 'Edit tour' : 'New tour';
    $('remove').hidden = !tour;
    if (tour) {
      for (const input of form.querySelectorAll('[name]')) {
        if (input.type === 'checkbox') input.checked = tour[input.name];
        else input.value = tour[input.name] || '';
      }
    }
    $('editor').showModal();
    field[focus].focus();
  }

  // Whole numbers of cents, so what we compare is what the database keeps.
  const amount = (input) => (input.validity.badInput ? NaN : Math.round(Number(input.value) * 100) / 100);

  form.onsubmit = async (event) => {
    event.preventDefault();
    const title = field.title.value.trim();
    const [price, received] = [amount(field.price), amount(field.received)];
    const riders = Number(field.riders.value);
    const [from, to] = [field.starts_on.value, field.ends_on.value];
    const badAmount = (x) => !(x >= 0 && x <= 9999999);
    if (!title) return formError('Give the tour a name.', field.title);
    if (!from) return formError('Choose the first day.', field.starts_on);
    if (!to) return formError('Choose the last day. For a one-day tour it is the same day.', field.ends_on);
    if (to < from) return formError('The last day is before the first day.', field.ends_on);
    if ((at(to) - at(from)) / 864e5 > 365.5) return formError('A tour can last up to a year. Check the dates.', field.ends_on);
    if (!Number.isInteger(riders) || riders < 1 || riders > 500) return formError('Write how many riders are coming, from 1 to 500.', field.riders);
    if (badAmount(price)) return formError('Check the total price.', field.price);
    if (badAmount(received)) return formError('Check the amount received.', field.received);
    formError('');
    $('save').disabled = true;
    try {
      await store(editing, {
        title, starts_on: from, ends_on: to, riders, guide: field.guide.value.trim(), price, received,
        ...Object.fromEntries(TICKS.map(([name]) => [name, field[name].checked])),
      });
      $('editor').close();
      say('');
    } catch { formError('That wasn’t saved. Check your connection and try again.'); }
    $('save').disabled = false;
  };
  // Keeps the last day from starting before the first one.
  field.starts_on.onchange = () => { if (!field.ends_on.value || field.ends_on.value < field.starts_on.value) field.ends_on.value = field.starts_on.value; };
  $('cancel').onclick = () => $('editor').close();
  $('newTour').onclick = () => openEditor(null);
  $('remove').onclick = async () => {
    if (!sureToDelete) return askDelete(true);
    $('remove').disabled = true;
    try {
      if (db) await must(db.from('agency_tours').delete().eq('id', editing.id));
      tours = tours.filter((t) => t.id !== editing.id);
      draw();
      $('editor').close();
    } catch { formError('That wasn’t deleted. Check your connection and try again.'); }
    $('remove').disabled = false;
  };

  // ---------- start ----------
  const sample = (title, from, length, riders, guide, done, price, received) => ({
    id: title, title, starts_on: fromToday(from), ends_on: fromToday(from + length - 1), riders, guide,
    accommodation_done: done[0], bikes_done: done[1], guide_done: done[2], price, received });
  if (isSample) {
    tours = [
      sample('Autumn ridge day', -60, 1, 4, 'Nikos', [true, true, true], 360, 360),
      sample('Troodos weekend', 14, 2, 5, 'Nikos', [true, true, true], 2250, 2250),
      sample('Paphos Forest, 3 days', 34, 3, 4, 'Nikos', [true, false, true], 1960, 980),
      sample('Finale Ligure week', 98, 7, 6, '', [false, false, false], 7140, 2140),
    ];
    draw();
  }
  guardTool('Dashboard', 'Tick what is booked or paid, or add a tour, and see the board change.', async (connection) => {
    db = connection;
    $('newTour').disabled = true;
    try {
      tours = await loadTours();
      draw();
      $('newTour').disabled = false;
    } catch { say('We couldn’t open your tours. Check your connection and reload the page.', true); }
  });
}
