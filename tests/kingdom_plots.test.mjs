import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestWorld } from './helpers.mjs';
import { createWarPlot, createAlliancePlot, formAlliance, isWarNeeded } from '../src/sim/diplomacy.js';
import { citiesOfKingdom, foundCity } from '../src/entities/city.js';
import { createPerson } from '../src/entities/person.js';
import { addUnitToArmy, ensureGarrison } from '../src/sim/armies.js';
import { getAllianceOf, getRelation, setRelation } from '../src/entities/kingdom.js';
import {
  stepPlotsDaily, plotAnchorCityIds, plotIconName, plotAccentColor,
  PLAN_PLOT_DAYS, PLAN_PLOT_MONTHS,
} from '../src/sim/plots.js';


function makeWarReady(w, k) {
  // 原版 isWarNeeded：清掉参战/终战冷却，补足 >=4 城（绕开城数<4 的选址/人口压力判定）与 >10 兵力
  for (const war of w.wars) {
    if (war.active && (war.mainAttackerId === k.id || war.mainDefenderId === k.id || (war.attackers || []).includes(k.id) || (war.defenders || []).includes(k.id))) war.active = false;
  }
  k.lastWarEndDay = -1;
  let guard = 0;
  while (citiesOfKingdom(w, k).length < 4 && guard++ < 20) {
    let center = -1;
    for (let i = 0; i < w.map.owner.length; i++) {
      if (w.map.owner[i] !== -1 || (w.map.main[i] !== 4 && w.map.main[i] !== 5)) continue;
      const cx = i % w.width, cy = Math.floor(i / w.width);
      const near = w.cities.some((c) => c.alive && Math.hypot((c.center % w.width) - cx, Math.floor(c.center / w.width) - cy) < 10);
      if (!near) { center = i; break; }
    }
    if (center < 0) break;
    foundCity(w, { kingdom: k, center, radius: 1, isColony: true });
  }
  const cap = w.getCity(k.capitalCityId) || w.getCity(k.cities[0]);
  const g = ensureGarrison(w, cap);
  let troops = 0;
  for (const a of w.armies) if (a.alive && a.kingdomId === k.id) troops += a.units.filter((u) => w.getPerson(u.pid)?.alive).length;
  for (let i = troops; i <= 12; i++) {
    const p = createPerson(w, { city: cap, ageYears: 24, attr: { wu: 55, zhi: 50, zheng: 50, mei: 50, ye: 50, jian: 55 } });
    addUnitToArmy(w, g, p, false);
  }
}

function twoKingdoms(seed = 42) {
  const w = makeTestWorld({ seed, width: 128, height: 192, bands: 4, years: 22 });
  w.plots = [];
  w.plotById = new Map();
  const ks = w.kingdoms.filter((k) => k.alive && k.rulerId && w.getCity(k.capitalCityId)?.alive);
  assert.ok(ks.length >= 2, '应有两个有君主的国家');
  return { w, kA: ks[0], kB: ks[1] };
}

