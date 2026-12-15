// 城市 AI：边界扩张、殖民建城
import { STAGE_DEFS } from '../data/stages.js';
import { claimTile, foundCity, citiesOfKingdom } from '../entities/city.js';
import { assignLord, chooseLord } from './succession.js';
import { findPath } from '../world/pathfinding.js';
import { isWalkableAt, forNeighbors4 } from '../world/map_ops.js';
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
    if (pop < 20) continue;
    const k = world.getKingdom(city.kingdomId);
    if (!k || !k.alive) continue;
    city._claimAccum = (city._claimAccum || 0) + (0.35 + Math.min(1.4, pop / 320)) * expansionLaw * (city.ai?.expansionBias || 1);
    let claims = Math.floor(city._claimAccum);
    if (claims <= 0) {
      if (city._claimAccum < 0) city._claimAccum = 0;
      continue;
    }
    city._claimAccum -= claims;
    claims = Math.min(claims, 4);
    const cx = city.center % map.width;
    const cy = Math.floor(city.center / map.width);
    const maxRadius = 4 + Math.sqrt(pop) * 0.55;
    for (let step = 0; step < claims; step++) {
      const frontier = [];
      // 采样边界格
      const tiles = city.tiles;
      if (!tiles.length) break;
      const samples = Math.min(tiles.length, 48);
      for (let s = 0; s < samples; s++) {
        const i = tiles[Math.floor((s / samples) * tiles.length)];
        forNeighbors4(map, i, (j) => {
          if (map.owner[j] !== -1) return;
          if (!isWalkableAt(map, j)) return;
          const x = j % map.width;
          const y = Math.floor(j / map.width);
          const d = Math.hypot(x - cx, y - cy);
          if (d > maxRadius) return;
          frontier.push(j);
        });
      }
      if (!frontier.length) break;
      // 优选低地/高地，其次沙滩/丘陵，且偏向离中心近的
      let best = -1;
      let bestScore = -Infinity;
      for (const j of frontier) {
        const m = map.main[j];
        const x = j % map.width;
        const y = Math.floor(j / map.width);
        const d = Math.hypot(x - cx, y - cy);
        let sc = -d * 0.15;
        if (m === 4 || m === 5) sc += 3;
        else if (m === 6) sc += 0.3;
        else sc -= 0.5;
        sc += world.rng.next() * 1.2;
        if (sc > bestScore) {
          bestScore = sc;
          best = j;
        }
      }
      if (best >= 0) {
        claimTile(world, city, best);
      } else break;
    }
    city.territoryCount = city.tiles.length;
    city.history.tilePeak = Math.max(city.history.tilePeak || 0, city.tiles.length);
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
  const maxR = Math.min(16, Math.max(9, Math.sqrt(w * h) * 0.1));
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
      if (Math.hypot(ox - x, oy - y) < 5) { tooClose = true; break; }
    }
    if (tooClose) continue;
    // 周边可建格数量与海岸加分
    let land = 0;
    let water = 0;
    let blocked = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) { blocked++; continue; }
        const j = ny * w + nx;
        const mj = map.main[j];
        if (mj === 4 || mj === 5) land++;
        else if (mj <= 2) water++;
        else if (mj === 7) blocked++;
      }
    }
    if (land < 10 || blocked > 12) continue;
    const score = land + Math.min(water, 4) * 0.8 + (map.trees[i] ? 1 : 0) + world.rng.next() * 2;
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
  const path = findPath(world.map, city.center, site, { allowSea: effHasSea, maxCost: 26, maxExpand: 4000 });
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
