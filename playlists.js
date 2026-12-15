const playlistId = () => crypto.randomUUID().replaceAll('-', '');
const sharedPlaylistUrl = token => i18n.homePath() + '?plejlista=' + encodeURIComponent(token);

async function playlistRequest(payload) {
  const response = await fetch('/api/playlists', payload ? {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)
  } : undefined);
  const result = await response.json();
  return {response, result};
}

function playlistAddButton(track) {
  return `<button class="playlist-add" type="button" data-playlist-track="${track.id}">${t('Dodaj u plejlistu')}</button>`;
}

async function openPlaylistPicker(track, onSaved) {
  const picker = document.querySelector('#playlist-picker');
  if (!track || picker.open) return;
  picker.innerHTML = `
    <div class="playlist-picker-heading"><h2 id="playlist-picker-title">${t('Dodaj u plejlistu')}</h2>
      <form method="dialog"><button type="submit" aria-label="${t('Zatvori')}">✕</button></form></div>
    <p class="playlist-picker-track"></p>
    <p class="playlist-picker-status" role="status">${t('Učitavanje…')}</p>
    <a class="playlist-signin" hidden>${t('Prijavi se da koristiš plejliste.')}</a>
    <form class="playlist-choose" hidden>
      <label>${t('Izaberi plejlistu')}<select name="playlist" required></select></label>
      <button type="submit">${t('Dodaj pesmu')}</button>
    </form>
    <form class="playlist-new" hidden>
      <label>${t('Naziv nove plejliste')}<input name="name" required maxlength="80"></label>
      <button type="submit">${t('Napravi i dodaj')}</button>
    </form>`;
  picker.querySelector('.playlist-picker-track').textContent = track.title;
  const status = picker.querySelector('.playlist-picker-status');
  const choice = picker.querySelector('.playlist-choose');
  const create = picker.querySelector('.playlist-new');
  const newId = playlistId();
  picker.showModal();
  try {
    const {response, result} = await playlistRequest();
    if (!status.isConnected || !picker.open) return;
    status.textContent = '';
    if (response.status === 401) {
      const link = picker.querySelector('.playlist-signin');
      link.href = '/pristup.html?' + new URLSearchParams({mode:'login',returnTrack:track.id});
      link.hidden = false;
      return;
    }
    if (!response.ok) {
      status.textContent = i18n.error(result.error);
      return;
    }
    const select = choice.elements.playlist;
    for (const list of result.playlists) {
      const added = list.tracks.includes(track.id);
      const option = new Option(added ? list.name + ' · ' + t('Već dodata') : list.name, list.id);
      option.disabled = added;
      select.add(option);
    }
    choice.hidden = !select.options.length;
    const options = [...select.options];
    const available = options.find(option => !option.disabled);
    if (available) select.value = available.value;
    else if (options.length) {
      select.selectedIndex = 0;
      choice.querySelector('button').disabled = true;
    }
    create.hidden = false;
    async function submit(payload) {
      const buttons = [choice.querySelector('button'), create.querySelector('button')];
      buttons.forEach(button => { button.disabled = true; });
      status.textContent = '';
      let saved = false;
      try {
        const {response, result} = await playlistRequest({...payload, track:track.id});
        if (!response.ok) {
          status.textContent = i18n.error(result.error);
          return;
        }
        saved = true;
        choice.hidden = create.hidden = true;
        status.textContent = t('Pesma je dodata u plejlistu.');
        if (status.isConnected && picker.open) picker.querySelector('.playlist-picker-heading button').focus();
        onSaved?.(result);
      } catch {
        status.textContent = t('Plejliste trenutno nisu dostupne.');
      } finally {
        if (!saved) {
          buttons[0].disabled = !available;
          buttons[1].disabled = false;
        }
      }
    }
    choice.onsubmit = event => {
      event.preventDefault();
      if (available && !choice.querySelector('button').disabled) submit({action:'add',playlist:select.value});
    };
    create.onsubmit = event => {
      event.preventDefault();
      if (!create.querySelector('button').disabled) submit({action:'create',playlist:newId,name:create.elements.name.value});
    };
  } catch {
    status.textContent = t('Plejliste trenutno nisu dostupne.');
  }
}
