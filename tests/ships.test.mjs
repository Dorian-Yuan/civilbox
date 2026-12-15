import test from 'node:test';
import assert from 'node:assert/strict';
import { SHIP_SPRITES, boatPixelForScale, drawBoatIcon } from '../src/render/ships.js';

test('海上船图标：运输船与商船像素点阵区分、可取国家色并随朝向翻转', () => {
  for (const kind of ['transport', 'merchant']) {
    const s = SHIP_SPRITES[kind];
    assert.ok(s, `应有 ${kind} 船型`);
    assert.equal(s.rows.length, 13);
    for (const row of s.rows) assert.equal(row.length, 16, `${kind} 每行应为 16 像素`);
    const pal = s.palette('#D9534F');
    for (const ch of new Set(s.rows.join('').replace(/\./g, ''))) {
      assert.ok(pal[ch], `${kind} 缺少色 ${ch}`);
    }
  }
  assert.notDeepEqual(SHIP_SPRITES.transport.rows, SHIP_SPRITES.merchant.rows, '军队运输船与商船外形应不同');
  assert.equal(boatPixelForScale(2.9), 1);
  assert.equal(boatPixelForScale(5), 2);
  assert.equal(boatPixelForScale(9), 3);
  const paint = (facing) => {
    const calls = [];
    const ctx = {
      imageSmoothingEnabled: true,
      fillStyle: '',
      fillRect(x, y, w, h) { calls.push([x, y, w, h, this.fillStyle]); },
    };
    drawBoatIcon(ctx, 'transport', 100, 100, 2, '#D9534F', { facing, bob: 0 });
    return calls;
  };
  const right = paint(1);
  const left = paint(-1);
  assert.ok(right.length > 50 && left.length === right.length);
  assert.notDeepEqual(right, left, '朝左时像素应水平翻转');
  assert.ok(right.some((c) => c[4] === '#D9534F'), '帆面应取国家色');
});
