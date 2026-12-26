// Regression and benchmark tests for the Modo redline patches. Run from the repo root: node modo/mock/patches.test.mjs
// The patches are classic file:// scripts, so this shims just enough DOM to load and drive them in vm.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

process.env.TZ = 'America/Vancouver';  // the product's timezone, and the DST cases below

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = file => fs.readFileSync(file, 'utf8');
const lines = text => text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
const Q = 9e5, PER = 96, ROWS = 4, N = PER * ROWS;

class FakeText {
  constructor(text) { this.nodeType = 3; this.textContent = text; this.parentElement = null; }
}

function simpleMatches(el, selector) {
  if (el.nodeType !== 1) return false;
  let rest = selector;
  const tag = rest.match(/^[a-zA-Z][\w-]*/)?.[0];
  if (tag) { if (el.tagName !== tag.toLowerCase()) return false; rest = rest.slice(tag.length); }
  for (const m of rest.matchAll(/\.([\w-]+)/g)) if (!el.classList.contains(m[1])) return false;
  for (const m of rest.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
    const value = el.getAttribute(m[1]);
    if (value == null || m[2] != null && value !== m[2]) return false;
  }
  const stripped = rest.replace(/\.[\w-]+/g, '').replace(/\[[^\]]*\]/g, '');
  return !stripped;
}

function parseAttributes(el, source) {
  for (const m of source.matchAll(/([\w:-]+)(?:\s*=\s*"([^"]*)")?/g)) el.setAttribute(m[1], m[2] ?? '');
}

function parseHTML(document, html) {
  const fragment = document.createElement('fragment');
  const stack = [fragment];
  for (const token of html.match(/<\/?[a-zA-Z][^>]*>|[^<]+/g) ?? []) {
    if (token.startsWith('</')) { if (stack.length > 1) stack.pop(); continue; }
    if (!token.startsWith('<')) {
      if (token) fragmentAppend(stack.at(-1), new FakeText(token));
      continue;
    }
    const selfClosing = token.endsWith('/>');
    const tag = token.match(/^<([a-zA-Z][\w-]*)/)?.[1];
    if (!tag) continue;
    const el = document.createElement(tag);
    parseAttributes(el, token.slice(1 + tag.length, token.length - (selfClosing ? 2 : 1)));
    fragmentAppend(stack.at(-1), el);
    if (!selfClosing) stack.push(el);
  }
  return [...fragment.children];
}
function fragmentAppend(parent, node) {
  node.parentElement = parent;
  parent.children.push(node);
}

class FakeElement {
  constructor(tag, document) {
    this.nodeType = 1;
    this.tagName = tag.toLowerCase();
    this.ownerDocument = document;
    this.parentElement = null;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = {};
    this.hidden = false;
    this.offsetLeft = 0; this.offsetTop = 0; this.offsetWidth = 0; this.offsetHeight = 0;
    this._scrollLeft = 0; this.scrollTop = 0;
    this._className = '';
    const setClasses = fn => {
      const set = new Set(this._className.split(/\s+/).filter(Boolean));
      fn(set);
      this._className = [...set].join(' ');
    };
    this.classList = {
      add: (...names) => setClasses(set => names.forEach(name => set.add(name))),
      remove: (...names) => setClasses(set => names.forEach(name => set.delete(name))),
      contains: name => this._className.split(/\s+/).includes(name),
      toggle: (name, force) => {
        let on;
        setClasses(set => { on = force ?? !set.has(name); set[on ? 'add' : 'delete'](name); });
        return on;
      },
    };
  }
  get className() { return this._className; }
  set className(value) { this._className = String(value ?? ''); }
  get scrollLeft() { return this._scrollLeft; }
  set scrollLeft(value) { this._scrollLeft = Math.max(0, value); }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] ?? null; }
  get firstElementChild() { return this.children.find(n => n.nodeType === 1) ?? null; }
  get lastElementChild() { return this.children.findLast(n => n.nodeType === 1) ?? null; }
  get textContent() {
    return this.children.map(n => n.textContent).join('');
  }
  set textContent(value) {
    this.children.forEach(n => n.parentElement = null);
    this.children = value === '' ? [] : [new FakeText(String(value))];
    if (this.children[0]) this.children[0].parentElement = this;
  }
  get innerHTML() { return ''; }
  set innerHTML(html) {
    this.children.forEach(n => n.parentElement = null);
    this.children = [];
    parseHTML(this.ownerDocument, String(html)).forEach(n => fragmentAppend(this, n));
  }
  setAttribute(name, value) {
    if (name === 'class') this.className = value;
    else this.attributes.set(name, String(value));
    if (name === 'hidden') this.hidden = true;
  }
  getAttribute(name) { return name === 'class' ? this.className : this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); if (name === 'hidden') this.hidden = false; }
  append(...nodes) { nodes.forEach(n => fragmentAppend(this, n)); }
  remove() { this.parentElement?.children.splice(this.parentElement.children.indexOf(this), 1); this.parentElement = null; }
  before(node) {
    const p = this.parentElement, i = p ? p.children.indexOf(this) : -1;
    if (p && i >= 0) { node.parentElement = p; p.children.splice(i, 0, node); }
  }
  after(node) {
    const p = this.parentElement, i = p ? p.children.indexOf(this) : -1;
    if (p && i >= 0) { node.parentElement = p; p.children.splice(i + 1, 0, node); }
  }
  replaceWith(node) {
    const p = this.parentElement, i = p ? p.children.indexOf(this) : -1;
    if (!p || i < 0) return;
    this.parentElement = null; node.parentElement = p; p.children[i] = node;
  }
  insertAdjacentHTML(position, html) {
    if (position !== 'beforeend') throw new Error(`fake DOM only implements beforeend, not ${position}`);
    parseHTML(this.ownerDocument, html).forEach(n => fragmentAppend(this, n));
  }
  *descendants() {
    for (const child of this.children) {
      if (child.nodeType === 1) { yield child; yield* child.descendants(); }
    }
  }
  querySelectorAll(selector) {
    this.ownerDocument?.metrics.qsa.push({ el: this, selector });
    let current = [this];
    for (const part of selector.trim().split(/\s+/).filter(Boolean)) {
      const found = [];
      for (const base of current) for (const desc of base.descendants()) if (simpleMatches(desc, part) && !found.includes(desc)) found.push(desc);
      current = found;
    }
    return current;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  matches(selector) { return simpleMatches(this, selector); }
  closest(selector) { for (let el = this; el; el = el.parentElement) if (simpleMatches(el, selector)) return el; return null; }
  contains(node) { for (let el = node; el; el = el.parentElement) if (el === this) return true; return false; }
  getBoundingClientRect() {
    this.ownerDocument?.metrics.rects.push(this);
    const rect = this.rect ?? { left: this.offsetLeft, top: this.offsetTop, width: this.offsetWidth, height: this.offsetHeight };
    return { ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height };
  }
  addEventListener(type, fn) { (this.listeners.get(type) ?? this.listeners.set(type, []).get(type)).push(fn); }
  fire(type, event = {}) {
    const e = { target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...event };
    for (const fn of this.listeners.get(type) ?? []) { e.currentTarget = this; fn(e); }
    return e;
  }
  click() { this.fire('click'); }
  setPointerCapture() {}
  focus() {}
  animate() { return { finished: Promise.resolve() }; }
}

