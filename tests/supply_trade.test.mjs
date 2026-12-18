import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestWorld } from './helpers.mjs';
import { TILE } from '../src/core/constants.js';
import { makeArmy, addUnitToArmy, stepArmiesDaily, updateArmyAI, armyOnOwnTerritory, mergeFieldArmies } from '../src/sim/armies.js';
import { createPerson } from '../src/entities/person.js';
import { declareWar } from '../src/sim/war.js';
import { findPath } from '../src/world/pathfinding.js';
import { TECH_BY_ID, techsUnlockedEffects } from '../src/data/techs.js';

function resetDiplomacy(w) {
  w.wars = [];
  w.warById = new Map();
  w.alliances = [];
  w.allianceById = new Map();
  w.truces = {};
  w.warEndDay = {};
}

test('渡海补给消耗：海上每日本应消耗陆地的一半（0.5/日），且不再因造船术完全免耗', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 2 });
  resetDiplomacy(w);
  const ks = w.kingdoms.filter((k) => k.alive && k.rulerId && w.getCity(k.capitalCityId)?.alive);
  assert.ok(ks.length >= 2);
  const [k, other] = ks;
  k.techs = [...new Set([...(k.techs || []), 'sailing'])];
  assert.ok(declareWar(w, k.id, other.id, 'conquest', { silentLog: true, ignoreTruce: true }));

  // 找一处海面
  let seaTile = -1;
  for (let i = 0; i < w.map.main.length; i++) {
    if (w.map.main[i] <= TILE.SHALLOW_WATER) { seaTile = i; break; }
  }
  assert.ok(seaTile >= 0);
  const sx = (seaTile % w.width) + 0.5;
  const sy = Math.floor(seaTile / w.width) + 0.5;
  const army = makeArmy(w, { kingdomId: k.id, kind: 'field', homeCityId: k.capitalCityId, x: sx, y: sy, state: 'idle', objective: 'defend' });
  const cap = w.getCity(k.capitalCityId);
  const leader = createPerson(w, { city: cap, ageYears: 24 });
  addUnitToArmy(w, army, leader, true);
  const soldier = createPerson(w, { city: cap, ageYears: 24 });
  addUnitToArmy(w, army, soldier, false);
  army.leaderId = leader.id;
  army.supply = 10;

  stepArmiesDaily(w);
  assert.equal(army.supply, 9.5, '渡海每日消耗 0.5 补给（陆地 -1 的一半）');

  // 陆上深入敌境（非本国领土且远离本国城市）每日 -1
  const enemyCap = w.getCity(other.capitalCityId);
  assert.ok(enemyCap && enemyCap.alive);
  // 用另一支军队放在一块无主陆地上（若找不到则放在敌国领土）
  let landTile = -1;
  const ownCities = k.cities.map((cid) => w.getCity(cid)).filter((c) => c && c.alive);
  for (let i = 0; i < w.map.main.length; i++) {
    if (w.map.owner[i] !== -1) continue;
    const m = w.map.main[i];
    if (m < TILE.SAND || m > TILE.HILLS) continue;
    const x = i % w.width, y = Math.floor(i / w.width);
    const far = ownCities.every((c) => Math.hypot((c.center % w.width) + 0.5 - x, Math.floor(c.center / w.width) + 0.5 - y) > 7);
    if (far) { landTile = i; break; }
  }
  if (landTile < 0) landTile = enemyCap.center;
  const lx = (landTile % w.width) + 0.5;
  const ly = Math.floor(landTile / w.width) + 0.5;
  const landArmy = makeArmy(w, { kingdomId: k.id, kind: 'field', homeCityId: k.capitalCityId, x: lx, y: ly, state: 'idle', objective: 'defend' });
  const lLeader = createPerson(w, { city: cap, ageYears: 24 });
  addUnitToArmy(w, landArmy, lLeader, true);
  const lSoldier = createPerson(w, { city: cap, ageYears: 24 });
  addUnitToArmy(w, landArmy, lSoldier, false);
  landArmy.leaderId = lLeader.id;
  landArmy.supply = 10;
  stepArmiesDaily(w);
  assert.equal(landArmy.supply, 9, '陆上缺补给每日 -1，为渡海消耗的两倍');
});

