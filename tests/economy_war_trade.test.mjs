import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestWorld } from './helpers.mjs';
import { ARMY_UPKEEP_PER_SOLDIER, BROKE_DESERT_RATE, updateKingdomEconomy } from '../src/sim/economy.js';
import { BUILDING_BY_ID } from '../src/data/buildings.js';
import { buildingUpgradeCost, BUILD_GOLD_COST_MULTIPLIER } from '../src/sim/building_ai.js';
import { createPerson } from '../src/entities/person.js';
import {
  makeArmy, addUnitToArmy, recruitCitizens, raiseFieldArmy, assignArmyTarget, stepArmiesDaily,
} from '../src/sim/armies.js';
import { disbandArmy } from '../src/sim/battle.js';
import { declareWar, makePeace } from '../src/sim/war.js';
import {
  updateTrade, createUnequalTradeRoute, setTradeAgreement, FOREIGN_TRADE_GOLD_MUL, UNEQUAL_ROUTE_TRIBUTE,
} from '../src/sim/trade.js';

function resetDiplomacy(w) {
  w.wars = [];
  w.warById = new Map();
  w.alliances = [];
  w.allianceById = new Map();
  w.truces = {};
  w.warEndDay = {};
}

function pickTwoKingdoms(w) {
  const ks = w.kingdoms.filter((k) => k.alive && k.rulerId && w.getCity(k.capitalCityId)?.alive);
  assert.ok(ks.length >= 2, '应有至少两个存活国家');
  return [ks[0], ks[1]];
}

test('军费 1 金/兵/月；建筑仅金币消耗为原值 10 倍（木/石/铁原价）', () => {
  assert.equal(ARMY_UPKEEP_PER_SOLDIER, 1);
  assert.equal(BUILD_GOLD_COST_MULTIPLIER, 10);
  assert.equal(buildingUpgradeCost(BUILDING_BY_ID.house, 1).wood, 12, '民居 Lv.1 木材维持 12');
  assert.equal(buildingUpgradeCost(BUILDING_BY_ID.farm, 1).wood, 14, '农庄 Lv.1 木材维持 14');
  assert.equal(buildingUpgradeCost(BUILDING_BY_ID.market, 1).wood, 30, '集市 Lv.1 木材维持 30');
  assert.equal(buildingUpgradeCost(BUILDING_BY_ID.market, 1).gold, 200, '集市 Lv.1 金币 20×10=200');
  assert.equal(buildingUpgradeCost(BUILDING_BY_ID.house, 5).gold, 100, '民居 Lv.5 金币 10×10=100');
  assert.equal(buildingUpgradeCost(BUILDING_BY_ID.house, 5).stone, 34, '民居 Lv.5 石料维持 34');

  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 2 });
  resetDiplomacy(w);
  const [k] = pickTwoKingdoms(w);
  k.treasury = 100; // 低于国库管理费免缴额，隔离出纯军费
  const stageMul = { tribe: 1, city: 1, kingdom: 1.5, empire: 2 }[k.stage] ?? 1;
  // 将领/城主不计入普通士卒军费，仅统计普通士兵
  const soldiers = w.armies
    .filter((a) => a.alive && a.kingdomId === k.id)
    .reduce((s, a) => s + a.units.filter((u) => !u.isLeader).length, 0);
  updateKingdomEconomy(w);
  assert.ok(Math.abs(k.treasury - (100 - soldiers * stageMul)) < 1e-6, '国库应按普通士兵每兵 1 金×阶段倍率扣除军费');
});

test('国库空虚：无法征兵/出征，军队每月逃兵 10%', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 3 });
  resetDiplomacy(w);
  const [k] = pickTwoKingdoms(w);
  // 清掉该国原有军队，便于精确统计
  for (const a of w.armies.slice()) {
    if (a.alive && a.kingdomId === k.id) disbandArmy(w, a);
  }
  const cap = w.getCity(k.capitalCityId);
  assert.ok(cap && cap.alive);
  k.treasury = 0;

  // 无法征兵：守军/出征军补员一视同仁
  const garrison = makeArmy(w, { kingdomId: k.id, kind: 'garrison', homeCityId: cap.id, state: 'garrison', objective: 'garrison' });
  assert.equal(recruitCitizens(w, cap, garrison, 2), 0, '国库 0 金不得征兵');
  // 无法出征
  assert.equal(raiseFieldArmy(w, k), null, '国库 0 金不得出征');

  // 国库空虚时月结逃兵 10% 非将领士兵
  const army = makeArmy(w, {
    kingdomId: k.id, kind: 'field', homeCityId: cap.id,
    x: (cap.center % w.width) + 0.5, y: Math.floor(cap.center / w.width) + 0.5,
    state: 'idle', objective: 'defend',
  });
  const leader = createPerson(w, { city: cap, ageYears: 30 });
  addUnitToArmy(w, army, leader, true);
  army.leaderId = leader.id;
  const soldierIds = [];
  for (let i = 0; i < 20; i++) {
    const p = createPerson(w, { city: cap, ageYears: 24 });
    addUnitToArmy(w, army, p, false);
    soldierIds.push(p.id);
  }
  assert.equal(army.units.length, 21, '1 将 + 20 兵');
  updateKingdomEconomy(w);
  assert.equal(army.units.length, 19, '国库空虚月结应逃散 floor(21×10%)=2 人');
  assert.equal(army.units.filter((u) => u.isLeader).length, 1, '将领不逃散');
  assert.equal(BROKE_DESERT_RATE, 0.1);
  const deserted = soldierIds.filter((id) => {
    const p = w.getPerson(id);
    return p && !p.armyId;
  });
  assert.equal(deserted.length, 2, '逃散士兵应脱离军队');
  for (const id of deserted) assert.equal(w.getPerson(id).role, 'citizen', '逃散士兵转回平民');

  // 国库有钱时可正常征兵
  k.treasury = 100;
  createPerson(w, { city: cap, ageYears: 24 });
  const before = garrison.units.length;
  assert.equal(recruitCitizens(w, cap, garrison, 1), 1, '国库有钱时可征兵');
  assert.equal(garrison.units.length, before + 1, '新征士兵编入军队');
});

