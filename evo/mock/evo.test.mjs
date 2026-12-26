// Algorithmic regression checks and benchmarks for the Evo mock and redlines. Classic browser scripts are evaluated in vm contexts with a small DOM/map harness.
// Run from the repo root: node evo/mock/evo.test.mjs. `--measure` prints the same measurements without asserting the optimized targets, for before/after comparisons.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import vm from 'node:vm';

const measureOnly = process.argv.includes('--measure');
const read = (url, env) => readFileSync(env && process.env[env] ? process.env[env] : url, 'utf8');
const appSource = read(new URL('app.js', import.meta.url), 'EVO_APP_JS');
const markersSource = read(new URL('markers.js', import.meta.url), 'EVO_MARKERS_JS');
const walkPatchSource = read(new URL('../01-feat-walk-route/patch.js', import.meta.url), 'EVO_WALK_PATCH_JS');
const parkingPatchSource = read(new URL('../02-feat-find-parking/patch.js', import.meta.url), 'EVO_PARKING_PATCH_JS');
const levelsPatchSource = read(new URL('../03-feat-parking-levels/patch.js', import.meta.url), 'EVO_LEVELS_PATCH_JS');
const vehiclesSource = read(new URL('../_shared/vehicles.js', import.meta.url));
const stateSource = read(new URL('../../_ios/state.js', import.meta.url));

class FakeClassList {
  constructor() { this.values = new Set(); }
  add(...names) { for (const name of names) this.values.add(name); }
  remove(...names) { for (const name of names) this.values.delete(name); }
  contains(name) { return this.values.has(name); }
  toggle(name, force) {
    const on = force ?? !this.values.has(name);
    if (on) this.values.add(name); else this.values.delete(name);
    return on;
  }
}

class FakeElement {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.attributes = {};
    this.style = { setProperty: (name, value) => { this.style[name] = value; } };
    this.classList = new FakeClassList();
    this.className = '';
    this.listeners = {};
    this.selectors = new Map();
    this.textContent = '';
    this.innerHTML = '';
    this.hidden = false;
    this.disabled = false;
    this.tabIndex = -1;
    this.offsetHeight = 0;
    this.clientHeight = 0;
    this.queryCount = 0;
  }
  append(...nodes) {
    for (const node of nodes) {
      if (typeof node === 'string') this.textContent += node;
      else this.appendChild(node);
    }
  }
  appendChild(node) {
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  before() {}
  replaceChildren(...nodes) { this.children = []; this.textContent = ''; this.append(...nodes); }
  insertAdjacentHTML() {}
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name]; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(name, fn) { (this.listeners[name] ??= []).push(fn); }
  removeEventListener() {}
  fire(name, event = {}) { for (const fn of (this.listeners[name] ?? []).slice()) fn.call(this, event); }
  focus() {}
  contains() { return true; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  querySelector(selector) {
    if (!this.selectors.has(selector)) this.selectors.set(selector, new FakeElement());
    return this.selectors.get(selector);
  }
  querySelectorAll(selector) {
    this.queryCount++;
    if (selector.includes(',')) return selector.split(',').flatMap(part => this.querySelectorAll(part.trim()));
    return [this.querySelector(selector)];
  }
}

class FakeDocument {
  constructor() {
    this.head = new FakeElement('head');
    this.body = new FakeElement('body');
    this.app = new FakeElement('div');
    this.device = new FakeElement('div');
    this.created = [];
  }
  createElement(tag) {
    const el = new FakeElement(tag);
    this.created.push(el);
    return el;
  }
  querySelector(selector) {
    if (selector === '#app') return this.app;
    if (selector === '.ios-device') return this.device;
    return null;
  }
}

