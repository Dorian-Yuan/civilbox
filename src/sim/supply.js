// 军队补给：本国/同盟国土地恢复速率、缺补给消耗，以及“能否靠携带补给抵达目标城市”的战前估算
import { TILE } from '../core/constants.js';
import { findPath } from '../world/pathfinding.js';
import { areAlliedKingdoms } from '../entities/kingdom.js';

export const MAX_SUPPLY = 60; // 军队补给上限
export const FIELD_START_SUPPLY = 55; // 出征军初始补给
export const OWN_SUPPLY_PER_DAY = 2.2; // 本国土地每日恢复
export const ALLY_SUPPLY_PER_DAY = 1.1; // 同盟国土地每日恢复（本国的一半）
export const SEA_SUPPLY_PER_DAY = -0.5; // 渡海每日消耗（陆地缺补给的一半）
export const FOREIGN_SUPPLY_PER_DAY = -1; // 非本国/同盟土地每日消耗

/** 某格土地为指定军队所属国提供的每日补给变化（正为恢复，负为消耗） */
export function tileSupplyRate(world, kingdomId, tile, opts = {}) {
  const map = world.map;
  const main = map.main[tile];
  if (main <= TILE.SHALLOW_WATER) return SEA_SUPPLY_PER_DAY;
  if (kingdomId == null) return FOREIGN_SUPPLY_PER_DAY;
  const cid = map.owner[tile];
  if (cid === -1) return FOREIGN_SUPPLY_PER_DAY;
  const city = world.getCity(cid);
  if (!city || !city.alive) return FOREIGN_SUPPLY_PER_DAY;
  const ownerK = world.getKingdom(city.kingdomId);
  if (!ownerK || !ownerK.alive) return FOREIGN_SUPPLY_PER_DAY;
  if (ownerK.id === kingdomId) return OWN_SUPPLY_PER_DAY;
  if (areAlliedKingdoms(world, kingdomId, ownerK.id)) return ALLY_SUPPLY_PER_DAY;
  return FOREIGN_SUPPLY_PER_DAY;
}

/** 供战前补给估算用的行军速度（与 armies.js terrainSpeed 一致：格/日） */
function supplyMoveSpeed(world, kingdom, tile) {
  const map = world.map;
  const main = map.main[tile];
  const sailing = !!(kingdom.techs || []).includes('sailing');
  let sp;
  switch (main) {
    case TILE.SOIL_LOW:
    case TILE.SOIL_HIGH:
      sp = 0.45; break;
    case TILE.SAND:
      sp = 0.34; break;
    case TILE.HILLS:
      sp = 0.24; break;
    case TILE.SHALLOW_WATER:
    case TILE.CLOSE_OCEAN:
    case TILE.DEEP_OCEAN:
      sp = sailing ? 0.72 : 0.28; break;
    default:
      return 0;
  }
  const cid = map.owner[tile];
  if (cid !== -1) {
    const oc = world.getCity(cid);
    if (oc && oc.kingdomId === kingdom.id) sp *= 1.25;
  }
  if (main <= TILE.SHALLOW_WATER && sailing) sp *= 1.15;
  return sp;
}

/**
 * 估算一支从 fromCity 出征、按标准 55 初始补给行军的部队能否靠携带补给抵达 toCity。
 * 沿寻路结果按地块速度累计天数：本国土地 +2.2/日、同盟国土地 +1.1/日（上限 60），
 * 海上 -0.5/日、其余土地 -1/日；补给在任何时刻降至 0 以下即视为无法维持到达。
 * @returns {{ok:boolean, reason?:string, days:number, remainingSupply:number, path:number[]}}
 */
export function estimateSupplyToCity(world, kingdom, fromCity, toCity, opts = {}) {
  if (!world || !kingdom || !fromCity || !toCity) {
    return { ok: false, reason: 'invalid', days: 0, remainingSupply: 0, path: [] };
  }
  const map = world.map;
  const sailing = !!(kingdom.techs || []).includes('sailing');
  const allowSea = opts.allowSea ?? sailing;
  const maxCost = opts.maxCost ?? (allowSea ? 520 : 220);
  const res = findPath(map, fromCity.center, toCity.center, {
    allowSea,
    maxCost,
    maxExpand: opts.maxExpand ?? 16000,
  });
  if (!res || !res.path || !res.path.length) {
    return { ok: false, reason: 'no_path', days: 0, remainingSupply: 0, path: [] };
  }
  let supply = opts.startSupply ?? FIELD_START_SUPPLY;
  const maxSupply = opts.maxSupply ?? MAX_SUPPLY;
  let days = 0;
  for (let i = 1; i < res.path.length; i++) {
    const tile = res.path[i];
    const sp = supplyMoveSpeed(world, kingdom, tile);
    if (!(sp > 0)) {
      return { ok: false, reason: 'impassable', days, remainingSupply: supply, path: res.path };
    }
    const dt = 1 / sp;
    days += dt;
    const rate = tileSupplyRate(world, kingdom.id, tile, opts);
    if (rate >= 0) {
      supply = Math.min(maxSupply, supply + rate * dt);
    } else {
      supply += rate * dt;
      if (supply <= 0) {
        return { ok: false, reason: 'supply_exhausted', days, remainingSupply: 0, path: res.path };
      }
    }
  }
  return { ok: supply > 0, days, remainingSupply: supply, path: res.path };
}

/** 攻守两国所有城市中距离最近的一对（欧氏距离，平局按城市 id 稳定排序） */
export function findNearestCityPair(world, attacker, defender) {
  if (!world || !attacker || !defender) return null;
  const map = world.map;
  const aCities = (attacker.cities || []).map((id) => world.getCity(id)).filter((c) => c && c.alive);
  const bCities = (defender.cities || []).map((id) => world.getCity(id)).filter((c) => c && c.alive);
  let best = null;
  for (const ca of aCities) {
    for (const cb of bCities) {
      const d = Math.hypot((ca.center % map.width) - (cb.center % map.width), Math.floor(ca.center / map.width) - Math.floor(cb.center / map.width));
      if (!best || d < best.d - 1e-9 || (Math.abs(d - best.d) < 1e-9 && (ca.id < best.from.id || (ca.id === best.from.id && cb.id < best.to.id)))) {
        best = { from: ca, to: cb, d };
      }
    }
  }
  return best;
}

/** 宣战条件：必须保证补给能够维持到达对方最近的城市 */
export function canSupplyReachEnemyNearestCity(world, attacker, defender, opts = {}) {
  const pair = findNearestCityPair(world, attacker, defender);
  if (!pair) return false;
  return estimateSupplyToCity(world, attacker, pair.from, pair.to, opts).ok;
}
