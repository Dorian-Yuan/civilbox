// 谋划气泡：参考 WorldBox 原版 Plot speech bubble（MapIconLibrary.drawPlotIcon），
// 重绘为羊皮纸 + 深木描边 + 鎏金内框的像素气泡，悬于谋划国王/起事城池上方。
// 气泡随呼吸节律缩放并带金色脉冲光晕；谋划完成/中止后短暂显示对勾或叉号再淡出。
import { drawPixelIcon } from '../ui/icons.js';

export function plotBubbleMetrics(scale = 3) {
  const ip = scale >= 6 ? 2 : 1; // 图标像素大小
  const pad = 3 * ip + 2; // 5 / 8
  const maxGrow = 2 * ip; // 呼吸最大扩张像素 2 / 4
  const boxW = 14 * ip + 2 * (pad + maxGrow);
  const boxH = boxW;
  const tailUnit = ip; // 尾尖每行像素高度
  const tailH = tailUnit * 3;
  const tipGap = Math.max(18, scale * 2.6); // 尾尖距城市中心的像素
  return { ip, pad, maxGrow, boxW, boxH, tailH, tailUnit, tipGap };
}

/**
 * 绘制谋划气泡
 * opts: { scale, icon, accent, timeMs, seed, progress, ghostState:'finished'|'cancelled'|null, ghostAlpha, ghostRise }
 * 返回气泡矩形（含尾尖），供点击命中/调试使用
 */
export function drawPlotBubble(ctx, sx, sy, opts = {}) {
  const m = plotBubbleMetrics(opts.scale ?? 3);
  const {
    icon = 'info',
    accent = '#9c342c',
    timeMs = 0,
    seed = 0,
    progress = 0,
    ghostState = null,
    ghostAlpha = 1,
    ghostRise = 0,
  } = opts;
  const isGhost = ghostState === 'finished' || ghostState === 'cancelled';
  const iconName = isGhost ? (ghostState === 'finished' ? 'check' : 'close') : icon;
  const color = isGhost ? (ghostState === 'finished' ? '#2f6b4f' : '#9c342c') : accent;

  // 呼吸相位：随谋划推进略微加快
  const period = isGhost ? 600 : (1150 - progress * 380);
  const phase = isGhost ? 0 : (Math.sin((timeMs / period + seed) * Math.PI * 2) + 1) / 2;
  const grow = isGhost ? 0 : Math.round(phase * m.maxGrow);
  const pad = m.pad + grow;
  const boxW = 14 * m.ip + 2 * pad;
  const boxH = boxW;
  const cx = Math.round(sx);
  const tipY = Math.round(sy - m.tipGap) - (isGhost ? Math.round(ghostRise) : 0);
  const bottom = tipY - m.tailH;
  const boxX = Math.round(cx - boxW / 2);
  const boxY = bottom - boxH;
  const border = Math.max(2, m.ip + 1);
  const g = m.tailUnit;

  ctx.save();
  if (isGhost) ctx.globalAlpha = Math.max(0, Math.min(1, ghostAlpha));

  // 呼吸光晕（仅进行中的谋划）
  if (!isGhost) {
    const halo = 1 + Math.round((1 - phase) * (m.ip + 1));
    ctx.fillStyle = `rgba(255,224,138,${(0.10 + 0.20 * (1 - phase)).toFixed(3)})`;
    ctx.fillRect(boxX - halo, boxY - halo, boxW + halo * 2, 1);
    ctx.fillRect(boxX - halo, boxY + boxH + halo - 1, boxW + halo * 2, 1);
    ctx.fillRect(boxX - halo, boxY - halo, 1, boxH + halo * 2);
    ctx.fillRect(boxX + boxW + halo - 1, boxY - halo, 1, boxH + halo * 2);
  }

  // 深木外描边（气泡与尾尖）
  ctx.fillStyle = '#2d1c10';
  ctx.fillRect(boxX, boxY, boxW, boxH);
  ctx.fillRect(cx - 3 * g, bottom, 6 * g, g);
  ctx.fillRect(cx - 2 * g, bottom + g, 4 * g, g);
  ctx.fillRect(cx - g, bottom + 2 * g, 2 * g, g);

  // 羊皮纸底 + 顶部亮边
  ctx.fillStyle = '#f6ead0';
  ctx.fillRect(boxX + border, boxY + border, boxW - border * 2, boxH - border * 2);
  ctx.fillStyle = '#fff8e6';
  ctx.fillRect(boxX + border, boxY + border, boxW - border * 2, 1);

  // 鎏金内框
  const inset = border + 2;
  const lineW = boxW - inset * 2;
  const lineH = boxH - inset * 2;
  if (lineW > 0 && lineH > 0) {
    ctx.fillStyle = '#d9a43a';
    ctx.fillRect(boxX + inset, boxY + inset, lineW, 1);
    ctx.fillRect(boxX + inset, boxY + inset + lineH - 1, lineW, 1);
    ctx.fillRect(boxX + inset, boxY + inset, 1, lineH);
    ctx.fillRect(boxX + inset + lineW - 1, boxY + inset, 1, lineH);
  }
  // 尾尖内部羊皮纸
  ctx.fillStyle = '#f6ead0';
  ctx.fillRect(cx - 2 * g, bottom, 4 * g, g);
  ctx.fillRect(cx - g, bottom + g, 2 * g, g);

  // 像素图标
  drawPixelIcon(ctx, iconName, cx, boxY + boxH / 2, m.ip, color, null);
  ctx.restore();

  return {
    boxX,
    boxY,
    boxW,
    boxH,
    tailH: m.tailH,
    tipY,
    rect: { x: boxX, y: boxY, w: boxW, h: boxH + m.tailH },
  };
}