test('宣战谋划：国王先整军备战 24 个月，都城顶气泡，期满才宣战', () => {
  const { w, kA, kB } = twoKingdoms();
  // 清理两人已有外交纠葛，保证原版 isWarNeeded 成立
  w.truces = {};
  makeWarReady(w, kA);
  assert.equal(isWarNeeded(w, kA), true, '测试前置：kA 应满足原版 isWarNeeded');
  const plot = createWarPlot(w, kA, kB, { warType: 'conquest' });
  assert.ok(plot, '应创建宣战谋划');
  assert.equal(plot.type, 'war');
  assert.equal(plot.state, 'active');
  assert.equal(plot.progressMaxDays, PLAN_PLOT_MONTHS * 30);
  assert.equal(plot.progressMaxDays, PLAN_PLOT_DAYS);
  assert.equal(plot.warType, 'conquest');
  assert.deepEqual(plot.supporters, [kA.rulerId]);
  // 气泡锚定谋划国王的都城
  const anchors = plotAnchorCityIds(w, plot);
  assert.deepEqual(anchors, [kA.capitalCityId]);
  assert.equal(plotIconName('war'), 'sword');
  assert.ok(plotAccentColor('war'));
  // 谋划期间尚未宣战
  const hasWarBetween = () => w.wars.some((war) => war.active && ((war.attackers.includes(kA.id) && war.defenders.includes(kB.id)) || (war.attackers.includes(kB.id) && war.defenders.includes(kA.id))));
  assert.equal(hasWarBetween(), false);
  // 同一国王同时只能谋一事
  const dup = createWarPlot(w, kA, kB, { warType: 'spite' });
  assert.equal(dup, null, '同一国王已有谋划时不可再起谋划');
  // 未满 720 日不宣战
  w.dayIndex = plot.createdDay + PLAN_PLOT_DAYS - 1;
  stepPlotsDaily(w);
  assert.equal(w.plots.includes(plot), true);
  assert.equal(hasWarBetween(), false);
  // 期满宣战，谋划移除
  w.dayIndex = plot.createdDay + PLAN_PLOT_DAYS;
  stepPlotsDaily(w);
  assert.equal(w.plots.includes(plot), false);
  assert.equal(hasWarBetween(), true, '谋划期满应正式宣战');
  assert.equal(w.wars[w.wars.length - 1].type, 'conquest');
  // 史记记「整军备战」与「宣战」
  assert.ok(w.chronicle.some((e) => e.title === '整军备战'));
  assert.ok(w.chronicle.some((e) => e.title === '宣战'));
});

test('宣战谋划：国王身故或目标覆灭则谋划中止，不宣战', () => {
  const { w, kA, kB } = twoKingdoms(42);
  w.truces = {};
  makeWarReady(w, kA);
  const plot = createWarPlot(w, kA, kB);
  assert.ok(plot);
  const king = w.getPerson(kA.rulerId);
  king.alive = false;
  stepPlotsDaily(w);
  assert.equal(w.plots.includes(plot), false, '国王身故应中止谋划');
  assert.equal(w.wars.some((war) => war.active && war.attackers.includes(kA.id) && war.defenders.includes(kB.id)), false);
  // 另起一局：目标国王身故（仍存国家）不影响宣战谋划；目标覆灭则中止
  const { w: w2, kA: a2, kB: b2 } = twoKingdoms(43);
  w2.truces = {};
  makeWarReady(w2, a2);
  const p2 = createWarPlot(w2, a2, b2);
  assert.ok(p2);
  for (const cid of b2.cities.slice()) {
    const c = w2.getCity(cid);
    if (c && c.alive) { c.alive = false; }
  }
  b2.alive = false;
  stepPlotsDaily(w2);
  assert.equal(w2.plots.includes(p2), false, '目标覆灭应中止谋划');
  assert.equal(w2.wars.some((war) => war.active && war.attackers.includes(a2.id)), false);
});

