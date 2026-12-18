import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestWorld } from './helpers.mjs';
import { TILE } from '../src/core/constants.js';
import { createPerson } from '../src/entities/person.js';
import { setRelation } from '../src/entities/kingdom.js';
import {
  makeArmy, addUnitToArmy, ensureGarrison, recruitCitizens,
  armyOnOwnTerritory, armyOnAlliedTerritory, stepArmiesDaily,
} from '../src/sim/armies.js';
import {
  OWN_SUPPLY_PER_DAY, ALLY_SUPPLY_PER_DAY, tileSupplyRate,
  canSupplyReachEnemyNearestCity, findNearestCityPair, estimateSupplyToCity,
} from '../src/sim/supply.js';
import { formAlliance, getWarTarget } from '../src/sim/diplomacy.js';
import {
  declareWar, captureCity, isAtWarPair, capitalIndependenceChance, capitalSplitChance,
  CAPITAL_LOSS_KING_DEATH_CHANCE, CAPITAL_LOSS_INFLUENCE_MULTIPLIER,
  CAPITAL_SPLIT_MAX_CHANCE, CAPITAL_SPLIT_MIN_CHANCE, CAPITAL_SPLIT_INFLUENCE_SOFT_CAP,
} from '../src/sim/war.js';

function resetDiplomacy(w) {
  w.wars = [];
  w.warById = new Map();
  w.alliances = [];
  w.allianceById = new Map();
  w.truces = {};
  w.warEndDay = {};
  w.plots = [];
  w.plotById = new Map();
  w.battles = [];
  w.battleById = new Map();
  w.lastPlotDay = -99999;
  for (const k of w.kingdoms) k.lastWarEndDay = -1;
}

function livingKingdoms(w) {
  const ks = w.kingdoms.filter((k) => k.alive && k.rulerId && w.getCity(k.capitalCityId)?.alive);
  assert.ok(ks.length >= 2, '应有至少两个存活国家');
  return ks;
}

function makeTestArmy(w, kingdom, city, x, y) {
  const army = makeArmy(w, {
    kingdomId: kingdom.id, kind: 'field', homeCityId: city.id,
    x, y, state: 'idle', objective: 'defend',
  });
  const leader = createPerson(w, { city, ageYears: 28 });
  addUnitToArmy(w, army, leader, true);
  army.leaderId = leader.id;
  army.supply = 10;
  return army;
}

test('同盟国境内：补给为本国土地的一半（1.1/日），且无法征兵', () => {
  assert.equal(OWN_SUPPLY_PER_DAY, 2.2);
  assert.equal(ALLY_SUPPLY_PER_DAY, 1.1);
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 3, years: 2 });
  resetDiplomacy(w);
  const ks = livingKingdoms(w);
  assert.ok(ks.length >= 3, '应有至少 3 个国家');
  const [kA, kB, kC] = ks;
  declareWar(w, kA.id, kC.id, 'conquest', { silentLog: true, ignoreTruce: true });
  const al = formAlliance(w, kA, kB);
  assert.ok(al && al.active, '应成功结盟');
  kA.treasury = 100;
  kB.treasury = 100;

  const capA = w.getCity(kA.capitalCityId);
  const capB = w.getCity(kB.capitalCityId);
  const map = w.map;
  const ownTile = (capA.tiles || []).find((t) => map.owner[t] === capA.id && map.main[t] > TILE.SHALLOW_WATER) ?? capA.center;
  const allyTile = (capB.tiles || []).find((t) => map.owner[t] === capB.id && map.main[t] > TILE.SHALLOW_WATER) ?? capB.center;
  const ownArmy = makeTestArmy(w, kA, capA, (ownTile % map.width) + 0.5, Math.floor(ownTile / map.width) + 0.5);
  const allyArmy = makeTestArmy(w, kA, capA, (allyTile % map.width) + 0.5, Math.floor(allyTile / map.width) + 0.5);

  assert.equal(armyOnOwnTerritory(w, allyArmy), false, '同盟国领土不属于本国领土');
  assert.equal(armyOnAlliedTerritory(w, allyArmy), true, '应识别为位于同盟国领土');
  assert.equal(tileSupplyRate(w, kA.id, allyTile), ALLY_SUPPLY_PER_DAY, '同盟国土地每日补给 1.1');
  assert.equal(tileSupplyRate(w, kA.id, ownTile), OWN_SUPPLY_PER_DAY, '本国土地每日补给 2.2');

  stepArmiesDaily(w);
  assert.ok(Math.abs(ownArmy.supply - (10 + OWN_SUPPLY_PER_DAY)) < 1e-6, `本国土地应恢复 +${OWN_SUPPLY_PER_DAY}`);
  assert.ok(Math.abs(allyArmy.supply - (10 + ALLY_SUPPLY_PER_DAY)) < 1e-6, `同盟国土地应仅恢复本国一半 +${ALLY_SUPPLY_PER_DAY}`);

  // 同盟国境内无法征兵（即便有合格成年居民与国库）
  createPerson(w, { city: capB, ageYears: 24 });
  const beforeUnits = allyArmy.units.length;
  assert.equal(recruitCitizens(w, capB, allyArmy, 1), 0, '同盟国境内不得征兵');
  assert.equal(allyArmy.units.length, beforeUnits);
});

