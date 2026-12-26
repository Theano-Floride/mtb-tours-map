// The guide's side: riders who shared their level, the group for the day, and handing it to the planner.
const GROUP_KEY = 'mtb-group'; // sessionStorage, read by the tour planner in the same tab

// Scores run from 1 to 4 and round down to a level, like the estimator does.
const levelOf = (score) => Math.min(4, Math.max(1, Math.floor(score + 1e-6)));

// What the whole group can ride: trails for its weakest descender, pace of its slowest climber.
function groupLevels(riders) {
  const weakest = (key) => riders.filter((r) => r[key] != null)
    .reduce((low, r) => (!low || r[key] < low[key] ? r : low), null);
  const side = (key) => {
    const rider = weakest(key);
    return rider && { level: levelOf(rider[key]), name: rider.display_name };
  };
  return {
    descent: side('descent_score'),
    climb: side('climb_score'),
    unknown: riders.filter((r) => r.descent_score == null || r.climb_score == null).map((r) => r.display_name),
  };
}

function createGuideView({ db, busy, must, say }) {
  const $ = (id) => document.getElementById(id);
  let riders = [];
  let picked = null; // share ids, null until the list is first opened

  const savedGroup = () => {
    try { return JSON.parse(sessionStorage.getItem(GROUP_KEY)) ?? {}; } catch { return {}; }
  };
  const group = () => riders.filter((r) => picked.has(r.share_id));

  function drawHeading(guide) {
    $('guideName').textContent = $('guideNameEdit').value = guide.name;
    $('guideArea').textContent = $('guideAreaEdit').value = guide.area;
    $('noRiders').textContent = `No riders yet. Ask your riders to open “My profile”, choose “${guide.name}” under “Share with a guide” and press “Share my profile”.`;
  }

  function drawGroup() {
    const chosen = group();
    $('group').hidden = !chosen.length;
    if (!chosen.length) return;
    const { descent, climb, unknown } = groupLevels(chosen);
    const setBy = (side) => (side && chosen.length > 1 ? `, set by ${side.name}` : '');
    const stat = (side, label) => el('div', {},
      el('b', { textContent: side ? LEVELS[side.level - 1] : 'Not known' }),
      el('span', { textContent: label + setBy(side) }));
    $('groupTitle').textContent = `Your group: ${chosen.length} ${chosen.length === 1 ? 'rider' : 'riders'}`;
    $('groupLevel').replaceChildren(stat(descent, 'hardest trails'), stat(climb, 'climbing pace'));

    const notes = [];
    if (unknown.length) notes.push(`Not enough rides to judge: ${unknown.join(', ')}. Ask about their level before you ride, because the plan can’t fully count them.`);
    const unsure = chosen.filter((r) => r.level && r.confidence === 'low').map((r) => r.display_name);
    if (unsure.length) notes.push(`Level based on very few rides: ${unsure.join(', ')}.`);
    const ebikes = chosen.filter((r) => r.ebike).length;
    if (ebikes && ebikes < chosen.length) notes.push(`${ebikes} of ${chosen.length} on an e-bike.`);
    $('groupNotes').replaceChildren(...notes.map((textContent) => el('li', { textContent })));
  }

  function drawRiders() {
    $('noRiders').hidden = riders.length > 0;
    $('riderTools').hidden = !riders.length;
    $('riders').replaceChildren(...riders.map((rider) => {
      const tick = el('input', { type: 'checkbox', checked: picked.has(rider.share_id) });
      tick.onchange = () => {
        if (tick.checked) picked.add(rider.share_id); else picked.delete(rider.share_id);
        drawGroup();
      };
      const facts = [
        rider.level ? LEVELS[rider.level - 1] : 'No level yet',
        rider.ride_count ? `${number(rider.ride_count)} ${rider.ride_count === 1 ? 'ride' : 'rides'}` : '',
        rider.ride_count ? `about ${number(rider.ascent / rider.ride_count)} m of climbing per ride` : '',
        rider.ebike ? 'e-bike' : '',
      ].filter(Boolean).join(' · ');
      const remove = el('button', { className: 'ghost', type: 'button', textContent: 'Remove' });
      remove.setAttribute('aria-label', `Remove ${rider.display_name}`);
      remove.onclick = busy(remove, async () => {
        await must(db.rpc('remove_rider', { share: rider.share_id }));
        riders = riders.filter((r) => r !== rider);
        picked.delete(rider.share_id);
        drawRiders();
        say(`${rider.display_name} is off your list. They can share with you again.`);
      });
      const details = el('details', {}, el('summary', { textContent: 'Details' }),
        levelCard(rider), el('div', { className: 'actions' }, remove));
      details.querySelector('summary').setAttribute('aria-label', `Details for ${rider.display_name}`);
      return el('li', {},
        el('label', { className: 'check' }, tick,
          el('span', {}, el('b', { textContent: rider.display_name }), el('span', { className: 'muted', textContent: facts }))),
        details);
    }));
    drawGroup();
  }

  $('planTour').onclick = () => {
    const chosen = group();
    const { descent, climb, unknown } = groupLevels(chosen);
    sessionStorage.setItem(GROUP_KEY, JSON.stringify({
      shares: chosen.map((r) => r.share_id),
      names: chosen.map((r) => r.display_name),
      descent: descent?.level ?? null, climb: climb?.level ?? null, unknown,
    }));
    location.href = '../planner/';
  };

  return {
    drawHeading,
    async open(guide) {
      const [list, plan] = await Promise.all([must(db.rpc('my_riders')), loadPlan(db)]);
      riders = list;
      drawPlan($('plan'), db, plan);
      $('planTools').hidden = !plan.unlocked;
      picked ??= new Set(savedGroup().shares);
      picked = new Set(riders.map((r) => r.share_id).filter((id) => picked.has(id)));
      drawHeading(guide);
      drawRiders();
    },
    clear() {
      riders = [];
      picked = null;
      sessionStorage.removeItem(GROUP_KEY);
    },
  };
}