test('中期科技「航海术」降低海运成本：seaCostReduce = 0.4，寻路海上成本按 0.6 倍计', () => {
  assert.equal(TECH_BY_ID.navigation.effects.seaCostReduce, 0.4);
  assert.equal(techsUnlockedEffects(['navigation']).seaCostReduce, 0.4);

  const W = 22, H = 5;
  const main = new Uint8Array(W * H); // 默认深海
  for (let y = 0; y < H; y++) {
    main[y * W + 0] = TILE.SOIL_LOW;
    main[y * W + (W - 1)] = TILE.SOIL_LOW;
  }
  const map = { width: W, height: H, main };
  const start = 0;
  const goal = W - 1;
  const base = findPath(map, start, goal, { allowSea: true, maxCost: 400 });
  const reduced = findPath(map, start, goal, { allowSea: true, maxCost: 400, seaCostMul: 0.6 });
  assert.ok(base && reduced);
  // 20 格深海（6.5/格）+ 目标格陆地（1）
  assert.ok(Math.abs(base.cost - (20 * 6.5 + 1)) < 1e-6);
  assert.ok(Math.abs(reduced.cost - (20 * 6.5 * 0.6 + 1)) < 1e-6);
  assert.ok(reduced.cost < base.cost * 0.65, '海运成本应按 0.6 倍明显下降');
});

test('补员限制：军队位于他国领土/海上时不能直接补员，回到本国领土后才可月度补员', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 24 });
  resetDiplomacy(w);
  const ks = w.kingdoms.filter((k) => k.alive && k.rulerId && w.getCity(k.capitalCityId)?.alive);
  assert.ok(ks.length >= 2);
  // 选一个拥有 ≥30 人口城市的国家（直补规则只从人口≥30的城征兵）
  const k = ks.find((x) => x.cities.some((cid) => (w.getCity(cid)?.pop || 0) >= 30));
  const other = ks.find((x) => x.id !== k.id);
  assert.ok(k && other);
  declareWar(w, k.id, other.id, 'conquest', { silentLog: true, ignoreTruce: true });
  k.treasury = 200;
  k.ai.reinforceCooldown = 999; // 本测试只验证直接补员门槛
  // 守军/征军规模受月度上缴收入约束：提供充足月收入，专测海外补员限制
  for (const cid of k.cities) {
    const c = w.getCity(cid);
    if (c && c.alive) {
      if (!c.production) c.production = {};
      if (!c.production.gold) c.production.gold = {};
      c.production.gold.remitted = 1000;
    }
  }
  const cap = w.getCity(k.capitalCityId);
  const enemyCap = w.getCity(other.capitalCityId);
  assert.ok(cap && enemyCap);
  const army = makeArmy(w, {
    kingdomId: k.id, kind: 'field', homeCityId: cap.id,
    x: (enemyCap.center % w.width) + 0.5, y: Math.floor(enemyCap.center / w.width) + 0.5,
    state: 'idle', objective: 'attack',
  });
  const p1 = createPerson(w, { city: cap, ageYears: 24 });
  const p2 = createPerson(w, { city: cap, ageYears: 24 });
  addUnitToArmy(w, army, p1, true);
  addUnitToArmy(w, army, p2, false);
  army.leaderId = p1.id;

  assert.equal(armyOnOwnTerritory(w, army), false, '位于他国领土不应视为本国土地');
  updateArmyAI(w);
  assert.equal(army.units.length, 2, '海外部队不得直接凭空补员');

  // 回到本国领土（都城中心）
  army.x = (cap.center % w.width) + 0.5;
  army.y = Math.floor(cap.center / w.width) + 0.5;
  assert.equal(armyOnOwnTerritory(w, army), true);
  updateArmyAI(w);
  assert.ok(army.units.length > 2, '回到本国领土后可按月度补员规则增加兵力');
});

