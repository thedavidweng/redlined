// Product page: runs the redline storyboard live in _tools/stage.html (an iframe at its canvas size, scaled to fit).
// Landscape: the wide stage (1920x1080, Before and After side by side). Portrait: layout=single, one window at the mock's size, Before then After in place.
// Classic script so the page also works from file://. List: <product>/_shared/redlines.js (REDLINED). Deep link: #<folder>.
// Talks to the stage with postMessage only: { redlined: 'play', redline } and { redlined: 'stop' }; the stage answers with its canvas size ({ redlined: 'size', w, h }).
(() => {
  const { product, label, redlines } = REDLINED;
  const $ = selector => document.querySelector(selector);
  const [name, ...rest] = label.split(' · ');
  $('#product').innerHTML = `<b>${name}</b>${rest.map(part => ` ${part}`).join('')}`;

  const seg = $('#seg'), screen = $('#screen'), stage = $('#stage'), empty = $('#empty');
  for (const { folder, n, title } of redlines) {
    const b = document.createElement('button');
    b.textContent = `${n}. ${title}`;
    b.dataset.folder = folder;
    b.addEventListener('click', () => go(folder));
    seg.append(b);
  }

  // The stage canvas is scaled down to fit the player box; the screen takes the scaled size.
  const player = $('.player'), portrait = matchMedia('(orientation: portrait)');
  let size = { w: 1920, h: 1080 }, scale = 1;
  const fit = () => {
    const { width, height } = player.getBoundingClientRect();
    const k = scale = Math.min(width / size.w, height / size.h);
    Object.assign(stage.style, { width: `${size.w}px`, height: `${size.h}px`, transform: `scale(${k})` });
    Object.assign(screen.style, { width: `${size.w * k}px`, height: `${size.h * k}px` });
    send({ redlined: 'scale', scale: k });
  };
  new ResizeObserver(fit).observe(player);
  addEventListener('message', ({ source, data }) => {
    if (source !== stage.contentWindow) return;
    // The stage asks for the scale when it mounts; the page may not have posted its first message before that.
    if (data?.redlined === 'scale-request') { send({ redlined: 'scale', scale }); return; }
    if (data?.redlined !== 'size') return;
    size = { w: data.w, h: data.h };
    document.body.style.setProperty('--stage-ratio', `${size.w} / ${size.h}`);
    fit();
  });

  let current, loaded = false, visible = true;
  const send = msg => stage.contentWindow?.postMessage(msg, '*');
  // Plays when the page is on screen; stops (and replays from the start later) when it is not. Automatic calls skip a repeat of the same state; Replay forces.
  let sent = '';
  function play(force) {
    if (!current || !loaded) return;  // the load handler plays
    const on = visible && !document.hidden, key = on ? current : '';
    if (!force && key === sent) return;
    sent = key;
    send(on ? { redlined: 'play', redline: current } : { redlined: 'stop' });
  }
  stage.addEventListener('load', () => { loaded = true; fit(); play(); });
  // Rotating swaps the stage for the other layout; its load handler plays the current redline again.
  function layout() {
    loaded = false;
    sent = '';
    document.body.classList.toggle('single', portrait.matches);
    stage.src = `../_tools/stage.html?product=${product}${portrait.matches ? '&layout=single' : ''}`;
  }
  portrait.addEventListener('change', layout);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; play(); }).observe(screen);
  document.addEventListener('visibilitychange', play);

  function go(folder) {
    const entry = redlines.find(r => r.folder === folder) ?? redlines[0];
    current = entry.folder;
    if (location.hash !== `#${entry.folder}`) history.replaceState(null, '', `#${entry.folder}`);
    document.title = `${entry.n}: ${entry.title} · Redlined · ${REDLINED.name}`;
    $('#n').textContent = `NO. ${String(entry.n).padStart(2, '0')}`;
    $('#title').textContent = entry.title;
    $('#caption').textContent = entry.caption;
    const params = new URLSearchParams(entry.query);
    params.set('redline', entry.folder);
    params.delete('side');
    $('#live').href = `mock/index.html?${params}`;
    params.set('side', 'before');
    $('#original').href = `mock/index.html?${params}`;
    for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.folder === entry.folder));
    seg.querySelector('[aria-pressed="true"]').scrollIntoView({ block: 'nearest', inline: 'center' });
    play();
  }
  const step = n => redlines.length && go(redlines[(redlines.findIndex(r => r.folder === current) + n + redlines.length) % redlines.length].folder);
  $('#prev').addEventListener('click', () => step(-1));
  $('#next').addEventListener('click', () => step(1));
  $('#replay-btn').addEventListener('click', () => play(true));
  document.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') step(-1);
    if (event.key === 'ArrowRight') step(1);
    if (event.key === 'r' && !event.metaKey && !event.ctrlKey) play(true);
  });
  addEventListener('hashchange', () => location.hash.slice(1) !== current && go(location.hash.slice(1)));

  // No redlines yet: the page still opens, and "Try it live" opens the plain mock.
  function showNone() {
    $('#title').textContent = 'No redlines yet';
    $('#caption').textContent = 'Redesigns for this product are coming. You can try the current app replica now.';
    $('#live').href = 'mock/index.html';
    for (const id of ['#n', '#original', '#replay-btn', 'nav']) $(id).style.display = 'none';
    stage.remove();
    empty.textContent = 'No redlines yet.';
    empty.hidden = false;
  }
  if (redlines.length) { layout(); go(location.hash.slice(1)); }
  else showNone();
})();
