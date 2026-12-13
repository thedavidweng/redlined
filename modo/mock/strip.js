// Classic script, not an ES module, so the mock also runs when opened straight from disk (file://).
// Date formatters and the 24h availability strip renderer, shared by the mock app and the tests.
globalThis.ModoStrip = (() => {
  const Q = 9e5;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const clock = d => `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
  const fmt = d => `${d.getDate()} ${MON[d.getMonth()]} at ${clock(d)}`;  // the header's own format (IMG_7638: "12 Oct at 3:00 PM")
  const pageDate = d => `${DAY[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}, ${clock(d)}`;  // the page's own format, not the header's
  const atDate = d => `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()} at ${clock(d)}`;
  const hm = ms => `${Math.floor(ms / 36e5)}h ${Math.round(ms % 36e5 / 6e4)}m`;

  // Dot looks: available (light blue), yours (navy, the chosen start..end) and unavailable (crossed grey). Inline SVG (CSS masks are blocked from file://).
  // The patches read busy dots off `circle[fill="none"]`, so that attribute must stay verbatim.
  const DOT = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M2.2 7.8 7.8 2.2" stroke="currentColor" stroke-width="1.6"/></svg>';
  const ring = c => `<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="5" fill="${c}"/><circle cx="5" cy="5" r="4.4" fill="#fff"/><circle cx="5" cy="5" r="3.4" fill="${c}"/></svg>`;
  const FREE = ring('#8fbdd7'), MINE = ring('#476470');
  // Dark crossed: busy inside the chosen range (IMG_7638: #434343, against the grey #a1a1a1). Past quarters (before the current one) are crossed grey only when the chosen range is free (IMG_7637);
  // with no time, or a busy range, they read free (IMG_7634, 7638, 7639).
  const DARK = DOT.replace('<svg ', '<svg style="color:#434343" ');

  // The 24 x 4 strip as HTML: 24 hourly groups of four quarter-hour dots from `hour0` (ms). `busyMs` is the pin's busy intervals as sorted, non-overlapping
  // [start, end) ms pairs, `mine` the chosen range as [start, end) ms or null, `free` whether that range is bookable, `floor` the current quarter in ms.
  // One pass with a rolling index over the busy intervals: O(96 + B), no per-dot array allocation. The DOM contract (`[data-strip]` holding `.hour > .dots > svg` + `<time>`) is what the patches parse.
  function renderStripHTML({ busyMs, mine = null, free = false, hour0, floor }) {
    let html = '', bi = 0;
    const B = busyMs.length, h0 = new Date(hour0).getHours();
    for (let i = 0; i < 24; i++) {
      let dots = '';
      for (let k = 0; k < 4; k++) {
        const t = hour0 + (i * 4 + k) * Q;
        while (bi < B && busyMs[bi][1] <= t) bi++;
        const iv = bi < B ? busyMs[bi] : null;
        const isBusy = iv && t < iv[1] && t + Q > iv[0];
        const inRange = mine && t >= mine[0] && t < mine[1];
        dots += isBusy ? inRange ? DARK : DOT : free && t < floor ? DOT : inRange ? MINE : FREE;
      }
      const h = (h0 + i) % 24;
      html += `<div class="hour"><div class="dots">${dots}</div><time>${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}</time></div>`;
    }
    return html;
  }
  // Write the strip into every element passed (the card and the page each carry a `[data-strip]`).
  const drawStrip = (els, opts) => { const html = renderStripHTML(opts); els.forEach(e => e.innerHTML = html); };

  return { clock, fmt, pageDate, atDate, hm, renderStripHTML, drawStrip };
})();
