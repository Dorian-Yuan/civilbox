import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/world/world.js';
import { makeTestWorld } from './helpers.mjs';
import { advanceDays, runDay } from '../src/sim/simulation.js';
import { TILE } from '../src/core/constants.js';
import { createKingdom } from '../src/entities/kingdom.js';
import { foundCity } from '../src/entities/city.js';
import { declareWar, makePeace } from '../src/sim/war.js';
import { updateDemography } from '../src/sim/demography.js';
import {
  computeGoodCitySites, CITY_ZONE_SIZE, CITY_SITE_MIN_ISLAND_TILES, getLandInfo,
} from '../src/sim/city_sites.js';
import { tryColonize, cityHousingTotal } from '../src/sim/city_ai.js';
import {
  ensureCityGeneral, ensureCityLord, ensureKingdomLeadership, assignLord, assignGeneral,
  chooseLord, chooseGeneralForCity,
} from '../src/sim/succession.js';
import { raiseFieldArmy, chooseFieldGeneral, fieldArmyCap, garrisonTarget, cityAdults } from '../src/sim/armies.js';
import { disbandArmy } from '../src/sim/battle.js';

test('建城选址：完整平地行政格、无丘陵、岛屿>=100格、占用格邻圈不可再建城', () => {
  assert.equal(CITY_SITE_MIN_ISLAND_TILES, 100);
  const w = World.create({ templateId: 'continent', width: 128, height: 192, seed: 42 });
  const sites = computeGoodCitySites(w);
  assert.ok(sites.length > 0, '应有可建城的格');
  const map = w.map;
  const info = getLandInfo(w);
  const zs = CITY_ZONE_SIZE;
  for (const s of sites) {
    assert.ok(s.islandSize >= CITY_SITE_MIN_ISLAND_TILES, '城址所在岛屿须至少 100 格');
    for (let y = 0; y < zs; y++) {
      for (let x = 0; x < zs; x++) {
        const t = (s.zy * zs + y) * map.width + s.zx * zs + x;
        const m = map.main[t];
        assert.ok(m === TILE.SAND || m === TILE.SOIL_LOW || m === TILE.SOIL_HIGH, '城址整格须为可居平地，不得有丘陵/山地/水域');
        assert.equal(map.owner[t], -1, '城址格须无主');
      }
    }
    assert.ok(info.islandOf[s.center] === s.islandId);
  }
  // 占据一格后：该格及紧邻行政格不再可建城
  const s0 = sites[0];
  const k = createKingdom(w, { name: '测国', stage: 'tribe' });
  foundCity(w, { kingdom: k, center: s0.center, radius: 2 });
  const after = computeGoodCitySites(w);
  assert.equal(after.some((s) => s.zx === s0.zx && s.zy === s0.zy), false, '已占用的城址格不可再建城');
  const adjacent = after.filter((s) => Math.abs(s.zx - s0.zx) + Math.abs(s.zy - s0.zy) === 1);
  assert.equal(adjacent.length, 0, '原版邻格波内的行政格不可再建城');
});

