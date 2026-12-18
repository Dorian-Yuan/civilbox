import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestWorld } from './helpers.mjs';
import {
  ARMY_UPKEEP_STAGE_MULTIPLIERS, POP_UPKEEP_PER_PERSON, BUILDING_MAINTENANCE_PER_LEVEL,
  MAX_CITY_MAINTENANCE_SHARE, TREASURY_FEE_FREE, TREASURY_FEE_BRACKETS,
  MILITARY_BUDGET_SHARE, WARTIME_GARRISON_BUDGET_SHARE,
  cityMaintenanceFee, treasuryManagementFee, updateKingdomEconomy,
} from '../src/sim/economy.js';
import { updateGarrisons, ensureGarrison, addUnitToArmy, makeArmy } from '../src/sim/armies.js';
import { createPerson } from '../src/entities/person.js';

const close = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

test('维护费已降低：固定人头/等级费 + 按城市金币收入累进，且封顶 97%', () => {
  assert.equal(POP_UPKEEP_PER_PERSON, 0.1);
  assert.equal(BUILDING_MAINTENANCE_PER_LEVEL, 0.03);
  assert.equal(MAX_CITY_MAINTENANCE_SHARE, 0.97);

  const poor = { pop: 90, buildings: [{ level: 61 }] };
  const poorFee = cityMaintenanceFee(poor, 20);
  // 固定费：10×0.1 + 1×0.03 = 1.03；收入超 15 的 5 金按 60% = 3
  assert.ok(close(poorFee, 4.03), `低收入城市维护费应约 4.03，实际 ${poorFee}`);

  const rich = { pop: 220, buildings: [{ level: 50 }, { level: 50 }, { level: 50 }] };
  const richFee = cityMaintenanceFee(rich, 200);
  // 固定费：140×0.1 + 90×0.03 = 16.7；累进：(45×0.6 + 60×0.9 + 80×0.99) = 160.2
  assert.ok(close(richFee, 176.9), `高收入城市维护费应约 176.9，实际 ${richFee}`);
  assert.ok(richFee / 200 > poorFee / 20, '高收入城市维护费占收入比例应明显更高');

  const capped = cityMaintenanceFee({ pop: 0, buildings: [] }, 10000);
  assert.ok(close(capped, 10000 * MAX_CITY_MAINTENANCE_SHARE), '维护费最高不超过城市收入的 97%');
});

test('国库管理费按存量分档累进且低于免缴额不收费', () => {
  assert.equal(TREASURY_FEE_FREE, 100);
  assert.equal(TREASURY_FEE_BRACKETS.length, 3);
  assert.equal(treasuryManagementFee(80), 0);
  assert.ok(close(treasuryManagementFee(1500), 1400 * 0.004));
  assert.ok(close(treasuryManagementFee(4000), 1400 * 0.004 + 2500 * 0.012));
  assert.ok(close(treasuryManagementFee(5000), 1400 * 0.004 + 2500 * 0.012 + 1000 * 0.03));
  const d1 = treasuryManagementFee(3000) - treasuryManagementFee(2999);
  const d2 = treasuryManagementFee(6000) - treasuryManagementFee(5999);
  assert.ok(d2 > d1, '高存量档边际管理费应更高');
});

test('普通士兵才计军费（将领/城主不计），守军规模受月度上缴收入约束', () => {
  assert.equal(MILITARY_BUDGET_SHARE, 0.35);
  assert.equal(WARTIME_GARRISON_BUDGET_SHARE, 0.5);
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 3 });
  w.wars = [];
  w.warById = new Map();
  const k = w.kingdoms.find((x) => x.alive && x.rulerId);
  const city = w.getCity(k.capitalCityId);
  assert.ok(k && city && city.alive);
  k.treasury = 100;
  const stageMul = ARMY_UPKEEP_STAGE_MULTIPLIERS[k.stage] ?? 1;

  // 新造一支 1 将 + 2 兵的征军，验证将领免军费
  const leader = createPerson(w, { city, ageYears: 30 });
  const army = makeArmy(w, {
    kingdomId: k.id, kind: 'field', homeCityId: city.id,
    x: (city.center % w.width) + 0.5, y: Math.floor(city.center / w.width) + 0.5,
    state: 'idle', objective: 'defend',
  });
  addUnitToArmy(w, army, leader, true);
  const s1 = createPerson(w, { city, ageYears: 24 });
  const s2 = createPerson(w, { city, ageYears: 24 });
  addUnitToArmy(w, army, s1, false);
  addUnitToArmy(w, army, s2, false);

  const paid = w.armies
    .filter((a) => a.alive && a.kingdomId === k.id)
    .reduce((s, a) => s + a.units.filter((u) => !u.isLeader).length, 0);
  updateKingdomEconomy(w);
  assert.ok(close(k.treasury, 100 - paid * stageMul), '只对非将领士兵按阶段倍率扣军费，且低于免缴额不收国库管理费');

  // 给全国固定月收入，验证超编守军会被裁剪至可负担兵额
  const totalRemitted = 15;
  for (const cid of k.cities) {
    const c = w.getCity(cid);
    if (!c || !c.alive) continue;
    if (!c.production) c.production = {};
    if (!c.production.gold) c.production.gold = {};
    c.production.gold.remitted = totalRemitted / k.cities.length;
  }
  const g = ensureGarrison(w, city);
  for (let i = 0; i < 12; i++) {
    const p = createPerson(w, { city, ageYears: 24 });
    addUnitToArmy(w, g, p, false);
  }
  updateGarrisons(w);
  const affordable = Math.floor((totalRemitted * MILITARY_BUDGET_SHARE) / stageMul);
  const paidAfter = w.armies
    .filter((a) => a.alive && a.kind === 'garrison' && a.kingdomId === k.id)
    .reduce((s, a) => s + a.units.filter((u) => !u.isLeader).length, 0);
  assert.ok(paidAfter <= affordable, `守军普通士兵（${paidAfter}）不得超过收入可负担兵额（${affordable}）`);
  assert.ok(g.units.some((u) => u.isLeader), '裁剪普通士兵时保留城主将领');
});
