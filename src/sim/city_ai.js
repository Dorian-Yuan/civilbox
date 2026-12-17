// 城市 AI：边界扩张、原版式殖民建城与迁徙、忠诚度
import { STAGE_DEFS } from '../data/stages.js';
import { claimTile, foundCity, citiesOfKingdom } from '../entities/city.js';
import { assignLord, chooseLord, ensureCityLord } from './succession.js';
import { isAtWar } from './war.js';
import { findPath } from '../world/pathfinding.js';
import { isWalkableAt, forNeighbors4, forNeighbors8 } from '../world/map_ops.js';
import { logEvent } from './events.js';
import { clamp } from '../core/util.js';
import { cityBuildingEffects, kingdomTechEffects, cityHousingTotal, cityMaxHouses, cityZoneRange, maxCitiesFor, kingCityLimitBonus } from './economy.js';
import { computeGoodCitySites, findColonySiteForCity, areOnSameLandmass } from './city_sites.js';
import { updateCityLoyalty, calculateCityLoyalty } from './loyalty.js';
import { isInCityCore, abandonDisconnectedCityTiles } from './border_war.js';

export { cityHousingTotal, cityMaxHouses, cityZoneRange, maxCitiesFor, kingCityLimitBonus, updateCityLoyalty, calculateCityLoyalty, abandonDisconnectedCityTiles };

/**
 * 月度边界扩张（完全复刻 WorldBox CityBehBorderGrowth + CityZoneGrowth）：
 * 不再设置人为小面积封顶，只受城疆半径 zoneRange（基础 7 + 石工/律法/郡县制 + 瞭望塔/神庙 + 城主政务）
 * 与邻城/海洋阻隔约束，科技与建筑解锁后边界会持续向外推进直至填满城疆半径。
 */
export function updateCityTerritory(world) {
  const map = world.map;
  const expansionLaw = world.raceLaws?.expansion ?? 1;
  for (const city of world.cities) {
    if (!city.alive) continue;
    // 月度按原版 CityZoneAbandon 自动清理不连续领土与游离建筑
    abandonDisconnectedCityTiles(world, city);
    const pop = city.pop || 0;
    if (pop < 6) continue;
    const k = world.getKingdom(city.kingdomId);
    if (!k || !k.alive) continue;
    const zoneRange = cityZoneRange(world, city, k);
    // 原版 CityZoneGrowth 以 zoneRange 为几何半径（无人工格子数截断），满科技+瞭望塔+神庙+政务可达 16~20 格半径
    const maxRadius = clamp(Math.round(zoneRange * 1.15), 8, 22);
    // 复刻 CityBehBorderGrowth 增速：初期快（每城 2~3 格/月），城疆变大后平缓扩张（仍持续外推）
    const rate = clamp(2.6 - city.tiles.length / 220, 0.85, 2.8) * expansionLaw * (city.ai?.expansionBias || 1);
    city._claimAccum = (city._claimAccum || 0) + rate;
    let claims = Math.min(3, Math.floor(city._claimAccum));
    if (claims <= 0) continue;
    city._claimAccum -= claims;
    const cx = city.center % map.width;
    const cy = Math.floor(city.center / map.width);
    for (let step = 0; step < claims; step++) {
      const cand = new Map();
      for (const i of city.tiles) {
        forNeighbors4(map, i, (j) => {
          if (map.owner[j] !== -1 || cand.has(j)) return;
          if (!isWalkableAt(map, j)) return;
          const x = j % map.width;
          const y = Math.floor(j / map.width);
          const dist = Math.hypot(x - cx, y - cy);
          if (dist > maxRadius) return;
          let ownN = 0;
          forNeighbors8(map, j, (n) => { if (map.owner[n] === city.id) ownN++; });
          const m = map.main[j];
          let sc = ownN * 1.55 - dist * 0.16 + world.rng.next() * 1.0;
          if (m === 4 || m === 5) sc += 2.4;
          else if (m === 3) sc += 0.4;
          else if (m === 6) sc += 0.1;
          cand.set(j, sc);
        });
      }
      if (!cand.size) {
        // 被邻城领土包围：向同国且明显富余的邻城借一块边境之地，避免领土长期畸形偏小
        const idealArea = Math.PI * maxRadius * maxRadius * 0.45;
        if (city.tiles.length >= idealArea) break;
        let donorPick = null;
        for (const i of city.tiles) {
          forNeighbors4(map, i, (j) => {
            const o = map.owner[j];
            if (o === -1 || o === city.id) return;
            const oc = world.getCity(o);
            if (!oc || !oc.alive || oc.kingdomId !== city.kingdomId) return;
            if (isInCityCore(map, j, oc) || map.building[j] !== -1) return;
            if (oc.tiles.length < 72 || oc.tiles.length < city.tiles.length + 32) return;
            if (!donorPick || oc.tiles.length > donorPick.score) donorPick = { score: oc.tiles.length, tile: j };
          });
        }
        if (!donorPick) break;
        const donorCity = world.getCity(map.owner[donorPick.tile]);
        claimTile(world, city, donorPick.tile, { steal: true });
        if (donorCity && donorCity.alive) abandonDisconnectedCityTiles(world, donorCity);
        continue;
      }
      let best = -1;
      let bestScore = -Infinity;
      for (const [j, sc] of cand) {
        if (sc > bestScore) { bestScore = sc; best = j; }
      }
      if (best < 0) break;
      claimTile(world, city, best);
    }
    city.territoryCount = city.tiles.length;
    city.history.tilePeak = Math.max(city.history.tilePeak || 0, city.tiles.length);
  }
}