test('建城时机：无战事、立城满5年、人口>30 且城数未达上限方可殖民', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 2, years: 36 });
  const city = w.cities.find((c) => c.alive && c.pop > 30);
  assert.ok(city, '应有成年城市');
  const k = w.getKingdom(city.kingdomId);
  const other = w.kingdoms.find((x) => x.alive && x.id !== k.id);
  assert.ok(other, '应有两个国家');
  // 战争期间不得派出移民/殖民者
  declareWar(w, k.id, other.id, 'conquest', { ignoreTruce: true });
  const war = w.wars[w.wars.length - 1];
  city.settleCooldown = 0;
  assert.equal(tryColonize(w, city, computeGoodCitySites(w)), null, '交战时不应建城');
  makePeace(w, war, { keepOccupied: false, silent: true });
  // 立城不足 5 年不得建城
  const fy = city.foundedYear;
  city.foundedYear = w.year - 4;
  city.settleCooldown = 0;
  assert.equal(tryColonize(w, city, computeGoodCitySites(w)), null, '立城不足5年不应建城');
  city.foundedYear = fy;
  // 人口不足 31 不得建城
  const pop0 = city.pop;
  city.pop = 30;
  city.settleCooldown = 0;
  assert.equal(tryColonize(w, city, computeGoodCitySites(w)), null, '人口<=30不应建城');
  city.pop = pop0;
  // 满足全部条件 → 建城；新邑初仅带最多 7 户移民（原版 settler 上限 7）
  k.stage = 'empire'; // 提高城数上限，使本城可再拓新邑
  // 同国另一城已成年且人口充足，不再是需要移民迁入的新邑
  for (const c of w.cities.filter((x) => x.alive && x.kingdomId === k.id && x.id !== city.id)) {
    c.foundedYear = w.year - 6;
    c.pop = Math.max(30, c.pop || 0);
  }
  city.foundedYear = w.year - 6; // 确保母城已立城满 5 年
  const before = w.cities.filter((c) => c.alive).length;
  city.settleCooldown = 0;
  const res = tryColonize(w, city, computeGoodCitySites(w));
  assert.ok(res && res.founded, '满足条件应建城');
  assert.ok(res.count >= 1 && res.count <= 7, '殖民队至多 7 户');
  assert.equal(w.cities.filter((c) => c.alive).length, before + 1);
  assert.equal(res.city.kingdomId, k.id);
  assert.ok(res.city.pop >= res.count, '新城应有迁入居民');
  assert.ok(w.cities.filter((c) => c.alive).includes(res.city));
  // 同岛殖民目标应位于同国任一城市近域（<=32 格），不再整岛随机远迁
  const W = w.width;
  const distToKingdom = Math.min(...w.cities
    .filter((c) => c.alive && c.kingdomId === k.id && c.id !== res.city.id)
    .map((c) => Math.hypot((res.city.center % W) - (c.center % W), Math.floor(res.city.center / W) - Math.floor(c.center / W))));
  assert.ok(distToKingdom <= 32, `殖民新城距母国城市过远（${distToKingdom.toFixed(1)} 格）`);
});

test('职官：单城之国君主/城主/将军同出皇族且无其他显赫家族；君主-城主-将军互斥；每城满100人设一将', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 1, years: 0 });
  advanceDays(w, 30);
  const k = w.kingdoms.find((x) => x.alive);
  const city = w.getCity(k.capitalCityId);
  const king = w.getPerson(k.rulerId);
  const lord = w.getPerson(city.lordId);
  assert.ok(king && lord);
  assert.equal(king.role, 'king');
  assert.equal(lord.role, 'lord');
  assert.notEqual(king.id, lord.id, '君主不可兼任城主');
  assert.ok(k.royalClanId, '立国即确立皇族');
  assert.equal(king.clanId, k.royalClanId);
  assert.equal(lord.clanId, k.royalClanId, '城主优先自皇族选任');
  const livingClansInCity = new Set(w.people.filter((p) => p.alive && p.cityId === city.id && p.clanId).map((p) => p.clanId));
  assert.equal(livingClansInCity.size, 1, '一城之国皇族人数足够时不应有别的显赫家族');
  // 人口不足 100：无将军
  city.pop = 99;
  ensureCityGeneral(w, city);
  assert.ok(!city.generalId, '每城须满100人才可设将军');
  // 满 100：设一将，优先皇族、与君主/城主互斥
  city.pop = 100;
  ensureCityGeneral(w, city);
  const gen = w.getPerson(city.generalId);
  assert.ok(gen && gen.alive && gen.role === 'general');
  assert.notEqual(gen.id, king.id);
  assert.notEqual(gen.id, lord.id);
  assert.equal(gen.clanId, k.royalClanId, '将军优先自皇族选任');
  // 互斥校验
  assert.equal(assignLord(w, city, king), false, '君主不可兼城主');
  assert.equal(assignGeneral(w, city, king), false, '君主不可兼将军');
  assert.equal(assignGeneral(w, city, lord), false, '城主不可兼将军');
  // 将军转任城主时自动卸去将军职
  assert.equal(assignLord(w, city, gen), true);
  assert.equal(city.lordId, gen.id);
  assert.equal(gen.role, 'lord');
  assert.equal(city.generalId, null);
});