function giveWarriors(w, kingdom, count) {
  for (const a of w.armies) {
    if (a.alive && a.kingdomId === kingdom.id) a.units = [];
  }
  const cap = w.getCity(kingdom.capitalCityId) || w.getCity(kingdom.cities[0]);
  const g = ensureGarrison(w, cap);
  for (let i = 0; i < count; i++) {
    const p = createPerson(w, { city: cap, ageYears: 24, attr: { wu: 55, zhi: 50, zheng: 50, mei: 50, ye: 50, jian: 55 }, talents: [] });
    addUnitToArmy(w, g, p, false);
  }
}

test('宣战新条件：补给必须能维持到达对方最近的城市', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 20 });
  resetDiplomacy(w);
  const ks = w.kingdoms.filter((k) => k.alive && k.rulerId && w.getCity(k.capitalCityId)?.alive);
  assert.ok(ks.length >= 3, '应有至少 3 个国家');
  const kA = ks[0];
  const others = ks.slice(1);
  const reachable = others.filter((o) => canSupplyReachEnemyNearestCity(w, kA, o));
  const unreachable = others.filter((o) => !canSupplyReachEnemyNearestCity(w, kA, o));
  assert.ok(reachable.length >= 1, '应存在补给可达的邻国');
  assert.ok(unreachable.length >= 1, '应存在补给不可达的远国');
  const nearK = reachable[0];
  const farK = unreachable[0];

  const nearPair = findNearestCityPair(w, kA, nearK);
  const farPair = findNearestCityPair(w, kA, farK);
  assert.ok(estimateSupplyToCity(w, kA, nearPair.from, nearPair.to).ok, '近国补给应可到达');
  assert.equal(estimateSupplyToCity(w, kA, farPair.from, farPair.to).ok, false, '远国途中补给耗尽，应不可到达');

  const kingA = w.getPerson(kA.rulerId);
  kingA.role = 'king';
  kingA.age = 30;
  kingA.influence = 1000;
  kA.foundedYear = 1;
  nearK.foundedYear = 1;
  farK.foundedYear = 1;
  kA.lastWarEndDay = -1;
  giveWarriors(w, kA, 25);
  giveWarriors(w, nearK, 14);
  giveWarriors(w, farK, 14);

  for (const other of ks) if (other.id !== kA.id) setRelation(w, kA.id, other.id, 20);
  assert.equal(getWarTarget(w, kA), null, '所有关系皆 >= 0 时无宣战目标');

  setRelation(w, kA.id, nearK.id, -20);
  assert.equal(getWarTarget(w, kA)?.id, nearK.id, '补给可达且弱于己的近邻可被选为宣战目标');

  // 关系更差、兵力更弱的远国，因无法维持补给到达对方最近城市，仍不得被选为目标
  giveWarriors(w, farK, 5);
  setRelation(w, kA.id, nearK.id, 20);
  setRelation(w, kA.id, farK.id, -40);
  assert.equal(getWarTarget(w, kA), null, '补给无法到达对方最近城市时不得宣战');

  // 近邻若兵力强于己方同样不选；改回弱国后重新可选
  giveWarriors(w, nearK, 50);
  setRelation(w, kA.id, farK.id, 20);
  setRelation(w, kA.id, nearK.id, -40);
  assert.equal(getWarTarget(w, kA), null, '兵力强于己方时不选为目标');
  giveWarriors(w, nearK, 14);
  assert.equal(getWarTarget(w, kA)?.id, nearK.id, '满足补给、兵力、关系条件后可选为目标');
});