// 忠诚度计算已完整迁至 src/sim/loyalty.js（复刻原版 LoyaltyLibrary + LoyaltyCalculator），此处统一导出 updateCityLoyalty / calculateCityLoyalty。

// ---------------- 原版式建城与迁徙 ----------------

/**
 * 原版 City.needSettlers：立城不足 5 年，或人口不足 22 且不是「屋多无人」的畸形空城，便需要移民迁入。
 */
export function cityNeedsSettlers(world, city) {
  if (!city || !city.alive) return false;
  const age = world.year - (city.foundedYear ?? world.year);
  if (age < 5) return true;
  const pop = city.pop || 0;
  if (pop >= 22) return false;
  const k = world.getKingdom(city.kingdomId);
  const housing = cityHousingTotal(city, k, world);
  const houses = city.buildings.filter((b) => b.type === 'house').length;
  const houseLimit = cityMaxHouses(city);
  if (pop < 22 && housing <= pop && age > 10 && houses >= houseLimit && houses > 2) return false;
  return true;
}

/** 城市能否派出移民/殖民队：原版要求无战事、人口 > 30、立城 >= 5 年（needSettlers 为假），且不是被围困状态 */
function canSendSettlers(world, city, kingdom) {
  if (!kingdom || !kingdom.alive) return false;
  if (isAtWar(world, kingdom.id)) return false;
  if ((world.year - (city.foundedYear ?? world.year)) < 5) return false;
  if ((city.pop || 0) <= 30) return false;
  if (city.captureTicks > 0 || city.beingCapturedBy) return false;
  return true;
}

function canReachSettlement(world, fromCity, toCity, kingdom) {
  if (areOnSameLandmass(world, fromCity.center, toCity.center)) return true;
  if (!(kingdom.techs || []).includes('sailing')) return false;
  const path = findPath(world.map, fromCity.center, toCity.center, { allowSea: true, maxCost: 140, maxExpand: 12000 });
  return !!path;
}

function pickSettlers(world, city, count) {
  if (count <= 0) return [];
  const pool = [];
  for (const p of world.people) {
    if (!p.alive || p.cityId !== city.id) continue;
    if (p.age < 16 || p.age > 60) continue;
    if (p.armyId) continue;
    if (['king', 'lord', 'heir', 'general', 'soldier'].includes(p.role)) continue;
    pool.push(p);
  }
  world.rng.shuffle(pool);
  return pool.slice(0, Math.min(count, pool.length));
}

function moveSettlers(world, movers, targetCity) {
  for (const p of movers) {
    const old = p.cityId ? world.getCity(p.cityId) : null;
    if (old && old.alive && old.id !== targetCity.id) old.pop = Math.max(0, (old.pop || 1) - 1);
    p.cityId = targetCity.id;
    p.kingdomId = targetCity.kingdomId;
    if (old?.id !== targetCity.id) targetCity.pop = (targetCity.pop || 0) + 1;
  }
}

