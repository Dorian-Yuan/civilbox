// 建城选址：参考 WorldBox CityPlaceFinder / TileZone.canStartCityHere / CityBehCheckSettleTarget
// 1) 原版以 8×8 地块为一个「行政格」；本作竖屏地图宽度为原版 256 格的一半（128 格），
//    故按比例取 4×4 地块为行政格（CITY_ZONE_SIZE=4）。城址须落在完整平地格上：
//    整格皆为可居平地（沙地/低地/高地），不得含丘陵、山地或水域；且所在岛屿陆地 >= 300 格；
// 2) 已被城市占用的格不可建城；并以现有城市所占格为源，沿陆地格向外扩散邻格圈（邻格波按地图比例缩放为 1 圈），
//    圈内的格一律标记为不可建城；
// 3) 殖民优先向同岛可居格（随机），无同岛可居格时才考虑航海可达的远岛最近可居格。
import { TILE } from '../core/constants.js';
import { landComponents, isWalkableAt } from '../world/map_ops.js';
import { findPath } from '../world/pathfinding.js';
import { clamp } from '../core/util.js';

export const CITY_ZONE_SIZE = 4;
export const CITY_SITE_MIN_ISLAND_TILES = 300;
// 原版 32×32 行政区、波浪循环 num=3 标记 4 层邻格（约占地宽 1/3）；本作 128×192 为 32×48 个 4 格行政区，
// 取 1 层邻格波，避免数座城便占满整张地图的可建城格。
export const CITY_SITE_EXCLUDE_RINGS = 1;
// 原版同岛殖民目标由城市边界向外做 4 波行政区 BFS（约 4 个行政区边长）；按本作地图比例换算为 20 格内优先，
// 无 20 格内目标时最多在 32 格内取最近可居格，不再整岛随机远迁。
export const COLONY_SITE_NEAR_DIST = 20;
export const COLONY_SITE_MAX_DIST = 32;

const landCache = new WeakMap();
const baseZoneCache = new WeakMap();

export function getLandInfo(world) {
  let info = landCache.get(world.map);
  if (!info) {
    const lc = landComponents(world.map);
    info = { islandOf: lc.islandOf, islands: lc.islands };
    landCache.set(world.map, info);
  }
  return info;
}

export function areOnSameLandmass(world, tileA, tileB) {
  if (tileA == null || tileB == null || tileA < 0 || tileB < 0) return false;
  const info = getLandInfo(world);
  const a = info.islandOf[tileA];
  const b = info.islandOf[tileB];
  return a != null && a >= 0 && a === b;
}

function zoneGridOf(world) {
  const map = world.map;
  let grid = baseZoneCache.get(map);
  if (grid && grid.width === map.width && grid.height === map.height) return grid;
  const W = map.width;
  const H = map.height;
  const zw = Math.floor(W / CITY_ZONE_SIZE);
  const zh = Math.floor(H / CITY_ZONE_SIZE);
  const info = getLandInfo(world);
  const cells = new Array(zw * zh);
  for (let zy = 0; zy < zh; zy++) {
    for (let zx = 0; zx < zw; zx++) {
      let flat = 0;
      let hills = 0;
      let land = 0;
      let ownerFree = true;
      for (let y = 0; y < CITY_ZONE_SIZE; y++) {
        for (let x = 0; x < CITY_ZONE_SIZE; x++) {
          const i = (zy * CITY_ZONE_SIZE + y) * W + zx * CITY_ZONE_SIZE + x;
          const m = map.main[i];
          if (m === TILE.SAND || m === TILE.SOIL_LOW || m === TILE.SOIL_HIGH) flat++;
          else if (m === TILE.HILLS || m === TILE.MOUNTAINS) hills++;
          if (isWalkableAt(map, i)) land++;
          if (map.owner[i] !== -1) ownerFree = false;
        }
      }
      const cx = zx * CITY_ZONE_SIZE + CITY_ZONE_SIZE / 2;
      const cy = zy * CITY_ZONE_SIZE + CITY_ZONE_SIZE / 2;
      const center = cy * W + cx;
      const islandId = info.islandOf[center];
      const islandSize = islandId != null && islandId >= 0 ? (info.islands[islandId]?.size || 0) : 0;
      // 对应 TileZone.canStartCityHere：tilesWithGround>=64（整格皆陆地）且无丘陵；外加岛屿 >=300 格
      const baseGood = flat >= CITY_ZONE_SIZE * CITY_ZONE_SIZE && hills === 0 && islandSize >= CITY_SITE_MIN_ISLAND_TILES && ownerFree;
      cells[zy * zw + zx] = {
        zx, zy, center,
        hasLand: land > 0,
        baseGood,
        islandId: islandId != null ? islandId : -1,
        islandSize,
        flat,
      };
    }
  }
  grid = { width: W, height: H, zw, zh, cells };
  baseZoneCache.set(map, grid);
  return grid;
}

