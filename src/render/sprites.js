// 程序化像素建筑精灵（20x20 网格硬边像素绘风，无糊边矢量曲线，按国家色着色并缓存）
import { mixHex } from '../data/colors.js';

const GRID = 20;
const PIX = 2;
const SIZE = GRID * PIX; // 40x40 crisp integer pixels
const cache = new Map();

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
