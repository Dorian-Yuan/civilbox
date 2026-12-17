import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTestWorld } from './helpers.mjs';
import { advanceDays } from '../src/sim/simulation.js';
import { BUILDING_BY_ID } from '../src/data/buildings.js';
import { TECH_BY_ID, techsUnlockedEffects } from '../src/data/techs.js';
import { cityHousingTotal, cityMaxHouses, cityZoneRange } from '../src/sim/economy.js';
import { maxAllowedLevel, nextLevelRequirementText, desiredBuildingCount, updateCityConstruction } from '../src/sim/building_ai.js';
import { maxCitiesFor } from '../src/sim/city_ai.js';
import { updateDemography, ageFertilityFactor, BIRTH_CYCLE_MONTHS, ADULT_AGE } from '../src/sim/demography.js';
import { createPerson } from '../src/entities/person.js';
import { foundClan, addToClan, getClanMaxMembers } from '../src/entities/clan.js';
import {
  accordionKey, captureOpenAccordions, applyOpenAccordions, shouldDeferSheetRefresh, patchSheetElement,
} from '../src/ui/sheet_sync.js';
import { getBuildingSprite } from '../src/render/sprites.js';
import { APP_VERSION } from '../src/core/version.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function worldAdvanceMonths(w, n) {
  for (let i = 0; i < n; i++) {
    w.month++;
    if (w.month > 12) { w.month = 1; w.year++; }
  }
}

test('v0.14+ 版本号与 package.json / sw.js 同步维护', () => {
  assert.ok(/^\d+\.\d+\.\d+$/.test(APP_VERSION));
  const [maj, min] = APP_VERSION.split('.').map(Number);
  assert.ok(maj > 0 || min >= 14);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.version, APP_VERSION);
  const sw = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
  assert.ok(sw.includes(`civilbox-v${APP_VERSION}-`), 'sw.js CACHE 应同步版本号');
});

test('原版民居 6 阶梯（科技 + 府邸双重门控）严格生效', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 1, years: 0 });
  advanceDays(w, 30);
  const k = w.kingdoms.find((x) => x.alive);
  const city = w.getCity(k.capitalCityId);
  const palace = city.buildings.find((b) => b.type === 'palace');
  const houseDef = BUILDING_BY_ID.house;
  assert.ok(palace && houseDef);
  assert.equal(houseDef.maxLevel, 6);
  assert.deepEqual(houseDef.effects.map((e) => e.housing), [3, 4, 4, 5, 6, 7]);

  // 0 科技 + 府邸 Lv.1 → 民居锁在 Lv.1（茅庐）
  k.techs = [];
  palace.level = 1;
  assert.equal(maxAllowedLevel(k, houseDef, city), 1);
  assert.ok(nextLevelRequirementText(k, houseDef, city, TECH_BY_ID).includes('木工'));

  // 研成木工 + 府邸 Lv.1 → 解锁 Lv.2（木屋）
  k.techs = ['woodworking'];
  assert.equal(maxAllowedLevel(k, houseDef, city), 2);
  assert.ok(nextLevelRequirementText(k, houseDef, city, TECH_BY_ID).includes('石工'));

  // 研成石工但府邸仍 Lv.1 → 仍被卡在 Lv.2，提示需府邸 Lv.2
  k.techs = ['woodworking', 'masonry'];
  assert.equal(maxAllowedLevel(k, houseDef, city), 2);
  assert.ok(nextLevelRequirementText(k, houseDef, city, TECH_BY_ID).includes('府邸 Lv.2'));

  // 府邸升至 Lv.2 → 解锁 Lv.3（砖石屋）；研成建筑学 → 解锁 Lv.4（大石屋）
  palace.level = 2;
  assert.equal(maxAllowedLevel(k, houseDef, city), 3);
  k.techs.push('architecture');
  assert.equal(maxAllowedLevel(k, houseDef, city), 4);

  // 研成城建规划但府邸仍 Lv.2 → 卡在 Lv.4；府邸升 Lv.3 → 解锁 Lv.5（宅邸）；研成郡县制 → Lv.6（华厦）
  k.techs.push('urban_planning');
  assert.equal(maxAllowedLevel(k, houseDef, city), 4);
  assert.ok(nextLevelRequirementText(k, houseDef, city, TECH_BY_ID).includes('府邸 Lv.3'));
  palace.level = 3;
  assert.equal(maxAllowedLevel(k, houseDef, city), 5);
  k.techs.push('provincial');
  assert.equal(maxAllowedLevel(k, houseDef, city), 6);
  assert.equal(nextLevelRequirementText(k, houseDef, city, TECH_BY_ID), '');
});

