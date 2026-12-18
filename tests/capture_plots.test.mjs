import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestWorld } from './helpers.mjs';
import { createPerson } from '../src/entities/person.js';
import { createKingdom } from '../src/entities/kingdom.js';
import { makeArmy, addUnitToArmy, ensureGarrison } from '../src/sim/armies.js';
import { disbandArmy, removeArmy } from '../src/sim/battle.js';
import { declareWar, cedeCity, captureCity, makePeace, updateWars } from '../src/sim/war.js';
import {
  updateCityCaptures, findKingdomToJoinAfterCapture, cityTowerPoints,
  CAPTURE_FILL_PER_DAY, CAPTURE_ZONE_RADIUS,
} from '../src/sim/capture.js';
import {
  updatePlots, stepPlotsDaily, canLaunchRebellion, createRebellionPlot,
  cityArmyOf, REBELLION_PLOT_DAYS, REBELLION_PLOT_COST, REBELLION_PLOT_MONTHS,
} from '../src/sim/plots.js';
import { godInstigateRebellion, godTransferCity } from '../src/controls/godbox.js';

function addTestArmy(w, kid, n, x, y, targetCityId) {
  const army = makeArmy(w, { kingdomId: kid, kind: 'field', x, y, state: 'sieging', objective: 'attack' });
  army.targetCityId = targetCityId;
  for (let i = 0; i < n; i++) {
    const p = createPerson(w, {
      city: null, ageYears: 24,
      attr: { wu: 55, zhi: 50, zheng: 50, mei: 50, ye: 50, jian: 55 },
      talents: [],
    });
    p.kingdomId = kid;
    addUnitToArmy(w, army, p, i === 0);
    if (i === 0) { army.leaderId = p.id; p.role = 'general'; }
  }
  return army;
}

function clearGarrisons(w, city) {
  for (const a of w.armies.slice()) {
    if (a.alive && a.kind === 'garrison' && a.homeCityId === city.id) disbandArmy(w, a);
  }
}

test('城市占领：按城域控制点推进，箭塔提供 10 点/级防守权重，占满后城归攻方', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 6 });
  const k1 = w.kingdoms.find((k) => k.alive);
  const k2 = w.kingdoms.find((k) => k.alive && k.id !== k1.id);
  const c1 = w.getCity(k1.capitalCityId);
  const c2 = w.getCity(k2.capitalCityId);
  const cx = (c2.center % w.width) + 0.5;
  const cy = Math.floor(c2.center / w.width) + 0.5;
  declareWar(w, k1.id, k2.id, 'conquest', { ignoreTruce: true });
  clearGarrisons(w, c2);
  // 城防塔：1 级瞭望塔 = 10 控制点
  c2.buildings.push({ id: 90001, type: 'watchtower', level: 1, tile: c2.center, x: 0, y: 0 });
  assert.equal(cityTowerPoints(c2), 10);
  // 6 人攻城军压不过守方 10 点：占领值不增加
  const army = addTestArmy(w, k1.id, 6, cx, cy, c2.id);
  updateCityCaptures(w);
  assert.equal(c2.captureTicks, 0);
  assert.equal(c2.beingCapturedBy, null);
  assert.equal(c2.captureInfo.towerPoints, 10);
  assert.equal(c2.captureInfo.topKingdomId, k2.id);
  // 增兵至 26 人（>10）：占领值开始推进，记 beingCapturedBy
  for (let i = 0; i < 20; i++) {
    const p = createPerson(w, { city: null, ageYears: 24, attr: { wu: 55, zhi: 50, zheng: 50, mei: 50, ye: 50, jian: 55 }, talents: [] });
    p.kingdomId = k1.id;
    addUnitToArmy(w, army, p, false);
  }
  updateCityCaptures(w);
  assert.ok(c2.captureTicks > 0 && c2.captureTicks <= CAPTURE_FILL_PER_DAY + 1e-6);
  assert.equal(c2.beingCapturedBy, k1.id);
  assert.equal(c2.captureInfo.topKingdomId, k1.id);
  // 约 67 日占满（100 / 1.5）
  let guard = 0;
  while (c2.kingdomId === k2.id && guard++ < 120) updateCityCaptures(w);
  assert.equal(c2.kingdomId, k1.id, '占领值满后城市应归攻方');
  assert.ok(guard < 80, '占领应在约 67 日内完成');
  assert.equal(c2.captureTicks, 0);
  assert.equal(c2.beingCapturedBy, null);
  assert.equal(army.alive, true);
  const war = w.wars[w.wars.length - 1];
  assert.ok(war.occupied.some((o) => o.cityId === c2.id && o.originalKingdomId === k2.id && o.byKingdomId === k1.id));
  assert.ok(war.score > 0);
  assert.equal(c2.history.owners[c2.history.owners.length - 1].kingdomId, k1.id);
  // 城破后守军解散、攻方军队转为驻守
  assert.equal(w.armies.filter((a) => a.alive && a.kind === 'garrison' && a.homeCityId === c2.id && a.kingdomId === k2.id).length, 0);
  assert.equal(army.state, 'idle');
  // 防止未使用变量告警
  assert.ok(c1.alive);
  assert.ok(CAPTURE_ZONE_RADIUS > 0);
});

