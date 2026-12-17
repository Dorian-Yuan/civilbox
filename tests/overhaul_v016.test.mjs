import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTestWorld } from './helpers.mjs';
import { advanceDays } from '../src/sim/simulation.js';
import { cityAddBuilding, claimTile } from '../src/entities/city.js';
import { updateCityTerritory } from '../src/sim/city_ai.js';
import { updateWartimeBorderPush, stepArmyBorderPush, MIN_ENEMY_CORE_TILES, isTileStealable } from '../src/sim/border_war.js';
import { declareWar } from '../src/sim/war.js';
import { createPerson } from '../src/entities/person.js';
import { addUnitToArmy, ensureGarrison } from '../src/sim/armies.js';
import { forNeighbors4 } from '../src/world/map_ops.js';
import { APP_VERSION } from '../src/core/version.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('v0.16+ 版本号与 package.json / sw.js 同步维护', () => {
  const [maj, min] = APP_VERSION.split('.').map(Number);
  assert.ok(maj > 0 || min >= 16, `版本应 >= 0.16，实际 ${APP_VERSION}`);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.version, APP_VERSION);
  const sw = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
  assert.ok(sw.includes(`civilbox-v${APP_VERSION}-`), 'sw.js CACHE 应同步版本号');
});

test('城邦建筑分区铺展：民居/农庄/瞭望塔分散布设于全城街区，不再挤在城心一团', () => {
  const w = makeTestWorld({ seed: 55, width: 128, height: 192, bands: 1, years: 0 });
  advanceDays(w, 30);
  const k = w.kingdoms.find((x) => x.alive);
  const city = w.getCity(k.capitalCityId);
  k.techs = ['masonry', 'law_code'];
  city.pop = 50;
  for (let m = 0; m < 100; m++) updateCityTerritory(w);
  assert.ok(city.tiles.length >= 160, `测试城应有充裕领土（当前 ${city.tiles.length}）`);

  const cx = city.center % w.width;
  const cy = Math.floor(city.center / w.width);
  const maxDist = Math.max(...city.tiles.map((t) => Math.hypot((t % w.width) - cx, Math.floor(t / w.width) - cy)));

  // 建造 10 座民居、4 座农庄、2 座瞭望塔、2 座市政建筑
  const addedHouses = [];
  for (let i = 0; i < 10; i++) {
    const b = cityAddBuilding(w, city, 'house', 1);
    if (b) addedHouses.push(b);
  }
  const addedFarms = [];
  for (let i = 0; i < 4; i++) {
    const b = cityAddBuilding(w, city, 'farm', 1);
    if (b) addedFarms.push(b);
  }
  const addedTowers = [];
  for (let i = 0; i < 2; i++) {
    const b = cityAddBuilding(w, city, 'watchtower', 1);
    if (b) addedTowers.push(b);
  }

  assert.equal(addedHouses.length, 10);
  assert.equal(addedFarms.length, 4);
  assert.equal(addedTowers.length, 2);

  // 1) 民居平均距城心应明显大于旧版贴心堆叠（旧版 10 座民居平均仅 ~1.6 格），且覆盖多个象限
  const houseDists = addedHouses.map((b) => Math.hypot(b.x - cx, b.y - cy));
  const avgHouseDist = houseDists.reduce((s, v) => s + v, 0) / houseDists.length;
  assert.ok(avgHouseDist >= 3.2, `民居应分散至街区（当前均距城心 ${avgHouseDist.toFixed(2)} 格）`);
  const quadrants = new Set(addedHouses.map((b) => `${b.x >= cx ? 1 : 0}${b.y >= cy ? 1 : 0}`));
  assert.ok(quadrants.size >= 3, `民居应分布于城内至少 3 个象限（当前 ${quadrants.size}）`);

  // 2) 农庄主要落在外围开阔地带（均距城心 > 民居均距）
  const avgFarmDist = addedFarms.reduce((s, b) => s + Math.hypot(b.x - cx, b.y - cy), 0) / addedFarms.length;
  assert.ok(avgFarmDist >= Math.max(4.0, maxDist * 0.42), `农庄应优先落于外围农田区（均距 ${avgFarmDist.toFixed(2)} / 城径 ${maxDist.toFixed(1)}）`);

  // 3) 瞭望塔布防于外环边境，且两塔拉开纵深间隔
  const avgTowerDist = addedTowers.reduce((s, b) => s + Math.hypot(b.x - cx, b.y - cy), 0) / addedTowers.length;
  const towerGap = Math.hypot(addedTowers[0].x - addedTowers[1].x, addedTowers[0].y - addedTowers[1].y);
  assert.ok(avgTowerDist >= maxDist * 0.55, `瞭望塔应建在城疆外围（均距 ${avgTowerDist.toFixed(2)} / 城径 ${maxDist.toFixed(1)}）`);
  assert.ok(towerGap >= 4.0, `多座瞭望塔应拉开防线间隔（当前间距 ${towerGap.toFixed(2)}）`);
});