test('原版住房科技（housing_1/2/3）叠加至每座有住房的建筑，且不作用于无住房的 1 级营寨', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 1, years: 0 });
  advanceDays(w, 30);
  const k = w.kingdoms.find((x) => x.alive);
  const city = w.getCity(k.capitalCityId);
  const palace = city.buildings.find((b) => b.type === 'palace');
  city.buildings = [palace];
  palace.level = 1;
  k.techs = ['granary_system', 'canal', 'agriculture_book'];
  assert.equal(techsUnlockedEffects(k.techs).housingPerHouse, 3);
  // 府邸 Lv.1 本身无住房（0），不得凭空获得科技加成
  assert.equal(cityHousingTotal(city, k), 0);

  // 2 座 Lv.1 民居（基础 3+3=6）+ 3 项住房科技（每座 +3 → +6）= 12
  city.buildings.push({ id: w.nextId('building'), type: 'house', level: 1, tile: city.center, x: 0, y: 0 });
  city.buildings.push({ id: w.nextId('building'), type: 'house', level: 1, tile: city.center, x: 1, y: 0 });
  assert.equal(cityHousingTotal(city, k), 12);

  // 府邸升至 Lv.2（基础住房 6 + 科技 +3 = 9），总计 12 + 9 = 21
  palace.level = 2;
  assert.equal(cityHousingTotal(city, k), 21);
});

test('原版民居座数上限（housesMax）与城疆/城数科技（zoneRange / maxCities）严格约束', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 1, years: 0 });
  advanceDays(w, 30);
  const k = w.kingdoms.find((x) => x.alive);
  const city = w.getCity(k.capitalCityId);
  const baseMax = cityMaxHouses(city);
  assert.ok(baseMax >= 5);

  // 玩家手动设定民居配额为 50，依然不得突破 housesMax 硬上限
  city.policy = { house: { target: 50, upgrade: 'auto' } };
  assert.equal(desiredBuildingCount(w, city, k, 'house'), baseMax);

  // 填满 housesMax 座民居后，建造 AI 不会再新开民居工程
  city.buildings = city.buildings.filter((b) => b.type !== 'house');
  for (let i = 0; i < baseMax; i++) {
    city.buildings.push({ id: w.nextId('building'), type: 'house', level: 1, tile: city.center, x: i, y: 0 });
  }
  city.buildProject = null;
  city.resources.wood = 400;
  city.resources.stone = 400;
  k.techs = [];
  updateCityConstruction(w, city);
  assert.notEqual(city.buildProject?.type === 'house' && city.buildProject?.action === 'build', true, '已达 housesMax 不应继续新建民居');

  // 兴建粮仓可提升 housesMax；研成石工/律法/郡县制可提升 zoneRange 与 maxCitiesFor
  city.buildings.push({ id: w.nextId('building'), type: 'granary', level: 2, tile: city.center, x: 0, y: 1 });
  assert.ok(cityMaxHouses(city) > baseMax, '粮仓应扩充民居座数上限');

  k.techs = [];
  const zr0 = cityZoneRange(w, city, k);
  const mc0 = maxCitiesFor(k);
  k.techs = ['masonry', 'law_code', 'imperial_exam', 'provincial'];
  assert.equal(cityZoneRange(w, city, k), zr0 + 5, '石工+1、律法+2、郡县制+2 城疆范围');
  assert.equal(maxCitiesFor(k), mc0 + 3, '律法+1、科举+1、郡县制+1 城数上限');
});

