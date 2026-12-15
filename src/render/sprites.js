// 程序化建筑/标记精灵（清新扁平像素插画风，按国家色着色并缓存）
import { hexToRgb, mixHex } from '../data/colors.js';

const cache = new Map();

export function getBuildingSprite(type, level = 1, colorHex = '#3F9B6B') {
  const key = `${type}|${level}|${colorHex}`;
  if (cache.has(key)) return cache.get(key);
  const S = 44;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  drawBuilding(ctx, S, type, Math.max(1, Math.min(3, level)), colorHex);
  cache.set(key, canvas);
  return canvas;
}

function shade(hex, amt) {
  return mixHex(hex, amt < 0 ? '#1c2b28' : '#ffffff', Math.abs(amt));
}

function rr(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function shadow(ctx, cx, cy, rx, ry) {
  ctx.fillStyle = 'rgba(18,45,38,0.22)';
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

function roof(ctx, cx, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, y - h);
  ctx.quadraticCurveTo(cx + w * 0.35, y - h * 0.25, cx + w / 2, y);
  ctx.lineTo(cx - w / 2, y);
  ctx.quadraticCurveTo(cx - w * 0.35, y - h * 0.25, cx, y - h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.beginPath();
  ctx.moveTo(cx, y - h);
  ctx.quadraticCurveTo(cx + w * 0.14, y - h * 0.52, cx + w * 0.24, y - 1);
  ctx.lineTo(cx, y - 1);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(20,45,38,0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(cx - w / 2, y - 0.5, w, 1.4);
}

function wall(ctx, x, y, w, h, fill = '#f3ead6', edge = '#d8c9ac') {
  ctx.fillStyle = fill;
  rr(ctx, x, y, w, h, 1.6);
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1;
  rr(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 1.4);
  ctx.stroke();
  // 底部阴影
  ctx.fillStyle = 'rgba(90,75,50,0.12)';
  ctx.fillRect(x + 1, y + h - 2.2, w - 2, 1.8);
  // 窗
  ctx.fillStyle = '#6c5b45';
  rr(ctx, x + w * 0.2, y + h * 0.34, 3.6, 4.2, 0.8);
  ctx.fill();
  ctx.fillStyle = '#ffe6a2';
  rr(ctx, x + w * 0.2 + 0.6, y + h * 0.34 + 0.6, 2.4, 3, 0.5);
  ctx.fill();
}

function flag(ctx, x, y, h, color) {
  ctx.strokeStyle = '#6f5b44';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y - h);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - h);
  ctx.lineTo(x + 6.5, y - h + 2.4);
  ctx.lineTo(x, y - h + 4.8);
  ctx.closePath();
  ctx.fill();
}

function drawBuilding(ctx, S, type, level, color) {
  const roofC = color;
  const roofD = shade(color, -0.25);
  const roofL = shade(color, 0.25);
  const cx = S / 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (type) {
    case 'palace': {
      const w = 26 + level * 3;
      const h = 12 + level * 2;
      shadow(ctx, cx, 38, w * 0.55, 3.6);
      wall(ctx, cx - w / 2, 38 - h, w, h, '#f5edd8');
      // 殿柱
      ctx.fillStyle = '#c9a26b';
      for (let k = 0; k < 4; k++) ctx.fillRect(cx - w / 2 + 3 + k * ((w - 7) / 3), 38 - h + 3, 1.4, h - 4);
      roof(ctx, cx, 38 - h, w + 8, 9, roofC);
      if (level >= 2) {
        wall(ctx, cx - w * 0.3, 38 - h - 9, w * 0.6, 7, '#f7f0dd');
        roof(ctx, cx, 38 - h - 9, w * 0.72, 7.5, roofC);
      }
      if (level >= 3) {
        wall(ctx, cx - w * 0.18, 38 - h - 17, w * 0.36, 6, '#f7f0dd');
        roof(ctx, cx, 38 - h - 17, w * 0.48, 6.5, roofL);
      }
      // 金顶/旗
      ctx.fillStyle = '#e2b24a';
      ctx.beginPath();
      ctx.arc(cx, 38 - h - (level >= 3 ? 23 : level >= 2 ? 16 : 8.5), 1.6, 0, Math.PI * 2);
      ctx.fill();
      flag(ctx, cx + w / 2 + 1, 38 - h, 12, roofC);
      break;
    }
    case 'house': {
      const w = 15 + level * 3;
      const h = 9 + level * 2;
      shadow(ctx, cx, 37.5, w * 0.56, 3);
      wall(ctx, cx - w / 2, 37 - h, w, h, '#f4ecd9');
      if (level >= 2) wall(ctx, cx - w / 2 - 6, 37 - h + 3, 7, h - 3, '#f0e6cf');
      roof(ctx, cx, 37 - h, w + 5, 8.5, roofC);
      if (level >= 3) {
        wall(ctx, cx - w * 0.28, 37 - h - 8, w * 0.56, 7, '#f6efdd');
        roof(ctx, cx, 37 - h - 8, w * 0.7, 7, roofC);
      }
      // 门
      ctx.fillStyle = '#8a6a4a';
      rr(ctx, cx - 2.2, 37 - h * 0.55, 4.4, h * 0.55, 1.2);
      ctx.fill();
      break;
    }
    case 'farm': {
      shadow(ctx, cx, 38, 16, 3);
      // 田块
      ctx.fillStyle = '#d9c07c';
      rr(ctx, 5, 22, 34, 15, 4);
      ctx.fill();
      ctx.fillStyle = '#7fb35a';
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 5; c++) {
          ctx.beginPath();
          ctx.ellipse(9 + c * 6.4, 25.6 + r * 3.9, 2.2, 1.3, 0.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.fillStyle = '#e4c96a';
      for (let c = 0; c < 4; c++) ctx.fillRect(11 + c * 6.7, 24.6, 1.2, 1.8);
      // 小谷仓
      wall(ctx, 28, 12, 9, 8, '#f1e6ca');
      roof(ctx, 32.5, 12, 11, 6, roofC);
      break;
    }
    case 'lumber': {
      shadow(ctx, cx, 38, 15, 3.2);
      // 原木堆
      ctx.fillStyle = '#a9784f';
      for (let k = 0; k < 3; k++) rr(ctx, 6 + (k % 2) * 3, 27 + k * 3.4, 20, 3.2, 1.6), ctx.fill();
      ctx.fillStyle = '#e0be8d';
      for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.arc(7 + (k % 2) * 3, 28.6 + k * 3.4, 1.4, 0, Math.PI * 2); ctx.fill(); }
      // 棚屋
      wall(ctx, 24, 18, 14, 11, '#f1e7d1');
      roof(ctx, 31, 18, 17, 7, roofC);
      flag(ctx, 38, 22, 9, roofD);
      break;
    }
    case 'quarry': {
      shadow(ctx, cx, 38, 16, 3.4);
      ctx.fillStyle = '#9aa39c';
      ctx.beginPath(); ctx.moveTo(8, 36); ctx.lineTo(15, 20); ctx.lineTo(24, 26); ctx.lineTo(28, 36); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#b5beb6';
      ctx.beginPath(); ctx.moveTo(15, 20); ctx.lineTo(24, 26); ctx.lineTo(19, 36); ctx.lineTo(12, 36); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#7f8a83';
      ctx.beginPath(); ctx.moveTo(26, 36); ctx.lineTo(32, 24); ctx.lineTo(39, 36); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#8a6a4a'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(28, 34); ctx.lineTo(28, 14); ctx.lineTo(38, 18); ctx.stroke();
      break;
    }
    case 'mine': {
      shadow(ctx, cx, 38, 15, 3.2);
      ctx.fillStyle = '#7d877e';
      ctx.beginPath(); ctx.moveTo(6, 37); ctx.quadraticCurveTo(20, 6, 38, 37); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#4b5650';
      ctx.beginPath(); ctx.moveTo(14, 37); ctx.quadraticCurveTo(21, 19, 29, 37); ctx.closePath(); ctx.fill();
      // 矿车
      ctx.fillStyle = '#c8a25b';
      rr(ctx, 26, 30, 10, 6, 1.6); ctx.fill();
      ctx.fillStyle = '#5a4a38';
      ctx.beginPath(); ctx.arc(28.5, 37, 1.8, 0, Math.PI * 2); ctx.arc(34, 37, 1.8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#6fc0e0';
      ctx.beginPath(); ctx.arc(31, 31, 1.8, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'granary': {
      shadow(ctx, cx, 38, 13, 3.2);
      ctx.fillStyle = '#efe3c8';
      rr(ctx, 12, 18, 20, 19, 3); ctx.fill();
      ctx.strokeStyle = '#d3c2a0'; ctx.lineWidth = 1;
      for (let k = 1; k < 4; k++) { ctx.beginPath(); ctx.moveTo(12, 18 + k * 4.4); ctx.lineTo(32, 18 + k * 4.4); ctx.stroke(); }
      ctx.fillStyle = roofC;
      ctx.beginPath(); ctx.moveTo(22, 8); ctx.lineTo(35, 18); ctx.lineTo(9, 18); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#e2b24a';
      ctx.beginPath(); ctx.arc(22, 8, 1.7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#8a6a4a';
      rr(ctx, 19, 28, 6, 9, 1.2); ctx.fill();
      break;
    }
    case 'market': {
      shadow(ctx, cx, 38, 16, 3.4);
      wall(ctx, 7, 24, 30, 12, '#f1e6cc');
      // 条纹雨棚
      for (let k = 0; k < 5; k++) {
        ctx.fillStyle = k % 2 === 0 ? roofC : '#faf4e6';
        ctx.beginPath();
        ctx.moveTo(4 + k * 7.2, 24);
        ctx.lineTo(11.2 + k * 7.2, 17);
        ctx.lineTo(18.4 + k * 7.2, 24);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = '#d29b5a';
      ctx.fillRect(10, 30, 7, 5);
      ctx.fillStyle = '#7fb35a';
      ctx.fillRect(20, 30, 5, 5);
      ctx.fillStyle = '#e5b64a';
      ctx.fillRect(27, 30, 6, 5);
      break;
    }
    case 'barracks': {
      shadow(ctx, cx, 38, 16, 3.2);
      wall(ctx, 7, 20, 30, 16, '#efe2c6');
      roof(ctx, 22, 20, 35, 8.5, roofD);
      ctx.fillStyle = '#8a6a4a';
      rr(ctx, 18.5, 27, 7, 9, 1.4); ctx.fill();
      // 交叉长矛
      ctx.strokeStyle = '#7a8791'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(12, 27); ctx.lineTo(17, 15); ctx.moveTo(17, 27); ctx.lineTo(12, 15); ctx.stroke();
      flag(ctx, 36, 22, 11, roofC);
      break;
    }
    case 'smithy': {
      shadow(ctx, cx, 38, 15, 3.2);
      wall(ctx, 8, 20, 26, 16, '#ede0c5');
      roof(ctx, 21, 20, 31, 8, roofC);
      // 炉火
      ctx.fillStyle = '#4c4238';
      rr(ctx, 23, 25, 7, 10, 1.6); ctx.fill();
      ctx.fillStyle = '#e8783a';
      ctx.beginPath(); ctx.arc(26.5, 31, 2.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffcf5c';
      ctx.beginPath(); ctx.arc(26.5, 31.6, 1.2, 0, Math.PI * 2); ctx.fill();
      // 铁砧
      ctx.fillStyle = '#6c7477';
      rr(ctx, 10, 31, 9, 2.6, 1); ctx.fill();
      ctx.fillRect(12.5, 33.4, 4, 3);
      flag(ctx, 37, 22, 10, roofD);
      break;
    }
    case 'watchtower': {
      shadow(ctx, cx, 38.5, 9, 2.8);
      ctx.fillStyle = '#e9dcc2';
      ctx.beginPath(); ctx.moveTo(15, 38); ctx.lineTo(17.5, 14); ctx.lineTo(26.5, 14); ctx.lineTo(29, 38); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#c9b895'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = roofC;
      ctx.beginPath(); ctx.moveTo(22, 5); ctx.lineTo(32, 14); ctx.lineTo(12, 14); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#6c5b45';
      rr(ctx, 20, 19, 4, 5, 1); ctx.fill();
      flag(ctx, 22, 5, 8, roofL);
      break;
    }
    case 'walls': {
      shadow(ctx, cx, 38, 17, 2.6);
      ctx.fillStyle = '#aab4ab';
      rr(ctx, 4, 24, 36, 13, 2); ctx.fill();
      ctx.strokeStyle = '#7f8b82'; ctx.lineWidth = 1;
      for (let k = 0; k < 4; k++) ctx.strokeRect(6 + k * 8.6, 26, 7.4, 9);
      ctx.fillStyle = '#c3ccc4';
      for (let k = 0; k < 6; k++) { rr(ctx, 4 + k * 6.4, 20.5, 4.2, 4.6, 0.8); ctx.fill(); }
      flag(ctx, 36, 23, 11, roofC);
      break;
    }
    case 'school': {
      shadow(ctx, cx, 38, 15, 3.2);
      wall(ctx, 8, 20, 28, 16, '#f3ecd9');
      roof(ctx, 22, 20, 33, 8.5, roofC);
      // 书卷
      ctx.fillStyle = '#f9f5ea';
      rr(ctx, 15, 27, 14, 7, 1.4); ctx.fill();
      ctx.strokeStyle = '#c9b995'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(22, 27.5); ctx.lineTo(22, 33.5); ctx.stroke();
      ctx.fillStyle = '#d29b5a';
      ctx.fillRect(24, 29, 3.5, 0.9);
      ctx.fillRect(24, 31, 3.5, 0.9);
      flag(ctx, 37, 23, 10, roofD);
      break;
    }
    case 'healer': {
      shadow(ctx, cx, 38, 14, 3);
      wall(ctx, 9, 23, 25, 13, '#f3ede0');
      roof(ctx, 21.5, 23, 30, 8, roofC);
      ctx.fillStyle = '#4f9e6b';
      rr(ctx, 19.5, 26, 4, 9, 1); ctx.fill();
      rr(ctx, 16.5, 29, 10, 3.4, 1); ctx.fill();
      ctx.fillStyle = '#8a6a4a';
      rr(ctx, 11, 30, 4, 6, 1); ctx.fill();
      flag(ctx, 36, 25, 9, roofD);
      break;
    }
    case 'temple': {
      shadow(ctx, cx, 38.5, 15, 3.2);
      wall(ctx, 11, 25, 22, 12, '#f4e7cf');
      roof(ctx, 22, 25, 30, 8, roofC);
      wall(ctx, 15, 15, 14, 9, '#f4e7cf');
      roof(ctx, 22, 15, 22, 8.5, roofC);
      roof(ctx, 22, 8, 14, 6.5, roofL);
      ctx.fillStyle = '#e2b24a';
      ctx.beginPath(); ctx.arc(22, 5.5, 1.8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#8a6a4a';
      rr(ctx, 19.5, 30, 5, 7, 1.2); ctx.fill();
      break;
    }
    case 'dock': {
      shadow(ctx, cx, 39, 17, 2.6);
      ctx.fillStyle = '#68c1cf';
      rr(ctx, 3, 30, 38, 8, 3); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      rr(ctx, 8, 33, 12, 1.4, 0.7); ctx.fill();
      rr(ctx, 24, 35, 10, 1.2, 0.6); ctx.fill();
      ctx.fillStyle = '#b28757';
      rr(ctx, 6, 22, 30, 4.4, 1.4); ctx.fill();
      ctx.fillStyle = '#8a6a4a';
      for (let k = 0; k < 4; k++) ctx.fillRect(8 + k * 8, 26, 2.2, 7);
      // 小船
      ctx.fillStyle = '#f5ecd8';
      ctx.beginPath(); ctx.moveTo(28, 21); ctx.lineTo(39, 21); ctx.lineTo(36, 26); ctx.lineTo(30, 26); ctx.closePath(); ctx.fill();
      flag(ctx, 33, 21, 9, roofC);
      break;
    }
    default: {
      shadow(ctx, cx, 38, 14, 3);
      wall(ctx, 12, 22, 20, 14, '#f3ead6');
      roof(ctx, cx, 22, 26, 8, roofC);
    }
  }
}