test('城市占领：无兵驻守或守方占优时占领值衰减并清空', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 6 });
  const k1 = w.kingdoms.find((k) => k.alive);
  const k2 = w.kingdoms.find((k) => k.alive && k.id !== k1.id);
  const c2 = w.getCity(k2.capitalCityId);
  const cx = (c2.center % w.width) + 0.5;
  const cy = Math.floor(c2.center / w.width) + 0.5;
  declareWar(w, k1.id, k2.id, 'conquest', { ignoreTruce: true });
  clearGarrisons(w, c2);
  const army = addTestArmy(w, k1.id, 26, cx, cy, c2.id);
  for (let i = 0; i < 10; i++) updateCityCaptures(w);
  assert.ok(c2.captureTicks >= 14 && c2.captureTicks <= 16, `10 日后应约 15 点，实际 ${c2.captureTicks}`);
  // 攻方撤离：无任何控制点，按原版无兵衰减（0.5/1.1 比例）逐日回落至 0
  removeArmy(w, army);
  let guard = 0;
  while (c2.captureTicks > 0 && guard++ < 100) updateCityCaptures(w);
  assert.equal(c2.captureTicks, 0);
  assert.equal(c2.beingCapturedBy, null);
  assert.equal(c2.captureInfo, null);
  assert.equal(c2.kingdomId, k2.id);
  assert.ok(guard < 40);
});

test('城市占领：非主战盟国攻取时战果归战事主战领袖（原版 findKingdomToJoinAfterCapture）', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 6 });
  const k1 = w.kingdoms.find((k) => k.alive);
  const k2 = w.kingdoms.find((k) => k.alive && k.id !== k1.id);
  const k3 = createKingdom(w, { name: '丙国', stage: 'kingdom' });
  const c2 = w.getCity(k2.capitalCityId);
  declareWar(w, k1.id, k2.id, 'conquest', { ignoreTruce: true });
  const war = w.wars[w.wars.length - 1];
  war.attackers.push(k3.id); // 丙国为盟军，非主战方
  assert.equal(findKingdomToJoinAfterCapture(w, c2, k3).id, k1.id, '盟军攻取应归主攻国');
  assert.equal(findKingdomToJoinAfterCapture(w, c2, k1).id, k1.id, '主攻国亲自攻取归自己');
});

test('停战议和：数度易手的城市按战前归属归还，不因末次易手记录误判', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 6, years: 30 });
  const k1 = w.kingdoms.find((k) => k.alive && k.cities.length >= 2);
  const k2 = w.kingdoms.find((k) => k.alive && k.id !== k1.id && k.cities.length >= 2);
  const c2 = w.getCity(k2.cities.find((id) => id !== k2.capitalCityId));
  declareWar(w, k1.id, k2.id, 'conquest', { ignoreTruce: true });
  const war = w.wars[w.wars.length - 1];
  assert.equal(captureCity(w, null, c2, { kingdomId: k1.id }), true);
  assert.equal(c2.kingdomId, k1.id);
  assert.equal(captureCity(w, null, c2, { kingdomId: k2.id }), true);
  assert.equal(c2.kingdomId, k2.id);
  assert.ok(war.occupied.length >= 2);
  makePeace(w, war, { keepOccupied: false, silent: true });
  assert.equal(c2.kingdomId, k2.id, '恢复战前归属：该城战前本属守方');
  assert.equal(war.active, false);
});

