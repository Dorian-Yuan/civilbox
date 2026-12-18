// 奇观系统：每个国家只能兴建一座；国王下诏消耗大量国库金币与全国资源；
// 落成后作为特殊建筑永久提供增益（15 种奇观各有不同 buff）；
// 落成满 100 年后，每年需缴纳建造费用 × 5% 的金币与材料作为岁修维护费，且可选择拆除。
import { TILE } from '../core/constants.js';
import {
  WONDERS, WONDER_BY_ID, WONDER_MAINTENANCE_START_YEARS, WONDER_MAINTENANCE_RATE,
} from '../data/wonders.js';
import { STAGE_DEFS } from '../data/stages.js';
import { techsUnlockedEffects } from '../data/techs.js';
import { generateRoadsFromTile } from './road.js';
import { addPersonPrestige } from './prestige.js';
import { logEvent } from './events.js';
import { forNeighbors4 } from '../world/map_ops.js';

const WONDER_STAGES = new Set(['kingdom', 'empire']);
export const WONDER_EFFECT_KEYS = [
  'kingInfluencePerMonth', 'armyPowerMul', 'loyaltyBonus', 'researchMul', 'goldIncomeMul',
  'foodProdMul', 'materialProdMul', 'buildSpeedMul', 'tradeGoldMul', 'tradeRangeMul',
  'prestigeBonus', 'stabilityBonus', 'upkeepMul', 'birthRateMul', 'lifespanBonus',
];

function emptyWonderEffects() {
  const fx = {};
  for (const key of WONDER_EFFECT_KEYS) fx[key] = 0;
  fx.activeWonders = [];
  return fx;
}

function kingdomAliveCities(world, kingdom) {
  const out = [];
  for (const cid of kingdom?.cities || []) {
    const c = world.getCity(cid);
    if (c && c.alive) out.push(c);
  }
  return out;
}

/** 王国已建成的奇观列表（永久有效，满 100 年后进入岁修期） */
export function listKingdomWonders(world, kingdom) {
  const out = [];
  if (!world || !kingdom) return out;
  for (const city of kingdomAliveCities(world, kingdom)) {
    for (const b of city.buildings || []) {
      if (!b || b.type !== 'wonder') continue;
      const def = WONDER_BY_ID[b.wonderId];
      if (!def) continue;
      const builtYear = b.builtYear ?? world.year;
      const maintenanceStartYear = builtYear + WONDER_MAINTENANCE_START_YEARS;
      out.push({
        wonderId: b.wonderId,
        def,
        cityId: city.id,
        buildingId: b.id,
        builtYear,
        maintenanceStartYear,
        inMaintenance: world.year >= maintenanceStartYear,
        lastMaintenanceYear: b.lastMaintenanceYear ?? null,
        active: true,
      });
    }
  }
  out.sort((a, b) => (a.builtYear - b.builtYear) || ((a.buildingId ?? 0) - (b.buildingId ?? 0)));
  return out;
}

/** 王国在建奇观工程列表 */
export function listKingdomWonderProjects(world, kingdom) {
  const out = [];
  if (!world || !kingdom) return out;
  for (const city of kingdomAliveCities(world, kingdom)) {
    const p = city.wonderProject;
    if (!p || !WONDER_BY_ID[p.wonderId]) continue;
    out.push({ city, project: p, def: WONDER_BY_ID[p.wonderId] });
  }
  return out;
}

export function wonderMaintenanceCost(def) {
  const c = def?.cost || {};
  const fee = (v) => Math.round((v || 0) * WONDER_MAINTENANCE_RATE);
  return { gold: fee(c.gold), wood: fee(c.wood), stone: fee(c.stone), iron: fee(c.iron) };
}

