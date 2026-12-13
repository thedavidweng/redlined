// Unit tests for modo/_shared/data.js and modo/mock/strip.js: run with `node modo/mock/data.test.mjs` from the repo root.
// Both are classic file:// scripts, so the test shims their browser globals and evals them.
import fs from 'fs';
import vm from 'vm';
import assert from 'assert';

globalThis.IosDevices = { 'iphone-16e': { width: 390, height: 844 } };
globalThis.location = { search: '' };
vm.runInThisContext(fs.readFileSync(new URL('../_shared/data.js', import.meta.url), 'utf8'));
vm.runInThisContext(fs.readFileSync(new URL('strip.js', import.meta.url), 'utf8'));
const D = globalThis.ModoData, S = globalThis.ModoStrip;
const Q = 9e5;

// A fixed reference clock: 14:49 on some day, minutes inside the hour so floorHour/floorQuarter differ.
const now = new Date(); now.setHours(14, 49, 30, 0);
const hour0 = +new Date(now).setMinutes(0, 0, 0);
const floorQ = Math.floor(+now / Q) * Q;

// availability: ordered [Date, Date] pairs anchored to the hour, static per pin (memoized busy offsets).
for (const n of [0, 1, 7, 19]) {
  const iv = D.availability(n, now);
  assert.ok(iv.length >= 1 && iv.every(([a, b]) => a instanceof Date && b instanceof Date && a < b), 'Date pairs');
  assert.ok(iv.every(([a], i) => i === 0 || iv[i - 1][1] <= a), 'ordered, non-overlapping');
  assert.equal(+iv[0][0] - hour0, D.busy(n)[0][0] * Q, 'anchored to the hour');
  assert.equal(+D.availability(n, now)[0][0], +iv[0][0], 'stable across calls');
  const again = D.availability(n, new Date(+now + 36e5));
  assert.equal(+again[0][0] - +new Date(+now + 36e5).setMinutes(0, 0, 0), D.busy(n)[0][0] * Q, 're-anchors to a later hour');
}
assert.deepEqual(D.busy(0), [[274, 4000]], 'pin 0 busy offsets');
assert.strictEqual(D.busy(5), D.busy(5), 'busy offsets memoized');

// window: free range -> earliest/latest; busy or past range -> null.
{
  const pin = 1, iv = D.availability(pin, now);
  const gap0end = iv[0][0];  // first busy start: everything from the current quarter to here is free
  const start = new Date(Math.max(floorQ, hour0)), end = new Date(+start + 2 * Q);
  if (+end <= +gap0end) {
    const w = D.window(pin, start, end, now);
    assert.ok(w, 'free window exists');
    assert.equal(+w.earliest, Math.max(floorQ, hour0), 'earliest is the current quarter');
    assert.equal(+w.latest, +gap0end, 'latest is the next busy start');
  }
  const bs = iv[0][0];
  assert.equal(D.window(pin, bs, new Date(+bs + Q), now), null, 'busy range rejected');
  assert.equal(D.window(pin, new Date(floorQ - Q), new Date(floorQ), now), null, 'past range rejected');
  // Inside a long-enough gap the window tightens around surrounding busy intervals.
  const gap = [];
  for (let i = 0; i + 1 < iv.length; i++) gap.push([iv[i][1], iv[i + 1][0]]);
  const wide = gap.find(([a, b]) => b - a >= 4 * Q);
  if (wide) {
    const s = new Date(+wide[0] + Q), e = new Date(+s + Q);
    const w = D.window(pin, s, e, now);
    assert.equal(+w.earliest, +wide[0], 'earliest is the previous busy end');
    assert.equal(+w.latest, +wide[1], 'latest is the next busy start');
  }
}

// nextFree: first quarter-aligned free stretch, skipping busy intervals; null beyond the far horizon.
{
  const pin = 1, f = D.nextFree(pin, now, 2 * Q, now);
  assert.ok(f && f.start instanceof Date && +f.end - +f.start === 2 * Q, 'stretch shape');
  assert.equal(+f.start % Q, 0, 'quarter aligned');
  assert.ok(+f.start >= floorQ, 'never before the current quarter');
  assert.equal(D.window(pin, f.start, f.end, now) !== null, true, 'the stretch is actually free');
  const f2 = D.nextFree(pin, new Date(+f.start + Q), 2 * Q, now);
  assert.ok(+f2.start > +f.start, 'advances after `from`');
  assert.equal(D.nextFree(pin, now, 4000 * Q, now), null, 'never free that long');
  // `from` in the past clamps to the current quarter.
  const f3 = D.nextFree(pin, new Date(+now - 864e5), 2 * Q, now);
  assert.equal(+f3.start, +f.start, 'past `from` clamps');
}