/**
 * 月度殖民/迁徙尝试（对应 CityBehCheckSettleTarget + CityBehCheckCitizenTasks 的 settler 逻辑）。
 * 返回 { migrated?, target, count } 或 { founded, city, count } 或 null。
 */
export function tryColonize(world, city, sites = null) {
  const kingdom = world.getKingdom(city.kingdomId);
  if (!kingdom || !kingdom.alive) return null;
  if (!canSendSettlers(world, city, kingdom)) return null;

  // 1) 同国缺人城市优先迁入（原版 findCityForMigration）：每批最多 7 名成年移民
  const liveCities = citiesOfKingdom(world, kingdom).filter((c) => c.id !== city.id);
  const needy = liveCities.filter((c) => cityNeedsSettlers(world, c) && canReachSettlement(world, city, c, kingdom));
  if (needy.length) {
    const target = world.rng.pick(needy);
    const maxSend = Math.min(7, Math.max(0, (city.pop || 0) - 22));
    if (maxSend > 0) {
      const movers = pickSettlers(world, city, maxSend);
      if (movers.length) {
        moveSettlers(world, movers, target);
        target.settleCooldown = (target.settleCooldown || 0);
        city.settleCooldown = world.rng.int(2, 5);
        ensureCityLord(world, target);
        return { migrated: true, target, count: movers.length };
      }
    }
  }

  // 2) 新建城市：受当前国王掌控城数上限与原版选址规则约束
  if (citiesOfKingdom(world, kingdom).length >= maxCitiesFor(kingdom, world)) return null;
  const site = findColonySiteForCity(world, city, sites, kingdom);
  if (!site) return null;
  const movers = pickSettlers(world, city, 7);
  if (!movers.length) return null;
  const founder = movers.find((p) => p.age >= 18 && p.age <= 58) || movers[0];
  const newCity = foundCity(world, {
    kingdom,
    center: site.center,
    founderName: founder.name,
    radius: 2,
    isColony: true,
  });
  // 携带少量物资（不超过母城 15~20% 且设上限，保证新城开垦农田前不断粮）
  const carry = (key, ratio, cap) => {
    const amount = Math.min(cap, Math.floor((city.resources[key] || 0) * ratio));
    if (amount > 0) {
      city.resources[key] = Math.max(0, (city.resources[key] || 0) - amount);
      newCity.resources[key] = (newCity.resources[key] || 0) + amount;
    }
  };
  carry('food', 0.18, 60);
  carry('wood', 0.2, 30);
  carry('stone', 0.1, 20);
  moveSettlers(world, movers, newCity);

  // 新城安顿期（原版 settlerTargetTimer 100~400 世界时 ≈ 20~80 月，取较紧凑的 10~24 月）
  newCity.settleCooldown = world.rng.int(10, 24);
  // 原版 CityBehCheckLeader：城中至少 3 人方可立城主，优先皇族，无皇族才提拔平民开族
  let lord = null;
  if ((newCity.pop || 0) >= 3) {
    const cand = chooseLord(world, newCity);
    if (cand) {
      assignLord(world, newCity, cand, { silent: true });
      lord = cand;
    }
  }
  logEvent(world, {
    type: 'founding',
    title: '殖民建城',
    text: `${founder.name}率${movers.length}户自${city.name}迁于${newCity.name}，筑城拓土，仍奉${kingdom.name}。`,
    refs: { cityId: newCity.id, kingdomId: kingdom.id, personId: founder.id },
    importance: 1,
  });
  if (kingdom.reign) kingdom.reign.coloniesFounded = (kingdom.reign.coloniesFounded || 0) + 1;
  return { founded: true, city: newCity, lord, count: movers.length };
}

export function updateCityAI(world) {
  let sites = computeGoodCitySites(world);
  for (const city of world.cities.slice()) {
    if (!city.alive) continue;
    if (city.settleCooldown == null) city.settleCooldown = world.rng.int(0, 6);
    if (city.settleCooldown > 0) {
      city.settleCooldown--;
      continue;
    }
    const res = tryColonize(world, city, sites);
    if (res?.founded) {
      sites = computeGoodCitySites(world);
    }
  }
}
