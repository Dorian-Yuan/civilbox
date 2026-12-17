// 像素级微缩人物与车队绘制（纯视觉生态与军队/士兵呈现，零状态副作用）

/** 绘制单个像素小人（士兵 / 将领 / 平民），coord 为屏幕坐标脚底中心 */
export function drawPixelUnit(ctx, sx, sy, px, kind, colorHex, opts = {}) {
  const x = Math.round(sx);
  const y = Math.round(sy);
  const p = Math.max(1, Math.round(px));
  const facing = opts.facing === -1 ? -1 : 1;
  const bob = opts.bob ? Math.round(opts.bob) : 0;
  const hurt = !!opts.flash;

  // 脚下影子
  ctx.fillStyle = 'rgba(20,12,6,0.28)';
  ctx.fillRect(x - p * 2, y - p, p * 4, p);

  const skin = hurt ? '#fff6dc' : '#f1c99a';
  const body = hurt ? '#fff6dc' : (colorHex || '#c94f45');
  const trim = hurt ? '#ffffff' : (opts.isLeader ? '#ffd86b' : '#2a1a10');
  const leg = opts.step ? p : 0;

  // 双腿（行走迈步微摆）
  ctx.fillStyle = '#3c2a1a';
  ctx.fillRect(x - p, y - p * 2 - (leg ? 0 : 0), p, p);
  ctx.fillRect(x, y - p * 2 + (opts.step ? -Math.round(p * 0.4) : 0), p, p);

  // 身躯 / 铠袍
  const by = y - p * 4 + bob;
  ctx.fillStyle = '#24160d';
  ctx.fillRect(x - p * 2, by - p, p * 4, p * 3 + 1);
  ctx.fillStyle = body;
  ctx.fillRect(x - p, by, p * 2, p * 2);

  // 头部与发冠/头盔
  const hy = by - p * 2;
  ctx.fillStyle = skin;
  ctx.fillRect(x - p, hy, p * 2, p * 2);
  if (kind === 'soldier' || opts.isLeader) {
    ctx.fillStyle = opts.isLeader ? '#ffd86b' : '#96a5ae';
    ctx.fillRect(x - p, hy - p, p * 2, p);
    if (opts.isLeader) {
      // 帅盔红缨/羽翎
      ctx.fillStyle = '#d9483b';
      ctx.fillRect(x - Math.round(p * 0.5), hy - p * 2, p, p);
    }
  } else {
    ctx.fillStyle = '#4b3320';
    ctx.fillRect(x - p, hy - p, p * 2, p);
  }

  // 手持物件：士兵持长枪/盾；平民挑粮担/木料；商人背货囊
  if (kind === 'soldier' || opts.isLeader) {
    const dir = facing;
    const armX = x + dir * p * 2;
    if (opts.swing) {
      ctx.fillStyle = '#ffe9b0';
      ctx.fillRect(armX, by - p * 2, dir * p * 2, p);
      ctx.fillStyle = '#d9e3e8';
      ctx.fillRect(armX + dir * p, by - p * 3, p, p * 2);
    } else {
      ctx.fillStyle = '#8b633c';
      ctx.fillRect(armX, by - p * 2, p, p * 3);
      ctx.fillStyle = trim === '#ffd86b' ? '#ffd86b' : '#d2dce2';
      ctx.fillRect(armX, by - p * 3, p, p);
    }
    if (opts.isLeader) {
      // 将领随身小战旗
      const bx = x - dir * p * 2;
      ctx.fillStyle = '#6f4e2e';
      ctx.fillRect(bx, by - p * 4, 1, p * 5);
      ctx.fillStyle = body;
      ctx.fillRect(bx + (dir > 0 ? -p * 2 : 1), by - p * 4, p * 2, p * 2);
    }
  } else if (opts.carry) {
    ctx.fillStyle = opts.carry;
    ctx.fillRect(x + facing * p, by - p, p, p * 2);
  }
}

/** 战场阵亡残盾/木矛像素残骸 */
export function drawDeadMarker(ctx, sx, sy, px, colorHex) {
  const x = Math.round(sx);
  const y = Math.round(sy);
  const p = Math.max(1, Math.round(px));
  ctx.fillStyle = 'rgba(30,20,12,0.5)';
  ctx.fillRect(x - p, y, p * 3, p);
  ctx.fillStyle = colorHex || '#9a8060';
  ctx.fillRect(x - p, y - p, p * 2, p);
  ctx.fillStyle = '#b9c2c7';
  ctx.fillRect(x + p, y - p, p, p);
}

/** 陆路商旅马车像素精灵 */
export function drawCaravanSprite(ctx, sx, sy, px, colorHex, opts = {}) {
  const x = Math.round(sx);
  const y = Math.round(sy);
  const p = Math.max(1, Math.round(px));
  const f = opts.facing === -1 ? -1 : 1;
  const bob = opts.bob ? Math.round(opts.bob) : 0;

  ctx.fillStyle = 'rgba(20,12,6,0.28)';
  ctx.fillRect(x - p * 4, y, p * 8, p);

  // 车厢帆篷
  const wy = y - p * 3 + bob;
  ctx.fillStyle = '#2d1c10';
  ctx.fillRect(x - p * 3 - 1, wy - 1, p * 5 + 2, p * 3 + 2);
  ctx.fillStyle = '#f3e5c4';
  ctx.fillRect(x - p * 3, wy, p * 5, p * 2);
  ctx.fillStyle = colorHex || '#d9a43a';
  ctx.fillRect(x - p * 3, wy + p * 2, p * 5, p);

  // 车轮
  ctx.fillStyle = '#5c3c1e';
  ctx.fillRect(x - p * 2, y - p + bob, p, p);
  ctx.fillRect(x + p, y - p + bob, p, p);

  // 前方拉车畜/骡子像素点
  const ox = f > 0 ? x + p * 3 : x - p * 5;
  ctx.fillStyle = '#8b5e36';
  ctx.fillRect(ox, y - p * 2 + bob, p * 2, p * 2);
  ctx.fillStyle = '#3b2412';
  ctx.fillRect(ox + (f > 0 ? p : 0), y - p * 3 + bob, p, p);
}
