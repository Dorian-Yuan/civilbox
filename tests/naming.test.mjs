import test from 'node:test';
import assert from 'node:assert/strict';
import { RNG } from '../src/core/rng.js';
import { NAMING_DATA } from '../src/data/naming_data.js';
import {
  genPersonName, splitPersonName, genKingdomName, genCityName, genClanName, genAllianceName, genWarName,
  genEraBase, eraYearText, hasCommonChar, hasDuplicateAdjacentChars,
} from '../src/data/naming.js';

test('命名数据来自 ChineseName mod 的人类命名池', () => {
  const H = NAMING_DATA.human;
  assert.ok(H.person.surnames.length > 400);
  assert.ok(H.person.givenChars.length > 300);
  assert.ok(H.kingdomParts.length > 100);
  assert.ok(H.cityParts.length > 150);
  assert.ok(H.clanSuffixes.length >= 3);
  assert.deepEqual(H.clanSuffixes, ['氏', '家', '族']);
  assert.ok(H.eraFirst.length >= 50 && H.eraSecond.length >= 50);
});

test('人名：姓与名不得共用同一汉字，名为 1~2 字', () => {
  const rng = new RNG(1);
  for (let i = 0; i < 300; i++) {
    const p = genPersonName(rng);
    assert.ok(NAMING_DATA.human.person.surnames.includes(p.surname));
    assert.ok(p.given.length === 1 || p.given.length === 2);
    assert.equal(hasCommonChar(p.surname, p.given), false);
    assert.equal(p.name, `${p.surname}${p.given}`);
    assert.equal(p.name.includes(' '), false);
    const split = splitPersonName(p.name);
    assert.equal(split.surname, p.surname);
    assert.equal(split.given, p.given);
  }
});

test('国名/城名/家族名：去重与叠字规则', () => {
  const rng = new RNG(2);
  const usedK = new Set();
  for (let i = 0; i < 120; i++) {
    const name = genKingdomName(rng, (n) => usedK.has(n));
    assert.ok(!usedK.has(name));
    usedK.add(name);
  }
  const usedC = new Set();
  for (let i = 0; i < 300; i++) {
    const name = genCityName(rng, (n) => usedC.has(n));
    assert.equal(hasDuplicateAdjacentChars(name), false);
    assert.ok(!usedC.has(name));
    usedC.add(name);
  }
  const usedCl = new Set();
  for (let i = 0; i < 60; i++) {
    const name = genClanName(rng, '赵', '长安', (n) => usedCl.has(n));
    assert.ok(/^赵[氏家族宗门户堂脉府]/.test(name.replace(/\d+·/, '·')));
    assert.equal(name.includes(' '), false, '家族名不应含空格');
    assert.ok(name.includes('·长安'));
    assert.ok(!usedCl.has(name));
    usedCl.add(name);
  }
});

test('战争名/联盟名模板符合命名 mod', () => {
  const rng = new RNG(3);
  assert.match(genWarName(rng, 'conquest', '秦'), /^秦征服之战$/);
  assert.match(genWarName(rng, 'spite', '秦'), /^秦突袭之战$/);
  assert.match(genWarName(rng, 'rebellion', '秦'), /^秦起义$/);
  assert.match(genWarName(rng, 'inspire', '秦'), /^秦叛乱$/);
  const al = genAllianceName(rng, ['秦', '汉'], () => false);
  assert.ok(al.startsWith('秦汉'));
  assert.ok(al.length > 2);
});

test('年号：两字不叠、同国不重复、在场不重复', () => {
  const rng = new RNG(4);
  const used = new Set();
  const active = new Set(['建德', '开元']);
  for (let i = 0; i < 80; i++) {
    const era = genEraBase(rng, used, active);
    assert.equal(era.length, 2);
    assert.notEqual(era[0], era[1]);
    assert.ok(!used.has(era));
    assert.ok(!active.has(era));
    used.add(era);
  }
  assert.equal(eraYearText('建德', 1), '建德元年');
  assert.equal(eraYearText('建德', 2), '建德二年');
  assert.equal(eraYearText('建德', 12), '建德十二年');
  assert.equal(eraYearText('建德', 23), '建德二十三年');
  assert.equal(eraYearText('建德', 1), '建德元年');
  assert.equal(eraYearText('建德', 105), '建德一百零五年');
});
