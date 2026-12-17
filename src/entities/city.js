// 城市：领土、人口、资源、建筑、营建策略、历史
import { genCityName } from '../data/naming.js';
import { BUILDING_BY_ID } from '../data/buildings.js';
import { logEvent } from '../sim/events.js';
import { isWalkableAt, forNeighbors4, isLandAt } from '../world/map_ops.js';
import { generateRoadsFromTile } from '../sim/road.js';

export function createCityObject(world, opts) {
  const kingdom = opts.kingdom;
  const center = opts.center;
  const name = opts.name || genCityName(world.rng, (n) => world.isNameUsed('city', n));
  world.addName('city', name);
  const id = world.nextId('city');
  const city = {
    id,
    name,
    kingdomId: kingdom.id,
    center,
    tiles: [],
    territoryCount: 0,
    foundedYear: world.year,
    founderName: opts.founderName || '',
    alive: true,
    endedYear: null,
    lordId: null,
    pop: 0,
    resources: { food: 140, wood: 70, stone: 40, iron: 10 },
    production: null,
    buildings: [],
    buildProject: null,
    buildQueue: null,
    policy: {},
    prosperity: 48,
    morale: 65,
    local: {
      tradeRoutes: 0,
      defense: 0,
      prestige: 0,
      research: 0,
      gold: 0,
    },
    history: {
      owners: [{ kingdomId: kingdom.id, kingdomName: kingdom.name, fromYear: world.year, toYear: null }],
      lords: [],
      popPeak: 0,
      tilePeak: 0,
      builtYear: world.year,
    },
    ai: { expansionBias: world.rng.range(0.7, 1.3) },
  };
  world.__mapVersion = (world.__mapVersion || 0) + 1;
  world.cities.push(city);
  world.cityById.set(id, city);
  kingdom.cities.push(id);
  if (!kingdom.capitalCityId) kingdom.capitalCityId = id;
  return city;
}

export function claimTile(world, city, i, opts = {}) {
  if (!city || !city.alive) return false;
  const map = world.map;
  if (map.owner[i] !== -1 && !opts.steal) return false;
  if (!isWalkableAt(map, i)) return false;
  if (opts.steal) {
    const prev = world.getCity(map.owner[i]);
    if (prev && prev.id !== city.id) {
      const k = prev.tiles.indexOf(i);
      if (k >= 0) {
        prev.tiles[k] = prev.tiles[prev.tiles.length - 1];
        prev.tiles.pop();
        prev.territoryCount = prev.tiles.length;
      }
    }
  }
  map.owner[i] = city.id;
  world.__mapVersion = (world.__mapVersion || 0) + 1;
  city.tiles.push(i);
  city.territoryCount = city.tiles.length;
  return true;
}

export function releaseTile(world, city, i, opts = {}) {
  const map = world.map;
  if (map.owner[i] !== city.id) return false;
  map.owner[i] = -1;
  world.__mapVersion = (world.__mapVersion || 0) + 1;
  const k = city.tiles.indexOf(i);
  if (k >= 0) {
    city.tiles[k] = city.tiles[city.tiles.length - 1];
    city.tiles.pop();
    city.territoryCount = city.tiles.length;
  }
  return true;
}

