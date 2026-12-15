// 地图数组操作与查询工具
import { TILE, TILE_INFO } from '../core/constants.js';

export const idx = (map, x, y) => y * map.width + x;
export const inBounds = (map, x, y) => x >= 0 && y >= 0 && x < map.width && y < map.height;
export const tx = (map, i) => i % map.width;
export const ty = (map, i) => Math.floor(i / map.width);

const NEIGH4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const NEIGH8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

export function forNeighbors4(map, i, fn) {
  const x = i % map.width;
  const y = Math.floor(i / map.width);
  for (const [dx, dy] of NEIGH4) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height) continue;
    fn(ny * map.width + nx, nx, ny);
  }
}

export function forNeighbors8(map, i, fn) {
  const x = i % map.width;
  const y = Math.floor(i / map.width);
  for (const [dx, dy] of NEIGH8) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height) continue;
    fn(ny * map.width + nx, nx, ny);
  }
}

export function neighbors4(map, i) {
  const out = [];
  forNeighbors4(map, i, (j) => out.push(j));
  return out;
}

export function neighbors8(map, i) {
  const out = [];
  forNeighbors8(map, i, (j) => out.push(j));
  return out;
}

export function tileMain(map, i) {
  return map.main[i];
}

export function tileInfoAt(map, i) {
  return TILE_INFO[map.main[i]];
}

export function isWaterAt(map, i) {
  return map.main[i] <= TILE.SHALLOW_WATER;
}

export function isLandAt(map, i) {
  return map.main[i] >= TILE.SAND && map.main[i] <= TILE.HILLS;
}

export function isWalkableAt(map, i) {
  return map.main[i] >= TILE.SAND && map.main[i] <= TILE.HILLS;
}

export function isBuildableAt(map, i) {
  return map.main[i] === TILE.SOIL_LOW || map.main[i] === TILE.SOIL_HIGH;
}

export function isFarmableAt(map, i) {
  return map.main[i] === TILE.SOIL_LOW || map.main[i] === TILE.SOIL_HIGH;
}

export function isCoastal(map, i) {
  let coast = false;
  forNeighbors4(map, i, (j) => {
    if (isWaterAt(map, j)) coast = true;
  });
  return coast;
}

export function nearType(map, i, types, radius) {
  const x = i % map.width;
  const y = Math.floor(i / map.width);
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (Math.abs(dx) + Math.abs(dy) > radius) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height) continue;
      if (types.includes(map.main[ny * map.width + nx])) return true;
    }
  }
  return false;
}

export function nearForest(map, i, radius = 3) {
  const x = i % map.width;
  const y = Math.floor(i / map.width);
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (Math.abs(dx) + Math.abs(dy) > radius) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height) continue;
      if (map.trees[ny * map.width + nx] > 0) return true;
    }
  }
  return false;
}

/** 连通陆地（可行走地块）的岛屿列表 */
export function landComponents(map) {
  const N = map.width * map.height;
  const comp = new Int32Array(N).fill(-1);
  const islands = [];
  const stack = new Int32Array(N);
  for (let start = 0; start < N; start++) {
    if (comp[start] !== -1 || !isWalkableAt(map, start)) continue;
    const id = islands.length;
    let sp = 0;
    stack[sp++] = start;
    comp[start] = id;
    const tiles = [];
    while (sp > 0) {
      const cur = stack[--sp];
      tiles.push(cur);
      forNeighbors4(map, cur, (j) => {
        if (comp[j] === -1 && isWalkableAt(map, j)) {
          comp[j] = id;
          stack[sp++] = j;
        }
      });
    }
    let cx = 0;
    let cy = 0;
    for (const t of tiles) {
      cx += t % map.width;
      cy += Math.floor(t / map.width);
    }
    islands.push({
      id,
      tiles,
      size: tiles.length,
      center: { x: Math.round(cx / tiles.length), y: Math.round(cy / tiles.length) },
    });
  }
  return { islands, islandOf: comp };
}