class FakeMap {
  constructor(options = {}) {
    this.options = options;
    this.events = {};
    this.hits = [];
    this.queryCount = 0;
    this.projectCount = 0;
    this.center = options.center ?? [0, 0];
    this.zoom = options.zoom ?? 0;
    this.container = new FakeElement('div');
    this.canvas = new FakeElement('canvas');
    this.cursorWrites = 0;
    let cursor = '';
    Object.defineProperty(this.canvas.style, 'cursor', {
      get: () => cursor,
      set: value => { cursor = value; this.cursorWrites++; },
    });
    this.images = new Map();
    this.sources = new Map();
    this.layers = [];
    this.cameraForBoundsCount = 0;
  }
  on(name, fn) { (this.events[name] ??= []).push(fn); }
  fire(name, event = {}) { for (const fn of (this.events[name] ?? []).slice()) fn(event); }
  setStyle() {}
  getCenter() { return { toArray: () => [...this.center] }; }
  getZoom() { return this.zoom; }
  flyTo(options) { this.lastFlight = options; }
  easeTo(options) { this.lastEase = options; }
  cameraForBounds() { this.cameraForBoundsCount++; return { center: [0, 0], zoom: 15 }; }
  queryRenderedFeatures() { this.queryCount++; return this.hits; }
  project(coordinates) { this.projectCount++; return { x: coordinates[0], y: coordinates[1] }; }
  getCanvas() { return this.canvas; }
  getContainer() { return this.container; }
  addImage(id, image) { this.images.set(id, image); }
  addSource(id, source) { this.sources.set(id, { ...source, setData(data) { this.data = data; } }); }
  getSource(id) {
    if (!this.sources.has(id)) this.addSource(id, {});
    return this.sources.get(id);
  }
  addLayer(layer) { this.layers.push(layer); }
  setPaintProperty() {}
  setLayoutProperty() {}
  setFilter() {}
  setFeatureState() {}
}

function makeContext({ search = '', hover = true, reduced = true } = {}) {
  const document = new FakeDocument();
  const frames = new Map();
  const listeners = {};
  let frameId = 0;
  const globals = {
    document,
    location: { search },
    URLSearchParams,
    console,
    performance,
    Path2D: class { constructor(path) { this.path = path; } },
    ResizeObserver: class { observe() {} },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe() {}
      takeRecords() { return []; }
    },
    matchMedia: query => ({ matches: query === '(hover: hover)' ? hover : query === '(prefers-reduced-motion: reduce)' ? reduced : false }),
    requestAnimationFrame: fn => { frames.set(++frameId, fn); return frameId; },
    cancelAnimationFrame: id => frames.delete(id),
    addEventListener: (name, fn) => (listeners[name] ??= []).push(fn),
    removeEventListener() {},
    window: { open() {} },
  };
  const context = vm.createContext(globals);
  const stepFrame = (now = performance.now()) => {
    const callbacks = [...frames.values()];
    frames.clear();
    for (const fn of callbacks) fn(now);
  };
  return { context, document, listeners, stepFrame, frames };
}

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

function makeBounds() {
  const stats = { constructed: 0, extended: 0 };
  class LngLatBounds {
    constructor(sw, ne) {
      stats.constructed++;
      this.sw = [...sw];
      this.ne = [...ne];
    }
    extend(coordinates) {
      stats.extended++;
      this.sw = [Math.min(this.sw[0], coordinates[0]), Math.min(this.sw[1], coordinates[1])];
      this.ne = [Math.max(this.ne[0], coordinates[0]), Math.max(this.ne[1], coordinates[1])];
      return this;
    }
  }
  return { LngLatBounds, stats };
}

function loadEvoData(context) {
  context.IosDevices = { 'iphone-16e': { width: 390, height: 844 } };
  vm.runInContext(vehiclesSource, context);
  return context.EvoData;
}

async function loadApp(search = '') {
  const rig = makeContext({ search, hover: true, reduced: true });
  const { context, document } = rig;
  loadEvoData(context);
  vm.runInContext(stateSource, context);
  context.IosDevice = { mount() {}, credit() {}, scale: () => 1 };
  context.IosMapPerf = { options: options => options, attach() {} };
  context.IosMapStyle = { BRIGHT: 'bright' };
  context.EvoStyle = { transform: style => style };
  context.IosSheet = { create: () => ({ show() {}, hide() {}, snap() {} }) };
  context.EvoMarkers = { add: async () => ({ select() {}, clear() {}, selectParking() {}, clearParking() {} }) };
  const bounds = makeBounds();
  let map = null;
  context.maplibregl = {
    LngLatBounds: bounds.LngLatBounds,
    Map: class extends FakeMap {
      constructor(options) {
        super(options);
        map = this;
      }
    },
  };
  vm.runInContext(appSource, context);
  map.fire('load');
  await flush();
  return { ...rig, map, app: document.app, data: context.EvoData };
}