function forceCitiesAdjacent(w, cityA, cityB) {
  const map = w.map;
  const W = map.width;
  const H = map.height;
  for (const tB of cityB.tiles || []) {
    const bx = tB % W;
    const by = Math.floor(tB / W);
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nx = bx + dx;
      const ny = by + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const t = ny * W + nx;
      if (map.owner[t] === cityB.id) continue;
      if (map.owner[t] !== cityA.id) {
        map.owner[t] = cityA.id;
        if (!cityA.tiles.includes(t)) cityA.tiles.push(t);
      }
      return true;
    }
  }
  return false;
}

function prepareCapitalLossWorld() {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 6, years: 35 });
  const ks = w.kingdoms.filter((x) => x.alive && x.cities.length >= 4 && x.royalClanId
    && w.getPerson(x.rulerId)?.alive && w.getCity(x.capitalCityId)?.alive)
    .sort((a, b) => b.cities.length - a.cities.length);
  assert.ok(ks.length > 0, '应存在多城且皇族完整的国家');
  const k = ks[0];
  const cap = w.getCity(k.capitalCityId);
  const others = k.cities.filter((id) => id !== cap.id).map((id) => w.getCity(id)).filter((c) => c && c.alive);
  assert.ok(others.length >= 3, '测试国应有至少 4 座城池');
  const [newCap, neg1, neg2] = others;
  // 调整城池顺序，使首都失陷后 newCap 成为新都
  const rest = k.cities.filter((id) => id !== cap.id && id !== newCap.id);
  k.cities = [cap.id, newCap.id, ...rest];
  assert.equal(forceCitiesAdjacent(w, neg1, neg2), true, '应能让两座负忠诚城市领土接壤');
  // 确保独立区域内有在世原皇族成员可供推举
  const hasRoyal = w.people.some((p) => p && p.alive && p.age >= 16 && p.clanId === k.royalClanId
    && p.cityId === neg1.id && p.id !== k.rulerId && p.role !== 'king');
  if (!hasRoyal) {
    createPerson(w, {
      city: neg1, ageYears: 30, clanId: k.royalClanId,
      attr: { wu: 60, zhi: 60, zheng: 60, mei: 60, ye: 40, jian: 60 }, talents: [],
    });
  }
  for (const c of [cap, ...others]) if (c && c.alive) c.loyalty = 100;
  neg1.loyalty = -10; // 负忠诚必独立
  neg2.loyalty = -10;
  const enemy = w.kingdoms.find((x) => x.alive && x.id !== k.id && w.getCity(x.capitalCityId)?.alive)
    || w.kingdoms.find((x) => x.alive && x.id !== k.id);
  assert.ok(enemy, '应有敌国用于攻占都城');
  return { w, k, cap, newCap, neg1, neg2, enemy };
}

function withForcedChance(w, impl, fn) {
  const orig = w.rng.chance;
  w.rng.chance = impl;
  try { return fn(); } finally { w.rng.chance = orig; }
}

test('失都独立判定：负忠诚必独立；非邻都且无贸易路线的城市忠诚 n<100 时按 (100-n)% 概率独立', () => {
  const map = { width: 5, height: 5, owner: new Int16Array(25).fill(-1) };
  const world = { map, routes: [] };
  const newCap = { id: 10, alive: true, tiles: [0], loyalty: 50 };
  const remote = { id: 11, alive: true, tiles: [24], loyalty: 50 };
  const adj = { id: 12, alive: true, tiles: [1], loyalty: 50 };
  map.owner[0] = 10;
  map.owner[1] = 12;
  map.owner[24] = 11;

  assert.equal(capitalIndependenceChance(world, remote, newCap), 0.5, 'n=50 → 50% 独立概率');
  remote.loyalty = 0;
  assert.equal(capitalIndependenceChance(world, remote, newCap), 1, 'n=0 → 100% 独立概率');
  remote.loyalty = 75;
  assert.equal(capitalIndependenceChance(world, remote, newCap), 0.25, 'n=75 → 25% 独立概率');
  remote.loyalty = 100;
  assert.equal(capitalIndependenceChance(world, remote, newCap), 0, 'n>=100 不独立');
  remote.loyalty = 120;
  assert.equal(capitalIndependenceChance(world, remote, newCap), 0);
  remote.loyalty = 50;
  // 与新都城接壤：不因第 2 条独立
  assert.equal(capitalIndependenceChance(world, adj, newCap), 0, '接壤新都的城市不因低忠独立');
  // 与新都城有活跃贸易路线：不因第 2 条独立
  world.routes.push({ a: 11, b: 10, active: true });
  remote.loyalty = 40;
  assert.equal(capitalIndependenceChance(world, remote, newCap), 0, '与新都有贸易路线时不因低忠独立');
  // 第 1 条优先：负忠诚无论如何一定独立（即使接壤或有商路）
  remote.loyalty = -5;
  assert.equal(capitalIndependenceChance(world, remote, newCap), 1, '负忠诚必独立（不受贸易路线影响）');
  adj.loyalty = -1;
  assert.equal(capitalIndependenceChance(world, adj, newCap), 1, '负忠诚必独立（不受邻都影响）');
});

