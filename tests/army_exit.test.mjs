import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/world/world.js';
import { makeTestWorld } from './helpers.mjs';
import { createKingdom } from '../src/entities/kingdom.js';
import { createPerson } from '../src/entities/person.js';
import { makeArmy, addUnitToArmy, stepArmiesDaily } from '../src/sim/armies.js';
import {
  startBattle, updateBattles, disbandArmy, removeArmy, ensureFieldArmyLeader, orderFieldArmyReturnHome,
} from '../src/sim/battle.js';
import { killPerson } from '../src/sim/lifecycle.js';

function buildArmy(w, kid, n, x, form = 'block', stats = { wu: 45, jian: 45, lead: 45 }) {
  const army = makeArmy(w, { kingdomId: kid, kind: 'field', x, y: 60, state: 'idle' });
  for (let i = 0; i < n; i++) {
    const isLead = i === 0;
    const p = createPerson(w, {
      city: null, ageYears: 24,
      attr: { wu: isLead ? stats.lead : stats.wu, zhi: 50, zheng: 50, mei: 50, ye: 50, jian: isLead ? stats.jian + 8 : stats.jian },
      talents: [],
    });
    p.kingdomId = kid;
    addUnitToArmy(w, army, p, isLead);
    if (isLead) { army.leaderId = p.id; p.role = 'general'; }
  }
  army.formation = form;
  return army;
}

function resetDiplomacy(w) {
  w.wars = [];
  w.warById = new Map();
  w.alliances = [];
  w.allianceById = new Map();
  w.truces = {};
  w.warEndDay = {};
}

test('战败征军兵力耗尽只剩主将时主将仍可幸存返回，不会被结算强制殉国', () => {
  const w = World.create({ templateId: 'small', width: 96, height: 120, seed: 4 });
  const kA = createKingdom(w, { name: '甲国', stage: 'kingdom' });
  const kB = createKingdom(w, { name: '乙国', stage: 'kingdom' });
  const a = buildArmy(w, kA.id, 1, 46, 'block', { wu: 90, jian: 90, lead: 100 });
  const b = buildArmy(w, kB.id, 20, 52, 'block', { wu: 25, jian: 25, lead: 25 });
  const leaderId = a.leaderId;
  const leader = w.getPerson(leaderId);
  const fx = [];
  w.on((type, payload) => { if (type === 'armyFx') fx.push(payload); });
  assert.ok(startBattle(w, a, b, {}));
  let guard = 0;
  while (w.battles.length && guard++ < 8000) updateBattles(w, 0.05);
  assert.equal(leader.alive, true, '孤将突围后应生还，不应因兵力耗尽被强制殉国');
  assert.notEqual(leader.cause, '阵亡');
  assert.ok(fx.every((e) => Number.isFinite(e.x) && Number.isFinite(e.y)));
});

test('败军返回动画：生成归途路径与折返起点特效，逐日撤回都城后触发归城动画并解散', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 2 });
  resetDiplomacy(w);
  const k = w.kingdoms.find((x) => x.alive && x.capitalCityId && w.getCity(x.capitalCityId)?.alive);
  const cap = w.getCity(k.capitalCityId);
  assert.ok(k && cap);
  const W = w.width;
  const H = w.height;
  const cx = cap.center % W;
  const cy = Math.floor(cap.center / W);
  let tile = -1;
  for (let r = 4; r <= 10 && tile < 0; r++) {
    for (let dy = -r; dy <= r && tile < 0; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = y * W + x;
        if (w.map.main[i] >= 3 && w.map.main[i] <= 6) { tile = i; break; }
      }
    }
  }
  assert.ok(tile >= 0, '都城附近应有可站立的陆地');
  const army = makeArmy(w, {
    kingdomId: k.id, kind: 'field', homeCityId: cap.id,
    x: (tile % W) + 0.5, y: Math.floor(tile / W) + 0.5, state: 'idle',
  });
  const leader = createPerson(w, { city: cap, ageYears: 26 });
  addUnitToArmy(w, army, leader, true);
  army.leaderId = leader.id;
  const fx = [];
  w.on((type, payload) => { if (type === 'armyFx') fx.push(payload); });
  assert.equal(orderFieldArmyReturnHome(w, army), true);
  assert.equal(army.objective, 'return', '败军应转为返回目标');
  assert.equal(army.state, 'marching', '败军应以行军队列撤回');
  assert.ok(army.path && army.path.length > 1, '败军应有可见的归途路径');
  assert.ok(fx.some((e) => e.type === 'armyRetreat' && e.kingdomId === k.id), '撤退起点应发出折返动画事件');

  let guard = 0;
  while (army.alive && army.objective === 'return' && guard++ < 2000) stepArmiesDaily(w);
  assert.equal(army.alive, false, '无战事时抵达都城后应解散番号');
  assert.equal(leader.alive, true, '主将应平安归城');
  assert.ok(fx.some((e) => e.type === 'armyEnter' && e.kingdomId === k.id), '抵达都城时应发出归城动画事件');
});