test('灭国止战：一方覆灭时不记停战议和，战果转为覆灭结算', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 6 });
  const k1 = w.kingdoms.find((k) => k.alive);
  const k2 = w.kingdoms.find((k) => k.alive && k.id !== k1.id);
  assert.ok(k1 && k2, '应有两个存活国家');
  declareWar(w, k1.id, k2.id, 'conquest', { ignoreTruce: true });
  const war = w.wars[w.wars.length - 1];
  war.attackers = [k1.id];
  war.defenders = [k2.id];
  const k2Cities = k2.cities.map((id) => w.getCity(id)).filter((c) => c && c.alive);
  assert.ok(k2Cities.length > 0);
  for (const c of k2Cities) assert.equal(captureCity(w, null, c, { kingdomId: k1.id }), true);
  assert.equal(k2.alive, false, '失尽城池应亡国');
  const beforePeace = w.chronicle.filter((e) => e.type === 'peace').length;
  updateWars(w);
  assert.equal(war.active, false, '一方覆灭后战事应结束');
  assert.equal(war.result.annihilation, true);
  assert.ok(!/罢兵言和|停战议和/.test(war.result.summary), '战果不得写成议和');
  assert.equal(w.chronicle.filter((e) => e.type === 'peace').length, beforePeace, '灭国后不得追加停战议和事件');
  assert.equal(w.chronicle.some((e) => /罢兵言和/.test(e.text || '')), false);
  for (const c of k2Cities) assert.equal(c.kingdomId, k1.id, '故土归于胜者');
});

test('正常议和仍记停战议和，silent 调用不记事件', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 6 });
  const a = w.kingdoms.find((k) => k.alive);
  const b = w.kingdoms.find((k) => k.alive && k.id !== a.id);
  declareWar(w, a.id, b.id, 'conquest', { ignoreTruce: true });
  const war = w.wars[w.wars.length - 1];
  war.attackers = [a.id];
  war.defenders = [b.id];
  const before = w.chronicle.filter((e) => e.type === 'peace').length;
  makePeace(w, war, { keepOccupied: false });
  assert.equal(w.chronicle.filter((e) => e.type === 'peace').length, before + 1);
  const ev = w.chronicle.filter((e) => e.type === 'peace').pop();
  assert.equal(ev.title, '停战议和');
  assert.ok(/罢兵言和/.test(ev.text));
  assert.equal(war.result.annihilation, false);
  // silent 调用（测试/内部结算）不写议和事件
  const war2 = declareWar(w, a.id, b.id, 'conquest', { ignoreTruce: true, silentLog: true });
  assert.ok(war2);
  war2.attackers = [a.id];
  war2.defenders = [b.id];
  const count2 = w.chronicle.filter((e) => e.type === 'peace').length;
  makePeace(w, war2, { keepOccupied: false, silent: true });
  assert.equal(w.chronicle.filter((e) => e.type === 'peace').length, count2);
});

// ---------------- 叛乱密谋 ----------------

function preparePlotWorld() {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 6, years: 50 });
  // 选一个王国阶段（城数上限 5）的国家，割 4 城使其达到 6 城 > 上限（原版小国裂土条件：<=6 城须超出城数上限）
  const k = w.kingdoms.find((x) => x.alive && x.stage === 'kingdom' && x.cities.length >= 2)
    || w.kingdoms.find((x) => x.alive && x.cities.length >= 2);
  assert.ok(k, '应有可扩城的国家');
  let guard = 0;
  while (k.cities.length < 6 && guard++ < 12) {
    const extra = w.cities.find((c) => c.alive && c.kingdomId !== k.id && c.id !== k.capitalCityId);
    if (!extra) break;
    const ok = godTransferCity(w, extra, k.id) || cedeCity(w, extra, k);
    if (!ok && extra.kingdomId !== k.id) break;
  }
  assert.ok(k.cities.length >= 6, '测试国应有 6 城以越过城数上限');
  // 固定君主的城限加成为常主档（+2）并移除扩城科技，使王国阶段城限恒为 5 < 6（避免世界演化差异导致偶发不触发小国条件）
  const limitKing = k.rulerId ? w.getPerson(k.rulerId) : null;
  if (limitKing) limitKing.attr.zheng = 40;
  k.techs = (k.techs || []).filter((id) => !['law_code', 'imperial_exam', 'provincial'].includes(id));
  let city = null;
  let lord = null;
  for (const cid of k.cities) {
    if (cid === k.capitalCityId) continue;
    const c = w.getCity(cid);
    if (!c || !c.alive) continue;
    const p = c.lordId ? w.getPerson(c.lordId) : null;
    if (!p || !p.alive || p.role === 'king') continue;
    city = c; lord = p; break;
  }
  assert.ok(city && lord, '应有可谋划的非都城城主');
  lord.age = 32;
  lord.influence = 600;
  lord.role = 'lord';
  // 仅选定的起事城人心思变（原版忠诚度 < 0），其余城市保持安定
  for (const cid of k.cities) {
    const c = w.getCity(cid);
    if (c && c.alive) c.loyalty = 40;
  }
  city.loyalty = -15; // 人心思变（原版 < 0）
  // 给起事城市补足守军（≥10），且确保能压过都城守军折减阈值
  const g = ensureGarrison(w, city);
  while (cityArmyOf(w, city) < 16) {
    const p = createPerson(w, { city, ageYears: 24, attr: { wu: 55, zhi: 50, zheng: 50, mei: 50, ye: 50, jian: 55 }, talents: [] });
    addUnitToArmy(w, g, p, false);
  }
  return { w, k, city, lord };
}

