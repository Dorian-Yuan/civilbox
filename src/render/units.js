// 像素小兵 / 阵亡遗骸绘制：让行军与战役在地图上呈现为“小人”而非色块（WorldBox 式观感）
import { mixHex } from '../data/colors.js';

const SKIN = '#f0c79a';
const OUTLINE = '#1d120a';
const HAIR = '#3a2414';
const BLADE = '#f4e8c8';

/** 画一名像素士兵。x/y 为屏幕坐标（躯干中心），s 为像素单位尺寸 */
export function drawSoldier(ctx, x, y, color, opts = {}) {
  const s = opts.s || 1;
  const dx = opts.dx ?? 1;
  const dy = opts.dy ?? 0;
  const swing = opts.swing || 0; // 0..1 挥击动作
  const rout = !!opts.rout;
  const leader = !!opts.leader;
  const stride = opts.walk ? (Math.sin(opts.walk) > 0 ? 1 : -1) : 0;
  const lx = dx * swing * 1.6 * s;
  const ly = dy * swing * 1.6 * s;
  const px = x + lx;
  const py = y + ly;
  const sc = leader ? s * 1.15 : s;
  const bodyCol = rout ? mixHex(color, '#4a3a2c', 0.45) : color;
  const r = Math.round;
  // 脚下影子
  ctx.fillStyle = 'rgba(12,8,4,0.3)';
  ctx.fillRect(r(px - 2.6 * sc), r(py + 3.2 * sc), Math.max(2, r(5.4 * sc)), Math.max(1, r(1.5 * sc)));
  // 双腿（行军时交替迈步）
  ctx.fillStyle = '#2a1b12';
  ctx.fillRect(r(px - 1.9 * sc), r(py + 1.4 * sc - stride * 0.9 * sc), Math.ceil(1.4 * sc), Math.ceil(2.3 * sc));
  ctx.fillRect(r(px + 0.5 * sc), r(py + 1.4 * sc + stride * 0.9 * sc), Math.ceil(1.4 * sc), Math.ceil(2.3 * sc));
  // 躯干（描边 + 势力色衣甲）
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(r(px - 2.5 * sc) - 1, r(py - 2.1 * sc) - 1, r(5 * sc) + 2, r(4.4 * sc) + 2);
  ctx.fillStyle = bodyCol;
  ctx.fillRect(r(px - 2.5 * sc), r(py - 2.1 * sc), Math.max(2, r(5 * sc)), Math.max(2, r(4.4 * sc)));
  ctx.fillStyle = 'rgba(255,246,214,0.3)';
  ctx.fillRect(r(px - 2.5 * sc), r(py - 2.1 * sc), Math.max(1, r(5 * sc)), Math.max(1, r(1.1 * sc)));
  // 头部
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(r(px - 1.8 * sc) - 1, r(py - 5.3 * sc) - 1, r(3.6 * sc) + 2, r(3.3 * sc) + 2);
  ctx.fillStyle = rout ? '#c9a98a' : SKIN;
  ctx.fillRect(r(px - 1.8 * sc), r(py - 5.3 * sc), Math.max(2, r(3.6 * sc)), Math.max(2, r(3.3 * sc)));
  ctx.fillStyle = HAIR;
  ctx.fillRect(r(px - 1.8 * sc), r(py - 5.4 * sc), Math.max(2, r(3.6 * sc)), Math.max(1, r(1.1 * sc)));
  // 主将：金冠与披风
  if (leader) {
    ctx.fillStyle = '#ffe08a';
    ctx.fillRect(r(px - 2 * sc), r(py - 6.6 * sc), Math.max(2, r(4 * sc)), Math.max(1, r(1.3 * sc)));
    ctx.fillStyle = 'rgba(255,224,138,0.85)';
    ctx.fillRect(r(px - 3.2 * sc), r(py - 1.6 * sc), Math.max(1, r(1.2 * sc)), Math.max(2, r(4 * sc)));
  }
  if (rout) return;
  // 兵器（短矛/刀，朝面向方向前指；挥击时前探）
  const wx = px + dx * 2.4 * sc;
  const wy = py - 0.8 * sc + dy * 1.2 * sc;
  const tx = wx + dx * (6.0 + swing * 2.2) * sc;
  const ty = wy - (6.0 - swing * 2.8) * sc + dy * (2.4 + swing * 1.6) * sc;
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = Math.max(1.6, 1.5 * sc);
  ctx.beginPath();
  ctx.moveTo(wx, wy + 1.6 * sc);
  ctx.lineTo(tx, ty);
  ctx.stroke();
  ctx.strokeStyle = BLADE;
  ctx.lineWidth = Math.max(1, 0.9 * sc);
  ctx.beginPath();
  ctx.moveTo(wx, wy + 1.6 * sc);
  ctx.lineTo(tx, ty);
  ctx.stroke();
  // 部分士兵持盾
  if (opts.shield) {
    const sx0 = px + dx * 2.6 * sc - (dy < 0 ? 2.6 * sc : 0);
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(r(sx0) - 1, r(py - 2 * sc) - 1, Math.max(2, r(2.6 * sc)) + 2, r(4.6 * sc) + 2);
    ctx.fillStyle = mixHex(color, '#f4e8c8', 0.35);
    ctx.fillRect(r(sx0), r(py - 2 * sc), Math.max(2, r(2.6 * sc)), Math.max(2, r(4.6 * sc)));
  }
  // 挥击银光
  if (swing > 0) {
    ctx.strokeStyle = 'rgba(255,248,225,0.85)';
    ctx.lineWidth = Math.max(1, 1.1 * sc);
    ctx.beginPath();
    ctx.moveTo(px + dx * 3.2 * sc + dy * 3 * sc, py - 2 * sc + dy * 2.4 * sc - dx * 3 * sc);
    ctx.lineTo(px + dx * 6.4 * sc - dy * 2 * sc, py - 4.6 * sc + dy * 3.6 * sc + dx * 2 * sc);
    ctx.stroke();
  }
}

/** 阵亡者遗落标记（倒地的士兵与暗色血迹） */
export function drawCorpse(ctx, x, y, color, s = 1) {
  const r = Math.round;
  ctx.fillStyle = 'rgba(48,20,14,0.55)';
  ctx.fillRect(r(x - 3.4 * s), r(y + 0.6 * s), Math.max(3, r(6.8 * s)), Math.max(1, r(2.2 * s)));
  ctx.fillStyle = 'rgba(30,18,12,0.85)';
  ctx.fillRect(r(x - 3 * s), r(y - 0.6 * s), Math.max(2, r(6 * s)), Math.max(1, r(1.8 * s)));
  ctx.fillStyle = mixHex(color, '#2a1b12', 0.35);
  ctx.fillRect(r(x - 1.8 * s), r(y - 1 * s), Math.max(1, r(3.6 * s)), Math.max(1, r(1.4 * s)));
  ctx.strokeStyle = 'rgba(228,214,180,0.6)';
  ctx.lineWidth = Math.max(1, 0.8 * s);
  ctx.beginPath();
  ctx.moveTo(x - 4 * s, y + 2.4 * s);
  ctx.lineTo(x + 4.4 * s, y + 1.2 * s);
  ctx.stroke();
}
