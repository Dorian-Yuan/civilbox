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
import { getBuildingSprite } from '../src/render/sprites.js';
import { APP_VERSION } from '../src/core/version.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function worldAdvanceMonths(w, n) {
  for (let i = 0; i < n; i++) {
    w.month++;
    if (w.month > 12) { w.month = 1; w.year++; }
  }
}

test('v0.14.x 版本号与 package.json / sw.js 同步维护', () => {
  assert.ok(/^0\.14\.\d+$/.test(APP_VERSION));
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
