// Rider profile: account, private rides, level and the share link.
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
  let signingUp = !linkResult.has('error'); // someone arriving from an old email link already has an account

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
    return (control.closest('#shareOff, #shareOn, .actions') || control).after($('message'));
  }

  const ERRORS = {
    invalid_credentials: 'Λάθος email ή κωδικός.',
    user_already_exists: 'Υπάρχει ήδη λογαριασμός με αυτό το email. Πάτησε «Έχω ήδη λογαριασμό».',
    weak_password: 'Ο κωδικός είναι πολύ εύκολος. Δοκίμασε μεγαλύτερο.',
    email_not_confirmed: 'Άνοιξε πρώτα το email επιβεβαίωσης που σου στείλαμε.',
    email_address_not_authorized: 'Τα προφίλ είναι ακόμα σε δοκιμή, οπότε δεν μπορούν να γραφτούν νέοι αναβάτες.',
    email_address_invalid: 'Το email δεν φαίνεται σωστό.',
    over_request_rate_limit: 'Πολλές προσπάθειες. Περίμενε λίγα λεπτά.',
    over_email_send_rate_limit: 'Στάλθηκαν πολλά email. Δοκίμασε ξανά σε μία ώρα.',
    same_password: 'Αυτός είναι ο παλιός σου κωδικός. Βάλε έναν καινούριο.',
  };
  const explain = (error) => ERRORS[error.code]
    || (/fetch|network/i.test(error.message) ? 'Δεν υπάρχει σύνδεση. Δοκίμασε ξανά.' : `Κάτι πήγε στραβά: ${error.message}`);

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
    for (const section of ['auth', 'nameSetup', 'newPassword', 'profile']) $(section).hidden = section !== id;
    $('signOut').hidden = !user;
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
    if (type !== 'gpx' && type !== 'fit') throw new Error('μόνο GPX ή FIT');
    let segments;
    try {
      segments = type === 'gpx' ? parseGPX(await blob.text()) : parseFIT(await blob.arrayBuffer());
    } catch { throw new Error('το αρχείο δεν διαβάζεται'); }
    const ride = summarise(name, segments);
    if (!ride.w.length) throw new Error('δεν έχει ώρα και υψόμετρο');
    ride.start = segments[0][0].t;
    return ride;
  }

  async function lookUpSurface(ride, label) {
    await addSurface(ride, (part) => say(`${label}: ψάχνω μονοπάτια και δρόμους, ${Math.round(part * 100)} %`));
    return ride.surf === 'ok';
  }

  async function sha256(blob) {
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function addRide(file) {
    if (file.size > MAX_BYTES) throw new Error('είναι πάνω από 20 MB');
    const hash = await sha256(file);
    if (rides.some((r) => r.file_hash === hash)) throw new Error('την έχεις ήδη ανεβάσει');
    const ride = await parseRide(file.name, file);
    const surfaceKnown = await lookUpSurface(ride, file.name);

    say(`${file.name}: αποθήκευση…`);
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

  // ---------- drawing ----------

  const shareLink = () => new URL(`share.html#t=${profile.share_token}`, location.href).href;

  function draw() {
    $('who').textContent = profile.display_name;
    $('level').replaceChildren(levelCard(profile));
    $('ebike').checked = profile.ebike;

    const missing = rides.filter((r) => !r.surface_known).length;
    $('surfaceNote').hidden = $('surfaceRetry').hidden = !missing;
    $('surfaceNote').textContent = `Σε ${missing} από τις βόλτες δεν βρήκαμε ακόμα τι είναι μονοπάτι και τι δρόμος, οπότε μετράνε όλα.`;
    $('trailsOnly').disabled = missing > 0;

    $('shareOff').hidden = Boolean(profile.share_token);
    $('shareOn').hidden = !profile.share_token;
    $('shareUrl').value = profile.share_token ? shareLink() : '';

    $('rides').replaceChildren(...rides.map((ride) => {
      const remove = el('button', { className: 'ghost', type: 'button', textContent: 'Σβήσιμο' });
      remove.setAttribute('aria-label', `Σβήσιμο ${ride.name}`);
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

  async function loadRides() {
    const pageSize = 100;
    const all = [];
    for (;;) {
      const page = await must(db.from('rides').select().order('created_at', { ascending: false }).order('id')
        .range(all.length, all.length + pageSize - 1));
      all.push(...page);
      if (page.length < pageSize) return all;
    }
  }

  async function createProfile(name) {
    await must(db.from('profiles').insert({ id: user.id, display_name: name }));
  }

  async function open(session) {
    user = session?.user ?? null;
    if (!user) {
      profile = null;
      rides = [];
      return showOnly('auth');
    }
    signingUp = false; // after signing out, offer sign-in
    drawAuth();
    if (choosingPassword) return showOnly('newPassword');
    const load = () => must(db.from('profiles').select().eq('id', user.id).maybeSingle());
    profile = await load();
    if (!profile && user.user_metadata?.display_name) {
      await createProfile(user.user_metadata.display_name);
      profile = await load();
    }
    if (!profile) return showOnly('nameSetup');
    rides = await loadRides();
    $('trailsOnly').checked = profile.trails_only || !rides.length || rides.some((r) => !r.surface_known);
    draw();
    showOnly('profile');
  }

  function drawAuth() {
    $('authTitle').textContent = signingUp ? 'Νέο προφίλ' : 'Σύνδεση';
    $('authSubmit').textContent = signingUp ? 'Δημιουργία' : 'Σύνδεση';
    $('authSwitch').textContent = signingUp ? 'Έχω ήδη λογαριασμό' : 'Νέος λογαριασμός';
    $('nameField').hidden = !signingUp;
    $('forgot').hidden = signingUp;
    $('name').required = signingUp;
    $('password').autocomplete = signingUp ? 'new-password' : 'current-password';
  }

  // ---------- buttons ----------

  $('authSwitch').onclick = () => { signingUp = !signingUp; say(''); drawAuth(); };

  $('authForm').onsubmit = busy($('authSubmit'), async () => {
    const credentials = { email: $('email').value.trim(), password: $('password').value };
    const { session, user: account } = await must(signingUp
      ? db.auth.signUp({ ...credentials, options: {
        data: { display_name: $('name').value.trim() }, emailRedirectTo: location.href.split('#')[0] } })
      : db.auth.signInWithPassword(credentials));
    $('password').value = '';
    // With email confirmation on, Supabase answers a taken email with an account without identities.
    if (!session && account?.identities?.length === 0) return say(ERRORS.user_already_exists, true);
    if (!session) return say('Σου στείλαμε email. Άνοιξε το link που έχει μέσα για να ενεργοποιηθεί το προφίλ σου.');
    await open(session);
  });

  $('forgot').onclick = busy($('forgot'), async () => {
    if (!$('email').value.trim() || !$('email').checkValidity()) {
      $('email').focus();
      return say('Γράψε πρώτα το email σου στο πεδίο πάνω και πάτα ξανά το κουμπί.', true);
    }
    await must(db.auth.resetPasswordForEmail($('email').value.trim(), { redirectTo: location.href.split('#')[0] }));
    say('Αν υπάρχει λογαριασμός με αυτό το email, σου στείλαμε link για νέο κωδικό. Κοίτα και στα ανεπιθύμητα.');
  });

  $('newPasswordForm').onsubmit = busy($('newPasswordForm').querySelector('button'), async () => {
    await must(db.auth.updateUser({ password: $('nextPassword').value }));
    $('nextPassword').value = '';
    choosingPassword = false;
    await open({ user });
    say('Ο νέος κωδικός αποθηκεύτηκε.');
  });

  $('nameForm').onsubmit = busy($('nameForm').querySelector('button'), async () => {
    await createProfile($('newName').value.trim());
    await open({ user });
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
    say(problems.join('\n') || (added === 1 ? 'Η βόλτα αποθηκεύτηκε.' : `Αποθηκεύτηκαν ${added} βόλτες.`), problems.length > 0);
    $('files').disabled = false;
  };

  for (const id of ['ebike', 'trailsOnly']) {
    $(id).onchange = busy($(id), saveLevel);
  }

  $('surfaceRetry').onclick = busy($('surfaceRetry'), async () => {
    for (const row of rides.filter((r) => !r.surface_known)) {
      const ride = await parseRide(row.name, await must(db.storage.from('rides').download(row.file_path)));
      if (!await lookUpSurface(ride, row.name)) {
        return say('Το OpenStreetMap δεν απαντάει τώρα. Δοκίμασε ξανά αργότερα.', true);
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
    say('Το παλιό link δεν δουλεύει πια.');
  });
  $('shareCopy').onclick = async () => {
    placeMessage($('shareCopy'));
    $('shareUrl').select();
    try {
      await navigator.clipboard.writeText($('shareUrl').value);
      say('Το link αντιγράφηκε. Στείλ\' το στον οδηγό σου.');
    } catch { say('Αντίγραψε το link από το πλαίσιο.'); }
  };

  $('deleteAccount').onclick = () => { $('deleteConfirm').hidden = false; $('deleteNo').focus(); };
  $('deleteNo').onclick = () => { $('deleteConfirm').hidden = true; };
  $('deleteYes').onclick = busy($('deleteYes'), async () => {
    const bucket = db.storage.from('rides');
    for (;;) {
      const files = await must(bucket.list(user.id, { limit: 100 }));
      if (!files.length) break;
      const removed = await must(bucket.remove(files.map((f) => `${user.id}/${f.name}`)));
      if (!removed.length) throw new Error('τα αρχεία δεν σβήστηκαν');
    }
    await must(db.rpc('delete_my_account'));
    await db.auth.signOut({ scope: 'local' });
    $('deleteConfirm').hidden = true;
    await open(null);
    say('Ο λογαριασμός και όλα τα δεδομένα σου σβήστηκαν.');
  });

  // ---------- start ----------

  document.querySelector('[data-site-name]').textContent = SITE.name;
  drawAuth();
  if (!configured) {
    say('Τα προφίλ δεν έχουν ενεργοποιηθεί ακόμα.');
  } else {
    db.auth.getSession()
      .then(({ data }) => open(data.session))
      .then(() => {
        if (!linkResult.has('error')) return;
        history.replaceState(null, '', location.pathname);
        if (!user) say('Το link του email έληξε ή έχει ήδη χρησιμοποιηθεί. Δοκίμασε να συνδεθείς ή ζήτα νέο κωδικό.', true);
      })
      .catch((error) => say(explain(error), true));
  }
}
