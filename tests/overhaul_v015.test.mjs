import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTestWorld } from './helpers.mjs';
import { advanceDays } from '../src/sim/simulation.js';
import { calculateCityLoyalty, updateCityLoyalty, UNHAPPY_LOYALTY_THRESHOLD } from '../src/sim/loyalty.js';
import { isCityHappy } from '../src/sim/plots.js';
import { updateCityTerritory, cityZoneRange, maxCitiesFor } from '../src/sim/city_ai.js';
import { foundCity } from '../src/entities/city.js';
import { createPerson } from '../src/entities/person.js';
import { stableLabelSort, warDisplayProfile } from '../src/render/renderer.js';
import { addPersonPrestige, updatePersonPrestige } from '../src/sim/prestige.js';
import { APP_VERSION } from '../src/core/version.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('v0.15+ 版本号与 package.json / sw.js 同步维护', () => {
  assert.ok(/^\d+\.\d+\.\d+$/.test(APP_VERSION));
  const [maj, min] = APP_VERSION.split('.').map(Number);
  assert.ok(maj > 0 || min >= 15);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.version, APP_VERSION);
  const sw = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
  assert.ok(sw.includes(`civilbox-v${APP_VERSION}-`), 'sw.js CACHE 应同步版本号');
});

test('原版忠诚度体系（LoyaltyLibrary 全条目 + 带符号 0 阈值 + 明细分解）完整生效', () => {
  assert.equal(UNHAPPY_LOYALTY_THRESHOLD, 0);
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 3, years: 30 });
  const k = w.kingdoms.find((x) => x.alive && x.cities.length >= 2) || w.kingdoms.find((x) => x.alive);
  assert.ok(k);
  const cap = w.getCity(k.capitalCityId);
  assert.ok(cap && cap.alive);

  // 都城必然获得 +1000 忠顺加成，永远 happy
  updateCityLoyalty(w);
  assert.ok(cap.loyalty >= 900, `都城忠诚应含 +1000 加成（当前 ${cap.loyalty}）`);
  assert.ok(Array.isArray(cap.loyaltyBreakdown) && cap.loyaltyBreakdown.some((i) => i.id === 'capital' && i.value === 1000));
  assert.equal(isCityHappy(cap), true);

  // 找一座非都城（若无则用其他国都城做对照）或新建同国分城
  let sub = k.cities.map((id) => w.getCity(id)).find((c) => c && c.alive && c.id !== cap.id);
  if (!sub) {
    const otherC = w.cities.find((c) => c.alive && c.kingdomId !== k.id);
    assert.ok(otherC);
    otherC.kingdomId = k.id;
    k.cities.push(otherC.id);
    sub = otherC;
  }
  const king = w.getPerson(k.rulerId);
  const lord = sub.lordId ? w.getPerson(sub.lordId) : createPerson(w, { city: sub, ageYears: 30 });
  sub.lordId = lord.id;
  sub.foundedYear = w.year - 25;
  sub.history.owners = [{ kingdomId: k.id, kingdomName: k.name, fromYear: w.year - 25, toYear: null }];
  k.foundedYear = w.year - 25;
  k.lastConquestYear = null;

  // 1) 同族城主 (+30) vs 异姓城主 (-20)：差值 50
  lord.clanId = king.clanId;
  const sameClanRes = calculateCityLoyalty(w, sub);
  assert.ok(sameClanRes.items.some((i) => i.id === 'clan' && i.value === 30));
  lord.clanId = null;
  const diffClanRes = calculateCityLoyalty(w, sub);
  assert.ok(diffClanRes.items.some((i) => i.id === 'clan' && i.value === -20));
  assert.equal(sameClanRes.total - diffClanRes.total, 50);

  // 2) 幼主临朝 (<18 岁)：精准 -50
  king.age = 35;
  const adultKingRes = calculateCityLoyalty(w, sub);
  king.age = 12;
  const babyKingRes = calculateCityLoyalty(w, sub);
  assert.ok(babyKingRes.items.some((i) => i.id === 'baby_king' && i.value === -50));
  assert.equal(babyKingRes.total, adultKingRes.total - 50);
  king.age = 35;

  // 3) 超城数上限惩罚：每超 1 城 -25（按当前国王城数上限计算）
  const maxC = maxCitiesFor(k, w);
  const origCities = k.cities.slice();
  const baseCitiesRes = calculateCityLoyalty(w, sub);
  while (k.cities.length <= maxC + 1) k.cities.push(sub.id);
  const overCitiesRes = calculateCityLoyalty(w, sub);
  const citiesEntry = overCitiesRes.items.find((i) => i.id === 'cities');
  assert.ok(citiesEntry && citiesEntry.value === -50, `超上限 2 城应扣 -50（当前 ${citiesEntry?.value}）`);
  k.cities = origCities;

  // 4) 人口反超都城 → 尾大不掉负加成；人口小于都城 → 正加成
  cap.pop = 30;
  sub.pop = 90;
  const bigSubRes = calculateCityLoyalty(w, sub);
  const bigPopItem = bigSubRes.items.find((i) => i.id === 'population');
  assert.ok(bigPopItem && bigPopItem.value === -20, `人口超都城 60 应为 -20（当前 ${bigPopItem?.value}）`);
  sub.pop = 15;
  const smallSubRes = calculateCityLoyalty(w, sub);
  const smallPopItem = smallSubRes.items.find((i) => i.id === 'population');
  assert.ok(smallPopItem && smallPopItem.value === 5);

  // 5) 忠诚度 < 0 判为人心思变，>= 0 判为忠顺
  sub.loyalty = -1;
  assert.equal(isCityHappy(sub), false);
  sub.loyalty = 0;
  assert.equal(isCityHappy(sub), true);
  assert.ok(baseCitiesRes.items.length >= 3);
});

