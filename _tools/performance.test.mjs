import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
function clock(extra = {}) {
  let now = 0, id = 0;
  const pending = new Map();
  const context = vm.createContext({
    ...extra, performance: { now: () => now },
    requestAnimationFrame: fn => { pending.set(++id, fn); return id; },
    cancelAnimationFrame: id => pending.delete(id), setTimeout: () => 0, clearTimeout() {},
  });
  return { context, step(ms) { now += ms; const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach(fn => fn(now)); }, pending };
}

export function sheetRun(source, intervals) {
  const events = {}, positions = [], commits = [];
  let writes = 0;
  const el = { style: { set transform(value) { positions.push(Number(value.match(/, ([^p]+)px/)[1])); writes++; } },
    classList: { add() {}, remove() {} }, addEventListener: (name, fn) => events[name] = fn, setPointerCapture() {} };
  const c = clock({ matchMedia: () => ({ matches: false }), ResizeObserver: class { observe() {} } });
  vm.runInContext(source, c.context);
  const sheet = c.context.IosSheet.create(el, { detents: { expanded: () => 0, collapsed: () => 400, hidden: () => 800 }, snaps: ['expanded', 'collapsed'] });
  sheet.snap('collapsed', false);
  events.pointerdown({ button: 0, pointerId: 1, clientX: 0, clientY: 400 });
  c.step(20);
  events.pointermove({ pointerId: 1, clientX: 0, clientY: 310 });
  c.step(20);
  events.pointermove({ pointerId: 1, clientX: 0, clientY: 250 });
  events.pointerup({ pointerId: 1 });
  const trajectory = [];
  for (let i = 0; c.pending.size && i < 1000; i++) {
    writes = 0; c.step(intervals[i % intervals.length]);
    commits.push(writes); trajectory.push(positions.at(-1));
  }
  assert.equal(c.pending.size, 0, 'spring must settle');
  assert.equal(sheet.state, 'expanded');
  assert.equal(positions.at(-1), 0);
  // A new snap cancels the old motion and must keep its exact endpoint.
  sheet.show('collapsed'); c.step(100); sheet.snap('expanded', false); c.step(100);
  assert.equal(c.pending.size, 0); assert.equal(positions.at(-1), 0);
  return { trajectory, commits };
}
for (const intervals of [[8.33], [16.67], [33.33], [64], [100], [8, 16, 33, 120]]) {
  const result = sheetRun(read('../_ios/sheet.js'), intervals);
  assert.ok(result.commits.every(n => n === 1), 'one spring DOM commit per animation frame');
}

// Scale changes must preserve camera motion and never use Map.resize(), which interrupts a drag.
const listeners = {}, mapEvents = {}, parent = { postMessage() {} }, window = {};
const c = clock({ devicePixelRatio: 3, IosDevice: { scale: () => 1 }, parent, window,
  addEventListener: (name, fn) => listeners[name] = fn });
vm.runInContext(read('../_ios/map-perf.js'), c.context);
let ratio = 3;
const map = { on: (name, fn) => (mapEvents[name] ??= []).push(fn), getPixelRatio: () => ratio,
  _resizeInternal: () => ratio = map._overridePixelRatio, triggerRepaint() {} };
c.context.IosMapPerf.attach(map);
const scale = (value, source = parent) => listeners.message({ source, data: { redlined: 'scale', scale: value } });
scale(.65); assert.ok(Math.abs(ratio - 1.95) < 1e-12);
const scaled = ratio;
for (const value of [0, -1, NaN, Infinity, '2']) { scale(value); assert.equal(ratio, scaled); }
scale(1, {}); assert.equal(ratio, scaled);
mapEvents.movestart.forEach(fn => fn({ originalEvent: {} }));
scale(.3); assert.ok(Math.abs(ratio - .9) < 1e-12);
scale(1); assert.equal(ratio, 2);
mapEvents.moveend.forEach(fn => fn()); scale(1); assert.equal(ratio, 3);
scale(.3); mapEvents.movestart.forEach(fn => fn({})); scale(1);
assert.equal(ratio, 2, 'enlarging a moving low-density map keeps the motion cap');
scale(.3); scale(1); c.step(16);
assert.equal(c.pending.size, 1, 'rapid resizes keep a single sampling loop');
scale(.3); c.step(16); assert.equal(c.pending.size, 0);
scale(1); assert.equal(ratio, 2);
assert.equal(c.pending.size, 1, 'enlarging restarts sampling after a low-density frame');

// The ring still follows changing geometry; only identical messages disappear.
const play = read('play.js'), messages = [];
let rect = { left: 10, top: 20, width: 100, height: 40 };
const target = { getBoundingClientRect: () => rect };
const r = clock({ sleep() {}, post: (type, data) => messages.push({ type, ...data }),
  document: { querySelectorAll: () => [target] }, innerWidth: 390, innerHeight: 844 });
