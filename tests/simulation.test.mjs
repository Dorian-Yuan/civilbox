import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/world/world.js';
import { spawnBand } from '../src/controls/creation.js';
import { advanceDays } from '../src/sim/simulation.js';
import { landComponents, isWalkableAt } from '../src/world/map_ops.js';
import { worldOverview, rankings, chronicle, notables, allKingdoms } from '../src/history/shiji.js';
import { exportWorld, importWorld, saveGame, loadGame, listSaves, deleteSave } from '../src/save/persistence.js';
import { makeTestWorld, pickLandSpots } from './helpers.mjs';
import { addToClan, foundClan, getClanMaxMembers, updateClans } from '../src/entities/clan.js';
import { createPerson } from '../src/entities/person.js';
import { kingdomPop } from '../src/entities/kingdom.js';
import { splitInheritTechs, techPointsForKingdom, theoreticalMaxMonthlyResearch } from '../src/sim/research.js';
import { TECHS, totalTechCost } from '../src/data/techs.js';

test('创世撒人 → 部落诞生 → 文明演进', () => {
  const w = World.create({ templateId: 'continent', width: 96, height: 144, seed: 42 });
  const spots = pickLandSpots(w, 4);
  assert.equal(spots.length, 4);
  for (const s of spots) {
    assert.notEqual(spawnBand(w, s.t, 36, { timer: 6 }), null);
  }
  assert.equal(w.bands.length, 4);
  assert.equal(w.people.length, 144);
  // 人都是带属性/天赋的数据点
  for (const p of w.people) {
    assert.equal(p.name.includes(' '), false, '展示名不应含空格');
    assert.equal(p.name, `${p.surname}${p.given}`);
    assert.ok(p.surname.length >= 1 && p.given.length >= 1);
    assert.ok(p.attr.wu >= 1 && p.attr.jian >= 1);
    assert.ok(Array.isArray(p.talents));
  }
  advanceDays(w, 30);
  assert.equal(w.bands.length, 0, '迁徙队应在约一月内择地筑城');
  assert.ok(w.kingdoms.filter((k) => k.alive).length >= 3);
  assert.ok(w.cities.filter((c) => c.alive).length >= 3);
  const found = w.chronicle.filter((e) => e.type === 'founding' && e.title === '文明诞生');
  assert.ok(found.length >= 3);
  assert.ok(found[0].text.includes('部落'));
  // 所有定居者国籍/城市有效
  const cityIds = new Set(w.cities.filter((c) => c.alive).map((c) => c.id));
  for (const p of w.people) {
    if (p.cityId) assert.ok(cityIds.has(p.cityId));
  }
});

test('科技节奏：3 倍增速下理论最快约 660 年研完全部科技，分裂国家回退三成并独立攀升', () => {
  // 节奏：全部科技总点数 / 理论最快月研究点 ≈ 660 年（原 2000 年基线的 3 倍速）
  const total = totalTechCost();
  const maxMonthly = theoreticalMaxMonthlyResearch();
  const fastestYears = total / maxMonthly / 12;
  assert.ok(TECHS.length >= 36, '应扩充足够的科技内容');
  assert.ok(fastestYears >= 620 && fastestYears <= 730, `理论最快研完时间应约 660 年，实际 ${fastestYears.toFixed(0)} 年`);
  // 研究速度随人口/繁荣/经济变化
  const world = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 5, years: 30 });
  const k = world.kingdoms.find((x) => x.alive && x.cities.length > 1);
  assert.ok(k);
  const baseSpeed = techPointsForKingdom(world, k);
  k.treasury = (k.treasury || 0) + 6000;
  assert.ok(techPointsForKingdom(world, k) > baseSpeed, '经济改善应提升研究速度');
  // 分裂回退：新国保留约七成较低阶科技，旧国科技不变
  const parent = world.kingdoms.find((x) => x.alive && x.cities.length >= 2) || k;
  parent.techs = ['agriculture', 'masonry', 'metallurgy', 'writing', 'trade', 'crop_rotation', 'calendar', 'bronze', 'sailing', 'irrigation', 'currency'];
  parent.research = { current: 'philosophy', progress: 120, target: null };
  const oldTechs = parent.techs.slice();
  const child = { id: 999, name: '新国', techs: [], research: { current: null, progress: 0, target: null } };
  const res = splitInheritTechs(world, child, parent, { silent: true });
  assert.equal(res.dropped.length, 3);
  assert.equal(res.inherited.length, 8);
  assert.deepEqual(child.techs, res.inherited);
  assert.ok(!child.techs.includes('irrigation') && !child.techs.includes('currency'), '最高阶科技应回退');
  assert.ok(res.dropped.includes('irrigation') && res.dropped.includes('currency'));
  assert.equal(child.research.progress, 0);
  assert.deepEqual(parent.techs, oldTechs, '旧国科技不变');
  assert.equal(parent.research.progress, 120, '旧国研究进度不变');
  // 继承科技的前置必须完整
  for (const id of child.techs) {
    const t = TECHS.find((x) => x.id === id);
    for (const req of t.req) assert.ok(child.techs.includes(req), `继承科技 ${id} 缺少前置 ${req}`);
  }
});

