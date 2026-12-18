import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestWorld } from './helpers.mjs';
import { TILE } from '../src/core/constants.js';
import { generateRoadsFromTile } from '../src/sim/road.js';
import { findBuildingTile } from '../src/entities/city.js';
import {
  WONDERS, WONDER_BY_ID, WONDER_MAINTENANCE_START_YEARS, WONDER_MAINTENANCE_RATE,
} from '../src/data/wonders.js';
import {
  WONDER_EFFECT_KEYS, canStartWonder, startWonderConstruction, updateWonders,
  activeWonderEffects, getWonderStatus, listKingdomWonders, listKingdomWonderProjects,
  kingdomResourceTotals, pickWonderForKingdom, cancelWonderProject, wonderMaintenanceCost,
  canDemolishWonder, demolishWonder, chargeWonderMaintenance,
} from '../src/sim/wonders.js';
import { accrueInfluence } from '../src/sim/plots.js';
import { calculateCityLoyalty } from '../src/sim/loyalty.js';
import { techPointsForKingdom } from '../src/sim/research.js';
import { calcCityMonthly } from '../src/sim/economy.js';
import { cityTradeRange } from '../src/sim/trade.js';
import { addUnitToArmy, makeArmy } from '../src/sim/armies.js';
import { createPerson } from '../src/entities/person.js';
import { getWonderSprite } from '../src/render/sprites.js';

// ---------------- 道路复用 ----------------

function makeRoadFixture(size = 17) {
  const W = size, H = size;
  const main = new Uint8Array(W * H).fill(TILE.SOIL_LOW);
  const owner = new Int16Array(W * H).fill(1);
  const building = new Int16Array(W * H).fill(-1);
  const road = new Uint8Array(W * H);
  const trees = new Uint8Array(W * H);
  const map = { width: W, height: H, main, owner, building, road, trees };
  const tiles = [];
  for (let i = 0; i < W * H; i++) tiles.push(i);
  const world = { seed: 42, map, getKingdom: () => null, getCity: () => null };
  const city = { id: 1, alive: true, kingdomId: 1, center: 8 * W + 8, tiles, buildings: [], policy: {} };
  return { world, city, map, W, H };
}

test('道路生成优先复用既有路网：即使邻近无路建筑更近，也先接入已有道路；无路时才新铺路连接建筑', () => {
  const fx = makeRoadFixture(17);
  const { world, city, map, W } = fx;
  const idx = (x, y) => y * W + x;
  city.buildings = [
    { id: 1, type: 'palace', level: 1, tile: idx(8, 8), x: 8, y: 8 },
    { id: 2, type: 'house', level: 1, tile: idx(8, 9), x: 8, y: 9 },
  ];
  map.building[idx(8, 8)] = 1;
  map.building[idx(8, 9)] = 2;
  map.road[idx(12, 8)] = 1; // 既有道路（距起点 4 格），邻近建筑仅距 1 格

  const painted = generateRoadsFromTile(world, city, idx(8, 8), { maxWave: 12, maxTargets: 1 });
  assert.ok(painted >= 3, `应沿最短新路接入既有道路，实际铺设 ${painted} 格`);
  for (const x of [9, 10, 11]) {
    assert.ok(map.road[idx(x, 8)] > 0, `新路应经过 (${x},8) 接入既有道路`);
  }
  assert.equal(map.road[idx(12, 8)], 1, '既有道路应被保留复用');
  assert.equal(map.road[idx(8, 9)], 0, '不应另铺一条路去连接更近但无路的建筑');

  // 完全没有道路时，才允许新造道路连接邻近建筑
  const fx2 = makeRoadFixture(17);
  const idx2 = (x, y) => y * fx2.W + x;
  fx2.city.buildings = [
    { id: 1, type: 'palace', level: 1, tile: idx2(8, 8), x: 8, y: 8 },
    { id: 2, type: 'house', level: 1, tile: idx2(8, 9), x: 8, y: 9 },
  ];
  fx2.map.building[idx2(8, 8)] = 1;
  fx2.map.building[idx2(8, 9)] = 2;
  const painted2 = generateRoadsFromTile(fx2.world, fx2.city, idx2(8, 8), { maxWave: 10, maxTargets: 1 });
  assert.ok(painted2 > 0, '无道路时应新造道路接入邻近建筑');
  assert.ok(fx2.map.road[idx2(8, 9)] > 0 && fx2.map.road[idx2(8, 8)] > 0, '新路应连通起点与邻近建筑');
});

