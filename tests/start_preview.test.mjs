import test from 'node:test';
import assert from 'node:assert/strict';
import { MAP_TEMPLATES, MAP_SIZES, resolveMapSize, normalizeMapSeed } from '../src/data/map_templates.js';
import { previewMap } from '../src/world/mapgen.js';
import { World } from '../src/world/world.js';
import { previewTileColor } from '../src/render/terrain.js';
import { paintTemplatePreview } from '../src/ui/views.js';

function makeFakeCanvas() {
  const canvas = {
    dataset: {},
    width: 0,
    height: 0,
    image: null,
    getContext() {
      return {
        createImageData(w, h) {
          return { data: new Uint8ClampedArray(w * h * 4) };
        },
        putImageData(img) {
          canvas.image = img;
        },
      };
    },
  };
  return canvas;
}

test('开局预览地图与进入游戏后的实际地图完全一致：全部模板 × 全部尺寸 × 同一种子', () => {
  const rawSeed = ' 20261218 ';
  const seed = normalizeMapSeed(rawSeed);
  assert.equal(seed, '20261218');
  for (const tpl of MAP_TEMPLATES) {
    for (const size of MAP_SIZES) {
      const resolved = resolveMapSize(size.id);
      const world = World.create({
        templateId: tpl.id,
        width: resolved.width,
        height: resolved.height,
        seed,
      });
      const map = previewMap({ templateId: tpl.id, seed: rawSeed, sizeId: size.id });
      assert.equal(map.width, world.map.width, `${tpl.id}/${size.id} 宽度应一致`);
      assert.equal(map.height, world.map.height, `${tpl.id}/${size.id} 高度应一致`);
      assert.deepEqual(Array.from(map.main), Array.from(world.map.main), `${tpl.id}/${size.id} 地形应逐格一致`);
      assert.deepEqual(Array.from(map.heights), Array.from(world.map.heights), `${tpl.id}/${size.id} 高度应逐格一致`);
      assert.deepEqual(Array.from(map.top), Array.from(world.map.top), `${tpl.id}/${size.id} 植被顶层应一致`);
      assert.deepEqual(Array.from(map.trees), Array.from(world.map.trees), `${tpl.id}/${size.id} 树木分布应一致`);
      assert.deepEqual(Array.from(map.snow), Array.from(world.map.snow), `${tpl.id}/${size.id} 雪顶分布应一致`);
    }
  }
});

test('预览画布按所选尺寸/种子/模板逐格绘制，与实际地图像素数据一致', async () => {
  const seed = '778899';
  const canvas = makeFakeCanvas();
  await paintTemplatePreview(canvas, 'islands', seed, 'large');
  const size = resolveMapSize('large');
  const world = World.create({ templateId: 'islands', width: size.width, height: size.height, seed });
  assert.equal(canvas.width, size.width);
  assert.equal(canvas.height, size.height);
  assert.ok(canvas.image && canvas.image.data.length === size.width * size.height * 4);
  for (const i of [0, 137, Math.floor(size.width * size.height / 2), size.width * size.height - 1]) {
    const x = i % size.width;
    const y = (i / size.width) | 0;
    const expected = previewTileColor(world.map, x, y);
    const o = i * 4;
    assert.equal(canvas.image.data[o], expected[0], `像素 ${i} R 应与实际地形色一致`);
    assert.equal(canvas.image.data[o + 1], expected[1], `像素 ${i} G 应与实际地形色一致`);
    assert.equal(canvas.image.data[o + 2], expected[2], `像素 ${i} B 应与实际地形色一致`);
    assert.equal(canvas.image.data[o + 3], 255);
  }
  // 更换种子/尺寸时预览键更新，旧异步任务不会覆盖新画布
  await paintTemplatePreview(canvas, 'continent', '112233', 'small');
  assert.equal(canvas.dataset.previewKey, 'continent|112233|small');
  assert.equal(canvas.width, MAP_SIZES[0].width);
  assert.equal(canvas.height, MAP_SIZES[0].height);
});