test('原版生育节律：3 月产人周期、18 岁成年门槛与年龄段生育率衰减曲线', () => {
  assert.equal(BIRTH_CYCLE_MONTHS, 3);
  assert.equal(ADULT_AGE, 18);
  assert.equal(ageFertilityFactor(20, 75), 1.0);
  assert.equal(ageFertilityFactor(30, 75), 0.8);
  assert.equal(ageFertilityFactor(45, 75), 0.5);
  assert.equal(ageFertilityFactor(60, 75), 0.2);
  assert.equal(ageFertilityFactor(70, 75), 0.1);

  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 1, years: 0 });
  advanceDays(w, 30);
  const k = w.kingdoms.find((x) => x.alive);
  const city = w.getCity(k.capitalCityId);
  city.buildings = city.buildings.filter((b) => b.type !== 'house');
  for (let i = 0; i < 4; i++) {
    city.buildings.push({ id: w.nextId('building'), type: 'house', level: 1, tile: city.center, x: i, y: 0 });
  }
  const residents = w.people.filter((p) => p.alive && p.cityId === city.id);
  const m = residents.find((p) => p.gender === 'm');
  const f = residents.find((p) => p.gender === 'f');
  for (const p of residents) if (p.id !== m.id && p.id !== f.id) p.alive = false;
  city.resources.food = 400;
  city.foodShortage = 0;

  // 未满 18 岁不可生育
  m.age = 16; f.age = 16;
  m.lastChildMonth = null; f.lastChildMonth = null;
  m.children = []; f.children = [];
  city._lastBirthMonth = -99;
  updateDemography(w);
  assert.equal(city.pop, 2, '未成年居民（<18岁）不应生育');

  // 成年后首次生育触发 3 个月城市产人节律锁：1 个月后即使换一对全新无冷却成年夫妻，也不应在 3 月周期内再次产人
  m.age = 22; f.age = 22;
  let guard = 0;
  while (city.pop === 2 && guard++ < 15) {
    worldAdvanceMonths(w, 3);
    updateDemography(w);
  }
  assert.equal(city.pop, 3);
  const recordedCycle = city._lastBirthMonth;
  assert.ok(recordedCycle != null);
  m.lastChildMonth = null; f.lastChildMonth = null; // 清除父母个人冷却，专测城市 3 月周期
  worldAdvanceMonths(w, 1);
  updateDemography(w);
  assert.equal(city.pop, 3, '距离上次产人不足 3 个月不应再次触发城市产人');
  worldAdvanceMonths(w, 2);
  let bornAgain = false;
  for (let i = 0; i < 10 && !bornAgain; i++) {
    updateDemography(w);
    if (city.pop > 3) bornAgain = true;
    else worldAdvanceMonths(w, 3);
  }
  assert.equal(bornAgain, true, '满 3 个月周期后可再度触发产人');
});

