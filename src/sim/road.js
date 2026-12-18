// 城市道路生成：单道树状小径（优先复用既有街巷、严防 2×2 泥块扎堆，完全确定性不消耗随机数）
import { TILE } from '../core/constants.js';
import { isWalkableAt } from '../world/map_ops.js';

const DIRS_4 = [[-1, 0], [1, 0], [0, -1], [0, 1]];

function isRoadBuildable(map, idx) {
  const m = map.main[idx];
  return m !== TILE.DEEP_OCEAN && m !== TILE.CLOSE_OCEAN && m !== TILE.SHALLOW_WATER && m !== TILE.MOUNTAINS && m !== TILE.HILLS && isWalkableAt(map, idx);
}

/** 若在 (x,y) 新铺路面会拼成 2×2 实心路块，则返回 true（用于重罚，保持细长单道街巷） */
function wouldForm2x2Road(map, w, h, x, y) {
  const has = (qx, qy) => qx >= 0 && qy >= 0 && qx < w && qy < h && (map.road[qy * w + qx] || 0) > 0;
  const quads = [
    [[x - 1, y - 1], [x, y - 1], [x - 1, y]],
    [[x + 1, y - 1], [x, y - 1], [x + 1, y]],
    [[x - 1, y + 1], [x, y + 1], [x - 1, y]],
    [[x + 1, y + 1], [x, y + 1], [x + 1, y]],
  ];
  for (let q = 0; q < quads.length; q++) {
    const pts = quads[q];
    if (has(pts[0][0], pts[0][1]) && has(pts[1][0], pts[1][1]) && has(pts[2][0], pts[2][1])) return true;
  }
  return false;
}

function orthogonalRoadNeighbors(map, w, h, x, y) {
  let n = 0;
  if (x > 0 && (map.road[y * w + (x - 1)] || 0) > 0) n++;
  if (x + 1 < w && (map.road[y * w + (x + 1)] || 0) > 0) n++;
  if (y > 0 && (map.road[(y - 1) * w + x] || 0) > 0) n++;
  if (y + 1 < h && (map.road[(y + 1) * w + x] || 0) > 0) n++;
  return n;
}

