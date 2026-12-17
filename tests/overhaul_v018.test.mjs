import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTestWorld } from './helpers.mjs';
import { APP_VERSION } from '../src/core/version.js';
import {
  chooseLord, chooseGeneralForCity, assignLord, assignGeneral, vacateLordOffice, vacateGeneralOffice,
} from '../src/sim/succession.js';
import { startRebellion, pickRebelRulerFromScope } from '../src/sim/plots.js';
import { foundClan, addToClan } from '../src/entities/clan.js';
import { createPerson } from '../src/entities/person.js';
import { foundCity, cityAddBuilding, claimTile, releaseTile, reconcileCityBuildings } from '../src/entities/city.js';
import { cityHousingTotal, cityBuildingEffects } from '../src/sim/economy.js';
import { abandonDisconnectedCityTiles } from '../src/sim/border_war.js';
import { addUnitToArmy, ensureGarrison } from '../src/sim/armies.js';
import { RESEARCH_SPEED_MULTIPLIER, theoreticalMaxMonthlyResearch, techPointsForKingdom } from '../src/sim/research.js';
import { totalTechCost } from '../src/data/techs.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('v0.18+ 版本号与 package.json / sw.js 同步维护', () => {
  const [maj, min] = APP_VERSION.split('.').map(Number);
  assert.ok(maj > 0 || min >= 18, `预期 >= 0.18，实际 ${APP_VERSION}`);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.version, APP_VERSION);
  const sw = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
  assert.ok(sw.includes(`civilbox-v${APP_VERSION}-`), 'sw.js CACHE 应同步版本号');
});

test('城主与将军选任完全复刻 WorldBox CityBehCheckLeader：全境皇族（含守军，按年长）→ 其余家族 → 本城平民', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 2, years: 20 });
  const k = w.kingdoms.find((x) => x.alive && x.royalClanId && x.cities.length >= 1);
  assert.ok(k);
  const cap = w.getCity(k.capitalCityId);
  const royalClan = w.getClan(k.royalClanId);
  assert.ok(cap && royalClan);

  // 为该国建一座无城主/无将军的新城，隔离旧城中的皇族成员后精确测试三级顺位
  let colCenter = -1;
  for (let i = 0; i < w.map.owner.length; i++) {
    if (w.map.owner[i] === -1 && (w.map.main[i] === 4 || w.map.main[i] === 5)) { colCenter = i; break; }
  }
  assert.ok(colCenter >= 0);
  const sub = foundCity(w, { kingdom: k, center: colCenter, radius: 1, isColony: true });

  // 把现有所有非君主家族成员先置为不可选（未成年），并给皇族留出名额，便于精准验证三级顺位
  for (const p of w.people) {
    if (p.alive && p.kingdomId === k.id && p.clanId && p.id !== k.rulerId && p.role !== 'lord' && p.role !== 'general') {
      p.age = 10;
    }
  }
  royalClan.members = royalClan.members.slice(0, 2);

  // 在都城构造两名皇族成员（其中更年长者甚至在守军服役），另在新城构造一名属性满分的普通平民与一名其他家族显赫者
  const youngRoyal = createPerson(w, { city: cap, ageYears: 24, attr: { wu: 50, zhi: 50, zheng: 50, mei: 50, ye: 50, jian: 50 }, talents: [] });
  assert.equal(addToClan(w, royalClan, youngRoyal, { silent: true }), true);
  const elderRoyalSoldier = createPerson(w, { city: cap, ageYears: 45, attr: { wu: 40, zhi: 40, zheng: 40, mei: 40, ye: 40, jian: 40 }, talents: [] });
  assert.equal(addToClan(w, royalClan, elderRoyalSoldier, { silent: true }), true);
  const gCap = ensureGarrison(w, cap);
  addUnitToArmy(w, gCap, elderRoyalSoldier, false); // 在守军服役的皇族仍应优先获任

  const nobleSeed = createPerson(w, { city: cap, ageYears: 52, attr: { wu: 70, zhi: 70, zheng: 70, mei: 70, ye: 50, jian: 70 }, talents: [] });
  const otherClan = foundClan(w, nobleSeed, cap, { silent: true });
  assert.ok(otherClan && otherClan.id !== royalClan.id);

  const superCommoner = createPerson(w, { city: sub, ageYears: 30, attr: { wu: 99, zhi: 99, zheng: 99, mei: 99, ye: 50, jian: 99 }, talents: [] });

  // 1) 城主与将军均优先选出最年长皇族（即使其在守军服役、不在本城，且属性低于平民）
  assert.equal(chooseLord(w, sub)?.id, elderRoyalSoldier.id, '城主应优先选全境最年长皇族（含守军中皇族）');
  assert.equal(chooseGeneralForCity(w, sub)?.id, elderRoyalSoldier.id, '将军选任应与城主一致，优先选全境最年长皇族');
  assert.equal(assignLord(w, sub, elderRoyalSoldier, { silent: true }), true);
  assert.equal(elderRoyalSoldier.armyId, null, '从守军提拔为城主后应自动脱离守军');
  assert.equal(chooseGeneralForCity(w, sub)?.id, youngRoyal.id, '皇族尚有余员时，将军继续优先选皇族');
  assert.equal(assignGeneral(w, sub, youngRoyal, { silent: true }), true);

  // 2) 全境皇族均已有官职后，次选全境其他家族成员（仍优先于本城满分平民）
  vacateLordOffice(w, sub, { demote: false });
  elderRoyalSoldier.role = 'king'; // 模拟皇族全部在位不可选
  const secondLord = chooseLord(w, sub);
  assert.equal(secondLord?.id, nobleSeed.id, '皇族用尽后应优先选本国其他家族成员，而非提拔平民');

  // 3) 连其他家族成员也无可用时，才回退到本城平民（满分平民脱颖而出）
  nobleSeed.age = 10;
  const fallbackLord = chooseLord(w, sub);
  assert.equal(fallbackLord?.id, superCommoner.id, '全境无可用家族成员时才从本城平民择贤');
  assert.equal(chooseGeneralForCity(w, sub)?.id, superCommoner.id, '将军兜底同样按原版从本城平民择贤');
});

