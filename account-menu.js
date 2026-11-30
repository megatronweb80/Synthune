const accountMenu = (() => {
  const container = document.querySelector('[data-account-menu]');
  const guests = document.querySelectorAll('[data-guest-account]');
  const members = document.querySelectorAll('[data-signed-in-account]');
  let user = null;
  let pending;
  let signingOut = false;

  container.innerHTML = `
    <button class="account-menu-trigger" type="button" aria-expanded="false" aria-controls="account-menu-panel">
      <span class="account-menu-avatar" aria-hidden="true"><span></span><img alt="" width="34" height="34" hidden></span>
      <span class="account-menu-name"></span>
      <span class="account-menu-chevron" aria-hidden="true"></span>
    </button>
    <div class="account-menu-panel" id="account-menu-panel" hidden>
      <span class="account-menu-label"></span>
      <div class="account-menu-group" role="group" aria-labelledby="account-author-heading">
        <p class="account-menu-group-label" id="account-author-heading">${t('Autorski prostor')}</p>
        <a href="studio.html">${t('Autorski dashboard')}</a>
        <a href="studio.html?view=profile">${t('Moj profil')}</a>
        <a href="studio.html?view=plans">${t('Paketi i naplata')}</a>
      </div>
      <div class="account-menu-group" role="group" aria-labelledby="account-moderation-heading" data-moderation-access hidden>
        <p class="account-menu-group-label" id="account-moderation-heading">${t('Moderacija')}</p>
        <a href="studio.html?view=moderation">${t('Otvori moderaciju')}</a>
      </div>
      <div class="account-menu-group" role="group" aria-labelledby="account-cms-heading" data-cms-access hidden>
        <p class="account-menu-group-label" id="account-cms-heading">${t('Administracija sajta')}</p>
        <a href="/administracija.html">${t('Otvori CMS')}</a>
      </div>
      <button type="button" data-account-logout>${t('Odjavi se')}</button>
      <p class="account-menu-feedback" role="status"></p>
    </div>`;

  const trigger = container.querySelector('.account-menu-trigger');
  const panel = container.querySelector('.account-menu-panel');
  const initial = container.querySelector('.account-menu-avatar span');
  const photo = container.querySelector('.account-menu-avatar img');
  const logout = container.querySelector('[data-account-logout]');
  const feedback = container.querySelector('[role="status"]');

  function open(value) {
    panel.hidden = !value;
    trigger.setAttribute('aria-expanded', String(value));
  }
  function show(account) {
    user = account;
    panel.querySelector('[data-moderation-access]').hidden = !user?.is_moderator;
    panel.querySelector('[data-cms-access]').hidden = !user?.cms_role;
    if (user) {
      const name = user.name || t('Moj nalog');
      container.querySelector('.account-menu-name').textContent = name;
      container.querySelector('.account-menu-label').textContent = name;
      trigger.setAttribute('aria-label', t('Moj nalog') + ' · ' + name);
      initial.textContent = Array.from(name.trim())[0]?.toLocaleUpperCase(i18n.locale) || 'S';
      const imagePath = typeof user.avatar === 'string' &&
        /^\/media\/authors\/[a-f0-9]{32}\/avatar(?:\?v=[a-zA-Z0-9_-]+)?$/.test(user.avatar) ? user.avatar : '';
      if (imagePath !== (photo.getAttribute('src') || '')) {
        photo.hidden = true;
        if (imagePath) photo.src = imagePath;
        else photo.removeAttribute('src');
      }
    } else {
      open(false);
      photo.removeAttribute('src');
      photo.hidden = true;
    }
    for (const element of guests) element.hidden = Boolean(user);
    for (const element of members) element.hidden = !user;
    container.hidden = !user;
  }
  async function refresh() {
    if (signingOut) return user;
    if (!pending) {
      pending = (async () => {
        try {
          const response = await fetch('/api/session', {cache:'no-store', signal:AbortSignal.timeout(6000)});
          if (!response.ok) throw new Error();
          const {user:current} = await response.json();
          if (!signingOut) show(current || null);
        } catch {
          if (!signingOut && !user) show(null);
        }
        return user;
      })().finally(() => { pending = undefined; });
    }
    return pending;
  }

  photo.addEventListener('load', () => { photo.hidden = false; });
  photo.addEventListener('error', () => { photo.hidden = true; });
  trigger.addEventListener('click', () => open(panel.hidden));
  document.addEventListener('click', event => {
    if (!container.contains(event.target)) open(false);
  });
  container.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || panel.hidden) return;
    open(false);
    trigger.focus();
  });
  logout.addEventListener('click', async () => {
    logout.disabled = true;
    signingOut = true;
    feedback.textContent = '';
    try {
      const response = await fetch('/api/logout', {method:'POST'});
      if (!response.ok) throw new Error();
      show(null);
      if (container.hasAttribute('data-account-protected')) location.replace('index.html');
      else location.reload();
    } catch {
      feedback.textContent = t('Odjava nije uspela. Pokušaj ponovo.');
    } finally {
      signingOut = false;
      logout.disabled = false;
    }
  });
  addEventListener('pageshow', event => { if (event.persisted) refresh(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

  return {ready:refresh(), refresh, get user() { return user; }};
})();
