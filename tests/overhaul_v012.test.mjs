import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestWorld } from './helpers.mjs';
import { World } from '../src/world/world.js';
import { BUILDING_BY_ID } from '../src/data/buildings.js';
import { totalTechCost } from '../src/data/techs.js';
import { theoreticalMaxMonthlyResearch } from '../src/sim/research.js';
import { generateCityRoads } from '../src/sim/road.js';
import { warReport } from '../src/history/shiji.js';
import { declareWar, makePeace } from '../src/sim/war.js';
import { evaluatePosthumous } from '../src/history/posthumous.js';
import { godWhisperWar, godPlotIntervene, GODBOX } from '../src/controls/godbox.js';
import { createWarPlot } from '../src/sim/diplomacy.js';
import { TILE } from '../src/core/constants.js';
import { modeColorOfCity, cityDistinctColor } from '../src/render/renderer.js';
import { getBuildingSprite, getConstructionSprite } from '../src/render/sprites.js';

test('神庙研究加成修复且理论最快科技按 3 倍增速约 660 年节奏', () => {
  const temple = BUILDING_BY_ID.temple;
  assert.ok(temple.effects[0].research >= 2 && temple.effects[1].research >= 4);
  const fastestYears = totalTechCost() / theoreticalMaxMonthlyResearch() / 12;
  assert.ok(fastestYears >= 620 && fastestYears <= 730, `预期 620-730 年（3 倍增速），实际 ${fastestYears.toFixed(0)} 年`);
});

test('城邦道路生成：确定性铺设于可走平地，绝不铺到水域或山脉', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 30 });
  let roadCount = 0;
  for (let i = 0; i < w.map.road.length; i++) {
    if (w.map.road[i] > 0) {
      roadCount++;
      const m = w.map.main[i];
      assert.notEqual(m, TILE.DEEP_OCEAN);
      assert.notEqual(m, TILE.CLOSE_OCEAN);
      assert.notEqual(m, TILE.SHALLOW_WATER);
      assert.notEqual(m, TILE.MOUNTAINS);
    }
  }
  assert.ok(roadCount > 100, `城市演化后应生成道路网，实际 ${roadCount} 格`);
  const before = Array.from(w.map.road);
  const c = w.cities.find((x) => x.alive);
  generateCityRoads(w, c);
  assert.equal(w.map.road.length, before.length);
});

test('战争历史快照：已结束或已灭国战事仍保留开战兵力与人口，不再显示 0 人/0 兵', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 15 });
  const ks = w.kingdoms.filter((k) => k.alive);
  assert.ok(ks.length >= 2);
  const [a, b] = ks;
  const war = declareWar(w, a.id, b.id, 'conquest', { ignoreTruce: true });
  assert.ok(war.startTotals);
  assert.ok(war.startTotals.attackers.pop > 0);
  assert.ok(war.startTotals.defenders.pop > 0);
  b.alive = false;
  for (const cid of b.cities) { const c = w.getCity(cid); if (c) c.alive = false; }
  makePeace(w, war, { keepOccupied: true, silent: true });
  assert.equal(war.active, false);
  const rep = warReport(w, war);
  assert.equal(rep.isSnapshot, true);
  assert.ok(rep.totals.defenders.pop > 0, '败亡方战史人口应取开战快照而非实时 0');
});

test('谥号饥荒阈值校准：轻微余粮波动不加荒，特大灾荒仍可得荒', () => {
  const w = World.create({ templateId: 'continent', width: 96, height: 144, seed: 7 });
  const k = { id: 1, name: '夏', stage: 'kingdom' };
  const minor = evaluatePosthumous(w, k, {
    kingId: 1, name: '夏启', startYear: 10, endYear: 42, ageAtDeath: 62,
    citiesStart: 3, citiesEnd: 4, popStart: 300, popEnd: 450,
    warCount: 1, battlesWon: 2, battlesLost: 0, citiesGained: 1, citiesLost: 0,
    famineDeaths: 10, peakPrestige: 75, avgStability: 72, isFounder: false, talents: ['calm'],
  });
  assert.equal(minor.ctx.SevereFamine, false);
  assert.notEqual(minor.base, '荒', `10/450 轻微减员不应误评荒王，实际为 ${minor.title}`);

  const severe = evaluatePosthumous(w, k, {
    kingId: 2, name: '夏桀', startYear: 42, endYear: 52, ageAtDeath: 48,
    citiesStart: 4, citiesEnd: 2, popStart: 500, popEnd: 240,
    warCount: 3, battlesWon: 0, battlesLost: 3, citiesGained: 0, citiesLost: 2,
    famineDeaths: 95, peakPrestige: 40, avgStability: 28, isFounder: false, talents: [],
  });
  assert.equal(severe.ctx.SevereFamine, true);
  assert.equal(severe.base, '荒');
});

test('驱虎吞狼（whisperWar）与谋划干预（plotIntervene）正常工作', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 20 });
  const ks = w.kingdoms.filter((k) => k.alive && k.rulerId);
  assert.ok(ks.length >= 2);
  const [a, b] = ks;
  const war = godWhisperWar(w, a.id, b.id);
  assert.ok(war && war.active);
  assert.ok(Object.keys(GODBOX).includes('whisperWar'));
  assert.ok(Object.keys(GODBOX).includes('plotIntervene'));

  if (ks.length >= 3) {
    w.truces = {};
    const c = ks[2];
    const plot = createWarPlot(w, a, c, { warType: 'conquest' });
    assert.ok(plot);
    assert.equal(godPlotIntervene(w, plot.id, 'cancel'), true);
    assert.equal(w.plots.includes(plot), false);
  }
});

test('联盟视角保留未结盟国家本色，城市视角区分同国多城色调', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 35 });
  const k = w.kingdoms.find((x) => x.alive && x.cities.length >= 2) || w.kingdoms.find((x) => x.alive);
  assert.ok(k);
  const cap = w.getCity(k.capitalCityId);
  const colAlliance = modeColorOfCity(w, cap, 'alliance');
  assert.notEqual(colAlliance, '#8b7a63', '未结盟王国不应一律抹灰棕');
  if (k.cities.length >= 2) {
    const sub = w.getCity(k.cities.find((id) => id !== cap.id));
    if (sub) {
      assert.notEqual(cityDistinctColor(w, cap, k), cityDistinctColor(w, sub, k), '城市视图下同国属邑与都城应有色差');
    }
  }
});

test('像素建筑精灵与在建脚手架精灵全部无错绘制', () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement() {
      const ctx = { imageSmoothingEnabled: true, fillStyle: '', fillRect() {} };
      return { width: 0, height: 0, getContext: () => ctx };
    },
  };
  try {
    for (const type of Object.keys(BUILDING_BY_ID)) {
      for (let lv = 1; lv <= (BUILDING_BY_ID[type].maxLevel || 1); lv++) {
        const sp = getBuildingSprite(type, lv, '#d9534f');
        assert.equal(sp.width, 40);
        assert.equal(sp.height, 40);
      }
    }
    for (const prog of [0.1, 0.45, 0.8]) {
      const sp = getConstructionSprite(prog);
      assert.equal(sp.width, 40);
      assert.equal(sp.height, 40);
    }
  } finally {
    globalThis.document = prevDoc;
  }
});
