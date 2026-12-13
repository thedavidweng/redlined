// Classic script, not an ES module, so the mock also runs when opened straight from disk (file://).
(async () => {
  const { camera } = ModoData;
  IosDevice.mount(document.querySelector('#app'), IosDevices['iphone-16e']);

  // REDLINE SEAM (inert without ?redline=): ?redline=<folder>&side=before|after (default after) loads
  // <folder>/patch.js + patch.css and, once the map has loaded, calls redlinePatch.apply({ root, map, data }). A folder without a patch is a no-op.
  const query = new URLSearchParams(location.search);
  const redline = /^[a-z0-9-]+$/.test(query.get('redline') ?? '') ? query.get('redline') : null;
  const after = redline && query.get('side') !== 'before';
  const loadScript = src => new Promise(resolve => document.head.append(Object.assign(document.createElement('script'), { src, onload: resolve, onerror: resolve })));
  if (after) await loadScript(`../${redline}/patch.js`);
  const patch = after ? globalThis.redlinePatch : null;
  if (patch) document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `../${redline}/patch.css` }));

  // STATE SEAM (extends the one above; inert without ?state=): ?state=<name> opens straight into that state, for calibration.
  // selected opens on the nearest pin, vehicle on its Vehicle Information page, filter on the open Filters sheet, booked on that page with 12:15-12:45 set (this hour). An unknown state falls back to home (IosState.pick).
  const PIN = [80, 238];  // where the selected pin's tip sits: in the map strip between the header and the sheet, left of the Filter pill
  const STATES = { home: {}, selected: { select: ModoData.near }, vehicle: { select: ModoData.near, page: true }, filter: { filters: true }, time: { picker: 'start', open: true }, booked: { select: ModoData.near, page: true, book: true } };
  const first = IosState.pick(STATES).state, where = n => ModoData.pins.features[n].geometry.coordinates;
  const start = first.select == null ? camera.center : ModoData.frame(where(first.select), PIN);

  // Exposed for the test and calibration scripts (centre, zoom, idle), like LimeMap.
  const map = globalThis.ModoMap = new maplibregl.Map(IosMapPerf.options({
    container: 'map',
    center: start,
    zoom: camera.zoom,
    bearing: camera.bearing,
  }));
  map.setStyle(IosMapStyle.BRIGHT, { transformStyle: ModoStyle.transform });
  IosMapPerf.attach(map);
  // The real app shows no OpenFreeMap credit, so it sits outside the mock: the device frame puts it in the page corner.
  IosDevice.credit('<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>');
  const app = document.querySelector('#app'), $ = q => app.querySelector(q), $$ = q => app.querySelectorAll(q);

  // Text the data supplies. The car follows the selected pin (fill); station and plate are per pin too.
  function showCar(car) {
    $$('.name').forEach(e => e.textContent = car.name);
    $$('[data-plan]').forEach(e => e.textContent = car.plan);
    $$('[data-type]').forEach(e => e.textContent = car.type);
    $$('[data-seats]').forEach(e => e.textContent = car.seats);
    $$('[data-fuel]').forEach(e => e.textContent = car.fuel);
    $('[data-chips]').replaceChildren(...$('.card .chips').cloneNode(true).children);  // the page shows the same chips
    // The photo: where its wheels sit and how wide it is differ per model (the card and the page each have their own size); the IPA hatchback is mirrored.
    const { src, w, page: pw, flip, bottom } = car.photo;
    $$('.photo').forEach(e => { e.setAttribute('src', src); e.classList.toggle('flip', !!flip); });
    cardEl.querySelector('.photo').style.cssText = `width:${w}px;margin-left:${-w / 2}px;--bottom:${bottom}px`;
    page.querySelector('.photo').style.width = `${pw}px`;
  }
  const cardEl = $('.card'), page = $('.page');
  showCar(ModoData.cars[ModoData.near]);
  $$('[data-member]').forEach(e => e.textContent = ModoData.member);
  $$('[data-parking]').forEach(e => e.textContent = ModoData.parking);
  $$('[data-address]').forEach(e => e.textContent = ModoData.address);

  // Availability strip: 24 hourly groups of four quarter-hour dots from the start of the current hour. Dot looks: available (light blue),
  // yours (navy, the chosen start..end) and unavailable (crossed grey). Redrawn by render() and fill(). The renderer lives in strip.js (ModoStrip).
  const NOW = ModoData.now(), HOUR0 = new Date(NOW).setMinutes(0, 0, 0), Q = 9e5;
  let selected = null;
  // The chosen range: an open return is marked for 12 h from the start (assumption: nothing in the reference shows it).
  const range = () => times.start && (openReturn ? [times.start, new Date(+times.start + 432e5)] : times.end && [times.start, times.end]);
  const FLOOR = Math.floor(+NOW / Q) * Q;
  function drawStrip(free) {
    const mine = range();
    globalThis.ModoStrip.drawStrip($$('[data-strip]'), {
      busyMs: ModoData.busyMs(selected ?? ModoData.near, HOUR0), mine: mine && [+mine[0], +mine[1]], free, hour0: HOUR0, floor: FLOOR,
    });
  }

  const sheetEl = $('.sheet'), float = $('.float');
  const sheet = IosSheet.create(sheetEl, {
    detents: { open: () => 0, hidden: () => sheetEl.offsetHeight },
    snaps: ['open', 'hidden'],  // one detent: letting go past halfway drops it to hidden, which returns home (below)
    shown: 'open',
    // Filter and locate ride the sheet's top edge: home at its hidden position, 22 pt above the sheet once it is open.
    onMove(y, { hidden }) { float.style.transform = `translateY(${y - hidden}px)`; },
  });
  // The scrolling content is not a drag handle: only the grabber and the "1 option" line are.
  $('.scroll').addEventListener('pointerdown', e => e.stopPropagation());

  // Filters: the Filter pill opens a modal sheet over the whole screen. Dragging the grabber or header down, the backdrop and APPLY close it.
  // APPLY only closes (the pins are not filtered); chips and checkboxes just toggle.
  const backdrop = $('.backdrop'), fsheetEl = $('.fsheet'), fscroll = $('.fscroll');
  const fsheet = globalThis.ModoPicker.createModalSheet(fsheetEl, backdrop);
  // The content scrolls on its own; only the grabber and, while scrolled to the top, the header drag the sheet.
  fscroll.addEventListener('pointerdown', e => { if (!(e.target.closest('.fhead') && fscroll.scrollTop <= 0)) e.stopPropagation(); });
  $('.filter').addEventListener('click', () => { fscroll.scrollTop = 0; fsheet.show(); });
  backdrop.addEventListener('click', () => fsheet.hide());
  $('.apply').addEventListener('click', () => fsheet.hide());
  $$('.fchip, .fsheet .row').forEach(b => b.addEventListener('click', () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true')));
  $('.fclear').addEventListener('click', () => $$('.fsheet [aria-pressed]').forEach(b => b.setAttribute('aria-pressed', 'false')));

  // Header: SET RETURN / OPEN RETURN. An open return has no end time, so the arrow and End Time fade out (CSS, .times.open) and the vehicle page drops its Return by row.
  const segs = [...$$('.seg > button')], timesEl = $('.times'), whens = [...$$('.when')];
  const times = { start: null, end: null }, PLACEHOLDER = ['Start Time', 'End Time'];
  let markers, openReturn = false, later = null;  // later: the next free stretch the busy box offers
  const avail = $('.avail'), availFree = $('.avail .free'), availBusy = $('.avail .busy');
  const { fmt, pageDate, atDate, hm } = globalThis.ModoStrip;
  let greyKey = '', grey = new Set();
  function render() {
    segs.forEach((b, i) => { b.classList.toggle('on', !!i === openReturn); b.setAttribute('aria-pressed', !!i === openReturn); });
    timesEl.classList.toggle('open', openReturn);
    timesEl.classList.toggle('both', !openReturn && !!times.start && !!times.end);
    whens.forEach((b, i) => { const d = times[i ? 'end' : 'start']; b.lastChild.nodeValue = d ? fmt(d) : PLACEHOLDER[i]; b.classList.toggle('set', !!d); });
    $('[data-rtype]').textContent = openReturn ? 'Open Return' : 'Set Return';
    // The row stays in an open return too, 12 h after the start (IMG_7637: 3:00 PM -> Tue 13 Oct 3:00 AM).
    const mine = range();
    $('[data-pickup]').textContent = times.start ? pageDate(times.start) : 'Please set a time';
    $('[data-retby]').textContent = mine ? pageDate(mine[1]) : 'Please set a time';
    // BOOK VEHICLE and the Earliest/Latest box need a chosen range that is free on this car; otherwise the disabled look and the note stay. Booking itself is never done.
    const pin = selected ?? ModoData.near, free = mine && ModoData.window(pin, mine[0], mine[1], NOW);
    $('.book').disabled = !free; $('.note').hidden = !!free;
    // A chosen range that is busy shows the next stretch of the same length that is free, with a button that takes it (IMG_7639 and busy-box.png; the second line's end and the length for a set return are assumptions).
    const next = mine && !free && ModoData.nextFree(pin, mine[0], mine[1] - mine[0], NOW);
    avail.hidden = !free && !next; avail.classList.toggle('is-busy', !free);
    availFree.hidden = !free; availBusy.hidden = !!free;
    $('[data-earliest]').textContent = $('[data-latest]').textContent = $('[data-busy-from]').textContent = $('[data-busy-to]').textContent = '';
    if (free) { $('[data-earliest]').textContent = `${atDate(free.earliest)}→`; $('[data-latest]').textContent = free.latest ? atDate(free.latest) : 'No limit'; }
    else if (next) {
      $('[data-busy-title]').textContent = `This vehicle will be available for ${hm(mine[1] - mine[0])} from:`;
      $('[data-busy-from]').textContent = atDate(next.start); $('[data-busy-to]').textContent = atDate(next.end);
      later = next;
    }
    // The card says so too, and the pin goes grey (only when the times change: one feature-state write per pin that changes).
    cardEl.classList.toggle('busy', !!mine && !free); cardEl.querySelector('.unav').hidden = !(mine && !free);
    const key = mine ? `${+mine[0]}-${+mine[1]}` : '';
    if (key !== greyKey) {
      greyKey = key;
      grey = new Set(mine ? ModoData.pins.features.map(f => f.properties.n).filter(n => !ModoData.window(n, mine[0], mine[1], NOW)) : []);
      markers?.busy(grey);
    }
    drawStrip(!!free);
  }
  $('.switch').addEventListener('click', () => { if (!later) return; times.start = later.start; if (!openReturn) times.end = later.end; render(); });
  segs.forEach((b, i) => b.addEventListener('click', () => { openReturn = !!i; render(); }));
  $('.clear').addEventListener('click', () => { times.start = times.end = null; render(); });

  // Time picker: an in-app sheet (same IosSheet as Filters) holding an inline wheel datetime picker. The wheels, sheet and save wiring live in picker.js (ModoPicker).
  const roundUp = d => new Date(Math.ceil(d / 9e5) * 9e5);
  const picker = globalThis.ModoPicker.createTimePicker({
    root: app, sheetEl: $('.psheet'), backdropEl: $('.pbd'),
    now: () => ModoData.now(), times, openReturn: () => openReturn,
    initial: which => which === 'start' ? roundUp(ModoData.now()) : times.start ? new Date(+times.start + 36e5) : roundUp(+ModoData.now() + 36e5),
    onSave: render,
  });
  const { openPicker } = picker;
  $('[data-change]').addEventListener('click', () => openPicker('start'));  // assumption: the real Change Time was never tapped; it opens the start time sheet
  whens.forEach((b, i) => b.addEventListener('click', () => openPicker(i ? 'end' : 'start')));
  render();

  let home = null, pushed = false;
  const ease = t => 1 - (1 - t) ** 3;

  function fill(n) {
    const p = ModoData.pins.features[n].properties;
    $$('[data-station]').forEach(e => e.textContent = p.station);
    $$('[data-plate]').forEach(e => e.textContent = p.plate);
    showCar(ModoData.cars[n]); selected = n; render();
  }
  function select(n) {
    if (n === selected) return;
    home ??= { center: map.getCenter().toArray(), zoom: map.getZoom() };
    fill(n);
    markers?.select(n);
    map.easeTo({ center: ModoData.frame(where(n), PIN, map.getZoom()), duration: 600, easing: ease });
    if (sheet.state === 'hidden') sheet.show();
  }
  function deselect() {
    if (selected == null) return;
    selected = null;
    markers?.clear();
    if (home) map.easeTo({ ...home, duration: 600, easing: ease });
    home = null;
    if (sheet.state !== 'hidden') sheet.hide();
  }
  // Dragging the sheet down past halfway (sheet.js settles on 'hidden') is the same as tapping the empty map.
  const released = () => { if (sheet.state === 'hidden') deselect(); };
  sheetEl.addEventListener('pointerup', released);
  sheetEl.addEventListener('pointercancel', released);

  function push() {
    pushed = true;
    page.setAttribute('aria-hidden', 'false'); page.classList.add('in');
    page.querySelector('.body').scrollTop = 0;
  }
  function pop() {
    pushed = false;
    page.setAttribute('aria-hidden', 'true'); page.classList.remove('in');
  }
  cardEl.addEventListener('click', push);
  cardEl.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); push(); } });
  $('.back').addEventListener('click', pop);

  if (first.book) { times.start = roundUp(NOW); times.end = new Date(+times.start + 18e5); }  // the reference's 12:15-12:45 at 12:11: the next quarter, for half an hour
  if (first.filters) fsheet.snap('open', false);
  if (first.picker) { openReturn = !!first.open; render(); openPicker(first.picker, false); }  // the reference was taken with OPEN RETURN selected
  if (first.select != null) {
    fill(first.select);
    sheet.snap('open', false);
    if (first.page) { page.style.transition = 'none'; push(); page.getBoundingClientRect(); page.style.transition = ''; }
  }

  map.on('load', async () => {
    ModoStyle.mute(map);
    markers = await ModoMarkers.add(map, ModoData);
    markers.busy(grey);
    if (selected != null) { markers.select(selected); home = { center: camera.center, zoom: camera.zoom }; }
    // One bounded query on the pin layers, a thumb-sized box around the tap (pins hang above their tip), nearest hit wins.
    const hit = p => {
      const r = 22, pin = map.queryRenderedFeatures([[p.x - 20, p.y - 50], [p.x + 20, p.y + 6]], { layers: ['pins', 'pins-grouped'] });
      return pin[0] ?? map.queryRenderedFeatures([[p.x - r, p.y - r], [p.x + r, p.y + r]], { layers: ['clusters'] })[0];
    };
    map.on('click', e => {
      if (pushed) return;
      const f = hit(e.point);
      if (!f) return deselect();
      if (f.layer.id === 'clusters') map.easeTo({ center: f.geometry.coordinates, zoom: markers.SPLIT + .3, duration: 600, easing: ease });
      else select(f.properties.n);
    });
    if (matchMedia('(hover: hover)').matches) map.on('mousemove', e => map.getCanvas().style.cursor = hit(e.point) ? 'pointer' : '');
    patch?.apply({ root: app, map, data: ModoData });
  });
})();
