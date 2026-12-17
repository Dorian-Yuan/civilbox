// 战时疆界倾轧：复刻 WorldBox CityBehBorderSteal 并扩展为双向阵线推拉 + 征军踏境拓界
// 两国交战时，接壤敌城依局部兵力、守军、箭塔与行军大军压力互相蚕食无建筑边境地块，
// 始终保护敌城以城心为圆心的核心区域（CITY_CORE_RADIUS = 4.5 格半径）、现存建筑及核心领土，绝不绕过围城直接蚕食城郭核心。
import { clamp } from '../core/util.js';
import { forNeighbors4, forNeighbors8 } from '../world/map_ops.js';
import { claimTile, releaseTile, reconcileCityBuildings } from '../entities/city.js';
import { isAtWarPair } from './war.js';
import { cityZoneRange } from './economy.js';
import { cityLevyCount, cityTowerPoints, armyEffectiveUnits } from './capture.js';

export const CITY_CORE_RADIUS = 4.5;
export const PROTECT_CENTER_RADIUS = CITY_CORE_RADIUS;
export const MIN_ENEMY_CORE_TILES = 28;

/** 判断某地块是否处于指定城市以城心为圆心的不可倾轧核心区内 */
export function isInCityCore(map, tileIdx, city, radius = CITY_CORE_RADIUS) {
  if (!map || !city || city.center == null || tileIdx == null || tileIdx < 0) return false;
  if (tileIdx === city.center) return true;
  const W = map.width;
  const ex = city.center % W;
  const ey = Math.floor(city.center / W);
  const tx = tileIdx % W;
  const ty = Math.floor(tileIdx / W);
  return Math.hypot(tx - ex, ty - ey) <= radius;
}

export function isTileStealable(world, tileIdx, enemyCity) {
  const map = world.map;
  if (map.owner[tileIdx] !== enemyCity.id) return false;
  if (isInCityCore(map, tileIdx, enemyCity)) return false;
  if (map.building[tileIdx] !== -1) return false;
  if (enemyCity.tiles.length <= MIN_ENEMY_CORE_TILES) return false;
  return true;
}

/**
 * 复刻 WorldBox CityZoneAbandon：自动检测并丢弃城市中不连续的孤立领土片区与无建筑残留块。
 * 1) 先清理已不在本城领土内的游离建筑，并按四邻域 BFS 划分本城全部连通片区；
 * 2) 若出现 2 个及以上不连续片区：保留包含城心的主片区（若城心已失则按原版 _split_areas.Sort 保留面积最大的含建筑片区并迁移城心）；
 * 3) 其余所有不连续小片区与无建筑孤立格一律自动丢弃（releaseTile），片区上的建筑同步脱籍、其住房人口与各项加成即刻取消。
 */
export function abandonDisconnectedCityTiles(world, city) {
  if (!world?.map || !city || !city.alive) return { droppedTiles: 0, droppedBuildings: 0 };
  const map = world.map;
  let droppedBuildings = reconcileCityBuildings(world, city);

  // 同步清理 city.tiles 中已不归属本城的脏索引
  const validTiles = [];
  const tileSet = new Set();
  for (let idx = 0; idx < (city.tiles?.length || 0); idx++) {
    const t = city.tiles[idx];
    if (map.owner[t] === city.id && !tileSet.has(t)) {
      tileSet.add(t);
      validTiles.push(t);
    }
  }
  city.tiles = validTiles;
  city.territoryCount = validTiles.length;
  if (validTiles.length <= 1) return { droppedTiles: 0, droppedBuildings };

  // 划分四邻域连通片区（对应 CityZoneAbandon.startCheckingFromBuildings + abandonLeftoverZones）
  const visited = new Set();
  const components = [];
  const bldTiles = new Set();
  for (const b of city.buildings || []) {
    if (b && b.tile != null && b.type !== 'dock') bldTiles.add(b.tile);
  }

  for (let i = 0; i < validTiles.length; i++) {
    const start = validTiles[i];
    if (visited.has(start)) continue;
    const comp = [];
    let hasBuilding = false;
    let hasCenter = false;
    const queue = [start];
    visited.add(start);
    for (let qi = 0; qi < queue.length; qi++) {
      const cur = queue[qi];
      comp.push(cur);
      if (cur === city.center) hasCenter = true;
      if (bldTiles.has(cur)) hasBuilding = true;
      forNeighbors4(map, cur, (nj) => {
        if (visited.has(nj) || map.owner[nj] !== city.id) return;
        visited.add(nj);
        queue.push(nj);
      });
    }
    components.push({ tiles: comp, hasBuilding, hasCenter });
  }

  if (components.length <= 1) return { droppedTiles: 0, droppedBuildings };

  // 选定唯一保留的主片区：优先保留含城心的主片区；否则按原版 CityZoneAbandon 保留面积最大的含建筑片区
  let keepIdx = components.findIndex((c) => c.hasCenter);
  if (keepIdx < 0) {
    const withBld = components
      .map((c, idx) => ({ c, idx }))
      .filter((x) => x.c.hasBuilding)
      .sort((a, b) => b.c.tiles.length - a.c.tiles.length);
    if (withBld.length) keepIdx = withBld[0].idx;
    else {
      keepIdx = 0;
      for (let idx = 1; idx < components.length; idx++) {
        if (components[idx].tiles.length > components[keepIdx].tiles.length) keepIdx = idx;
      }
    }
    // 城心若原已脱离，迁至主片区的建筑或中心格
    const kept = components[keepIdx];
    const bTile = kept.tiles.find((t) => bldTiles.has(t));
    city.center = bTile != null ? bTile : kept.tiles[0];
  }

  // 丢弃所有其他不连续片区（含无建筑残留块与被切断的小片区），并令其上建筑脱籍
  let droppedTiles = 0;
  for (let idx = 0; idx < components.length; idx++) {
    if (idx === keepIdx) continue;
    const tiles = components[idx].tiles;
    for (let k = 0; k < tiles.length; k++) {
      const t = tiles[k];
      const beforeB = city.buildings?.length || 0;
      if (releaseTile(world, city, t)) {
        droppedTiles++;
        const afterB = city.buildings?.length || 0;
        if (afterB < beforeB) droppedBuildings += (beforeB - afterB);
      }
    }
  }
  return { droppedTiles, droppedBuildings };
}

