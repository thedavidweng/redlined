// Day view. 04 = 03 + 02 + a day view: the Vehicle Information page's 24 h hourly strip becomes one row per day (today + 3), each a full 24 h bar that fits the page.
// The booking is a capsule on those bars, drawn and dragged like 03's (move, resize from either end, 15-min snap), wrapping to the next row across midnight.
// STACKING: as 03. Our apply waits for 03 (which waits for 02), runs base.apply(ctx), then builds on that DOM. 03 keeps working on the mock's strip, which this patch only hides;
// 03's date helpers and wheel committer are consumed through base.shared. Geometry is local: quarters count from today 00:00 over 4 rows of 96.
// SOURCE OF TRUTH is never ours: pin from the plate, hour 0 from the strip's first label, busy time from ModoData.busyMs, booking from the mock's Pick up / Return by rows.
// A booking off the 15-min grid, before the current quarter, past 4 days or overlapping busy time gets no capsule. Strip redraws (pin, times, OPEN RETURN) cue re-reads.
// DRAG. One pointer capture on the day view. A pointer maps to a quarter boundary by the nearest bar's y and x fraction; move keeps the grab offset, grips keep edge offsets.
// Clamps are the free run around the booking. Bar and view rects are measured once on pointerdown, not per move; release commits through 03's wheel committer.
(() => {
  const BASE = '../03-feat-drag-booking/';
  const head = document.head;
  head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `${BASE}patch.css` }));
  let base = null;
  const ready = new Promise(resolve => {
    const tag = Object.assign(document.createElement('script'), { src: `${BASE}patch.js` });
    tag.onload = tag.onerror = () => { if (globalThis.redlinePatch !== mine) base = globalThis.redlinePatch; globalThis.redlinePatch = mine; resolve(); };
    head.append(tag);
  });

  const MIN = 14, PER = 96, ROWS = 4, N = PER * ROWS;  // narrowest capsule px, quarters per row, rows (today + 3), quarters on the grid
  const AXIS = ['12a', '6a', '12p', '6p'];
  const el = (tag, cls, html = '') => Object.assign(document.createElement(tag), { className: cls, innerHTML: html });

  // Busy quarters by a single rolling-index pass over ordered [start, end) ms intervals: O(N + B), no Date allocation per quarter.
  function sweepBusy(iv, toMs, n, qms) {
    const out = Array.from({ length: n });
    for (let q = 0, bi = 0, last = -Infinity; q < n; q++) {
      const t = toMs(q);
      if (t < last) bi = 0; while (bi < iv.length && iv[bi][1] <= t) bi++;  // a short DST day restarts the clock at the next row's midnight
      out[q] = bi < iv.length && t + qms > iv[bi][0]; last = t;
    }
    return out;
  }

  function dayView(root, data, shared) {
    const { DAY, Q, OPEN, clock, pageDate, parse, clamp, readHour0, createCommitter } = shared;
    const $ = q => root.querySelector(q);
    const strip = $('.trip-strip [data-strip]'), pick = $('[data-pickup]'), ret = $('[data-retby]'), rtype = $('[data-rtype]'), plate = $('.page [data-plate]');
    const whens = root.querySelectorAll('.when'), cols = [...root.querySelectorAll('.pcol')], save = $('.psave');

    // DOM: one row per day (label + bar), the hour axis under the first. Each bar: .dv-bg (clipped: free tint, busy hatch, past dim, ticks), .dv-cap (booking), .dv-hit (grips), .dv-now.
    const dv = el('div', 'dv'); dv.setAttribute('role', 'group'); dv.setAttribute('aria-label', 'Availability for the next four days');
    const rowEls = Array.from({ length: ROWS }, () => el('div', 'dv-row', '<span class="dv-day"></span><div class="dv-bar"><div class="dv-bg"></div><i class="dv-cap" hidden></i><div class="dv-hit" hidden><i class="dv-h l"></i><i class="dv-h r"></i></div></div>'));
    const axis = el('div', 'dv-axis', AXIS.map(t => `<span>${t}</span>`).join('')); axis.setAttribute('aria-hidden', 'true');
    rowEls.forEach((r, i) => { dv.append(r); if (!i) dv.append(axis); });
    const bars = rowEls.map(r => r.querySelector('.dv-bar')), bgs = rowEls.map(r => r.querySelector('.dv-bg'));
    const caps = rowEls.map(r => r.querySelector('.dv-cap')), hits = rowEls.map(r => r.querySelector('.dv-hit')), capHit = [...caps, ...hits];
    const tip = el('div', 'dv-tip'); tip.hidden = true; tip.setAttribute('aria-hidden', 'true'); dv.append(tip);
    const nowTick = el('i', 'dv-now'); nowTick.setAttribute('aria-hidden', 'true'); bars[0].append(nowTick);
    strip.before(dv);

    let hour0 = 0, starts = [], hq = 0, pin = -1, busy = [], st = null, run = null, barW = 0;

    // Time <-> quarter. Rows start at each day's midnight (a DST day has 23 or 25 h; quarters past 96 in a row are not drawn).
    const toMs = q => starts[Math.floor(q / PER)] + (q % PER) * Q;
    function toQ(ms) {
      let r = starts.length - 1; while (r > 0 && starts[r] > ms) r--;
      const k = (ms - starts[r]) / Q; return ms < starts[0] || k % 1 || k >= PER && r < ROWS ? null : r * PER + k;
    }
    function geometry(h) {
      hour0 = h; const d = new Date(h);
      starts = Array.from({ length: ROWS + 1 }, (_, r) => +new Date(d.getFullYear(), d.getMonth(), d.getDate() + r));
      hq = toQ(Math.floor(+ModoData.now() / Q) * Q);  // the current quarter: the mock crosses out earlier ones, the current one is the earliest start
      rowEls.forEach((row, r) => { const day = new Date(starts[r]); row.querySelector('.dv-day').textContent = r ? `${DAY[day.getDay()]} ${day.getDate()}` : 'Today'; });
    }
    const committer = createCommitter({ whens, cols, save, toMs });

    // Busy quarters of the selected pin, drawn once per pin / hour: hatch for busy runs, a dim for the time before the current hour.
    function paint() {
      busy = sweepBusy(data.busyMs(pin, hour0), toMs, N, Q);
      bgs.forEach((bg, r) => {
        const parts = [], at = q => `left:${(q - r * PER) / PER * 100}%`, run1 = (a, b, cls) => parts.push(`<i class="${cls}" style="${at(a)};width:${(b - a) / PER * 100}%"></i>`);
        for (let q = r * PER, end = q + PER; q < end;) {
          if (!busy[q]) { q++; continue; }
          let b = q; while (b < end && busy[b]) b++;
          run1(q, b, 'dv-busy'); q = b;
        }
        const past = clamp(hq, r * PER, (r + 1) * PER);
        if (past > r * PER) run1(r * PER, past, 'dv-past');
        bg.innerHTML = parts.join('');
      });
    }
    const blocked = q => busy[q] || q < hq;

    function read() {
      if (!pick.textContent || pick.textContent === 'Please set a time') return null;
      const a = parse(pick.textContent), open = rtype.textContent === 'Open Return', b = a && (open ? new Date(+a + OPEN * Q) : parse(ret.textContent));
      if (!a || !b) return null;
      const s = toQ(+a), e = toQ(+b);
      if (s == null || e == null || e <= s || s < hq || e > N || busy.slice(s, e).some(Boolean)) return null;
      return { s, e, open };
    }

    // The capsule over quarters [s, e): each row gets the part of it that falls inside. Grips only at the real ends.
    function place(s, e) {
      rowEls.forEach((_, r) => {
        const a = Math.max(s, r * PER), b = Math.min(e, (r + 1) * PER), show = a < b;
        caps[r].hidden = hits[r].hidden = !show;
        if (!show) return;
        // Px, not %: a capsule that is both ends of the booking is never narrower than MIN (centred on its real span), so its grips stay apart.
        let l = (a - r * PER) / PER * barW, w = (b - a) / PER * barW;
        const first = a === s, last = b === e;
        if (first && last && w < MIN) { l -= (MIN - w) / 2; w = MIN; }
        for (const x of [caps[r], hits[r]]) { Object.assign(x.style, { left: `${l}px`, width: `${w}px` }); x.classList.toggle('first', first); x.classList.toggle('last', last); }
        hits[r].classList.toggle('open', !!st?.open);
      });
    }
    function tick() {
      const f = (ModoData.now() - starts[0]) / (starts[1] - starts[0]);
      nowTick.hidden = f < 0 || f > 1; nowTick.style.left = `${f * 100}%`;
    }

    function sync() {
      const h = readHour0(strip, hour0);
      if (h !== hour0) { geometry(h); pin = -1; }
      const idx = data.pins.features.findIndex(f => f.properties.plate === plate.textContent);
      if (idx !== pin) { pin = idx < 0 ? data.near : idx; paint(); }
      barW = bars[0].offsetWidth;
      if (!run) { st = read(); if (st) place(st.s, st.e); else place(0, 0); }
      tick();
    }
    new MutationObserver(sync).observe(strip, { childList: true });
    new ResizeObserver(() => { if (!run) sync(); }).observe(dv);
    document.fonts?.ready.then(() => { if (!run) sync(); });
    setInterval(tick, 3e4);

    // Floating time over the edge being dragged (the start for a move), so the quarter is readable without looking down at the rows.
    function showTip() {
      const q = run.mode === 'end' ? run.e : run.s, r = clamp(Math.floor((run.mode === 'end' ? q - 1 : q) / PER), 0, ROWS - 1);
      tip.textContent = clock(new Date(toMs(q))); tip.hidden = false;
      const half = tip.offsetWidth / 2, b = run.rects[r], d = run.dvRect;
      tip.style.left = `${clamp((b.left - d.left) / run.dvScale + (q - r * PER) / PER * barW, half, dv.offsetWidth - half)}px`;
      tip.style.top = `${(b.top - d.top) / run.dvScale - 22}px`;
    }
    // ---- Drag -------------------------------------------------------------------------------------------
    // Pointer to a quarter boundary 0..N: the nearest bar by y, x as a fraction of its width. Rects are the pointerdown snapshot carried in `run`.
    function boundary(x, y, rects) {
      let r = 0; rects.forEach((b, i) => { if (Math.abs(y - (b.top + b.height / 2)) < Math.abs(y - (rects[r].top + rects[r].height / 2))) r = i; });
      return r * PER + Math.round(clamp((x - rects[r].left) / rects[r].width, 0, 1) * PER);
    }
    dv.addEventListener('pointerdown', e => {
      const h = e.target.closest('.dv-hit');
      if (!h || !st || e.button || run) return;
      e.preventDefault(); dv.setPointerCapture(e.pointerId);
      const mode = e.target.classList.contains('l') ? 'start' : e.target.classList.contains('r') ? 'end' : 'move';
      let lo = st.s, hi = st.e;  // the free run around the booking
      while (lo > 0 && !blocked(lo - 1)) lo--;
      while (hi < N && !blocked(hi)) hi++;
      const m = st.open && mode === 'end' ? 'move' : mode, edge = m === 'end' ? st.e : st.s;
      const rects = bars.map(b => b.getBoundingClientRect()), dvRect = dv.getBoundingClientRect();
      run = { id: e.pointerId, mode: m, off: boundary(e.clientX, e.clientY, rects) - edge, from: st, lo, hi, s: st.s, e: st.e, rects, dvRect, dvScale: dvRect.width / dv.offsetWidth || 1 };
      for (const x of capHit) x.classList.add('on');
      showTip();
    });
    dv.addEventListener('pointermove', e => {
      if (!run || e.pointerId !== run.id) return;
      const { mode, from, lo, hi } = run, len = from.e - from.s, want = boundary(e.clientX, e.clientY, run.rects) - run.off;
      let s = from.s, to = from.e;
      if (mode === 'end') to = clamp(want, from.s + 1, hi);
      else { s = clamp(want, lo, mode === 'start' && !from.open ? from.e - 1 : hi - len); to = mode === 'start' && !from.open ? from.e : s + len; }  // an open return's start grip moves the whole mark
      if (s === run.s && to === run.e) return;
      run.s = s; run.e = to;
      pick.textContent = pageDate(new Date(toMs(s)));  // live feedback in 02's rows
      if (!from.open) ret.textContent = pageDate(new Date(toMs(to)));
      place(s, to); showTip();
    });
    const finish = (e, cancelled) => {
      if (!run || e.pointerId !== run.id) return;
      const { from, s, e: to } = run;
      run = null; tip.hidden = true;
      for (const x of capHit) x.classList.remove('on');
      if (cancelled || (s === from.s && to === from.e)) {  // nothing to commit: the mock's own text goes back
        pick.textContent = pageDate(new Date(toMs(from.s)));
        if (!from.open) ret.textContent = pageDate(new Date(toMs(from.e)));
        place(from.s, from.e); return;
      }
      committer.commit(from, s, to);
    };
    dv.addEventListener('pointerup', e => finish(e, false)); dv.addEventListener('pointercancel', e => finish(e, true));
    sync();
  }

  const mine = {
    shared: { sweepBusy },
    async apply(ctx) {
      await ready; await base?.apply(ctx);
      if (base?.shared) dayView(ctx.root, ctx.data, base.shared);
    },
  };
  globalThis.redlinePatch = mine;
})();