class FakeMutationObserver {
  constructor(fn) { this.fn = fn; }
  observe() {}
  takeRecords() { return []; }
}
class FakeResizeObserver {
  constructor(fn) { this.fn = fn; }
  observe() {}
}

function makeDocument() {
  const document = {
    metrics: { qsa: [], rects: [] },
    fonts: { ready: new Promise(() => {}) },
    createElement: tag => new FakeElement(tag, document),
  };
  document.head = document.createElement('head');
  return document;
}

function element(document, tag, className = '', text = '') {
  const el = document.createElement(tag);
  el.className = className;
  if (text) el.textContent = text;
  return el;
}

function buildRoot(document, data, stripper) {
  const root = element(document, 'div', 'app');
  root.innerHTML = `
    <div class="page"><div class="id"><p class="where" data-plate>${data.pins.features[0].properties.plate}</p></div>
      <div class="strip" data-strip></div><button class="full">View Full Availability</button>
      <div class="avail" hidden><span data-earliest></span><span data-latest></span></div>
      <dl class="rows"><div><dt>Return Type</dt><dd data-rtype>Set Return</dd></div><div><dt>Pick up at</dt><dd data-pickup></dd></div><div><dt>Return by</dt><dd data-retby></dd></div></dl>
    </div>
    <button class="when">Start Time</button><button class="when">End Time</button>
    <div class="psheet"><div class="pcol"><div class="pi"></div></div><div class="pcol"><div class="pi"></div></div><div class="pcol"><div class="pi"></div></div><div class="pcol"><div class="pi"></div></div><button class="psave">SAVE</button></div>`;
  const strip = root.querySelector('.page [data-strip]');
  const now = data.now(), hour0 = +new Date(now).setMinutes(0, 0, 0), floor = Math.floor(+now / Q) * Q;
  strip.innerHTML = stripper.renderStripHTML({ busyMs: data.busyMs(0, hour0), mine: [hour0 + Q, hour0 + 3 * Q], free: true, hour0, floor });
  strip.offsetWidth = 960; strip.rect = { left: 0, top: 0, width: 960, height: 30 };
  strip.querySelectorAll('.hour').forEach((hour, i) => {
    hour.offsetLeft = i * 40; hour.offsetTop = 0; hour.rect = { left: i * 40, top: 0, width: 40, height: 20 };
    hour.querySelectorAll('.dots svg').forEach((dot, k) => { dot.rect = { left: i * 40 + k * 10, top: 5, width: 10, height: 10 }; });
  });
  root.querySelector('[data-pickup]').textContent = 'Mon, 12 Oct 2026, 12:15 PM';
  root.querySelector('[data-retby]').textContent = 'Mon, 12 Oct 2026, 12:45 PM';
  root.querySelectorAll('.pi').forEach(pi => { pi.offsetHeight = 32; });
  return root;
}