test('叛乱密谋：起事条件（国龄>15年、非都城人心思变；低守军与小国不再锁死）', () => {
  const { w, k, city, lord } = preparePlotWorld();
  assert.ok(k.cities.length >= 6, '测试国应有 6 城');
  assert.equal(canLaunchRebellion(w, k, city, lord), true);
  // 原版 getAge() <= 15 拒绝：getAge = 已过年数 + 1，故已过 >=15 年即可；已过 14 年（getAge=15）拒绝
  const fy = k.foundedYear;
  k.foundedYear = w.year - 14;
  assert.equal(canLaunchRebellion(w, k, city, lord), false);
  k.foundedYear = w.year - 15;
  assert.equal(canLaunchRebellion(w, k, city, lord), true);
  k.foundedYear = fy;
  // 城市须人心思变（原版忠诚度 < 0）
  city.loyalty = 40;
  assert.equal(canLaunchRebellion(w, k, city, lord), false);
  city.loyalty = -15;
  // 都城不可起事
  const cap = w.getCity(k.capitalCityId);
  if (cap) assert.equal(canLaunchRebellion(w, k, cap, lord), false);
  // 小国（≤6 城且未超国王城限）与低守军（仅城主）也不再阻止起事
  k.stage = 'empire';
  k.techs = [];
  const garrison = w.armies.find((a) => a.alive && a.kind === 'garrison' && a.homeCityId === city.id);
  if (garrison) garrison.units = garrison.units.filter((u) => u.isLeader);
  assert.equal(canLaunchRebellion(w, k, city, lord), true, '守军不足10、小国未超城限时仍可起事');
});

test('同一国家可同时筹划多起叛乱密谋（不同城主并行）', () => {
  const { w, k, city, lord } = preparePlotWorld();
  for (const p of w.people) if (p.alive) p.influence = 0;
  w.plots = [];
  w.plotById = new Map();
  w.lastPlotDay = -1e9;
  k.stage = 'empire'; // 城限高于 6，验证“小国须超城限”不再阻塞
  k.techs = [];
  const another = w.cities.find((c) => c.alive && c.kingdomId === k.id && c.id !== k.capitalCityId && c.id !== city.id);
  assert.ok(another, '应存在另一座非都城');
  const lord2 = w.getPerson(another.lordId);
  assert.ok(lord2, '另一城应有城主');
  for (const [c, l] of [[city, lord], [another, lord2]]) {
    l.age = 32;
    l.influence = 600;
    c.loyalty = -20;
    const g = w.armies.find((a) => a.alive && a.kind === 'garrison' && a.homeCityId === c.id);
    if (g) g.units = g.units.filter((u) => u.isLeader);
  }
  updatePlots(w);
  const plots = w.plots.filter((p) => p.state === 'active' && p.type === 'rebellion' && p.initiatorKingdomId === k.id);
  assert.ok(plots.length >= 2, '同一国家应允许同时存在多起叛乱密谋');
  assert.ok(plots.some((p) => p.initiatorCityId === city.id) && plots.some((p) => p.initiatorCityId === another.id));
});

