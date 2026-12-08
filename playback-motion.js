// "playing" fires when playback actually starts or resumes after buffering.
function watchPlayback(audio, onChange) {
  function update(playing) {
    document.body.classList.toggle('is-playing', playing);
    onChange?.();
  }

  audio.addEventListener('playing', () => update(true));
  for (const event of ['pause', 'waiting', 'ended', 'emptied', 'error', 'seeking']) {
    audio.addEventListener(event, () => update(false));
  }
  audio.addEventListener('seeked', () => {
    update(!audio.paused && !audio.ended && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA);
  });
}

// The bars are a visual seek control. The native range remains keyboard-accessible.
function mountWaveform(range) {
  const waveform = document.createElement('div');
  waveform.className = 'waveform';
  const bars = document.createElement('div');
  bars.className = 'waveform-bars';
  bars.setAttribute('aria-hidden', 'true');
  for (let index = 0; index < 48; index++) {
    const bar = document.createElement('i');
    const height = 24 + 67 * Math.abs(Math.sin(index * 1.69) * Math.cos(index * .31));
    bar.style.setProperty('--height', height + '%');
    bar.style.setProperty('--start', index * 100 / 48);
    bars.append(bar);
  }
  range.before(waveform);
  waveform.append(bars, range);
}

function setWaveformProgress(range, percent) {
  const progress = Math.max(0, Math.min(100, percent));
  range.value = progress * Number(range.max) / 100;
  range.parentElement.style.setProperty('--wave-progress', progress);
}

let listenCounts = {};

async function loadListenCounts() {
  try {
    const response = await fetch('/api/listens', {signal:AbortSignal.timeout?.(6000)});
    if (response.ok) Object.assign(listenCounts, await response.json());
  } catch {}
}

function listenCountLabel(trackId, field = 'total') {
  const count = listenCounts[trackId]?.[field] ?? 0;
  const label = field === 'weekly'
    ? 'Slušaoci ove nedelje: {count}' : 'Ukupno jedinstvenih slušalaca: {count}';
  return t(label).replace('{count}', new Intl.NumberFormat(i18n.locale).format(count));
}

function watchListening(audio, onCount) {
  let browser = crypto.randomUUID();
  try {
    browser = localStorage.getItem('synthune-listener') || browser;
    localStorage.setItem('synthune-listener', browser);
  } catch {}
  let playback;
  let anchor;

  function start() {
    if (playback && !audio.paused && !audio.seeking && !audio.ended) {
      anchor = {time: performance.now(), position: audio.currentTime};
    }
  }

  async function sample() {
    if (!playback || !anchor || audio.seeking) return;
    const time = performance.now();
    const position = audio.currentTime;
    const wallSeconds = (time - anchor.time) / 1000;
    const movement = (position - anchor.position) / audio.playbackRate;
    anchor = {time, position};
    if (Number.isFinite(movement) && movement > 0 && movement <= wallSeconds + 0.1) {
      playback.elapsed += Math.min(movement, wallSeconds);
    }
    const duration = audio.duration;
    if (!Number.isFinite(duration) || duration <= 0 || playback.elapsed < Math.min(30, duration / 2)
      || playback.sent || time < playback.retryAfter) return;
    const record = playback;
    record.sent = true;
    try {
      const response = await fetch('/api/listens', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({track: record.id, browser, elapsed: record.elapsed, duration})
      });
      if (!response.ok) throw new Error();
      Object.assign(listenCounts, await response.json());
      onCount(record.id);
    } catch {
      record.sent = false;
      record.retryAfter = performance.now() + 5000;
    }
  }

  audio.addEventListener('playing', start);
  audio.addEventListener('seeked', start);
  audio.addEventListener('timeupdate', sample);
  for (const event of ['pause', 'waiting', 'ended', 'ratechange']) {
    audio.addEventListener(event, () => {
      if (event !== 'ratechange') sample();
      anchor = undefined;
      if (event === 'ratechange' && audio.readyState >= 3) start();
    });
  }
  for (const event of ['seeking', 'emptied', 'error']) {
    audio.addEventListener(event, () => { anchor = undefined; });
  }
  return trackId => {
    anchor = undefined;
    playback = {id: trackId, elapsed: 0, sent: false, retryAfter: 0};
  };
}