function makeHarness() {
  const document = makeDocument();
  const context = vm.createContext({
    document, console, URLSearchParams, location: { search: '?now=2026-10-12T12:11' }, IosDevices: { 'iphone-16e': { width: 390, height: 844 } },
    MutationObserver: FakeMutationObserver, ResizeObserver: FakeResizeObserver,
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {},
  });
  vm.runInContext(read(path.join(rootDir, 'modo/_shared/data.js')), context);
  vm.runInContext(read(path.join(rootDir, 'modo/mock/strip.js')), context);
  const mockUrl = pathToFileURL(path.join(rootDir, 'modo/mock/index.html')).href;
  const append = document.head.append.bind(document.head);
  document.head.append = (...nodes) => {
    append(...nodes);
    for (const node of nodes) {
      if (node.tagName !== 'script' || !node.src) continue;
      queueMicrotask(() => {
        const file = fileURLToPath(new URL(node.src, mockUrl));
        vm.runInContext(read(file), context);
        node.onload?.();
      });
    }
  };
  const data = context.ModoData;
  const root = buildRoot(document, data, context.ModoStrip);
  return { context, document, root, data };
}

async function applyPatch(harness, file) {
  vm.runInContext(read(file), harness.context);
  const patch = harness.context.redlinePatch;
  assert.ok(patch?.apply, `${file} exposes redlinePatch.apply`);
  await patch.apply({ root: harness.root, map: null, data: harness.data });
  return patch;
}

function resetMetrics(document) {
  document.metrics.qsa.length = 0;
  document.metrics.rects.length = 0;
}

function bench(fn, iterations = 4000) {
  const times = [];
  let checksum = 0;
  for (let r = 0; r < 5; r++) {
    const t = performance.now();
    for (let i = 0; i < iterations; i++) checksum ^= fn()[i % N] ? 1 : 0;
    times.push((performance.now() - t) / iterations);
  }
  assert.equal(typeof checksum, 'number');  // keep the sweep results live: dead-code elimination must not erase the work being measured
  return Math.min(...times) * 1e3;  // µs per sweep
}

const file03 = path.join(rootDir, 'modo/03-feat-drag-booking/patch.js');
const file04 = path.join(rootDir, 'modo/04-feat-day-view/patch.js');
const src03 = read(file03), src04 = read(file04);

// 04 is at least 20% / 50 lines smaller than the 241-line baseline.
const loc04 = lines(src04);
assert.ok(loc04 <= 191, `04 LOC ${loc04} <= 191`);
assert.ok(241 - loc04 >= 50, `04 deleted ${241 - loc04} lines`);

