import assert from 'node:assert/strict';
import { test } from 'node:test';
import { transformLayers, verticalScale } from '../src/layer-transforms.ts';

test('scales and rotates selected layers around the same physical center', () => {
  const first = { id: 'first', x: 30, y: 50, scale: 100, rotation: 0 };
  const second = { id: 'second', x: 70, y: 50, scale: 50, rotation: 15 };
  const locked = { id: 'locked', x: 10, y: 10, scale: 80, rotation: 0, locked: true };
  const layers = [first, second, locked];
  const result = transformLayers(layers, ['first', 'second', 'locked'], { scale: 1.5, degrees: 90 }, { width: 800, height: 1000 });
  assert.deepEqual(result[0], { ...first, x: 50, y: 26, scale: 150, rotation: 90 });
  assert.deepEqual(result[1], { ...second, x: 50, y: 74, scale: 75, rotation: 105 });
  assert.equal(result[2], locked);
  assert.deepEqual(layers, [first, second, locked]);
});

test('uses a common scale limit so grouped layers retain their relative sizes', () => {
  const result = transformLayers([
    { id: 'large', x: 40, y: 50, scale: 200, rotation: 0 },
    { id: 'small', x: 60, y: 50, scale: 50, rotation: 0 }
  ], ['large', 'small'], { scale: 3 }, { width: 800, height: 1000 });
  assert.deepEqual(result.map(layer => layer.scale), [300, 75]);
});

test('stretches width and height independently and preserves those proportions in uniform scaling', () => {
  const bounds = { width: 720, height: 1080 };
  const layer = { id: 'layer', x: 50, y: 50, scale: 100, rotation: 0 };
  const [free] = transformLayers([layer], ['layer'], { scaleX: 1.5, scaleY: 0.5 }, bounds);
  assert.equal(free.scale, 150);
  assert.equal(verticalScale(free), 50);
  const [constrained] = transformLayers([free], ['layer'], { scale: 1.5 }, bounds);
  assert.equal(constrained.scale, 225);
  assert.equal(verticalScale(constrained), 75);
});
