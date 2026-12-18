import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestWorld } from './helpers.mjs';
import { TILE } from '../src/core/constants.js';
import { makeArmy, addUnitToArmy, stepArmiesDaily } from '../src/sim/armies.js';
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
