import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTestWorld } from './helpers.mjs';
import { World } from '../src/world/world.js';
import { setRelation, getAllianceOf } from '../src/entities/kingdom.js';
import { foundCity } from '../src/entities/city.js';
import { formAlliance, createJoinAlliancePlot, createStopWarPlot } from '../src/sim/diplomacy.js';
import { declareWar } from '../src/sim/war.js';
import { stepPlotsDaily, plotIconName, plotTitle } from '../src/sim/plots.js';
import { capturedTileSlice } from '../src/render/renderer.js';
import { Camera } from '../src/render/camera.js';
import { evaluatePosthumous } from '../src/history/posthumous.js';
import { PIXEL_ICONS, icon } from '../src/ui/icons.js';
import { renderStart } from '../src/ui/views.js';
import { APP_VERSION } from '../src/core/version.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('v0.13+ 版本号已同步维护', () => {
  assert.ok(/^\d+\.\d+\.\d+$/.test(APP_VERSION));
  const [maj, min] = APP_VERSION.split('.').map(Number);
  assert.ok(maj > 0 || min >= 13);
});

test('密议入盟（alliance_join）：友邦期满加入已有同盟并同步图标标题', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 22 });
  w.plots = [];
  w.plotById = new Map();
  w.wars = [];
  w.warById = new Map();
  w.alliances = [];
  w.allianceById = new Map();
  const ks = w.kingdoms.filter((k) => k.alive && k.rulerId && w.getCity(k.capitalCityId)?.alive);
  assert.ok(ks.length >= 3);
  const [a, b, c] = ks;
  const al = formAlliance(w, a, b, { silent: true });
  assert.ok(al);
  setRelation(w, c.id, a.id, 60);
  setRelation(w, c.id, b.id, 55);
  const plot = createJoinAlliancePlot(w, c, al);
  assert.ok(plot, '应创建密议入盟谋划');
  assert.equal(plot.type, 'alliance_join');
  assert.equal(plotIconName('alliance_join'), 'handshake');
  assert.equal(plotTitle('alliance_join'), '密议入盟');
  w.dayIndex = plot.createdDay + plot.progressMaxDays;
  stepPlotsDaily(w);
  assert.equal(w.plots.includes(plot), false);
  assert.equal(getAllianceOf(w, c.id)?.id, al.id, '期满后第三国应正式加入原同盟');
});

test('密议息兵（stop_war）：交战国期满自动达成和议', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 20 });
  w.plots = [];
  w.plotById = new Map();
  w.truces = {};
  const ks = w.kingdoms.filter((k) => k.alive && k.rulerId && w.getCity(k.capitalCityId)?.alive);
  assert.ok(ks.length >= 2);
  const [a, b] = ks;
  const war = declareWar(w, a.id, b.id, 'conquest', { ignoreTruce: true });
  assert.ok(war && war.active);
  const plot = createStopWarPlot(w, war, a, { months: 12 });
  assert.ok(plot, '应创建息兵谋划');
  assert.equal(plotIconName('stop_war'), 'dove');
  assert.equal(plotTitle('stop_war'), '密议息兵');
  w.dayIndex = plot.createdDay + plot.progressMaxDays;
  stepPlotsDaily(w);
  assert.equal(war.active, false, '息兵谋划期满应终止战争');
});

test('殖民新城初始化带初始农田与充足存粮，盛世扩疆君主不误谥荒王', () => {
  const w = makeTestWorld({ seed: 7, width: 128, height: 192, bands: 2, years: 10 });
  const k = w.kingdoms.find((x) => x.alive);
  assert.ok(k);
  let center = -1;
  for (let i = 0; i < w.map.owner.length; i++) {
    if (w.map.owner[i] === -1 && (w.map.main[i] === 4 || w.map.main[i] === 5)) {
      center = i;
      break;
    }
  }
  assert.ok(center >= 0);
  const colCity = foundCity(w, { kingdom: k, center, radius: 2, isColony: true });
  assert.ok(colCity.buildings.some((b) => b.type === 'farm'), '殖民建城应附带初始农田');

  const thriving = evaluatePosthumous(w, k, {
    kingId: 9, name: '童洪', startYear: 5, endYear: 32, ageAtDeath: 64,
    citiesStart: 1, citiesEnd: 3, popStart: 40, popEnd: 185,
    warCount: 1, battlesWon: 1, battlesLost: 0, citiesGained: 0, citiesLost: 0,
    famineDeaths: 18, peakPrestige: 72, avgStability: 70, isFounder: false, talents: [],
  });
  assert.notEqual(thriving.base, '荒', `人口增长 4 倍的盛世之君不应误谥荒王，实际为 ${thriving.title}`);
});

test('渐进占领瓦片切片按距城心由近及远返回对应比例地块', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 12 });
  const city = w.cities.find((c) => c.alive && c.tiles.length >= 10);
  assert.ok(city);
  const half = capturedTileSlice(w, city, 0.5);
  assert.equal(half.length, Math.ceil(city.tiles.length * 0.5));
  assert.equal(half[0], city.center, '首块被占领地块应靠近城心');
});