const featureHit = (layer, n, x, y) => ({
  type: 'Feature',
  layer: { id: layer },
  properties: { n },
  geometry: { type: 'Point', coordinates: [x, y] },
});

async function measureFillQueries() {
  const run = await loadApp();
  run.app.queryCount = 0;
  for (let i = 0; i < 1000; i++) {
    const car = i % 2 === 0;
    run.map.hits = [featureHit(car ? 'evo-cars' : 'evo-parking', 0, 100, 120)];
    run.map.fire('click', { point: { x: 100, y: 100 } });
  }
  return run.app.queryCount;
}

async function measureProjectCalls() {
  const run = await loadApp();
  const order = [7, 16, 2, 19, 5, 11, 0, 13, 4, 17, 1, 9, 15, 3, 18, 6, 12, 8, 14, 10];
  run.map.hits = order.map((distance, i) => featureHit('evo-cars', i, 101 + distance, 120));
  run.map.projectCount = 0;
  run.map.fire('click', { point: { x: 100, y: 100 } });
  return run.map.projectCount;
}

async function checkNearestTie() {
  const run = await loadApp();
  const plate = run.app.querySelector('[data-plate]');
  const first = featureHit('evo-cars', 0, 95, 120), second = featureHit('evo-cars', 1, 105, 120);
  run.map.hits = [first, second];
  run.map.fire('click', { point: { x: 100, y: 100 } });
  assert.equal(plate.textContent, run.data.vehicles.features[0].properties.plate, 'first equal-distance hit wins');
  run.map.hits = [second, first];
  run.map.fire('click', { point: { x: 100, y: 100 } });
  assert.equal(plate.textContent, run.data.vehicles.features[1].properties.plate, 'tie order is stable when reversed');
}

async function measureHoverCoalescing() {
  const run = await loadApp();
  const hit = featureHit('evo-cars', 0, 100, 120);
  const move = x => run.map.fire('mousemove', { point: { x, y: 100 } });
  run.map.hits = [hit];
  run.map.queryCount = 0;
  for (let i = 0; i < 5; i++) move(90 + i);
  const immediateQueries = run.map.queryCount;
  run.stepFrame();
  const firstFrameQueries = run.map.queryCount;
  const firstWrites = run.map.cursorWrites;
  move(120);
  run.stepFrame();
  const sameStateQueries = run.map.queryCount;
  const sameStateWrites = run.map.cursorWrites;
  run.map.hits = [];
  move(130);
  run.stepFrame();
  return { immediateQueries, firstFrameQueries, firstWrites, sameStateQueries, sameStateWrites, finalQueries: run.map.queryCount, finalWrites: run.map.cursorWrites };
}

function canvasRecorder() {
  const calls = [];
  const target = {};
  const ctx = new Proxy(target, {
    get: (object, property) => {
      if (property in object) return object[property];
      return (...args) => calls.push({ op: property, args, fill: object.fillStyle, stroke: object.strokeStyle, lineWidth: object.lineWidth });
    },
    set: (object, property, value) => {
      object[property] = value;
      return true;
    },
  });
  return { ctx, calls };
}

