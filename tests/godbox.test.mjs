import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../src/controls/godbox.js';
import { makeTestWorld } from './helpers.mjs';
import { kingdomPop } from '../src/entities/kingdom.js';
import { isWalkableAt } from '../src/world/map_ops.js';

test('神盒只保留宏观与显赫者能力，不提供普通人/破坏性能力', () => {
  const keys = Object.keys(G.GODBOX);
  for (const forbidden of ['killPerson', 'spawnMonster', 'meteor', 'plague', 'editPerson', 'addTrait', 'spawnPerson']) {
    assert.ok(!keys.includes(forbidden));
  }
  for (const required of ['spawnPeople', 'expandCityTile', 'assignKing', 'assignLord', 'designateHeir', 'alliance', 'enfeoff', 'setKingdomStage', 'setRaceLaw', 'coup']) {
    assert.ok(keys.includes(required), `缺少能力 ${required}`);
  }
});

test('温和神力与种族法则', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 3, years: 12 });
  const city = w.cities.find((c) => c.alive);
  const food0 = city.resources.food;
  const mor0 = city.morale;
  assert.equal(G.godBlessHarvest(w, city), true);
  assert.ok(city.resources.food > food0 + 50);
  assert.ok(city.morale >= mor0);
  const k = w.getKingdom(city.kingdomId);
  G.godBlessInspiration(w, k);
  assert.ok(k.research.progress > 0 || k.research.current == null);
  G.godSetRaceLaw(w, 'fertility', 9);
  assert.equal(w.raceLaws.fertility, 2.5);
  G.godSetRaceLaw(w, 'aggression', 0.01);
  assert.equal(w.raceLaws.aggression, 0.1);
  G.godResetRaceLaws(w);
  assert.equal(w.raceLaws.fertility, 1);
});

test('城市与领土：分城/移交/迁都/改色/改名/扩张缩减', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 4, years: 22 });
  const k = w.kingdoms.find((x) => x.alive && x.cities.length >= 2) || w.kingdoms.find((x) => x.alive);
  const city = w.getCity(k.cities[0]);
  city.policy.house = { target: 10, upgrade: 'max' };
  assert.equal(city.policy.house.target, 10);
  // 改名
  assert.equal(G.godRenameCity(w, city, '新邑'), true);
  assert.equal(city.name, '新邑');
  assert.equal(G.godRenameKingdom(w, k, '大夏'), true);
  assert.equal(k.name, '大夏');
  // 改色
  assert.equal(G.godSetKingdomColor(w, k, '#2F8F6B'), true);
  assert.equal(k.color, '#2F8F6B');
  // 扩张/缩减边界
  const cx = city.center % w.width;
  const cy = Math.floor(city.center / w.width);
  let target = -1;
  for (let dy = -4; dy <= 4 && target < 0; dy++) {
    for (let dx = -4; dx <= 4 && target < 0; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= w.width || y >= w.height) continue;
      const i = y * w.width + x;
      if (w.map.owner[i] === -1 && isWalkableAt(w.map, i)) target = i;
    }
  }
  if (target >= 0) {
    const before = city.tiles.length;
    assert.equal(G.godExpandCityTile(w, city, target), true);
    assert.equal(w.map.owner[target], city.id);
    assert.equal(city.tiles.length, before + 1);
    assert.equal(G.godShrinkCityTile(w, city, target), true);
    assert.equal(w.map.owner[target], -1);
    assert.equal(city.tiles.length, before);
  }
  // 分城
  const beforeCities = w.cities.filter((c) => c.alive).length;
  if (city.tiles.length >= 12) {
    const nc = G.godSplitCity(w, city);
    if (nc) {
      assert.equal(w.cities.filter((c) => c.alive).length, beforeCities + 1);
      assert.equal(nc.kingdomId, k.id);
      assert.ok(nc.tiles.length >= 1);
    }
  }
  // 迁都
  if (k.cities.length >= 2) {
    const other = w.getCity(k.cities.find((id) => id !== k.capitalCityId));
    if (other) {
      assert.equal(G.godMoveCapital(w, k, other), true);
      assert.equal(k.capitalCityId, other.id);
    }
  }
  // 移交
  const otherK = w.kingdoms.find((x) => x.alive && x.id !== k.id);
  if (otherK && city.kingdomId === k.id) {
    const popBefore = kingdomPop(w, k);
    assert.equal(G.godTransferCity(w, city, otherK.id), true);
    assert.equal(city.kingdomId, otherK.id);
    assert.ok(kingdomPop(w, k) <= popBefore);
  }
});