test('国库空虚：无法补给，只能守城（取消围城/进攻并回守本城）', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 2 });
  resetDiplomacy(w);
  const [k, other] = pickTwoKingdoms(w);
  declareWar(w, k.id, other.id, 'conquest', { silentLog: true, ignoreTruce: true });
  const cap = w.getCity(k.capitalCityId);
  const enemyCap = w.getCity(other.capitalCityId);
  assert.ok(cap && enemyCap);
  k.treasury = 500;

  // 在本国城心：国库有钱 +2.2 补给
  const richArmy = makeArmy(w, {
    kingdomId: k.id, kind: 'field', homeCityId: cap.id,
    x: (cap.center % w.width) + 0.5, y: Math.floor(cap.center / w.width) + 0.5,
    state: 'idle', objective: 'defend',
  });
  const rl = createPerson(w, { city: cap, ageYears: 28 });
  addUnitToArmy(w, richArmy, rl, true);
  richArmy.leaderId = rl.id;
  richArmy.supply = 10;
  stepArmiesDaily(w);
  assert.equal(richArmy.supply, 12.2, '国库有钱时在城供给每日 +2.2');

  // 国库归零：无法补给（供给不恢复，也不额外消耗）
  k.treasury = 0;
  richArmy.supply = 10;
  stepArmiesDaily(w);
  assert.equal(richArmy.supply, 10, '国库空虚时在本国土地无法补给');

  // 国库空虚：禁止进攻目标，已在进攻行军的部队被取消围攻并回守本城
  const atkArmy = makeArmy(w, {
    kingdomId: k.id, kind: 'field', homeCityId: cap.id,
    x: (enemyCap.center % w.width) + 0.5, y: Math.floor(enemyCap.center / w.width) + 0.5,
    state: 'sieging', objective: 'attack',
  });
  const al = createPerson(w, { city: cap, ageYears: 28 });
  addUnitToArmy(w, atkArmy, al, true);
  atkArmy.leaderId = al.id;
  atkArmy.targetCityId = enemyCap.id;
  assert.equal(assignArmyTarget(w, atkArmy, enemyCap.id), false, '国库 0 金不得下达进攻目标');
  stepArmiesDaily(w);
  assert.equal(atkArmy.alive, true, '国库空虚时围城军不得被误解散');
  assert.notEqual(atkArmy.objective, 'attack', '进攻目标应被取消');
  assert.equal(atkArmy.objective, 'defend', '转为守城');
  assert.equal(atkArmy.targetCityId, cap.id, '回守本城');
  // 深入敌境的部队仍按缺补给 -1/日
  assert.ok(atkArmy.supply < 40 || atkArmy.state === 'marching');
});

test('异国商路金币高于国内商路', () => {
  assert.equal(FOREIGN_TRADE_GOLD_MUL, 1.5);
  const run = (foreign) => {
    const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 2 });
    resetDiplomacy(w);
    for (const k of w.kingdoms) if (k.alive) k.techs = [];
    const [kA, kB] = pickTwoKingdoms(w);
    const ca = w.getCity(kA.capitalCityId);
    const cb = w.getCity(kB.capitalCityId);
    if (foreign) setTradeAgreement(w, kA.id, kB.id, true);
    else cb.kingdomId = kA.id;
    w.routes = [];
    w.routeById = new Map();
    ca.resources.food = 100;
    cb.resources.wood = 100;
    kA.treasury = 0;
    kB.treasury = 0;
    const route = {
      id: 1, a: ca.id, b: cb.id, aGives: 'food', bGives: 'wood',
      sea: false, path: [ca.center, cb.center], length: 12,
      active: true, establishedYear: w.year, endedYear: null, totalGold: 0,
    };
    w.routes.push(route);
    w.routeById.set(route.id, route);
    updateTrade(w);
    // 商路金币先计入城市待上缴收入（local.tradeGoldLast），下次经济结算再按忠诚度/行政损耗入国库
    return (ca.local?.tradeGoldLast || 0) + (cb.local?.tradeGoldLast || 0);
  };
  const foreignGold = run(true);
  const domesticGold = run(false);
  assert.ok(foreignGold > 0, '异国商路应有金币收益');
  assert.ok(domesticGold > 0, '国内商路应有金币收益');
  assert.ok(foreignGold > domesticGold * 1.4, `异国商路金币（${foreignGold.toFixed(2)}）应显著高于国内（${domesticGold.toFixed(2)}）`);
});

