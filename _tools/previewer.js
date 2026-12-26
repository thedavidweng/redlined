// Product page: runs the redline storyboard live in _tools/stage.html (an iframe at its canvas size, scaled to fit).
// Landscape: the wide stage (1920x1080, Before and After side by side). Portrait: layout=single, one window at the mock's size, Before then After in place.
// Classic script so the page also works from file://. List: <product>/_shared/redlines.js (REDLINED). Deep link: #<folder>.
// Talks to the stage with postMessage only: { redlined: 'play', redline } and { redlined: 'stop' }; the stage answers with its canvas size ({ redlined: 'size', w, h }).
(() => {
  const { product, label, redlines } = REDLINED;
  const $ = selector => document.querySelector(selector);
  const el = {
    product: $('#product'), seg: $('#seg'), screen: $('#screen'), stage: $('#stage'), empty: $('#empty'), n: $('#n'), title: $('#title'), caption: $('#caption'),
    live: $('#live'), original: $('#original'), prev: $('#prev'), next: $('#next'), replay: $('#replay-btn'), nav: $('nav'),
  };
  const [name, ...rest] = label.split(' · ');
  el.product.innerHTML = `<b>${name}</b>${rest.map(part => ` ${part}`).join('')}`;

  const buttons = new Map();
  for (const { folder, n, title } of redlines) {
    const b = document.createElement('button');
    b.textContent = `${n}. ${title}`;
    b.dataset.folder = folder;
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => go(folder));
    buttons.set(folder, b);
    el.seg.append(b);
  }

  // The stage canvas is scaled down to fit the player box; the screen takes the scaled size.
  const player = $('.player'), portrait = matchMedia('(orientation: portrait)');
  let size = { w: 1920, h: 1080 }, scale = 1;
  const fitted = { stageW: NaN, stageH: NaN, scale: NaN, screenW: NaN, screenH: NaN };
  const fit = () => {
    const { width, height } = player.getBoundingClientRect();
    const k = scale = Math.min(width / size.w, height / size.h);
    if (fitted.stageW !== size.w) { el.stage.style.width = `${size.w}px`; fitted.stageW = size.w; }
    if (fitted.stageH !== size.h) { el.stage.style.height = `${size.h}px`; fitted.stageH = size.h; }
    if (fitted.scale !== k) { el.stage.style.transform = `scale(${k})`; fitted.scale = k; }
    const screenW = size.w * k, screenH = size.h * k;
    if (fitted.screenW !== screenW) { el.screen.style.width = `${screenW}px`; fitted.screenW = screenW; }
    if (fitted.screenH !== screenH) { el.screen.style.height = `${screenH}px`; fitted.screenH = screenH; }
    send({ redlined: 'scale', scale: k });
  };
  let fitQueued = false;
  const fitLater = () => {
    if (fitQueued) return;
    fitQueued = true;
    requestAnimationFrame(() => { fitQueued = false; fit(); });
  };
  new ResizeObserver(fitLater).observe(player);
  addEventListener('message', ({ source, data }) => {
    if (source !== el.stage.contentWindow) return;
    // The stage asks for the scale when it mounts; the page may not have posted its first message before that.
    if (data?.redlined === 'scale-request') { send({ redlined: 'scale', scale }); return; }
    if (data?.redlined !== 'size') return;
    size = { w: data.w, h: data.h };
    document.body.style.setProperty('--stage-ratio', `${size.w} / ${size.h}`);
    fit();
  });

  let current, loaded = false, visible = true, active = null;
  const send = msg => el.stage.contentWindow?.postMessage(msg, '*');
  // Plays when the page is on screen; stops (and replays from the start later) when it is not. Automatic calls skip a repeat of the same state; Replay forces.
  let sent = '';
  function play(force) {
    if (!current || !loaded) return;  // the load handler plays
    const on = visible && !document.hidden, key = on ? current : '';
    if (!force && key === sent) return;
    sent = key;
    send(on ? { redlined: 'play', redline: current } : { redlined: 'stop' });
  }
  el.stage.addEventListener('load', () => { loaded = true; fit(); play(); });
  // Rotating swaps the stage for the other layout; its load handler plays the current redline again.
  function layout() {
    loaded = false;
    sent = '';
    document.body.classList.toggle('single', portrait.matches);
    el.stage.src = `../_tools/stage.html?product=${product}${portrait.matches ? '&layout=single' : ''}`;
  }
  portrait.addEventListener('change', layout);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; play(); }).observe(el.screen);
  document.addEventListener('visibilitychange', play);

  function go(folder) {
    const entry = redlines.find(r => r.folder === folder) ?? redlines[0];
    current = entry.folder;
    if (location.hash !== `#${entry.folder}`) history.replaceState(null, '', `#${entry.folder}`);
    document.title = `${entry.n}: ${entry.title} · Redlined · ${REDLINED.name}`;
    el.n.textContent = `NO. ${String(entry.n).padStart(2, '0')}`;
    el.title.textContent = entry.title;
    el.caption.textContent = entry.caption;
    const params = new URLSearchParams(entry.query);
    params.set('redline', entry.folder);
    params.delete('side');
    el.live.href = `mock/index.html?${params}`;
    params.set('side', 'before');
    el.original.href = `mock/index.html?${params}`;
    const button = buttons.get(entry.folder);
    if (active !== button) {
      active?.setAttribute('aria-pressed', 'false');
      active = button;
      active.setAttribute('aria-pressed', 'true');
    }
    active.scrollIntoView({ block: 'nearest', inline: 'center' });
    play();
  }
  const step = n => redlines.length && go(redlines[(redlines.findIndex(r => r.folder === current) + n + redlines.length) % redlines.length].folder);
  el.prev.addEventListener('click', () => step(-1));
  el.next.addEventListener('click', () => step(1));
  el.replay.addEventListener('click', () => play(true));
  document.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') step(-1);
    if (event.key === 'ArrowRight') step(1);
    if (event.key === 'r' && !event.metaKey && !event.ctrlKey) play(true);
  });
  addEventListener('hashchange', () => location.hash.slice(1) !== current && go(location.hash.slice(1)));

  // No redlines yet: the page still opens, and "Try it live" opens the plain mock.
  function showNone() {
    el.title.textContent = 'No redlines yet';
    el.caption.textContent = 'Redesigns for this product are coming. You can try the current app replica now.';
    el.live.href = 'mock/index.html';
    for (const part of [el.n, el.original, el.replay, el.nav]) part.style.display = 'none';
    el.stage.remove();
    el.empty.textContent = 'No redlines yet.';
    el.empty.hidden = false;
  }
  if (redlines.length) { layout(); go(location.hash.slice(1)); }
  else showNone();
})();