test('建筑选址尽量复用已有道路：沿既有道路附近选址比例显著提高', () => {
  const fx = makeRoadFixture(25);
  const { world, city, map, W } = fx;
  const cy = 12, cx = 12;
  const idx = (x, y) => y * W + x;
  city.center = idx(cx, cy);
  city.buildings = [{ id: 1, type: 'palace', level: 1, tile: idx(cx, cy), x: cx, y: cy }];
  map.building[idx(cx, cy)] = 1;
  for (let x = 4; x <= 20; x++) map.road[idx(x, cy - 1)] = 1;
  let roadAdjacent = 0;
  for (let n = 0; n < 5; n++) {
    const tile = findBuildingTile(world, city, 'house');
    assert.ok(tile >= 0, '应能找到民居选址');
    const tx = tile % W, ty = Math.floor(tile / W);
    let nearRoad = false;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      if ((map.road[idx(tx + dx, ty + dy)] || 0) > 0) nearRoad = true;
    }
    if (nearRoad) roadAdjacent++;
    const b = { id: 2 + n, type: 'house', level: 1, tile, x: tx, y: ty };
    city.buildings.push(b);
    map.building[tile] = b.id;
  }
  assert.ok(roadAdjacent >= 4, `5 座新建筑中至少 4 座应紧邻既有道路选址，实际 ${roadAdjacent} 座`);
});

// ---------------- 奇观系统 ----------------

function setupWonderKingdom() {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 3 });
  const k = w.kingdoms.find((x) => x.alive && x.rulerId && w.getPerson(x.rulerId)?.alive && w.getCity(x.capitalCityId)?.alive);
  assert.ok(k, '应有存活国家');
  k.stage = 'kingdom';
  k.treasury = 6000;
  const cities = k.cities.map((id) => w.getCity(id)).filter((c) => c && c.alive);
  for (const c of cities) {
    c.resources.wood = 600;
    c.resources.stone = 600;
    c.resources.iron = 300;
  }
  return { w, k, cities };
}

function addWonderBuilding(w, k, city, wonderId, builtYear = w.year) {
  const building = {
    id: w.nextId('building'),
    type: 'wonder',
    wonderId,
    level: 1,
    tile: city.center,
    x: city.center % w.width,
    y: Math.floor(city.center / w.width),
    builtYear,
    lastMaintenanceYear: null,
  };
  city.buildings.push(building);
  return building;
}

function finishWonderProject(w, k) {
  const city = w.getCity(k.capitalCityId) || w.cities.find((c) => c && c.wonderProject);
  assert.ok(city && city.wonderProject, '应有在建奇观');
  let guard = 0;
  while (city.wonderProject && guard++ < 60) updateWonders(w, { startChance: 0 });
  assert.ok(guard < 60, '奇观应按月推进并在合理月数内落成');
  return city;
}

test('奇观数据：共 15 种、费用与工期完整、每种 buff 组合互不相同', () => {
  assert.equal(WONDERS.length, 15);
  assert.equal(WONDER_MAINTENANCE_START_YEARS, 100);
  assert.equal(WONDER_MAINTENANCE_RATE, 0.05);
  const ids = new Set();
  const names = new Set();
  const sigs = new Set();
  for (const def of WONDERS) {
    assert.ok(def.id && !ids.has(def.id), `奇观 id 唯一：${def.id}`);
    ids.add(def.id);
    assert.ok(def.name && !names.has(def.name), `奇观名称唯一：${def.name}`);
    names.add(def.name);
    assert.ok(def.cost.gold >= 1000 && def.cost.wood > 0 && def.cost.stone > 0 && def.cost.iron > 0, `${def.name} 应有大量金币与材料成本`);
    assert.ok(def.months >= 8, `${def.name} 应有较长工期`);
    assert.ok(def.effectText && def.desc, `${def.name} 应有完整文案`);
    const keys = Object.keys(def.effect || {});
    assert.ok(keys.length >= 1, `${def.name} 应有至少一种 buff`);
    for (const key of keys) {
      assert.ok(WONDER_EFFECT_KEYS.includes(key), `${def.name} 的 buff ${key} 应可被系统识别`);
      assert.ok(typeof def.effect[key] === 'number' && def.effect[key] !== 0, `${def.name}.${key} 应为非零数值`);
    }
    const sig = keys.slice().sort().map((key) => `${key}:${def.effect[key]}`).join('|');
    assert.equal(sigs.has(sig), false, `${def.name} 的 buff 组合不得与其他奇观完全相同`);
    sigs.add(sig);
  }
  assert.equal(sigs.size, 15, '15 种奇观的 buff 应各不相同');
});