function nearbyFieldStrength(world, kingdomId, fx, fy, radius = 14) {
  let n = 0;
  for (const a of world.armies || []) {
    if (!a.alive || a.kind !== 'field' || a.kingdomId !== kingdomId) continue;
    if (a.state === 'routing' || a.objective === 'return') continue;
    if (Math.hypot((a.x ?? 0) - fx, (a.y ?? 0) - fy) <= radius) {
      n += armyEffectiveUnits(world, a);
    }
  }
  return n;
}

function frontierPressure(world, city, fx, fy) {
  const levy = cityLevyCount(world, city);
  const field = nearbyFieldStrength(world, city.kingdomId, fx, fy, 14);
  const towers = cityTowerPoints(city);
  return 10 + (city.pop || 0) * 0.35 + levy * 2.5 + field * 4.5 + towers * 0.8 + (city.buildings?.length || 0) * 0.6;
}

/**
 * 月度交战边境倾轧（参考 WorldBox CityBehBorderSteal）：
 * 每一对正在交战且领土接壤的敌对城市，按双方局部兵力/守军/征军/城防压力比推拉边境线。
 */
export function updateWartimeBorderPush(world) {
  if (world.raceLaws?.borderStealing === false) return 0;
  const activeWars = (world.wars || []).filter((w) => w.active);
  if (!activeWars.length) return 0;
  const map = world.map;
  const W = map.width;
  let totalStolen = 0;

  // 收集每对相邻交战城市的边境候选地块：key = `${winnerId}->${loserId}`
  const fronts = new Map();
  for (const city of world.cities) {
    if (!city.alive || (city.pop || 0) <= 0 || !city.buildings?.length) continue;
    for (let ti = 0; ti < city.tiles.length; ti++) {
      const i = city.tiles[ti];
      forNeighbors4(map, i, (j) => {
        const otherId = map.owner[j];
        if (otherId === -1 || otherId === city.id) return;
        const enemy = world.getCity(otherId);
        if (!enemy || !enemy.alive || enemy.kingdomId === city.kingdomId) return;
        if (!isAtWarPair(world, city.kingdomId, enemy.kingdomId)) return;
        if (!isTileStealable(world, j, enemy)) return;
        const key = `${city.id}->${enemy.id}`;
        let entry = fronts.get(key);
        if (!entry) {
          entry = { city, enemy, tiles: new Set(), sumX: 0, sumY: 0 };
          fronts.set(key, entry);
        }
        if (!entry.tiles.has(j)) {
          entry.tiles.add(j);
          entry.sumX += j % W;
          entry.sumY += Math.floor(j / W);
        }
      });
    }
  }
  if (!fronts.size) return 0;

  // 对每条活跃战线按双方压力比进行双向倾轧（强者大幅推进，弱者局部也有反推拉锯可能）
  const entries = [...fronts.values()];
  world.rng.shuffle(entries);
  const affectedEnemies = new Set();
  for (const entry of entries) {
    const { city, enemy, tiles } = entry;
    if (!city.alive || !enemy.alive || tiles.size === 0) continue;
    const k = world.getKingdom(city.kingdomId);
    if (!k || !k.alive) continue;
    const fx = entry.sumX / tiles.size;
    const fy = entry.sumY / tiles.size;
    const pSelf = frontierPressure(world, city, fx, fy);
    const pEnemy = frontierPressure(world, enemy, fx, fy);
    const ratio = pSelf / Math.max(1, pSelf + pEnemy);
    // 压倒性优势：大概率推进 2~4 格；势均力敌：双方互有 1~2 格拉锯；弱势方也有小概率反咬 1 格
    const pushChance = clamp(0.18 + ratio * 0.78, 0.15, 0.94);
    if (!world.rng.chance(pushChance)) continue;
    const maxReach = Math.max(22, Math.round(cityZoneRange(world, city, k) * 1.45));
    const cx = city.center % W;
    const cy = Math.floor(city.center / W);
    const desired = ratio >= 0.65 ? world.rng.int(2, 4) : ratio >= 0.45 ? world.rng.int(1, 2) : 1;

    for (let step = 0; step < desired; step++) {
      if (enemy.tiles.length <= MIN_ENEMY_CORE_TILES) break;
      let best = -1;
      let bestScore = -Infinity;
      for (const j of tiles) {
        if (!isTileStealable(world, j, enemy)) continue;
        const tx = j % W;
        const ty = Math.floor(j / W);
        const dist = Math.hypot(tx - cx, ty - cy);
        if (dist > maxReach) continue;
        let ownN = 0;
        let enemyN = 0;
        forNeighbors8(map, j, (n) => {
          if (map.owner[n] === city.id) ownN++;
          else if (map.owner[n] === enemy.id) enemyN++;
        });
        if (ownN === 0) continue;
        // 偏好与我方连片（高 ownN）且平滑推进的边角地块
        const sc = ownN * 2.2 - enemyN * 0.45 - dist * 0.12 + world.rng.next() * 1.3;
        if (sc > bestScore) { bestScore = sc; best = j; }
      }
      if (best < 0) break;
      if (claimTile(world, city, best, { steal: true })) {
        tiles.delete(best);
        totalStolen++;
        affectedEnemies.add(enemy);
        // 把刚夺下地块邻接的新敌方边境格也纳入本轮候选，使阵线连片推进
        forNeighbors4(map, best, (nj) => {
          if (isTileStealable(world, nj, enemy)) tiles.add(nj);
        });
      }
    }
    city.history.tilePeak = Math.max(city.history.tilePeak || 0, city.tiles.length);
  }
  // 原版 CityZoneAbandon：对受倾轧敌城即时清理被切断的不连续孤立领土及其中建筑
  for (const enemy of affectedEnemies) {
    abandonDisconnectedCityTiles(world, enemy);
  }
  return totalStolen;
}