function cityOccupiedZones(world, grid) {
  const set = new Set();
  const { zw, zh } = grid;
  const W = world.map.width;
  const addTile = (tile) => {
    if (tile == null || tile < 0) return;
    const zx = Math.floor((tile % W) / CITY_ZONE_SIZE);
    const zy = Math.floor(Math.floor(tile / W) / CITY_ZONE_SIZE);
    if (zx < 0 || zy < 0 || zx >= zw || zy >= zh) return;
    set.add(zy * zw + zx);
  };
  for (const city of world.cities) {
    if (!city.alive) continue;
    addTile(city.center);
    for (const t of city.tiles || []) addTile(t);
  }
  return set;
}

/**
 * 计算当前所有可建城的格（原版 good_for_new_city）。
 * 返回 [{ zx, zy, center, islandId, islandSize }]
 */
export function computeGoodCitySites(world, opts = {}) {
  const map = world.map;
  const grid = zoneGridOf(world);
  const rings = opts.rings ?? CITY_SITE_EXCLUDE_RINGS;
  const occupied = cityOccupiedZones(world, grid);
  // 从所有城市占用格出发，沿有陆地的格做 4 邻域 BFS，标记 rings 圈以内
  const blocked = new Set(occupied);
  if (rings > 0 && occupied.size) {
    const dist = new Map();
    const queue = [];
    for (const z of occupied) {
      dist.set(z, 0);
      queue.push(z);
    }
    for (let qi = 0; qi < queue.length; qi++) {
      const z = queue[qi];
      const d = dist.get(z);
      if (d >= rings) continue;
      const zx = z % grid.zw;
      const zy = Math.floor(z / grid.zw);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = zx + dx;
        const ny = zy + dy;
        if (nx < 0 || ny < 0 || nx >= grid.zw || ny >= grid.zh) continue;
        const nz = ny * grid.zw + nx;
        if (dist.has(nz)) continue;
        if (!grid.cells[nz].hasLand) continue; // 原版跨海不连通，格子波不越过水域
        const nd = d + 1;
        dist.set(nz, nd);
        blocked.add(nz);
        if (nd < rings) queue.push(nz);
      }
    }
  }
  const out = [];
  for (let z = 0; z < grid.cells.length; z++) {
    const cell = grid.cells[z];
    if (!cell.baseGood) continue;
    if (blocked.has(z)) continue;
    // 双保险：整格无主
    let free = true;
    const W = map.width;
    for (let y = 0; y < CITY_ZONE_SIZE && free; y++) {
      for (let x = 0; x < CITY_ZONE_SIZE; x++) {
        const i = (cell.zy * CITY_ZONE_SIZE + y) * W + cell.zx * CITY_ZONE_SIZE + x;
        if (map.owner[i] !== -1) { free = false; break; }
      }
    }
    if (!free) continue;
    out.push({ zx: cell.zx, zy: cell.zy, center: cell.center, islandId: cell.islandId, islandSize: cell.islandSize });
  }
  return out;
}

