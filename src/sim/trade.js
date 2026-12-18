// 贸易系统：基于资源互补的商路（陆路/海路），带来金币、繁荣与外交
import { techsUnlockedEffects } from '../data/techs.js';
import { cityBuildingEffects } from './economy.js';
import { findPath } from '../world/pathfinding.js';
import { forNeighbors4 } from '../world/map_ops.js';
import { clamp, pairKey } from '../core/util.js';
import { logEvent } from './events.js';

export const TRADE_RESOURCES = ['food', 'wood', 'stone', 'iron'];
const RES_VALUE = { food: 2.2, wood: 1.6, stone: 1.6, iron: 4.5 };
const RES_NAME = { food: '粮食', wood: '木材', stone: '石料', iron: '铁矿' };

export function hasTradeAgreement(world, a, b) {
  const key = pairKey(a, b);
  return (world.tradeAgreements || []).includes(key);
}

export function setTradeAgreement(world, a, b, on = true) {
  if (!world.tradeAgreements) world.tradeAgreements = [];
  const key = pairKey(a, b);
  const i = world.tradeAgreements.indexOf(key);
  if (on && i < 0) world.tradeAgreements.push(key);
  if (!on && i >= 0) world.tradeAgreements.splice(i, 1);
  if (!on) {
    for (const r of world.routes) {
      if (!r.active) continue;
      const ca = world.getCity(r.a);
      const cb = world.getCity(r.b);
      if (!ca || !cb) continue;
      if ((ca.kingdomId === a && cb.kingdomId === b) || (ca.kingdomId === b && cb.kingdomId === a)) {
        r.active = false;
        r.endedYear = world.year;
      }
    }
  }
}

export function atWarBetween(world, a, b) {
  if (a === b) return false;
  for (const w of world.wars) {
    if (!w.active) continue;
    if (w.attackers.includes(a) && w.defenders.includes(b)) return true;
    if (w.attackers.includes(b) && w.defenders.includes(a)) return true;
  }
  return false;
}

function cityIsCoastal(world, city) {
  const map = world.map;
  for (const i of city.tiles) {
    let coast = false;
    forNeighbors4(map, i, (j) => {
      if (map.main[j] <= 2) coast = true;
    });
    if (coast) return true;
  }
  return false;
}

function cityTradeProfile(world, city, kingdom, eff, fx) {
  const prod = city.production;
  const res = city.resources;
  const surplus = {};
  const need = {};
  for (const r of TRADE_RESOURCES) {
    if (r === 'food') {
      const keep = (prod?.food?.cons || city.pop * 0.3) * 4 + 60;
      surplus[r] = Math.max(0, (res.food || 0) - keep);
      need[r] = Math.max(0, (prod?.food?.cons || city.pop * 0.3) * 2.2 - (res.food || 0));
    } else {
      const prodR = prod?.[r]?.prod || 0;
      const keep = 15 + prodR * 1.2;
      surplus[r] = Math.max(0, (res[r] || 0) - keep);
      need[r] = res[r] < 20 ? 20 - (res[r] || 0) : 0;
    }
  }
  const coastal = cityIsCoastal(world, city);
  const canSea = coastal && ((fx.seaTrade) || (kingdom.techs || []).includes('sailing'));
  return { surplus, need, coastal, canSea };
}

function routeExists(world, a, b) {
  return world.routes.some((r) => r.active && ((r.a === a && r.b === b) || (r.a === b && r.b === a)));
}