async function checkMarkers() {
  const rig = makeContext();
  const { context } = rig;
  const data = loadEvoData(context);
  const paintings = new Map();
  context.IosMapImages = {
    draw: (map, id, w, h, paint) => {
      const canvas = canvasRecorder();
      paint(canvas.ctx);
      paintings.set(id, canvas.calls);
      map.addImage(id, { width: w, height: h });
    },
  };
  vm.runInContext(markersSource, context);
  assert.equal(typeof context.EvoMarkers?.add, 'function', 'EvoMarkers global preserved');
  const map = new FakeMap();
  await context.EvoMarkers.add(map, data);
  const plain = paintings.get('evo-parking'), selected = paintings.get('evo-parking-selected');
  assert.ok(plain?.some(call => call.op === 'fill' && call.fill === '#c9ecf8'), 'plain parking sign keeps pale cyan fill');
  assert.ok(plain?.some(call => call.op === 'fillRect' && call.fill === '#000'), 'plain parking sign keeps black stem');
  assert.ok(plain?.some(call => call.op === 'fillText' && call.fill === '#fff' && call.args[0] === 'P'), 'plain parking sign keeps white P');
  assert.ok(plain?.some(call => call.op === 'stroke' && call.stroke === '#000'), 'plain parking sign keeps black car');
  assert.ok(selected?.some(call => call.op === 'fill' && call.fill === '#000'), 'selected parking sign keeps black fill');
  assert.ok(selected?.some(call => call.op === 'fillRect' && call.fill === '#00b5e6'), 'selected parking sign keeps cyan stem');
  assert.ok(selected?.some(call => call.op === 'fillText' && call.fill === '#000' && call.args[0] === 'P'), 'selected parking sign keeps black P');
  assert.ok(selected?.some(call => call.op === 'stroke' && call.stroke === '#00b5e6'), 'selected parking sign keeps cyan car');
}

async function measureWalkPatch() {
  const rig = makeContext({ reduced: true, hover: false });
  const { context } = rig;
  const data = loadEvoData(context);
  const bounds = makeBounds();
  context.maplibregl = { LngLatBounds: bounds.LngLatBounds };
  context.IosDevice = { scale: () => 1 };
  context.EvoRoutes = [{ distance: 1000, duration: 600, coordinates: [[0, 0], [1, 1], [2, 1]] }];
  vm.runInContext(walkPatchSource, context);
  const root = new FakeElement();
  root.dataset.kind = 'car';
  root.classList.add('is-selected');
  root.querySelector('[data-plate]').textContent = data.vehicles.features[0].properties.plate;
  const features = data.vehicles.features;
  let findIndexCalls = 0;
  features.findIndex = function findIndex(...args) {
    findIndexCalls++;
    return Array.prototype.findIndex.apply(this, args);
  };
  const map = new FakeMap();
  await context.redlinePatch.apply({ root, map, data });
  const extendsAfterApply = bounds.stats.extended;
  root.querySelector('.pane-car .walk').fire('click');
  return { findIndexCalls, extendsAfterApply, finalExtends: bounds.stats.extended, routePoints: context.EvoRoutes[0].coordinates.length };
}

function parkingFixture(meterCount = 10000) {
  const lotCount = 20;
  const features = Array.from({ length: lotCount }, (_, n) => ({
    type: 'Feature',
    properties: { n, name: `Lot ${n}: 1 Reserved Spots`, hours: n % 3 === 0 ? 'Open 6am–11pm' : 'Open 24/7' },
    geometry: { type: 'Point', coordinates: [n, n] },
  }));
  const routes = { lots: {}, meters: {} };
  for (const feature of features) {
    const n = feature.properties.n;
    routes.lots[n] = { distance: 1000 + n, duration: 500 + n, coordinates: [[0, 0], [n, n]] };
  }
  const meters = Array.from({ length: meterCount }, (_, i) => [1000 + i, 100, `M${i}`, `Area ${i}`]);
  for (const [lng, lat, id, area] of meters) {
    const i = Number(id.slice(1));
    routes.meters[id] = { distance: 2000 + i, duration: 1000 + i, coordinates: [[0, 0], [lng, lat]], name: `Street ${i}`, area };
  }
  const data = { SELECTED_ZOOM: 16, parking: { type: 'FeatureCollection', features } };
  const linear = [
    ...features.map(feature => ({ lot: feature.properties.n, coordinates: feature.geometry.coordinates })),
    ...meters.map(([lng, lat, id]) => ({ meter: id, coordinates: [lng, lat] })),
  ];
  return { data, meters, routes, linear, lastId: meters.at(-1)[2] };
}

