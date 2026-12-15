import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/world/world.js';
import { createKingdom } from '../src/entities/kingdom.js';
import { createPerson } from '../src/entities/person.js';
import { makeArmy, addUnitToArmy } from '../src/sim/armies.js';
import { startBattle, updateBattles, disbandArmy, reinforceBattle } from '../src/sim/battle.js';
import { formationOffsets, FORMATION_IDS } from '../src/sim/formation.js';

function buildArmy(w, kid, n, x, form, stats) {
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

function runBattle(seed, cfg) {
  const w = World.create({ templateId: 'small', width: 96, height: 120, seed });
  const kA = createKingdom(w, { name: '甲国', stage: 'kingdom' });
  const kB = createKingdom(w, { name: '乙国', stage: 'kingdom' });
  const a = buildArmy(w, kA.id, cfg.nA, 46, cfg.fA, cfg.statsA);
  const b = buildArmy(w, kB.id, cfg.nB, 50, cfg.fB, cfg.statsB);
  const battle = startBattle(w, a, b, {});
  assert.ok(battle, '应能开始战役');
  let guard = 0;
  while (w.battles.length && guard++ < 8000) updateBattles(w, 0.05);
  const rep = w.history.battles[w.history.battles.length - 1];
  assert.ok(rep, '应产生战报');
  return { rep, winnerIsA: rep.winnerKingdomId === kA.id };
}

const equal = { wu: 50, jian: 50, lead: 50 };
const levy = { wu: 28, jian: 28, lead: 28 };
const elite = { wu: 90, jian: 85, lead: 100 };

test('阵型生成：各类阵型人数正确且保持形状', () => {
  for (const f of FORMATION_IDS) {
    for (const n of [1, 7, 10, 30, 50]) {
      const offs = formationOffsets(n, f);
      assert.equal(offs.length, n);
      for (const o of offs) {
        assert.ok(Number.isFinite(o.dx) && Number.isFinite(o.dy));
        assert.ok(Math.abs(o.dx) < 30 && Math.abs(o.dy) < 30);
      }
    }
  }
  const block = formationOffsets(10, 'block');
  const col = formationOffsets(10, 'column');
  const maxWidth = (offs) => Math.max(...offs.map((o) => o.dx)) - Math.min(...offs.map((o) => o.dx));
  const maxDepth = (offs) => Math.max(...offs.map((o) => o.dy)) - Math.min(...offs.map((o) => o.dy));
  assert.ok(maxWidth(block) > maxWidth(col), '方阵应比长蛇宽');
  assert.ok(maxDepth(col) > maxDepth(block), '长蛇应比方阵深');
});

test('战役由个体点组成，会真实减员并以一方溃败/全灭结束', () => {
  const { rep } = runBattle(1, { nA: 30, fA: 'block', nB: 30, fB: 'block', statsA: equal, statsB: equal });
  assert.equal(rep.sides[0].start, 30);
  assert.equal(rep.sides[1].start, 30);
  assert.ok(rep.sides[0].dead + rep.sides[1].dead > 10, '应有实际阵亡');
  assert.ok(rep.duration > 0.5 && rep.duration <= 51);
  assert.ok(rep.winnerKingdomId > 0);
});

test('阵型与局部遭遇产生差异：方阵对长蛇的杀伤优于对敌方方阵', () => {
  const vsCol = runBattle(1, { nA: 10, fA: 'block', nB: 30, fB: 'column', statsA: equal, statsB: equal });
  const vsBlock = runBattle(1, { nA: 10, fA: 'block', nB: 30, fB: 'block', statsA: equal, statsB: equal });
  assert.ok(vsCol.rep.sides[1].dead > vsBlock.rep.sides[1].dead, '长蛇阵应更容易被逐段击破、阵亡更多');
});

test('强者以少胜多：10 名精锐方阵可击溃 30 名长蛇阵列的乌合之众', () => {
  let wins = 0;
  for (let s = 1; s <= 6; s++) {
    const { winnerIsA } = runBattle(s, { nA: 10, fA: 'block', nB: 30, fB: 'column', statsA: elite, statsB: levy });
    if (winnerIsA) wins++;
  }
  assert.ok(wins >= 1, '精锐小方阵应至少能赢下一次以少胜多');
});

test('战斗结果同种子确定', () => {
  const a = runBattle(5, { nA: 20, fA: 'wedge', nB: 24, fB: 'line', statsA: equal, statsB: equal });
  const b = runBattle(5, { nA: 20, fA: 'wedge', nB: 24, fB: 'line', statsA: equal, statsB: equal });
  assert.deepEqual(a.rep.sides.map((s) => s.dead), b.rep.sides.map((s) => s.dead));
  assert.equal(a.winnerIsA, b.winnerIsA);
});

test('军队解散后战役自动结算，不残留幽灵战役', () => {
  const w = World.create({ templateId: 'small', width: 96, height: 120, seed: 7 });
  const kA = createKingdom(w, { name: '甲国', stage: 'kingdom' });
  const kB = createKingdom(w, { name: '乙国', stage: 'kingdom' });
  const a = buildArmy(w, kA.id, 12, 46, 'block', equal);
  const b = buildArmy(w, kB.id, 12, 50, 'block', equal);
  const battle = startBattle(w, a, b, {});
  assert.ok(battle);
  disbandArmy(w, a);
  updateBattles(w, 0.05);
  assert.equal(w.battles.filter((x) => x.active).length, 0, '已无有效军队的战役应结束');
  const rep = w.history.battles[w.history.battles.length - 1];
  assert.equal(rep.winnerKingdomId, kB.id);
});

test('增援：邻近友军加入进行中的战役并共同结算', () => {
  const w = World.create({ templateId: 'small', width: 96, height: 120, seed: 9 });
  const kA = createKingdom(w, { name: '甲国', stage: 'kingdom' });
  const kB = createKingdom(w, { name: '乙国', stage: 'kingdom' });
  const a = buildArmy(w, kA.id, 20, 44, 'block', equal);
  const a2 = buildArmy(w, kA.id, 10, 42, 'block', equal);
  const b = buildArmy(w, kB.id, 14, 50, 'block', equal);
  const battle = startBattle(w, a, b, {});
  assert.ok(battle);
  assert.equal(reinforceBattle(w, battle, a2), true);
  assert.equal(battle.sides[0].armyIds.length, 2);
  assert.equal(a2.battleId, battle.id);
  assert.equal(battle.sides[0].startSize, 30);
  let guard = 0;
  while (w.battles.length && guard++ < 8000) updateBattles(w, 0.05);
  assert.equal(w.battles.length, 0);
  assert.notEqual(a2.battleId, battle.id);
  const rep = w.history.battles[w.history.battles.length - 1];
  assert.equal(rep.sides[0].start, 30);
});

test('随机与机会：兵力接近时人数较多一方并非必胜', () => {
  let underdogWins = 0;
  for (let seed = 1; seed <= 16; seed++) {
    const { winnerIsA } = runBattle(seed, { nA: 18, fA: 'block', nB: 22, fB: 'block', statsA: equal, statsB: equal });
    if (winnerIsA) underdogWins++;
  }
  assert.ok(underdogWins >= 1, '兵力较少一方应能凭战局随机、士气与机会翻盘');
});

test('鸟群式散聚：接战后阵列操典逐渐消散，个体以速度惯性游走', () => {
  const w = World.create({ templateId: 'small', width: 96, height: 120, seed: 4 });
  const kA = createKingdom(w, { name: '甲国', stage: 'kingdom' });
  const kB = createKingdom(w, { name: '乙国', stage: 'kingdom' });
  const a = buildArmy(w, kA.id, 30, 44, 'block', equal);
  const b = buildArmy(w, kB.id, 30, 52, 'block', equal);
  const battle = startBattle(w, a, b, {});
  assert.ok(battle);
  assert.equal(battle.drill, 1);
  let guard = 0;
  while (battle.active && guard++ < 4000) {
    updateBattles(w, 0.05);
    if (battle.clashed && battle.time > 8) break;
  }
  assert.ok(battle.clashed, '两军应已接战');
  assert.ok(battle.drill < 0.35, `接战数秒后阵列约束应基本消散，当前 drill=${battle.drill}`);
  const moving = battle.units.filter((u) => u.state === 'fight' && Math.hypot(u.vx || 0, u.vy || 0) > 0.02);
  assert.ok(moving.length > 0, '个体应具有平滑速度向量（鸟群式游走）');
  assert.ok(battle.luck && battle.luck.length === 2, '战役应带有双方气运随机因子');
});