/** 月度贸易更新：维护商路、结算货物与金币 */
export function updateTrade(world) {
  const map = world.map;
  // 1) 校验已有商路
  for (const route of world.routes) {
    if (!route.active) continue;
    const ca = world.getCity(route.a);
    const cb = world.getCity(route.b);
    if (!ca || !ca.alive || !cb || !cb.alive) { route.active = false; route.endedYear = world.year; continue; }
    const ka = world.getKingdom(ca.kingdomId);
    const kb = world.getKingdom(cb.kingdomId);
    if (!ka || !ka.alive || !kb || !kb.alive) { route.active = false; route.endedYear = world.year; continue; }
    if (ka.id !== kb.id) {
      if (atWarBetween(world, ka.id, kb.id) || !hasTradeAgreement(world, ka.id, kb.id)) {
        route.active = false; route.endedYear = world.year; continue;
      }
    }
  }

  // 2) 城市贸易容量与状态
  const info = new Map();
  for (const city of world.cities) {
    if (!city.alive) continue;
    const kingdom = world.getKingdom(city.kingdomId);
    if (!kingdom || !kingdom.alive) continue;
    const eff = techsUnlockedEffects(kingdom.techs || []);
    if (!eff.tradeUnlock) {
      info.set(city.id, { capacity: 0 });
      continue;
    }
    const fx = cityBuildingEffects(city);
    const stageIdx = ['tribe', 'city', 'kingdom', 'empire'].indexOf(kingdom.stage);
    const capacity = Math.min(5, 1 + Math.floor(fx.tradeRoutes || 0) + (stageIdx >= 2 ? 1 : 0));
    const activeCount = world.routes.filter((r) => r.active && (r.a === city.id || r.b === city.id)).length;
    const profile = cityTradeProfile(world, city, kingdom, eff, fx);
    const rangeMul = (1 + (eff.tradeRangeMul || 0)) * Math.max(1, city.local?.tradeRange || 1);
    info.set(city.id, { capacity, activeCount, profile, range: 26 * rangeMul, eff, fx, kingdom });
    city.local.tradeRouteCap = capacity;
    city.local.tradeRoutes = activeCount;
  }

  // 3) 建立新商路（每月少量）
  let created = 0;
  const cities = world.cities.filter((c) => c.alive && (info.get(c.id)?.capacity || 0) > 0);
  for (const city of cities) {
    if (created >= 3) break;
    const ia = info.get(city.id);
    if (!ia || ia.activeCount >= ia.capacity) continue;
    if ((city.local?.tradeCooldown || 0) > 0) continue;
    city.local.tradeCooldown = 1;
    const va = ia.profile;
    if (!TRADE_RESOURCES.some((r) => va.surplus[r] > 0) && !TRADE_RESOURCES.some((r) => va.need[r] > 0)) continue;
    let best = null;
    for (const other of cities) {
      if (other.id === city.id) continue;
      const ib = info.get(other.id);
      if (!ib || ib.activeCount >= ib.capacity) continue;
      const kb = ib.kingdom;
      if (kb.id !== ia.kingdom.id) {
        if (!hasTradeAgreement(world, ia.kingdom.id, kb.id)) continue;
        if (atWarBetween(world, ia.kingdom.id, kb.id)) continue;
        if ((world.truces?.[pairKey(ia.kingdom.id, kb.id)] || 0) > 0 && false) continue;
      }
      if (routeExists(world, city.id, other.id)) continue;
      const dx = (city.center % map.width) - (other.center % map.width);
      const dy = Math.floor(city.center / map.width) - Math.floor(other.center / map.width);
      const d = Math.hypot(dx, dy);
      if (d > Math.min(ia.range, ib.range) * 1.15) continue;
      const vb = ib.profile;
      let aGives = null;
      let aScore = 0;
      let bGives = null;
      let bScore = 0;
      for (const r of TRADE_RESOURCES) {
        if (va.surplus[r] > 0 && vb.need[r] > 0) {
          const s = Math.min(va.surplus[r], vb.need[r] + 10);
          if (s > aScore) { aScore = s; aGives = r; }
        }
        if (vb.surplus[r] > 0 && va.need[r] > 0) {
          const s = Math.min(vb.surplus[r], va.need[r] + 10);
          if (s > bScore) { bScore = s; bGives = r; }
        }
      }
      // 同国之间可用单向互补；异国需有来有往或明显互补
      if (!aGives && !bGives) continue;
      const score = (aGives ? 1 : 0) + (bGives ? 1 : 0) + (aScore + bScore) * 0.02 - d * 0.01;
      if (!best || score > best.score) best = { other, ib, score, aGives, bGives, d };
    }
    if (!best) continue;
    const seaAllowed = (ia.profile.canSea && best.ib.profile.canSea);
    // 航海术（seaCostReduce）降低海上航段寻路成本：任一方掌握即可让该商路受益
    const seaCostReduce = Math.max(ia.eff?.seaCostReduce || 0, best.ib.eff?.seaCostReduce || 0);
    const seaCostMul = Math.max(0.25, 1 - seaCostReduce);
    const path = findPath(map, city.center, best.other.center, {
      allowSea: seaAllowed,
      maxCost: Math.min(ia.range, best.ib.range) * 1.5,
      maxExpand: 4000,
      seaCostMul,
    });
    if (!path) continue;
    if (path.path.length > Math.min(ia.range, best.ib.range) * 1.5) continue;
    const route = {
      id: world.nextId('route'),
      a: city.id,
      b: best.other.id,
      aGives: best.aGives,
      bGives: best.bGives,
      sea: path.seaUsed,
      path: path.path,
      length: path.path.length,
      active: true,
      establishedYear: world.year,
      endedYear: null,
      totalGold: 0,
    };
    world.routes.push(route);
    world.routeById.set(route.id, route);
    created++;
    ia.activeCount++;
    best.ib.activeCount++;
    city.local.tradeCooldown = 4;
    best.other.local.tradeCooldown = 3;
    city.local.tradeRoutes = ia.activeCount;
    best.other.local.tradeRoutes = best.ib.activeCount;
    // 首次异国商路事件
    const pair = pairKey(ia.kingdom.id, kbId(best.other, world));
    if (ia.kingdom.id !== kbId(best.other, world)) {
      const key = `${pair}|trade`;
      if (!world.flags[key]) {
        world.flags[key] = true;
        logEvent(world, {
          type: 'trade',
          title: '商路初通',
          text: `${city.name}与${best.other.name}之间商路初通，${RES_NAME[best.aGives || best.bGives]}等货物流通四方。`,
          refs: { cityId: city.id, kingdomId: ia.kingdom.id },
          importance: 1,
        });
      }
    }
  }

  // 4) 结算商路货物与金币
  for (const route of world.routes) {
    if (!route.active) continue;
    const ca = world.getCity(route.a);
    const cb = world.getCity(route.b);
    if (!ca || !cb) continue;
    const ka = world.getKingdom(ca.kingdomId);
    const kb = world.getKingdom(cb.kingdomId);
    if (!ka || !kb) continue;
    const effA = techsUnlockedEffects(ka.techs || []);
    const effB = techsUnlockedEffects(kb.techs || []);
    const base = 10 + Math.min(10, Math.floor(route.length / 6));
    let tradeValue = 0;
    const capB = cb.production?.foodCap || 400;
    const capA = ca.production?.foodCap || 400;
    if (route.aGives && ca.resources[route.aGives] > 15) {
      const amt = Math.min(base, Math.floor(ca.resources[route.aGives] - 12));
      if (amt > 0) {
        ca.resources[route.aGives] -= amt;
        const cap = route.aGives === 'food' ? capB : 450;
        cb.resources[route.aGives] = Math.min(cap, (cb.resources[route.aGives] || 0) + amt * 0.9);
        tradeValue += amt * RES_VALUE[route.aGives];
      }
    }
    if (route.bGives && cb.resources[route.bGives] > 15) {
      const amt = Math.min(base, Math.floor(cb.resources[route.bGives] - 12));
      if (amt > 0) {
        cb.resources[route.bGives] -= amt;
        const cap = route.bGives === 'food' ? capA : 450;
        ca.resources[route.bGives] = Math.min(cap, (ca.resources[route.bGives] || 0) + amt * 0.9);
        tradeValue += amt * RES_VALUE[route.bGives];
      }
    }
    if (tradeValue > 0) {
      const goldA = tradeValue * 0.055 * (1 + (effA.tradeGoldMul || 0) + (effA.goldMul || 0) * 0.3);
      const goldB = tradeValue * 0.04 * (1 + (effB.tradeGoldMul || 0) + (effB.goldMul || 0) * 0.3);
      ka.treasury = (ka.treasury || 0) + goldA;
      kb.treasury = (kb.treasury || 0) + goldB;
      ca.local.tradeGoldLast = (ca.local.tradeGoldLast || 0) + goldA;
      cb.local.tradeGoldLast = (cb.local.tradeGoldLast || 0) + goldB;
      route.totalGold = (route.totalGold || 0) + goldA + goldB;
    }
  }

  // 5) 刷新贸易路线计数
  for (const city of world.cities) {
    if (!city.alive) continue;
    const cnt = world.routes.filter((r) => r.active && (r.a === city.id || r.b === city.id)).length;
    city.local.tradeRoutes = cnt;
    if (city.local.tradeCooldown > 0) city.local.tradeCooldown--;
  }
}

function kbId(city, world) {
  return city.kingdomId;
}

export function routesOfCity(world, cityId) {
  return world.routes.filter((r) => r.active && (r.a === cityId || r.b === cityId));
}