test('结盟谋划：两国国王同时顶起握手气泡，24 个月期满缔结同盟', () => {
  const { w, kA, kB } = twoKingdoms(42);
  // 保持和平并拉高关系
  w.alliances = [];
  w.allianceById = new Map();
  w.wars = [];
  w.warById = new Map();
  const pairKey = kA.id < kB.id ? `${kA.id}|${kB.id}` : `${kB.id}|${kA.id}`;
  w.wars = [];
  // 使用 setRelation 写入关系
  setRelation(w, kA.id, kB.id, 60);
  assert.ok(getRelation(w, kA.id, kB.id) >= 32);
  const plot = createAlliancePlot(w, kA, kB);
  assert.ok(plot, '应创建结盟谋划');
  assert.equal(plot.type, 'alliance');
  assert.equal(plot.progressMaxDays, PLAN_PLOT_DAYS);
  assert.deepEqual(plot.supporters, [kA.rulerId, kB.rulerId]);
  assert.equal(plotIconName('alliance'), 'handshake');
  // 双方国王的都城都应出现气泡
  const anchors = plotAnchorCityIds(w, plot);
  assert.ok(anchors.includes(kA.capitalCityId));
  assert.ok(anchors.includes(kB.capitalCityId));
  assert.equal(anchors.length, 2);
  // 谋划期间尚未结盟
  assert.equal(getAllianceOf(w, kA.id), null);
  assert.equal(getAllianceOf(w, kB.id), null);
  // 未满 720 日不缔结
  w.dayIndex = plot.createdDay + PLAN_PLOT_DAYS - 1;
  stepPlotsDaily(w);
  assert.equal(w.plots.includes(plot), true);
  assert.equal(getAllianceOf(w, kA.id), null);
  // 期满缔结同盟
  w.dayIndex = plot.createdDay + PLAN_PLOT_DAYS;
  stepPlotsDaily(w);
  assert.equal(w.plots.includes(plot), false);
  const al = getAllianceOf(w, kA.id);
  assert.ok(al && al.active, '期满应缔结同盟');
  assert.ok(al.members.includes(kA.id) && al.members.includes(kB.id));
  assert.equal(getAllianceOf(w, kB.id)?.id, al.id);
  assert.ok(w.chronicle.some((e) => e.title === '密议结盟'));
  assert.ok(w.chronicle.some((e) => e.title === '缔结同盟' || e.title === '神圣同盟'));
});

test('结盟谋划：任一方国王身故或另结同盟则谋划中止', () => {
  const { w, kA, kB } = twoKingdoms(42);
  w.alliances = [];
  w.allianceById = new Map();
  w.wars = [];
  w.warById = new Map();
  setRelation(w, kA.id, kB.id, 60);
  const plot = createAlliancePlot(w, kA, kB);
  assert.ok(plot);
  const kingB = w.getPerson(kB.rulerId);
  kingB.alive = false;
  stepPlotsDaily(w);
  assert.equal(w.plots.includes(plot), false, '一方国王身故应中止结盟谋划');
  assert.equal(getAllianceOf(w, kA.id), null);
  // 另起：谋划途中一方已与他国结盟 -> 中止
  const { w: w2, kA: a2, kB: b2 } = twoKingdoms(44);
  w2.alliances = [];
  w2.allianceById = new Map();
  w2.wars = [];
  w2.warById = new Map();
  setRelation(w2, a2.id, b2.id, 60);
  const p2 = createAlliancePlot(w2, a2, b2);
  assert.ok(p2);
  const w2ks = w2.kingdoms.filter((k) => k.alive && k.id !== a2.id && k.id !== b2.id && k.rulerId);
  if (w2ks.length) {
    const al = formAlliance(w2, a2, w2ks[0], { silent: true });
    assert.ok(al);
    stepPlotsDaily(w2);
    assert.equal(w2.plots.includes(p2), false, '已另结同盟应中止原结盟谋划');
  }
});

test('谋划气泡样式映射与侍从/自立锚点', () => {
  assert.equal(plotIconName('rebellion'), 'fire');
  assert.equal(plotIconName('war'), 'sword');
  assert.equal(plotIconName('alliance'), 'handshake');
  assert.notEqual(plotAccentColor('war'), plotAccentColor('alliance'));
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 8 });
  const k = w.kingdoms.find((x) => x.alive && x.cities.length >= 2);
  if (k) {
    const nonCap = k.cities.map((id) => w.getCity(id)).find((c) => c && c.alive && c.id !== k.capitalCityId);
    if (nonCap) {
      const lord = { id: 99999 };
      const plot = { type: 'rebellion', state: 'active', supporters: [], initiatorPersonId: 99999, initiatorCityId: nonCap.id, initiatorKingdomId: k.id };
      // 人物不存在时回退起事城
      assert.deepEqual(plotAnchorCityIds(w, plot), [nonCap.id]);
    }
  }
});
