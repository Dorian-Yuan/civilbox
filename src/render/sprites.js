// 程序化像素建筑精灵（20x20 网格硬边像素绘风，无糊边矢量曲线，按国家色着色并缓存）
import { mixHex } from '../data/colors.js';

const GRID = 20;
const PIX = 2;
const SIZE = GRID * PIX; // 40x40 crisp integer pixels
const WONDER_GRID = 32;
const WONDER_SIZE = WONDER_GRID * PIX; // 64x64 精细奇观像素图
const cache = new Map();

/** 奇观专属精细像素精灵（32×32 网格、64×64 画布，比普通建筑多一倍细节） */
export function getWonderSprite(wonderId, colorHex = '#3F9B6B') {
  const key = `wonder|${wonderId}|${colorHex || '#3F9B6B'}`;
  if (cache.has(key)) return cache.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = WONDER_SIZE;
  canvas.height = WONDER_SIZE;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  drawWonderPixels(pxHelper(ctx), wonderId, colorHex || '#3F9B6B');
  cache.set(key, canvas);
  return canvas;
}

export function getBuildingSprite(type, level = 1, colorHex = '#3F9B6B') {
  const maxLv = type === 'house' ? 6 : 3;
  const lv = Math.max(1, Math.min(maxLv, level || 1));
  const key = `${type}|${lv}|${colorHex || '#3F9B6B'}`;
  if (cache.has(key)) return cache.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  drawBuildingPixels(pxHelper(ctx), type, lv, colorHex || '#3F9B6B');
  cache.set(key, canvas);
  return canvas;
}

export function getConstructionSprite(progress = 0.5) {
  const stage = progress >= 0.65 ? 2 : progress >= 0.3 ? 1 : 0;
  const key = `construct|${stage}`;
  if (cache.has(key)) return cache.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const g = pxHelper(ctx);
  g.shadow(4, 17, 12);
  // 石基
  g.r(5, 14, 10, 3, '#9d9584');
  g.r(5, 16, 10, 1, '#6f6757');
  // 木脚手架
  g.r(4, 7, 1, 10, '#8d5b34');
  g.r(15, 7, 1, 10, '#8d5b34');
  g.r(3, 10, 14, 1, '#a97447');
  if (stage >= 1) {
    g.r(6, 10, 8, 4, '#d9bf8e');
    g.r(6, 11, 2, 2, '#624830');
    g.r(3, 7, 14, 1, '#a97447');
  }
  if (stage >= 2) {
    g.r(5, 6, 10, 4, '#b86843');
    g.r(7, 5, 6, 1, '#d48258');
  }
  cache.set(key, canvas);
  return canvas;
}

function pxHelper(ctx) {
  const r = (x, y, w, h, c) => {
    ctx.fillStyle = c;
    ctx.fillRect(Math.round(x) * PIX, Math.round(y) * PIX, Math.round(w) * PIX, Math.round(h) * PIX);
  };
  const p = (x, y, c) => r(x, y, 1, 1, c);
  const outlineBox = (x, y, w, h, fill, border = '#2b1b10', shadowCol = 'rgba(0,0,0,0.16)') => {
    r(x - 1, y - 1, w + 2, h + 2, border);
    r(x, y, w, h, fill);
    if (h > 2) r(x, y + h - 1, w, 1, shadowCol);
  };
  const pitchedRoof = (cx, topY, halfW, height, baseCol) => {
    const hi = mixHex(baseCol, '#fff4dc', 0.25);
    const lo = mixHex(baseCol, '#1d120a', 0.28);
    for (let row = 0; row < height; row++) {
      const w = Math.max(2, Math.round((row + 1) / height * halfW * 2));
      const x0 = Math.round(cx - w / 2);
      const y0 = topY + row;
      r(x0 - 1, y0, w + 2, 1, '#26170d');
      r(x0, y0, w, 1, baseCol);
      const half = Math.max(1, Math.floor(w / 2));
      r(x0, y0, half, 1, hi);
      if (row === height - 1) r(x0, y0, w, 1, lo);
    }
  };
  const shadow = (x, y, w) => r(x, y, w, 2, 'rgba(20,14,8,0.28)');
  const banner = (x, y, h, col) => {
    r(x, y - h, 1, h + 1, '#4b331f');
    r(x + 1, y - h, 3, 2, col);
    r(x + 1, y - h, 1, 1, mixHex(col, '#ffffff', 0.3));
  };
  return { r, rect: r, p, outlineBox, pitchedRoof, shadow, banner };
}