test('增援汇合：另一支由将军带领的增援军抵达友军附近后合兵，主军人数获得补充', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 6 });
  resetDiplomacy(w);
  const ks = w.kingdoms.filter((k) => k.alive && k.rulerId && w.getCity(k.capitalCityId)?.alive);
  assert.ok(ks.length >= 2);
  const [k, other] = ks;
  declareWar(w, k.id, other.id, 'conquest', { silentLog: true, ignoreTruce: true });
  const cap = w.getCity(k.capitalCityId);
  // 找一块远离敌城的中立陆地作为汇合点
  const enemyCities = other.cities.map((id) => w.getCity(id)).filter((c) => c && c.alive);
  let tile = -1;
  for (let i = 0; i < w.map.main.length; i++) {
    if (w.map.owner[i] !== -1) continue;
    const m = w.map.main[i];
    if (m < TILE.SAND || m > TILE.HILLS) continue;
    const x = i % w.width, y = Math.floor(i / w.width);
    if (enemyCities.every((c) => Math.hypot((c.center % w.width) - x, Math.floor(c.center / w.width) - y) > 12)) { tile = i; break; }
  }
  assert.ok(tile >= 0);
  const tx = (tile % w.width) + 0.5;
  const ty = Math.floor(tile / w.width) + 0.5;
  const host = makeArmy(w, { kingdomId: k.id, kind: 'field', homeCityId: cap.id, x: tx, y: ty, state: 'idle', objective: 'attack' });
  const hostLeader = createPerson(w, { city: cap, ageYears: 30, role: 'general' });
  const hostSoldier = createPerson(w, { city: cap, ageYears: 24 });
  addUnitToArmy(w, host, hostLeader, true);
  addUnitToArmy(w, host, hostSoldier, false);
  host.leaderId = hostLeader.id;

  const guest = makeArmy(w, { kingdomId: k.id, kind: 'field', homeCityId: cap.id, x: tx + 1, y: ty, state: 'idle', objective: 'reinforce' });
  guest.reinforceArmyId = host.id;
  const guestLeader = createPerson(w, { city: cap, ageYears: 28, role: 'general' });
  const guestSoldier = createPerson(w, { city: cap, ageYears: 22 });
  addUnitToArmy(w, guest, guestLeader, true);
  addUnitToArmy(w, guest, guestSoldier, false);
  guest.leaderId = guestLeader.id;

  stepArmiesDaily(w);
  assert.equal(guest.alive, false, '增援军汇合后撤销番号');
  assert.equal(host.units.length, 4, '增援军 2 人并入主军，主军兵力 2 → 4');
  assert.equal(host.leaderId, hostLeader.id, '合兵后保留主军主将');
  assert.equal(guestSoldier.armyId, host.id);
  assert.equal(guestLeader.armyId, host.id);

  // 距离足够近才能合并：超过阈值时不合并
  const w2 = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 6 });
  resetDiplomacy(w2);
  const ks2 = w2.kingdoms.filter((x) => x.alive && x.rulerId && w2.getCity(x.capitalCityId)?.alive);
  const [k2, other2] = ks2;
  declareWar(w2, k2.id, other2.id, 'conquest', { silentLog: true, ignoreTruce: true });
  const cap2 = w2.getCity(k2.capitalCityId);
  const h2 = makeArmy(w2, { kingdomId: k2.id, kind: 'field', homeCityId: cap2.id, x: tx, y: ty, state: 'idle', objective: 'attack' });
  const g2 = makeArmy(w2, { kingdomId: k2.id, kind: 'field', homeCityId: cap2.id, x: tx + 6, y: ty, state: 'idle', objective: 'reinforce' });
  g2.reinforceArmyId = h2.id;
  const hp = createPerson(w2, { city: cap2, ageYears: 30 });
  const gp = createPerson(w2, { city: cap2, ageYears: 24 });
  addUnitToArmy(w2, h2, hp, true); h2.leaderId = hp.id;
  addUnitToArmy(w2, g2, gp, true); g2.leaderId = gp.id;
  stepArmiesDaily(w2);
  assert.equal(h2.units.length, 1, '距离过远时增援军尚未汇合');
  assert.equal(g2.alive, true);
});