test('6 阶民居像素精灵全部无错绘制且各阶像素外观互不相同', () => {
  const prevDoc = globalThis.document;
  const hashes = new Set();
  globalThis.document = {
    createElement() {
      const ops = [];
      return {
        width: 0,
        height: 0,
        _ops: ops,
        getContext() {
          return {
            imageSmoothingEnabled: true,
            _fill: '',
            set fillStyle(v) { this._fill = v; },
            get fillStyle() { return this._fill; },
            fillRect(x, y, w, h) { ops.push(`${x},${y},${w},${h}:${this._fill}`); },
          };
        },
      };
    },
  };
  try {
    for (let lv = 1; lv <= 6; lv++) {
      const c = getBuildingSprite('house', lv, '#4a7fa5');
      assert.equal(c.width, 40);
      assert.equal(c.height, 40);
      assert.ok(c._ops.length > 10, `民居 Lv.${lv} 应绘制像素`);
      hashes.add(c._ops.join('|'));
    }
    assert.equal(hashes.size, 6, '民居 Lv.1~Lv.6 应各自呈现不同的像素建筑外观');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('宏观耦合：0 科技城市受民居座数与茅庐容量封顶，显著低于高科技高阶建筑城市', () => {
  const wLow = makeTestWorld({ seed: 77, width: 96, height: 144, bands: 1, years: 0 });
  const wHigh = makeTestWorld({ seed: 77, width: 96, height: 144, bands: 1, years: 0 });
  advanceDays(wLow, 30);
  advanceDays(wHigh, 30);
  const kLow = wLow.kingdoms.find((x) => x.alive);
  const kHigh = wHigh.kingdoms.find((x) => x.alive);
  // 高科技国预先解锁民居/府邸/住房/疆域科技并开启城邦阶段；低科技国冻结科技
  kHigh.techs = ['woodworking', 'masonry', 'architecture', 'granary_system', 'law_code', 'trade'];
  kHigh.stage = 'kingdom';
  for (let y = 0; y < 30; y++) {
    kLow.techs = [];
    if (kLow.research) { kLow.research.progress = 0; kLow.research.current = null; }
    advanceDays(wLow, 360);
    advanceDays(wHigh, 360);
  }
  const aliveLow = wLow.cities.filter((c) => c.alive && c.kingdomId === kLow.id);
  const aliveHigh = wHigh.cities.filter((c) => c.alive && c.kingdomId === kHigh.id);
  const popLow = aliveLow.reduce((s, c) => s + (c.pop || 0), 0);
  const popHigh = aliveHigh.reduce((s, c) => s + (c.pop || 0), 0);
  const capLow = aliveLow.reduce((s, c) => s + cityHousingTotal(c, kLow), 0);
  const capHigh = aliveHigh.reduce((s, c) => s + cityHousingTotal(c, kHigh), 0);
  const maxHLow = Math.max(0, ...aliveLow.flatMap((c) => c.buildings.filter((b) => b.type === 'house').map((b) => b.level)));
  const maxHHigh = Math.max(0, ...aliveHigh.flatMap((c) => c.buildings.filter((b) => b.type === 'house').map((b) => b.level)));
  for (const c of aliveLow) {
    assert.ok(cityHousingTotal(c, kLow) <= cityMaxHouses(c) * 3, `0科技城 ${c.name} 住房应严格封顶于 housesMax×3`);
  }
  assert.equal(maxHLow, 1, '0科技国民居应被严格锁在 Lv.1（茅庐）');
  assert.ok(maxHHigh >= 3, `高科技国民居应升级至高阶（当前最高 Lv.${maxHHigh}）`);
  assert.ok(capHigh > capLow * 1.8, `高科技国总住房容量（${capHigh}）应远高于0科技国（${capLow}）`);
  assert.ok(popHigh > popLow * 1.5, `高科技国总人口（${popHigh}）应显著高于0科技国（${popLow}）`);
});

test('无家族新生儿随机取姓（不传承父母姓氏），入族之子仍随族姓', () => {
  const w = makeTestWorld({ seed: 101, width: 96, height: 144, bands: 1, years: 0 });
  advanceDays(w, 30);
  const k = w.kingdoms.find((x) => x.alive);
  const city = w.getCity(k.capitalCityId);
  city.buildings = city.buildings.filter((b) => b.type !== 'house');
  for (let i = 0; i < 12; i++) {
    city.buildings.push({ id: w.nextId('building'), type: 'house', level: 2, tile: city.center, x: i, y: 0 });
  }
  // 清空原有居民，放一对无家族同姓父母（均姓「赵」），连续生育多名子嗣
  for (const p of w.people) if (p.cityId === city.id) p.alive = false;
  const father = createPerson(w, { city, gender: 'm', ageYears: 22, surname: '赵' });
  const mother = createPerson(w, { city, gender: 'f', ageYears: 22, surname: '赵' });
  father.clanId = null;
  mother.clanId = null;
  city.resources.food = 900;
  city.foodShortage = 0;

  const nonClanChildren = [];
  for (let round = 0; round < 35 && nonClanChildren.length < 18; round++) {
    father.lastChildMonth = null;
    mother.lastChildMonth = null;
    father.children = [];
    mother.children = [];
    city._lastBirthMonth = -999;
    const beforeIds = new Set(w.people.map((p) => p.id));
    updateDemography(w);
    for (const p of w.people) {
      if (!beforeIds.has(p.id) && p.alive) nonClanChildren.push(p);
    }
    worldAdvanceMonths(w, 3);
  }
  assert.ok(nonClanChildren.length >= 10, `应生育足够无族样本（当前 ${nonClanChildren.length}）`);
  const diffFromParent = nonClanChildren.filter((c) => !c.clanId && c.surname !== '赵');
  const uniqueSurnames = new Set(nonClanChildren.map((c) => c.surname));
  assert.ok(diffFromParent.length >= Math.floor(nonClanChildren.length * 0.7), '无家族新生儿应随机取姓，而非传承父母姓氏');
  assert.ok(uniqueSurnames.size >= 5, `无家族新生儿姓氏应具随机多样性（当前仅 ${uniqueSurnames.size} 姓）`);

  // 场景 2：父有家族且未满员 → 子嗣入族并随族姓「轩辕」
  const clan = foundClan(w, father, city, { silent: true });
  clan.surname = '轩辕';
  father.surname = '轩辕';
  const beforeClanBirth = new Set(w.people.map((p) => p.id));
  let clanChild = null;
  for (let round = 0; round < 20 && !clanChild; round++) {
    father.lastChildMonth = null;
    mother.lastChildMonth = null;
    father.children = [];
    mother.children = [];
    city._lastBirthMonth = -999;
    updateDemography(w);
    clanChild = w.people.find((p) => !beforeClanBirth.has(p.id) && p.alive);
    worldAdvanceMonths(w, 3);
  }
  assert.ok(clanChild, '有族父母应能生育子嗣');
  assert.equal(clanChild.clanId, clan.id, '未满员家族之子应入族');
  assert.equal(clanChild.surname, '轩辕', '入族之子应随族姓');

  // 场景 3：家族已满员 → 新生儿无法入族（clanId=null），也必须随机取姓而不继承满员族姓
  while (clan.members.length < getClanMaxMembers(clan)) {
    const filler = createPerson(w, { city, ageYears: 25 });
    addToClan(w, clan, filler, { silent: true });
  }
  const overflowChildren = [];
  for (let round = 0; round < 30 && overflowChildren.length < 10; round++) {
    // 保持家族满员（防止测试推进数年中填充成员自然死亡空出名额）
    while (clan.members.length < getClanMaxMembers(clan)) {
      const filler = createPerson(w, { city, ageYears: 20 });
      addToClan(w, clan, filler, { silent: true });
    }
    father.lastChildMonth = null;
    mother.lastChildMonth = null;
    father.children = [];
    mother.children = [];
    city._lastBirthMonth = -999;
    const beforeIds = new Set(w.people.map((p) => p.id));
    updateDemography(w);
    for (const p of w.people) {
      if (!beforeIds.has(p.id) && p.alive) overflowChildren.push(p);
    }
    worldAdvanceMonths(w, 3);
  }
  assert.ok(overflowChildren.length >= 6);
  for (const c of overflowChildren) assert.equal(c.clanId, null);
  assert.ok(overflowChildren.some((c) => c.surname !== '轩辕'), '满员家族之外的新生儿应随机取姓');
});

test('游戏运行中抽屉刷新不吞点击且保持折叠卡片展开状态', () => {
  // 1) views.js 中所有 <details class="accordion"> 均应带稳定 data-acc 键
  const viewsSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/views.js'), 'utf8');
  const detailsTags = viewsSrc.match(/<details\b[^>]*>/g) || [];
  assert.ok(detailsTags.length >= 4, '应包含全部折叠卡定义');
  for (const tag of detailsTags) {
    assert.ok(tag.includes('data-acc='), `折叠卡缺少稳定 data-acc 标识: ${tag}`);
  }

  // 2) 指针按下、刚交互（<550ms）、静态页（谥号指南/存档/战报）均应延后后台刷新
  const base = {
    sheet: { kind: 'kingdom', id: 1, tab: 'kings' },
    ui: { shijiTab: 'chronicle' },
    sheetDirty: true,
    pointerDown: false,
    lastInteract: 0,
    lastRefresh: 0,
    now: 2000,
    hasActiveBattle: false,
  };
  assert.equal(shouldDeferSheetRefresh(base), false, '空闲且超节流周期应允许刷新');
  assert.equal(shouldDeferSheetRefresh({ ...base, pointerDown: true }), true, '按住卡片时不得刷新 DOM 吞点击');
  assert.equal(shouldDeferSheetRefresh({ ...base, lastInteract: 1700 }), true, '交互冷却期内不得打断连续点击/滚动');
  assert.equal(shouldDeferSheetRefresh({ ...base, sheet: { kind: 'shiji' }, ui: { shijiTab: 'titles' } }), true, '静态谥号指南页不应触发后台重建');
  assert.equal(shouldDeferSheetRefresh({ ...base, sheet: { kind: 'battle', id: 1 } }), true, '已定格战报不应反复重建');

  // 3) patchSheetElement 保持已展开 <details> 且内容未变时不改动 DOM
  const makeDetails = (acc, isOpen) => {
    const d = {
      dataset: { acc },
      open: isOpen,
      _attrOpen: isOpen,
      getAttribute(k) { return k === 'data-acc' ? acc : null; },
      hasAttribute(k) { return k === 'open' && this._attrOpen; },
      setAttribute(k) { if (k === 'open') { this._attrOpen = true; this.open = true; } },
    };
    return d;
  };
  const makePart = (html, detailsList = []) => ({
    _html: html,
    scrollTop: 0,
    get innerHTML() {
      return `${this._html}|${detailsList.map((d) => `${d.dataset.acc}:${d.open ? 1 : 0}`).join(',')}`;
    },
    set innerHTML(v) { this._html = v; },
    querySelectorAll(sel) { return sel === 'details.accordion' ? detailsList : []; },
  });
  const oldAcc = [makeDetails('king-1', true), makeDetails('king-2', false)];
  const newAccSame = [makeDetails('king-1', false), makeDetails('king-2', false)];
  const oldBody = makePart('same-content', oldAcc);
  const oldHead = makePart('head-v1');
  const existing = { dataset: { size: 'normal' }, querySelector: (s) => (s === '.sheet-head' ? oldHead : oldBody) };
  const openSet = captureOpenAccordions(oldBody);
  assert.equal(openSet.has('king-1'), true);
  assert.equal(openSet.has('king-2'), false);
  assert.equal(accordionKey(oldAcc[0], 0), 'king-1');

  const nextSame = { dataset: { size: 'normal' }, querySelector: (s) => (s === '.sheet-head' ? makePart('head-v1') : makePart('same-content', newAccSame)) };
  const r1 = patchSheetElement(existing, nextSame, { openSet, savedScroll: 120 });
  assert.equal(r1.headChanged, false, '头部未变时不重写 head DOM');
  assert.equal(r1.bodyChanged, false, '正文未变时不重写 body DOM（零吞点击）');
  assert.equal(newAccSame[0].open, true, '同步后的新 DOM 应保留展开态');

  const newAccChanged = [makeDetails('king-1', false), makeDetails('king-2', false)];
  const nextDiff = { dataset: { size: 'normal' }, querySelector: (s) => (s === '.sheet-head' ? makePart('head-v2') : makePart('updated-content', newAccChanged)) };
  const r2 = patchSheetElement(existing, nextDiff, { openSet, savedScroll: 168 });
  assert.equal(r2.headChanged, true);
  assert.equal(r2.bodyChanged, true);
  assert.equal(oldBody.scrollTop, 168, '刷新后应恢复滚动位置');
  assert.equal(newAccChanged[0].open, true, '内容变化刷新后已展开的折叠卡仍保持展开');
  applyOpenAccordions(oldBody, openSet);
  assert.equal(oldAcc[0].open, true);
});
