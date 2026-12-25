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
      $('who').textContent = 'Κάτι πήγε στραβά';
      $('foot').textContent = 'Έλεγξε τη σύνδεσή σου και άνοιξε ξανά το link.';
      return;
    }
    const profile = result.data[0];
    if (!profile) {
      $('who').textContent = 'Το link δεν ισχύει';
      $('foot').textContent = 'Ζήτησε από τον αναβάτη να σου στείλει καινούριο.';
      return;
    }
    document.title = `${profile.display_name} · επίπεδο`;
    $('who').textContent = profile.display_name;
    $('card').replaceChildren(levelCard(profile));
    $('card').hidden = false;
    $('foot').textContent = (profile.level_updated_at ? `Ενημερώθηκε ${day(profile.level_updated_at)}. ` : '')
      + 'Το επίπεδο είναι αυτόματη εκτίμηση από κλίση και ταχύτητα στις βόλτες που ανέβασε ο αναβάτης.';
  };
  window.addEventListener('hashchange', show);
  show();
}
