// Account, rider profile (private rides, level, sharing) and switching to the guide profile.
{
  const $ = (id) => document.getElementById(id);
  const MAX_BYTES = 20 * 1024 * 1024; // same limit as the storage bucket
  const SURFACES = { road: 'r', dirt: 'd', trail: 't', unknown: 'u' };
  const SURFACE_NAMES = Object.fromEntries(Object.entries(SURFACES).map(([name, code]) => [code, name]));

  // Account holders' routes go only to these surface servers, both based in the EU.
  EPS.splice(0, EPS.length, 'https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter');

  // Links in our emails come back with their outcome after the #; Supabase clears it, so read it first.
  const linkResult = new URLSearchParams(location.hash.slice(1));
  let choosingPassword = linkResult.get('type') === 'recovery' && linkResult.has('access_token');

  const configured = Boolean(SITE.supabaseUrl && SITE.supabaseKey);
  const db = configured && supabase.createClient(SITE.supabaseUrl, SITE.supabaseKey);
  let user = null;
  let profile = null;
  let rides = [];
  let guide = null; // this account's guide profile, if it has one
  let view = 'rider';
  let asGuide = new URLSearchParams(location.search).get('as') === 'guide'; // came from “Create a guide profile”
  // Someone pressing “Sign in” elsewhere, or arriving from an old email link, already has an account.
  let signingUp = !linkResult.has('error') && !new URLSearchParams(location.search).has('signin');

  // ---------- small helpers ----------

  function say(text, isError = false) {
    $('message').textContent = text;
    $('message').classList.toggle('error', isError);
    $('message').hidden = !text;
  }

  // Moves the message next to the control that was used, so it shows up where the person is looking.
  function placeMessage(control) {
    if (control.closest('header')) return $('auth').before($('message'));
    if (control.closest('#rides')) return $('filesLabel').after($('message'));
    const form = control.closest('form');
    if (form) return form.append($('message'));
    if (control.closest('#sharedWith')) return $('guidePick').after($('message'));
    if (control.closest('#riders')) return $('riderTools').before($('message'));
    return (control.closest('#shareOff, #shareOn, .actions') || control).after($('message'));
  }

  const ERRORS = {
    invalid_credentials: 'Wrong email or password.',
    user_already_exists: 'There is already an account with this email. Press “I already have an account”.',
    weak_password: 'This password is too easy to guess. Try a longer one.',
    email_not_confirmed: 'First open the confirmation email we sent you.',
    email_address_not_authorized: 'Profiles are still being tested, so new riders can’t sign up yet.',
    guide_name_taken: 'Another guide already uses this name. Choose a different one.',
    email_address_invalid: 'This email doesn’t look right.',
    over_request_rate_limit: 'Too many attempts. Wait a few minutes.',
    over_email_send_rate_limit: 'Too many emails were sent. Try again in an hour.',
    same_password: 'This is your old password. Choose a new one.',
  };
  const explain = (error) => ERRORS[error.code]
    || (/fetch|network/i.test(error.message) ? 'No connection. Try again.' : `Something went wrong: ${error.message}`);

  // Supabase calls return errors instead of throwing them.
  const must = async (call) => {
    const { data, error } = await call;
    if (error) throw error;
    return data;
  };

  // Runs a button's work once at a time and shows any error.
  const busy = (control, work) => async (event) => {
    event?.preventDefault();
    if (control.disabled) return;
    control.disabled = true;
    placeMessage(control);
    say('');
    try { await work(event); } catch (error) { say(explain(error), true); }
    control.disabled = false;
  };

  function showOnly(id) {
    if ($(id).hidden) { // a new section starts with its message in view
      if (id === 'auth') $('authForm').append($('message'));
      else $('auth').before($('message'));
    }
    for (const section of ['auth', 'setup', 'newPassword', 'profile', 'guide']) $(section).hidden = section !== id;
    $('signOut').hidden = !user;
    const inProfile = id === 'profile' || id === 'guide';
    $('account').hidden = !inProfile;
    $('roleTabs').hidden = !inProfile || !profile || !guide;
    $('showRider').setAttribute('aria-pressed', id === 'profile');
    $('showGuide').setAttribute('aria-pressed', id === 'guide');
    $('addRole').hidden = Boolean(profile && guide);
    $('addRole').textContent = profile ? 'I’m also a guide' : 'I’m also a rider';
    $('deleteGuide').hidden = id !== 'guide';
    $('deleteConfirm').hidden = $('deleteGuideConfirm').hidden = true;
  }

  // ---------- rides and level ----------

  const packStretches = (ride) => ride.w.map((w) => [
    +w.dist.toFixed(1), +w.dz.toFixed(2), +w.dt.toFixed(2), SURFACES[w.p.s] || 'u']);

  // Rebuilds what estimate() needs from a saved ride.
  const unpackRide = (row) => ({
    km: row.km, lift: 0, surf: row.surface_known ? 'ok' : 'blocked',
    w: row.stretches.map(([dist, dz, dt, s]) => ({
      dist, dz, dt, g: (100 * dz) / dist, sp: (3.6 * dist) / dt, vam: (3600 * dz) / dt, p: { s: SURFACE_NAMES[s] },
    })),
  });

  async function parseRide(name, blob) {
    const type = name.split('.').pop().toLowerCase();
    if (type !== 'gpx' && type !== 'fit') throw new Error('only GPX or FIT files work');
    let segments;
    try {
      segments = type === 'gpx' ? parseGPX(await blob.text()) : parseFIT(await blob.arrayBuffer());
    } catch { throw new Error('the file can’t be read'); }
    const ride = summarise(name, segments);
    if (!ride.w.length) throw new Error('it has no time and elevation data');
    ride.start = segments[0][0].t;
    return ride;
  }

  async function lookUpSurface(ride, label) {
    await addSurface(ride, (part) => say(`${label}: looking up trails and roads, ${Math.round(part * 100)} %`));
    return ride.surf === 'ok';
  }

  async function sha256(blob) {
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function addRide(file) {
    if (file.size > MAX_BYTES) throw new Error('it is over 20 MB');
    const hash = await sha256(file);
    if (rides.some((r) => r.file_hash === hash)) throw new Error('you have already uploaded this ride');
    const ride = await parseRide(file.name, file);
    const surfaceKnown = await lookUpSurface(ride, file.name);

    say(`${file.name}: saving…`);
    const path = `${user.id}/${crypto.randomUUID()}.${file.name.split('.').pop().toLowerCase()}`;
    await must(db.storage.from('rides').upload(path, file, { contentType: 'application/octet-stream' }));
    try {
      rides.unshift(await must(db.from('rides').insert({
        name: file.name.slice(-200), file_path: path, file_hash: hash,
        ridden_at: Number.isFinite(ride.start) ? new Date(ride.start * 1000).toISOString() : null,
        km: ride.km, hours: ride.h, ascent: ride.up, descent: ride.down,
        surface_known: surfaceKnown, stretches: packStretches(ride),
      }).select().single()));
    } catch (error) {
      await db.storage.from('rides').remove([path]); // don't leave a file nobody lists
      throw error;
    }
  }

  async function updateProfile(changes) {
    profile = await must(db.from('profiles').update(changes).eq('id', user.id).select().single());
  }

  async function saveLevel() {
    const useTrails = $('trailsOnly').checked && rides.length > 0 && rides.every((r) => r.surface_known);
    const result = estimate(rides.map(unpackRide), $('ebike').checked, useTrails);
    const sum = (key) => rides.reduce((total, r) => total + r[key], 0);
    await updateProfile({
      ebike: $('ebike').checked,
      trails_only: useTrails,
      level: result.ov ? LEVELS.indexOf(result.ov.l) + 1 : null,
      score: result.ov?.s ?? null,
      climb_score: result.climb?.s ?? null,
      descent_score: result.desc?.s ?? null,
      climb_vam: result.climb?.vam ?? null,
      steepest_descent: result.desc ? Math.min(100, -result.desc.steep) : null,
      confidence: result.conf,
      ride_count: rides.length, km: sum('km'), ascent: sum('ascent'), descent: sum('descent'),
      level_updated_at: new Date().toISOString(),
    });
    draw();
  }

  // ---------- sharing with guides ----------

  async function drawSharing() {
    const [guides, shares] = await Promise.all([
      loadAll(() => db.from('guides').select('id, name, area').order('name').order('id')),
      loadAll(() => db.from('profile_shares').select('id, guide_id, created_at').order('created_at').order('id')),
    ]);
    const shared = new Set(shares.map((s) => s.guide_id));
    const free = guides.filter((g) => !shared.has(g.id));
    $('guideSelect').replaceChildren(new Option('Choose a guide or company', ''),
      ...free.map((g) => new Option(`${g.name} (${g.area})`, g.id)));
    $('guidePick').hidden = !free.length;
    $('noGuides').hidden = guides.length > 0;
    $('sharedWith').replaceChildren(...shares.map((share) => {
      const { name, area } = guides.find((g) => g.id === share.guide_id) ?? { name: 'Guide', area: '' };
      const stop = el('button', { className: 'ghost', type: 'button', textContent: 'Stop sharing' });
      stop.setAttribute('aria-label', `Stop sharing with ${name}`);
      stop.onclick = busy(stop, async () => {
        await must(db.from('profile_shares').delete().eq('id', share.id));
        await drawSharing();
        say(`${name} can no longer see your profile.`);
      });
      return el('li', {},
        el('div', {}, el('b', { textContent: name }),
          el('div', { className: 'muted', textContent: `${area} · shared on ${day(share.created_at)}` })),
        stop);
    }));
  }

  // ---------- drawing ----------

  const shareLink = () => new URL(`share.html#t=${profile.share_token}`, location.href).href;

  function draw() {
    $('who').textContent = profile.display_name;
    $('level').replaceChildren(levelCard(profile));
    $('ebike').checked = profile.ebike;

    const missing = rides.filter((r) => !r.surface_known).length;
    $('surfaceNote').hidden = $('surfaceRetry').hidden = !missing;
    $('surfaceNote').textContent = `We don’t yet know which parts are trail and which are road in ${missing} of your rides, so everything counts.`;
    $('trailsOnly').disabled = missing > 0;

    $('shareOff').hidden = Boolean(profile.share_token);
    $('shareOn').hidden = !profile.share_token;
    $('shareUrl').value = profile.share_token ? shareLink() : '';

    $('rides').replaceChildren(...rides.map((ride) => {
      const remove = el('button', { className: 'ghost', type: 'button', textContent: 'Delete' });
      remove.setAttribute('aria-label', `Delete ${ride.name}`);
      remove.onclick = busy(remove, async () => {
        await must(db.storage.from('rides').remove([ride.file_path]));
        await must(db.from('rides').delete().eq('id', ride.id));
        rides = rides.filter((r) => r !== ride);
        await saveLevel();
      });
      return el('li', {},
        el('div', {}, el('b', { textContent: ride.name }), el('div', { className: 'muted',
          textContent: `${ride.ridden_at ? `${day(ride.ridden_at)} · ` : ''}${number(ride.km, 1)} km · +${number(ride.ascent)} m · −${number(ride.descent)} m` })),
        remove);
    }));
  }

  // ---------- opening the page ----------

  // Reads a whole list, however many pages it takes.
  async function loadAll(query) {
    const pageSize = 100;
    const all = [];
    for (;;) {
      const page = await must(query().range(all.length, all.length + pageSize - 1));
      all.push(...page);
      if (page.length < pageSize) return all;
    }
  }

  async function createProfile(name) {
    await must(db.from('profiles').insert({ id: user.id, display_name: name }));
  }

  // Creates or renames the guide profile.
  async function saveGuide(name, area) {
    const table = db.from('guides');
    const { error } = await (guide
      ? table.update({ name, area }).eq('id', user.id)
      : table.insert({ name, area }));
    if (error?.code === '23505') throw Object.assign(error, { code: 'guide_name_taken' });
    if (error) throw error;
  }

  const createRole = (role, name, area) => (role === 'guide' ? saveGuide(name, area) : createProfile(name));

  async function loadProfiles() {
    [profile, guide] = await Promise.all(['profiles', 'guides'].map((table) =>
      must(db.from(table).select().eq('id', user.id).maybeSingle())));
  }

  const lastView = (id) => `mtb-profile-view:${id}`;

  async function show(next) {
    view = next;
    localStorage.setItem(lastView(user.id), view);
    if (view === 'guide') {
      await guideView.open(guide);
      return showOnly('guide');
    }
    rides = await loadAll(() => db.from('rides').select().order('created_at', { ascending: false }).order('id'));
    $('trailsOnly').checked = profile.trails_only || !rides.length || rides.some((r) => !r.surface_known);
    draw();
    await drawSharing();
    showOnly('profile');
  }

  function openSetup(role, name = '', area = '') {
    $('setupForm').elements.setupRole.value = role;
    $('setupForm').querySelector('.roles').hidden = Boolean(profile || guide); // adding the other one
    $('setupCancel').hidden = !profile && !guide;
    $('setupName').value = name;
    $('setupArea').value = area;
    drawRoles();
    showOnly('setup');
  }

  async function open(session) {
    user = session?.user ?? null;
    if (!user) {
      profile = guide = null;
      rides = [];
      guideView.clear();
      return showOnly('auth');
    }
    signingUp = false; // after signing out, offer sign-in
    drawAuth();
    if (choosingPassword) return showOnly('newPassword');
    await loadProfiles();
    if (!profile && !guide) {
      const { account_type: role = 'rider', display_name: name, area } = user.user_metadata ?? {};
      if (!name) return openSetup(role);
      try {
        await createRole(role, name, area);
      } catch (error) {
        if (error.code !== 'guide_name_taken') throw error;
        openSetup(role, name, area); // taken while the confirmation email was on its way
        return say(explain(error), true);
      }
      await loadProfiles();
    }
    const wantsGuide = asGuide;
    asGuide = false; // only when the page opens, not after signing in again
    if (wantsGuide && !guide) return openSetup('guide');
    const wanted = wantsGuide ? 'guide' : localStorage.getItem(lastView(user.id));
    await show(guide && (!profile || wanted === 'guide') ? 'guide' : 'rider');
  }

  function drawAuth() {
    $('authTitle').textContent = signingUp ? 'New profile' : 'Sign in';
    $('authSubmit').textContent = signingUp ? 'Create profile' : 'Sign in';
    $('authSwitch').textContent = signingUp ? 'I already have an account' : 'New account';
    $('newAccount').hidden = !signingUp;
    $('forgot').hidden = signingUp;
    $('password').autocomplete = signingUp ? 'new-password' : 'current-password';
    drawRoles();
  }

  // Guides are asked for a company name and an area, riders only for their name.
  function drawRoles() {
    const isGuide = $('authForm').elements.role.value === 'guide';
    $('nameLabel').textContent = nameLabel(isGuide);
    $('areaField').hidden = !isGuide;
    $('name').required = signingUp;
    $('name').autocomplete = isGuide ? 'organization' : 'name';
    $('area').required = signingUp && isGuide;
    const addsGuide = $('setupForm').elements.setupRole.value === 'guide';
    $('setupNameLabel').textContent = nameLabel(addsGuide);
    $('setupAreaField').hidden = !addsGuide;
    $('setupArea').required = addsGuide;
  }
  const nameLabel = (isGuide) => (isGuide ? 'Guide or company name riders will see' : 'Name your guide will see');

  // ---------- buttons ----------

  $('authSwitch').onclick = () => { signingUp = !signingUp; say(''); drawAuth(); };

  $('authForm').onsubmit = busy($('authSubmit'), async () => {
    const credentials = { email: $('email').value.trim(), password: $('password').value };
    const { session, user: account } = await must(signingUp
      ? db.auth.signUp({ ...credentials, options: {
        data: {
          account_type: $('authForm').elements.role.value,
          display_name: $('name').value.trim(),
          area: $('area').value.trim(),
        },
        emailRedirectTo: location.origin + location.pathname } })
      : db.auth.signInWithPassword(credentials));
    $('password').value = '';
    // With email confirmation on, Supabase answers a taken email with an account without identities.
    if (!session && account?.identities?.length === 0) return say(ERRORS.user_already_exists, true);
    if (!session) return say('We sent you an email. Open the link in it to activate your profile.');
    await open(session);
  });

  $('forgot').onclick = busy($('forgot'), async () => {
    if (!$('email').value.trim() || !$('email').checkValidity()) {
      $('email').focus();
      return say('Enter your email in the field above first, then press the button again.', true);
    }
    await must(db.auth.resetPasswordForEmail($('email').value.trim(), { redirectTo: location.origin + location.pathname }));
    say('If there is an account with this email, we sent you a link to set a new password. Check your spam folder too.');
  });

  $('newPasswordForm').onsubmit = busy($('newPasswordForm').querySelector('button'), async () => {
    await must(db.auth.updateUser({ password: $('nextPassword').value }));
    $('nextPassword').value = '';
    choosingPassword = false;
    await open({ user });
    say('Your new password is saved.');
  });

  for (const form of ['authForm', 'setupForm']) {
    $(form).querySelector('.roles').onchange = drawRoles;
  }

  $('setupForm').onsubmit = busy($('setupForm').querySelector('button'), async () => {
    const role = $('setupForm').elements.setupRole.value;
    await createRole(role, $('setupName').value.trim(), $('setupArea').value.trim());
    await loadProfiles();
    await show(role);
  });
  $('setupCancel').onclick = () => { say(''); showOnly(view === 'guide' ? 'guide' : 'profile'); };
  $('addRole').onclick = () => { say(''); openSetup(profile ? 'guide' : 'rider'); };
  $('showRider').onclick = busy($('showRider'), () => show('rider'));
  $('showGuide').onclick = busy($('showGuide'), () => show('guide'));

  $('guideForm').onsubmit = busy($('guideForm').querySelector('button'), async () => {
    await saveGuide($('guideNameEdit').value.trim(), $('guideAreaEdit').value.trim());
    await loadProfiles();
    guideView.drawHeading(guide);
    say('Saved.');
  });

  $('guideShare').onclick = busy($('guideShare'), async () => {
    const choice = $('guideSelect').selectedOptions[0];
    if (!choice?.value) return say('Choose a guide or company first.', true);
    await must(db.from('profile_shares').insert({ guide_id: choice.value }));
    await drawSharing();
    say(`Shared. ${choice.text} can now see your level.`);
  });

  $('signOut').onclick = busy($('signOut'), async () => {
    await must(db.auth.signOut({ scope: 'local' }));
    await open(null);
  });

  $('files').onchange = async () => {
    const files = [...$('files').files];
    $('files').value = '';
    $('files').disabled = true;
    $('filesLabel').after($('message'));
    say('');
    const problems = [];
    let added = 0;
    for (const file of files) {
      try { await addRide(file); added += 1; } catch (error) {
        problems.push(`${file.name}: ${error.code || error.name !== 'Error' ? explain(error) : error.message}`);
      }
    }
    try { if (added) await saveLevel(); } catch (error) { problems.push(explain(error)); }
    say(problems.join('\n') || (added === 1 ? 'Your ride is saved.' : `${added} rides saved.`), problems.length > 0);
    $('files').disabled = false;
  };

  for (const id of ['ebike', 'trailsOnly']) {
    $(id).onchange = busy($(id), saveLevel);
  }

  $('surfaceRetry').onclick = busy($('surfaceRetry'), async () => {
    for (const row of rides.filter((r) => !r.surface_known)) {
      const ride = await parseRide(row.name, await must(db.storage.from('rides').download(row.file_path)));
      if (!await lookUpSurface(ride, row.name)) {
        return say('OpenStreetMap isn’t responding right now. Try again later.', true);
      }
      const changes = { surface_known: true, stretches: packStretches(ride) };
      await must(db.from('rides').update(changes).eq('id', row.id));
      Object.assign(row, changes);
    }
    await saveLevel();
    say('');
  });

  $('shareCreate').onclick = busy($('shareCreate'), async () => {
    profile.share_token = await must(db.rpc('set_sharing', { enabled: true }));
    draw();
  });
  $('shareStop').onclick = busy($('shareStop'), async () => {
    await must(db.rpc('set_sharing', { enabled: false }));
    profile.share_token = null;
    draw();
    say('The old link no longer works.');
  });
  $('shareCopy').onclick = async () => {
    placeMessage($('shareCopy'));
    $('shareUrl').select();
    try {
      await navigator.clipboard.writeText($('shareUrl').value);
      say('Link copied. Send it to your guide.');
    } catch { say('Copy the link from the box.'); }
  };

  $('deleteAccount').onclick = () => { $('deleteConfirm').hidden = false; $('deleteNo').focus(); };
  $('deleteGuide').onclick = () => { $('deleteGuideConfirm').hidden = false; $('deleteGuideNo').focus(); };
  $('deleteGuideNo').onclick = () => { $('deleteGuideConfirm').hidden = true; };
  $('deleteGuideYes').onclick = busy($('deleteGuideYes'), async () => {
    await must(db.from('guides').delete().eq('id', user.id));
    guideView.clear();
    await loadProfiles();
    if (profile) await show('rider');
    else openSetup('rider');
    say('Your guide profile has been deleted.');
  });

  $('deleteNo').onclick = () => { $('deleteConfirm').hidden = true; };
  $('deleteYes').onclick = busy($('deleteYes'), async () => {
    const bucket = db.storage.from('rides');
    for (;;) {
      const files = await must(bucket.list(user.id, { limit: 100 }));
      if (!files.length) break;
      const removed = await must(bucket.remove(files.map((f) => `${user.id}/${f.name}`)));
      if (!removed.length) throw new Error('the files were not deleted');
    }
    await must(db.rpc('delete_my_account'));
    await db.auth.signOut({ scope: 'local' });
    $('deleteConfirm').hidden = true;
    await open(null);
    say('Your account and all your data have been deleted.');
  });

  // ---------- start ----------

  if (asGuide) $('authForm').elements.role.value = 'guide';
  document.querySelector('[data-site-name]').textContent = SITE.name;
  const guideView = createGuideView({ db, busy, must, say });
  drawAuth();
  if (!configured) {
    say('Profiles are not active yet.');
  } else {
    db.auth.getSession()
      .then(({ data }) => open(data.session))
      .then(() => {
        if (!linkResult.has('error')) return;
        history.replaceState(null, '', location.pathname);
        if (!user) say('The email link has expired or was already used. Try signing in, or ask for a new password.', true);
      })
      .catch((error) => say(explain(error), true));
  }
}