test('出征：每次出征必由在任将军统领并随军出城；无可用将军不出兵；归城仍任将军', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 1, years: 0 });
  advanceDays(w, 30);
  const k = w.kingdoms.find((x) => x.alive);
  const city = w.getCity(k.capitalCityId);
  city.pop = 100;
  ensureKingdomLeadership(w, k);
  const gen = w.getPerson(city.generalId);
  assert.ok(gen && gen.role === 'general');
  assert.equal(gen.armyId, null);
  const army = raiseFieldArmy(w, k);
  assert.ok(army, '有将军且有人口时应能出征');
  assert.equal(army.leaderId, gen.id, '领军者必须是将军');
  assert.equal(gen.armyId, army.id, '将军须随军出城，不得留在城中');
  assert.equal(gen.role, 'general');
  assert.ok(army.units.some((u) => u.pid === gen.id && u.isLeader));
  // 唯一将军已在前线：不会出现无将之师
  assert.equal(chooseFieldGeneral(w, k), null);
  assert.equal(raiseFieldArmy(w, k), null, '无可用将军时不应再派兵');
  // 回城/解散后恢复为在任将军，可再次统领下一波
  disbandArmy(w, army);
  assert.equal(gen.armyId, null);
  assert.equal(gen.role, 'general', '将军归城后仍保留将军身份');
  assert.equal(city.generalId, gen.id);
  const second = raiseFieldArmy(w, k);
  assert.ok(second && second.leaderId === gen.id, '再次出征仍由将军统领');
});

test('军队上限：按成年人口比例计算，不因兵营建筑脱离人口，也不超过总人口', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 1, years: 0 });
  advanceDays(w, 30);
  const k = w.kingdoms.find((x) => x.alive);
  const city = w.getCity(k.capitalCityId);
  const pop = city.pop;
  const adults = cityAdults(w, city);
  const fc = fieldArmyCap(w, k);
  const gt = garrisonTarget(w, city, k);
  assert.ok(adults > 0 && adults <= pop);
  assert.ok(fc <= adults, '出征军上限不得超过成年人口');
  assert.ok(gt <= adults, '守军上限不得超过成年人口');
  assert.ok(fc + gt <= pop, '总兵额不得超过全国人口');
  assert.ok(fc + gt < 164, '不应再出现脱离人口的固定高额兵额');
  // 即使塞入多座高级兵营，也不能把上限抬到超过人口
  city.buildings.push({ id: w.nextId('building'), type: 'barracks', level: 3, tile: city.center, x: 0, y: 0 });
  city.buildings.push({ id: w.nextId('building'), type: 'barracks', level: 3, tile: city.center, x: 0, y: 0 });
  const fc2 = fieldArmyCap(w, k);
  const gt2 = garrisonTarget(w, city, k);
  assert.ok(fc2 + gt2 <= pop, '兵营只能有限提升比例，总兵额仍不得超过人口');
  assert.ok(fc2 <= adults && gt2 <= adults);
});

test('人口上限：城市人口受住房封顶，不会无限增长', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 1, years: 0 });
  advanceDays(w, 30);
  const k = w.kingdoms.find((x) => x.alive);
  const city = w.getCity(k.capitalCityId);
  city.buildings = city.buildings.filter((b) => b.type !== 'house');
  const residents = w.people.filter((p) => p.alive && p.cityId === city.id);
  const male = residents.find((p) => p.gender === 'm' && p.age >= 20 && p.age <= 30 && p.role === 'citizen')
    || residents.find((p) => p.gender === 'm' && p.age >= 16);
  const female = residents.find((p) => p.gender === 'f' && p.age >= 20 && p.age <= 30 && p.role === 'citizen')
    || residents.find((p) => p.gender === 'f' && p.age >= 16);
  assert.ok(male && female);
  for (const p of residents) if (p.id !== male.id && p.id !== female.id) p.alive = false;
  male.age = 22; female.age = 22;
  male.lastChildMonth = null; female.lastChildMonth = null;
  male.children = []; female.children = [];
  male.attr.jian = 95; female.attr.jian = 95;
  city.foodShortage = 0;
  city.resources.food = 500;
  // 一座一级民居（茅庐）：原版容量 3；两座一级民居：上限 6
  city.buildings.push({ id: w.nextId('building'), type: 'house', level: 1, tile: city.center, x: 0, y: 0 });
  assert.equal(cityHousingTotal(city, k), 3);
  city.buildings.push({ id: w.nextId('building'), type: 'house', level: 1, tile: city.center, x: 1, y: 0 });
  assert.equal(cityHousingTotal(city, k), 6);
  const aliveCount = () => w.people.filter((p) => p.alive && p.cityId === city.id).length;
  for (let round = 0; round < 40 && aliveCount() < 6; round++) {
    worldAdvanceMonths(w, 9);
    updateDemography(w);
  }
  assert.equal(aliveCount(), 6, '人口应增长至住房上限');
  assert.equal(city.pop, 6);
  assert.equal(cityHousingTotal(city, k) - city.pop, 0, '住房已满');
  // 此后继续推进多个 8 个月周期，人口不会突破住房上限
  for (let round = 0; round < 8; round++) {
    worldAdvanceMonths(w, 9);
    updateDemography(w);
    assert.ok(aliveCount() <= 6, '超过住房上限仍继续增长');
  }
  assert.equal(city.pop, aliveCount());
});

