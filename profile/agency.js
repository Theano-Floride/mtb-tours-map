// The agency's side: riders who shared their level, the group for the day, and its saved tour plans.
function createAgencyView({ db, busy, must, say }) {
  const $ = (id) => document.getElementById(id);
  let riders = [];
  let picked = null; // share ids, null until the list is first opened

  const group = () => riders.filter((r) => picked.has(r.share_id));

  function drawHeading(agency) {
    $('agencyName').textContent = $('agencyNameEdit').value = agency.name;
    $('agencyArea').textContent = $('agencyAreaEdit').value = agency.area;
    $('noRiders').textContent = `No riders yet. Ask your riders to open “My profile”, choose “${agency.name}” under “Share with an agency” and press “Share my profile”.`;
  }

  function drawGroup() {
    const chosen = group();
    $('group').hidden = !chosen.length;
    if (!chosen.length) return;
    const { descent, climb } = groupLevels(chosen);
    const setBy = (side) => (side && chosen.length > 1 ? `, set by ${side.name}` : '');
    const stat = (side, label) => el('div', {},
      el('b', { textContent: side ? LEVELS[side.level - 1] : 'Not known' }),
      el('span', { textContent: label + setBy(side) }));
    $('groupTitle').textContent = `Your group: ${chosen.length} ${chosen.length === 1 ? 'rider' : 'riders'}`;
    $('groupLevel').replaceChildren(stat(descent, 'hardest trails'), stat(climb, 'climbing pace'));

    $('groupNotes').replaceChildren(...groupNotes(chosen).map((textContent) => el('li', { textContent })));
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
    saveShares(group().map((r) => r.share_id));
    location.href = '../planner/';
  };

  return {
    drawHeading,
    async open(agency) {
      const [list, plan, tours] = await Promise.all([must(db.rpc('my_riders')), loadPlan(db), must(db.rpc('my_tour_plans'))]);
      $('noPlans').hidden = tours.length > 0;
      $('agencyPlans').replaceChildren(...tours.map((tour) => planRow(tour,
        tour.guides.length ? `shared with ${tour.guides.join(', ')}` : 'not shared yet')));
      riders = list;
      drawPlan($('plan'), db, plan);
      $('planTools').hidden = !plan.unlocked;
      picked ??= new Set(savedShares());
      picked = new Set(riders.map((r) => r.share_id).filter((id) => picked.has(id)));
      drawHeading(agency);
      drawRiders();
    },
    clear() {
      riders = [];
      picked = null;
      saveShares([]);
    },
  };
}