test('家族与王位：君权神授、城主、储君、皇族、家族法与血脉', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 4, years: 24 });
  const k = w.kingdoms.find((x) => x.alive && x.cities.length >= 1);
  const city = w.getCity(k.cities[0]);
  const candidates = w.people.filter((p) => p.alive && p.kingdomId === k.id && p.age >= 16 && p.role !== 'king' && p.role !== 'lord');
  assert.ok(candidates.length > 0);
  const person = candidates[0];
  G.godAssignKing(w, k, person);
  assert.equal(k.rulerId, person.id);
  assert.equal(person.role, 'king');
  assert.equal(G.godDesignateHeir(w, k, candidates[1] || person), true);
  assert.ok(k.heirId);
  const lordTarget = candidates[2] || candidates[0];
  G.godAssignLord(w, city, lordTarget);
  assert.equal(city.lordId, lordTarget.id);
  assert.ok(lordTarget.clanId, '城主无家族时应自动开宗立族');
  assert.ok(w.getClan(lordTarget.clanId));
  const cl = w.clans.find((c) => c.alive);
  if (cl) {
    G.godSetRoyalClan(w, k, cl);
    assert.equal(k.royalClanId, cl.id);
    assert.equal(cl.royal, true);
    G.godSetClanSuccessionLaw(w, cl, 'wise');
    assert.equal(cl.successionLaw, 'wise');
    G.godSetBloodline(w, cl, true);
    assert.equal(cl.bloodline, true);
    G.godRenameClan(w, cl, '测试家族');
    assert.equal(cl.name, '测试家族');
  }
  G.godSetKingdomSuccessionLaw(w, k, 'elective');
  assert.equal(k.successionLaw, 'elective');
  G.godSetPersonTitle(w, person, '忠武侯');
  assert.equal(person.customTitle, '忠武侯');
  G.godRenamePerson(w, person, '赵 明');
  assert.equal(person.name, '赵明');
  assert.equal(person.surname, '赵');
  assert.equal(person.given, '明');
  G.godSetKingdomStage(w, k, 'kingdom');
  assert.equal(k.stage, 'kingdom');
  assert.ok(k.eraBase);
});

test('外交与战争：同盟、宗藩、分封、共主联邦、政变、战与和', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 4, years: 26 });
  const ks = w.kingdoms.filter((k) => k.alive);
  assert.ok(ks.length >= 3);
  const [a, b] = ks;
  const al = G.godAlliance(w, a.id, b.id, true);
  assert.ok(al);
  assert.equal(al.sacred, true);
  assert.ok(al.members.includes(a.id) && al.members.includes(b.id));
  G.godDissolveAlliance(w, al);
  assert.equal(al.active, false);
  assert.equal(G.godSetVassal(w, b.id, a.id), true);
  assert.equal(w.vassals[b.id].suzerainId, a.id);
  G.godReleaseVassal(w, b.id);
  assert.equal(w.vassals[b.id], undefined);
  // 停火与外交关系
  assert.equal(G.godCeasefire(w, a.id, b.id, 5), true);
  assert.ok((w.truces[`${Math.min(a.id, b.id)}|${Math.max(a.id, b.id)}`] || 0) > w.dayIndex);
  // 共主联邦：需要同宗或强制（迎还王统）
  const c = ks[2] || b;
  if (c.id !== a.id) {
    const merged = G.godPersonalUnion(w, a.id, c.id, true);
    assert.equal(merged, true);
    assert.equal(c.alive, false);
    assert.ok(a.cities.length >= 1);
  }
  // 挑唆叛乱：先起密谋，暂不独立（24 个月谋划期满方举旗）
  const city = w.cities.find((c) => c.alive && c.id !== a.capitalCityId);
  if (city) {
    const res = G.godInstigateRebellion(w, city);
    if (res) {
      assert.equal(res.type, 'rebellion');
      assert.equal(res.initiatorCityId, city.id);
      assert.equal(res.initiatorKingdomId, city.kingdomId);
      assert.equal(w.plots.includes(res), true);
    }
  }
});