test('和平时在外的征军会先踏上归途而非原地瞬间消失', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 2, years: 2 });
  resetDiplomacy(w);
  const k = w.kingdoms.find((x) => x.alive && x.capitalCityId && w.getCity(x.capitalCityId)?.alive);
  const cap = w.getCity(k.capitalCityId);
  let tile = -1;
  const W = w.width;
  const H = w.height;
  const cx = cap.center % W;
  const cy = Math.floor(cap.center / W);
  for (let r = 4; r <= 10 && tile < 0; r++) {
    for (let dy = -r; dy <= r && tile < 0; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = y * W + x;
        if (w.map.main[i] >= 3 && w.map.main[i] <= 6) { tile = i; break; }
      }
    }
  }
  assert.ok(tile >= 0);
  const army = makeArmy(w, {
    kingdomId: k.id, kind: 'field', homeCityId: cap.id,
    x: (tile % W) + 0.5, y: Math.floor(tile / W) + 0.5, state: 'idle',
  });
  const leader = createPerson(w, { city: cap, ageYears: 26 });
  addUnitToArmy(w, army, leader, true);
  army.leaderId = leader.id;
  stepArmiesDaily(w);
  assert.equal(army.alive, true, '和平时在外征军不应当场蒸发');
  assert.equal(army.objective, 'return', '应转为归途');
});

test('征军离场与归城分别发出离场/归城动画事件，静默合并保持静默', () => {
  const w = World.create({ templateId: 'small', width: 96, height: 120, seed: 12 });
  const k = createKingdom(w, { name: '甲国', stage: 'kingdom' });
  const fx = [];
  w.on((type, payload) => { if (type === 'armyFx') fx.push(payload); });
  const makeField = (x) => {
    const army = makeArmy(w, { kingdomId: k.id, kind: 'field', x, y: 20, state: 'idle' });
    const p = createPerson(w, { city: null, ageYears: 26 });
    p.kingdomId = k.id;
    addUnitToArmy(w, army, p, true);
    army.leaderId = p.id;
    return army;
  };
  const home = makeField(12);
  disbandArmy(w, home, { reason: 'return' });
  assert.equal(fx[fx.length - 1].type, 'armyEnter', '归城撤编应触发归城动画');
  assert.equal(fx[fx.length - 1].x, 12);

  const destroyed = makeField(33);
  removeArmy(w, destroyed, { reason: 'destroyed' });
  assert.equal(fx[fx.length - 1].type, 'armyExit', '战场/途中解散应触发离场动画');
  assert.equal(fx[fx.length - 1].x, 33);

  const before = fx.length;
  const silent = makeField(44);
  disbandArmy(w, silent, { silent: true });
  assert.equal(fx.length, before, '静默合并/遣散不应产生离场动画');
});

test('非战役状态主将身故后，幸存队伍可立即推举新将接任', () => {
  const w = World.create({ templateId: 'small', width: 96, height: 120, seed: 13 });
  const k = createKingdom(w, { name: '甲国', stage: 'kingdom' });
  const army = buildArmy(w, k.id, 4, 20);
  const oldLeaderId = army.leaderId;
  const oldLeader = w.getPerson(oldLeaderId);
  killPerson(w, oldLeader, '病逝', { silent: true });
  army.units = army.units.filter((u) => {
    const p = w.getPerson(u.pid);
    return p && p.alive;
  });
  const next = ensureFieldArmyLeader(w, army);
  assert.ok(next && next.alive && next.id !== oldLeaderId, '应由幸存者中最强者接任');
  assert.equal(army.leaderId, next.id);
  assert.ok(army.units.some((u) => u.pid === next.id && u.isLeader), '接任者应成为军阵中的主将单位');
});
