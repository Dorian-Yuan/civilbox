// 海上船队像素图标：军队运输船与商船（参考 WorldBox boat_transport / boat_trading，重绘为 16×13 像素点阵）
// 两套船共用木质船体与硬边像素描边，以帆面、徽记、货箱与船桨区分用途；帆色随国家色着色。
import { mixHex } from '../data/colors.js';

const SHIP_W = 16;

export const SHIP_SPRITES = {
  // 军队运输船：方帆满张、金色十字徽记、顶端金旗、两舷排桨
  transport: {
    rows: [
      '.......gg.......',
      '.......t........',
      '...Ssssssssd....',
      '...Ssssgsssd....',
      '...Sssgggssd....',
      '...Ssssgsssd....',
      '...Ssssssssd....',
      '...ddddddddd....',
      '.ooHHwwwwwwHHoo.',
      'oHHhHHHHHHHHhHHo',
      '.oHHhhhhhhhhHHo.',
      '..o..o..o..o....',
      '................',
    ],
    palette(color) {
      const s = color || '#c94f45';
      return {
        o: '#2d1c10', // 描边
        h: '#6b4427', // 船体暗部
        H: '#a87344', // 船体木色
        w: '#d2a06a', // 船沿亮木
        t: '#5a3a22', // 桅杆
        g: '#e8b84a', // 金旗与徽记
        s, S: mixHex(s, '#fff3d0', 0.42), d: mixHex(s, '#24140a', 0.34),
      };
    },
  },
  // 商船：米色条纹帆、船舷两侧货箱、金色小旗
  merchant: {
    rows: [
      '........gg......',
      '........t.......',
      '....SccccccC....',
      '....SccccccC....',
      '....SssssssC....',
      '....SccccccC....',
      '....CccccccC....',
      '....CCCCCCCC....',
      '.bB........bB...',
      '.ooHHHHHHHHHHoo.',
      'oHHHhhhhhhhhHHHo',
      '.ooHHhhhhhhHHoo.',
      '...oooooooooo...',
    ],
    palette(color) {
      const s = color || '#c94f45';
      return {
        o: '#2d1c10',
        h: '#6b4427',
        H: '#a87344',
        t: '#5a3a22',
        g: '#e8b84a',
        b: '#d9b77a', B: '#9b6b3f', // 货箱
        c: '#f6ead0', C: '#cfba94', S: '#fffaf0', // 米色帆
        s, // 帆面条纹取国家色
      };
    },
  },
};

/** 依据地图缩放选择整数像素尺寸，保证像素船硬边清晰 */
export function boatPixelForScale(scale) {
  return scale >= 8 ? 3 : scale >= 4.2 ? 2 : 1;
}

/**
 * 绘制像素船图标
 * kind: 'transport'（军队）| 'merchant'（商船）
 * facing: 1 朝右，-1 朝左；bob 为上下浮动像素；wake 是否绘制尾迹
 */
export function drawBoatIcon(ctx, kind, cx, cy, pixel, kingdomColor, opts = {}) {
  const sprite = SHIP_SPRITES[kind] || SHIP_SPRITES.merchant;
  const rows = sprite.rows;
  const pal = sprite.palette(kingdomColor);
  const p = Math.max(1, Math.round(pixel || 1));
  const facing = opts.facing === -1 ? -1 : 1;
  const h = rows.length;
  const bob = Math.round(opts.bob || 0);
  const ox = Math.round(cx - (SHIP_W * p) / 2);
  const oy = Math.round(cy - (h * p) / 2) + bob;

  // 尾迹：船尾水线处的两段像素浪花，随时间后移
  if (opts.wake) {
    const phase = ((opts.wakePhase ?? 0) % 1 + 1) % 1;
    const wy = oy + Math.round((h - 3) * p);
    const gap = Math.round((1.6 + phase * 2.2) * p);
    const bx = facing === 1 ? ox - gap : ox + SHIP_W * p + gap;
    ctx.fillStyle = 'rgba(216,243,240,0.78)';
    ctx.fillRect(Math.round(bx), wy, Math.max(2, Math.round(p * 1.6)), Math.max(1, Math.round(p * 0.45)));
    const bx2 = facing === 1 ? bx - Math.round(p * 2.2) : bx + Math.round(p * 2.2);
    ctx.fillStyle = 'rgba(216,243,240,0.45)';
    ctx.fillRect(Math.round(bx2), wy - Math.round(p * 0.6), Math.max(2, Math.round(p * 1.2)), Math.max(1, Math.round(p * 0.4)));
  }

  ctx.imageSmoothingEnabled = false;
  for (let y = 0; y < h; y++) {
    const row = rows[y];
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '.') continue;
      const col = pal[ch];
      if (!col) continue;
      const dx = facing === 1 ? x : (SHIP_W - 1 - x);
      ctx.fillStyle = col;
      ctx.fillRect(Math.round(ox + dx * p), Math.round(oy + y * p), p, p);
    }
  }
}