export function getWonderStatus(world, kingdom, wonderId) {
  const def = WONDER_BY_ID[wonderId] || null;
  const all = listKingdomWonders(world, kingdom).filter((x) => x.wonderId === wonderId);
  const built = all.length ? all[all.length - 1] : null;
  let project = null;
  let projectCity = null;
  for (const cid of kingdom?.cities || []) {
    const city = world.getCity(cid);
    if (city && city.alive && city.wonderProject?.wonderId === wonderId) {
      project = city.wonderProject;
      projectCity = city;
      break;
    }
  }
  return {
    def,
    built,
    builtList: all,
    active: !!built,
    activeRecord: built,
    maintenanceStartYear: built ? built.maintenanceStartYear : null,
    inMaintenance: built ? built.inMaintenance : false,
    maintenanceCost: built ? wonderMaintenanceCost(def) : null,
    project,
    projectCity,
    canDemolish: !!(built && world.year >= built.maintenanceStartYear),
  };
}

/** 王国当前所有已建成奇观的永久增益（多座仅可能因攻占获得，效果叠加） */
export function activeWonderEffects(world, kingdom) {
  const fx = emptyWonderEffects();
  if (!world || !kingdom) return fx;
  for (const rec of listKingdomWonders(world, kingdom)) {
    const eff = rec.def.effect || {};
    for (const key of WONDER_EFFECT_KEYS) {
      if (typeof eff[key] === 'number') fx[key] += eff[key];
    }
    fx.activeWonders.push(rec);
  }
  return fx;
}

export function wonderInfluenceBonus(world, kingdom) {
  return activeWonderEffects(world, kingdom).kingInfluencePerMonth;
}

/** 王国全国木材/石料/铁矿总库存 */
export function kingdomResourceTotals(world, kingdom) {
  const totals = { wood: 0, stone: 0, iron: 0 };
  for (const city of kingdomAliveCities(world, kingdom)) {
    const r = city.resources || {};
    totals.wood += Math.max(0, r.wood || 0);
    totals.stone += Math.max(0, r.stone || 0);
    totals.iron += Math.max(0, r.iron || 0);
  }
  return totals;
}

