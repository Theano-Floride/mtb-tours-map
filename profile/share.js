// What a guide sees. The token sits after # so it never reaches server logs.
{
  const $ = (id) => document.getElementById(id);
  document.querySelector('[data-site-name]').textContent = SITE.name;

  // Shown at ?sample: a made-up rider, so visitors see what a profile looks like.
  const SAMPLE = {
    display_name: 'Sample rider', ebike: false, level: 2, score: 2.7, climb_score: 2.4, descent_score: 3.1, climb_vam: 520,
    steepest_descent: 31, confidence: 'high', trails_only: true, ride_count: 14, km: 312, ascent: 9850, descent: 11200,
  };
  const isSample = new URLSearchParams(location.search).has('sample');

  const show = async () => {
    $('card').hidden = true;
    $('foot').textContent = '';
    const token = new URLSearchParams(location.hash.slice(1)).get('t');
    let result = { data: [] };
    if (isSample) result = { data: [SAMPLE] };
    else if (token && SITE.supabaseUrl) {
      const db = supabase.createClient(SITE.supabaseUrl, SITE.supabaseKey, { auth: { persistSession: false } });
      result = await db.rpc('get_shared_profile', { token });
    }
    if (result.error) {
      $('who').textContent = 'Something went wrong';
      $('foot').textContent = 'Check your connection and open the link again.';
      return;
    }
    const profile = result.data[0];
    if (!profile) {
      $('who').textContent = 'This link is not valid';
      $('foot').textContent = 'Ask the rider to send you a new one.';
      return;
    }
    document.title = `${profile.display_name} · level`;
    $('who').textContent = profile.display_name;
    $('card').replaceChildren(levelCard(profile));
    $('card').hidden = false;
    $('join').hidden = !isSample;
    $('foot').textContent = (profile.level_updated_at ? `Updated ${day(profile.level_updated_at)}. ` : '')
      + (isSample ? 'This rider is made up. ' : '')
      + 'The level is an automatic estimate from gradient and speed on the rides the rider uploaded.';
  };
  window.addEventListener('hashchange', show);
  show();
}