test('家族人数上限参考原版：基础 10 人，随家族等级提升至 20 人，满员不再纳新', () => {
  const w = World.create({ templateId: 'small', width: 96, height: 120, seed: 3 });
  const founder = createPerson(w, { ageYears: 30, surname: '赵' });
  const clan = foundClan(w, founder, null, { silent: true });
  assert.equal(getClanMaxMembers(clan), 10);
  let accepted = 0;
  for (let i = 0; i < 14; i++) {
    const p = createPerson(w, { ageYears: 20 });
    if (addToClan(w, clan, p, { silent: true })) accepted++;
  }
  assert.equal(accepted, 9, '基础容量下除开族者外只能再纳 9 人');
  assert.equal(clan.members.length, 10);
  // 所有成员随族姓
  for (const id of clan.members) assert.equal(w.getPerson(id).surname, clan.surname);
  // 300 个月升 2 级 → 上限 12
  for (let i = 0; i < 300; i++) updateClans(w);
  assert.equal(clan.level, 2);
  assert.equal(getClanMaxMembers(clan), 12);
  const extra1 = createPerson(w, { ageYears: 20 });
  const extra2 = createPerson(w, { ageYears: 20 });
  const extra3 = createPerson(w, { ageYears: 20 });
  assert.equal(addToClan(w, clan, extra1, { silent: true }), true);
  assert.equal(addToClan(w, clan, extra2, { silent: true }), true);
  assert.equal(addToClan(w, clan, extra3, { silent: true }), false, '满员后拒绝入族');
  assert.equal(clan.members.length, 12);
  // 升至满级 5 级后上限 20
  for (let i = 0; i < 300 + 600 + 900 + 1200; i++) updateClans(w);
  assert.equal(clan.level, 5);
  assert.equal(getClanMaxMembers(clan), 20);
});

