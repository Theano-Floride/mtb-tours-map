// What a guide sees. The token sits after # so it never reaches server logs.
{
  const $ = (id) => document.getElementById(id);
  document.querySelector('[data-site-name]').textContent = SITE.name;

  const show = async () => {
    $('card').hidden = true;
    $('foot').textContent = '';
    const token = new URLSearchParams(location.hash.slice(1)).get('t');
    let result = { data: [] };
    if (token && SITE.supabaseUrl) {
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
    $('foot').textContent = (profile.level_updated_at ? `Updated ${day(profile.level_updated_at)}. ` : '')
      + 'The level is an automatic estimate from gradient and speed on the rides the rider uploaded.';
  };
  window.addEventListener('hashchange', show);
  show();
}
