// 地图生成：移植 WorldBox MapGenerator / GeneratorTool / MapEdges 的高度图算法（自然类模板）
// 舍去生物群落与特殊模板（棋盘/格子等）；地表仅绿地与草原
import { TILE, TILE_INFO, TILE_IDS, TOP } from '../core/constants.js';
import { RNG, hashSeed } from '../core/rng.js';
import { Perlin2D } from '../core/perlin.js';
import { clamp, smoothstep } from '../core/util.js';
import { MAP_TEMPLATES, TEMPLATE_BY_ID, resolveMapSize, normalizeMapSeed } from '../data/map_templates.js';

const TILE_BY_ID = Object.fromEntries(TILE_INFO.map((t, i) => [t.id, i]));

function heightToType(h) {
  if (h >= 210) return TILE.MOUNTAINS;
  if (h >= 199) return TILE.HILLS;
  if (h >= 128) return TILE.SOIL_HIGH;
  if (h >= 108) return TILE.SOIL_LOW;
  if (h >= 98) return TILE.SAND;
  if (h >= 70) return TILE.SHALLOW_WATER;
  if (h >= 30) return TILE.CLOSE_OCEAN;
  return TILE.DEEP_OCEAN;
}

const BAND_HEIGHT = {
  [TILE.DEEP_OCEAN]: 12,
  [TILE.CLOSE_OCEAN]: 48,
  [TILE.SHALLOW_WATER]: 84,
  [TILE.SAND]: 103,
  [TILE.SOIL_LOW]: 118,
  [TILE.SOIL_HIGH]: 160,
  [TILE.HILLS]: 204,
  [TILE.MOUNTAINS]: 215,
};