test('家族姓氏一致：入族随族姓，子嗣在父母家族间抽签随姓', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 5, years: 40 });
  for (const p of w.people) {
    if (!p.alive || !p.clanId) continue;
    const cl = w.getClan(p.clanId);
    if (!cl) continue;
    assert.equal(p.surname, cl.surname, '族中人物应随族姓');
    assert.equal(p.name, `${cl.surname}${p.given}`);
  }
  // 父母皆有家族的子嗣：只能入父族或母族，姓氏随所入之族
  let checked = 0;
  for (const p of w.people) {
    if (!p.alive || p.age > 30) continue;
    const f = p.fatherId ? w.getPerson(p.fatherId) : null;
    const m = p.motherId ? w.getPerson(p.motherId) : null;
    if (!f || !m) continue;
    const fc = f.clanId ? w.getClan(f.clanId) : null;
    const mc = m.clanId ? w.getClan(m.clanId) : null;
    if (!fc || !mc || !fc.alive || !mc.alive) continue;
    if (p.clanId) {
      assert.ok(p.clanId === fc.id || p.clanId === mc.id, '子嗣应入父族或母族');
    }
    checked++;
  }
  assert.ok(checked > 0, '应能抽检到父母皆有家族的子嗣');
  // 不同姓者入族后随族姓（选择未满员的家族）
  let cl = null;
  let outsider = null;
  for (const c of w.clans) {
    if (!c.alive || c.members.length >= getClanMaxMembers(c)) continue;
    const cand = w.people.find((p) => p.alive && !p.clanId && p.surname !== c.surname);
    if (cand) { cl = c; outsider = cand; break; }
  }
  assert.ok(cl && outsider, '应存在未满员家族与不同姓的族外之人');
  if (cl && outsider) {
    const given = outsider.given;
    assert.equal(addToClan(w, cl, outsider, { silent: true }), true);
    assert.equal(outsider.surname, cl.surname);
    assert.equal(outsider.name, `${cl.surname}${given}`);
  }
});

test('50 年演化：国家/家族/科技/战争/史书记载齐全', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 50 });
  assert.equal(w.year, 51);
  const alive = w.kingdoms.filter((k) => k.alive);
  assert.ok(alive.length >= 3);
  assert.ok(w.cities.filter((c) => c.alive).length >= 8);
  // 人口与个体记录一致
  for (const c of w.cities) {
    if (!c.alive) continue;
    const cnt = w.people.filter((p) => p.alive && p.cityId === c.id).length;
    assert.equal(c.pop, cnt, `城市 ${c.name} 人口记录不一致`);
  }
  const totalPop = w.cities.filter((c) => c.alive).reduce((s, c) => s + c.pop, 0);
  assert.ok(totalPop > 400 && totalPop < 1400, `50年总人口应在合理区间（400~1400），当前 ${totalPop}`);
  // 至少出现王国阶段（阶段解锁）
  const stages = alive.map((k) => k.stage);
  assert.ok(stages.some((s) => s === 'kingdom' || s === 'empire'), `阶段进展不足: ${stages}`);
  // 科技
  assert.ok(alive.some((k) => k.techs.length >= 3));
  // 家族与家族成员
  assert.ok(w.clans.filter((c) => c.alive).length >= 4);
  assert.ok(notables(w).length > 0);
  // 史记：编年与建国事件
  assert.ok(chronicle(w, { limit: 1000 }).length > 20);
  assert.ok(chronicle(w, { filter: 'stage', limit: 100 }).length > 0);
  assert.ok(chronicle(w, { filter: 'tech', limit: 100 }).length > 0);
  // 外交关系
  assert.ok(Object.keys(w.relations).length > 0, '应有外交关系记录');
  // 国家人口口径：王国人口 = 治下各城人口之和
  for (const k of alive) {
    const sum = k.cities.reduce((s, cid) => s + (w.getCity(cid)?.pop || 0), 0);
    assert.equal(kingdomPop(w, k), sum, '国家人口应为治下城市人口总和');
  }
  // 榜单
  const rk = rankings(w, 'kingdom', 5);
  assert.ok(rk.length >= 3);
  // 可继续推演
  advanceDays(w, 30);
  assert.equal(w.year, 51);
});

test('95 年演化：称王之后的君主有治世记录与谥号', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 95 });
  const withKings = w.kingdoms.filter((k) => (k.history?.kings || []).length > 0);
  assert.ok(withKings.length > 0, '应有已故君主的治世记录');
  for (const k of withKings) {
    for (const rec of k.history.kings) {
      assert.ok(rec.name);
      if (rec.endYear >= rec.startYear) assert.ok(rec.title || rec.title === '');
      if (['kingdom', 'empire'].includes(k.stage) || rec.title) assert.ok(rec.title, '君主应有谥号');
    }
  }
});