test('两国交战时领土互相倾轧（边境推拉 + 大军踏境），且保护敌城城心与建筑不被绕过抹除', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 35 });
  // 找到一对领土直接接壤的异国城市（若该种子暂未接壤则让两邻国先扩张至接壤）
  const findEnemyBorderPair = () => {
    const map = w.map;
    for (const cA of w.cities) {
      if (!cA.alive) continue;
      for (const ti of cA.tiles) {
        let hit = null;
        forNeighbors4(map, ti, (j) => {
          if (hit) return;
          const oid = map.owner[j];
          if (oid === -1 || oid === cA.id) return;
          const cB = w.getCity(oid);
          if (cB && cB.alive && cB.kingdomId !== cA.kingdomId) hit = [cA, cB, j];
        });
        if (hit) return hit;
      }
    }
    return null;
  };
  let pair = findEnemyBorderPair();
  for (let m = 0; m < 60 && !pair; m++) {
    updateCityTerritory(w);
    pair = findEnemyBorderPair();
  }
  assert.ok(pair, '应存在领土直接接壤的两个异国城市');
  const [cityA, cityB, borderTileInB] = pair;
  const kA = w.getKingdom(cityA.kingdomId);
  const kB = w.getKingdom(cityB.kingdomId);

  // 未交战时：边境不倾轧
  assert.equal(updateWartimeBorderPush(w), 0, '和平时期不应互相蚕食敌城领土');

  // 宣战：加强 A 城驻军，确认 A 城在多月交战中持续向 B 城推进疆界
  declareWar(w, kA.id, kB.id, 'conquest', { ignoreTruce: true });
  const gA = ensureGarrison(w, cityA);
  for (let i = 0; i < 24; i++) {
    const p = createPerson(w, { city: cityA, ageYears: 24 });
    addUnitToArmy(w, gA, p, false);
  }
  const tilesA0 = cityA.tiles.length;
  const tilesB0 = cityB.tiles.length;
  let totalStolen = 0;
  for (let m = 0; m < 10; m++) totalStolen += updateWartimeBorderPush(w);
  assert.ok(totalStolen > 0, '交战接壤城市应发生疆界倾轧夺地');
  assert.ok(cityA.tiles.length > tilesA0 || cityB.tiles.length !== tilesB0, '交战双方领土格数应因倾轧发生变化');

  // 强硬保护：敌城城心、现存建筑所在格与核心领土绝不被直接夺走
  assert.equal(w.map.owner[cityB.center], cityB.id, '敌城城心不得被直接蚕食');
  assert.ok(cityB.tiles.length >= MIN_ENEMY_CORE_TILES, '敌城核心领土不得被蚕食至下限以下');
  for (const b of cityB.buildings) {
    assert.equal(w.map.owner[b.tile], cityB.id, '带建筑的敌方地块不得被无战斗直接夺走');
  }

  // 征军踏境推进：在紧邻 A 城边境的 B 城核心外无建筑地块上放置 A 国野战军，执行 stepArmyBorderPush 应立推疆界
  const findStealableBorderPair = () => {
    const map = w.map;
    for (const cA of w.cities) {
      if (!cA.alive) continue;
      for (const ti of cA.tiles) {
        let hit = null;
        forNeighbors4(map, ti, (j) => {
          if (hit) return;
          const oid = map.owner[j];
          if (oid === -1 || oid === cA.id) return;
          const cB = w.getCity(oid);
          if (cB && cB.alive && cB.kingdomId !== cA.kingdomId && isTileStealable(w, j, cB)) hit = [cA, cB, j];
        });
        if (hit) return hit;
      }
    }
    return null;
  };
  const freshPair = findStealableBorderPair();
  if (freshPair) {
    const [fA, fB, targetB] = freshPair;
    {
      const tx = targetB % w.width;
      const ty = Math.floor(targetB / w.width);
      const units = [];
      for (let i = 0; i < 8; i++) {
        const p = createPerson(w, { city: fA, ageYears: 24 });
        units.push({ pid: p.id, isLeader: i === 0 });
      }
      const army = {
        id: w.nextId('army'),
        kingdomId: fA.kingdomId,
        homeCityId: fA.id,
        kind: 'field',
        state: 'marching',
        objective: 'attack',
        x: tx + 0.5,
        y: ty + 0.5,
        units,
        alive: true,
      };
      w.armies.push(army);
      const pushed = stepArmyBorderPush(w);
      assert.ok(pushed >= 1, '野战大军踏过接壤敌境时应向前推进本国疆界');
      assert.equal(w.map.owner[targetB], fA.id);
    }
  }
});
