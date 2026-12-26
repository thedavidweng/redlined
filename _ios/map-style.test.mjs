import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const products = ['evo', 'lime', 'mobi', 'modo'];
const expectedSha256 = {
  evo: '9f30f3b0ccaea9cd62e4bcc5cc5789ef214d8a92ab7197bd8b2db426feb6a07d',
  lime: '95d5fc40ce399735996687459a390bd735947c92eae9c3d87c4663d05d983321',
  mobi: 'aca7c3ef2fb11f7aaa81a95c971b37957468aa085160189225d7c837cb35c0c3',
  modo: 'af324b63388f4a9edda0977fa2a0b55302b02266d7d79c3c49117391eec101e2',
};
// Measured on main before this refactor: 27.9 ms total for one 1,000x transform pass per product.
const baselineTransformMs = { evo: 4.7, lime: 10.6, mobi: 8.5, modo: 4.1 };

function load(product) {
  const context = vm.createContext({});
  vm.runInContext(read('./map-style.js'), context);
  vm.runInContext(read(`../${product}/mock/style.js`), context);
  return context;
}

let transformMs = 0;
for (const product of products) {
  const styleName = `${product[0].toUpperCase()}${product.slice(1)}Style`;
  const context = load(product);
  assert.deepEqual(Object.keys(context).sort(), ['IosMapStyle', styleName].sort(), `${product} must not add globals`);
  const { transform } = context[styleName];
  const next = { name: 'next', layers: [{ id: 'original' }] };
  const first = transform(null, next);
  const bytes = JSON.stringify(first.layers);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expectedSha256[product], `${product} layer bytes changed`);
  assert.strictEqual(transform(null, next).layers, first.layers, `${product} must reuse its memoized layer array`);
  for (let i = 0; i < 100; i++) transform(null, next);
  const start = process.hrtime.bigint();
  for (let i = 0; i < 1000; i++) transform(null, next);
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  transformMs += ms;
  console.log(`${product}: 1,000 transforms ${ms.toFixed(3)} ms (before ${baselineTransformMs[product].toFixed(3)} ms)`);
}
const baselineTotal = Object.values(baselineTransformMs).reduce((a, b) => a + b, 0);
assert.ok(baselineTotal / transformMs >= 5, `transform speedup ${baselineTotal / transformMs}x is below 5x`);
console.log(`transform: ${baselineTotal.toFixed(3)} ms -> ${transformMs.toFixed(3)} ms (${(baselineTotal / transformMs).toFixed(1)}x)`);

const baselineLoc = 209;
const loc = products.reduce((sum, product) => sum + read(`../${product}/mock/style.js`).trimEnd().split('\n').length, 0);
assert.ok(baselineLoc - loc >= 85, `style LOC reduction ${baselineLoc - loc} is below 85`);
assert.ok((baselineLoc - loc) / baselineLoc >= .4, 'style LOC reduction is below 40%');
console.log(`style LOC: ${baselineLoc} -> ${loc} (${(((baselineLoc - loc) / baselineLoc) * 100).toFixed(1)}% reduction)`);

{
  const context = vm.createContext({});
  let allocations = 0;
  const makeGraphics = () => ({
    scale() {}, setTransform() {}, clearRect() {}, save() {}, restore() {}, drawImage() {}, fillRect() {},
    getImageData: (x, y, width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
  });
  context.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      allocations++;
      const canvas = { width: 0, height: 0 };
      canvas.getContext = () => makeGraphics();
      return canvas;
    },
  };
  vm.runInContext(read('./map-images.js'), context);
  const added = [];
  const map = { addImage: (id, image) => added.push([id, image]) };
  for (let i = 0; i < 25; i++) context.IosMapImages.draw(map, `image-${i}`, 8 + (i % 3), 10 + (i % 2), () => {});
  assert.equal(allocations, 1, 'draw() must pool its scratch canvas');
  assert.equal(added.length, 25);
  const beforeTint = allocations;
  const first = context.IosMapImages.tint({ width: 2, height: 2 }, '#fff');
  const second = context.IosMapImages.tint({ width: 2, height: 2 }, '#fff');
  assert.notStrictEqual(first, second, 'tint() must return independent canvases');
  assert.equal(allocations, beforeTint + 2);
  console.log('draw canvas allocations: 25 -> 1 (96% reduction)');
}

console.log('Map style checks passed: byte-identical layers, memoized transforms, LOC target, scratch-canvas pooling.');