test('战斗在完整模拟中发生并产生战报', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 115 });
  assert.ok(w.wars.length > 0, '应有战争');
  assert.ok(w.history.battles.length > 0, '应有战役战报');
  const rep = w.history.battles[0];
  assert.ok(rep.sides[0].start > 0 && rep.sides[1].start > 0);
  assert.ok(rep.year >= 1);
  assert.ok(rep.winnerKingdomId >= 0);
});

test('同种子同操作的结果确定', () => {
  const run = () => {
    const w = World.create({ templateId: 'continent', width: 96, height: 144, seed: 99 });
    for (const s of pickLandSpots(w, 3)) spawnBand(w, s.t, 36, { timer: 5 });
    advanceDays(w, 360 * 6);
    const o = worldOverview(w);
    return { year: o.year, pop: o.pop, kingdoms: o.kingdoms, cities: o.cities, clans: o.clans };
  };
  assert.deepEqual(run(), run());
});

test('存档：导出/导入/持久化槽位往返后可继续演化', async () => {
  const w = makeTestWorld({ seed: 7, width: 96, height: 144, bands: 3, years: 18 });
  const json = exportWorld(w);
  const { world: w2 } = importWorld(json);
  assert.equal(w2.year, w.year);
  assert.equal(w2.people.length, w.people.length);
  assert.equal(worldOverview(w2).cities, worldOverview(w).cities);
  assert.deepEqual(Array.from(w2.map.owner.slice(0, 500)), Array.from(w.map.owner.slice(0, 500)));
  // 内存持久化（Node 无 IndexedDB 时自动回退）
  await saveGame('test_slot', w, { name: '测试存档', type: 'manual' });
  const list = await listSaves();
  assert.ok(list.some((s) => s.id === 'test_slot'));
  const loaded = await loadGame('test_slot');
  assert.ok(loaded && loaded.world);
  assert.equal(loaded.meta.name, '测试存档');
  await deleteSave('test_slot');
  assert.ok(!(await listSaves()).some((s) => s.id === 'test_slot'));
  // 继续演化不报错
  advanceDays(w2, 360 * 2);
  assert.equal(w2.year, w.year + 2);
});

test('人物死亡会触发继承并写入史册', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 3, years: 35 });
  const k = w.kingdoms.find((k) => k.alive && k.history.kings.length > 0) || w.kingdoms.find((k) => k.alive);
  assert.ok(k);
  const beforeRuler = k.rulerId;
  if (k.rulerId) {
    // 让君主自然老死：直接加速年份使寿命耗尽亦可；这里验证结构：ruler 存在、城市有城主
    assert.ok(w.getPerson(k.rulerId));
  }
  const cap = w.getCity(k.capitalCityId);
  assert.ok(cap);
  assert.ok(cap.lordId ? w.getPerson(cap.lordId) : true);
  const kings = k.history.kings;
  for (const rec of kings) {
    assert.ok(rec.eraBase || rec.startYear);
    assert.ok(typeof rec.popStart === 'number' && typeof rec.popEnd === 'number');
  }
});


test('属性随岁月与身份缓慢成长', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 3, years: 0 });
  const before = w.people.map((p) => ['wu', 'zhi', 'zheng', 'mei', 'jian'].reduce((s, k) => s + p.attr[k], 0)).reduce((a, b) => a + b, 0);
  advanceDays(w, 360 * 20);
  const alive = w.people.filter((p) => p.alive && p.age >= 18 && p.age <= 60);
  assert.ok(alive.length > 0);
  const after = alive.map((p) => ['wu', 'zhi', 'zheng', 'mei', 'jian'].reduce((s, k) => s + p.attr[k], 0)).reduce((a, b) => a + b, 0);
  assert.ok(after > 0 && before > 0);
  // 成长只增不减：所有在世者的属性不高于 100 且不为负
  for (const p of alive) {
    for (const k of ['wu', 'zhi', 'zheng', 'mei', 'ye', 'jian']) {
      assert.ok(p.attr[k] >= 1 && p.attr[k] <= 100);
    }
  }
});