test('国君失都：20% 战死、影响力降至 10%；负忠诚城市按区域合并独立并推举原皇族为国君', () => {
  assert.equal(CAPITAL_LOSS_KING_DEATH_CHANCE, 0.2);
  assert.equal(CAPITAL_LOSS_INFLUENCE_MULTIPLIER, 0.1);

  // 1) 所有余城忠诚 >=100：不发生独立；国君幸存、影响力降至 10%、迁往新都
  {
    const { w, k, cap, newCap, neg1, neg2, enemy } = prepareCapitalLossWorld();
    neg1.loyalty = 100;
    neg2.loyalty = 100;
    const king = w.getPerson(k.rulerId);
    king.influence = 5000;
    const aliveBefore = w.kingdoms.filter((x) => x.alive).length;
    withForcedChance(w, () => false, () => {
      assert.equal(captureCity(w, null, cap, { kingdomId: enemy.id }), true);
    });
    assert.equal(k.alive, true, '尚有其余城池，旧国仍存');
    assert.equal(k.capitalCityId, newCap.id, '旧国应迁往新都');
    assert.equal(k.rulerId, king.id, '国君幸存并仍为君主');
    assert.equal(king.alive, true);
    assert.equal(king.kingdomId, k.id, '国君国籍应仍属旧国');
    assert.equal(king.influence, 500, '影响力降至原值 10%（5000 → 500）');
    assert.equal(w.kingdoms.filter((x) => x.alive).length, aliveBefore, '无独立触发时国家数量不变');
  }

  // 2) 两座相邻负忠诚城市合并为一个区域建立同一个新国家（而非逐城各自建国）
  {
    const { w, k, cap, newCap, neg1, neg2, enemy } = prepareCapitalLossWorld();
    const king = w.getPerson(k.rulerId);
    king.influence = 5000;
    const aliveBefore = w.kingdoms.filter((x) => x.alive).length;
    withForcedChance(w, () => false, () => {
      assert.equal(captureCity(w, null, cap, { kingdomId: enemy.id }), true);
    });
    assert.equal(king.alive, true, '国君未触发战死');
    assert.equal(king.influence, 500, '国君影响力仍降至原值 10%');
    assert.equal(k.alive, true, '旧国保留新都而未灭亡');
    assert.equal(k.capitalCityId, newCap.id);
    assert.equal(w.getCity(newCap.id).kingdomId, k.id, '新都仍归旧国');
    assert.equal(neg1.kingdomId, neg2.kingdomId, '相邻触发城市应合入同一新国家');
    const newK = w.getKingdom(neg1.kingdomId);
    assert.ok(newK && newK.alive && newK.id !== k.id, '独立区域应建立新国家');
    assert.equal(newK.cities.length, 2, '新国应包含同区域的两座城市而非拆成两国');
    assert.ok(newK.cities.includes(neg1.id) && newK.cities.includes(neg2.id));
    assert.ok(newK.capitalCityId === neg1.id || newK.capitalCityId === neg2.id);
    assert.equal(w.kingdoms.filter((x) => x.alive).length, aliveBefore + 1, '该区域只新增一个国家');
    const ruler = w.getPerson(newK.rulerId);
    assert.ok(ruler && ruler.alive, '独立国家应有君主');
    assert.equal(ruler.clanId, k.royalClanId, '新君应推举自原皇族成员');
    assert.equal(newK.royalClanId, k.royalClanId, '新国皇族仍为原皇族');
    assert.equal(isAtWarPair(w, k.id, newK.id), true, '失都独立应进入叛乱战事');
  }

  // 3) 国君战死分支（强制命中）：旧君身亡、新君继位，旧国仍存
  {
    const { w, k, cap, enemy } = prepareCapitalLossWorld();
    const oldKing = w.getPerson(k.rulerId);
    const oldKingId = oldKing.id;
    withForcedChance(w, () => true, () => {
      assert.equal(captureCity(w, null, cap, { kingdomId: enemy.id }), true);
    });
    assert.ok(!w.getPerson(oldKingId), '战死国君应移出在世人物');
    assert.equal(w.archiveById.get(oldKingId)?.cause, '战死', '死因应记为战死');
    assert.equal(k.alive, true, '旧国仍存');
    assert.ok(k.rulerId && k.rulerId !== oldKingId, '应推举新君继位');
    const newKing = w.getPerson(k.rulerId);
    assert.ok(newKing && newKing.alive && newKing.role === 'king', '新君应在位');
  }
});

