// Opens and closes the top menu on phones and small tablets. On wide screens the links are always in the bar (theme.css).
{
  const button = document.querySelector('.site-nav .menu-button');
  const nav = button.closest('.site-nav');
  const show = (open) => {
    nav.classList.toggle('menu-open', open);
    button.setAttribute('aria-expanded', open);
  };
  button.onclick = () => show(!nav.classList.contains('menu-open'));
  document.addEventListener('click', (e) => { if (!button.contains(e.target)) show(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !nav.classList.contains('menu-open')) return;
    show(false);
    button.focus();
  });
  window.addEventListener('pageshow', () => show(false)); // also after the phone's back button
}
