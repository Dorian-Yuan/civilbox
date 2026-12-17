// 城市 AI：边界扩张、原版式殖民建城与迁徙、忠诚度
import { STAGE_DEFS } from '../data/stages.js';
import { claimTile, foundCity, citiesOfKingdom } from '../entities/city.js';
import { assignLord, chooseLord, ensureCityLord } from './succession.js';
import { isAtWar } from './war.js';
import { findPath } from '../world/pathfinding.js';
import { isWalkableAt, forNeighbors4, forNeighbors8 } from '../world/map_ops.js';
import { logEvent } from './events.js';
import { clamp } from '../core/util.js';
import { cityBuildingEffects } from './economy.js';
import { computeGoodCitySites, findColonySiteForCity, areOnSameLandmass } from './city_sites.js';

const MAX_CITIES = { tribe: 2, city: 3, kingdom: 5, empire: 8 };

export function maxCitiesFor(kingdom) {
  return MAX_CITIES[kingdom.stage] || 2;
}

/** 月度边界扩张 */
export function updateCityTerritory(world) {
  const map = world.map;
  const expansionLaw = world.raceLaws?.expansion ?? 1;
  for (const city of world.cities) {
    if (!city.alive) continue;
    const pop = city.pop || 0;
    if (pop < 8) continue;
    const k = world.getKingdom(city.kingdomId);
    if (!k || !k.alive) continue;
    // 参考 WorldBox 的区域扩张：领土目标随人口与建筑规模增长，受邻近城市自然限制
    const target = clamp(Math.round(44 + Math.sqrt(pop) * 4.4 + Math.min(16, city.buildings.length * 0.8)), 52, 176);
    if (city.tiles.length >= target) continue;
    const rate = clamp(0.32 + pop / 430, 0.32, 1.7) * expansionLaw * (city.ai?.expansionBias || 1) * (city.tiles.length < target * 0.55 ? 1.85 : 1);
    city._claimAccum = (city._claimAccum || 0) + rate;
    let claims = Math.min(2, Math.floor(city._claimAccum));
    if (claims <= 0) continue;
    city._claimAccum -= claims;
    const cx = city.center % map.width;
    const cy = Math.floor(city.center / map.width);
    for (let step = 0; step < claims && city.tiles.length < target; step++) {
      const cand = new Map();
      for (const i of city.tiles) {
        forNeighbors4(map, i, (j) => {
          if (map.owner[j] !== -1 || cand.has(j)) return;
          if (!isWalkableAt(map, j)) return;
          const x = j % map.width;
          const y = Math.floor(j / map.width);
          const dist = Math.hypot(x - cx, y - cy);
          if (dist > 22) return;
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
        if (city.tiles.length >= target * 0.65) break;
        let donorPick = null;
        for (const i of city.tiles) {
          forNeighbors4(map, i, (j) => {
            const o = map.owner[j];
            if (o === -1 || o === city.id) return;
            const oc = world.getCity(o);
            if (!oc || !oc.alive || oc.kingdomId !== city.kingdomId) return;
            if (oc.tiles.length < 56 || oc.tiles.length < city.tiles.length + 24) return;
            if (!donorPick || oc.tiles.length > donorPick.score) donorPick = { score: oc.tiles.length, tile: j };
          });
        }
        if (!donorPick) break;
        claimTile(world, city, donorPick.tile, { steal: true });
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

/** 月度城市忠诚度：受民心、距都城远近、皇族氏族、城主野心、新征服与战乱影响 */
export function updateCityLoyalty(world) {
  for (const city of world.cities) {
    if (!city.alive) continue;
    const k = world.getKingdom(city.kingdomId);
    if (!k || !k.alive) continue;
    const cap = world.getCity(k.capitalCityId);
    const lord = city.lordId ? world.getPerson(city.lordId) : null;
    const sameClan = !!(lord?.clanId && k.royalClanId && lord.clanId === k.royalClanId);
    let loyalty = 55 + ((city.morale ?? 55) - 55) * 0.45 + ((k.stability ?? 55) - 55) * 0.3 + (sameClan ? 18 : -4);
    if (cap && city.id !== cap.id) {
      const dist = Math.hypot((city.center % world.map.width) - (cap.center % world.map.width), Math.floor(city.center / world.map.width) - Math.floor(cap.center / world.map.width));
      loyalty -= Math.min(18, dist * 0.55);
    } else {
      loyalty += 15;
    }
    if (lord) loyalty -= Math.max(0, lord.attr.ye - 50) * 0.45;
    else loyalty -= 6;
    const owners = city.history?.owners || [];
    if (owners.length > 1) {
      const yearsSince = world.year - owners[owners.length - 1].fromYear;
      if (yearsSince < 8) loyalty -= (8 - yearsSince) * 2;
    }
    const wars = world.wars.filter((w) => w.active && (w.attackers.includes(k.id) || w.defenders.includes(k.id))).length;
    loyalty -= wars * 6;
    if (city.foodShortage > 0) loyalty -= 10;
    city.loyalty = clamp(Math.round(loyalty), 0, 100);
  }
}

// ---------------- 原版式建城与迁徙 ----------------

export function cityHousingTotal(city) {
  return Math.floor(cityBuildingEffects(city).housing || 0);
}

/**
 * 原版 City.needSettlers：立城不足 5 年，或人口不足 22 且不是「屋多无人」的畸形空城，便需要移民迁入。
 */
export function cityNeedsSettlers(world, city) {
  if (!city || !city.alive) return false;
  const age = world.year - (city.foundedYear ?? world.year);
  if (age < 5) return true;
  const pop = city.pop || 0;
  if (pop >= 22) return false;
  const housing = cityHousingTotal(city);
  const houses = city.buildings.filter((b) => b.type === 'house').length;
  const houseLimit = Math.max(3, Math.floor((city.tiles?.length || 0) / 24));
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

  // 2) 新建城市：受国家城数上限与原版选址规则约束
  if (citiesOfKingdom(world, kingdom).length >= maxCitiesFor(kingdom)) return null;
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