// match: filter by class, seats-at-least and features-all.
{
  const all = D.match();
  assert.equal(all.length, D.cars.length, 'no filter matches everything');
  const suvs = D.match({ classes: ['SUV'] });
  assert.ok(suvs.length > 0 && suvs.length < all.length, 'SUV filter narrows');
  assert.ok(suvs.every(n => D.cars[n].class === 'SUV'), 'only SUVs');
  assert.deepEqual(D.match({ classes: ['VAN'] }), [], 'no VAN has a photo car (honest empty)');
  const hyb = D.match({ classes: ['SUV'], features: ['hybrid'] });
  assert.ok(hyb.every(n => D.cars[n].features.includes('hybrid')), 'feature conjunction');
  assert.ok(D.match({ seats: 5 }).length >= suvs.length, 'seats is at-least');
}

// frame: inverse of `at` — framing the coordinates of a screen point at that point returns the camera centre.
{
  const c = D.at([120, 300]);
  const f = D.frame(c, [120, 300]);
  assert.ok(Math.abs(f[0] - D.camera.center[0]) < 1e-5 && Math.abs(f[1] - D.camera.center[1]) < 1e-5, 'frame inverts at');
}

// renderStripHTML parity: the single-pass rolling-index renderer must produce byte-identical output to the original nested-loop logic.
{
  const DOT = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M2.2 7.8 7.8 2.2" stroke="currentColor" stroke-width="1.6"/></svg>';
  const ring = c => `<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="5" fill="${c}"/><circle cx="5" cy="5" r="4.4" fill="#fff"/><circle cx="5" cy="5" r="3.4" fill="${c}"/></svg>`;
  const FREE = ring('#8fbdd7'), MINE = ring('#476470'), DARK = DOT.replace('<svg ', '<svg style="color:#434343" ');
  const reference = (busyIv, mine, free, HOUR0, FLOOR) => Array.from({ length: 24 }, (_, i) => {
    const dots = Array.from({ length: 4 }, (_, k) => {
      const t = HOUR0 + (i * 4 + k) * Q;
      const inRange = mine && t >= mine[0] && t < mine[1];
      return busyIv.some(([a, b]) => t < b && t + Q > a) ? inRange ? DARK : DOT : free && t < FLOOR ? DOT : inRange ? MINE : FREE;
    }).join('');
    const h = (new Date(HOUR0).getHours() + i) % 24;
    return `<div class="hour"><div class="dots">${dots}</div><time>${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}</time></div>`;
  }).join('');

  for (const pin of [0, 1, 5, 12, 19]) {
    for (const [mineMs, free] of [[null, false], [[hour0 + 8 * Q, hour0 + 20 * Q], true], [[hour0 + 8 * Q, hour0 + 20 * Q], false], [[hour0 + 300 * Q, hour0 + 330 * Q], true]]) {
      const busyIv = D.availability(pin, now).map(([a, b]) => [+a, +b]);
      const want = reference(busyIv, mineMs, free, hour0, floorQ);
      const got = S.renderStripHTML({ busyMs: D.busyMs(pin, hour0), mine: mineMs, free, hour0, floor: floorQ });
      assert.equal(got, want, `strip parity pin ${pin} mine=${mineMs} free=${free}`);
    }
  }
  // The DOM contract the patches parse: `.hour > .dots > svg` + `<time>`, busy dots carry circle[fill="none"].
  const html = S.renderStripHTML({ busyMs: D.busyMs(1, hour0), hour0, floor: floorQ });
  assert.equal((html.match(/class="hour"/g) || []).length, 24, '24 hour groups');
  assert.equal((html.match(/<svg/g) || []).length, 96, '96 dots');
  assert.ok(html.includes('fill="none"'), 'crossed dots keep fill=none');
  assert.equal((html.match(/<time>/g) || []).length, 24, '24 time labels');
}

console.log('data.test.mjs: all tests passed');