function hash01(seed, cityId, tile) {
  let h = ((seed | 0) ^ Math.imul(cityId | 0, 0x9e3779b1) ^ Math.imul((tile + 1) | 0, 0x85ebca6b)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 为奇观挑选城池内一块开阔、尽量靠近既有道路的平地（避开既有建筑与城心） */
export function findWonderTile(world, city) {
  if (!world?.map || !city || !city.alive) return -1;
  const map = world.map;
  const W = map.width;
  const used = new Set((city.buildings || []).map((b) => b.tile));
  const cx = city.center % W;
  const cy = Math.floor(city.center / W);
  let maxDist = 3;
  for (const t of city.tiles || []) {
    const d = Math.hypot((t % W) - cx, Math.floor(t / W) - cy);
    if (d > maxDist) maxDist = d;
  }
  const evaluate = (allowRough) => {
    let best = -1;
    let bestScore = -Infinity;
    for (const i of city.tiles || []) {
      if (used.has(i) || i === city.center) continue;
      if (map.owner[i] !== city.id || map.building[i] !== -1) continue;
      const main = map.main[i];
      const ideal = main === TILE.SOIL_LOW || main === TILE.SOIL_HIGH;
      const roughOk = allowRough && (main === TILE.SAND || main === TILE.HILLS);
      if (!ideal && !roughOk) continue;
      const tx = i % W;
      const ty = Math.floor(i / W);
      const d = Math.hypot(tx - cx, ty - cy);
      let score = hash01(world.seed || 1, city.id, i) * 1.6;
      const rel = d / Math.max(3, maxDist);
      if (rel >= 0.25 && rel <= 0.7) score += 3.2;
      else if (rel > 0.9) score -= 1.6;
      let nearest = 99;
      for (const b of city.buildings || []) {
        if (!b || b.tile == null) continue;
        const bd = Math.hypot(tx - (b.x ?? (b.tile % W)), ty - (b.y ?? Math.floor(b.tile / W)));
        if (bd < nearest) nearest = bd;
      }
      if (nearest < 1.8) score -= 4.5;
      else if (nearest <= 4.5) score += 1.8;
      else score -= 0.6;
      const roadHere = (map.road?.[i] || 0) > 0;
      let roadAdj = 0;
      forNeighbors4(map, i, (nj) => { if ((map.road?.[nj] || 0) > 0) roadAdj++; });
      if (roadHere) score += 2.2;
      if (roadAdj > 0) score += 3.0 + Math.min(2, roadAdj - 1) * 1.0;
      if (ideal) score += 1.2;
      if (score > bestScore) { bestScore = score; best = i; }
    }
    return best;
  };
  const exact = evaluate(false);
  return exact >= 0 ? exact : evaluate(true);
}

function findWonderCity(world, kingdom) {
  const cities = kingdomAliveCities(world, kingdom);
  if (!cities.length) return null;
  cities.sort((a, b) => {
    if (a.id === kingdom.capitalCityId) return -1;
    if (b.id === kingdom.capitalCityId) return 1;
    return (b.pop || 0) - (a.pop || 0) || a.id - b.id;
  });
  for (const city of cities) {
    const tile = findWonderTile(world, city);
    if (tile >= 0) return { city, tile };
  }
  return null;
}

export function canStartWonder(world, kingdom, wonderId) {
  const def = WONDER_BY_ID[wonderId];
  if (!def) return { ok: false, reason: '未知奇观' };
  if (!kingdom || !kingdom.alive) return { ok: false, reason: '国家已亡' };
  if (!WONDER_STAGES.has(kingdom.stage)) return { ok: false, reason: `需${STAGE_DEFS.kingdom?.name || '王国'}阶段` };
  const king = kingdom.rulerId ? world.getPerson(kingdom.rulerId) : null;
  if (!king || !king.alive) return { ok: false, reason: '国君缺位' };
  if (listKingdomWonderProjects(world, kingdom).length) return { ok: false, reason: '已有奇观在建' };
  const built = listKingdomWonders(world, kingdom);
  if (built.length) {
    if (built.some((x) => x.wonderId === wonderId)) return { ok: false, reason: '此奇观已建成' };
    return { ok: false, reason: '每国仅可建造一座奇观' };
  }
  const spot = findWonderCity(world, kingdom);
  if (!spot) return { ok: false, reason: '无可用城址' };
  const cost = def.cost;
  if ((kingdom.treasury || 0) < (cost.gold || 0)) return { ok: false, reason: `国库金币不足（需 ${cost.gold}）` };
  const totals = kingdomResourceTotals(world, kingdom);
  for (const res of ['wood', 'stone', 'iron']) {
    const need = cost[res] || 0;
    if ((totals[res] || 0) < need) {
      const name = { wood: '木材', stone: '石料', iron: '铁矿' }[res];
      return { ok: false, reason: `全国${name}不足（需 ${need}）` };
    }
  }
  return { ok: true, city: spot.city, tile: spot.tile, def };
}

function payWonderCost(world, kingdom, cost) {
  kingdom.treasury = Math.max(0, (kingdom.treasury || 0) - (cost.gold || 0));
  const cities = kingdomAliveCities(world, kingdom).sort((a, b) => {
    if (a.id === kingdom.capitalCityId) return -1;
    if (b.id === kingdom.capitalCityId) return 1;
    return b.id - a.id;
  });
  for (const res of ['wood', 'stone', 'iron']) {
    let remain = cost[res] || 0;
    if (remain <= 0) continue;
    for (const city of cities) {
      if (remain <= 0) break;
      const have = Math.max(0, city.resources?.[res] || 0);
      if (have <= 0) continue;
      const take = Math.min(have, remain);
      city.resources[res] = have - take;
      remain -= take;
    }
  }
}

export function cancelWonderProject(world, city) {
  const p = city?.wonderProject;
  if (!p) return false;
  if (world?.map && p.tile != null && world.map.building[p.tile] === -2) world.map.building[p.tile] = -1;
  city.wonderProject = null;
  return true;
}

export function startWonderConstruction(world, kingdom, wonderId, opts = {}) {
  const can = canStartWonder(world, kingdom, wonderId);
  if (!can.ok) return can;
  const { def, city, tile } = can;
  payWonderCost(world, kingdom, def.cost);
  world.map.building[tile] = -2; // 预留奇观地块（与普通工程同用 -2）
  city.wonderProject = {
    wonderId,
    progress: 0,
    total: def.months || 12,
    tile,
    startedYear: world.year,
  };
  const king = kingdom.rulerId ? world.getPerson(kingdom.rulerId) : null;
  if (!opts.silentLog) {
    const title = STAGE_DEFS[kingdom.stage]?.rulerTitle || '君主';
    logEvent(world, {
      type: 'wonder',
      title: '奇观开工',
      text: `${kingdom.name}${title}${king?.name || ''}下诏，于${city.name}兴建奇观「${def.name}」，倾国库金币与举国之力，历时${def.months}月。`,
      refs: { kingdomId: kingdom.id, cityId: city.id, personId: king?.id, wonderId: def.id },
      importance: 2,
    });
  }
  world.emit('wonderStart', { kingdomId: kingdom.id, cityId: city.id, wonderId: def.id, project: city.wonderProject });
  return { ok: true, wonderId: def.id, def, city, tile, project: city.wonderProject };
}

function completeWonder(world, city, project, def) {
  const map = world.map;
  const kingdom = world.getKingdom(city.kingdomId);
  const building = {
    id: world.nextId('building'),
    type: 'wonder',
    wonderId: def.id,
    level: 1,
    tile: project.tile,
    x: project.tile % map.width,
    y: Math.floor(project.tile / map.width),
    builtYear: world.year,
    lastMaintenanceYear: null,
  };
  map.building[project.tile] = building.id;
  city.buildings.push(building);
  city.wonderProject = null;
  // 奇观落成后接入既有道路网（优先复用已有道路）
  generateRoadsFromTile(world, city, project.tile, { maxWave: 12, maxTargets: 1 });
  const king = kingdom?.rulerId ? world.getPerson(kingdom.rulerId) : null;
  if (king && king.alive) addPersonPrestige(king, 45);
  if (kingdom?.ai) kingdom.ai.wonderCooldown = 24;
  if (kingdom) {
    if (!kingdom.history) kingdom.history = {};
    if (!Array.isArray(kingdom.history.wonders)) kingdom.history.wonders = [];
    kingdom.history.wonders.push({ wonderId: def.id, name: def.name, cityId: city.id, year: world.year, demolishedYear: null });
  }
  logEvent(world, {
    type: 'wonder',
    title: '奇观落成',
    text: `${kingdom?.name || ''}于${city.name}建成奇观「${def.name}」，${def.effectText}，自${world.year + WONDER_MAINTENANCE_START_YEARS}年起须岁修维护。`,
    refs: { kingdomId: kingdom?.id, cityId: city.id, personId: king?.id, wonderId: def.id },
    importance: 3,
  });
  world.emit('wonderBuilt', { kingdomId: kingdom?.id, cityId: city.id, wonderId: def.id, building });
  return building;
}

function markWonderDemolishedHistory(kingdom, cityId, wonderId, worldYear) {
  const list = kingdom?.history?.wonders;
  if (!Array.isArray(list)) return;
  for (let i = list.length - 1; i >= 0; i--) {
    const rec = list[i];
    if (rec.wonderId === wonderId && rec.cityId === cityId && rec.demolishedYear == null) {
      rec.demolishedYear = worldYear;
      return;
    }
  }
}

function removeWonderBuilding(world, kingdom, city, building) {
  const idx = (city.buildings || []).indexOf(building);
  if (idx >= 0) city.buildings.splice(idx, 1);
  if (building.tile != null && world.map.building[building.tile] === building.id) world.map.building[building.tile] = -1;
  markWonderDemolishedHistory(kingdom, city.id, building.wonderId, world.year);
}

function findBuiltWonder(world, kingdom, wonderId = null, cityId = null) {
  for (const city of kingdomAliveCities(world, kingdom)) {
    if (cityId != null && city.id !== cityId) continue;
    for (const b of city.buildings || []) {
      if (!b || b.type !== 'wonder') continue;
      if (wonderId != null && b.wonderId !== wonderId) continue;
      const def = WONDER_BY_ID[b.wonderId];
      if (def) return { city, building: b, def };
    }
  }
  return null;
}

/** 落成满 100 年后才可拆除 */
export function canDemolishWonder(world, kingdom, wonderId, opts = {}) {
  const found = findBuiltWonder(world, kingdom, wonderId, opts.cityId ?? null);
  if (!found) return { ok: false, reason: '未找到奇观' };
  const startYear = (found.building.builtYear ?? world.year) + WONDER_MAINTENANCE_START_YEARS;
  if (world.year < startYear) {
    return { ok: false, reason: `落成未满${WONDER_MAINTENANCE_START_YEARS}年，不可拆除` };
  }
  return { ok: true, ...found };
}

export function demolishWonder(world, kingdom, wonderId, opts = {}) {
  const can = canDemolishWonder(world, kingdom, wonderId, opts);
  if (!can.ok) return can;
  const { city, building, def } = can;
  removeWonderBuilding(world, kingdom, city, building);
  if (kingdom?.ai) kingdom.ai.wonderCooldown = 0;
  logEvent(world, {
    type: 'wonder',
    title: '拆除奇观',
    text: `${kingdom.name}下诏拆除${city.name}之奇观「${def.name}」，岁修之费遂省。`,
    refs: { kingdomId: kingdom.id, cityId: city.id, wonderId: def.id },
    importance: 2,
  });
  world.emit('wonderDemolished', { kingdomId: kingdom.id, cityId: city.id, wonderId: def.id, abandoned: false });
  return { ok: true, wonderId: def.id, cityId: city.id, def };
}

/** 对落成满 100 年的奇观按年收取岁修维护费（建造费用 × 5% 的金币与材料）；无力缴纳则荒废 */
export function chargeWonderMaintenance(world, kingdom, opts = {}) {
  const result = { charged: [], abandoned: [] };
  if (!world || !kingdom || !kingdom.alive) return result;
  for (const city of kingdomAliveCities(world, kingdom)) {
    for (const building of (city.buildings || []).slice()) {
      if (!building || building.type !== 'wonder') continue;
      const def = WONDER_BY_ID[building.wonderId];
      if (!def) continue;
      const builtYear = building.builtYear ?? world.year;
      if (world.year < builtYear + WONDER_MAINTENANCE_START_YEARS) continue;
      if (!opts.force && building.lastMaintenanceYear === world.year) continue;
      const cost = wonderMaintenanceCost(def);
      const totals = kingdomResourceTotals(world, kingdom);
      const canPay = (kingdom.treasury || 0) >= (cost.gold || 0)
        && (totals.wood || 0) >= (cost.wood || 0)
        && (totals.stone || 0) >= (cost.stone || 0)
        && (totals.iron || 0) >= (cost.iron || 0);
      if (!canPay) {
        removeWonderBuilding(world, kingdom, city, building);
        if (kingdom.ai) kingdom.ai.wonderCooldown = 12;
        result.abandoned.push({ cityId: city.id, wonderId: building.wonderId, cost });
        logEvent(world, {
          type: 'wonder',
          title: '奇观荒废',
          text: `${kingdom.name}国库与府库空虚，无力承担${city.name}奇观「${def.name}」岁修之费，奇观遂废。`,
          refs: { kingdomId: kingdom.id, cityId: city.id, wonderId: def.id },
          importance: 2,
        });
        world.emit('wonderDemolished', { kingdomId: kingdom.id, cityId: city.id, wonderId: def.id, abandoned: true });
        continue;
      }
      payWonderCost(world, kingdom, cost);
      building.lastMaintenanceYear = world.year;
      result.charged.push({ cityId: city.id, wonderId: building.wonderId, cost });
    }
  }
  return result;
}

/** 国王在可负担奇观中按国情选择一个（战时偏军力、民心低偏忠诚/律法、平时偏君威） */
export function pickWonderForKingdom(world, kingdom) {
  if (!kingdom || !kingdom.alive) return null;
  const options = [];
  for (const def of WONDERS) {
    if (canStartWonder(world, kingdom, def.id).ok) options.push(def);
  }
  if (!options.length) return null;
  const atWar = (world.wars || []).some((w) => w.active
    && ((w.attackers || []).includes(kingdom.id) || (w.defenders || []).includes(kingdom.id)));
  const cities = kingdomAliveCities(world, kingdom);
  const avgLoyalty = cities.length ? cities.reduce((s, c) => s + (c.loyalty ?? 50), 0) / cities.length : 50;
  const weight = (def) => {
    let s = 1;
    if (def.id === 'war_colossus' || def.id === 'armory_reliquary') s += atWar ? 3 : 0.3;
    if (def.id === 'unity_sanctum' || def.id === 'law_stele') s += avgLoyalty < 30 ? 3 : avgLoyalty < 120 ? 1.5 : 0.5;
    if (def.id === 'sky_altar' || def.id === 'triumphal_arch' || def.id === 'astral_observatory') s += atWar ? 0.5 : 1.5;
    return s;
  };
  if (world.rng && typeof world.rng.weighted === 'function') return world.rng.weighted(options, weight);
  return options[0];
}

/** 月度更新：推进在建奇观；每年初对满 100 年的奇观收岁修费；王国 AI 国王在财力允许时选择兴建 */
export function updateWonders(world, opts = {}) {
  if (!world) return;
  // 1) 在建奇观推进
  for (const city of world.cities || []) {
    if (!city.alive || !city.wonderProject) continue;
    const p = city.wonderProject;
    const def = WONDER_BY_ID[p.wonderId];
    const k = world.getKingdom(city.kingdomId);
    if (!def || !k || !k.alive || p.tile == null || world.map.owner[p.tile] !== city.id) {
      cancelWonderProject(world, city);
      continue;
    }
    const eff = techsUnlockedEffects(k.techs || []);
    const speed = Math.max(0.5, 1 + (eff.buildSpeedMul || 0));
    p.progress = Math.min(p.total, (p.progress || 0) + speed);
    if (p.progress >= p.total) completeWonder(world, city, p, def);
  }
  // 2) 每年初（1月）扣缴满 100 年奇观的岁修维护费
  if (world.month === 1) {
    for (const k of world.kingdoms || []) {
      if (k.alive) chargeWonderMaintenance(world, k);
    }
  }
  // 3) 国王选择建造：每国只能拥有/兴建一座奇观
  for (const k of world.kingdoms || []) {
    if (!k.alive || !WONDER_STAGES.has(k.stage)) continue;
    if (!k.ai) k.ai = {};
    if ((k.ai.wonderCooldown || 0) > 0) { k.ai.wonderCooldown--; continue; }
    if (listKingdomWonderProjects(world, k).length) continue;
    if (listKingdomWonders(world, k).length) continue;
    const chance = opts.startChance ?? 0.2;
    if (!opts.force && !world.rng.chance(chance)) continue;
    const choice = pickWonderForKingdom(world, k);
    if (!choice) continue;
    startWonderConstruction(world, k, choice.id, { byAI: true });
  }
}
