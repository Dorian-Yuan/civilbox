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

/** 领土脱离某城时，自动解除该格上的非府邸建筑归属并清理在建工程（取消其住房人口与各项加成） */
export function detachBuildingAtTile(world, city, tileIdx) {
  if (!world?.map || !city || tileIdx == null || tileIdx < 0) return 0;
  const map = world.map;
  let removed = 0;
  if (city.buildProject && city.buildProject.tile === tileIdx) {
    if (map.building[tileIdx] === -2) map.building[tileIdx] = -1;
    city.buildProject = null;
  }
  if (Array.isArray(city.buildings) && city.buildings.length) {
    for (let idx = city.buildings.length - 1; idx >= 0; idx--) {
      const b = city.buildings[idx];
      if (!b || b.tile !== tileIdx) continue;
      if (b.type === 'palace' && tileIdx === city.center) continue;
      city.buildings.splice(idx, 1);
      if (map.building[tileIdx] === b.id) map.building[tileIdx] = -1;
      removed++;
    }
  }
  return removed;
}

/** 校正城市建筑归属：任何不在本城当前领土（map.owner[tile] !== city.id）的建筑自动脱籍 */
export function reconcileCityBuildings(world, city) {
  if (!world?.map || !city || !city.alive) return 0;
  const map = world.map;
  let removed = 0;
  if (city.buildProject && city.buildProject.tile != null && map.owner[city.buildProject.tile] !== city.id) {
    if (map.building[city.buildProject.tile] === -2) map.building[city.buildProject.tile] = -1;
    city.buildProject = null;
  }
  if (Array.isArray(city.buildings) && city.buildings.length) {
    for (let idx = city.buildings.length - 1; idx >= 0; idx--) {
      const b = city.buildings[idx];
      if (!b || b.tile == null || b.tile < 0) continue;
      if (map.owner[b.tile] === city.id) continue;
      if (b.type === 'palace' && b.tile === city.center) continue;
      city.buildings.splice(idx, 1);
      if (map.building[b.tile] === b.id) map.building[b.tile] = -1;
      removed++;
    }
  }
  return removed;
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
      detachBuildingAtTile(world, prev, i);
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
  detachBuildingAtTile(world, city, i);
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
  if (city.buildings.length >= 2 && type !== 'watchtower' && type !== 'walls') {
    const isOuter = type === 'farm' || type === 'lumber' || type === 'quarry' || type === 'mine';
    generateRoadsFromTile(world, city, tileIndex, { maxWave: isOuter ? 8 : 12, maxTargets: 1 });
  }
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

/**
 * 城邦分区建筑选址（参考 WorldBox CityBehBuild 分区与间距）：
 * - 民居（house）：分散铺展于全城各街区（2~85% 城径），保持院落间距并借道路成片，不再挤死在城心；
 * - 农庄（farm）：优先落于外围开阔肥田（45%~94% 城径），适度成片形成农田区；
 * - 伐木场/采石场/矿场：就近贴合林地/山丘资源富集处；
 * - 瞭望塔/城墙：优先布防于外环与城疆边境，且塔间保持纵深间隔；
 * - 市政/商业建筑（集市/粮仓/学堂/神庙/医馆/兵营/铁匠铺）：环绕中内环错落排布，保留间距不叠压。
 */
export function findBuildingTile(world, city, type) {
  const def = BUILDING_BY_ID[type];
  if (!def) return -1;
  const map = world.map;
  const W = map.width;
  const used = new Set(city.buildings.map((b) => b.tile));
  const cx = city.center % W;
  const cy = Math.floor(city.center / W);

  const suitable = [];
  let maxDist = 2;
  for (let idx = 0; idx < city.tiles.length; idx++) {
    const i = city.tiles[idx];
    if (used.has(i) || map.owner[i] !== city.id || map.building[i] !== -1) continue;
    const tx = i % W;
    const ty = Math.floor(i / W);
    const d = Math.hypot(tx - cx, ty - cy);
    if (d > maxDist) maxDist = d;
    if (!tileSuitableFor(world, city, i, def)) continue;
    suitable.push({ i, x: tx, y: ty, d });
  }
  if (!suitable.length) return -1;

  // 确定性空间哈希：不消耗全局 world.rng，既避免干扰宏观演进随机序列，又保证同种子复现
  const blds = city.buildings || [];
  let typeSalt = 0;
  for (let c = 0; c < type.length; c++) typeSalt = ((typeSalt * 31) + type.charCodeAt(c)) | 0;
  const seedBase = ((world.seed || 1) ^ Math.imul(city.id | 0, 0x9e3779b1) ^ Math.imul(blds.length + 1, 0x85ebca6b) ^ typeSalt) | 0;
  const tileNoise = (tileIdx) => {
    let h = (seedBase ^ Math.imul((tileIdx + 1) | 0, 0xc2b2ae35)) >>> 0;
    h ^= h >>> 16;
    h = Math.imul(h, 0x7feb352d) >>> 0;
    h ^= h >>> 15;
    h = Math.imul(h, 0x846ca68b) >>> 0;
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };

  // 若待选格很多，按全城均匀步长 + 确定性偏移抽样 120 格，覆盖全环各象限且兼顾性能
  let pool = suitable;
  if (pool.length > 120) {
    pool = [];
    const stride = suitable.length / 120;
    for (let k = 0; k < 120; k++) {
      const base = Math.floor(k * stride);
      const span = Math.max(1, Math.floor((k + 1) * stride) - base);
      const pick = base + Math.floor(tileNoise(k * 97 + base) * span);
      pool.push(suitable[Math.min(suitable.length - 1, pick)]);
    }
  }

  const minSpace = type === 'watchtower' ? 3.2 : (type === 'farm' || type === 'lumber' || type === 'quarry' || type === 'mine') ? 2.5 : 2.1;
  const cityHasRoads = (city.tiles || []).some((t) => (map.road?.[t] || 0) > 0);
  const isOuterType = type === 'farm' || type === 'lumber' || type === 'quarry' || type === 'mine' || type === 'watchtower' || type === 'walls';

  const evalTile = (cand) => {
    let nearestAny = 99;
    let nearestSame = 99;
    let closeCount = 0;
    for (let bi = 0; bi < blds.length; bi++) {
      const b = blds[bi];
      const bd = Math.hypot(cand.x - b.x, cand.y - b.y);
      if (bd < nearestAny) nearestAny = bd;
      if (b.type === type && bd < nearestSame) nearestSame = bd;
      if (bd <= 2.3) closeCount++;
    }
    let isBorder = false;
    let roadNeighbors = 0;
    forNeighbors4(map, cand.i, (nj) => {
      if (map.owner[nj] !== city.id) isBorder = true;
      if ((map.road?.[nj] || 0) > 0) roadNeighbors++;
    });
    const rel = cand.d / Math.max(3, maxDist);
    let score = tileNoise(cand.i) * 5.2;

    // 通用防扎堆：与任何已有建筑保持呼吸间距
    if (nearestAny < 1.5) score -= 18;
    else if (nearestAny < minSpace) score -= 7.5;
    else score += 5.5;
    score -= closeCount * 3.2;
    // 尽量沿既有道路选址：紧邻已有路网可少修甚至不修新路（外围农业/城防设施加成较低）
    if (cityHasRoads && roadNeighbors > 0) {
      score += (isOuterType ? 2.2 : 4.2) + Math.min(2, roadNeighbors - 1) * 1.2;
    }

    if (type === 'house') {
      // 民居铺展全城（中内环至外环均宜居），避免贴死城心又保持与既有街区可连通
      if (cand.d < 1.8) score -= 8;
      if (rel >= 0.22 && rel <= 0.88) score += 5.0;
      else if (rel > 0.88) score += 1.5;
      if (nearestAny >= 2.1 && nearestAny <= 4.6) score += 4.2;
      else if (nearestAny > 6.5) score -= 1.8;
    } else if (type === 'farm') {
      // 农庄优先外围开阔平原，远离拥挤城心，适度成片形成农田带
      if (cand.d < 3.0 && maxDist >= 5) score -= 10;
      if (rel >= 0.45 && rel <= 0.95) score += 7.5;
      if (nearestAny >= 2.6) score += 4.5;
      if (nearestSame >= 2.2 && nearestSame <= 5.0) score += 4.0;
    } else if (type === 'watchtower' || type === 'walls') {
      // 瞭望塔与城墙布防外围边境，塔间拉开纵深
      if (rel >= 0.6) score += 9.0;
      if (isBorder) score += 8.0;
      if (nearestSame >= 6.0) score += 6.0;
      else if (nearestSame < 4.0) score -= 12.0;
    } else if (type === 'lumber') {
      score += countNearbyTrees(map, cand.i, 2) * 1.4;
      if (rel >= 0.35) score += 3.0;
    } else if (type === 'quarry' || type === 'mine') {
      score += countNearbyHills(map, cand.i, 2) * 1.6;
      if (rel >= 0.35) score += 3.0;
    } else if (type === 'dock') {
      if (nearestSame >= 5.0) score += 5.0;
    } else {
      // 集市/粮仓/学堂/神庙/医馆/兵营/铁匠铺：错落分布在中内环，不堆叠于城心一格
      if (cand.d < 1.8) score -= 6;
      if (rel >= 0.18 && rel <= 0.68) score += 5.5;
      if (nearestSame >= 4.5) score += 3.5;
    }
    return score;
  };

  let best = -1;
  let bestScore = -Infinity;
  for (let idx = 0; idx < pool.length; idx++) {
    const sc = evalTile(pool[idx]);
    if (sc > bestScore) { bestScore = sc; best = pool[idx].i; }
  }
  return best;
}

function countNearbyTrees(map, i, r) {
  const x = i % map.width;
  const y = Math.floor(i / map.width);
  let n = 0;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height) continue;
      if (map.trees[ny * map.width + nx] > 0) n++;
    }
  }
  return n;
}

function countNearbyHills(map, i, r) {
  const x = i % map.width;
  const y = Math.floor(i / map.width);
  let n = 0;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height) continue;
      const m = map.main[ny * map.width + nx];
      if (m === 6 || m === 7) n++;
    }
  }
  return n;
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
  // 在建奇观随城易主而中止，释放预留地块
  if (city.wonderProject) {
    const wp = city.wonderProject;
    if (wp.tile != null && world.map?.building && world.map.building[wp.tile] === -2) world.map.building[wp.tile] = -1;
    city.wonderProject = null;
  }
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
  // 复刻原版：新建立城邑从 1 级府邸（营寨）起步，待人口/建筑/科技满足后由营建 AI 逐级升格
  cityAddBuilding(world, city, 'palace', 1, city.center);
  if (opts.isColony) {
    const farmTile = findBuildingTile(world, city, 'farm');
    if (farmTile >= 0) cityAddBuilding(world, city, 'farm', 1, farmTile);
  }
  city.history.tilePeak = city.tiles.length;
  return city;
}
