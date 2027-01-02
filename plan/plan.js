// One tour plan. Its guide reads it here. Its agency also shares it from here, and opens it in the planner to change it.
{
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const id = params.get('id');
  const isSample = params.has('sample');
  let db = null;
  let plan = null;
  document.querySelector('[data-site-name]').textContent = SITE.name;

  // Shown at ?sample, so visitors see what a guide gets.
  const SAMPLE = {
    title: 'Ridge and lake day', tour_date: null, agency: 'Sample agency', mine: false,
    notes: 'Meet at the village square at 08:40 for a bike check.\nThe group likes flowing trails. Keep the last descent easy.',
    schedule: {
      place: 'Sample village', level: 2, pace: 2, dh: 14.5, cl: 970, km: 27.7, end: '13:39',
      items: [
        { at: '09:00', title: 'Chapel road', sub: 'Climb · Village to Chapel · 4.2 km · +300 m / −0 m · 62 min', level: 1 },
        { at: '10:02', title: 'Forest road', sub: 'Climb · Chapel to Saddle · 5.0 km · +360 m / −10 m · 74 min', level: 1 },
        { at: '11:16', title: 'Ridge doubletrack', sub: 'Climb · Saddle to Ridge · 4.0 km · +310 m / −10 m · 63 min', level: 2 },
        { at: '12:19', title: 'Pine flow', sub: 'Descent · Ridge to Lake · 6.5 km · 45 min', level: 2 },
        { at: '13:04', title: 'Long way home', sub: 'Descent · Lake to Village · 8.0 km · 35 min', level: 2 },
        { at: '13:39', title: 'Back at the village' },
      ],
    },
    riders: [
      { name: 'Alex', level: 3, descent_score: 3.4, climb_score: 3.2, ebike: false },
      { name: 'Bruno', level: 2, descent_score: 2.3, climb_score: 2.6, ebike: true },
    ],
  };

  function say(text, isError = false) {
    $('message').textContent = text;
    $('message').classList.toggle('error', isError);
    $('message').hidden = !text;
  }
  const must = async (call) => {
    const { data, error } = await call;
    if (error) throw error;
    return data;
  };
  // Runs a button's work once at a time. The message shows next to the button.
  const busy = (button, place, work) => async () => {
    button.disabled = true;
    place().after($('message'));
    say('');
    try { await work(); } catch { say('That didn’t work. Check your connection and try again.', true); }
    button.disabled = false;
  };

  const levelName = (level) => LEVELS[level - 1] ?? 'Not known';

  function draw() {
    const { schedule: s, riders } = plan;
    document.title = plan.title;
    $('title').textContent = plan.title;
    $('sub').textContent = [tourDay(plan.tour_date), s.place, plan.mine ? '' : `from ${plan.agency}`].filter(Boolean).join(' · ');
    const stat = (value, label) => el('div', {}, el('b', { textContent: value }), el('span', { textContent: label }));
    $('stats').replaceChildren(
      stat(`${number(s.dh, 1)} km`, 'downhill'), stat(`${number(s.cl)} m`, 'climbing'), stat(`${number(s.km, 1)} km`, 'total distance'),
      stat(s.end, 'back at the start'), stat(levelName(s.level), 'group level'), stat(levelName(s.pace), 'climbing pace'));
    $('notes').textContent = plan.notes;
    $('notesCard').hidden = !plan.notes;
    $('day').replaceChildren(...s.items.map((item) => el('li', { className: item.pause ? 'break' : '' },
      el('time', { textContent: item.at }),
      el('div', {}, el('b', { textContent: item.title }),
        item.level ? el('span', { className: 'level-name', textContent: levelName(item.level) }) : '',
        item.over ? el('small', { className: 'over', textContent: 'Above the group’s level' }) : '',
        item.sub ? el('small', { textContent: item.sub }) : ''))));
    $('noRiders').hidden = riders.length > 0;
    $('riders').replaceChildren(...riders.map((r) => {
      const side = (label, score) => (score == null ? '' : `${label} ${number(score, 1)} out of 4`);
      const facts = [r.level ? levelName(r.level) : 'No level yet', side('descending', r.descent_score), side('climbing', r.climb_score),
        r.ebike ? 'e-bike' : '', r.level && r.confidence === 'low' ? 'based on very few rides' : ''].filter(Boolean).join(' · ');
      return el('li', {}, el('div', {}, el('b', { textContent: r.name }), el('div', { className: 'muted', textContent: facts })));
    }));
    $('toMap').href = isSample ? '../trail-map/' : `../trail-map/?plan=${id}`;
    $('edit').hidden = $('share').hidden = !plan.mine;
    $('edit').href = `../planner/?plan=${id}`;
    $('remove').hidden = isSample;
    $('remove').textContent = $('removeYes').textContent = plan.mine ? 'Delete plan' : 'Remove from my plans';
    $('removeText').textContent = plan.mine
      ? 'The plan will be deleted for you and for every guide you shared it with. This can’t be undone.'
      : 'The plan will go from your list. The agency can share it with you again.';
    $('plan').hidden = false;
  }

  async function loadGuides() {
    const all = [];
    for (let page = { length: 1000 }; page.length === 1000;) { // Supabase answers with at most 1000 rows at a time
      page = await must(db.from('guides').select('id, name, area').order('name').order('id').range(all.length, all.length + 999));
      all.push(...page);
    }
    return all;
  }

  function drawSharing(guides) {
    const shared = new Set(plan.guides.map((g) => g.id));
    const free = guides.filter((g) => !shared.has(g.id));
    $('guideSelect').replaceChildren(new Option('Choose a guide', ''), ...free.map((g) => new Option(`${g.name} (${g.area})`, g.id)));
    $('guidePick').hidden = !free.length;
    $('noGuides').hidden = guides.length > 0;
    $('sharedWith').replaceChildren(...plan.guides.map((guide) => {
      const stop = el('button', { className: 'ghost', type: 'button', textContent: 'Stop sharing' });
      stop.setAttribute('aria-label', `Stop sharing with ${guide.name}`);
      stop.onclick = busy(stop, () => $('guidePick'), async () => {
        await must(db.rpc('unshare_tour_plan', { plan: id, guide: guide.id }));
        plan.guides = plan.guides.filter((g) => g !== guide);
        drawSharing(guides);
        say(`${guide.name} can no longer see this plan.`);
      });
      return el('li', {}, el('div', {}, el('b', { textContent: guide.name }), el('div', { className: 'muted', textContent: guide.area })), stop);
    }));
    $('guideShare').onclick = busy($('guideShare'), () => $('guidePick'), async () => {
      const guide = guides.find((g) => g.id === $('guideSelect').value);
      if (!guide) return say('Choose a guide first.', true);
      await must(db.rpc('share_tour_plan', { plan: id, guide: guide.id }));
      plan.guides.push(guide);
      drawSharing(guides);
      say(`Shared. ${guide.name} sees the plan under “My tour plans” in their profile.`);
    });
  }

  $('remove').onclick = () => { $('removeConfirm').hidden = false; $('removeNo').focus(); };
  $('removeNo').onclick = () => { $('removeConfirm').hidden = true; };

  async function start() {
    if (isSample) {
      plan = SAMPLE;
      draw();
      return say('Sample with made-up data.');
    }
    db = supabase.createClient(SITE.supabaseUrl, SITE.supabaseKey);
    const { data: { session } } = await db.auth.getSession();
    if (!session) {
      $('title').textContent = 'Tour plan';
      $('signedOut').hidden = false;
      return say('Sign in with your guide or agency profile, then open the plan from your profile.');
    }
    const valid = /^[0-9a-f-]{36}$/i.test(id ?? '');
    [plan] = valid ? await must(db.rpc('get_tour_plan', { plan: id })) : [];
    if (!plan) {
      $('title').textContent = 'You can’t open this plan';
      return say('It was deleted, or it is not shared with you any more.');
    }
    draw();
    $('removeYes').onclick = busy($('removeYes'), () => $('removeConfirm'), async () => {
      await must(plan.mine ? db.rpc('delete_tour_plan', { plan: id }) : db.rpc('unshare_tour_plan', { plan: id, guide: session.user.id }));
      location.replace(`../profile/?as=${plan.mine ? 'agency' : 'guide'}`);
    });
    if (plan.mine) drawSharing(await loadGuides());
  }
  start().catch(() => {
    if (!plan) $('title').textContent = 'Tour plan';
    say('We couldn’t open everything. Check your connection and reload the page.', true);
  });
}