test('15 种奇观增益全部纳入永久聚合（永久有效、不因时间衰减）', () => {
  const { w, k, cities } = setupWonderKingdom();
  const city = w.getCity(k.capitalCityId);
  for (const def of WONDERS) addWonderBuilding(w, k, city, def.id, w.year - 300);
  const fx = activeWonderEffects(w, k);
  assert.equal(fx.activeWonders.length, 15, '所有已建成奇观永久有效');
  for (const key of WONDER_EFFECT_KEYS) {
    const expected = WONDERS.reduce((s, d) => s + (d.effect[key] || 0), 0);
    assert.ok(Math.abs(fx[key] - expected) < 1e-9, `${key} 聚合应为 ${expected}，实际 ${fx[key]}`);
  }
  assert.ok(cities.length >= 1);
});

test('奇观建造：需王国阶段、每国仅造一座、扣除大量国库金币与全国资源、同时只能建一座', () => {
  const { w, k, cities } = setupWonderKingdom();
  const def = WONDER_BY_ID.sky_altar;

  const oldStage = k.stage;
  k.stage = 'city';
  assert.equal(canStartWonder(w, k, def.id).ok, false, '非王国阶段不得兴建奇观');
  k.stage = oldStage;

  // 国库不足
  const treasuryBackup = k.treasury;
  k.treasury = def.cost.gold - 1;
  const lackGold = canStartWonder(w, k, def.id);
  assert.equal(lackGold.ok, false);
  assert.ok(lackGold.reason.includes('金币'));
  k.treasury = treasuryBackup;

  // 材料不足（全国合计）
  const woodBackup = cities.map((c) => c.resources.wood);
  for (const c of cities) c.resources.wood = 0;
  const lackRes = canStartWonder(w, k, def.id);
  assert.equal(lackRes.ok, false);
  assert.ok(lackRes.reason.includes('木材'));
  cities.forEach((c, i) => { c.resources.wood = woodBackup[i]; });

  const beforeTotals = kingdomResourceTotals(w, k);
  const beforeTreasury = k.treasury;
  const res = startWonderConstruction(w, k, def.id);
  assert.equal(res.ok, true, res.reason || '应成功开工');
  assert.equal(k.treasury, beforeTreasury - def.cost.gold, '应扣除大量国库金币');
  const afterTotals = kingdomResourceTotals(w, k);
  assert.equal(beforeTotals.wood - afterTotals.wood, def.cost.wood, '全国木材扣除');
  assert.equal(beforeTotals.stone - afterTotals.stone, def.cost.stone, '全国石料扣除');
  assert.equal(beforeTotals.iron - afterTotals.iron, def.cost.iron, '全国铁矿扣除');
  for (const c of cities) {
    assert.ok((c.resources.wood || 0) >= 0 && (c.resources.stone || 0) >= 0 && (c.resources.iron || 0) >= 0, '城市资源不得为负');
  }
  const buildCity = w.getCity(res.city.id);
  assert.ok(buildCity.wonderProject && buildCity.wonderProject.wonderId === def.id, '应创建在建奇观工程');
  assert.equal(w.map.building[res.tile], -2, '应预留奇观地块');
  assert.equal(listKingdomWonderProjects(w, k).length, 1);
  assert.equal(getWonderStatus(w, k, def.id).project, buildCity.wonderProject);
  const second = canStartWonder(w, k, WONDER_BY_ID.war_colossus.id);
  assert.equal(second.ok, false);
  assert.ok(second.reason.includes('在建'));

  // 取消工程释放地块
  assert.equal(cancelWonderProject(w, buildCity), true);
  assert.equal(buildCity.wonderProject, null);
  assert.equal(w.map.building[res.tile], -1);
  assert.equal(listKingdomWonderProjects(w, k).length, 0);

  // 一旦建成，不可再建第二座（每国仅可造一座）
  const res2 = startWonderConstruction(w, k, def.id);
  assert.equal(res2.ok, true, res2.reason);
  finishWonderProject(w, k);
  assert.equal(listKingdomWonders(w, k).length, 1);
  const third = canStartWonder(w, k, WONDER_BY_ID.war_colossus.id);
  assert.equal(third.ok, false, '已有奇观后不得再建第二座');
  assert.ok(third.reason.includes('每国仅可建造一座奇观'));
  const same = canStartWonder(w, k, def.id);
  assert.equal(same.ok, false);
  assert.ok(same.reason.includes('已建成'));
});