async function measureParkingPatch() {
  const rig = makeContext({ search: '?now=2026-01-01T12:00:00', hover: true, reduced: true });
  const { context } = rig;
  const fixture = parkingFixture();
  context.EvoMeters = { meters: fixture.meters };
  context.EvoParkingRoutes = fixture.routes;
  const bounds = makeBounds();
  context.maplibregl = { LngLatBounds: bounds.LngLatBounds };
  context.IosDevice = { scale: () => 1 };
  vm.runInContext(parkingPatchSource, context);
  const root = new FakeElement();
  root.dataset.kind = 'trip';
  const map = new FakeMap();
  await context.redlinePatch.apply({ root, map, data: fixture.data });
  const pill = root.children[0], bar = root.children[1];
  assert.ok(pill, 'find-parking pill rendered');
  pill.fire('click');
  assert.ok(root.classList.contains('ef-on'), 'parking mode entered');

  const targetHit = { layer: { id: 'ef-meters' }, properties: { id: fixture.lastId }, geometry: { type: 'Point', coordinates: [100, 100] } };
  map.hits = [targetHit];
  const clickEvent = { target: {}, clientX: 100, clientY: 100, stopPropagation() {} };
  const click = () => root.fire('click', clickEvent);
  const hover = () => map.fire('mousemove', { point: { x: 100, y: 100 } });
  click();
  assert.equal(bar.querySelector('.ef-name').textContent, `Pay meter · Street ${fixture.lastId.slice(1)}`, 'meter lookup picks the hit meter');

  const ContextArray = vm.runInContext('Array', context);
  const originalFind = ContextArray.prototype.find, originalSome = ContextArray.prototype.some;
  const scans = { findOps: 0, someOps: 0 };
  const candidateArray = value => Array.isArray(value) && value.length > 100 && value[0]?.key && value[0]?.route;
  ContextArray.prototype.find = function find(callback, thisArg) {
    if (candidateArray(this)) scans.findOps += this.length;
    return originalFind.call(this, callback, thisArg);
  };
  ContextArray.prototype.some = function some(callback, thisArg) {
    if (candidateArray(this)) scans.someOps += this.length;
    return originalSome.call(this, callback, thisArg);
  };
  try {
    click();
    hover();
  } finally {
    ContextArray.prototype.find = originalFind;
    ContextArray.prototype.some = originalSome;
  }

  const timePerCall = (fn, iterations = 1000, rounds = 4) => {
    const samples = [];
    for (let round = 0; round < rounds; round++) {
      const start = performance.now();
      for (let i = 0; i < iterations; i++) fn();
      samples.push((performance.now() - start) / iterations);
    }
    return Math.min(...samples) * 1000;  // microseconds per call
  };
  for (let i = 0; i < 100; i++) { click(); hover(); }
  const clickMicros = timePerCall(click);
  const hoverMicros = timePerCall(hover);
  const hits = [targetHit];
  const linearClick = () => {
    let best = null, away = 1e9;
    for (const hit of hits) {
      const place = fixture.linear.find(place => hit.layer.id === 'ef-meters' ? place.meter === hit.properties.id : place.lot === hit.properties.n);
      if (!place) continue;
      const p = map.project(place.coordinates), d = Math.hypot(p.x - 100, p.y - (place.lot != null ? 20 : 0) - 100);
      if (d < away) { best = place; away = d; }
    }
    return best;
  };
  const linearHover = () => hits.some(hit => fixture.linear.some(place => hit.layer.id === 'ef-meters' ? place.meter === hit.properties.id : place.lot === hit.properties.n));
  for (let i = 0; i < 20; i++) { linearClick(); linearHover(); }
  const linearClickMicros = timePerCall(linearClick);
  const linearHoverMicros = timePerCall(linearHover);
  return { scans, clickMicros, hoverMicros, linearClickMicros, linearHoverMicros, clickSpeedup: linearClickMicros / clickMicros, hoverSpeedup: linearHoverMicros / hoverMicros, candidates: fixture.linear.length };
}

async function measureLevelsPatch() {
  const rig = makeContext();
  const { context, document } = rig;
  const data = loadEvoData(context);
  context.IosMapImages = { draw: (map, id, w, h, paint) => paint(canvasRecorder().ctx) };
  vm.runInContext(levelsPatchSource, context);
  const root = new FakeElement();
  const first = data.parking.features[0].properties;
  root.querySelector('.pane-parking [data-pname]').textContent = first.name;
  const features = data.parking.features;
  let findCalls = 0;
  features.find = function find(...args) {
    findCalls++;
    return Array.prototype.find.apply(this, args);
  };
  const map = new FakeMap();
  await context.redlinePatch.apply({ root, map, data });
  const pills = document.created.filter(el => el.className === 'ep-level');
  return { findCalls, pillCount: pills.length, pillText: pills[0]?.textContent ?? '' };
}