/** 供创世迁徙队择地：同岛最近的可建城格（原版 BehFindTileForCity 同岛最近） */
export function findCitySiteForInitialBand(world, fromTile) {
  if (fromTile == null || fromTile < 0) return null;
  const info = getLandInfo(world);
  const fromIsland = info.islandOf[fromTile];
  if (fromIsland == null || fromIsland < 0) return null;
  const sites = computeGoodCitySites(world);
  const fx = fromTile % world.map.width;
  const fy = Math.floor(fromTile / world.map.width);
  let best = null;
  let bd = Infinity;
  for (const s of sites) {
    if (s.islandId !== fromIsland) continue;
    const sx = s.center % world.map.width;
    const sy = Math.floor(s.center / world.map.width);
    const d = Math.hypot(sx - fx, sy - fy);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

/**
 * 为城市选择殖民目标格：对应原版 CityBehCheckSettleTarget：
 * 1) 先在同岛、同国城市的邻近行政区波内随机择一可建城格（本作以距同国任一城 ≤20 格近似 4 波范围）；
 * 2) 邻域内无地时，再在同岛 ≤32 格内取最近可居格（避免整岛随机远迁）；
 * 3) 同岛无地时若有航海术，取可渡海抵达的最近远岛格。
 */
export function findColonySiteForCity(world, city, sites = null, kingdom = null) {
  const list = sites || computeGoodCitySites(world);
  if (!list.length) return null;
  const map = world.map;
  const info = getLandInfo(world);
  const fromTile = city.center;
  const cityIsland = info.islandOf[fromTile];
  const k = kingdom || world.getKingdom(city.kingdomId);
  const distTiles = (aTile, bTile) => Math.hypot((aTile % map.width) - (bTile % map.width), Math.floor(aTile / map.width) - Math.floor(bTile / map.width));
  const same = list.filter((s) => s.islandId === cityIsland);
  if (same.length) {
    const anchorCities = [city];
    if (k) {
      for (const cid of k.cities) {
        if (cid === city.id) continue;
        const c = world.getCity(cid);
        if (c && c.alive && info.islandOf[c.center] === cityIsland) anchorCities.push(c);
      }
    }
    const near = same.filter((s) => anchorCities.some((c) => distTiles(s.center, c.center) <= COLONY_SITE_NEAR_DIST));
    if (near.length) return world.rng.pick(near);
    let best = null;
    let bd = Infinity;
    for (const s of same) {
      const d = Math.min(...anchorCities.map((c) => distTiles(s.center, c.center)));
      if (d < bd) { bd = d; best = s; }
    }
    // 同岛近处无地，且在最大距离内仍无可居格：不再远迁本岛
    if (best && bd <= COLONY_SITE_MAX_DIST) return best;
    return null;
  }
  if (!k || !(k.techs || []).includes('sailing')) return null;
  // 远岛：需可渡海抵达，取最近者
  const fx = fromTile % map.width;
  const fy = Math.floor(fromTile / map.width);
  const sorted = list.slice().sort((a, b) => {
    const da = Math.hypot((a.center % map.width) - fx, Math.floor(a.center / map.width) - fy);
    const db = Math.hypot((b.center % map.width) - fx, Math.floor(b.center / map.width) - fy);
    return da - db;
  });
  for (let i = 0; i < Math.min(6, sorted.length); i++) {
    const s = sorted[i];
    const path = findPath(map, fromTile, s.center, { allowSea: true, maxCost: 140, maxExpand: 12000 });
    if (path) return s;
  }
  return null;
}

/** 某座城市当前可殖民的格数（同岛 + 可选远岛） */
export function countColonySitesForCity(world, city, sites = null) {
  const list = sites || computeGoodCitySites(world);
  if (!list.length) return 0;
  const info = getLandInfo(world);
  const island = info.islandOf[city.center];
  const k = world.getKingdom(city.kingdomId);
  const canSail = !!(k && (k.techs || []).includes('sailing'));
  let n = 0;
  for (const s of list) {
    if (s.islandId === island) n++;
    else if (canSail) n++;
  }
  return n;
}


// ---------------- 原版 City.reachableFrom 的 civilbox 适配 ----------------
// 同陆块必定可达；跨海不再使用原版海洋面积 2500 格阈值，改为要求发起国掌握造船术（sailing）。
export function areReachableByCity(world, tileA, tileB, kingdom = null) {
  if (tileA == null || tileB == null || tileA < 0 || tileB < 0) return false;
  if (areOnSameLandmass(world, tileA, tileB)) return true;
  return !!(kingdom && (kingdom.techs || []).includes('sailing'));
}

/** 已占用格与某格的距离（测试/调试用） */
export function zoneManhattan(a, b, zw) {
  return Math.abs((a % zw) - (b % zw)) + Math.abs(Math.floor(a / zw) - Math.floor(b / zw));
}

export { clamp };