/** 从中心向外 BFS 圈地 */
export function claimInitialTerritory(world, city, radius = 2) {
  const map = world.map;
  const w = map.width;
  const h = map.height;
  const freeAround = (i, r) => {
    const ix = i % w;
    const iy = Math.floor(i / w);
    let n = 0;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (!dx && !dy) continue;
        const nx = ix + dx;
        const ny = iy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (map.owner[j] === -1 && isWalkableAt(map, j)) n++;
      }
    }
    return n;
  };
  // 中心若不可走（理论上不会），仍尝试强制占领：找最近陆地
  if (!isWalkableAt(map, city.center)) {
    const cx0 = city.center % w;
    const cy0 = Math.floor(city.center / w);
    let best = -1;
    let bd = 1e9;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!isLandAt(map, i)) continue;
        const d = Math.hypot(x - cx0, y - cy0);
        if (d < bd) { bd = d; best = i; }
      }
    }
    if (best >= 0) city.center = best;
  }
  // 建城地点若几乎被既有领土包围（近邻筑城 / 狭窄飞地），就近另寻一块开阔的无主之地，避免“一格城市”
  if (freeAround(city.center, 2) < 5) {
    const cx0 = city.center % w;
    const cy0 = Math.floor(city.center / w);
    let best = city.center;
    let bestN = freeAround(city.center, 2);
    for (let r = 1; r <= 6; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const nx = cx0 + dx;
          const ny = cy0 + dy;
          if (nx < 2 || ny < 2 || nx >= w - 2 || ny >= h - 2) continue;
          const i = ny * w + nx;
          if (map.owner[i] !== -1 || !isWalkableAt(map, i) || !isLandAt(map, i)) continue;
          const n = freeAround(i, 2);
          if (n > bestN) { bestN = n; best = i; }
        }
      }
      if (bestN >= 10) break;
    }
    if (bestN > freeAround(city.center, 2)) city.center = best;
  }
  const cx = city.center % w;
  const cy = Math.floor(city.center / w);
  const visited = new Set([city.center]);
  const queue = [{ i: city.center, d: 0 }];
  if (map.owner[city.center] === -1) claimTile(world, city, city.center);
  while (queue.length) {
    const { i, d } = queue.shift();
    forNeighbors4(map, i, (j) => {
      if (visited.has(j)) return;
      if (!isWalkableAt(map, j)) return;
      if (map.owner[j] !== -1) return;
      const nx = j % w;
      const ny = Math.floor(j / w);
      const dist = Math.hypot(nx - cx, ny - cy);
      const r = radius + (city.ai?.expansionBias || 1) * 0.35;
      if (dist > r) return;
      visited.add(j);
      claimTile(world, city, j);
      queue.push({ i: j, d: d + 1 });
    });
  }
  city.history.tilePeak = Math.max(city.history.tilePeak, city.tiles.length);
}

export function cityAddBuilding(world, city, type, level = 1, tile = null) {
  const def = BUILDING_BY_ID[type];
  if (!def) return null;
  const map = world.map;
  let tileIndex = tile;
  if (tileIndex == null) {
    // 选离中心最近的可建且无建筑的格子
    tileIndex = findBuildingTile(world, city, type);
  }
  if (tileIndex == null || tileIndex < 0) return null;
  const id = world.nextId('building');
  const b = {
    id,
    type,
    level,
    tile: tileIndex,
    x: tileIndex % map.width,
    y: Math.floor(tileIndex / map.width),
  };
  map.building[tileIndex] = id;
  city.buildings.push(b);
  if (city.buildings.length >= 2) generateRoadsFromTile(world, city, tileIndex);
  if (type === 'house') {
    // 容纳人口上限直接由经济系统聚合
  }
  return b;
}

export function cityRemoveBuilding(world, city, b) {
  const map = world.map;
  if (!b) return;
  const k = city.buildings.indexOf(b);
  if (k >= 0) city.buildings.splice(k, 1);
  if (b.tile != null && map.building[b.tile] === b.id) map.building[b.tile] = -1;
}

export function findBuildingTile(world, city, type) {
  const def = BUILDING_BY_ID[type];
  if (!def) return -1;
  const map = world.map;
  const used = new Set(city.buildings.map((b) => b.tile));
  const cx = city.center % map.width;
  const cy = Math.floor(city.center / map.width);
  const candidates = city.tiles.filter((i) => !used.has(i) && map.owner[i] === city.id && map.building[i] === -1);
  candidates.sort((a, b) => {
    const da = Math.hypot((a % map.width) - cx, Math.floor(a / map.width) - cy);
    const db = Math.hypot((b % map.width) - cx, Math.floor(b / map.width) - cy);
    return da - db;
  });
  for (const i of candidates) {
    if (!tileSuitableFor(world, city, i, def)) continue;
    return i;
  }
  return -1;
}

export function tileSuitableFor(world, city, i, def) {
  const map = world.map;
  const main = map.main[i];
  if (main === 7) return false; // 山脉
  if (def.terrain === 'farm') return main === 4 || main === 5;
  if (def.terrain === 'land') return main === 4 || main === 5;
  if (def.terrain === 'forest') return nearForestTile(map, i, 3);
  if (def.terrain === 'hill') return nearHillTile(map, i, 3);
  if (def.terrain === 'coast') return coastTile(map, i);
  return main === 4 || main === 5;
}

