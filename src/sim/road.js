// 城市道路生成（参考 WorldBox RoadGenerator.cs 的 BFS 波传播 + 道路标记，完全确定性不消耗随机数）
import { TILE } from '../core/constants.js';
import { isWalkableAt } from '../world/map_ops.js';

const DIRS_8 = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
  [-1, -1], [1, -1], [-1, 1], [1, 1],
];

function isRoadBuildable(map, idx) {
  const m = map.main[idx];
  return m !== TILE.DEEP_OCEAN && m !== TILE.CLOSE_OCEAN && m !== TILE.SHALLOW_WATER && m !== TILE.MOUNTAINS && m !== TILE.HILLS && isWalkableAt(map, idx);
}

/** 从源地块向外泛洪搜索同城邻近建筑，铺设碎土路 (1) 或青石路 (2) */
export function generateRoadsFromTile(world, city, startTile, opts = {}) {
  if (!world?.map || !city || !city.alive) return 0;
  const map = world.map;
  const w = map.width;
  const h = map.height;
  if (startTile == null || startTile < 0 || startTile >= w * h) return 0;
  if (!isRoadBuildable(map, startTile)) return 0;

  const kingdom = world.getKingdom(city.kingdomId);
  const stoneOk = !!(kingdom && (kingdom.stage === 'kingdom' || kingdom.stage === 'empire' || (kingdom.techs || []).includes('masonry')));
  const roadLevel = stoneOk ? 2 : 1;
  const maxWave = opts.maxWave ?? 14;

  const buildingByTile = new Map();
  for (const b of city.buildings || []) {
    if (b.tile != null && b.tile >= 0) buildingByTile.set(b.tile, b);
  }
  if (buildingByTile.size < 2) return 0;

  // 8邻域 BFS 记录最短步数与前驱
  const dist = new Map();
  const prev = new Map();
  const queue = [startTile];
  dist.set(startTile, 0);
  const targets = [];

  for (let qi = 0; qi < queue.length; qi++) {
    const cur = queue[qi];
    const d = dist.get(cur);
    if (cur !== startTile && buildingByTile.has(cur)) {
      targets.push(cur);
      if (targets.length >= (opts.maxTargets ?? 4)) break;
    }
    if (d >= maxWave) continue;
    const cx = cur % w;
    const cy = Math.floor(cur / w);
    for (let k = 0; k < DIRS_8.length; k++) {
      const nx = cx + DIRS_8[k][0];
      const ny = cy + DIRS_8[k][1];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const ni = ny * w + nx;
      if (dist.has(ni)) continue;
      if (!isRoadBuildable(map, ni)) continue;
      // 优先允许穿过城市领土及近旁平地
      const own = map.owner[ni];
      if (own !== -1 && own !== city.id) continue;
      dist.set(ni, d + 1);
      prev.set(ni, cur);
      queue.push(ni);
    }
  }

  let painted = 0;
  for (const target of targets) {
    let cur = target;
    let guard = maxWave + 4;
    while (cur != null && guard-- > 0) {
      if (isRoadBuildable(map, cur) && (map.road[cur] || 0) < roadLevel) {
        map.road[cur] = roadLevel;
        painted++;
      }
      if (cur === startTile) break;
      cur = prev.get(cur);
    }
  }
  return painted;
}

/** 为整座城邦补全府邸及重要建筑间的道路网 */
export function generateCityRoads(world, city) {
  if (!world?.map || !city?.alive || (city.buildings?.length || 0) < 2) return 0;
  let count = 0;
  const hub = city.buildings.find((b) => b.type === 'palace') || city.buildings[0];
  if (hub?.tile != null) count += generateRoadsFromTile(world, city, hub.tile, { maxWave: 16, maxTargets: 6 });
  for (const b of city.buildings) {
    if (b.type === 'market' || b.type === 'barracks' || b.type === 'farm' || b.type === 'house') {
      count += generateRoadsFromTile(world, city, b.tile, { maxWave: 11, maxTargets: 2 });
    }
  }
  return count;
}