test('奇观落成后永久显效；满 100 年起每年扣缴建造成本 5% 的金币与材料维护费', () => {
  const { w, k, cities } = setupWonderKingdom();
  const def = WONDER_BY_ID.sky_altar;
  const res = startWonderConstruction(w, k, def.id);
  assert.equal(res.ok, true, res.reason);
  const city = w.getCity(res.city.id);
  let guard = 0;
  while (city.wonderProject && guard++ < 60) updateWonders(w, { startChance: 0 });
  const building = city.buildings.find((b) => b.type === 'wonder' && b.wonderId === def.id);
  assert.ok(building, '落成后应作为奇观建筑存在');
  assert.equal(building.builtYear, w.year);
  assert.equal(w.map.building[building.tile], building.id);
  assert.equal(activeWonderEffects(w, k).kingInfluencePerMonth, 10, '落成即永久生效');

  // 300 年后仍然有效（永久 buff，不再有 100 年有效期）
  w.year = building.builtYear + 300;
  assert.equal(activeWonderEffects(w, k).kingInfluencePerMonth, 10, '奇观 buff 永久有效');
  assert.equal(getWonderStatus(w, k, def.id).inMaintenance, true);

  // 满 100 年起岁修：年度扣除建造费用 × 5% 金币与材料
  w.year = building.builtYear + WONDER_MAINTENANCE_START_YEARS;
  w.month = 1;
  k.treasury = 10000;
  for (const c of cities) {
    c.resources.wood = 1000;
    c.resources.stone = 1000;
    c.resources.iron = 500;
  }
  const fee = wonderMaintenanceCost(def);
  assert.deepEqual(fee, { gold: 70, wood: 10, stone: 12, iron: 3 }, '天空圣坛 5% 岁修费');
  const tre0 = k.treasury;
  const totals0 = kingdomResourceTotals(w, k);
  updateWonders(w, { startChance: 0 });
  assert.equal(k.treasury, tre0 - fee.gold, '年度岁修扣除金币');
  const totals1 = kingdomResourceTotals(w, k);
  assert.equal(totals0.wood - totals1.wood, fee.wood, '年度岁修扣除木材');
  assert.equal(totals0.stone - totals1.stone, fee.stone, '年度岁修扣除石料');
  assert.equal(totals0.iron - totals1.iron, fee.iron, '年度岁修扣除铁矿');
  assert.equal(building.lastMaintenanceYear, w.year, '记录本年度已缴岁修');
  // 同一年重复调用不重复扣费
  updateWonders(w, { startChance: 0 });
  assert.equal(k.treasury, tre0 - fee.gold, '同一年不得重复扣岁修');
  // 下一年继续扣费
  w.year += 1;
  w.month = 1;
  updateWonders(w, { startChance: 0 });
  assert.equal(k.treasury, tre0 - fee.gold * 2, '满 100 年后每年都要缴岁修');
});

