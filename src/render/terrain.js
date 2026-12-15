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

function tileBaseColor(map, x, y) {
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

  // 2) 细节纹理
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const main = map.main[i];
      const px = x * RES;
      const py = y * RES;
      const r = hash2(x * 7 + 3, y * 11 + 5);
      if (main === TILE.DEEP_OCEAN || main === TILE.CLOSE_OCEAN || main === TILE.SHALLOW_WATER) {
        // 水波细纹
        if (r < 0.22) {
          ctx.strokeStyle = main === TILE.SHALLOW_WATER ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.12)';
          ctx.lineWidth = Math.max(1, RES / 16);
          const wy = py + RES * (0.3 + r);
          ctx.beginPath();
          ctx.moveTo(px + RES * 0.18, wy);
          ctx.quadraticCurveTo(px + RES * 0.4, wy - RES * 0.12, px + RES * 0.62, wy);
          ctx.stroke();
        }
        // 靠近陆地的浪花
        const isLandNeighbor = (nx, ny) => nx >= 0 && ny >= 0 && nx < w && ny < h && map.main[ny * w + nx] >= TILE.SAND && map.main[ny * w + nx] <= TILE.HILLS;
        const streak = (dx, dy) => {
          if (!isLandNeighbor(x + dx, y + dy)) return;
          ctx.strokeStyle = 'rgba(230,250,247,0.75)';
          ctx.lineWidth = Math.max(1.2, RES * 0.12);
          ctx.lineCap = 'round';
          ctx.beginPath();
          if (dx === -1) { ctx.moveTo(px + RES * 0.1, py + RES * 0.25); ctx.lineTo(px + RES * 0.1, py + RES * 0.75); }
          else if (dx === 1) { ctx.moveTo(px + RES * 0.9, py + RES * 0.25); ctx.lineTo(px + RES * 0.9, py + RES * 0.75); }
          else if (dy === -1) { ctx.moveTo(px + RES * 0.25, py + RES * 0.1); ctx.lineTo(px + RES * 0.75, py + RES * 0.1); }
          else if (dy === 1) { ctx.moveTo(px + RES * 0.25, py + RES * 0.9); ctx.lineTo(px + RES * 0.75, py + RES * 0.9); }
          ctx.stroke();
        };
        streak(-1, 0); streak(1, 0); streak(0, -1); streak(0, 1);
      } else if (main === TILE.SAND) {
        // 沙滩细点与湿边
        if (r < 0.35) {
          ctx.fillStyle = 'rgba(180,150,95,0.35)';
          ctx.fillRect(px + RES * (0.2 + r * 0.6), py + RES * (0.3 + hash2(x, y + 2) * 0.5), Math.max(1, RES * 0.08), Math.max(1, RES * 0.08));
        }
        // 邻水处画湿沙边
        const wet = (dx, dy) => {
          const nx = x + dx; const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
          if (map.main[ny * w + nx] <= TILE.SHALLOW_WATER) {
            ctx.fillStyle = 'rgba(176,150,96,0.32)';
            if (dx === -1) ctx.fillRect(px, py, RES * 0.16, RES);
            else if (dx === 1) ctx.fillRect(px + RES * 0.84, py, RES * 0.16, RES);
            else if (dy === -1) ctx.fillRect(px, py, RES, RES * 0.16);
            else if (dy === 1) ctx.fillRect(px, py + RES * 0.84, RES, RES * 0.16);
          }
        };
        wet(-1, 0); wet(1, 0); wet(0, -1); wet(0, 1);
      } else if (main === TILE.SOIL_LOW || main === TILE.SOIL_HIGH) {
        // 草地细纹：嫩草、小花、深浅草叶
        const top = map.top[i];
        const steppe = top === TOP.STEPPE_LOW || top === TOP.STEPPE_HIGH;
        if (r < 0.55) {
          ctx.strokeStyle = steppe ? 'rgba(230,220,150,0.35)' : 'rgba(60,130,75,0.32)';
          ctx.lineWidth = Math.max(1, RES * 0.07);
          ctx.lineCap = 'round';
          const bx = px + RES * (0.2 + hash2(x + 1, y) * 0.6);
          const by = py + RES * (0.35 + hash2(x, y + 7) * 0.45);
          ctx.beginPath();
          ctx.moveTo(bx, by + RES * 0.12);
          ctx.quadraticCurveTo(bx + RES * 0.05, by, bx + RES * 0.12, by - RES * 0.1);
          ctx.stroke();
        }
        if (r > 0.94) {
          // 小花点缀
          ctx.fillStyle = steppe ? 'rgba(255,240,190,0.8)' : (hash2(x, y + 9) > 0.5 ? 'rgba(255,250,235,0.85)' : 'rgba(255,220,150,0.75)');
          ctx.beginPath();
          ctx.arc(px + RES * (0.3 + hash2(x + 3, y) * 0.4), py + RES * (0.3 + hash2(x, y + 4) * 0.4), Math.max(0.8, RES * 0.06), 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (main === TILE.HILLS) {
        // 丘陵石纹
        ctx.strokeStyle = 'rgba(50,70,55,0.35)';
        ctx.lineWidth = Math.max(1, RES * 0.08);
        ctx.beginPath();
        ctx.moveTo(px + RES * 0.15, py + RES * 0.65);
        ctx.quadraticCurveTo(px + RES * 0.45, py + RES * (0.25 + r * 0.2), px + RES * 0.85, py + RES * 0.62);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.14)';
        ctx.beginPath();
        ctx.moveTo(px + RES * 0.25, py + RES * 0.5);
        ctx.quadraticCurveTo(px + RES * 0.5, py + RES * 0.22, px + RES * 0.75, py + RES * 0.48);
        ctx.stroke();
      } else if (main === TILE.MOUNTAINS) {
        // 山脊：亮面与暗面，雪线只覆盖峰顶一小截
        const snow = map.snow[i];
        const peakX = px + RES * (0.35 + r * 0.3);
        const peakY = py + RES * 0.16;
        ctx.fillStyle = 'rgba(255,255,255,0.1)';
        ctx.beginPath();
        ctx.moveTo(peakX, peakY);
        ctx.lineTo(px + RES * 0.55, py + RES * 0.95);
        ctx.lineTo(px + RES * 0.08, py + RES * 0.95);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(30,45,50,0.16)';
        ctx.beginPath();
        ctx.moveTo(peakX, peakY);
        ctx.lineTo(px + RES * 0.95, py + RES * 0.95);
        ctx.lineTo(px + RES * 0.55, py + RES * 0.95);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(40,55,60,0.38)';
        ctx.lineWidth = Math.max(1, RES * 0.06);
        ctx.beginPath();
        ctx.moveTo(peakX, peakY);
        ctx.lineTo(px + RES * 0.56, py + RES * 0.95);
        ctx.stroke();
        if (snow) {
          ctx.fillStyle = 'rgba(245,250,250,0.82)';
          ctx.beginPath();
          ctx.moveTo(peakX, peakY);
          ctx.lineTo(peakX + RES * 0.11, peakY + RES * 0.19);
          ctx.lineTo(peakX + RES * 0.03, peakY + RES * 0.16);
          ctx.lineTo(peakX - RES * 0.03, peakY + RES * 0.22);
          ctx.lineTo(peakX - RES * 0.1, peakY + RES * 0.17);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
  }

  // 3) 树木（烘焙进地形，细节柔和）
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
        const tx = px + RES * (0.2 + r1 * 0.62);
        const ty = py + RES * (0.34 + r2 * 0.48);
        const rad = RES * (0.21 + r1 * 0.08);
        // 树影
        ctx.fillStyle = 'rgba(30,70,45,0.18)';
        ctx.beginPath();
        ctx.ellipse(tx + rad * 0.35, ty + rad * 0.75, rad * 0.95, rad * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
        // 树干
        ctx.fillStyle = 'rgb(122,91,61)';
        ctx.fillRect(tx - Math.max(0.7, rad * 0.14), ty, Math.max(1.2, rad * 0.28), rad * 0.8);
        // 树冠
        const c1 = PALETTE.tree1;
        const c2 = PALETTE.tree2;
        ctx.fillStyle = `rgb(${Math.round(c1[0] + (c2[0] - c1[0]) * r2)},${Math.round(c1[1] + (c2[1] - c1[1]) * r2)},${Math.round(c1[2] + (c2[2] - c1[2]) * r2)})`;
        ctx.beginPath();
        ctx.arc(tx, ty - rad * 0.25, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.beginPath();
        ctx.arc(tx - rad * 0.3, ty - rad * 0.5, rad * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  cached = { key, canvas, res: RES };
  return canvas;
}

export function terrainRes() {
  return cached.res || 12;
}