function drawBuildingPixels(g, type, lv, kColor) {
  const roofDark = mixHex(kColor, '#1f120b', 0.2);
  const gold = '#e4af3d';
  const stone = '#b6aea0';
  const stoneDark = '#7f786b';
  const cream = '#f2e6cb';
  const timber = '#8c5a33';
  const winWarm = '#ffe18b';

  switch (type) {
    case 'palace': {
      g.shadow(2, 17, 16);
      // 基台
      g.outlineBox(3, 15, 14, 2, stone);
      g.r(4, 16, 12, 1, stoneDark);
      // 主体殿墙
      const bodyW = lv >= 2 ? 12 : 10;
      const bodyX = 10 - bodyW / 2;
      g.outlineBox(bodyX, 9, bodyW, 6, cream);
      // 廊柱与朱门
      g.r(bodyX + 1, 10, 1, 5, '#8b3228');
      g.r(bodyX + bodyW - 2, 10, 1, 5, '#8b3228');
      g.r(9, 12, 2, 3, '#582e18');
      g.r(bodyX + 3, 10, 1, 2, winWarm);
      g.r(bodyX + bodyW - 4, 10, 1, 2, winWarm);
      // 飞檐大屋顶
      g.pitchedRoof(10, 5, 7 + (lv >= 3 ? 1 : 0), 4, kColor);
      if (lv >= 2) {
        g.r(2, 8, 16, 1, gold);
      }
      if (lv >= 3) {
        g.outlineBox(6, 5, 8, 2, '#d8c298');
        g.pitchedRoof(10, 2, 5, 3, gold);
      }
      g.banner(15, 7, 5, kColor);
      break;
    }

    case 'house': {
      // 6 阶民居像素演进：1 茅庐 → 2 木屋 → 3 砖石屋 → 4 大石屋 → 5 宅邸 → 6 华厦
      if (lv === 1) {
        g.shadow(5, 16, 10);
        g.outlineBox(6, 12, 8, 4, '#e6d6b4');
        g.r(7, 13, 2, 2, winWarm);
        g.r(11, 13, 2, 3, '#6b4425');
        g.pitchedRoof(10, 9, 5, 3, '#c4a058');
        g.r(7, 10, 6, 1, '#d8b770');
      } else if (lv === 2) {
        g.shadow(4, 16, 12);
        g.outlineBox(5, 11, 10, 5, '#efe2c4');
        g.r(5, 13, 10, 1, timber);
        g.r(6, 12, 2, 2, winWarm);
        g.r(11, 13, 2, 3, '#6c4324');
        g.pitchedRoof(10, 7, 6, 4, '#a95a3d');
        g.r(13, 6, 2, 3, '#7b6c5e');
        g.p(13, 5, '#e7ece8');
      } else if (lv === 3) {
        g.shadow(4, 16, 12);
        g.outlineBox(5, 10, 10, 6, '#e8d7b6');
        g.r(5, 14, 10, 2, stone);
        g.r(5, 15, 10, 1, stoneDark);
        g.r(6, 11, 2, 2, winWarm);
        g.r(11, 13, 2, 3, '#5d381d');
        g.pitchedRoof(10, 6, 6, 4, roofDark);
        g.r(13, 5, 2, 3, '#6d655b');
        g.p(13, 4, '#e7ece8');
      } else if (lv === 4) {
        g.shadow(3, 16, 14);
        g.outlineBox(4, 9, 12, 7, '#dfd1b3');
        g.r(4, 13, 12, 3, stone);
        g.r(4, 12, 12, 1, stoneDark);
        g.r(6, 10, 2, 2, winWarm);
        g.r(12, 10, 2, 2, winWarm);
        g.r(9, 13, 2, 3, '#58331a');
        g.pitchedRoof(10, 5, 7, 4, kColor);
        g.r(14, 4, 2, 3, '#6d655b');
        g.p(14, 3, '#e7ece8');
      } else if (lv === 5) {
        g.shadow(3, 16, 14);
        g.outlineBox(4, 9, 12, 7, cream);
        g.r(4, 14, 12, 2, stone);
        g.r(5, 10, 1, 6, timber);
        g.r(14, 10, 1, 6, timber);
        g.r(6, 10, 2, 2, winWarm);
        g.r(12, 10, 2, 2, winWarm);
        g.r(9, 13, 2, 3, '#7e2e24');
        g.pitchedRoof(10, 5, 7, 4, kColor);
        g.r(3, 8, 14, 1, gold);
        g.r(14, 4, 2, 3, '#6d655b');
        g.p(14, 3, '#f3f6f2');
      } else {
        // Lv.6 华厦：双檐石台大宅，鎏金脊饰
        g.shadow(2, 17, 16);
        g.outlineBox(3, 15, 14, 2, stone);
        g.r(4, 16, 12, 1, stoneDark);
        g.outlineBox(4, 9, 12, 6, cream);
        g.r(5, 10, 1, 5, '#863026');
        g.r(14, 10, 1, 5, '#863026');
        g.r(6, 10, 2, 2, winWarm);
        g.r(12, 10, 2, 2, winWarm);
        g.r(9, 12, 2, 3, '#582e18');
        g.pitchedRoof(10, 5, 8, 4, kColor);
        g.r(2, 8, 16, 1, gold);
        g.outlineBox(7, 5, 6, 2, '#efe0be');
        g.pitchedRoof(10, 2, 4, 3, gold);
      }
      break;
    }

    case 'farm': {
      // 田垄像素阵列
      g.r(2, 9, 16, 9, '#6e4e2d');
      for (let row = 10; row <= 16; row += 2) {
        g.r(3, row, 14, 1, '#583d21');
        g.r(3, row + 1, 14, 1, lv >= 2 ? '#e2b74a' : '#b8c352');
      }
      g.r(2, 9, 16, 1, '#4b331b');
      // 右上角农舍或风车
      g.outlineBox(12, 5, 5, 5, '#e8d7b6');
      g.pitchedRoof(14, 3, 3, 2, kColor);
      if (lv >= 2) {
        // 风车叶片像素十字/X
        g.p(13, 2, '#fff5db');
        g.p(16, 2, '#fff5db');
        g.p(13, 6, '#fff5db');
        g.p(16, 6, '#fff5db');
      }
      break;
    }

    case 'lumber': {
      g.shadow(3, 16, 14);
      g.outlineBox(4, 10, 8, 6, '#9d6a3e');
      g.pitchedRoof(8, 7, 5, 3, '#6d4c2f');
      // 原木堆
      for (let i = 0; i < 3; i++) {
        g.r(12, 14 - i * 2, 5, 1, '#684426');
        g.p(12, 14 - i * 2, '#d2a874');
        g.p(16, 14 - i * 2, '#d2a874');
      }
      // 树桩与斧刃
      g.r(14, 9, 3, 2, '#b98952');
      g.p(15, 7, '#cfd8de');
      g.p(15, 8, '#784c27');
      break;
    }

    case 'quarry': {
      g.shadow(3, 16, 14);
      g.r(3, 10, 14, 7, '#646b6b');
      g.r(4, 11, 12, 5, '#474c4c');
      // 采出石块
      g.outlineBox(5, 12, 4, 3, stone);
      g.outlineBox(10, 13, 4, 3, '#c9c2b5');
      // 木吊架
      g.r(13, 6, 1, 7, timber);
      g.r(9, 6, 5, 1, timber);
      g.r(10, 7, 1, 3, '#dfd3ba');
      break;
    }

    case 'mine': {
      g.shadow(3, 16, 14);
      // 岩山丘
      g.pitchedRoof(10, 4, 8, 7, '#667172');
      g.r(3, 11, 14, 6, '#565e60');
      // 洞口+木框
      g.r(7, 10, 6, 6, '#80532e');
      g.r(8, 11, 4, 5, '#191616');
      // 铁轨与矿石闪光
      g.r(9, 16, 2, 2, '#9fa8ad');
      g.p(6, 13, gold);
      g.p(14, 12, '#9bc1d1');
      break;
    }

    case 'granary': {
      g.shadow(4, 17, 12);
      g.outlineBox(6, 8, 8, 8, '#dfc694');
      g.r(6, 11, 8, 1, '#9c7848');
      g.r(6, 14, 8, 1, '#9c7848');
      g.pitchedRoof(10, 4, 5, 4, kColor);
      if (lv >= 2) {
        g.outlineBox(13, 10, 4, 6, '#d4b57f');
        g.pitchedRoof(15, 7, 3, 3, gold);
      }
      // 粮袋
      g.r(4, 14, 2, 2, '#f2dfb3');
      break;
    }

    case 'market': {
      g.shadow(3, 16, 14);
      g.outlineBox(4, 10, 12, 6, '#e5d4b1');
      // 红白/国色条纹棚顶
      for (let x = 3; x <= 16; x++) {
        g.r(x, 7, 1, 3, (x % 2 === 0) ? kColor : '#f7f0df');
      }
      g.r(3, 6, 14, 1, '#2d1c10');
      g.r(3, 10, 14, 1, '#4b331f');
      // 摊位货物与金秤
      g.r(5, 13, 3, 2, '#8b5b34');
      g.r(10, 13, 3, 2, gold);
      if (lv >= 2) g.banner(16, 7, 4, gold);
      break;
    }

    case 'barracks': {
      g.shadow(3, 17, 14);
      g.outlineBox(4, 8, 12, 8, '#8c8376');
      // 城垛
      for (let x = 4; x <= 14; x += 3) g.r(x, 6, 2, 2, stone);
      g.r(8, 12, 4, 4, '#5a361b');
      // 双盾徽
      g.r(5, 10, 2, 2, kColor);
      g.r(13, 10, 2, 2, kColor);
      g.banner(10, 6, 4, kColor);
      break;
    }

    case 'smithy': {
      g.shadow(3, 16, 14);
      g.outlineBox(4, 9, 10, 7, '#7d756c');
      g.pitchedRoof(9, 6, 6, 3, '#524b45');
      // 烟囱与炉火
      g.r(5, 4, 3, 3, '#4c4640');
      g.p(6, 2, '#cdd4d0');
      g.r(6, 13, 3, 3, '#ff6d28');
      g.p(7, 14, '#ffe57a');
      // 铁砧
      g.r(14, 13, 3, 2, '#3d454d');
      g.r(15, 15, 1, 2, '#2d3339');
      break;
    }

    case 'watchtower': {
      g.shadow(5, 17, 10);
      g.outlineBox(7, 6, 6, 11, stone);
      g.r(7, 10, 6, 1, stoneDark);
      g.r(6, 4, 8, 3, stoneDark);
      g.r(6, 3, 2, 1, stone);
      g.r(9, 3, 2, 1, stone);
      g.r(12, 3, 2, 1, stone);
      // 烽火盆
      g.r(9, 4, 2, 1, '#ff7d2c');
      g.banner(14, 6, 5, kColor);
      break;
    }

    case 'walls': {
      g.shadow(2, 16, 16);
      g.outlineBox(2, 8, 16, 7, '#999286');
      g.r(2, 11, 16, 1, stoneDark);
      for (let x = 2; x <= 15; x += 3) g.r(x, 6, 2, 2, stone);
      g.r(8, 11, 4, 4, '#4c301c');
      g.banner(4, 6, 4, kColor);
      break;
    }

    case 'school': {
      g.shadow(3, 17, 14);
      g.outlineBox(4, 9, 12, 7, '#efe2c3');
      g.r(5, 10, 1, 6, '#9c3a2b');
      g.r(14, 10, 1, 6, '#9c3a2b');
      g.r(8, 11, 4, 2, winWarm);
      g.pitchedRoof(10, 5, 7, 4, '#366f73');
      g.r(8, 4, 4, 1, gold);
      break;
    }

    case 'healer': {
      g.shadow(4, 17, 12);
      g.outlineBox(5, 9, 10, 7, '#f8f2e4');
      g.pitchedRoof(10, 5, 6, 4, '#3e7c64');
      // 翡翠十字符标
      g.r(9, 11, 2, 4, '#3f966f');
      g.r(8, 12, 4, 2, '#3f966f');
      break;
    }

    case 'temple': {
      g.shadow(3, 17, 14);
      g.outlineBox(4, 14, 12, 3, stone);
      g.outlineBox(6, 9, 8, 5, '#e8cda0');
      g.r(9, 11, 2, 3, '#61341a');
      g.pitchedRoof(10, 6, 6, 3, '#b8762c');
      g.pitchedRoof(10, 3, 4, 3, gold);
      g.r(9, 1, 2, 2, gold);
      break;
    }

    case 'dock': {
      // 水边浅波纹 + 延伸橡木栈桥 + 起重吊臂 + 帆标
      g.r(2, 13, 16, 4, 'rgba(210,245,244,0.35)');
      g.outlineBox(3, 10, 14, 3, '#8b5e34');
      for (let x = 4; x <= 14; x += 3) {
        g.r(x, 13, 1, 3, '#5c3c1e');
        g.r(x + 1, 10, 1, 3, '#724b29');
      }
      g.r(5, 4, 1, 6, '#5c3c1e');
      g.r(5, 4, 6, 1, '#5c3c1e');
      g.r(10, 5, 1, 3, '#e8dcc0');
      g.r(12, 7, 3, 3, kColor);
      break;
    }

    default: {
      g.shadow(5, 16, 10);
      g.outlineBox(6, 10, 8, 6, cream);
      g.pitchedRoof(10, 6, 5, 4, kColor);
      break;
    }
  }
}