const fillQueries = await measureFillQueries();
console.log(`fill querySelectorAll per 1,000 mixed card fills: ${fillQueries}`);
if (!measureOnly) assert.equal(fillQueries, 0, 'card fills use cached data-* element lists');

const projectCalls = await measureProjectCalls();
console.log(`map.project calls per 20-hit click: ${projectCalls}`);
if (!measureOnly) assert.equal(projectCalls, 20, 'click hit-testing projects each hit exactly once');
await checkNearestTie();

const hover = await measureHoverCoalescing();
console.log(`mousemove queries immediate/frame/final: ${hover.immediateQueries}/${hover.firstFrameQueries}/${hover.finalQueries}; cursor writes same-state/final: ${hover.sameStateWrites}/${hover.finalWrites}`);
if (!measureOnly) {
  assert.equal(hover.immediateQueries, 0, 'mousemove is coalesced behind requestAnimationFrame');
  assert.equal(hover.firstFrameQueries, 1, 'one hit query for a burst of mousemove events');
  assert.equal(hover.firstWrites, 1, 'cursor written when hover state appears');
  assert.equal(hover.sameStateQueries, 2, 'next frame probes the moved point');
  assert.equal(hover.sameStateWrites, 1, 'unchanged hover state does not rewrite cursor');
  assert.equal(hover.finalQueries, 3, 'empty hover probes once more');
  assert.equal(hover.finalWrites, 2, 'cursor written again only when hover state disappears');
}
await checkMarkers();

const walk = await measureWalkPatch();
console.log(`01 findIndex calls / bounds extends after preview: ${walk.findIndexCalls} / ${walk.finalExtends} (${walk.routePoints} route points)`);
if (!measureOnly) {
  assert.equal(walk.findIndexCalls, 0, '01 uses the plate Map rather than scanning vehicles');
  assert.equal(walk.extendsAfterApply, walk.routePoints, '01 computes route bounds once');
  assert.equal(walk.finalExtends, walk.extendsAfterApply, '01 reuses memoized route bounds in the preview');
}

const parking = await measureParkingPatch();
console.log(`02 scan ops find/some: ${parking.scans.findOps}/${parking.scans.someOps}`);
console.log(`02 click latency: ${parking.clickMicros.toFixed(3)}us vs linear ${parking.linearClickMicros.toFixed(3)}us (${parking.clickSpeedup.toFixed(1)}x, ${parking.candidates} candidates)`);
console.log(`02 hover latency: ${parking.hoverMicros.toFixed(3)}us vs linear ${parking.linearHoverMicros.toFixed(3)}us (${parking.hoverSpeedup.toFixed(1)}x, ${parking.candidates} candidates)`);
if (!measureOnly) {
  assert.equal(parking.scans.findOps, 0, '02 click lookup uses Maps rather than scanning candidates');
  assert.equal(parking.scans.someOps, 0, '02 hover lookup uses Maps rather than scanning candidates');
  assert.ok(parking.clickSpeedup >= 5, `02 click lookup speedup ${parking.clickSpeedup.toFixed(1)}x is below 5x`);
  assert.ok(parking.hoverSpeedup >= 5, `02 hover lookup speedup ${parking.hoverSpeedup.toFixed(1)}x is below 5x`);
}

const levels = await measureLevelsPatch();
console.log(`03 parking scan calls / level pills: ${levels.findCalls} / ${levels.pillCount}; first pill: ${levels.pillText}`);
if (!measureOnly) {
  assert.equal(levels.findCalls, 0, '03 uses the name Map rather than scanning parking features');
  assert.equal(levels.pillCount, 2, '03 renders compact and expanded level pills');
  assert.equal(levels.pillText, 'Underground · Level P1', '03 preserves the level pill text');
}

console.log('evo.test.mjs: Evo mock and redline performance checks passed.');