test('原版科技驱动的城市边界扩张：解锁石工/律法/郡县制后领土显著突破旧版小面积封顶', () => {
  const wLow = makeTestWorld({ seed: 55, width: 128, height: 192, bands: 1, years: 0 });
  const wHigh = makeTestWorld({ seed: 55, width: 128, height: 192, bands: 1, years: 0 });
  advanceDays(wLow, 30);
  advanceDays(wHigh, 30);
  const kLow = wLow.kingdoms.find((x) => x.alive);
  const kHigh = wHigh.kingdoms.find((x) => x.alive);
  const cLow = wLow.getCity(kLow.capitalCityId);
  const cHigh = wHigh.getCity(kHigh.capitalCityId);
  kLow.techs = [];
  kHigh.techs = ['masonry', 'law_code', 'provincial'];
  cHigh.buildings.push({ id: wHigh.nextId('building'), type: 'watchtower', level: 1, tile: cHigh.center, x: 0, y: 0 });
  cHigh.buildings.push({ id: wHigh.nextId('building'), type: 'temple', level: 1, tile: cHigh.center, x: 1, y: 0 });
  assert.ok(cityZoneRange(wHigh, cHigh, kHigh) >= cityZoneRange(wLow, cLow, kLow) + 7);
  // 模拟 160 个月边界扩张，检验高科技城疆可自然突破旧版 195 格人工封顶并显著大于无科技城
  cLow.pop = 40;
  cHigh.pop = 40;
  for (let m = 0; m < 160; m++) {
    updateCityTerritory(wLow);
    updateCityTerritory(wHigh);
  }
  assert.ok(cHigh.tiles.length > 220, `满疆域科技城领土应突破 220 格（当前 ${cHigh.tiles.length}）`);
  assert.ok(cHigh.tiles.length > cLow.tiles.length * 1.35, `高科技城疆（${cHigh.tiles.length}）应显著大于0科技城疆（${cLow.tiles.length}）`);
});

test('稳定标签排序与战时标牌分层降噪规则正确生效', () => {
  // 1) 静态标签排序不随人口波动翻转（选中 > 都城 > 稳定 ID）
  const a = { isSel: false, isCap: true, k: { id: 2 }, city: { id: 5, pop: 29 } };
  const b = { isSel: false, isCap: true, k: { id: 5 }, city: { id: 9, pop: 30 } };
  assert.ok(stableLabelSort(a, b) < 0);
  a.city.pop = 31;
  b.city.pop = 28;
  assert.ok(stableLabelSort(a, b) < 0, '人口反超不应翻转相邻国名/城名排序导致闪烁');
  b.isSel = true;
  assert.ok(stableLabelSort(a, b) > 0, '手动选中应排在最前');

  // 2) 战时分层显示：远景轻量胶囊，近景/选中展开详情
  const far = warDisplayProfile(2.6, 'political', false);
  assert.equal(far.battleStyle, 'compact');
  assert.equal(far.armyLabelStyle, 'pill');
  assert.equal(far.showMinorPlotsInWar, false);

  const veryFar = warDisplayProfile(1.8, 'political', false);
  assert.equal(veryFar.armyLabelStyle, 'none');

  const close = warDisplayProfile(5.2, 'political', false);
  assert.equal(close.battleStyle, 'full');
  assert.equal(close.armyLabelStyle, 'full');
  assert.equal(close.showMinorPlotsInWar, true);

  const selected = warDisplayProfile(2.4, 'political', true);
  assert.equal(selected.battleStyle, 'full');
  assert.equal(selected.armyLabelStyle, 'full');

  const warMode = warDisplayProfile(3.6, 'war', false);
  assert.equal(warMode.armyLabelStyle, 'full');
  assert.equal(warMode.showMinorPlotsInWar, true);

  // 3) 城市概览中的忠诚构成折叠卡同样带稳定 data-acc
  const viewsSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/views.js'), 'utf8');
  assert.ok(viewsSrc.includes('data-acc="city-loyalty-'), '忠诚构成折叠卡应具备稳定 data-acc 键');
});

test('君主/城主/将军/族长声望（p.prestige）随在位与功绩真实累积，不再恒为 0', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 2, years: 12 });
  const k = w.kingdoms.find((x) => x.alive && x.rulerId);
  assert.ok(k);
  const king = w.getPerson(k.rulerId);
  assert.ok(king && king.alive);
  assert.ok((king.prestige || 0) > 50, `在位君主应已累积可观声望（当前 ${king.prestige}）`);
  const cap = w.getCity(k.capitalCityId);
  const lord = cap?.lordId ? w.getPerson(cap.lordId) : null;
  assert.ok(lord && (lord.prestige || 0) > 20, `在任城主应已累积声望（当前 ${lord?.prestige}）`);

  const before = king.prestige;
  updatePersonPrestige(w);
  assert.ok(king.prestige > before, '月度结算应持续提升在位君主声望');
  assert.equal(addPersonPrestige(king, -999999), 0, '声望折损下限为 0');
});