// ---------------- 奇观精细像素画（32×32 网格） ----------------
function drawWonderPixels(g, wonderId, kColor) {
  const r = g.r;
  const p = g.p;
  const gold = '#e4af3d';
  const goldHi = '#ffe393';
  const goldLo = '#9a681a';
  const goldDeep = '#6f4810';
  const stone = '#b8b0a0';
  const stoneHi = '#d7cfbe';
  const stoneLo = '#7e7667';
  const stoneDeep = '#5a5246';
  const dark = '#22150c';
  const cream = '#f4e8ce';
  const creamLo = '#d4be95';
  const wood = '#8c5a33';
  const woodDark = '#55351c';
  const fire = '#ff8a2c';
  const fireHi = '#ffe37a';
  const sky = '#5a9ed0';
  const kDark = mixHex(kColor, '#1c0f08', 0.38);
  const kLight = mixHex(kColor, '#fff4d8', 0.28);

  const dither = (x, y, w, h, col, step = 2) => {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x + ((yy % step === 0) ? 0 : 1); xx < x + w; xx += step) {
        if (xx >= 0 && yy >= 0 && xx < 32 && yy < 32) p(xx, yy, col);
      }
    }
  };
  const star = (x, y, col = goldHi) => {
    p(x, y, col);
    p(x - 1, y, gold); p(x + 1, y, gold); p(x, y - 1, gold); p(x, y + 1, gold);
  };
  const littleBanner = (x, y, w, h) => {
    r(x, y, w, h, kColor);
    r(x, y, w, 1, kLight);
    r(x, y + h - 1, w, 1, kDark);
    for (let i = 0; i < h; i++) p(x, y + i, kDark);
  };
  const drawCandle = (x, y) => {
    r(x, y, 1, 2, cream);
    p(x, y - 1, fireHi);
    p(x, y - 2, fire);
  };
  const base = (x, y, w, h = 4) => {
    r(x - 1, y - 1, w + 2, h + 1, dark);
    r(x, y, w, h, stone);
    r(x, y, w, 1, stoneHi);
    r(x, y + h - 1, w, 1, stoneLo);
    r(x + 1, y + h, w - 2, 1, stoneDeep);
  };
  const column = (x, y, h) => {
    r(x - 1, y - 1, 4, 1, dark);
    r(x, y - 1, 2, 1, gold);
    r(x, y, 2, h, cream);
    r(x + 1, y, 1, h, creamLo);
    p(x, y, cream); p(x, y + 1, goldHi);
    r(x - 1, y + h, 4, 1, dark);
    r(x, y + h, 2, 1, stoneLo);
  };
  const pane = (x, y, w = 2, h = 2, col = '#f3c861') => {
    r(x - 1, y - 1, w + 2, h + 2, dark);
    r(x, y, w, h, col);
    p(x, y, '#fff6c8');
    if (w > 1 && h > 1) p(x + w - 1, y + h - 1, goldLo);
  };
  const dome = (cx, topY, baseY, half, cHi, cMid, cLo) => {
    for (let y = topY; y <= baseY; y++) {
      const t = (y - topY) / Math.max(1, baseY - topY);
      const hw = Math.round(Math.sqrt(Math.max(0, 1 - Math.pow(1 - t, 2))) * half);
      for (let x = cx - hw; x <= cx + hw; x++) {
        let col = cMid;
        if (x <= cx - Math.max(1, Math.floor(hw * 0.4))) col = cHi;
        else if (x >= cx + Math.max(1, Math.floor(hw * 0.3))) col = cLo;
        p(x, y, col);
      }
    }
  };
  const waves = (x0, y0, w, h, c1 = sky, c2 = '#bfe9ff') => {
    for (let yy = y0; yy < y0 + h; yy++) {
      for (let xx = x0; xx < x0 + w; xx++) {
        const k = (xx + yy * 3) % 5;
        p(xx, yy, k === 0 ? c2 : (k === 2 ? '#3e7fab' : c1));
      }
    }
  };

  if (wonderId === 'sky_altar') {
    // 通天圣坛：层叠石台 + 鎏金观星环 + 圣火与星辉
    g.shadow(3, 28, 26);
    r(3, 26, 26, 4, dark);
    r(4, 26, 24, 3, stoneLo);
    r(4, 26, 24, 1, stoneHi);
    r(5, 29, 22, 1, stoneDeep);
    // 台阶
    for (let i = 0; i < 4; i++) {
      r(13, 27 + (i > 1 ? 1 : 0), 6, 1, i % 2 ? stoneHi : stone);
    }
    // 第二层台
    r(6, 22, 20, 5, dark);
    r(7, 22, 18, 4, stone);
    r(7, 22, 18, 1, stoneHi);
    r(8, 25, 16, 1, stoneLo);
    // 台座金纹
    r(8, 23, 16, 1, goldLo);
    for (let x = 9; x <= 22; x += 3) p(x, 24, gold);
    // 第三层祭坛
    r(10, 18, 12, 5, dark);
    r(11, 18, 10, 4, cream);
    r(11, 18, 10, 1, goldHi);
    r(12, 21, 8, 1, creamLo);
    r(12, 19, 1, 3, gold);
    r(19, 19, 1, 3, gold);
    // 两侧火盆
    r(6, 19, 3, 4, dark); r(7, 19, 1, 4, stoneLo); r(6, 18, 3, 1, goldLo);
    r(23, 19, 3, 4, dark); r(24, 19, 1, 4, stoneLo); r(23, 18, 3, 1, goldLo);
    p(7, 17, fireHi); p(7, 16, fire); p(8, 17, fire); p(6, 17, fire);
    p(24, 17, fireHi); p(24, 16, fire); p(23, 17, fire); p(25, 17, fire);
    // 中央石柱与星图盘
    r(14, 11, 4, 7, dark);
    r(15, 11, 2, 6, cream);
    r(16, 11, 1, 6, creamLo);
    r(14, 14, 4, 1, gold);
    r(15, 17, 2, 1, goldLo);
    // 鎏金观星环（圆环+内环）
    for (let y = 3; y <= 14; y++) {
      for (let x = 9; x <= 23; x++) {
        const dx = x - 16, dy = y - 9;
        const d2 = dx * dx + dy * dy;
        if (d2 >= 28 && d2 <= 44) {
          const hi = (dx + dy) < 0;
          p(x, y, (x + y) % 3 === 0 ? goldHi : hi ? gold : goldLo);
        } else if (d2 >= 10 && d2 <= 15) {
          p(x, y, (x + y) % 2 ? gold : goldHi);
        }
      }
    }
    // 星盘轴与天青宝石
    r(15, 8, 3, 3, '#3a6e96'); r(16, 8, 1, 1, '#bfe9ff'); r(15, 9, 3, 1, '#8ecdf2');
    r(14, 9, 1, 1, goldHi); r(18, 9, 1, 1, goldHi); r(16, 6, 1, 1, goldHi); r(16, 12, 1, 1, goldHi);
    // 顶部尖塔与星辉
    r(15, 2, 2, 3, gold); p(15, 1, goldHi); p(16, 1, goldHi); p(14, 2, goldLo); p(17, 2, goldLo);
    p(15, 2, goldHi); p(16, 3, goldLo);
    // 圣坛两侧垂幡（国色）
    r(9, 12, 1, 8, woodDark); r(9, 12, 4, 1, woodDark);
    littleBanner(10, 13, 2, 5);
    r(23, 12, 1, 8, woodDark); r(19, 12, 4, 1, woodDark);
    littleBanner(20, 13, 2, 5);
    // 星屑与微光
    star(5, 8); star(27, 7); star(8, 4, '#bfe9ff'); star(24, 13, '#bfe9ff');
    p(11, 5, '#bfe9ff'); p(21, 4, goldHi); p(4, 19, '#bfe9ff'); p(28, 20, goldHi);
    dither(4, 30, 24, 1, stoneDeep, 3);
  } else if (wonderId === 'war_colossus') {
    // 战神巨像：青铜甲胄立像、国色披风、长矛与圆盾
    g.shadow(2, 28, 28);
    // 石基座
    r(3, 25, 26, 5, dark);
    r(4, 25, 24, 4, stone);
    r(4, 25, 24, 1, stoneHi);
    r(5, 28, 22, 1, stoneLo);
    r(7, 26, 18, 1, goldLo);
    for (let x = 8; x <= 24; x += 4) p(x, 27, gold);
    r(4, 26, 1, 3, stoneLo); r(27, 26, 1, 3, stoneLo);
    // 披风（后层，国色暗部）
    r(8, 9, 16, 15, kDark);
    r(7, 13, 2, 12, kDark);
    r(23, 12, 2, 13, kDark);
    r(7, 24, 14, 1, mixHex(kColor, '#1c0f08', 0.55));
    p(8, 12, kColor); p(23, 11, kColor);
    // 双腿与战靴
    r(11, 20, 4, 5, '#7e5c2e'); r(18, 20, 4, 5, '#7e5c2e');
    r(11, 20, 2, 5, '#b98a45'); r(18, 20, 2, 5, '#b98a45');
    r(11, 24, 4, 2, '#4f3a23'); r(18, 24, 4, 2, '#4f3a23');
    r(12, 22, 2, 1, goldLo); r(19, 22, 2, 1, goldLo);
    // 躯干胸甲
    r(10, 11, 13, 10, dark);
    r(11, 11, 11, 9, '#a87834');
    r(11, 11, 4, 8, '#d6a654');
    r(18, 12, 4, 8, '#765021');
    // 国色战袍斜带与金饰
    r(12, 12, 9, 1, kColor);
    r(12, 12, 2, 8, kColor);
    r(15, 14, 4, 4, '#7b5a2c');
    r(16, 15, 2, 2, goldHi);
    r(11, 19, 11, 1, goldLo);
    r(15, 19, 3, 2, gold);
    p(16, 20, goldHi);
    // 肩甲（左右）
    r(6, 9, 6, 5, dark); r(7, 9, 5, 4, '#c09043'); r(7, 9, 5, 1, goldHi);
    r(7, 12, 4, 1, '#765021');
    r(20, 9, 6, 5, dark); r(20, 9, 5, 4, '#a87834'); r(20, 9, 5, 1, gold);
    r(20, 12, 4, 1, '#765021');
    p(9, 10, goldHi); p(22, 10, goldHi);
    // 手臂与护腕
    r(5, 13, 4, 7, dark); r(6, 13, 3, 6, '#9c6e31'); r(6, 16, 2, 1, gold);
    r(23, 13, 4, 7, dark); r(23, 13, 3, 6, '#8c602b'); r(24, 16, 2, 1, gold);
    // 圆盾（左手，国色盾面+金边+星徽）
    r(2, 13, 7, 8, dark);
    r(3, 13, 5, 7, kColor);
    for (let y = 13; y <= 19; y++) { p(3, y, kLight); p(7, y, kDark); }
    r(4, 14, 3, 1, gold); r(4, 18, 3, 1, goldLo); p(5, 16, goldHi); p(4, 16, gold); p(6, 16, gold); p(5, 15, gold); p(5, 17, gold);
    // 长矛（右手）
    r(26, 3, 1, 24, wood);
    for (let y = 3; y <= 25; y += 4) p(26, y, '#b58551');
    r(25, 1, 3, 4, dark);
    r(26, 1, 1, 4, '#c9d2da');
    p(26, 0, '#f4f8fb');
    r(25, 2, 1, 2, '#8d99a4'); r(27, 2, 1, 2, '#8d99a4');
    r(25, 5, 3, 1, gold);
    // 矛杆小旗（国色）
    r(27, 7, 3, 1, woodDark);
    littleBanner(28, 8, 2, 5);
    // 头部头盔
    r(13, 5, 7, 6, dark);
    r(14, 5, 5, 5, '#c09043');
    r(14, 5, 5, 1, goldHi);
    r(14, 8, 5, 2, '#8b6028');
    r(16, 6, 2, 4, '#6f4a1f');
    p(15, 8, '#ffdf6e'); p(17, 8, '#ffdf6e');
    r(15, 4, 3, 1, kColor); r(16, 3, 1, 1, kColor);
    r(12, 7, 1, 2, goldLo); r(20, 7, 1, 2, goldLo);
    // 微光/磨痕
    star(24, 4, goldHi);
    p(9, 15, goldHi); p(21, 16, '#e6ba68'); p(13, 13, '#f0cd84');
    dither(4, 29, 24, 1, stoneDeep, 3);
  } else if (wonderId === 'unity_sanctum') {
    // 万民圣殿：鎏金穹顶 + 列柱门廊 + 圣火灯 + 国色旗幡
    g.shadow(2, 29, 28);
    // 台基与台阶
    r(2, 25, 28, 5, dark);
    r(3, 25, 26, 4, stone);
    r(3, 25, 26, 1, stoneHi);
    r(4, 28, 24, 1, stoneLo);
    for (let i = 0; i < 4; i++) r(13, 26 + (i > 1 ? 1 : 0), 6, 1, i % 2 ? stoneHi : stoneLo);
    r(5, 26, 22, 1, creamLo);
    // 侧塔（左右）
    r(2, 11, 5, 14, dark); r(3, 10, 3, 15, cream);
    r(3, 10, 3, 1, stoneHi); r(4, 13, 1, 10, creamLo);
    g.pitchedRoof(4, 6, 3, 4, kColor);
    r(26, 11, 4, 14, dark);
    r(26, 10, 3, 15, cream);
    r(27, 13, 1, 10, creamLo);
    g.pitchedRoof(27, 6, 3, 4, kColor);
    p(4, 15, goldHi); p(27, 15, goldHi);
    // 主殿后墙与列柱
    r(7, 13, 18, 12, dark);
    r(8, 14, 16, 10, '#4b2e1d');
    // 侧窗彩光
    r(8, 16, 2, 4, '#f3c861'); r(22, 16, 2, 4, '#f3c861');
    p(8, 17, '#fff3bd'); p(22, 17, '#fff3bd');
    // 六根列柱
    for (const cx of [6, 10, 14, 17, 21, 25]) {
      r(cx, 14, 2, 11, dark);
      r(cx, 14, 1, 10, cream);
      r(cx + 1, 14, 1, 10, creamLo);
      r(cx - 1, 13, 4, 1, goldLo);
      r(cx - 1, 13, 4, 1, gold);
      r(cx - 1, 24, 4, 1, stoneLo);
      p(cx, 14, goldHi);
    }
    // 中央圣门
    r(14, 19, 4, 6, dark);
    r(15, 20, 2, 5, '#6a3f1f');
    r(15, 20, 1, 5, gold); p(16, 22, goldHi);
    // 檐部金带与三角楣
    r(7, 12, 18, 2, gold);
    r(7, 12, 18, 1, goldHi);
    r(10, 10, 12, 2, goldLo);
    r(13, 9, 6, 1, gold);
    // 大穹顶（金面像素渐变+高光+国色饰带）
    for (let y = 2; y <= 10; y++) {
      const t = (y - 2) / 8;
      const half = Math.round(Math.sqrt(Math.max(0, 1 - Math.pow(1 - t, 2))) * 10);
      for (let x = 16 - half; x <= 15 + half; x++) {
        if (x < 6 || x > 25) continue;
        let col = gold;
        if (x <= 16 - Math.max(1, Math.floor(half * 0.45))) col = goldHi;
        else if (x >= 16 + Math.max(1, Math.floor(half * 0.35))) col = goldLo;
        p(x, y, col);
      }
    }
    r(9, 8, 14, 1, kColor); // 穹顶国色饰带
    r(11, 7, 10, 1, kDark);
    r(15, 0, 2, 3, goldLo); p(16, 0, goldHi); p(15, 1, gold);
    r(16, 2, 1, 2, gold);
    // 穹顶顶星与两侧灯盏
    star(16, 1, goldHi);
    drawCandle(5, 14); drawCandle(26, 14);
    // 垂下旗幡（国色）
    r(8, 15, 1, 1, woodDark); littleBanner(9, 15, 2, 5);
    r(23, 15, 1, 1, woodDark); littleBanner(20, 15, 2, 5);
    // 庭院圣火盆
    r(11, 24, 3, 1, goldLo); r(18, 24, 3, 1, goldLo);
    p(12, 23, fireHi); p(12, 22, fire); p(19, 23, fireHi); p(19, 22, fire);
    // 白鸽与微光
    p(5, 6, '#fff7e4'); p(4, 5, '#fff7e4'); p(27, 5, '#fff7e4'); p(28, 4, '#fff7e4');
    star(7, 4, goldHi); star(25, 8, '#bfe9ff'); p(29, 16, goldHi); p(2, 17, goldHi);
    dither(4, 29, 24, 1, stoneDeep, 3);
  } else if (wonderId === 'grand_library') {
    // 大图书馆：蓝瓦长殿、列柱回廊、金书徽章
    g.shadow(2, 28, 28);
    base(2, 25, 28, 5);
    r(12, 26, 8, 3, dark); r(13, 26, 6, 1, stoneHi); r(13, 27, 6, 1, stone); r(13, 28, 6, 1, stoneLo);
    r(5, 12, 22, 13, dark);
    r(6, 13, 20, 11, cream);
    r(6, 13, 20, 2, creamLo);
    for (let x = 7; x <= 25; x += 3) column(x, 14, 9);
    for (let x = 9; x <= 22; x += 6) {
      pane(x, 16, 3, 3, '#f3c861');
      p(x + 1, 17, '#fff6c8');
      r(x - 1, 19, 5, 1, goldLo);
    }
    r(14, 20, 4, 4, dark); r(15, 21, 2, 3, '#6a3f1f'); p(16, 22, goldHi);
    // 檐部与蓝瓦大屋顶
    r(5, 11, 22, 2, gold);
    r(5, 11, 22, 1, goldHi);
    g.pitchedRoof(16, 6, 13, 5, '#3b668d');
    r(9, 6, 14, 1, kColor);
    // 山花与金书徽章
    r(11, 9, 10, 2, cream);
    r(13, 7, 6, 2, creamLo);
    for (let i = 0; i < 5; i++) { p(13 + i, 8, '#fff6c8'); p(13 + i, 9, gold); }
    p(15, 8, goldHi); p(16, 8, goldHi); p(15, 9, goldLo); p(16, 9, goldLo);
    // 卷轴、书堆与旗幡
    r(4, 19, 2, 6, woodDark); littleBanner(5, 19, 2, 5);
    r(26, 19, 2, 6, woodDark); littleBanner(26, 19, 2, 5);
    r(8, 23, 3, 2, '#8c2f2b'); p(9, 23, '#f0d08a'); p(9, 24, '#fff6c8');
    r(21, 23, 3, 2, '#2f5f8c'); p(22, 23, '#f0d08a');
    drawCandle(8, 13); drawCandle(24, 13);
    star(4, 7, '#bfe9ff'); star(28, 5, goldHi); p(6, 5, '#bfe9ff'); p(27, 8, goldHi);
    dither(3, 29, 26, 1, stoneDeep, 3);
  } else if (wonderId === 'golden_vault') {
    // 黄金宝库：金穹圆库、机关金库门、金币与宝石
    g.shadow(2, 28, 28);
    base(2, 25, 28, 5);
    r(4, 13, 24, 12, dark);
    r(5, 14, 22, 10, creamLo);
    r(5, 14, 22, 2, cream);
    for (let x = 6; x <= 24; x += 6) column(x, 15, 8);
    // 金穹
    dome(16, 4, 13, 11, goldHi, gold, goldLo);
    r(7, 10, 18, 1, kColor);
    r(7, 11, 18, 2, goldLo);
    r(7, 11, 18, 1, gold);
    r(15, 1, 2, 3, gold); p(16, 0, goldHi); star(16, 2, goldHi);
    // 中央圆形金库门
    for (let y = 15; y <= 23; y++) {
      for (let x = 11; x <= 21; x++) {
        const dx = x - 16, dy = y - 19;
        const d2 = dx * dx + dy * dy;
        if (d2 <= 29) {
          let col = d2 >= 20 ? gold : '#46525c';
          if (d2 >= 24 && dx < 0) col = goldHi;
          if (d2 <= 6) col = goldLo;
          if (d2 <= 2) col = goldHi;
          p(x, y, col);
        }
      }
    }
    for (let a = 0; a < 8; a++) {
      const ang = a * Math.PI / 4;
      p(Math.round(16 + Math.cos(ang) * 3.2), Math.round(19 + Math.sin(ang) * 3.2), goldHi);
    }
    r(8, 22, 3, 2, dark); p(8, 22, gold); p(10, 22, goldHi); p(9, 23, gold);
    r(22, 22, 3, 2, dark); p(22, 22, goldHi); p(24, 22, gold); p(23, 23, gold);
    // 金币堆与宝石
    r(4, 23, 4, 2, goldLo); p(4, 23, gold); p(6, 23, goldHi); p(5, 24, gold); r(3, 24, 6, 1, goldLo);
    r(22, 23, 5, 2, goldLo); p(23, 23, goldHi); p(25, 23, gold); p(24, 24, gold); r(21, 24, 7, 1, goldLo);
    r(8, 16, 2, 2, '#c0392b'); p(8, 16, '#ff8a7a');
    r(23, 17, 2, 2, '#2f6f9e'); p(23, 17, '#a9e4ff');
    r(7, 12, 2, 4, woodDark); littleBanner(8, 12, 2, 4);
    r(24, 12, 2, 4, woodDark); littleBanner(21, 12, 2, 4);
    star(4, 9, goldHi); star(28, 7, goldHi); star(9, 5, '#bfe9ff'); star(23, 4, goldHi);
    dither(3, 29, 26, 1, stoneDeep, 3);
  } else if (wonderId === 'harvest_sanctum') {
    // 丰饶神殿：绿金神殿、巨大麦穗、丰果与田垄
    g.shadow(2, 28, 28);
    base(2, 25, 28, 5);
    for (let x = 3; x <= 28; x += 3) { p(x, 26, '#6f9a3f'); p(x + 1, 26, '#b8c352'); }
    r(6, 13, 20, 12, dark);
    r(7, 14, 18, 10, cream);
    for (const x of [8, 12, 20, 24]) column(x, 15, 8);
    pane(15, 17, 2, 3, '#f3c861');
    r(7, 13, 18, 2, gold);
    g.pitchedRoof(16, 7, 11, 5, '#5c8b3d');
    r(11, 7, 10, 1, gold);
    r(12, 6, 8, 1, goldHi);
    // 中央大麦穗
    r(15, 14, 2, 11, '#8a641c');
    for (let y = 13; y <= 22; y += 2) {
      r(13, y, 2, 1, gold); r(17, y, 2, 1, goldLo);
      p(13, y, goldHi); p(18, y, goldHi);
    }
    r(14, 12, 4, 2, goldHi); p(16, 11, goldHi); p(15, 12, gold); p(17, 12, gold);
    // 麦芒与日轮
    p(14, 10, '#e8d06a'); p(18, 10, '#e8d06a'); p(16, 9, '#fff1a8');
    dome(16, 3, 6, 3, goldHi, gold, goldLo);
    // 丰果与田垄
    r(4, 21, 3, 2, '#4b6e2c'); p(4, 21, '#c0392b'); p(6, 22, '#e8b23a'); p(5, 20, '#f3c861');
    r(25, 21, 3, 2, '#4b6e2c'); p(26, 21, '#c0392b'); p(25, 22, '#e8b23a'); p(27, 20, '#f3c861');
    for (let y = 23; y <= 24; y++) { for (let x = 3; x <= 28; x += 2) p(x, y, y % 2 ? '#b8c352' : '#d4b04c'); }
    r(7, 18, 2, 4, woodDark); littleBanner(8, 18, 2, 4);
    r(24, 18, 2, 4, woodDark); littleBanner(21, 18, 2, 4);
    star(4, 6, goldHi); star(28, 8, goldHi); p(6, 11, '#fff7e4');
    dither(3, 29, 26, 1, stoneDeep, 3);
  } else if (wonderId === 'celestial_forge') {
    // 天工坊：双烟囱熔炉、铁砧、金齿轮与飞溅火星
    g.shadow(2, 28, 28);
    base(2, 25, 28, 5);
    r(5, 12, 22, 13, dark);
    r(6, 13, 20, 11, '#5f666b');
    r(6, 13, 20, 1, '#8d969c');
    for (let x = 8; x <= 25; x += 4) { r(x, 15, 2, 8, '#444c52'); }
    g.pitchedRoof(16, 8, 12, 4, '#3f464b');
    r(8, 8, 16, 1, goldLo);
    // 烟囱与烟
    r(5, 4, 4, 9, dark); r(6, 4, 2, 8, '#6f777c');
    r(23, 4, 4, 9, dark); r(24, 4, 2, 8, '#6f777c');
    r(5, 3, 4, 1, goldLo); r(23, 3, 4, 1, goldLo);
    p(5, 2, '#cfd6d8'); p(3, 1, '#aeb7ba'); p(24, 2, '#cfd6d8'); p(27, 1, '#aeb7ba');
    // 大熔炉炉口
    r(11, 17, 10, 8, dark);
    r(12, 18, 8, 6, '#3b2a20');
    for (let y = 19; y <= 23; y++) {
      for (let x = 13; x <= 19; x++) {
        const d = Math.abs(x - 16) + Math.abs(y - 21);
        if (d <= 3) p(x, y, d <= 1 ? fireHi : fire);
      }
    }
    r(12, 17, 8, 1, goldLo); r(9, 21, 2, 3, '#2f3538'); r(21, 21, 2, 3, '#2f3538');
    // 铁砧与齿轮
    r(4, 21, 5, 2, '#353b3f'); p(4, 21, '#aab4bb'); r(5, 23, 3, 2, '#51595e');
    r(24, 20, 4, 1, gold); r(25, 19, 2, 4, goldLo); p(25, 20, goldHi); p(26, 21, goldHi);
    r(22, 22, 2, 2, '#596166'); p(22, 22, gold);
    // 火星与旗幡
    for (let i = 0; i < 9; i++) { const sx = 9 + (i * 5) % 15; const sy = 11 + (i * 3) % 6; p(sx, sy, i % 2 ? fireHi : fire); }
    r(8, 14, 1, 7, woodDark); littleBanner(7, 14, 2, 5);
    r(23, 14, 1, 7, woodDark); littleBanner(24, 14, 2, 5);
    star(7, 20, goldHi); star(26, 15, fireHi);
    dither(3, 29, 26, 1, stoneDeep, 3);
  } else if (wonderId === 'celestial_bastion') {
    // 天穹巨闸：巍峨双塔城门、垛口、铁闸与圣火
    g.shadow(1, 28, 30);
    base(1, 25, 30, 5);
    // 主城墙
    r(2, 13, 28, 13, dark);
    r(3, 14, 26, 11, stone);
    r(3, 14, 26, 1, stoneHi);
    r(4, 24, 24, 1, stoneLo);
    for (let x = 3; x <= 26; x += 4) { r(x, 6, 3, 8, dark); r(x, 6, 2, 7, '#989181'); r(x, 6, 2, 1, stoneHi); r(x, 11, 2, 1, stoneLo); }
    // 左右塔楼
    r(4, 10, 6, 16, dark); r(5, 10, 4, 15, '#a59d8b'); r(5, 10, 2, 15, stoneHi); r(5, 19, 4, 1, stoneLo);
    r(22, 10, 6, 16, dark); r(23, 10, 4, 15, '#a59d8b'); r(23, 10, 2, 15, stoneHi); r(23, 19, 4, 1, stoneLo);
    for (let x = 5; x <= 8; x += 3) { r(x - 1, 7, 3, 3, dark); r(x, 7, 2, 2, '#989181'); r(x, 7, 1, 1, stoneHi); }
    for (let x = 23; x <= 26; x += 3) { r(x - 1, 7, 3, 3, dark); r(x, 7, 2, 2, '#989181'); r(x, 7, 1, 1, stoneHi); }
    // 中垛口
    for (let x = 10; x <= 21; x += 4) { r(x, 12, 3, 2, dark); r(x, 12, 2, 1, stoneHi); }
    // 中央大拱门与铁闸
    for (let y = 15; y <= 24; y++) {
      const t = (y - 15) / 9;
      const hw = Math.round(Math.sqrt(Math.max(0, 1 - Math.pow(1 - Math.min(1, t * 1.45), 2))) * 6);
      for (let x = 16 - hw; x <= 15 + hw; x++) p(x, y, x >= 16 - hw && x <= 15 + hw ? '#2b1c12' : stone);
    }
    r(10, 16, 12, 1, goldLo); p(16, 15, goldHi);
    for (let x = 11; x <= 21; x += 2) { r(x, 16, 1, 9, '#515a60'); p(x, 17, '#98a2a8'); }
    for (let y = 18; y <= 24; y += 3) r(10, y, 12, 1, '#3d454a');
    r(15, 19, 2, 2, gold); p(16, 19, goldHi);
    // 窗孔、圣火与旗幡
    r(6, 15, 2, 3, '#2b1c12'); r(24, 15, 2, 3, '#2b1c12');
    p(6, 17, fireHi); p(25, 17, fireHi);
    r(9, 18, 2, 7, woodDark); littleBanner(9, 19, 2, 5);
    r(22, 18, 2, 7, woodDark); littleBanner(21, 19, 2, 5);
    for (let i = 0; i < 7; i++) p(3 + i * 4, 23 + (i % 2), stoneLo);
    star(16, 4, goldHi); star(6, 5, goldHi); star(25, 5, goldHi);
    dither(3, 26, 26, 1, stoneDeep, 3);
  } else if (wonderId === 'merchant_lighthouse') {
    // 万商灯塔：海滨高塔、灯火光束、帆船与金币
    g.shadow(2, 28, 28);
    // 水面
    waves(1, 22, 30, 7);
    // 石基与码头
    base(6, 23, 20, 4);
    r(2, 21, 8, 2, wood); r(3, 21, 1, 2, woodDark); r(5, 21, 1, 2, woodDark); r(7, 21, 1, 2, woodDark);
    // 塔身（国色与奶白相间）
    r(10, 8, 12, 15, dark);
    for (let y = 9; y <= 21; y++) {
      const col = (Math.floor((y - 9) / 2) % 2 === 0) ? cream : kColor;
      r(11, y, 9, 1, col);
      p(11, y, (Math.floor((y - 9) / 2) % 2 === 0) ? '#fff8e4' : kLight);
      p(19, y, (Math.floor((y - 9) / 2) % 2 === 0) ? creamLo : kDark);
    }
    r(10, 9, 12, 1, dark); r(9, 12, 14, 1, dark); r(10, 12, 12, 1, gold);
    r(10, 16, 12, 1, goldLo); r(15, 17, 3, 5, dark); r(16, 17, 1, 4, '#6a3f1f');
    // 灯室与塔顶
    r(11, 5, 10, 4, dark); r(12, 5, 8, 3, '#ffe9a8'); r(13, 6, 6, 2, '#fff7d6');
    r(15, 6, 2, 2, goldHi); r(10, 4, 12, 1, gold); r(12, 3, 8, 1, goldLo); r(14, 2, 4, 1, kColor);
    r(15, 1, 2, 1, goldHi); p(16, 0, goldHi);
    // 灯光光束
    for (let i = 0; i < 4; i++) { p(8 - i, 4 + i, '#fff3bd'); p(7 - i, 3 + i, '#ffe393'); p(23 + i, 4 + i, '#fff3bd'); p(24 + i, 3 + i, '#ffe393'); }
    // 帆船
    r(3, 18, 7, 2, woodDark); r(4, 18, 5, 1, wood); p(6, 17, woodDark);
    r(6, 13, 1, 5, woodDark); r(7, 14, 3, 3, kColor); r(7, 14, 3, 1, kLight); p(7, 16, kDark);
    r(3, 17, 2, 1, kColor);
    // 金币、海鸟与微光
    p(25, 20, gold); p(27, 19, goldHi); p(26, 21, goldLo); p(2, 12, '#fff7e4'); p(1, 11, '#fff7e4');
    star(27, 9, goldHi); star(5, 7, goldHi); star(24, 2, '#bfe9ff');
    dither(7, 26, 18, 1, stoneDeep, 3);
  } else if (wonderId === 'triumphal_arch') {
    // 凯旋门：三孔石拱、鎏金铭文、顶立青铜雕像与桂冠
    g.shadow(2, 28, 28);
    base(2, 25, 28, 5);
    // 左右巨柱
    r(3, 10, 8, 16, dark); r(4, 11, 6, 14, stone); r(4, 11, 2, 14, stoneHi); r(8, 12, 2, 13, stoneLo);
    r(21, 10, 8, 16, dark); r(22, 11, 6, 14, stone); r(22, 11, 2, 14, stoneHi); r(26, 12, 2, 13, stoneLo);
    for (let y = 12; y <= 22; y += 3) { p(5, y, creamLo); p(6, y, creamLo); p(23, y, creamLo); p(24, y, creamLo); }
    r(3, 10, 8, 2, goldLo); r(4, 10, 6, 1, gold); r(21, 10, 8, 2, goldLo); r(22, 10, 6, 1, gold);
    r(3, 24, 8, 1, stoneLo); r(21, 24, 8, 1, stoneLo);
    // 中央拱顶（上拱）
    for (let x = 9; x <= 23; x++) { const d = Math.abs(x - 16); const top = d <= 7 ? 14 - Math.round(Math.sqrt(Math.max(0, 49 - d * d)) * 0.55) : 10; for (let y = Math.min(top, 12); y <= 14; y++) p(x, y, y <= 11 ? stoneHi : stone); }
    r(10, 13, 12, 2, stoneLo);
    // 中央拱洞
    for (let y = 15; y <= 25; y++) {
      const t = (y - 15) / 10;
      const hw = Math.round(Math.sqrt(Math.max(0, 1 - Math.pow(1 - Math.min(1, t * 1.6), 2))) * 5);
      for (let x = 16 - hw; x <= 15 + hw; x++) p(x, y, '#2a1a10');
    }
    r(9, 15, 14, 1, goldLo); p(16, 14, goldHi);
    // 檐部铭文与顶层
    r(7, 6, 18, 4, dark); r(8, 7, 16, 3, cream); r(8, 7, 16, 1, creamLo);
    for (let x = 9; x <= 22; x += 2) p(x, 8, goldDeep);
    r(8, 9, 16, 1, gold);
    // 顶立青铜战车/雕像
    r(13, 4, 6, 2, dark); r(14, 4, 4, 1, '#7b8a78'); r(12, 5, 8, 1, goldLo);
    r(15, 1, 2, 3, '#8ea08a'); p(15, 1, '#d3e8cf'); r(14, 2, 4, 1, gold); p(16, 0, goldHi);
    r(17, 2, 4, 1, woodDark); p(21, 1, goldHi); // 小旗/矛
    // 桂冠、火盆与旗幡
    for (let i = 0; i < 7; i++) { p(6 + (i % 2), 16 + Math.floor(i / 2), '#4f8a4b'); p(24 + (i % 2), 16 + Math.floor(i / 2), '#4f8a4b'); }
    p(7, 14, goldHi); p(24, 14, goldHi);
    drawCandle(4, 12); drawCandle(26, 12);
    r(10, 18, 2, 6, woodDark); littleBanner(10, 18, 2, 5);
    r(21, 18, 2, 6, woodDark); littleBanner(20, 18, 2, 5);
    star(6, 4, goldHi); star(26, 3, goldHi); star(10, 2, '#bfe9ff'); star(28, 14, goldHi);
    dither(3, 29, 26, 1, stoneDeep, 3);
  } else if (wonderId === 'law_stele') {
    // 律法石碑：巨型铭法石碑、鎏金律文、天平徽记与石阶
    g.shadow(3, 28, 26);
    base(2, 25, 28, 5);
    r(12, 26, 8, 3, dark); r(13, 26, 6, 1, stoneHi); r(13, 27, 6, 1, stone); r(13, 28, 6, 1, stoneLo);
    // 主石碑
    r(8, 5, 16, 21, dark);
    r(9, 6, 14, 19, '#a9a596');
    r(9, 6, 3, 19, '#cbc7b7');
    r(20, 7, 3, 18, '#7b7668');
    r(10, 4, 12, 2, '#8d897a'); r(11, 3, 10, 1, '#a9a596'); r(14, 2, 4, 1, goldLo); p(16, 1, goldHi);
    for (let x = 10; x <= 22; x++) { if ((x % 2) === 0) p(x, 11, stoneLo); else p(x, 15, stoneDeep); p(x, 18, '#8d897a'); }
    // 天平徽记
    r(15, 6, 2, 4, gold); r(13, 7, 6, 1, gold); p(12, 8, goldHi); p(19, 8, goldHi); p(12, 9, goldLo); p(19, 9, goldLo); p(16, 10, goldHi);
    // 鎏金律文行
    for (let y = 12; y <= 22; y += 2) {
      r(11, y, 9, 1, y % 4 === 0 ? gold : goldLo);
      for (let x = 12; x <= 19; x += 2) p(x, y, goldHi);
      p(10, y, goldDeep); p(21, y, goldDeep);
    }
    // 两侧守卫柱与灯
    column(4, 14, 11); column(26, 14, 11);
    r(4, 10, 4, 2, goldLo); r(26, 10, 4, 2, goldLo);
    p(5, 9, fireHi); p(27, 9, fireHi); p(5, 8, fire); p(27, 8, fire);
    r(6, 18, 2, 6, woodDark); littleBanner(6, 19, 2, 5);
    r(24, 18, 2, 6, woodDark); littleBanner(24, 19, 2, 5);
    for (let i = 0; i < 8; i++) p(10 + i * 2, 22, i % 2 ? goldHi : goldLo);
    star(8, 3, goldHi); star(24, 2, goldHi); star(16, 13, '#bfe9ff'); star(26, 16, goldHi);
    dither(3, 29, 26, 1, stoneDeep, 3);
  } else if (wonderId === 'armory_reliquary') {
    // 军械圣库：铁脊武库、交叉刀兵、国色大盾与火炬
    g.shadow(2, 28, 28);
    base(2, 25, 28, 5);
    r(4, 12, 24, 13, dark);
    r(5, 13, 22, 11, '#666d72');
    r(5, 13, 22, 1, '#959ea4');
    g.pitchedRoof(16, 8, 13, 4, '#3d4449');
    r(7, 8, 18, 1, goldLo);
    // 交叉长剑与战斧
    for (let i = 0; i < 12; i++) {
      p(8 + i, 9 - Math.floor(i / 3), '#cfd8de'); p(9 + i, 9 - Math.floor(i / 3), '#8c98a2');
      p(24 - i, 9 - Math.floor(i / 3), '#e8eef2'); p(23 - i, 9 - Math.floor(i / 3), '#7c8892');
    }
    r(7, 10, 3, 2, gold); r(23, 10, 3, 2, gold);
    // 武库门窗与立柱
    for (const x of [6, 10, 22, 26]) { r(x, 15, 2, 9, '#41484d'); p(x, 15, '#98a2a8'); p(x + 1, 20, goldLo); }
    r(15, 16, 2, 7, '#2b1c12'); r(15, 16, 2, 1, gold); p(16, 20, goldHi);
    // 中央大盾
    for (let y = 14; y <= 24; y++) {
      const half = y <= 16 ? 6 : Math.max(2, 6 - Math.floor((y - 16) / 2));
      for (let x = 16 - half; x <= 15 + half; x++) {
        let col = kColor;
        if (x === 16 - half || x === 15 + half || y === 14) col = gold;
        else if (x === 15 || x === 16) col = goldHi;
        else if (y === 19) col = goldLo;
        else if (x < 15 && y < 18) col = kLight;
        else if (x > 16 && y > 21) col = kDark;
        p(x, y, col);
      }
    }
    r(15, 17, 2, 5, gold); r(13, 18, 6, 1, gold); p(16, 18, goldHi);
    // 两侧小盾与兵器架
    r(8, 16, 4, 4, dark); r(9, 16, 3, 3, '#8c3028'); p(10, 17, gold);
    r(21, 16, 4, 4, dark); r(21, 16, 3, 3, '#2f5f8c'); p(22, 17, gold);
    for (const x of [7, 9, 23, 25]) { r(x, 20, 1, 4, wood); p(x, 19, '#cfd8de'); }
    // 火炬与旗幡
    drawCandle(7, 14); drawCandle(25, 14);
    r(11, 17, 1, 5, woodDark); littleBanner(11, 18, 2, 4);
    r(20, 17, 1, 5, woodDark); littleBanner(20, 18, 2, 4);
    for (let i = 0; i < 9; i++) p((i * 7 + 5) % 28 + 2, 23 + (i % 2), i % 2 ? '#a9b2b8' : goldLo);
    star(5, 5, goldHi); star(27, 4, goldHi); star(16, 3, '#ffd27a');
    dither(3, 29, 26, 1, stoneDeep, 3);
  } else if (wonderId === 'fountain_of_life') {
    // 生命圣泉：多层水池、灵泉树、飞瀑与白鸽
    g.shadow(2, 28, 28);
    base(2, 25, 28, 5);
    // 下层水池
    r(5, 22, 22, 4, dark); r(6, 22, 20, 3, '#4d8cc0'); r(6, 22, 20, 1, '#9bd6f2');
    for (let x = 7; x <= 25; x += 3) { p(x, 23, '#d8f5ff'); p(x + 1, 24, '#3b75a8'); }
    // 石盆与上层水池
    r(9, 17, 14, 4, dark); r(10, 17, 12, 3, '#6fb3df'); r(10, 17, 12, 1, '#c3ecff');
    r(8, 20, 16, 2, dark); r(9, 20, 14, 1, stoneHi);
    // 中央泉柱
    r(15, 12, 2, 7, dark); r(15, 12, 1, 7, cream); r(16, 13, 1, 6, creamLo);
    r(13, 14, 6, 1, gold); r(14, 15, 4, 1, goldLo); p(15, 11, goldHi); p(16, 11, goldHi);
    // 泉眼水花与瀑布
    r(14, 10, 4, 1, '#d8f5ff');
    for (const x of [12, 19]) {
      for (let y = 11; y <= 20; y++) p(x, y, y % 2 ? '#bfe9ff' : '#6fb3df');
    }
    for (let i = 0; i < 10; i++) p(11 + (i * 3) % 11, 9 - (i % 3), i % 2 ? '#e8fbff' : '#9bd6f2');
    // 灵泉树（左右各一株）
    for (const tx of [5, 26]) {
      r(tx, 14, 2, 8, woodDark); r(tx, 14, 1, 7, '#7a5230');
      for (let y = 8; y <= 13; y++) {
        const hw = y <= 10 ? 3 : 4;
        for (let x = tx + 1 - hw; x <= tx + hw; x++) p(x, y, (x + y) % 3 === 0 ? '#7fc257' : ((x + y) % 2 ? '#4f8a3f' : '#3d6f33'));
      }
      p(tx, 7, '#9ee06b'); p(tx + 1, 7, '#c6f08a');
      p(tx - 1, 12, '#e05a4f'); p(tx + 3, 11, goldHi);
    }
    // 花丛、白鸽与微光
    for (let i = 0; i < 6; i++) { const fx = 8 + i * 3; p(fx, 24, i % 2 ? '#e8d06a' : '#ef8b8b'); p(fx + 1, 24, '#7fc257'); }
    p(11, 5, '#fff7e4'); p(10, 4, '#fff7e4'); p(21, 4, '#fff7e4'); p(22, 3, '#fff7e4');
    star(16, 2, goldHi); star(3, 7, '#bfe9ff'); star(29, 8, '#bfe9ff'); star(16, 13, '#e8fbff');
    dither(3, 29, 26, 1, stoneDeep, 3);
  } else if (wonderId === 'astral_observatory') {
    // 星象台：鎏金天文穹顶、斜伸缩镜、星图与新月
    g.shadow(2, 28, 28);
    base(2, 25, 28, 5);
    r(9, 12, 14, 13, dark);
    r(10, 13, 12, 11, cream);
    r(10, 13, 4, 11, '#f9efd9');
    r(19, 14, 3, 10, creamLo);
    for (let y = 15; y <= 21; y += 3) { r(10, y, 12, 1, goldLo); p(11, y, goldHi); }
    r(14, 18, 4, 6, dark); r(15, 19, 2, 5, '#6a3f1f'); p(16, 20, goldHi);
    pane(11, 15, 2, 2, '#bfe9ff'); pane(19, 15, 2, 2, '#bfe9ff');
    r(8, 12, 16, 1, gold); r(8, 11, 16, 1, dark);
    // 天文穹顶（铜金+蓝缝）
    dome(16, 4, 11, 9, '#f1d284', '#c6923c', '#7c5a22');
    r(10, 8, 12, 1, goldHi);
    r(13, 4, 6, 1, '#3a6e96'); p(14, 3, '#bfe9ff'); p(17, 3, '#bfe9ff');
    r(15, 1, 2, 2, gold); p(16, 0, goldHi);
    // 斜伸缩望远镜
    for (let i = 0; i < 10; i++) { const x = 19 + i; const y = 9 - Math.floor(i * 0.65); r(x, y, 2, 2, dark); r(x, y, 1, 1, i % 2 ? '#dfe7ec' : '#b6c2ca'); }
    r(28, 2, 2, 2, goldHi); p(29, 2, '#fff7d6');
    // 星图、新月与星座连线
    for (const [sx, sy] of [[4, 9], [7, 5], [6, 15], [25, 15], [28, 12], [4, 18], [27, 8]]) star(sx, sy, (sx + sy) % 2 ? '#bfe9ff' : goldHi);
    r(4, 6, 1, 3, '#fff3bd'); p(3, 7, '#fff3bd'); p(5, 6, '#fff3bd'); p(5, 9, '#fff3bd');
    for (const [x, y] of [[20, 6], [22, 4], [24, 7], [25, 4]]) p(x, y, '#bfe9ff');
    r(23, 6, 1, 1, '#fff3bd');
    drawCandle(7, 21); drawCandle(25, 21);
    r(7, 15, 2, 6, woodDark); littleBanner(7, 16, 2, 4);
    r(24, 15, 2, 6, woodDark); littleBanner(24, 16, 2, 4);
    dither(3, 29, 26, 1, stoneDeep, 3);
  } else if (wonderId === 'great_canal') {
    // 大运河：石拱水闸、漕运帆船、碧波与两岸货栈
    g.shadow(1, 29, 30);
    base(1, 25, 30, 5);
    // 河道水面
    for (let y = 17; y <= 25; y++) {
      for (let x = 1; x <= 30; x++) {
        const k = (x * 3 + y * 5) % 7;
        p(x, y, k === 0 ? '#c6efff' : (k === 2 ? '#3c78a8' : (k === 4 ? '#4f91c3' : '#5da3d2')));
      }
    }
    // 两岸石堤
    r(1, 21, 30, 1, stoneHi); r(1, 25, 30, 1, stoneLo);
    for (let x = 2; x <= 29; x += 4) { r(x, 21, 2, 4, '#989181'); p(x, 22, stoneHi); p(x + 1, 23, stoneLo); }
    // 中央石拱闸桥
    for (let x = 8; x <= 22; x++) {
      const d = Math.abs(x - 15);
      const top = 9 + Math.round(Math.sqrt(Math.max(0, 49 - d * d)) * 0.35);
      for (let y = top; y <= 17; y++) {
        const hole = x >= 12 && x <= 18 && y >= 13 && y <= 17;
        p(x, y, hole ? '#2f5f8d' : (y === top ? stoneHi : (y === 12 ? stoneLo : stone)));
      }
    }
    r(7, 8, 16, 1, dark); r(8, 8, 14, 1, gold); r(9, 7, 12, 1, stoneHi);
    r(10, 6, 2, 2, stone); r(19, 6, 2, 2, stone); r(15, 5, 2, 3, gold); p(16, 4, goldHi);
    // 闸门与金齿轮
    r(14, 11, 4, 7, dark); r(15, 11, 2, 6, goldLo); p(15, 12, goldHi); p(16, 15, gold);
    r(5, 13, 2, 8, woodDark); r(23, 13, 2, 8, woodDark);
    p(6, 12, fireHi); p(24, 12, fireHi);
    // 左侧货栈与旗幡
    r(2, 10, 6, 10, dark); r(3, 11, 4, 9, cream); r(3, 11, 4, 1, goldLo);
    g.pitchedRoof(5, 7, 3, 3, kColor);
    pane(4, 13, 2, 2, '#f3c861');
    r(2, 20, 1, 1, woodDark); p(2, 19, gold);
    // 漕运帆船（两艘）
    const boat = (bx, by, sailCol, sailHi) => {
      r(bx, by, 8, 2, woodDark); r(bx + 1, by, 6, 1, wood); p(bx + 1, by - 1, woodDark); p(bx + 6, by - 1, woodDark);
      r(bx + 3, by - 7, 1, 7, woodDark); r(bx + 4, by - 6, 3, 5, sailCol); r(bx + 4, by - 6, 3, 1, sailHi); p(bx + 6, by - 2, kDark);
      p(bx, by - 1, gold); p(bx + 7, by - 1, goldHi);
    };
    boat(3, 22, kColor, kLight);
    boat(20, 19, '#f2e6cb', '#fff8e6');
    // 金币、水纹与微光
    p(11, 23, goldHi); p(12, 24, gold); p(27, 23, gold); p(28, 22, goldHi);
    star(6, 4, goldHi); star(25, 3, goldHi); star(16, 2, '#bfe9ff'); star(28, 10, goldHi);
    dither(2, 26, 28, 1, stoneDeep, 3);
  } else {
    // 通用奇观占位：金顶圣殿
    g.shadow(3, 27, 26);
    r(4, 24, 24, 4, dark); r(5, 24, 22, 3, stone);
    r(9, 13, 14, 11, cream); r(15, 16, 2, 8, '#6a3f1f');
    g.pitchedRoof(16, 5, 12, 8, gold);
    littleBanner(7, 14, 3, 6); littleBanner(22, 14, 3, 6);
  }
}