function nearForestTile(map, i, r) {
  const x = i % map.width;
  const y = Math.floor(i / map.width);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height) continue;
      if (map.trees[ny * map.width + nx] > 0) return true;
    }
  }
  return false;
}

function nearHillTile(map, i, r) {
  const x = i % map.width;
  const y = Math.floor(i / map.width);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height) continue;
      const m = map.main[ny * map.width + nx];
      if (m === 6 || m === 7) return true;
    }
  }
  return false;
}

function coastTile(map, i) {
  let coast = false;
  forNeighbors4(map, i, (j) => {
    if (map.main[j] <= 2) coast = true;
  });
  return coast;
}

/** 城市易主（移交/占领/独立） */
export function transferCity(world, city, newKingdom, opts = {}) {
  if (!city || !city.alive || !newKingdom) return;
  const old = world.getKingdom(city.kingdomId);
  if (old && old.id !== newKingdom.id) {
    const k = old.cities.indexOf(city.id);
    if (k >= 0) old.cities.splice(k, 1);
    // 记录旧国失去首都/城市
    if (old.capitalCityId === city.id) {
      const nextCap = old.cities.map((id) => world.getCity(id)).find((c) => c && c.alive);
      old.capitalCityId = nextCap ? nextCap.id : null;
    }
  }
  const ownerRec = city.history.owners.find((o) => o.toYear == null);
  if (ownerRec) ownerRec.toYear = world.year;
  city.history.owners.push({ kingdomId: newKingdom.id, kingdomName: newKingdom.name, fromYear: world.year, toYear: null });
  city.kingdomId = newKingdom.id;
  world.__mapVersion = (world.__mapVersion || 0) + 1;
  if (!newKingdom.cities.includes(city.id)) newKingdom.cities.push(city.id);
  if (!newKingdom.capitalCityId) newKingdom.capitalCityId = city.id;
  // 居民国籍同步
  for (const p of world.people) {
    if (p.cityId === city.id) p.kingdomId = newKingdom.id;
  }
  // 领主与国王身份处理
  const lord = city.lordId ? world.getPerson(city.lordId) : null;
  if (lord) {
    lord.kingdomId = newKingdom.id;
    if (opts.replaceLord) {
      city.lordId = null;
      if (lord.alive) lord.role = 'citizen';
    }
  }
  if (opts.capital) newKingdom.capitalCityId = city.id;
}

export function citiesOfKingdom(world, k) {
  return k.cities.map((id) => world.getCity(id)).filter((c) => c && c.alive);
}

export function cityLabel(city) {
  return city ? city.name : '';
}

export function logCityFounded(world, city, kingdom) {
  logEvent(world, {
    type: 'founding',
    title: '建城立国',
    text: `${city.founderName || '先民'}于${city.name}筑城，${kingdom ? `${kingdom.name}由此立为${kingdom.stage === 'tribe' ? '部落' : '城邦'}` : ''}。`,
    refs: { cityId: city.id, kingdomId: kingdom?.id },
    importance: 2,
  });
}

/** 建立城市：创建对象、圈定初始领土、放置府邸 */
export function foundCity(world, opts) {
  const kingdom = opts.kingdom;
  const city = createCityObject(world, {
    kingdom,
    center: opts.center,
    name: opts.name,
    founderName: opts.founderName || '',
  });
  claimInitialTerritory(world, city, opts.radius ?? 2);
  // 清理预留标记并确保中心格可建
  const map = world.map;
  if (map.building[city.center] === -2) map.building[city.center] = -1;
  const palaceLevel = kingdom.stage === 'empire' ? 3 : kingdom.stage === 'kingdom' ? 2 : 1;
  cityAddBuilding(world, city, 'palace', palaceLevel, city.center);
  if (opts.isColony) {
    const farmTile = findBuildingTile(world, city, 'farm');
    if (farmTile >= 0) cityAddBuilding(world, city, 'farm', 1, farmTile);
  }
  city.history.tilePeak = city.tiles.length;
  return city;
}