test('人口：民居住房空位与存粮限制生育，父母生育后8个月冷却，父母子嗣过多概率减半', () => {
  const w = makeTestWorld({ seed: 42, width: 96, height: 144, bands: 1, years: 0 });
  advanceDays(w, 30);
  const k = w.kingdoms.find((x) => x.alive);
  const city = w.getCity(k.capitalCityId);
  // 只留一男一女两名成年居民，清空民居以测试住房门槛
  city.buildings = city.buildings.filter((b) => b.type !== 'house');
  const residents = w.people.filter((p) => p.alive && p.cityId === city.id);
  const male = residents.find((p) => p.gender === 'm' && p.age >= 20 && p.role === 'citizen')
    || residents.find((p) => p.gender === 'm' && p.age >= 16);
  const female = residents.find((p) => p.gender === 'f' && p.age >= 20 && p.age <= 40 && p.role === 'citizen')
    || residents.find((p) => p.gender === 'f' && p.age >= 16 && p.age <= 40);
  assert.ok(male && female, '应有可生育的一男一女');
  for (const p of residents) {
    if (p.id !== male.id && p.id !== female.id) p.alive = false;
  }
  male.age = 25; female.age = 25;
  male.lastChildMonth = null; female.lastChildMonth = null;
  male.children = []; female.children = [];
  city.foodShortage = 0;
  city.resources.food = 200;
  const aliveCount = () => w.people.filter((p) => p.alive && p.cityId === city.id).length;
  assert.equal(cityHousingTotal(city), 0);
  // 无民居 → 不生育
  updateDemography(w);
  assert.equal(aliveCount(), 2, '没有建成民居时不应生育');
  assert.equal(city.pop, 2, '城市人口应等于在世居民数');
  // 增建一座一级民居（茅庐住房 3，完全复刻原版 tent/house_0 容量），但存粮为0 → 仍不生育
  const house1 = { id: w.nextId('building'), type: 'house', level: 1, tile: city.center, x: 0, y: 0 };
  city.buildings.push(house1);
  assert.equal(cityHousingTotal(city, k), 3);
  city.resources.food = 0;
  updateDemography(w);
  assert.equal(aliveCount(), 2, '无粮时不应生育');
  // 有粮有房 → 生育一名婴儿，且消耗食物、填去最后一个住房空位、父母进入8个月冷却
  city.resources.food = 200;
  let guard = 0;
  while (aliveCount() === 2 && guard++ < 20) {
    worldAdvanceMonths(w, 3);
    updateDemography(w);
  }
  assert.equal(aliveCount(), 3, '有房有粮应生育');
  assert.ok(city.resources.food <= 199, '每次生育应消耗食物');
  assert.ok(male.lastChildMonth != null && male.lastChildMonth === female.lastChildMonth, '父母应记录生育月份');
  assert.equal(male.children.length, 1);
  assert.equal(female.children.length, 1);
  // 同一月再次结算：父母均在 8 个月冷却期内 → 不再生育
  updateDemography(w);
  assert.equal(aliveCount(), 3, '8个月冷却期内不应再次生育');
  // 升至二级木屋（住房 4）并推进 9 个月后冷却结束，方可再次生育
  house1.level = 2;
  assert.equal(cityHousingTotal(city, k), 4);
  worldAdvanceMonths(w, 9);
  guard = 0;
  while (aliveCount() === 3 && guard++ < 20) {
    worldAdvanceMonths(w, 3);
    updateDemography(w);
  }
  assert.ok(aliveCount() >= 4, '冷却结束且住房扩容后应可再次生育');
  assert.equal(city.pop, aliveCount(), '城市人口始终与在世居民数一致');
});

function worldAdvanceMonths(w, n) {
  for (let i = 0; i < n; i++) {
    w.month++;
    if (w.month > 12) { w.month = 1; w.year++; }
  }
}
