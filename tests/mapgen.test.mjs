import test from 'node:test';
import assert from 'node:assert/strict';
import { generateMap, mapStats } from '../src/world/mapgen.js';
import { MAP_TEMPLATES } from '../src/data/map_templates.js';
import { TILE, TOP } from '../src/core/constants.js';
import { landComponents, isWalkableAt } from '../src/world/map_ops.js';

test('只包含自然类地图模板', () => {
  const ids = MAP_TEMPLATES.map((t) => t.id);
  for (const req of ['continent', 'box_world', 'islands', 'toast', 'pancake', 'boring_plains', 'dormant_volcano', 'cheese', 'bad_apple', 'donut', 'lasagna', 'chaos_pearl']) {
    assert.ok(ids.includes(req), `缺少模板 ${req}`);
  }
  for (const banned of ['checkerboard', 'cubicles', 'anthill', 'empty']) {
    assert.ok(!ids.includes(banned), `不应包含特殊模板 ${banned}`);
  }
});

test('全部模板可生成竖屏长方形地图且地形合法', () => {
  for (const tpl of MAP_TEMPLATES) {
    const map = generateMap({ templateId: tpl.id, width: 128, height: 192, seed: 12345 });
    assert.equal(map.width, 128);
    assert.equal(map.height, 192);
    const N = 128 * 192;
    for (const key of ['heights', 'main', 'top', 'trees', 'snow', 'road']) {
      assert.equal(map[key].length, N, `${tpl.id}.${key}`);
    }
    assert.equal(map.owner.length, N);
    assert.equal(map.building.length, N);
    assert.ok(map.owner.every((v) => v === -1));
    const stats = mapStats(map);
    assert.ok(stats.landRatio > 0.05 && stats.landRatio < 0.995, `${tpl.id} 陆地比例异常: ${stats.landRatio}`);
    // 顶层植被只有绿地与草原
    for (let i = 0; i < N; i++) {
      const m = map.main[i];
      const top = map.top[i];
      if (m === TILE.SOIL_LOW || m === TILE.SOIL_HIGH) {
        assert.ok(top === TOP.GRASS_LOW || top === TOP.GRASS_HIGH || top === TOP.STEPPE_LOW || top === TOP.STEPPE_HIGH);
      } else {
        assert.equal(top, 0);
      }
      if (map.snow[i]) assert.equal(m, TILE.MOUNTAINS);
    }
    const comp = landComponents(map);
    assert.ok(comp.islands.length >= 1, `${tpl.id} 应至少有一块陆地`);
    // 可行走性判定
    let walkable = 0;
    for (let i = 0; i < N; i++) if (isWalkableAt(map, i)) walkable++;
    assert.ok(walkable > 0);
  }
});

test('同种子结果确定，不同种子不同', () => {
  const a = generateMap({ templateId: 'continent', width: 96, height: 144, seed: 777 });
  const b = generateMap({ templateId: 'continent', width: 96, height: 144, seed: 777 });
  const c = generateMap({ templateId: 'continent', width: 96, height: 144, seed: 778 });
  assert.deepEqual(Array.from(a.main), Array.from(b.main));
  assert.deepEqual(Array.from(a.heights), Array.from(b.heights));
  let diff = 0;
  for (let i = 0; i < a.main.length; i++) if (a.main[i] !== c.main[i]) diff++;
  assert.ok(diff > 100, '不同种子应产出明显不同的地图');
});

test('WorldBox 高度带阈值保持一致', () => {
  const map = generateMap({ templateId: 'continent', width: 96, height: 144, seed: 42 });
  for (let i = 0; i < map.main.length; i++) {
    const h = map.heights[i];
    const m = map.main[i];
    if (m === TILE.DEEP_OCEAN) assert.ok(h < 30);
    else if (m === TILE.CLOSE_OCEAN) assert.ok(h >= 30 && h < 70);
    else if (m === TILE.SHALLOW_WATER) assert.ok(h >= 70 && h < 98);
    else if (m === TILE.SAND) assert.ok(h >= 98 && h < 108);
    else if (m === TILE.SOIL_LOW) assert.ok(h >= 108 && h < 128);
    else if (m === TILE.SOIL_HIGH) assert.ok(h >= 128 && h < 199);
    else if (m === TILE.HILLS) assert.ok(h >= 199 && h < 210);
    else if (m === TILE.MOUNTAINS) assert.ok(h >= 210);
  }
});
