// 程序化精细地形绘制：将整张地图烘焙到离屏画布（清新明亮的绿意世界）
import { TILE, TOP } from '../core/constants.js';

function hash2(x, y) {
  let h = (x * 374761393 + y * 668265263) ^ 0x5bf03635;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function mix(a, b, t) {
  return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)];
}

// 清新明亮的色彩盘
const PALETTE = {
  deep: hexToRgb('#2a6f8f'),
  deep2: hexToRgb('#235f7c'),
  close: hexToRgb('#358fae'),
  shallow: hexToRgb('#68c1cf'),
  foam: hexToRgb('#d8f3f0'),
  sand: hexToRgb('#efdca6'),
  sand2: hexToRgb('#e3ca8c'),
  sandWet: hexToRgb('#d6bd82'),
  soil: hexToRgb('#b58a58'),
  grassLow: hexToRgb('#8fcb72'),
  grassLow2: hexToRgb('#7cbe66'),
  grassHigh: hexToRgb('#74b765'),
  grassHigh2: hexToRgb('#63a65b'),
  steppeLow: hexToRgb('#bccb7f'),
  steppeLow2: hexToRgb('#aec172'),
  steppeHigh: hexToRgb('#a9bb78'),
  steppeHigh2: hexToRgb('#99ad6c'),
  hill: hexToRgb('#8d9d7f'),
  hillDark: hexToRgb('#6d7f68'),
  mountain: hexToRgb('#7a8a88'),
  mountainDark: hexToRgb('#596a6b'),
  snow: hexToRgb('#f2f7f6'),
  tree1: hexToRgb('#3d8a5a'),
  tree2: hexToRgb('#4f9e63'),
  treeDark: hexToRgb('#2c6c4c'),
  treeTrunk: hexToRgb('#7a5b3d'),
};

