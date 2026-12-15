export const cmsSignInUrl = '/pristup.html?mode=login&return=cms';

export function mountCmsMfa(post, onVerified) {
  const panel = document.querySelector('#cms-mfa');
  const find = selector => panel.querySelector(selector);
  const form = find('#cms-mfa-form');
  const field = form.elements.code;
  const submit = form.querySelector('[type=submit]');
  const label = find('#cms-mfa-label');
  const backup = find('#cms-mfa-use-backup');
  const qr = find('#cms-mfa-qr');
  const image = qr.querySelector('img');
  const key = find('#cms-mfa-key');
  const recovery = find('#cms-mfa-recovery');
  const list = find('#cms-mfa-codes');
  const download = find('#cms-mfa-download');
  const setup = find('#cms-mfa-setup');
  const signIn = find('#cms-mfa-login');
  const continueButton = find('#cms-mfa-continue');
  const instructions = find('#cms-mfa-instructions');
  const error = find('#cms-mfa-error');
  const copy = {
    'sign-in':'Za prvo podešavanje zaštite potrebna je sveža prijava na Synthune.',
    setup:'Koristi aplikaciju za autentifikaciju koju već imaš na telefonu.',
    confirm:'Skeniraj QR kod u aplikaciji, pa ovde unesi šestocifreni kod koji ti prikaže.',
    verify:'Unesi trenutni šestocifreni kod iz aplikacije da otvoriš CMS.',
    rotate:'Unesi trenutni kod iz aplikacije da obnoviš rezervne kodove. Prethodni kodovi će prestati da važe.',
    recovered:'Rezervni kod je iskorišćen. Sada možeš da povežeš novi telefon ili otvoriš CMS.',
    codes:'Sačuvaj ove kodove na sigurnom mestu. Svaki možeš upotrebiti samo jednom ako izgubiš pristup aplikaciji.'
  };
  let view, codes = [], usingBackup = false;

  function codeType(backupCode) {
    usingBackup = backupCode;
    field.value = '';
    field.inputMode = backupCode ? 'text' : 'numeric';
    field.maxLength = backupCode ? 64 : 6;
    field.autocomplete = backupCode ? 'off' : 'one-time-code';
    label.textContent = backupCode ? 'Rezervni kod' : 'Kod iz aplikacije';
    backup.textContent = backupCode ? 'Koristi kod iz aplikacije' : 'Koristi rezervni kod';
  }

  function open(next, data = {}) {
    view = next;
    panel.hidden = false;
    instructions.textContent = copy[next];
    error.textContent = '';
    qr.hidden = next !== 'confirm';
    image.removeAttribute('src');
    key.textContent = '';
    if (next === 'confirm') {
      image.src = data.qr;
      key.textContent = data.manualKey;
    }
    form.hidden = !['confirm','verify','rotate'].includes(next);
    backup.hidden = next !== 'verify';
    codeType(false);
    recovery.hidden = next !== 'codes';
    codes = data.recoveryCodes || [];
    list.replaceChildren(...codes.map(code => {
      const item = document.createElement('li');
      const value = document.createElement('code');
      value.textContent = code;
      item.append(value);
      return item;
    }));
    setup.hidden = !['setup','recovered','confirm'].includes(next);
    setup.textContent = next === 'recovered' ? 'Poveži novi telefon' : next === 'confirm' ? 'Prikaži novi QR kod' : 'Prikaži QR kod';
    signIn.hidden = next !== 'sign-in';
    continueButton.hidden = !['codes','recovered','rotate'].includes(next);
    continueButton.textContent = next === 'rotate' ? 'Nazad u CMS' : 'Otvori CMS';
    (form.hidden ? find('h1') : field).focus();
  }

  function close() {
    panel.hidden = true;
    image.removeAttribute('src');
    key.textContent = '';
    field.value = '';
    list.replaceChildren();
    codes = [];
  }

  function action(button, run) {
    return async () => {
      if (button.disabled) return;
      button.disabled = true;
      error.textContent = '';
      try { await run(); }
      catch (failure) {
        error.textContent = failure.message;
        if (view === 'confirm' && failure.status === 409) signIn.hidden = false;
      } finally {
        button.disabled = false;
      }
    };
  }

  setup.addEventListener('click', action(setup,async () => {
    open('confirm',await post('/mfa/setup',{}));
  }));
  form.addEventListener('submit',event => {
    event.preventDefault();
    action(submit,async () => {
      const endpoint = {confirm:'/mfa/confirm',verify:'/mfa/verify',rotate:'/mfa/recovery-codes'}[view];
      const code = field.value;
      field.value = '';
      const result = await post(endpoint,{code});
      if (result.recoveryCodes) open('codes',result);
      else if (result.recovery) open('recovered');
      else await onVerified();
    })();
  });
  backup.addEventListener('click',() => {
    codeType(!usingBackup);
    error.textContent = '';
    field.focus();
  });
  continueButton.addEventListener('click',action(continueButton,onVerified));
  signIn.addEventListener('click',action(signIn,async () => {
    const response = await fetch('/api/logout',{method:'POST'});
    if (!response.ok) throw new Error('Ponovna prijava trenutno nije dostupna.');
    location.assign(cmsSignInUrl);
  }));
  download.addEventListener('click',() => {
    const file = new Blob(['Synthune CMS – rezervni kodovi\n\n' + codes.join('\n') + '\n'],{type:'text/plain'});
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'synthune-cms-rezervni-kodovi.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  });
  return {open,close};
}
