// Classic script, not an ES module, so the mock also runs when opened straight from disk (file://).
// Modal sheet helper and the 4-column looping wheel datetime picker, moved out of app.js.
globalThis.ModoPicker = (() => {
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // One modal sheet over the whole screen: the grabber drags it, the backdrop dims in step with its position and is out of the way once it is gone.
  // Used by both the Filters sheet (fsheet) and the time-picker sheet (psheet).
  const createModalSheet = (sheetEl, backdropEl) => IosSheet.create(sheetEl, {
    detents: { open: () => 0, hidden: () => sheetEl.offsetHeight },
    snaps: ['open', 'hidden'],
    shown: 'open',
    onMove(y, { hidden }) { backdropEl.style.opacity = .5 * Math.max(0, 1 - y / hidden); backdropEl.style.visibility = y >= hidden ? '' : 'visible'; },
  });

  // The in-app time picker sheet (same IosSheet as Filters) holding an inline wheel datetime picker. Each column is a scroll-snap list; the cylinder look
  // is a per-row rotateX and fade set from the scroll position. options: {
  //   root      element scope for the picker's selectors (.pcol, .psave, .pclose, .psub, .wheels)
  //   sheetEl, backdropEl   the .psheet element and its .pbd backdrop
  //   now       () => Date, the current clock
  //   times     the shared { start, end } object the picked date is written into
  //   openReturn () => bool, whether the header is in OPEN RETURN (hides .psub)
  //   initial   (which) => Date, the wheel position when `times[which]` is unset
  //   onSave    () => void, called after `times` is updated (the app's render)
  // }
  // The `.pcol` elements keep their `.items` and `.paint` properties and the `.when`/`.psave`/`.pclose`/`.psheet` selectors stay put: the redline patches drive them verbatim.
  function createTimePicker({ root, sheetEl, backdropEl, now, times, openReturn, initial, onSave }) {
    const $ = q => root.querySelector(q), $$ = q => root.querySelectorAll(q);
    const ROW = 32, COPIES = 40, PAST = 30, FUTURE = 60, cols = [...$$('.pcol')];
    const today = now(); today.setHours(0, 0, 0, 0);
    const dayLabel = i => { if (i === PAST) return 'Today'; const d = new Date(today); d.setDate(d.getDate() + i - PAST); return `${DAY[d.getDay()]} ${MON[d.getMonth()]} ${d.getDate()}`; };
    // n values; loop columns repeat them COPIES times and keep the view near the middle copy, like UIDatePicker.
    const wheels = [
      { n: PAST + FUTURE + 1, text: dayLabel }, { n: 12, text: i => i + 1, loop: true },
      { n: 4, text: i => String(i * 15).padStart(2, '0'), loop: true }, { n: 2, text: i => i ? 'PM' : 'AM' },
    ];
    wheels.forEach((w, k) => {
      const col = cols[k], total = w.loop ? w.n * COPIES : w.n;
      col.innerHTML = Array.from({ length: total }, (_, i) => `<div class="pi">${w.text(i % w.n)}</div>`).join('');
      col.items = col.children; col.raf = 0;
      const paint = () => {
        col.raf = 0;
        const t = col.scrollTop / ROW, c = Math.round(t);
        if (w.loop && (c < w.n * 3 || c > total - w.n * 3)) { col.scrollTop += Math.round((total / 2 - c) / w.n) * w.n * ROW; return paint(); }
        for (let i = Math.max(0, c - 5); i <= Math.min(total - 1, c + 5); i++) {
          const d = i - t, a = Math.abs(d), s = col.items[i].style;
          s.transform = `rotateX(${Math.max(-75, Math.min(75, -d * 24))}deg)`;
          s.opacity = a > 4 ? 0 : a < 1 ? 1 - .5 * a : Math.max(0, .5 - .1 * (a - 1));
        }
      };
      col.paint = paint;
      col.addEventListener('scroll', () => { col.raf ||= requestAnimationFrame(paint); });
      // A tap on another row brings it to the centre.
      col.addEventListener('click', e => {
        const i = Math.floor((e.clientY - col.getBoundingClientRect().top + col.scrollTop - 92) / ROW);
        if (i >= 0 && i < total) col.scrollTo({ top: i * ROW, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      });
    });
    // The wheels scroll on their own; only the rest of the sheet drags it.
    $('.wheels').addEventListener('pointerdown', e => e.stopPropagation());

    const psheet = createModalSheet(sheetEl, backdropEl);
    backdropEl.addEventListener('click', () => psheet.hide());
    $('.pclose').addEventListener('click', () => psheet.hide());

    let editing = 'start';
    function setWheels(v) {
      const h = v.getHours(), day = Math.min(PAST + FUTURE, Math.max(0, PAST + Math.round((new Date(v).setHours(0, 0, 0, 0) - today) / 864e5)));
      const at = [day, 12 * COPIES / 2 + (h % 12 || 12) - 1, 4 * COPIES / 2 + Math.round(v.getMinutes() / 15) % 4, h >= 12 ? 1 : 0];
      cols.forEach((c, k) => { c.scrollTop = at[k] * ROW; c.paint(); });
    }
    function openPicker(which, animate = true) {
      editing = which;
      $('.psub').hidden = !openReturn();
      setWheels(times[which] ?? initial(which));
      if (animate) psheet.show(); else psheet.snap('open', false);
      cols.forEach(c => c.paint());  // the sheet was hidden when the wheels were set; paint again once it has a size
    }
    $('.psave').addEventListener('click', () => {
      const [day, hr, mi, ap] = cols.map(c => Math.round(c.scrollTop / ROW));
      const d = new Date(today); d.setDate(d.getDate() + day - PAST); d.setHours((hr % 12 + 1) % 12 + ap * 12, mi % 4 * 15);
      times[editing] = d;
      // An end at or before the start moves to an hour after it.
      if (times.start && times.end && times.end <= times.start) times.end = new Date(+times.start + 36e5);
      onSave(); psheet.hide();
    });

    return { sheet: psheet, openPicker, setWheels, cols, get editing() { return editing; } };
  }

  return { createModalSheet, createTimePicker };
})();