vm.runInContext(`${play.slice(play.indexOf('  function director('), play.indexOf('  // ---- readiness'))}\nglobalThis.director = director;`, r.context);
const director = r.context.director([0, 0], [0, 844]);
director.ring(target, 'hl'); for (let i = 0; i < 60; i++) r.step(16.67);
assert.equal(messages.length, 1);
rect = { ...rect, top: 25 }; r.step(16.67); assert.equal(messages.length, 2);
director.ring(target, 'good'); assert.equal(messages.at(-1).tone, 'good');
director.ring(null, null); const count = messages.length; r.step(16.67);
assert.equal(messages.length, count); assert.equal(messages.at(-1).rect, null);
// IosSheet ease accuracy: positions during an animated snap must match cubic-bezier(.32, .72, 0, 1), solved independently by bisection.
function refEase(t) {
  const bez = (a, b, s) => 3 * a * s * (1 - s) ** 2 + 3 * b * (1 - s) * s * s + s ** 3;
  let lo = 0, hi = 1;
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (bez(.32, 0, mid) < t) lo = mid; else hi = mid; }
  return bez(.72, 1, (lo + hi) / 2);
}
{
  const positions = [];
  const el = { style: { set transform(value) { positions.push(Number(value.match(/, ([^p]+)px/)[1])); } },
    classList: { add() {}, remove() {} }, addEventListener() {}, setPointerCapture() {} };
  const c = clock({ matchMedia: () => ({ matches: false }), ResizeObserver: class { observe() {} } });
  vm.runInContext(read('../_ios/sheet.js'), c.context);
  const sheet = c.context.IosSheet.create(el, { detents: { expanded: () => 0, collapsed: () => 400, hidden: () => 800 }, snaps: ['expanded', 'collapsed'] });
  sheet.snap('expanded', false);
  positions.length = 0;
  sheet.snap('collapsed');  // animated: 0 -> 400 over 500 ms
  for (let ms = 50; ms <= 500; ms += 50) {
    c.step(50);
    assert.ok(Math.abs(positions.at(-1) - 400 * refEase(Math.min(1, ms / 500))) < .5, `ease off at ${ms} ms: ${positions.at(-1)}`);
  }
  assert.equal(positions.at(-1), 400);
}

// IosSheet rubber band: past the outermost snap the sheet moves at a quarter of the finger.
{
  const events = {}, positions = [];
  const el = { style: { set transform(value) { positions.push(Number(value.match(/, ([^p]+)px/)[1])); } },
    classList: { add() {}, remove() {} }, addEventListener: (name, fn) => events[name] = fn, setPointerCapture() {} };
  const c = clock({ matchMedia: () => ({ matches: false }), ResizeObserver: class { observe() {} } });
  vm.runInContext(read('../_ios/sheet.js'), c.context);
  const sheet = c.context.IosSheet.create(el, { detents: { expanded: () => 0, collapsed: () => 400, hidden: () => 800 }, snaps: ['expanded', 'collapsed'] });
  sheet.snap('collapsed', false);
  events.pointerdown({ button: 0, pointerId: 1, clientX: 0, clientY: 400 });
  events.pointermove({ pointerId: 1, clientX: 0, clientY: -100 });  // raw = -100: 100 pt past the top snap
  assert.equal(positions.at(-1), -25, 'band resists at .25 past the top snap');
  events.pointermove({ pointerId: 1, clientX: 0, clientY: 500 });  // raw = 500: 100 pt past the bottom snap
  assert.equal(positions.at(-1), 425, 'band resists at .25 past the bottom snap');
  events.pointermove({ pointerId: 1, clientX: 0, clientY: 300 });  // raw = 300: inside the snaps, no resistance
  assert.equal(positions.at(-1), 300);
  events.pointerup({ pointerId: 1 });
}

// IosMapStyle.mute: every pixel becomes the fixed-point luminance of its colour.
{
  const ctx = vm.createContext({});
  vm.runInContext(read('../_ios/map-style.js'), ctx);
  const src = [200, 100, 50, 255, 10, 20, 30, 128];
  let written = null;
  const map = { listImages: () => ['icon'], getImage: () => ({ data: { width: 2, height: 1, data: new Uint8ClampedArray(src) } }),
    updateImage: (id, img) => written = img };
  ctx.IosMapStyle.mute(map);
  for (let p = 0; p < 2; p++) {
    const i = p * 4, grey = (src[i] * 77 + src[i + 1] * 150 + src[i + 2] * 29) >> 8;
    assert.equal(written.data[i], grey); assert.equal(written.data[i + 1], grey); assert.equal(written.data[i + 2], grey);
    assert.equal(written.data[i + 3], src[i + 3], 'alpha untouched');
  }
}

// IosMapPerf: five slow frames step the pixel ratio down the ladder once the mean passes SLOW.
{
  const listeners2 = {}, mapEvents2 = {};
  const c2 = clock({ devicePixelRatio: 3, IosDevice: { scale: () => 1 }, parent: { postMessage() {} }, window: {},
    addEventListener: (name, fn) => listeners2[name] = fn });
  vm.runInContext(read('../_ios/map-perf.js'), c2.context);
  let ratio2 = 3;
  const map2 = { on: (name, fn) => (mapEvents2[name] ??= []).push(fn), getPixelRatio: () => ratio2,
    _resizeInternal: () => ratio2 = map2._overridePixelRatio, triggerRepaint() {} };
  c2.context.IosMapPerf.attach(map2);
  mapEvents2.movestart.forEach(fn => fn({ originalEvent: {} }));
  assert.equal(ratio2, 2);
  for (let i = 0; i < 3; i++) c2.step(16);  // skipped after the resize
  for (let i = 0; i < 5; i++) c2.step(20);  // mean 20 ms > SLOW 18: want = 2*sqrt(14/20) ~= 1.67 -> 1.5 fits
  assert.equal(ratio2, 1.5, 'running mean over WINDOW frames steps down once');
  for (let i = 0; i < 4; i++) c2.step(20);  // not yet WINDOW frames: no further step
  assert.equal(ratio2, 1.5, 'no step before the window fills');
}

console.log('Performance regression checks passed: spring, map scale, ring tracking, bezier, rubber band, mute, frame-mean stepping.');