test('全部像素图标为严谨 16x16 点阵并支持多色 SVG 与关键地图图标映射', () => {
  for (const [k, rows] of Object.entries(PIXEL_ICONS)) {
    assert.equal(rows.length, 16, `图标 ${k} 行数应为 16`);
    for (let r = 0; r < rows.length; r++) {
      assert.equal(rows[r].length, 16, `图标 ${k} 第 ${r} 行宽度应为 16`);
    }
  }
  for (const req of ['gold', 'alliance', 'sword', 'crown', 'dove', 'handshake', 'godbox', 'army', 'wheat', 'seed']) {
    assert.ok(PIXEL_ICONS[req], `缺少图标 ${req}`);
    const svg = icon(req);
    assert.ok(svg.includes('viewBox="0 0 16 16"'));
    assert.ok(svg.includes('#e4b236') || svg.includes('#cf483b') || svg.includes('#4ca662'), `${req} 应包含多色像素层`);
  }
});

test('开局页 1:1 保持 v0.11.0 结构，且全部 PWA 像素图标尺寸与矢量同源合法', () => {
  const html = renderStart({ creation: { templateId: 'continent', sizeId: 'standard', seed: '12345' } });
  assert.ok(html.includes(`<button type="button" class="version-tag start-version" data-action="force-refresh"`));
  assert.ok(html.includes(`v${APP_VERSION}</button>`));
  assert.ok(html.includes('data-action="start-generate"') && html.includes('生成世界'));
  assert.ok(html.includes('data-action="start-open-saves"') && html.includes('读取已有存档'));
  assert.ok(!html.includes('start-actions'));

  const expectedPngs = [
    ['assets/icons/icon-512.png', 512, 512],
    ['assets/icons/icon-192.png', 192, 192],
    ['assets/icons/maskable-512.png', 512, 512],
    ['assets/icons/apple-touch-icon.png', 180, 180],
    ['assets/icons/icon-32.png', 32, 32],
  ];
  for (const [rel, ew, eh] of expectedPngs) {
    const buf = fs.readFileSync(path.join(ROOT_DIR, rel));
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${rel} 应为合法 PNG`);
    assert.equal(buf.readUInt32BE(16), ew, `${rel} 宽度应为 ${ew}`);
    assert.equal(buf.readUInt32BE(20), eh, `${rel} 高度应为 ${eh}`);
  }
  const svg = fs.readFileSync(path.join(ROOT_DIR, 'assets/icon.svg'), 'utf8');
  assert.ok(svg.includes('viewBox="0 0 64 64"') && svg.includes('shape-rendering="crispEdges"'));

  const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('name="apple-mobile-web-app-status-bar-style" content="default"'));
  assert.ok(!indexHtml.includes('black-translucent'), '不应启用易触发 iOS PWA 底部遮挡块的 black-translucent');
  const baseCss = fs.readFileSync(path.join(ROOT_DIR, 'styles/base.css'), 'utf8');
  assert.ok(baseCss.includes('(display-mode: standalone)') && baseCss.includes('height: 100vh'));
  const swJs = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
  assert.ok(swJs.includes("req.mode === 'navigate'"), 'Service Worker 导航请求必须走网络优先以避免旧 HTML 滞留');
});

test('相机计入 HUD 顶底安全区：放大后可完整拖动看到地图最上端与最下端', () => {
  const cam = new Camera();
  cam.setViewport(390, 844);
  cam.setMap(128, 192);
  cam.setInsets({ top: 74, bottom: 94, left: 0, right: 0 });
  cam.fitAll(10);
  // 全览态：地图顶底必须完全落在顶栏下方与底栏上方之间
  assert.ok(cam.worldToScreen(64, 0).y >= 74, '全览时地图最上端不应被顶栏遮挡');
  assert.ok(cam.worldToScreen(64, 192).y <= 844 - 94, '全览时地图最下端不应被底栏遮挡');

  // 放大至多种高倍率，拖到最上端与最下端都必须完整露在 HUD 之间
  for (const s of [6, 12, 24]) {
    cam.scale = s;
    cam.y = -999;
    cam.clampView();
    const topScreenY = cam.worldToScreen(64, 0).y;
    assert.ok(topScreenY >= 74 + 8, `scale=${s} 拖到最顶时，地图北缘 y=0 应位于顶栏(74px)下方，实际=${topScreenY}`);

    cam.y = 9999;
    cam.clampView();
    const botScreenY = cam.worldToScreen(64, 192).y;
    assert.ok(botScreenY <= 844 - 94 - 8, `scale=${s} 拖到最底时，地图南缘 y=192 应位于底栏(750px)上方，实际=${botScreenY}`);
  }
});

test('史记播报改为底部轻量细条，不再遮挡地图上方且支持关闭与开关', () => {
  const pixelCss = fs.readFileSync(path.join(ROOT_DIR, 'styles/pixel.css'), 'utf8');
  const blockMatch = pixelCss.match(/\.event-banner\s*\{[^}]*\}/);
  assert.ok(blockMatch, '应存在 .event-banner 样式');
  assert.ok(blockMatch[0].includes('bottom:'), '.event-banner 应定位于底部而非顶部');
  assert.ok(!blockMatch[0].includes('top:'), '.event-banner 不应再使用 top 遮挡地图上方');
});
