// 城市 AI：边界扩张、殖民建城
import { STAGE_DEFS } from '../data/stages.js';
import { claimTile, foundCity, citiesOfKingdom } from '../entities/city.js';
import { assignLord, chooseLord } from './succession.js';
import { findPath } from '../world/pathfinding.js';
import { isWalkableAt, forNeighbors4, forNeighbors8 } from '../world/map_ops.js';
import { logEvent } from './events.js';
import { clamp } from '../core/util.js';

const MAX_CITIES = { tribe: 2, city: 3, kingdom: 5, empire: 8 };

export function maxCitiesFor(kingdom) {
  return MAX_CITIES[kingdom.stage] || 2;
}

/** 每月边界扩张 */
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

function cityCenterSet(world) {
  const set = new Set();
  for (const c of world.cities) if (c.alive) set.add(c.center);
  return set;
}

function findColonySite(world, city) {
  const map = world.map;
  const cx = city.center % map.width;
  const cy = Math.floor(city.center / map.width);
  const w = map.width;
  const h = map.height;
  const occupiedCenters = cityCenterSet(world);
  let best = -1;
  let bestScore = -Infinity;
  const minR = 6;
  const maxR = Math.min(18, Math.max(10, Math.sqrt(w * h) * 0.11));
  // 随机采样候选点
  for (let tries = 0; tries < 120; tries++) {
    const ang = world.rng.range(0, Math.PI * 2);
    const r = world.rng.range(minR, maxR);
    const x = Math.round(cx + Math.cos(ang) * r);
    const y = Math.round(cy + Math.sin(ang) * r);
    if (x < 2 || y < 2 || x >= w - 2 || y >= h - 2) continue;
    const i = y * w + x;
    if (map.owner[i] !== -1) continue;
    if (!isWalkableAt(map, i)) continue;
    const m = map.main[i];
    if (m !== 4 && m !== 5) continue;
    let tooClose = false;
    for (const c of occupiedCenters) {
      const ox = c % w;
      const oy = Math.floor(c / w);
      if (Math.hypot(ox - x, oy - y) < 6) { tooClose = true; break; }
    }
    if (tooClose) continue;
    // 周边可建格数量与海岸加分
    let land = 0;
    let freeLand = 0;
    let water = 0;
    let blocked = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) { blocked++; continue; }
        const j = ny * w + nx;
        const mj = map.main[j];
        if (mj === 4 || mj === 5) { land++; if (map.owner[j] === -1) freeLand++; }
        else if (mj <= 2) water++;
        else if (mj === 7) blocked++;
      }
    }
    if (land < 10 || freeLand < 9 || blocked > 12) continue;
    const score = freeLand + Math.min(water, 4) * 0.8 + (map.trees[i] ? 1 : 0) + world.rng.next() * 2;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/** 殖民建城（月内概率触发） */
export function tryColonize(world, city) {
  const kingdom = world.getKingdom(city.kingdomId);
  if (!kingdom || !kingdom.alive) return false;
  if (city.pop < 150) return false;
  const aliveCities = citiesOfKingdom(world, kingdom);
  if (aliveCities.length >= maxCitiesFor(kingdom)) return false;
  // 人口拥挤或足够多时才分出新城
  const housing = 28 + city.buildings.filter((b) => b.type === 'house').reduce((s, b) => s + [0, 14, 26, 46][Math.min(3, b.level)], 0);
  if (city.pop < 190 && city.pop < housing * 0.92) return false;
  if (!world.rng.chance(0.22 * (world.raceLaws?.expansion ?? 1))) return false;
  const site = findColonySite(world, city);
  if (site < 0) return false;
  // 需与母城陆路相连（或有航海可渡海）
  const effHasSea = (kingdom.techs || []).includes('sailing');
  const path = findPath(world.map, city.center, site, { allowSea: effHasSea, maxCost: effHasSea ? 60 : 26, maxExpand: 6000 });
  if (!path) return false;

  // 挑选迁徙居民
  const movers = [];
  const targetCount = Math.min(26, Math.max(16, Math.floor(city.pop * 0.14)));
  for (const p of world.people) {
    if (!p.alive || p.cityId !== city.id) continue;
    if (['king', 'lord', 'heir', 'soldier', 'general'].includes(p.role)) continue;
    if (p.armyId) continue;
    if (p.age < 14 && world.rng.chance(0.55)) continue; // 部分家庭带孩童
    movers.push(p);
    if (movers.length >= targetCount) break;
  }
  if (movers.length < 10) return false;

  const founder = movers.find((p) => p.age >= 18 && p.age <= 58) || movers[0];
  const newCity = foundCity(world, {
    kingdom,
    center: site,
    founderName: founder.name,
    radius: 2,
  });
  // 迁移居民
  for (const p of movers) {
    const old = world.getCity(p.cityId);
    if (old && old.alive) old.pop = Math.max(0, (old.pop || 1) - 1);
    p.cityId = newCity.id;
    p.kingdomId = kingdom.id;
    newCity.pop = (newCity.pop || 0) + 1;
  }
  // 携带部分物资
  newCity.resources.food += Math.min(60, Math.floor((city.resources.food || 0) * 0.2));
  newCity.resources.wood += Math.min(60, Math.floor((city.resources.wood || 0) * 0.25));
  newCity.resources.stone += Math.min(30, Math.floor((city.resources.stone || 0) * 0.2));
  city.resources.food = Math.max(0, (city.resources.food || 0) - Math.min(60, Math.floor((city.resources.food || 0) * 0.2)));
  city.resources.wood = Math.max(0, (city.resources.wood || 0) - Math.min(60, Math.floor((city.resources.wood || 0) * 0.25)));
  city.resources.stone = Math.max(0, (city.resources.stone || 0) - Math.min(30, Math.floor((city.resources.stone || 0) * 0.2)));

  // 城主：从迁徙者中选贤
  founder.notable = true;
  assignLord(world, newCity, founder, { silent: true });
  if (!kingdom.cities.includes(newCity.id)) kingdom.cities.push(newCity.id);
  logEvent(world, {
    type: 'founding',
    title: '殖民建城',
    text: `${founder.name}率${movers.length}户自${city.name}迁于${newCity.name}，筑城拓土，仍奉${kingdom.name}。`,
    refs: { cityId: newCity.id, kingdomId: kingdom.id, personId: founder.id },
    importance: 1,
  });
  if (kingdom.reign) kingdom.reign.coloniesFounded = (kingdom.reign.coloniesFounded || 0) + 1;
  return true;
}

export function updateCityAI(world) {
  for (const city of world.cities) {
    if (!city.alive) continue;
    tryColonize(world, city);
  }
}
