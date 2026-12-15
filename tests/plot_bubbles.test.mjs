import test from 'node:test';
import assert from 'node:assert/strict';
import { plotBubbleMetrics, drawPlotBubble } from '../src/render/plot_bubbles.js';

function mockCtx() {
  const calls = [];
  return {
    calls,
    globalAlpha: 1,
    fillStyle: '',
    save() {},
    restore() {},
    fillRect(x, y, w, h) { calls.push({ x, y, w, h, color: this.fillStyle }); },
  };
}

test('谋划气泡：呼吸缩放随相位变化，完成/中止显示对勾/叉号与淡出', () => {
  const m3 = plotBubbleMetrics(3);
  const m7 = plotBubbleMetrics(8);
  assert.equal(m3.ip, 1);
  assert.equal(m7.ip, 2);
  assert.ok(m7.boxW > m3.boxW, '放大视图气泡应更大');
  assert.ok(m3.tipGap >= 18 && m3.tailH > 0);

  // 呼吸：四分之一周期处相位最大，气泡框应比初相位更宽（像素整数扩张）
  const cA = mockCtx();
  const rA = drawPlotBubble(cA, 100, 120, { scale: 3, icon: 'sword', accent: '#9c342c', timeMs: 0, seed: 0, progress: 0 });
  const cB = mockCtx();
  const rB = drawPlotBubble(cB, 100, 120, { scale: 3, icon: 'sword', accent: '#9c342c', timeMs: 1150 / 4, seed: 0, progress: 0 });
  assert.ok(rB.boxW > rA.boxW, `呼吸应使气泡扩张：${rA.boxW} -> ${rB.boxW}`);
  assert.ok(rB.boxH > rA.boxH);
  const drawCalls = cA.calls.length;
  assert.ok(drawCalls > 40, '应绘制外框、尾尖、羊皮纸、鎏金框与图标');
  const colors = new Set(cA.calls.map((c) => c.color));
  assert.ok(colors.has('#2d1c10'), '应有深木外描边');
  assert.ok(colors.has('#f6ead0'), '应有羊皮纸底色');
  assert.ok(colors.has('#d9a43a'), '应有鎏金内框');
  assert.ok(colors.has('#9c342c'), '图标应取谋划主题色');

  // 完成/中止残影：对勾（绿）/叉号（红），可带淡出透明度
  const cDone = mockCtx();
  const rDone = drawPlotBubble(cDone, 100, 120, { scale: 3, icon: 'war', timeMs: 0, ghostState: 'finished', ghostAlpha: 0.5, ghostRise: 4 });
  assert.ok(rDone.rect.w > 0);
  assert.ok(new Set(cDone.calls.map((c) => c.color)).has('#2f6b4f'), '完成残影应为对勾绿色');
  const cCancel = mockCtx();
  drawPlotBubble(cCancel, 100, 120, { scale: 3, icon: 'war', timeMs: 0, ghostState: 'cancelled', ghostAlpha: 0.5 });
  assert.ok(new Set(cCancel.calls.map((c) => c.color)).has('#9c342c'), '中止残影应为叉号红色');
});