export function generateMap({ templateId = 'continent', width = 128, height = 192, seed = 1 } = {}) {
  const tpl = TEMPLATE_BY_ID[templateId] || MAP_TEMPLATES[0];
  const v = tpl.values || {};
  const seedNum = hashSeed(`${seed}|${templateId}|${width}x${height}`);
  const rng = new RNG(seedNum);
  const perlin = new Perlin2D(hashSeed(`${seedNum}|perlin`));
  const N = width * height;
  const H = new Uint8Array(N);

  const at = (x, y) => y * width + x;

  function applyPerlin(alpha, scale, subtract) {
    const posX = rng.range(0, 100000);
    const posY = rng.range(0, 100000);
    const xf = width > height ? width / height : 1;
    const yf = height > width ? height / width : 1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const nx = ((posX + x) / width) * scale * xf;
        const ny = ((posY + y) / height) * scale * yf;
        const val = Math.floor(perlin.unit(nx, ny) * 255 * alpha);
        const i = at(x, y);
        H[i] = clamp(H[i] + (subtract ? -val : val), 0, 255);
      }
    }
  }

  // 程序化的世界盒子随机形状（替代 mod 的 gen_shapes 贴图）：随机椭圆/水滴状起伏
  function applyRandomShape(subtract) {
    const minDim = Math.min(width, height);
    const rx = minDim * rng.range(0.10, 0.32) * rng.range(0.6, 1.6);
    const ry = minDim * rng.range(0.08, 0.28) * rng.range(0.6, 1.6);
    const ang = rng.range(0, Math.PI * 2);
    const cx = width / 2 + rng.range(-1, 1) * rx * 2;
    const cy = height / 2 + rng.range(-1, 1) * ry * 2;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const lobe = rng.range(0.6, 1.25);
    const x0 = Math.max(0, Math.floor(cx - Math.max(rx, ry) * 1.5));
    const x1 = Math.min(width - 1, Math.ceil(cx + Math.max(rx, ry) * 1.5));
    const y0 = Math.max(0, Math.floor(cy - Math.max(rx, ry) * 1.5));
    const y1 = Math.min(height - 1, Math.ceil(cy + Math.max(rx, ry) * 1.5));
    const amp = 255 * 0.28;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const ux = (dx * cos + dy * sin) / rx;
        const uy = (-dx * sin + dy * cos) / ry;
        const d2 = ux * ux + uy * uy;
        if (d2 >= 1) continue;
        const alpha = Math.pow(1 - d2, 0.8) * lobe;
        const delta = Math.floor(clamp(alpha, 0, 1) * amp);
        const i = at(x, y);
        H[i] = clamp(H[i] + (subtract ? -delta : delta), 0, 255);
      }
    }
  }

  function forceHeight(to) {
    H.fill(clamp(Math.round(to), 0, 255));
  }

  function addCenterGradient() {
    const cx = Math.floor(width / 2);
    const cy = Math.floor(height / 2);
    const num3 = (width / 2) * 0.9;
    const num4 = (width / 2) * 0.6;
    const num5 = num3 - num4;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d > num3) continue;
        const add = Math.floor(45 * ((num3 - d) / num5));
        const i = at(x, y);
        H[i] = clamp(H[i] + add, 0, 255);
      }
    }
  }

  function addCenterMountains() {
    const cx = Math.floor(width / 2);
    const cy = Math.floor(height / 2);
    const num3 = (width / 2) * 0.3;
    const num5 = num3;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const d = Math.hypot(x - cx, y - cy);
        const num7 = (num3 - d) / num5;
        if (num7 <= 0) continue;
        const i = at(x, y);
        H[i] = clamp(H[i] - Math.floor(75 * num7), 0, 255);
      }
    }
  }

  function addCenterLake() {
    const cx = Math.floor(width / 2);
    const cy = Math.floor(height / 2);
    const num3 = (width / 2) * 0.6;
    const num4 = (width / 2) * 0.2;
    const num5 = num3 - num4;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d > num3) continue;
        const num7 = num3 - d;
        let num8 = 1 - num7 / num5;
        if (num8 < 0) num8 = 0;
        const i = at(x, y);
        H[i] = clamp(Math.floor(H[i] * num8), 0, 255);
      }
    }
  }

  function lowGround() {
    for (let i = 0; i < N; i++) {
      let h = H[i];
      if (h > 150) h -= 50;
      if (h > 130) h -= 20;
      H[i] = clamp(h, 0, 255);
    }
  }

  function highGround() {
    for (let i = 0; i < N; i++) {
      let h = H[i];
      if (h < 20) h += 80;
      else if (h < 120) h += 40;
      H[i] = clamp(h, 0, 255);
    }
  }

  function ringEffect() {
    const soilHigh = [15, 16, 17, 14, 13, 12, 11, 10];
    const hills = [2, -6];
    const mountains = [2, 4];
    for (let i = 0; i < N; i++) {
      const h = H[i];
      let hit = false;
      for (const a of soilHigh) if (h === 128 - a) { H[i] = 128; hit = true; break; }
      if (!hit) for (const a of hills) if (h === 199 - a) { H[i] = 199; hit = true; break; }
      if (!hit) for (const a of mountains) if (h === 210 - a) { H[i] = 210; break; }
    }
  }

  // WorldBox 圆边裁剪；为竖屏长方形地图改为归一化椭圆，避免上下边缘残陆
  function gradientRoundEdges() {
    const num = 0.99;
    const num2 = 0.85;
    const cx = (width - 1) / 2;
    const cy = (height - 1) / 2;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dx = (x - cx) / (width / 2);
        const dy = (y - cy) / (height / 2);
        const d = Math.hypot(dx, dy);
        const i = at(x, y);
        if (d > num) H[i] = 0;
        else if (d > num2) {
          const f = (num - d) / (num - num2);
          H[i] = clamp(Math.floor(H[i] * f), 0, 255);
        }
      }
    }
  }

  function squareEdges() {
    const band = Math.min(width, height) * 0.27;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const d = Math.min(x, y, width - 1 - x, height - 1 - y);
        if (d >= band) continue;
        const f = smoothstep(d / band);
        const i = at(x, y);
        H[i] = clamp(Math.floor(H[i] * f), 0, 255);
      }
    }
  }

  // ---- 按 MapGenerator.prepare() 的顺序执行 ----
  for (let i = 0; i < (v.random_shapes_amount || 0); i++) applyRandomShape(true);
  if (v.main_perlin_noise_stage && (v.perlin_scale_stage_1 ?? 5) > 0) {
    applyPerlin(1.0, 1.0 * (v.perlin_scale_stage_1 ?? 5), false);
  }
  if (tpl.forceHeightTo > 0) forceHeight(tpl.forceHeightTo);
  if (v.add_center_gradient_land) addCenterGradient();
  if (v.center_gradient_mountains) addCenterMountains();
  if (v.add_center_lake) addCenterLake();
  if (v.perlin_noise_stage_2 && (v.perlin_scale_stage_2 ?? 5) > 0) {
    applyPerlin(0.2, 4 * (v.perlin_scale_stage_2 ?? 5), true);
  }
  if (v.perlin_noise_stage_3 && (v.perlin_scale_stage_3 ?? 5) > 0) {
    applyPerlin(0.1, (v.perlin_scale_stage_3 ?? 5) * 10, true);
  }
  if (v.low_ground) lowGround();
  if (v.high_ground) highGround();
  for (let i = 0; i < (v.random_shapes_amount || 0); i++) applyRandomShape(true);
  if (v.ring_effect) ringEffect();
  if (v.gradient_round_edges) gradientRoundEdges();
  if (v.square_edges) squareEdges();

  // 更新地块类型
  const main = new Uint8Array(N);
  for (let i = 0; i < N; i++) main[i] = heightToType(H[i]);

  // remove_mountains：岩石地块降为高地
  if (v.remove_mountains) {
    for (let i = 0; i < N; i++) {
      if (main[i] === TILE.HILLS || main[i] === TILE.MOUNTAINS) {
        H[i] = Math.min(H[i], 175);
        main[i] = heightToType(H[i]);
      }
    }
  }

  // 第三批随机形状（随机加/减）
  for (let i = 0; i < (v.random_shapes_amount || 0); i++) {
    applyRandomShape(rng.chance(0.5));
    for (let k = 0; k < N; k++) main[k] = heightToType(H[k]);
  }

  // perlin_replace
  for (const container of tpl.perlinReplace || []) {
    const posX = rng.range(0, 15000);
    const posY = rng.range(0, 15000);
    const scale = container.scale || 15;
    const xf = width > height ? width / height : 1;
    const yf = height > width ? height / width : 1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const nx = ((posX + x) / width) * scale * xf;
        const ny = ((posY + y) / height) * scale * yf;
        const val = Math.floor(perlin.unit(nx, ny) * 255);
        const i = at(x, y);
        for (const opt of container.options) {
          if (val > opt.threshold && main[i] === TILE_BY_ID[opt.from]) {
            const to = TILE_BY_ID[opt.to];
            main[i] = to;
            H[i] = BAND_HEIGHT[to];
            break;
          }
        }
      }
    }
  }

  // 山脉边缘（1 格环）
  if (v.add_mountain_edges) {
    for (let x = 0; x < width; x++) {
      for (const y of [0, height - 1]) {
        const i = at(x, y);
        main[i] = TILE.MOUNTAINS;
        H[i] = 214;
      }
    }
    for (let y = 0; y < height; y++) {
      for (const x of [0, width - 1]) {
        const i = at(x, y);
        main[i] = TILE.MOUNTAINS;
        H[i] = 214;
      }
    }
  }

  // 植被：仅做地表装饰与林木资源密度（无生物群落）
  const trees = new Uint8Array(N);
  if (v.add_vegetation !== false) {
    const forestNoise = new Perlin2D(hashSeed(`${seedNum}|forest`));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = at(x, y);
        if (main[i] !== TILE.SOIL_LOW && main[i] !== TILE.SOIL_HIGH) continue;
        const n = forestNoise.unit(x * 0.09 + 11.3, y * 0.09 + 7.7);
        const r = rng.next();
        if (n > 0.66 && r < 0.75) trees[i] = n > 0.78 ? 3 : 2;
        else if (n > 0.56 && r < 0.35) trees[i] = 1;
        else if (r < 0.015) trees[i] = 1;
      }
    }
  }

  // 地表顶层：绿地 / 草原（无其它生物群落）
  const top = new Uint8Array(N);
  const topNoise = new Perlin2D(hashSeed(`${seedNum}|top`));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = at(x, y);
      if (main[i] !== TILE.SOIL_LOW && main[i] !== TILE.SOIL_HIGH) continue;
      const low = main[i] === TILE.SOIL_LOW;
      const n = topNoise.unit(x * 0.045 + 3.1, y * 0.045 + 9.4);
      const steppe = n > 0.62;
      top[i] = low ? (steppe ? TOP.STEPPE_LOW : TOP.GRASS_LOW) : (steppe ? TOP.STEPPE_HIGH : TOP.GRASS_HIGH);
    }
  }

  const snow = new Uint8Array(N);
  if (tpl.freezeMountains || true) {
    for (let i = 0; i < N; i++) if (main[i] === TILE.MOUNTAINS && H[i] > 220) snow[i] = 1;
  }

  return {
    width,
    height,
    seed: String(seed),
    templateId: tpl.id,
    heights: H,
    main,
    top,
    trees,
    snow,
    owner: new Int32Array(N).fill(-1),
    building: new Int32Array(N).fill(-1),
    road: new Uint8Array(N),
  };
}

/** 供预览/测试：统计地形分布 */
export function mapStats(map) {
  const counts = new Array(TILE_INFO.length).fill(0);
  const N = map.width * map.height;
  for (let i = 0; i < N; i++) counts[map.main[i]]++;
  const land = counts[3] + counts[4] + counts[5] + counts[6];
  const walkable = land;
  return {
    total: N,
    counts,
    landRatio: land / N,
    walkableRatio: walkable / N,
    oceanRatio: 1 - land / N,
    forestTiles: Array.from(map.trees).filter((t) => t > 0).length,
  };
}

/**
 * 生成开局模板预览所用地图：必须与实际开局走同一尺寸解析、种子规范化与 generateMap 参数，
 * 这样每张预览的地形/植被/雪山与实际进入游戏后的地图完全一致。
 */
export function previewMap({ templateId, width, height, seed = 1, sizeId = 'standard' } = {}) {
  const normSeed = normalizeMapSeed(seed);
  if (Number.isFinite(width) && Number.isFinite(height)) {
    return generateMap({ templateId, width, height, seed: normSeed });
  }
  const size = resolveMapSize(sizeId);
  return generateMap({ templateId, width: size.width, height: size.height, seed: normSeed });
}