// 03 exposes the shared engine; 04 consumes it instead of carrying verbatim copies.
{
  const harness = makeHarness();
  vm.runInContext(src03, harness.context);
  const shared = harness.context.redlinePatch.shared;
  assert.ok(shared, '03 exposes mine.shared');
  for (const key of ['MON', 'DAY', 'clock', 'pageDate', 'parse', 'clamp', 'readHour0', 'createCommitter']) assert.ok(key in shared, `shared.${key}`);
  const committerShared = shared.createCommitter({ whens: [], cols: [], save: null, toMs: q => q });
  assert.equal(typeof committerShared.setTime, 'function');
  assert.equal(typeof committerShared.commit, 'function');
  assert.ok(!/const MON\s*=/.test(src04) && !/function parse\(/.test(src04) && !/function setTime\(/.test(src04) && !/function commit\(/.test(src04), '04 has no copied helper/committer definitions');
  assert.ok(src04.includes('base.shared'), '04 consumes base.shared');
}

// The shared wheel committer preserves ordering and wheel deltas: a later end is committed first, hours/minutes wrap shortest-way, day rows move absolutely.
{
  const harness = makeHarness();
  vm.runInContext(src03, harness.context);
  const calls = [];
  const whens = [0, 1].map(which => ({ click: () => calls.push(['open', which]) }));
  const cols = Array.from({ length: 4 }, () => ({ scrollTop: 0, querySelector: () => ({ offsetHeight: 32 }) }));
  const save = { click: () => calls.push(['save']) };
  const hour0 = +new Date(2026, 9, 12, 12);
  const committer = harness.context.redlinePatch.shared.createCommitter({ whens, cols, save, toMs: q => hour0 + q * Q });
  committer.commit({ s: 1, e: 3, open: false }, 2, 6);
  assert.deepEqual(calls, [['open', 1], ['save'], ['open', 0], ['save']], 'end commits before a later-moving start ordering requires it');
  calls.length = 0; cols.forEach(c => c.scrollTop = 0);
  committer.setTime(0, new Date(hour0 + 3 * Q), new Date(hour0 + 6 * Q));
  assert.deepEqual(cols.map(c => c.scrollTop), [0, 32, -32, 0], 'hour/minute wheels move shortest-way in 32 px rows');
  calls.length = 0; cols.forEach(c => c.scrollTop = 0);
  committer.commit({ s: 1, e: 3, open: true }, 5, 53);
  assert.deepEqual(calls, [['open', 0], ['save']], 'open return commits only the start');
}

// Availability: exact 384-quarter parity with the old availability()+nested interval scan, with no Date-producing availability call in the numeric path.
{
  const harness = makeHarness();
  vm.runInContext(src04, harness.context);
  const sweepBusy = harness.context.redlinePatch.shared?.sweepBusy;
  assert.equal(typeof sweepBusy, 'function', '04 exposes its numeric sweep for regression benchmarking');
  const data = harness.data, now = data.now(), liveHour0 = +new Date(now).setMinutes(0, 0, 0);
  const checkParity = hour0 => {
    const day = new Date(hour0), starts = Array.from({ length: ROWS + 1 }, (_, r) => +new Date(day.getFullYear(), day.getMonth(), day.getDate() + r));
    const toMs = q => starts[Math.floor(q / PER)] + q % PER * Q;
    const reference = pin => {
      const iv = data.availability(pin, new Date(hour0));
      return Array.from({ length: N }, (_, q) => { const t = toMs(q); return iv.some(([a, b]) => t < b && t + Q > a); });
    };
    const numeric = pin => sweepBusy(data.busyMs(pin, hour0), toMs, N, Q);
    for (const pin of [0, 1, 5, 12, 19]) assert.deepEqual(Array.from(numeric(pin)), Array.from(reference(pin)), `384-quarter parity pin ${pin} at ${new Date(hour0)}`);
    return { reference, numeric, starts, toMs };
  };
  const { reference, numeric } = checkParity(liveHour0);
  const spring = checkParity(+new Date(2026, 2, 8, 12));  // spring-forward: a 23 h first row makes quarter time step backwards at the next midnight
  {
    const iv = [[spring.starts[1], spring.starts[1] + Q]];
    const want = Array.from({ length: N }, (_, q) => { const t = spring.toMs(q); return iv.some(([a, b]) => t < b && t + Q > a); });
    assert.deepEqual(Array.from(sweepBusy(iv, spring.toMs, N, Q)), want, 'DST row restart keeps exact parity');
  }
  checkParity(+new Date(2026, 10, 1, 12));  // fall-back: a 25 h row
  for (let i = 0; i < 1000; i++) { reference(1); numeric(1); }
  const before = bench(() => reference(1));
  const after = bench(() => numeric(1));
  assert.ok(after * 3 < before, `availability sweep ${before.toFixed(2)}us -> ${after.toFixed(2)}us is at least 3x`);
  console.log(`04 availability sweep: ${before.toFixed(2)}us -> ${after.toFixed(2)}us (${(before / after).toFixed(1)}x), 0 per-quarter Date allocations`);
}

// 03 + 04 stacking over the file:// seam: 02 builds .trip, 03 adds .drag-cap, then 04 adds .dv.
{
  const harness = makeHarness();
  await applyPatch(harness, file04);
  assert.ok(harness.root.querySelector('.trip'), '02 applied under 04');
  assert.ok(harness.root.querySelector('.trip-strip'), '03 found the 02 strip wrapper');
  assert.ok(harness.root.querySelector('.dv'), '04 built the day view');
  assert.ok(harness.root.querySelector('.drag-cap'), '03 built its booking capsule before 04');
}

// 03 drag: cached circle refs. A drag that snaps on every one of 500 pointer moves performs only measure()'s 96 circle queries,
// while snapping/clamping still write the same visible row dates as before.
{
  const harness = makeHarness();
  resetMetrics(harness.document);
  await applyPatch(harness, file03);
  const hit = harness.root.querySelector('.drag-hit'), pick = harness.root.querySelector('[data-pickup]');
  assert.ok(hit, '03 capsule exists');
  hit.fire('pointerdown', { button: 0, pointerId: 7, clientX: 15, clientY: 10 });
  hit.fire('pointermove', { pointerId: 7, clientX: 25, clientY: 10 });
  assert.equal(pick.textContent, 'Mon, 12 Oct 2026, 12:30 PM', 'drag snaps to the next quarter');
  hit.fire('pointermove', { pointerId: 7, clientX: -500, clientY: 10 });
  assert.equal(pick.textContent, 'Mon, 12 Oct 2026, 12:00 PM', 'drag clamps at the strip start');
  hit.fire('pointercancel', { pointerId: 7 });
  hit.fire('pointerdown', { button: 0, pointerId: 8, clientX: 15, clientY: 10 });
  for (let i = 0; i < 500; i++) hit.fire('pointermove', { pointerId: 8, clientX: 15 + (i % 2 ? 0 : 10), clientY: 10 });
  const circleQueries = harness.document.metrics.qsa.filter(q => q.selector === 'circle').length;
  hit.fire('pointercancel', { pointerId: 8 });
  console.log(`03 querySelectorAll('circle') per 500 drag snaps: 48,000 -> ${circleQueries}`);
  assert.equal(circleQueries, 96, 'measure() queries each dot once; the 500 snaps query none again');
}

// 04 drag: the four bar DOMRects are measured once on pointerdown and then reused across 500 moves.
{
  const harness = makeHarness();
  await applyPatch(harness, file04);
  const dv = harness.root.querySelector('.dv'), bars = [...harness.root.querySelectorAll('.dv-bar')], hit = harness.root.querySelector('.dv-hit');
  assert.equal(bars.length, 4);
  dv.offsetWidth = 260; dv.rect = { left: 0, top: 80, width: 260, height: 230 };
  harness.root.querySelector('.dv-tip').offsetWidth = 30;
  bars.forEach((bar, i) => { bar.offsetWidth = 240; bar.rect = { left: 20, top: 100 + i * 50, width: 240, height: 20 }; });
  resetMetrics(harness.document);
  dv.fire('pointerdown', { target: hit, button: 0, pointerId: 9, clientX: 22.5, clientY: 110 });
  for (let i = 0; i < 500; i++) dv.fire('pointermove', { pointerId: 9, clientX: 22.5 + (i % 2 ? 0 : 2.5), clientY: 110 });
  dv.fire('pointercancel', { pointerId: 9 });
  const barRects = harness.document.metrics.rects.filter(el => el.classList.contains('dv-bar')).length;
  console.log(`04 bar getBoundingClientRect() per 500 drag moves: 2,000 -> ${barRects}`);
  assert.equal(barRects, 4);
}

// Lookup optimizations are structural and data-backed: exact station+plate keys use NUL, 05 keeps its station fallback, 06 pre-groups members once.
{
  const src05 = read(path.join(rootDir, 'modo/05-feat-walk-and-directions/patch.js'));
  const src06 = read(path.join(rootDir, 'modo/06-ux-filter-live-count/patch.js'));
  const src07 = read(path.join(rootDir, 'modo/07-feat-filter-from-chips/patch.js'));
  for (const [name, src] of [['05', src05], ['07', src07]]) {
    assert.ok(src.includes("`${station}\\0${plate}`") || src.includes('station + \'\\0\' + plate'), `${name} uses station+NUL+plate keys`);
    assert.ok(src.includes('new Map(data.pins.features.map'), `${name} prebuilds the pin Map`);
    assert.ok(!/data\.pins\.features\.find\(/.test(src), `${name} has no linear selected() pin lookup`);
  }
  assert.ok(src05.includes('atStation.get'), '05 keeps the station-only fallback without scanning');
  assert.ok(src06.includes('byGroup') && src06.includes('data.pins.features'), '06 pre-groups pins by cluster group');
  assert.ok(!src06.includes('data.pins.features.filter(f => f.properties.group === k'), '06 does not rescan every pin for each cluster');
}

console.log('patches.test.mjs: all tests passed');