test('失都影响力分裂概率保留并与低忠独立叠加：无低忠城市时仍可能依国君影响力分裂', () => {
  assert.equal(CAPITAL_SPLIT_MAX_CHANCE, 0.35);
  assert.equal(CAPITAL_SPLIT_MIN_CHANCE, 0.05);
  assert.equal(CAPITAL_SPLIT_INFLUENCE_SOFT_CAP, 1000);
  assert.ok(Math.abs(capitalSplitChance(0) - 0.35) < 1e-9, '影响力 0 → 35%');
  assert.ok(Math.abs(capitalSplitChance(500) - 0.20) < 1e-9, '影响力 500 → 20%');
  assert.ok(Math.abs(capitalSplitChance(1000) - 0.05) < 1e-9, '影响力 1000 → 5%');
  assert.ok(Math.abs(capitalSplitChance(99999) - 0.05) < 1e-9, '超过 1000 按 5% 计');
  assert.ok(capitalSplitChance(0) > capitalSplitChance(500) && capitalSplitChance(500) > capitalSplitChance(1000), '影响力越高分裂概率越低');

  // 所有余城忠诚度均为 100（规则 1/2 都不触发），强制影响力分裂判定命中 → 仍会分裂
  {
    const { w, k, cap, newCap, neg1, neg2, enemy } = prepareCapitalLossWorld();
    neg1.loyalty = 100;
    neg2.loyalty = 100;
    // 让 neg1 成为原皇族城主/原皇族成员居住城市，作为影响力分裂的候选区域
    let royalLord = w.people.find((p) => p && p.alive && p.age >= 16 && p.clanId === k.royalClanId
      && p.id !== k.rulerId && p.role !== 'king' && (p.cityId === neg1.id || p.cityId === neg2.id));
    if (!royalLord) {
      royalLord = createPerson(w, {
        city: neg1, ageYears: 32, clanId: k.royalClanId, role: 'lord',
        attr: { wu: 55, zhi: 55, zheng: 55, mei: 55, ye: 40, jian: 60 }, talents: [],
      });
    }
    neg1.lordId = royalLord.id;
    const king = w.getPerson(k.rulerId);
    king.influence = 0;
    const aliveBefore = w.kingdoms.filter((x) => x.alive).length;
    let calls = 0;
    // 第 1 次：国君战死判定 false；第 2 次：影响力分裂判定 true
    withForcedChance(w, () => (++calls === 2), () => {
      assert.equal(captureCity(w, null, cap, { kingdomId: enemy.id }), true);
    });
    assert.equal(king.alive, true, '国君未战死');
    assert.equal(k.alive, true, '旧国仍存');
    assert.equal(w.getCity(newCap.id).kingdomId, k.id, '新都仍归旧国');
    const splitCity = w.getCity(neg1.id);
    assert.notEqual(splitCity.kingdomId, k.id, '无低忠城市时影响力分裂命中仍应独立');
    const newK = w.getKingdom(splitCity.kingdomId);
    assert.ok(newK && newK.alive && newK.id !== k.id);
    const ruler = w.getPerson(newK.rulerId);
    assert.ok(ruler && ruler.alive && ruler.clanId === k.royalClanId, '新国君主应出自原皇族');
    assert.equal(isAtWarPair(w, k.id, newK.id), true);
    assert.ok(w.kingdoms.filter((x) => x.alive).length > aliveBefore, '分裂后应新增国家');
    assert.ok(calls >= 2);
  }

  // 同样条件下影响力分裂判定未命中 → 不发生独立
  {
    const { w, k, cap, neg1, neg2, enemy } = prepareCapitalLossWorld();
    neg1.loyalty = 100;
    neg2.loyalty = 100;
    const king = w.getPerson(k.rulerId);
    king.influence = 0;
    const aliveBefore = w.kingdoms.filter((x) => x.alive).length;
    withForcedChance(w, () => false, () => {
      assert.equal(captureCity(w, null, cap, { kingdomId: enemy.id }), true);
    });
    assert.equal(k.alive, true);
    assert.equal(w.kingdoms.filter((x) => x.alive).length, aliveBefore, '影响力分裂未命中且无低忠城市时不应独立');
    assert.equal(w.getCity(neg1.id).kingdomId, k.id);
    assert.equal(w.getCity(neg2.id).kingdomId, k.id);
  }
});