test('求和赔款：败者向胜者交出国库 30% 金币', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 6 });
  resetDiplomacy(w);
  const [kA, kB] = pickTwoKingdoms(w);
  declareWar(w, kA.id, kB.id, 'conquest', { silentLog: true, ignoreTruce: true });
  const war = w.wars[w.wars.length - 1];
  assert.ok(war && war.active);
  // 令守方大量阵亡，从而攻方为胜者
  war.casualties = { [kB.id]: 200 };
  kA.treasury = 1000;
  kB.treasury = 500;
  makePeace(w, war, { silent: true });
  assert.equal(war.result.winnerId, kA.id);
  assert.equal(war.result.loserId, kB.id);
  assert.ok(war.result.indemnity);
  assert.equal(war.result.indemnity.amount, 150, '500×30%=150');
  assert.equal(kA.treasury, 1150, '胜者获得 150 金');
  assert.equal(kB.treasury, 350, '败者扣除 150 金');
  assert.ok(war.result.summary.includes('150'), '战果摘要应写明赔款数额');
});

test('战争结果强开商路：距离符合才可开启不平等商路，胜者持续赚钱、败者分文不得', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 2 });
  resetDiplomacy(w);
  const [kA, kB] = pickTwoKingdoms(w);
  const ca = w.getCity(kA.capitalCityId);
  const cb = w.getCity(kB.capitalCityId);
  if (!ca.local) ca.local = {};
  if (!cb.local) cb.local = {};
  // 拉大商路范围确保两都城可达
  ca.local.tradeRange = 20;
  cb.local.tradeRange = 20;
  w.routes = [];
  w.routeById = new Map();
  const res = createUnequalTradeRoute(w, kA.id, kB.id, { warId: 'war-test', silent: true });
  assert.equal(res.ok, true, res.reason || '应成功强开商路');
  const route = res.route;
  assert.equal(route.unequal, true);
  assert.equal(route.beneficiaryKingdomId, kA.id, '胜者为受益国');
  assert.equal(route.payerKingdomId, kB.id, '败者为付款国');
  assert.equal(route.active, true);

  // 结算：胜者独得收益与贡金，败者分文不得
  route.aGives = 'food';
  route.bGives = 'wood';
  ca.resources.food = 100;
  cb.resources.wood = 100;
  kA.treasury = 0;
  kB.treasury = 0;
  updateTrade(w);
  const tradeGoldOf = (kid) => w.cities
    .filter((c) => c.alive && c.kingdomId === kid)
    .reduce((s, c) => s + (c.local?.tradeGoldLast || 0), 0);
  const goldA = tradeGoldOf(kA.id);
  const goldB = tradeGoldOf(kB.id);
  assert.ok(goldA > 0, '胜者应获得商路收益');
  assert.ok(goldA >= UNEQUAL_ROUTE_TRIBUTE, '胜者至少获得固定贡金');
  assert.equal(goldB, 0, '败者不得从该商路赚钱');
  assert.ok(route.beneficiaryGoldTotal > 0);

  // 距离条件：商路范围缩小到不足时拒绝开启
  const w2 = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 4, years: 2 });
  resetDiplomacy(w2);
  for (const c of w2.cities) {
    if (c.alive) {
      if (!c.local) c.local = {};
      c.local.tradeRange = 0;
    }
  }
  let farPair = null;
  const map = w2.map;
  for (let i = 0; i < w2.cities.length && !farPair; i++) {
    const a = w2.cities[i];
    if (!a.alive) continue;
    for (let j = i + 1; j < w2.cities.length; j++) {
      const b = w2.cities[j];
      if (!b.alive || b.kingdomId === a.kingdomId) continue;
      const d = Math.hypot((a.center % map.width) - (b.center % map.width), Math.floor(a.center / map.width) - Math.floor(b.center / map.width));
      if (d > 32) { farPair = [w2.getKingdom(a.kingdomId), w2.getKingdom(b.kingdomId)]; break; }
    }
  }
  assert.ok(farPair, '应找到距离超过商路范围上限的两国');
  w2.routes = [];
  w2.routeById = new Map();
  const farRes = createUnequalTradeRoute(w2, farPair[0].id, farPair[1].id, { silent: true });
  assert.equal(farRes.ok, false, '距离超出商路范围应无法强开');
});