test('满 100 年后无力缴纳岁修则奇观荒废；满 100 年后可选择拆除并解除永久效果', () => {
  // 1) 无力缴纳岁修 → 奇观荒废、地块释放、增益消失
  {
    const { w, k, cities } = setupWonderKingdom();
    const def = WONDER_BY_ID.unity_sanctum;
    const res = startWonderConstruction(w, k, def.id);
    assert.equal(res.ok, true, res.reason);
    const city = w.getCity(res.city.id);
    let guard = 0;
    while (city.wonderProject && guard++ < 60) updateWonders(w, { startChance: 0 });
    const building = city.buildings.find((b) => b.type === 'wonder' && b.wonderId === def.id);
    assert.ok(building);
    w.year = building.builtYear + WONDER_MAINTENANCE_START_YEARS;
    w.month = 1;
    k.treasury = 0;
    for (const c of cities) { c.resources.wood = 0; c.resources.stone = 0; c.resources.iron = 0; }
    updateWonders(w, { startChance: 0 });
    assert.equal(city.buildings.some((b) => b.id === building.id), false, '无力岁修应荒废并移除奇观');
    assert.notEqual(w.map.building[building.tile], building.id, '荒地应释放地图标记');
    assert.equal(activeWonderEffects(w, k).loyaltyBonus, 0, '荒废后永久效果失效');
  }

  // 2) 未满 100 年不可拆除；满 100 年可拆除；拆除后可再建其他奇观
  {
    const { w, k } = setupWonderKingdom();
    const def = WONDER_BY_ID.sky_altar;
    const res = startWonderConstruction(w, k, def.id);
    assert.equal(res.ok, true, res.reason);
    const city = w.getCity(res.city.id);
    let guard = 0;
    while (city.wonderProject && guard++ < 60) updateWonders(w, { startChance: 0 });
    const building = city.buildings.find((b) => b.type === 'wonder' && b.wonderId === def.id);
    assert.ok(building);
    const early = demolishWonder(w, k, def.id);
    assert.equal(early.ok, false, '未满 100 年不可拆除');
    assert.ok(early.reason.includes('100'));
    assert.equal(city.buildings.some((b) => b.id === building.id), true);

    w.year = building.builtYear + WONDER_MAINTENANCE_START_YEARS;
    assert.equal(canDemolishWonder(w, k, def.id).ok, true);
    const done = demolishWonder(w, k, def.id);
    assert.equal(done.ok, true, done.reason);
    assert.equal(city.buildings.some((b) => b.id === building.id), false, '拆除后奇观建筑移除');
    assert.notEqual(w.map.building[building.tile], building.id);
    assert.equal(activeWonderEffects(w, k).kingInfluencePerMonth, 0, '拆除后增益消失');
    assert.equal(getWonderStatus(w, k, def.id).built, null);
    const historyRec = (k.history?.wonders || []).find((r) => r.wonderId === def.id && r.cityId === city.id);
    assert.equal(historyRec?.demolishedYear, w.year);
    // 国家不再拥有奇观，可另建一座
    assert.equal(canStartWonder(w, k, WONDER_BY_ID.war_colossus.id).ok, true, '拆除后应可另建奇观');
  }
});

test('奇观效果：影响力、忠诚度、军队战斗力及新增 buff 均实际生效', () => {
  const { w, k, cities } = setupWonderKingdom();
  const city = w.getCity(k.capitalCityId);
  const king = w.getPerson(k.rulerId);
  assert.ok(city && king && king.alive);

  // 1) 影响力：国君每月额外 +10（sky_altar）
  king.role = 'king';
  king.influence = 0;
  accrueInfluence(w);
  const baseInfluenceGain = king.influence;
  addWonderBuilding(w, k, city, 'sky_altar');
  king.influence = 0;
  accrueInfluence(w);
  assert.equal(king.influence - baseInfluenceGain, WONDER_BY_ID.sky_altar.effect.kingInfluencePerMonth,
    '有效奇观应使国君每月多获得 10 点影响力');

  // 2) 全国忠诚度：万民圣殿 +25
  const loyaltyBefore = calculateCityLoyalty(w, city).total;
  addWonderBuilding(w, k, city, 'unity_sanctum');
  const loyaltyAfter = calculateCityLoyalty(w, city);
  assert.equal(loyaltyAfter.total - loyaltyBefore, WONDER_BY_ID.unity_sanctum.effect.loyaltyBonus);
  assert.ok(loyaltyAfter.items.some((it) => it.id === 'wonder_loyalty' && it.value === 25));

  // 3) 军队战斗力：战神巨像 +18%
  const attrs = { wu: 60, zhi: 50, zheng: 50, mei: 50, ye: 50, jian: 60 };
  const army = makeArmy(w, { kingdomId: k.id, kind: 'field', homeCityId: city.id, x: 0, y: 0 });
  const p1 = createPerson(w, { city, ageYears: 24, attr: { ...attrs }, talents: [] });
  const u1 = addUnitToArmy(w, army, p1, true);
  addWonderBuilding(w, k, city, 'war_colossus');
  const p2 = createPerson(w, { city, ageYears: 24, attr: { ...attrs }, talents: [] });
  const u2 = addUnitToArmy(w, army, p2, false);
  assert.ok(u2.atk > u1.atk * 1.15, `有战神巨像时攻击应显著提升（${u1.atk.toFixed(2)} → ${u2.atk.toFixed(2)}）`);
  assert.ok(u2.def > u1.def * 1.15, `有战神巨像时防御应显著提升（${u1.def.toFixed(2)} → ${u2.def.toFixed(2)}）`);

  // 4) 新增 buff 接入：研究、税收、粮产、物产、商路范围
  const researchBefore = techPointsForKingdom(w, k);
  const economyBefore = calcCityMonthly(w, city);
  const rangeBefore = cityTradeRange(w, city, k).range;
  addWonderBuilding(w, k, city, 'grand_library');
  addWonderBuilding(w, k, city, 'golden_vault');
  addWonderBuilding(w, k, city, 'harvest_sanctum');
  addWonderBuilding(w, k, city, 'celestial_forge');
  addWonderBuilding(w, k, city, 'merchant_lighthouse');
  const researchAfter = techPointsForKingdom(w, k);
  const economyAfter = calcCityMonthly(w, city);
  const rangeAfter = cityTradeRange(w, city, k).range;
  assert.ok(researchAfter > researchBefore * 1.15, `大图书馆应提升研究产出（${researchBefore.toFixed(2)} → ${researchAfter.toFixed(2)}）`);
  assert.ok(economyAfter.gold.income > economyBefore.gold.income * 1.1, '黄金宝库应提升城市税收金币');
  assert.ok(economyAfter.food.prod > economyBefore.food.prod * 1.15, '丰饶神殿应提升粮食产量');
  let matChecked = false;
  for (const r of ['wood', 'stone', 'iron']) {
    if (economyBefore[r].prod > 0) {
      matChecked = true;
      assert.ok(economyAfter[r].prod > economyBefore[r].prod * 1.1, `天工坊应提升${r}产量`);
    }
  }
  assert.ok(matChecked, '应有可比较的物资产出');
  assert.ok(Math.abs(rangeAfter / rangeBefore - 1.2) < 0.01, '万商灯塔应使商路范围 +20%');
  const fx = activeWonderEffects(w, k);
  assert.ok(fx.researchMul >= 0.2 && fx.goldIncomeMul >= 0.2 && fx.foodProdMul >= 0.25 && fx.materialProdMul >= 0.2);
  assert.ok(cities.length >= 1);
});