/**
 * 征军踏境推进（每数日调用一次）：
 * 进犯敌境的野战大军经过敌国无建筑边境时，若紧邻本国友城疆土，直接沿军锋将疆界向前推 1~2 格。
 */
export function stepArmyBorderPush(world) {
  if (world.raceLaws?.borderStealing === false) return 0;
  const map = world.map;
  const W = map.width;
  const H = map.height;
  let stolen = 0;
  const affectedEnemies = new Set();
  for (const army of world.armies || []) {
    if (!army.alive || army.kind !== 'field') continue;
    if (army.state === 'routing' || army.objective === 'return') continue;
    if (armyEffectiveUnits(world, army) < 4) continue;
    const ax = Math.floor(army.x ?? 0);
    const ay = Math.floor(army.y ?? 0);
    if (ax < 1 || ay < 1 || ax >= W - 1 || ay >= H - 1) continue;
    let pushed = 0;
    for (let dy = -1; dy <= 1 && pushed < 2; dy++) {
      for (let dx = -1; dx <= 1 && pushed < 2; dx++) {
        const ti = (ay + dy) * W + (ax + dx);
        const ownerId = map.owner[ti];
        if (ownerId === -1) continue;
        const enemy = world.getCity(ownerId);
        if (!enemy || !enemy.alive || enemy.kingdomId === army.kingdomId) continue;
        if (!isAtWarPair(world, army.kingdomId, enemy.kingdomId)) continue;
        if (!isTileStealable(world, ti, enemy)) continue;
        // 寻找与该地块四邻接壤的本国友城（确保疆土连片推进而非飞地跳点）
        let friendlyCity = null;
        forNeighbors4(map, ti, (nj) => {
          if (friendlyCity) return;
          const oid = map.owner[nj];
          if (oid === -1 || oid === enemy.id) return;
          const fc = world.getCity(oid);
          if (fc && fc.alive && fc.kingdomId === army.kingdomId) friendlyCity = fc;
        });
        if (!friendlyCity) continue;
        if (claimTile(world, friendlyCity, ti, { steal: true })) {
          friendlyCity.history.tilePeak = Math.max(friendlyCity.history.tilePeak || 0, friendlyCity.tiles.length);
          affectedEnemies.add(enemy);
          pushed++;
          stolen++;
        }
      }
    }
  }
  for (const enemy of affectedEnemies) {
    abandonDisconnectedCityTiles(world, enemy);
  }
  return stolen;
}