test('叛乱密谋：城主需 500 影响力发起，谋划 24 个月（720 日）期满才举旗独立', () => {
  const { w, k, city, lord } = preparePlotWorld();
  // 隔离变量：清空其余人物影响力并重置谋划冷却，避免国王宣战谋划占用冷却导致本测试偶发失败
  for (const p of w.people) if (p.alive && p.id !== lord.id) p.influence = 0;
  w.lastPlotDay = -1e9;
  // 影响力不足 500 时不发起密谋
  lord.influence = 100;
  updatePlots(w);
  assert.equal(w.plots.filter((p) => p.type === 'rebellion').length, 0, '影响力不足不应发起密谋');
  // 影响力足够：发起密谋、扣除 500、暂不独立
  lord.influence = 4000;
  const beforeKingdoms = w.kingdoms.length;
  updatePlots(w);
  const plot = w.plots.find((p) => p.type === 'rebellion' && p.initiatorCityId === city.id);
  assert.ok(plot, '应创建自立密谋');
  assert.equal(plot.progressMaxDays, REBELLION_PLOT_MONTHS * 30);
  assert.equal(plot.supporters.includes(lord.id), true);
  assert.ok(lord.influence < 4000 - REBELLION_PLOT_COST + 600, '应扣除 500 影响力');
  assert.equal(city.kingdomId, k.id, '密谋期间尚未独立');
  assert.equal(w.kingdoms.length, beforeKingdoms);
  assert.equal(plot.createdDay, w.dayIndex);
  // 谋划未满：不举事
  w.dayIndex = plot.createdDay + REBELLION_PLOT_DAYS - 1;
  stepPlotsDaily(w);
  assert.equal(w.plots.includes(plot), true);
  assert.equal(city.kingdomId, k.id);
  assert.equal(w.kingdoms.length, beforeKingdoms);
  // 满 720 日：举旗独立，旧国为主攻、新国为守方的起义战事
  w.dayIndex = plot.createdDay + REBELLION_PLOT_DAYS;
  stepPlotsDaily(w);
  assert.equal(w.plots.includes(plot), false);
  assert.equal(w.kingdoms.length, beforeKingdoms + 1);
  const newK = w.getKingdom(city.kingdomId);
  assert.notEqual(newK.id, k.id);
  assert.equal(newK.alive, true);
  assert.equal(newK.founderName, lord.name);
  assert.equal(newK.capitalCityId, city.id);
  assert.equal(newK.rulerId, lord.id);
  assert.equal(lord.role, 'king');
  assert.equal(k.cities.includes(city.id), false);
  assert.ok((k.reign?.rebellions || 0) >= 1);
  const war = w.wars.find((x) => x.active && x.type === 'rebellion' && x.defenders.includes(newK.id));
  assert.ok(war, '应爆发起义战事');
  assert.ok(war.attackers.includes(k.id));
  assert.ok(war.defenders.includes(newK.id));
  assert.equal(war.mainAttackerId, k.id);
  assert.equal(war.mainDefenderId, newK.id);
  // 新国科技从旧国回退继承（若旧国有科技）
  assert.ok(newK.techs.length <= k.techs.length);
});

test('叛乱密谋：首领身故/失城/易国则密谋中止', () => {
  const { w, k, city, lord } = preparePlotWorld();
  const before = w.kingdoms.length;
  const plot = createRebellionPlot(w, city, lord);
  assert.ok(plot);
  assert.equal(w.plots.filter((p) => p.type === 'rebellion').length, 1);
  lord.alive = false;
  stepPlotsDaily(w);
  assert.equal(w.plots.filter((p) => p.type === 'rebellion').length, 0, '首领身故应中止密谋');
  assert.equal(w.kingdoms.length, before, '中止后不应新建国家');
  assert.equal(city.kingdomId, k.id);
});

test('神盒挑唆叛乱：同样进入密谋期，24 个月后举旗（非立即独立）', () => {
  const { w, k, city, lord } = preparePlotWorld();
  const before = w.kingdoms.length;
  const plot = godInstigateRebellion(w, city);
  assert.ok(plot && plot.type === 'rebellion');
  assert.equal(plot.byGod, true);
  assert.equal(w.kingdoms.length, before);
  assert.equal(city.kingdomId, k.id);
  assert.equal(godInstigateRebellion(w, city), null, '同一国已有密谋时不应重复发起');
  assert.equal(godInstigateRebellion(w, w.getCity(k.capitalCityId)), null, '都城不可挑唆');
  w.dayIndex = plot.createdDay + REBELLION_PLOT_DAYS;
  stepPlotsDaily(w);
  const newK = w.getKingdom(city.kingdomId);
  assert.notEqual(newK.id, k.id);
  assert.equal(newK.rulerId, lord.id);
  assert.equal(w.kingdoms.length, before + 1);
});