test('谋反独立时优先推举谋反范围内已有的显赫人物为新王，不拉旧都人也不从零提拔路人', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 2, years: 20 });
  const oldK = w.kingdoms.find((x) => x.alive && x.cities.length >= 1);
  assert.ok(oldK);
  const oldCap = w.getCity(oldK.capitalCityId);

  let colCenter = -1;
  for (let i = 0; i < w.map.owner.length; i++) {
    if (w.map.owner[i] === -1 && (w.map.main[i] === 4 || w.map.main[i] === 5)) { colCenter = i; break; }
  }
  assert.ok(colCenter >= 0);
  const rebelCity = foundCity(w, { kingdom: oldK, center: colCenter, radius: 2, isColony: true });
  rebelCity.lordId = null; // 模拟主城城主刚空缺的场景

  // 构造一名城内已有显赫人物（将军/名士）与若干普通高属性路人
  const localGen = createPerson(w, { city: rebelCity, ageYears: 34, role: 'general', notable: true, attr: { wu: 68, zhi: 60, zheng: 62, mei: 65, ye: 70, jian: 66 }, talents: [] });
  localGen.prestige = 120;
  rebelCity.generalId = localGen.id;
  const localClan = foundClan(w, localGen, rebelCity, { silent: true });

  // 放几个普通路人（哪怕某单项更高，也不是显赫人物）
  for (let i = 0; i < 6; i++) {
    createPerson(w, { city: rebelCity, ageYears: 30, notable: false, attr: { wu: 80, zhi: 80, zheng: 80, mei: 80, ye: 50, jian: 80 }, talents: [] });
  }
  // 在旧都放一名高声望皇族（不在谋反范围内）
  const oldCapElite = createPerson(w, { city: oldCap, ageYears: 50, notable: true, attr: { wu: 95, zhi: 95, zheng: 95, mei: 95, ye: 50, jian: 95 }, talents: [] });
  oldCapElite.prestige = 999;

  const picked = pickRebelRulerFromScope(w, [rebelCity], oldK, { initCityId: rebelCity.id });
  assert.equal(picked?.id, localGen.id, '谋反立王应优先从谋反范围内已有显赫人物（将军/名士）推举');
  assert.notEqual(picked?.id, oldCapElite.id, '不得跨越谋反范围去旧都拉人当叛军国王');

  const res = startRebellion(w, rebelCity, {});
  assert.ok(res && res.kingdom);
  assert.equal(res.kingdom.rulerId, localGen.id, '独立新国君主应为当地既有显赫人物');
  assert.equal(res.kingdom.royalClanId, localClan.id, '新王应沿用原有显赫家族作为新朝皇族');
});