/**
 * 从源建筑地块向外加权搜索，优先接入既有路网；只有城内尚无路网（或范围内无路可达）时才新铺路去连接邻近建筑：
 * - 踏入既有道路格代价极低（0.3），引导新建筑就近汇入主街；
 * - 新铺草地代价 1.0，若紧贴平行路（>=2 邻路）+0.7，若会拼成 2×2 路块 +2.6。
 */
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
  const maxWave = opts.maxWave ?? 13;
  const maxTargets = opts.maxTargets ?? 1;

  const buildingByTile = new Map();
  for (const b of city.buildings || []) {
    if (b.tile != null && b.tile >= 0) buildingByTile.set(b.tile, b);
  }
  if (buildingByTile.size < 2) return 0;

  // 若起点的建筑本身已与本城路网四邻相连且仅求 1 条接入线，只需确保起点入口有路面标记即可
  const sx = startTile % w;
  const sy = Math.floor(startTile / w);
  if (maxTargets <= 1 && orthogonalRoadNeighbors(map, w, h, sx, sy) >= 1) {
    if ((map.road[startTile] || 0) < roadLevel) {
      map.road[startTile] = roadLevel;
      return 1;
    }
    return 0;
  }

  // 小规模城域加权 Dijkstra（候选格通常 < 220，线性扫描最小代价节点即可，确定且高速）
  const runSearch = (allowRoadTargets, allowBuildingTargets) => {
    const cost = new Map();
    const steps = new Map();
    const prev = new Map();
    const closed = new Set();
    const open = [startTile];
    cost.set(startTile, 0);
    steps.set(startTile, 0);
    const targets = [];

    while (open.length > 0) {
      let bestIdx = 0;
      let bestCost = cost.get(open[0]);
      for (let oi = 1; oi < open.length; oi++) {
        const c = cost.get(open[oi]);
        if (c < bestCost) { bestCost = c; bestIdx = oi; }
      }
      const cur = open[bestIdx];
      open[bestIdx] = open[open.length - 1];
      open.pop();
      if (closed.has(cur)) continue;
      closed.add(cur);

      const d = steps.get(cur);
      if (cur !== startTile) {
        const hitRoad = (map.road[cur] || 0) > 0;
        const hitBld = buildingByTile.has(cur);
        if ((allowRoadTargets && hitRoad) || (allowBuildingTargets && hitBld)) {
          targets.push(cur);
          if (targets.length >= maxTargets) break;
        }
      }
      if (d >= maxWave) continue;
      const cx = cur % w;
      const cy = Math.floor(cur / w);
      for (let k = 0; k < DIRS_4.length; k++) {
        const nx = cx + DIRS_4[k][0];
        const ny = cy + DIRS_4[k][1];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (closed.has(ni)) continue;
        if (!isRoadBuildable(map, ni)) continue;
        const own = map.owner[ni];
        if (own !== -1 && own !== city.id) continue;

        let stepCost = 1.0;
        if ((map.road[ni] || 0) > 0) {
          stepCost = 0.3;
        } else {
          if (wouldForm2x2Road(map, w, h, nx, ny)) stepCost += 2.6;
          else if (orthogonalRoadNeighbors(map, w, h, nx, ny) >= 2) stepCost += 0.7;
          // 轻微避开无关联的树丛，让小径自然绕树蜿蜒
          if (map.trees?.[ni] > 0) stepCost += 0.35;
        }
        const nc = bestCost + stepCost;
        const prevC = cost.get(ni);
        if (prevC === undefined || nc < prevC) {
          cost.set(ni, nc);
          steps.set(ni, d + 1);
          prev.set(ni, cur);
          if (prevC === undefined) open.push(ni);
        }
      }
    }
    return { targets, prev };
  };

  // 单目标接入（新建/升级建筑）：城内已有道路时只找既有道路接入，彻底复用路网；无路可达才退而连接邻近建筑
  const cityHasRoads = maxTargets <= 1 && (city.tiles || []).some((t) => (map.road[t] || 0) > 0);
  let search;
  if (cityHasRoads) {
    search = runSearch(true, false);
    if (!search.targets.length) search = runSearch(false, true);
  } else {
    search = runSearch(true, true);
  }
  const { targets, prev } = search;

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

/** 为整座城邦补全主干道与未并网建筑的细径，并在石工/王国后平滑升级已有道路为青石径 */
export function generateCityRoads(world, city) {
  if (!world?.map || !city?.alive || (city.buildings?.length || 0) < 2) return 0;
  const map = world.map;
  const kingdom = world.getKingdom(city.kingdomId);
  const stoneOk = !!(kingdom && (kingdom.stage === 'kingdom' || kingdom.stage === 'empire' || (kingdom.techs || []).includes('masonry')));
  let count = 0;
  if (stoneOk) {
    for (const ti of city.tiles || []) {
      if (map.road[ti] === 1) {
        map.road[ti] = 2;
        count++;
      }
    }
  }
  const hub = city.buildings.find((b) => b.type === 'palace') || city.buildings[0];
  if (hub?.tile != null) count += generateRoadsFromTile(world, city, hub.tile, { maxWave: 14, maxTargets: 3 });
  for (const b of city.buildings) {
    if (b.type === 'watchtower' || b.type === 'walls') continue;
    if (b.tile == null) continue;
    const isOuter = b.type === 'farm' || b.type === 'lumber' || b.type === 'quarry' || b.type === 'mine';
    count += generateRoadsFromTile(world, city, b.tile, { maxWave: isOuter ? 8 : 12, maxTargets: 1 });
  }
  return count;
}