test('奇观 AI 选择：国王在财力允许时选择兴建一座，此后不再重复兴建', () => {
  const { w, k } = setupWonderKingdom();
  for (const other of w.kingdoms) if (other.id !== k.id) other.stage = 'tribe';
  const pick = pickWonderForKingdom(w, k);
  assert.ok(pick && WONDER_BY_ID[pick.id], '可负担时国王应能选出奇观');
  assert.equal(listKingdomWonderProjects(w, k).length, 0);
  updateWonders(w, { force: true });
  const projects = listKingdomWonderProjects(w, k);
  assert.equal(projects.length, 1, '国王选择后应开工一座奇观');
  assert.ok(k.treasury < 6000, '开工应扣除国库金币');
  finishWonderProject(w, k);
  assert.equal(listKingdomWonders(w, k).length, 1);
  assert.equal(pickWonderForKingdom(w, k), null, '已有一奇观后不再有可选奇观');
  updateWonders(w, { force: true });
  assert.equal(listKingdomWonderProjects(w, k).length, 0, '每国仅造一座，不得再开工第二座');
});

test('奇观贴图：15 座奇观均为 64×64 精细像素图且形态各异', () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement() {
      const ops = [];
      return {
        width: 0,
        height: 0,
        _ops: ops,
        getContext() {
          return {
            imageSmoothingEnabled: true,
            _fill: '',
            set fillStyle(v) { this._fill = v; },
            get fillStyle() { return this._fill; },
            fillRect(x, y, w, h) { ops.push(`${x},${y},${w},${h}:${this._fill}`); },
          };
        },
      };
    },
  };
  try {
    const hashes = new Set();
    for (const def of WONDERS) {
      const c = getWonderSprite(def.id, '#4a7fa5');
      assert.equal(c.width, 64, '奇观贴图宽度应为 64 像素');
      assert.equal(c.height, 64, '奇观贴图高度应为 64 像素');
      assert.ok(c._ops.length > 120, `${def.name} 应绘制丰富精细像素（实际 ${c._ops.length} 笔）`);
      const colors = new Set(c._ops.map((op) => op.split(':')[1]));
      assert.ok(colors.size >= 10, `${def.name} 应使用丰富的像素明暗层次（实际 ${colors.size} 色）`);
      hashes.add(c._ops.join('|'));
    }
    assert.equal(hashes.size, WONDERS.length, '15 座奇观应有各自独立的精致像素造型');
  } finally {
    globalThis.document = prevDoc;
  }
});