test('领土倾轧建筑自动脱籍取消住房上限，且不连续领土按原版 CityZoneAbandon 自动丢弃', () => {
  const w = makeTestWorld({ seed: 55, width: 128, height: 192, bands: 2, years: 8 });
  const ks = w.kingdoms.filter((x) => x.alive);
  assert.ok(ks.length >= 2);
  const [kA, kB] = ks;
  const cityA = w.getCity(kA.capitalCityId);
  const cityB = w.getCity(kB.capitalCityId);
  const map = w.map;
  const W = map.width;
  const bx = cityB.center % W;
  const by = Math.floor(cityB.center / W);

  // 给 B 城在全图寻一处与主城完全断开的两格相邻平地作为孤立飞地
  const touchesB = (tx, ty, skip = []) => {
    for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const ni = (ty + oy) * W + (tx + ox);
      if (map.owner[ni] === cityB.id && !skip.includes(ni)) return true;
    }
    return false;
  };
  const enclaveTiles = [];
  for (let ty = 3; ty < map.height - 3 && enclaveTiles.length < 2; ty++) {
    for (let tx = 3; tx < W - 3 && enclaveTiles.length < 2; tx++) {
      const t1 = ty * W + tx;
      const t2 = ty * W + (tx + 1);
      if (map.owner[t1] !== -1 || map.owner[t2] !== -1) continue;
      if ((map.main[t1] !== 4 && map.main[t1] !== 5) || (map.main[t2] !== 4 && map.main[t2] !== 5)) continue;
      if (Math.hypot(tx - bx, ty - by) < 7) continue;
      if (touchesB(tx, ty) || touchesB(tx + 1, ty)) continue;
      claimTile(w, cityB, t1);
      claimTile(w, cityB, t2);
      enclaveTiles.push(t1, t2);
    }
  }
  assert.ok(enclaveTiles.length >= 2, `应成功构造孤立飞地（实际 ${enclaveTiles.length} 格）`);

  const houseBefore = cityHousingTotal(cityB, kB, w);
  const enclaveHouseTile = enclaveTiles[0];
  const enclaveHouse = cityAddBuilding(w, cityB, 'house', 3, enclaveHouseTile);
  assert.ok(enclaveHouse, '应在飞地上建成 3 级民居');
  const houseWithEnclave = cityHousingTotal(cityB, kB, w);
  assert.ok(houseWithEnclave > houseBefore, '飞地民居在丢弃前应提升住房上限');

  // 1) 直接被敌城夺走某含建筑地块时，建筑自动脱籍且住房上限即刻回落
  const extraTile = enclaveTiles[1];
  const stolenHouse = cityAddBuilding(w, cityB, 'house', 2, extraTile);
  const houseWithBoth = cityHousingTotal(cityB, kB, w);
  assert.ok(houseWithBoth > houseWithEnclave);
  assert.equal(claimTile(w, cityA, extraTile, { steal: true }), true);
  assert.equal(cityB.buildings.some((b) => b.id === stolenHouse.id), false, '地块被他城夺走后，原建筑应立即从原城脱籍');
  assert.equal(cityHousingTotal(cityB, kB, w), houseWithEnclave, '失去地块上的民居后，住房上限应立即自动取消');

  // 2) 运行原版 CityZoneAbandon：剩余飞地因与城心不连续而被自动丢弃，其上民居一并脱籍
  const res = abandonDisconnectedCityTiles(w, cityB);
  assert.ok(res.droppedTiles >= 1, '不连续飞地地块应被自动丢弃');
  assert.ok(res.droppedBuildings >= 1, '飞地上的建筑应随飞地丢弃自动脱籍');
  assert.equal(map.owner[enclaveHouseTile], -1, '被丢弃飞地格应归还无主');
  assert.equal(cityB.buildings.some((b) => b.id === enclaveHouse.id), false, '飞地民居不得再属于本城');
  assert.equal(cityHousingTotal(cityB, kB, w), houseBefore, '丢弃飞地后，原飞地民居提供的住房人口提升应完全取消');
  assert.equal(map.owner[cityB.center], cityB.id, '主城城心与连续主片区保持完好');
  assert.equal(reconcileCityBuildings(w, cityB), 0, '清理后城内不应残留任何越界建筑');
});

test('科技进步速度为原基线的 3 倍', () => {
  assert.equal(RESEARCH_SPEED_MULTIPLIER, 3);
  const fastestYears = totalTechCost() / theoreticalMaxMonthlyResearch() / 12;
  assert.ok(fastestYears >= 620 && fastestYears <= 730, `3 倍速下理论最快研完全树应约 660 年，实际 ${fastestYears.toFixed(0)} 年`);

  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 2, years: 5 });
  const k = w.kingdoms.find((x) => x.alive);
  const pts = techPointsForKingdom(w, k);
  assert.ok(pts >= 1.5, `初期单城国家在 3 倍速下月研究点应显著提高，实际 ${pts.toFixed(2)}`);
});
