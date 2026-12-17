#!/usr/bin/env node
/**
 * Civilbox v0.13.3 像素风 PWA 图标生成脚本（无外部依赖，纯 Node + zlib）
 *
 * 产物：
 * - assets/icons/icon-512.png         (64x64 -> 8x 整数放大，深木鎏金铆钉边框)
 * - assets/icons/icon-192.png         (64x64 -> 3x 整数放大，深木鎏金铆钉边框)
 * - assets/icons/maskable-512.png     (64x64 -> 8x 整数放大，满幅海洋 + 严格 80% 安全区)
 * - assets/icons/apple-touch-icon.png (60x60 居中裁切 -> 3x 精确整数放大 = 180x180，零摩尔纹)
 * - assets/icons/icon-32.png          (原生 32x32 精修像素 favicon)
 * - assets/icon.svg                   (64x64 crispEdges 合并路径矢量，轻量且与 PNG 100% 同源)
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// ============================================================
// 迷你 RGBA 像素画布工具
// ============================================================
function parseHex(hex) {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
    h.length === 8 ? parseInt(h.slice(6, 8), 16) : 255,
  ];
}

class PixelGrid {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.data = new Uint8Array(w * h * 4);
  }
  set(x, y, hex) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.w || iy >= this.h) return;
    const [r, g, b, a] = typeof hex === 'string' ? parseHex(hex) : hex;
    const i = (iy * this.w + ix) * 4;
    if (a === 255) {
      this.data[i] = r;
      this.data[i + 1] = g;
      this.data[i + 2] = b;
      this.data[i + 3] = 255;
    } else if (a > 0) {
      const fa = a / 255;
      this.data[i] = Math.round(r * fa + this.data[i] * (1 - fa));
      this.data[i + 1] = Math.round(g * fa + this.data[i + 1] * (1 - fa));
      this.data[i + 2] = Math.round(b * fa + this.data[i + 2] * (1 - fa));
      this.data[i + 3] = 255;
    }
  }
  get(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return [0, 0, 0, 0];
    const i = (y * this.w + x) * 4;
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]];
  }
  getHex(x, y) {
    const [r, g, b] = this.get(x, y);
    return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  rect(x, y, w, h, hex) {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) this.set(x + dx, y + dy, hex);
    }
  }
  stamp(ox, oy, rows, palette) {
    for (let y = 0; y < rows.length; y++) {
      const row = rows[y];
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (ch === '.' || ch === ' ') continue;
        const col = palette[ch];
        if (col) this.set(ox + x, oy + y, col);
      }
    }
  }
  crop(x0, y0, w, h) {
    const out = new PixelGrid(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) out.set(x, y, this.get(x0 + x, y0 + y));
    }
    return out;
  }
  scaleNearest(factor) {
    const out = new PixelGrid(this.w * factor, this.h * factor);
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const c = this.get(x, y);
        for (let fy = 0; fy < factor; fy++) {
          for (let fx = 0; fx < factor; fx++) {
            out.set(x * factor + fx, y * factor + fy, c);
          }
        }
      }
    }
    return out;
  }
}

// ============================================================
// 纯 Node PNG 编码器（无依赖）
// ============================================================
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(grid) {
  const { w, h, data } = grid;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    raw.set(data.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// 按颜色合并水平游程为超紧凑 crispEdges SVG <path>（从 ~89KB 缩减至 ~14KB）
function encodeSvg(grid) {
  const { w, h } = grid;
  const byColor = new Map();
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      const hex = grid.getHex(x, y);
      let run = 1;
      while (x + run < w && grid.getHex(x + run, y) === hex) run++;
      if (!byColor.has(hex)) byColor.set(hex, []);
      byColor.get(hex).push(`M${x} ${y}h${run}v1h-${run}z`);
      x += run;
    }
  }
  const paths = [];
  for (const [hex, segs] of byColor.entries()) {
    paths.push(`  <path fill="${hex}" d="${segs.join('')}"/>`);
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" shape-rendering="crispEdges">`,
    ...paths,
    '</svg>',
    '',
  ].join('\n');
}

// ============================================================
// 调色板（严格贴合 Civilbox 地图与深木鎏金像素主题）
// ============================================================
const P = {
  // 海洋分层
  seaDeep: '#184762',
  seaMid: '#205e7f',
  seaLight: '#2c799e',
  seaWave: '#4498ba',
  seaFoam: '#aef0f2',
  seaShallow: '#4db3c4',
  seaGlow: '#72d5e0',

  // 3D 岛屿崖壁 & 沙滩 & 草地
  cliffDark: '#5b3c22',
  cliffMid: '#855c37',
  cliffLight: '#ae7e4d',
  sandDark: '#cfa968',
  sand: '#efdca6',
  sandBright: '#fbf1d1',
  grassDark: '#478649',
  grassMid: '#64ab56',
  grassLight: '#85cc67',
  grassSun: '#a9e17f',

  // 树木 & 山脉 & 麦田
  treeDark: '#235235',
  treeMid: '#347344',
  treeLight: '#549f55',
  trunk: '#634125',
  rockDark: '#5d6b73',
  rockMid: '#7f8f97',
  rockLight: '#a6b5bc',
  snow: '#eef6f8',
  snowShade: '#cde0e6',
  soil: '#7c532c',
  wheatDark: '#c98e29',
  wheatMid: '#e8b642',
  wheatLight: '#fae07a',

  // 城堡 / 都城
  outline: '#24160b',
  stoneDark: '#9e8d71',
  stoneMid: '#cbbba0',
  stoneLight: '#ede1c8',
  roofDark: '#8c2a22',
  roofMid: '#c44233',
  roofLight: '#e3634b',
  door: '#3b2414',
  winLit: '#ffdf78',

  // 王冠 & 宝石 & 金边木框
  goldDeep: '#8c5a14',
  goldDark: '#c48622',
  goldMid: '#eab43b',
  goldLight: '#f8d86b',
  goldSpec: '#fff6be',
  rubyDark: '#9b1f27',
  rubyMid: '#e03e44',
  rubyLight: '#ff9696',
  jadeDark: '#1f7a53',
  jadeMid: '#3ec27d',
  jadeLight: '#9cf2bf',

  woodDeep: '#1b1008',
  woodDark: '#2d1c10',
};

// ============================================================
// 绘制 64×64 主视觉：悬浮鎏金王冠 + 3D 浮空像素绿岛 + 红瓦像素王城
// ============================================================
function drawScene64({ framed }) {
  const g = new PixelGrid(64, 64);

  // 1. 分层像素海洋底色（微径向光晕 + 像素棋盘过渡）
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const dx = (x - 31.5) / 30;
      const dy = (y - 31.5) / 30;
      const r = Math.hypot(dx, dy);
      let col = P.seaDeep;
      if (r < 0.72) col = P.seaLight;
      else if (r < 1.02) col = P.seaMid;
      if (r >= 0.68 && r <= 0.76 && ((x + y) & 1) === 0) col = P.seaMid;
      if (r >= 0.96 && r <= 1.06 && ((x + y) & 1) === 0) col = P.seaDeep;
      g.set(x, y, col);
    }
  }

  // 有序像素海浪细纹
  const waves = [
    [9, 10, 4], [48, 9, 5], [11, 20, 3], [51, 19, 4],
    [7, 29, 4], [53, 28, 4], [8, 49, 5], [50, 49, 4],
    [13, 55, 5], [44, 56, 5], [28, 57, 4],
  ];
  for (const [wx, wy, wl] of waves) {
    for (let i = 0; i < wl; i++) g.set(wx + i, wy, P.seaWave);
  }

  // 2. 先精确计算岛屿顶面掩码，确保 3D 崖壁与浅水环零噪点、零毛刺
  const cx = 31.5;
  const cy = 39.5;
  const rx = 19.0;
  const ry = 8.6;
  const coastNoise = (x, y) => {
    const a = Math.atan2((y - cy) * 1.9, x - cx);
    return Math.sin(a * 3 + 0.6) * 0.048 + Math.cos(a * 5 - 0.9) * 0.025;
  };

  const land = Array.from({ length: 64 }, () => new Uint8Array(64));
  const distGrid = Array.from({ length: 64 }, () => new Float32Array(64).fill(9));

  for (let y = 27; y <= 52; y++) {
    for (let x = 9; x <= 54; x++) {
      const d = Math.hypot((x - cx) / rx, (y - cy) / ry) + coastNoise(x, y);
      distGrid[y][x] = d;
      if (d < 1.0) land[y][x] = 1;
    }
  }

  // 2a. 浅水光环（基于岛屿 + 3px 崖壁投影的距离场）
  for (let y = 25; y <= 57; y++) {
    for (let x = 7; x <= 56; x++) {
      let minD = 9;
      for (let dy = -4; dy <= 1; dy++) {
        const sy = y + dy;
        if (sy < 0 || sy >= 64) continue;
        const d = Math.hypot((x - cx) / rx, (sy - cy) / ry) + coastNoise(x, sy);
        if (d < minD) minD = d;
      }
      if (minD < 1.24) g.set(x, y, P.seaShallow);
      if (minD < 1.12) g.set(x, y, P.seaGlow);
    }
  }

  // 2b. 3D 崖壁底座（严格从陆地底缘垂直向下挤出 3px，外加 1px 深描边与白色海沫）
  const cliffDepth = 3;
  for (let x = 9; x <= 54; x++) {
    let bottomY = -1;
    for (let y = 27; y <= 52; y++) {
      if (land[y][x]) bottomY = y;
    }
    if (bottomY < 0) continue;
    for (let k = 1; k <= cliffDepth; k++) {
      const cyy = bottomY + k;
      if (cyy >= 64) continue;
      if (k === cliffDepth) {
        g.set(x, cyy, P.outline);
      } else if (x < cx - 5) {
        g.set(x, cyy, P.cliffLight);
      } else if (x > cx + 7) {
        g.set(x, cyy, P.cliffDark);
      } else {
        g.set(x, cyy, (x % 4 === 0 && k === 2) ? P.cliffDark : P.cliffMid);
      }
    }
    // 崖底白色浪花
    if (bottomY + cliffDepth + 1 < 64 && (x % 2 === 0)) {
      g.set(x, bottomY + cliffDepth + 1, P.seaFoam);
    }
  }
  // 补齐崖壁左右侧立面 1px 描边
  for (let y = 38; y <= 53; y++) {
    for (let x = 9; x <= 54; x++) {
      const isCliff = !land[y][x] && (
        (y >= 1 && land[y - 1][x]) ||
        (y >= 2 && land[y - 2][x]) ||
        (y >= 3 && land[y - 3][x])
      );
      if (!isCliff) continue;
      const leftEmpty = x > 0 && !land[y][x - 1] && !(y >= 1 && land[y - 1][x - 1]) && !(y >= 2 && land[y - 2][x - 1]) && !(y >= 3 && land[y - 3][x - 1]);
      const rightEmpty = x < 63 && !land[y][x + 1] && !(y >= 1 && land[y - 1][x + 1]) && !(y >= 2 && land[y - 2][x + 1]) && !(y >= 3 && land[y - 3][x + 1]);
      if (leftEmpty || rightEmpty) g.set(x, y, P.outline);
    }
  }

  // 2c. 岛屿顶面：沙滩 -> 阶梯绿草（左上受光）
  for (let y = 27; y <= 52; y++) {
    for (let x = 9; x <= 54; x++) {
      if (!land[y][x]) continue;
      const d = distGrid[y][x];
      if (d > 0.85) {
        g.set(x, y, y > cy + 2 ? P.sandDark : (x < cx ? P.sandBright : P.sand));
      } else if (d > 0.72) {
        g.set(x, y, y > cy + 1 ? P.grassDark : P.grassMid);
      } else {
        const sun = (x - 24) * 0.04 + (y - 35) * 0.08;
        if (sun < 0.05) g.set(x, y, P.grassSun);
        else if (sun < 0.55) g.set(x, y, P.grassLight);
        else g.set(x, y, P.grassMid);
      }
    }
  }

  // 蜿蜒石板小径（从王城大门通往南部码头）
  const roadPts = [
    [31, 39], [32, 39], [31, 40], [32, 40],
    [32, 41], [33, 41], [33, 42], [34, 42],
    [33, 43], [34, 43], [32, 44], [33, 44],
    [32, 45], [33, 45], [32, 46],
  ];
  for (const [rxp, ryp] of roadPts) {
    g.set(rxp, ryp, (rxp + ryp) % 2 === 0 ? P.sand : P.sandDark);
  }
  // 南部迷你木头栈桥码头
  g.rect(31, 47, 3, 2, P.cliffLight);
  g.set(31, 49, P.outline);
  g.set(33, 49, P.outline);

  // 3. 后排左侧：雪顶像素山脉
  const mountain = [
    '.....OO......',
    '....OSSOO....',
    '...OSSSSSO...',
    '..OSsSMmSsO..',
    '.OMMMmMMmMOO.',
    'OMMmMDMMmDMMO',
    'OMmDDMDMmDDMO',
  ];
  g.stamp(14, 28, mountain, {
    O: P.outline,
    S: P.snow,
    s: P.snowShade,
    M: P.rockLight,
    m: P.rockMid,
    D: P.rockDark,
  });

  // 4. 岛屿中央：精致对称的红瓦像素帝国王城（无杂点、暖光窗洞、双侧箭塔 + 金顶王旗）
  const castle = [
    '.......O.......',
    '......OGO......',
    '.....OrRRO.....',
    '....OrrRRrO....',
    '...OrrrRRRRO...',
    '..OOdddddddOO..',
    '.OrrOLLLLDOrrO.',
    '.ORrOLwLwDORrO.',
    '.OOOOLMMMDROOO.',
    '.OLLOLLMDLOLLO.',
    '.OLMOLoOoLOLMO.',
    '.OLMOLoOoLOLMO.',
    '.OOOOOOOOOOOOO.',
  ];
  // 修正第 8 行右侧屋檐石墙为干净的 OOOOLMMMDOOOO
  castle[8] = '.OOOOLMMMDOOOO.';
  g.stamp(24, 26, castle, {
    O: P.outline,
    G: P.goldSpec,
    R: P.roofLight,
    r: P.roofMid,
    d: P.roofDark,
    L: P.stoneLight,
    M: P.stoneMid,
    D: P.stoneDark,
    o: P.door,
    w: P.door,
  });
  // 王城塔尖右侧飘扬的迷你朱红鎏金旗帜
  g.set(32, 26, P.roofLight);
  g.set(33, 26, P.goldLight);
  g.set(32, 27, P.roofMid);
  // 城塔双侧小窗微亮琥珀光，增色层次
  g.set(26, 36, P.stoneDark);
  g.set(36, 36, P.stoneDark);

  // 5. 岛屿两侧：像素松树林 + 精致农庄小屋（比扁平黄块更有文明味！）
  const pine = [
    '..O..',
    '.OLO.',
    'OLMMO',
    'OMDMO',
    '.OTO.',
  ];
  const pinePal = {
    O: P.outline,
    L: P.treeLight,
    M: P.treeMid,
    D: P.treeDark,
    T: P.trunk,
  };
  g.stamp(40, 31, pine, pinePal);
  g.stamp(44, 34, pine, pinePal);
  g.stamp(16, 36, pine, pinePal);
  g.stamp(20, 39, pine, pinePal);

  // 右下有机金色麦田（带土垄边框与起伏禾穗，自然融入草地）
  const farm = [
    '.ssssss.',
    'sWLwWLws',
    'swMswMws',
    'sWLwWLws',
    '.ssssss.',
  ];
  g.stamp(37, 40, farm, {
    s: P.soil,
    W: P.wheatLight,
    L: P.wheatMid,
    w: P.wheatDark,
    M: P.wheatMid,
  });

  // 6. 顶部核心徽标：端庄华丽的 3 峰帝国像素王冠（居中悬浮，宽 24px × 高 13px）
  const crown = [
    '...........OO...........',
    '..........OSSO..........',
    '..OO......OGGO......OO..',
    '.OSSO....OGGggO....OSSO.',
    '.OGgO...OGGGggGO...OGgO.',
    '..OggO..OGGGggGO..OggO..',
    '..OGggOOGGGggGGGOOggGO..',
    '..OGGGgGGGGggGGGGgGGGO..',
    '..OGGGGGGGGGGGGGGGGGGO..',
    '...OggggJJgRRgJJggggO...',
    '...OGGggJJgRrGJJggGGO...',
    '...ODDDDDDDDDDDDDDDDO...',
    '....OOOOOOOOOOOOOOOO....',
  ];
  g.stamp(20, 10, crown, {
    O: P.outline,
    S: P.goldSpec,
    G: P.goldLight,
    g: P.goldMid,
    D: P.goldDark,
    R: P.rubyLight,
    r: P.rubyMid,
    J: P.jadeMid,
  });
  // 中心红宝石与两侧翠玉高光细节
  g.set(31, 19, P.rubyLight);
  g.set(32, 19, P.rubyMid);
  g.set(31, 20, P.rubyMid);
  g.set(32, 20, P.rubyDark);
  g.set(28, 19, P.jadeLight);
  g.set(29, 19, P.jadeMid);
  g.set(28, 20, P.jadeMid);
  g.set(29, 20, P.jadeDark);
  g.set(34, 19, P.jadeLight);
  g.set(35, 19, P.jadeMid);
  g.set(34, 20, P.jadeMid);
  g.set(35, 20, P.jadeDark);

  // 7. 创世神盒星芒点缀
  const sparkle = (sx, sy) => {
    g.set(sx, sy, P.goldSpec);
    g.set(sx - 1, sy, P.goldLight);
    g.set(sx + 1, sy, P.goldLight);
    g.set(sx, sy - 1, P.goldLight);
    g.set(sx, sy + 1, P.goldLight);
  };
  sparkle(15, 16);
  sparkle(48, 15);
  g.set(17, 23, P.goldSpec);
  g.set(46, 22, P.goldSpec);

  // 8. 边框版：深木外框 + 浮雕鎏金内框 + 四角黄金铆钉
  if (framed) {
    for (let i = 0; i < 64; i++) {
      g.set(i, 0, P.woodDeep);
      g.set(i, 1, P.woodDark);
      g.set(i, 63, P.woodDeep);
      g.set(i, 62, P.woodDark);
      g.set(0, i, P.woodDeep);
      g.set(1, i, P.woodDark);
      g.set(63, i, P.woodDeep);
      g.set(62, i, P.woodDark);
    }
    for (let i = 2; i <= 61; i++) {
      g.set(i, 2, P.goldLight);
      g.set(i, 3, P.goldMid);
      g.set(2, i, P.goldLight);
      g.set(3, i, P.goldMid);
      g.set(i, 60, P.goldMid);
      g.set(i, 61, P.goldDark);
      g.set(60, i, P.goldMid);
      g.set(61, i, P.goldDark);
    }
    for (let i = 4; i <= 59; i++) {
      g.set(i, 4, P.woodDeep);
      g.set(i, 59, P.woodDeep);
      g.set(4, i, P.woodDeep);
      g.set(59, i, P.woodDeep);
    }
    const rivets = [[2, 2], [58, 2], [2, 58], [58, 58]];
    for (const [rx0, ry0] of rivets) {
      g.rect(rx0, ry0, 4, 4, P.woodDeep);
      g.rect(rx0 + 1, ry0 + 1, 2, 2, P.goldMid);
      g.set(rx0 + 1, ry0 + 1, P.goldSpec);
      g.set(rx0 + 2, ry0 + 2, P.goldDark);
    }
  }

  return g;
}

// ============================================================
// 原生 32×32 精修 Favicon（小尺寸下轮廓清晰醒目）
// ============================================================
function drawFavicon32() {
  const g = new PixelGrid(32, 32);

  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const r = Math.hypot((x - 15.5) / 14, (y - 15.5) / 14);
      g.set(x, y, r < 0.78 ? P.seaLight : P.seaMid);
    }
  }

  const cx = 15.5;
  const cy = 20.5;
  const land = Array.from({ length: 32 }, () => new Uint8Array(32));
  for (let y = 14; y <= 27; y++) {
    for (let x = 4; x <= 27; x++) {
      const d = Math.hypot((x - cx) / 10.0, (y - cy) / 4.4);
      if (d < 1.22) g.set(x, y, P.seaShallow);
      if (d < 1.0) land[y][x] = 1;
    }
  }
  for (let x = 4; x <= 27; x++) {
    let bottomY = -1;
    for (let y = 14; y <= 27; y++) if (land[y][x]) bottomY = y;
    if (bottomY < 0) continue;
    g.set(x, bottomY + 1, P.cliffMid);
    g.set(x, bottomY + 2, P.outline);
  }
  for (let y = 14; y <= 27; y++) {
    for (let x = 4; x <= 27; x++) {
      if (!land[y][x]) continue;
      const d = Math.hypot((x - cx) / 10.0, (y - cy) / 4.4);
      if (d > 0.82) g.set(x, y, P.sand);
      else if (x < cx && y < cy) g.set(x, y, P.grassSun);
      else g.set(x, y, y > cy ? P.grassDark : P.grassLight);
    }
  }

  const miniCastle = [
    '...O...',
    '..ORO..',
    '.ORRRO.',
    '.OLLLO.',
    '.OLoLO.',
    '.OOOOO.',
  ];
  g.stamp(12, 13, miniCastle, {
    O: P.outline,
    R: P.roofLight,
    L: P.stoneLight,
    o: P.door,
  });
  g.rect(8, 17, 2, 2, P.treeMid);
  g.set(8, 17, P.treeLight);
  g.rect(22, 17, 2, 2, P.treeMid);
  g.set(22, 17, P.treeLight);

  const miniCrown = [
    '......OO......',
    '.O...OSSO...O.',
    'OSO..OGgO..OSO',
    'OGgOOGGgGOOgGO',
    'OGGGGGGGGGGGGO',
    '.OgJgGRRgGJgO.',
    '.ODDDDDDDDDDO.',
    '..OOOOOOOOOO..',
  ];
  g.stamp(9, 4, miniCrown, {
    O: P.outline,
    S: P.goldSpec,
    G: P.goldLight,
    g: P.goldMid,
    D: P.goldDark,
    R: P.rubyMid,
    J: P.jadeMid,
  });
  g.set(15, 9, P.rubyLight);

  for (let i = 0; i < 32; i++) {
    g.set(i, 0, P.woodDeep);
    g.set(i, 31, P.woodDeep);
    g.set(0, i, P.woodDeep);
    g.set(31, i, P.woodDeep);
  }
  for (let i = 1; i <= 30; i++) {
    g.set(i, 1, P.goldLight);
    g.set(1, i, P.goldLight);
    g.set(i, 30, P.goldDark);
    g.set(30, i, P.goldDark);
  }
  for (let i = 2; i <= 29; i++) {
    g.set(i, 2, P.woodDeep);
    g.set(i, 29, P.woodDeep);
    g.set(2, i, P.woodDeep);
    g.set(29, i, P.woodDeep);
  }
  g.set(1, 1, P.goldSpec);
  g.set(30, 1, P.goldSpec);
  g.set(1, 30, P.goldSpec);
  g.set(30, 30, P.goldMid);

  return g;
}

// ============================================================
// 输出全部资产
// ============================================================
const outDir = path.join(ROOT, 'assets', 'icons');
fs.mkdirSync(outDir, { recursive: true });

const framed64 = drawScene64({ framed: true });
const maskable64 = drawScene64({ framed: false });
const apple60 = maskable64.crop(2, 2, 60, 60); // 60 * 3 = 180，零缩放摩尔纹
const fav32 = drawFavicon32();

const outputs = [
  { file: path.join(outDir, 'icon-512.png'), buf: encodePng(framed64.scaleNearest(8)) },
  { file: path.join(outDir, 'icon-192.png'), buf: encodePng(framed64.scaleNearest(3)) },
  { file: path.join(outDir, 'maskable-512.png'), buf: encodePng(maskable64.scaleNearest(8)) },
  { file: path.join(outDir, 'apple-touch-icon.png'), buf: encodePng(apple60.scaleNearest(3)) },
  { file: path.join(outDir, 'icon-32.png'), buf: encodePng(fav32) },
  { file: path.join(ROOT, 'assets', 'icon.svg'), buf: Buffer.from(encodeSvg(framed64), 'utf8') },
];

for (const { file, buf } of outputs) {
  fs.writeFileSync(file, buf);
  console.log(`Generated ${path.relative(ROOT, file)} (${buf.length} bytes)`);
}