export function tileBaseColor(map, x, y) {
  const i = y * map.width + x;
  const main = map.main[i];
  const top = map.top[i];
  const h = map.heights[i];
  const r = hash2(x, y);
  if (main === TILE.DEEP_OCEAN) return mix(PALETTE.deep, PALETTE.deep2, clamp01((h / 30) * 0.5 + r * 0.4));
  if (main === TILE.CLOSE_OCEAN) return mix(PALETTE.close, PALETTE.deep, clamp01(r * 0.35 + 0.1));
  if (main === TILE.SHALLOW_WATER) return mix(PALETTE.shallow, PALETTE.close, clamp01(r * 0.3));
  if (main === TILE.SAND) return mix(PALETTE.sand, PALETTE.sand2, clamp01(r * 0.4));
  if (main === TILE.SOIL_LOW || main === TILE.SOIL_HIGH) {
    if (top === TOP.GRASS_LOW) return mix(PALETTE.grassLow, PALETTE.grassLow2, clamp01(r * 0.36));
    if (top === TOP.GRASS_HIGH) return mix(PALETTE.grassHigh, PALETTE.grassHigh2, clamp01(r * 0.36));
    if (top === TOP.STEPPE_LOW) return mix(PALETTE.steppeLow, PALETTE.steppeLow2, clamp01(r * 0.36));
    if (top === TOP.STEPPE_HIGH) return mix(PALETTE.steppeHigh, PALETTE.steppeHigh2, clamp01(r * 0.36));
    return PALETTE.grassLow;
  }
  if (main === TILE.HILLS) return mix(PALETTE.hill, PALETTE.hillDark, clamp01(r * 0.5));
  if (main === TILE.MOUNTAINS) return mix(PALETTE.mountain, PALETTE.mountainDark, clamp01(0.35 + r * 0.4));
  return PALETTE.grassLow;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 单格预览颜色：复用实际地形色盘，并叠加树林/雪顶的视觉提示（一格一像素，保证布局与实图一致） */
export function previewTileColor(map, x, y) {
  const i = y * map.width + x;
  const main = map.main[i];
  let col = tileBaseColor(map, x, y);
  const density = map.trees?.[i] || 0;
  if (density > 0 && (main === TILE.SOIL_LOW || main === TILE.SOIL_HIGH)) {
    const treeCol = mix(PALETTE.treeDark, mix(PALETTE.tree1, PALETTE.tree2, 0.45), clamp01(0.35 + density * 0.18));
    col = mix(col, treeCol, density >= 3 ? 0.72 : density === 2 ? 0.58 : 0.42);
  }
  if (main === TILE.MOUNTAINS && map.snow?.[i]) {
    col = mix(col, PALETTE.snow, 0.82);
  }
  return col;
}

let cached = { key: null, canvas: null };

/** 生成（并缓存）整张地图的地形画布 */
export function getTerrainCanvas(world) {
  const map = world.map;
  const key = `${world.width}x${world.height}|${world.seed}|${world.templateId}`;
  if (cached.key === key && cached.canvas) return cached.canvas;
  const w = map.width;
  const h = map.height;
  // 自适应分辨率，控制离屏画布体积
  const RES = Math.max(8, Math.min(16, Math.floor(Math.sqrt(4.6e6 / (w * h)))));
  const canvas = document.createElement('canvas');
  canvas.width = w * RES;
  canvas.height = h * RES;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  // 1) 基底色块（带轻微高度明暗）
  const img = ctx.createImageData(canvas.width, canvas.height);
  const data = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const base = tileBaseColor(map, x, y);
      // 高度明暗：光照来自左上方
      const hc = map.heights[i];
      let shade = 0.92 + (hc / 255) * 0.14;
      const main = map.main[i];
      if (main === TILE.HILLS || main === TILE.MOUNTAINS) {
        const hl = x > 0 ? map.heights[i - 1] : hc;
        const hu = y > 0 ? map.heights[i - w] : hc;
        shade += clamp01((hc - (hl + hu) / 2) / 90) * 0.22;
      }
      const col = [
        Math.min(255, Math.round(base[0] * shade)),
        Math.min(255, Math.round(base[1] * shade)),
        Math.min(255, Math.round(base[2] * shade)),
      ];
      const px0 = x * RES;
      const py0 = y * RES;
      for (let py = 0; py < RES; py++) {
        let o = ((py0 + py) * canvas.width + px0) * 4;
        for (let px = 0; px < RES; px++) {
          // 轻微颗粒变化
          const n = (hash2(x * 13 + px, y * 17 + py) - 0.5) * 12;
          data[o] = Math.max(0, Math.min(255, col[0] + n));
          data[o + 1] = Math.max(0, Math.min(255, col[1] + n));
          data[o + 2] = Math.max(0, Math.min(255, col[2] + n));
          data[o + 3] = 255;
          o += 4;
        }
      }
    }
  }
  ctx.putImageData(img, 0, 0);

  // 2) 硬边像素细节纹理（波纹、湿沙、草簇碎花、岩石丘陵、像素雪山峰顶）
  const pSz = Math.max(1, Math.round(RES / 8));
  const fillPx = (x0, y0, w0, h0, col) => {
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(x0), Math.round(y0), Math.max(1, Math.round(w0)), Math.max(1, Math.round(h0)));
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const main = map.main[i];
      const px = x * RES;
      const py = y * RES;
      const r = hash2(x * 7 + 3, y * 11 + 5);
      const r2 = hash2(x * 13 + 9, y * 19 + 4);
      if (main === TILE.DEEP_OCEAN || main === TILE.CLOSE_OCEAN || main === TILE.SHALLOW_WATER) {
        if (r < 0.24) {
          const wCol = main === TILE.SHALLOW_WATER ? 'rgba(255,255,255,0.24)' : 'rgba(255,255,255,0.12)';
          const wy = py + Math.round(RES * (0.25 + r * 2));
          const wx = px + Math.round(RES * (0.15 + r2 * 0.35));
          fillPx(wx, wy, pSz * 2, pSz, wCol);
          fillPx(wx + pSz * 2, wy - pSz, pSz, pSz, wCol);
        }
        const isLandNeighbor = (nx, ny) => nx >= 0 && ny >= 0 && nx < w && ny < h && map.main[ny * w + nx] >= TILE.SAND && map.main[ny * w + nx] <= TILE.HILLS;
        const streak = (dx, dy) => {
          if (!isLandNeighbor(x + dx, y + dy)) return;
          const fCol = 'rgba(232,250,247,0.72)';
          if (dx === -1) {
            fillPx(px, py + pSz, pSz, RES - pSz * 2, fCol);
            fillPx(px + pSz, py + pSz * 2, pSz, pSz * 2, 'rgba(232,250,247,0.34)');
          } else if (dx === 1) {
            fillPx(px + RES - pSz, py + pSz, pSz, RES - pSz * 2, fCol);
            fillPx(px + RES - pSz * 2, py + pSz * 2, pSz, pSz * 2, 'rgba(232,250,247,0.34)');
          } else if (dy === -1) {
            fillPx(px + pSz, py, RES - pSz * 2, pSz, fCol);
            fillPx(px + pSz * 2, py + pSz, pSz * 2, pSz, 'rgba(232,250,247,0.34)');
          } else if (dy === 1) {
            fillPx(px + pSz, py + RES - pSz, RES - pSz * 2, pSz, fCol);
            fillPx(px + pSz * 2, py + RES - pSz * 2, pSz * 2, pSz, 'rgba(232,250,247,0.34)');
          }
        };
        streak(-1, 0); streak(1, 0); streak(0, -1); streak(0, 1);
      } else if (main === TILE.SAND) {
        if (r < 0.36) {
          fillPx(px + RES * (0.2 + r * 0.6), py + RES * (0.28 + r2 * 0.5), pSz, pSz, 'rgba(176,144,88,0.36)');
        }
        const wet = (dx, dy) => {
          const nx = x + dx; const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
          if (map.main[ny * w + nx] <= TILE.SHALLOW_WATER) {
            const wCol = 'rgba(176,150,96,0.34)';
            if (dx === -1) fillPx(px, py, pSz * 1.3, RES, wCol);
            else if (dx === 1) fillPx(px + RES - pSz * 1.3, py, pSz * 1.3, RES, wCol);
            else if (dy === -1) fillPx(px, py, RES, pSz * 1.3, wCol);
            else if (dy === 1) fillPx(px, py + RES - pSz * 1.3, RES, pSz * 1.3, wCol);
          }
        };
        wet(-1, 0); wet(1, 0); wet(0, -1); wet(0, 1);
      } else if (main === TILE.SOIL_LOW || main === TILE.SOIL_HIGH) {
        const top = map.top[i];
        const steppe = top === TOP.STEPPE_LOW || top === TOP.STEPPE_HIGH;
        if (r < 0.48) {
          const bx = px + Math.round(RES * (0.2 + r2 * 0.55));
          const by = py + Math.round(RES * (0.3 + r * 0.5));
          const gCol = steppe ? 'rgba(222,208,132,0.44)' : 'rgba(54,122,68,0.38)';
          fillPx(bx, by, pSz, pSz * 2, gCol);
          fillPx(bx + pSz, by + pSz, pSz, pSz, gCol);
        }
        if (r > 0.91 && !(map.trees[i] > 0)) {
          // 十字像素小花点缀
          const fx = px + Math.round(RES * (0.25 + r2 * 0.5));
          const fy = py + Math.round(RES * (0.25 + hash2(x, y + 9) * 0.5));
          const fCol = steppe ? 'rgba(255,232,162,0.88)' : (hash2(x + 2, y + 9) > 0.5 ? 'rgba(255,248,220,0.9)' : 'rgba(248,186,186,0.85)');
          fillPx(fx, fy - pSz, pSz, pSz, fCol);
          fillPx(fx - pSz, fy, pSz * 3, pSz, fCol);
          fillPx(fx, fy + pSz, pSz, pSz, fCol);
          fillPx(fx, fy, pSz, pSz, 'rgba(240,188,68,0.95)');
        }
      } else if (main === TILE.HILLS) {
        // 像素风石坡与圆石颗粒
        const bx = px + Math.round(RES * (0.18 + r2 * 0.25));
        const by = py + Math.round(RES * (0.3 + r * 0.3));
        fillPx(bx, by, RES * 0.42, pSz * 1.4, 'rgba(46,64,52,0.4)');
        fillPx(bx + pSz, by - pSz, RES * 0.26, pSz, 'rgba(245,250,235,0.22)');
        if (r > 0.55) {
          fillPx(px + RES * 0.62, py + RES * 0.65, pSz * 2, pSz, 'rgba(54,70,58,0.45)');
        }
      } else if (main === TILE.MOUNTAINS) {
        // 像素阶梯山峰与锯齿雪帽
        const snow = map.snow[i];
        const cx = px + Math.round(RES * (0.42 + (r - 0.5) * 0.16));
        const topY = py + pSz;
        const tiers = Math.max(3, Math.floor((RES - pSz * 2) / pSz));
        for (let t = 0; t < tiers; t++) {
          const half = Math.max(pSz, Math.round((t + 1) * (RES * 0.45) / tiers));
          const sy = topY + t * pSz;
          fillPx(cx - half, sy, half, pSz, 'rgba(255,255,255,0.12)');
          fillPx(cx, sy, half, pSz, 'rgba(24,38,42,0.22)');
          if (snow && t < Math.ceil(tiers * 0.38)) {
            const sHalf = t === Math.ceil(tiers * 0.38) - 1 ? Math.max(pSz, half - pSz) : half;
            fillPx(cx - sHalf, sy, sHalf * 2, pSz, 'rgba(245,250,250,0.88)');
          }
        }
      }
    }
  }

  // 3) 树木（烘焙为硬边像素树簇，保持与建筑/船只统一像素风格）
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const density = map.trees[i];
      if (!density) continue;
      const px = x * RES;
      const py = y * RES;
      const count = density >= 3 ? 3 : density === 2 ? 2 : 1;
      for (let t = 0; t < count; t++) {
        const r1 = hash2(x * 3 + t * 17, y * 5 + t * 7 + 1);
        const r2 = hash2(x * 11 + t * 3, y * 13 + t * 5 + 2);
        const tx = Math.round(px + RES * (0.2 + r1 * 0.58));
        const ty = Math.round(py + RES * (0.35 + r2 * 0.44));
        const cw = Math.max(3, Math.round(RES * (0.34 + r1 * 0.14)));
        const ch = Math.max(3, Math.round(cw * 0.85));
        const ux = Math.max(1, Math.round(cw / 3));
        // 像素树影
        ctx.fillStyle = 'rgba(24,56,36,0.22)';
        ctx.fillRect(tx - Math.round(cw * 0.45) + 1, ty + 1, cw, ux);
        // 树干
        ctx.fillStyle = 'rgb(112,78,48)';
        ctx.fillRect(tx - Math.max(1, Math.round(ux * 0.5)), ty - 1, Math.max(1, ux), Math.max(2, ux + 1));
        // 树冠（深底 + 主冠 + 左上高光阶梯方块）
        const c1 = PALETTE.tree1;
        const c2 = PALETTE.tree2;
        const mainC = `rgb(${Math.round(c1[0] + (c2[0] - c1[0]) * r2)},${Math.round(c1[1] + (c2[1] - c1[1]) * r2)},${Math.round(c1[2] + (c2[2] - c1[2]) * r2)})`;
        const topY = ty - ch;
        ctx.fillStyle = 'rgb(36,78,52)';
        ctx.fillRect(tx - Math.round(cw * 0.5) - 1, topY, cw + 2, ch);
        ctx.fillStyle = mainC;
        ctx.fillRect(tx - Math.round(cw * 0.5), topY - 1, cw, ch);
        ctx.fillRect(tx - Math.round(cw * 0.35), topY - ux - 1, Math.round(cw * 0.7), ux + 1);
        ctx.fillStyle = 'rgba(220,250,195,0.28)';
        ctx.fillRect(tx - Math.round(cw * 0.35), topY - ux, Math.max(2, Math.round(cw * 0.45)), Math.max(1, Math.round(ch * 0.4)));
      }
    }
  }

  cached = { key, canvas, res: RES };
  return canvas;
}

export function terrainRes() {
  return cached.res || 12;
}
