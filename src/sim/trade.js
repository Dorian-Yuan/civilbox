// 贸易系统：基于资源互补的商路（陆路/海路），带来金币、繁荣与外交
import { techsUnlockedEffects } from '../data/techs.js';
import { cityBuildingEffects } from './economy.js';
import { activeWonderEffects } from './wonders.js';
import { findPath } from '../world/pathfinding.js';
import { forNeighbors4 } from '../world/map_ops.js';
import { clamp, pairKey } from '../core/util.js';
import { logEvent } from './events.js';

export const TRADE_RESOURCES = ['food', 'wood', 'stone', 'iron'];
const RES_VALUE = { food: 2.2, wood: 1.6, stone: 1.6, iron: 4.5 };
const RES_NAME = { food: '粮食', wood: '木材', stone: '石料', iron: '铁矿' };
/** 异国商路金币系数（高于同国内陆商路：异国商路收益为国内的 1.5 倍） */
export const FOREIGN_TRADE_GOLD_MUL = 1.5;
/** 不平等商路每月固定贡金（胜者独享；败者分文不得） */
export const UNEQUAL_ROUTE_TRIBUTE = 8;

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

/** 都城商路权：当前都城与同国下属城市之间的专属商路，不计入普通商路容量约束 */
export function isCapitalRoute(world, route, city = null) {
  if (!route || !route.active || !route.capitalRoute) return false;
  const ca = world.getCity(route.a);
  const cb = world.getCity(route.b);
  if (!ca || !ca.alive || !cb || !cb.alive) return false;
  if (ca.kingdomId !== cb.kingdomId) return false;
  const k = world.getKingdom(ca.kingdomId);
  if (!k || !k.alive || !k.capitalCityId) return false;
  if (ca.id !== k.capitalCityId && cb.id !== k.capitalCityId) return false;
  if (city && city.id !== ca.id && city.id !== cb.id) return false;
  return true;
}

/** 为每个国家的都城与每座下属城市保留一条专属商路权（不计容量/新建配额/距离约束，仍走可达路径） */
function ensureCapitalRoutes(world, info) {
  const map = world.map;
  for (const k of world.kingdoms || []) {
    if (!k || !k.alive || !k.capitalCityId) continue;
    const cap = world.getCity(k.capitalCityId);
    if (!cap || !cap.alive || cap.kingdomId !== k.id) continue;
    const capInfo = info.get(cap.id);
    if (!capInfo || !capInfo.eff?.tradeUnlock) continue;
    for (const cid of k.cities || []) {
      if (cid === cap.id) continue;
      const city = world.getCity(cid);
      if (!city || !city.alive || city.kingdomId !== k.id) continue;
      const cityInfo = info.get(city.id);
      if (!cityInfo || !cityInfo.eff?.tradeUnlock) continue;
      const existing = world.routes.find((r) => r.active
        && ((r.a === cap.id && r.b === city.id) || (r.a === city.id && r.b === cap.id)));
      if (existing) {
        if (!existing.unequal && !existing.capitalRoute) existing.capitalRoute = true;
        continue;
      }
      const pa = capInfo.profile;
      const pb = cityInfo.profile;
      let aGives = null;
      let bGives = null;
      let aScore = 0;
      let bScore = 0;
      for (const r of TRADE_RESOURCES) {
        if (pa.surplus[r] > 0 && pb.need[r] > 0) {
          const s = Math.min(pa.surplus[r], pb.need[r] + 10);
          if (s > aScore) { aScore = s; aGives = r; }
        }
        if (pb.surplus[r] > 0 && pa.need[r] > 0) {
          const s = Math.min(pb.surplus[r], pa.need[r] + 10);
          if (s > bScore) { bScore = s; bGives = r; }
        }
      }
      if (!aGives) aGives = TRADE_RESOURCES.find((r) => pa.surplus[r] > 0 || pb.need[r] > 0) || null;
      if (!bGives) bGives = TRADE_RESOURCES.find((r) => pb.surplus[r] > 0 || pa.need[r] > 0) || null;
      if (!aGives) aGives = TRADE_RESOURCES.find((r) => (cap.resources?.[r] || 0) > 15) || null;
      if (!bGives) bGives = TRADE_RESOURCES.find((r) => (city.resources?.[r] || 0) > 15) || null;
      const seaCostReduce = Math.max(capInfo.eff?.seaCostReduce || 0, cityInfo.eff?.seaCostReduce || 0);
      const seaCostMul = Math.max(0.25, 1 - seaCostReduce);
      // 都城商路权不走普通商路范围/容量/每月新建上限限制，只要求两城之间存在可通行路径（可跨海）
      const path = findPath(map, cap.center, city.center, {
        allowSea: true,
        maxCost: 9999,
        maxExpand: 40000,
        seaCostMul,
      });
      if (!path) continue;
      const route = {
        id: world.nextId('route'),
        a: cap.id,
        b: city.id,
        aGives,
        bGives,
        sea: path.seaUsed,
        path: path.path,
        length: path.path.length,
        active: true,
        establishedYear: world.year,
        endedYear: null,
        totalGold: 0,
        capitalRoute: true,
      };
      world.routes.push(route);
      world.routeById.set(route.id, route);
    }
  }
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
      // 不平等（强开）商路无需贸易协定；但若两国再起战端则中断
      if (atWarBetween(world, ka.id, kb.id) || (!route.unequal && !hasTradeAgreement(world, ka.id, kb.id))) {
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
    const activeRoutes = world.routes.filter((r) => r.active && (r.a === city.id || r.b === city.id));
    const exemptCount = activeRoutes.filter((r) => isCapitalRoute(world, r)).length;
    // 都城商路权不计入普通商路容量占用
    const activeCount = activeRoutes.length - exemptCount;
    const profile = cityTradeProfile(world, city, kingdom, eff, fx);
    const wfx = activeWonderEffects(world, kingdom);
    const rangeMul = (1 + (eff.tradeRangeMul || 0) + (wfx.tradeRangeMul || 0)) * Math.max(1, city.local?.tradeRange || 1);
    info.set(city.id, { capacity, activeCount, profile, range: 26 * rangeMul, eff, fx, wfx, kingdom });
    city.local.tradeRouteCap = capacity + exemptCount;
    city.local.tradeRoutes = activeRoutes.length;
  }

  // 2.5) 都城—下属城市专属商路权：不计容量与普通商路约束，优先保证存在
  ensureCapitalRoutes(world, info);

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
    const foreignMul = ka.id !== kb.id ? FOREIGN_TRADE_GOLD_MUL : 1;
    const wfxA = activeWonderEffects(world, ka);
    const wfxB = activeWonderEffects(world, kb);
    if (route.unequal) {
      // 不平等商路：胜者（受益国）独得全部商路收益与固定贡金，败者分文不得
      const benId = route.beneficiaryKingdomId;
      const benK = benId === ka.id ? ka : benId === kb.id ? kb : ka;
      const benC = benId === kb.id ? cb : ca;
      const benWonderTrade = benK.id === ka.id ? (wfxA.tradeGoldMul || 0) : (wfxB.tradeGoldMul || 0);
      const baseGold = (tradeValue > 0 ? tradeValue * (0.055 + 0.04) : 0) * foreignMul * (1 + benWonderTrade);
      const tribute = UNEQUAL_ROUTE_TRIBUTE;
      const gain = baseGold + tribute;
      // 商路金币先计入城市待上缴收入，由 economy 按忠诚度/行政损耗折算后入国库
      benC.local.tradeGoldLast = (benC.local.tradeGoldLast || 0) + gain;
      route.totalGold = (route.totalGold || 0) + gain;
      route.beneficiaryGoldTotal = (route.beneficiaryGoldTotal || 0) + gain;
    } else if (tradeValue > 0) {
      const goldA = tradeValue * 0.055 * (1 + (effA.tradeGoldMul || 0) + (effA.goldMul || 0) * 0.3) * foreignMul * (1 + (wfxA.tradeGoldMul || 0));
      const goldB = tradeValue * 0.04 * (1 + (effB.tradeGoldMul || 0) + (effB.goldMul || 0) * 0.3) * foreignMul * (1 + (wfxB.tradeGoldMul || 0));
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

/** 计算城市商路范围（与 updateTrade 内公式一致） */
export function cityTradeRange(world, city, kingdom) {
  const eff = techsUnlockedEffects(kingdom.techs || []);
  const wfx = activeWonderEffects(world, kingdom);
  const rangeMul = (1 + (eff.tradeRangeMul || 0) + (wfx.tradeRangeMul || 0)) * Math.max(1, city.local?.tradeRange || 1);
  return { range: 26 * rangeMul, eff, wfx };
}

/**
 * 强开商路（战争结果选项）：胜者与败者之间距离符合条件时，建立不平等商路。
 * 胜者持续赚取全部收益与固定贡金，败者无法从该商路赚钱。
 * @returns {{ok:boolean, route?:object, reason?:string}}
 */
export function createUnequalTradeRoute(world, winnerId, loserId, opts = {}) {
  const winner = world.getKingdom(winnerId);
  const loser = world.getKingdom(loserId);
  if (!winner || !winner.alive || !loser || !loser.alive) return { ok: false, reason: '国家不存' };
  if (winnerId === loserId) return { ok: false, reason: '同一国家' };
  if (atWarBetween(world, winnerId, loserId)) return { ok: false, reason: '两国仍在交战' };
  // 已有进行中的不平等商路则直接复用
  const existing = (world.routes || []).find((r) => r.active && r.unequal && r.beneficiaryKingdomId === winnerId && r.payerKingdomId === loserId);
  if (existing) return { ok: true, route: existing, reason: '已有不平等商路' };

  const map = world.map;
  const citiesA = (winner.cities || []).map((id) => world.getCity(id)).filter((c) => c && c.alive);
  const citiesB = (loser.cities || []).map((id) => world.getCity(id)).filter((c) => c && c.alive);
  if (!citiesA.length || !citiesB.length) return { ok: false, reason: '无可用城市' };

  const pairCache = new Map();
  const infoOf = (city, k) => {
    if (pairCache.has(city.id)) return pairCache.get(city.id);
    const eff = techsUnlockedEffects(k.techs || []);
    const fx = cityBuildingEffects(city);
    const { range } = cityTradeRange(world, city, k);
    const profile = cityTradeProfile(world, city, k, eff, fx);
    const v = { eff, fx, range, profile };
    pairCache.set(city.id, v);
    return v;
  };

  let best = null;
  for (const ca of citiesA) {
    const ia = infoOf(ca, winner);
    for (const cb of citiesB) {
      const ib = infoOf(cb, loser);
      if ((world.routes || []).some((r) => r.active && ((r.a === ca.id && r.b === cb.id) || (r.a === cb.id && r.b === ca.id)))) continue;
      const dx = (ca.center % map.width) - (cb.center % map.width);
      const dy = Math.floor(ca.center / map.width) - Math.floor(cb.center / map.width);
      const d = Math.hypot(dx, dy);
      const minRange = Math.min(ia.range, ib.range);
      if (d > minRange * 1.15) continue;
      const seaAllowed = ia.profile.canSea && ib.profile.canSea;
      const seaCostReduce = Math.max(ia.eff?.seaCostReduce || 0, ib.eff?.seaCostReduce || 0);
      const seaCostMul = Math.max(0.25, 1 - seaCostReduce);
      const path = findPath(map, ca.center, cb.center, {
        allowSea: seaAllowed,
        maxCost: minRange * 1.5,
        maxExpand: 4000,
        seaCostMul,
      });
      if (!path) continue;
      if (path.path.length > minRange * 1.5) continue;
      // 选取互补货物；若双方无互补则取各自富余货品以维持商路货流
      let aGives = null;
      let bGives = null;
      let bestScore = -1;
      for (const r of TRADE_RESOURCES) {
        const sa = ia.profile.surplus[r] > 0 && ib.profile.need[r] > 0 ? Math.min(ia.profile.surplus[r], ib.profile.need[r] + 10) : 0;
        if (sa > bestScore) { bestScore = sa; aGives = sa > 0 ? r : aGives; }
        const sb = ib.profile.surplus[r] > 0 && ia.profile.need[r] > 0 ? Math.min(ib.profile.surplus[r], ia.profile.need[r] + 10) : 0;
        if (sb > bestScore) { bestScore = sb; bGives = sb > 0 ? r : bGives; }
      }
      if (!aGives) aGives = TRADE_RESOURCES.find((r) => ia.profile.surplus[r] > 0) || null;
      if (!bGives) bGives = TRADE_RESOURCES.find((r) => ib.profile.surplus[r] > 0) || null;
      const score = -d;
      if (!best || score > best.score) best = { ca, cb, path, d, aGives, bGives, score };
    }
  }
  if (!best) return { ok: false, reason: '距离过远或海路不通' };

  const route = {
    id: world.nextId('route'),
    a: best.ca.id,
    b: best.cb.id,
    aGives: best.aGives,
    bGives: best.bGives,
    sea: best.path.seaUsed,
    path: best.path.path,
    length: best.path.path.length,
    active: true,
    establishedYear: world.year,
    endedYear: null,
    totalGold: 0,
    unequal: true,
    beneficiaryKingdomId: winnerId,
    payerKingdomId: loserId,
    forcedByWarId: opts.warId ?? null,
  };
  world.routes.push(route);
  world.routeById.set(route.id, route);
  if (!opts.silent) {
    logEvent(world, {
      type: 'trade',
      title: '强开商路',
      text: `${winner.name}强令${loser.name}开通${best.ca.name}至${best.cb.name}商路，${winner.name}独攫其利，${loser.name}分文不得。`,
      refs: { cityId: best.ca.id, kingdomId: winnerId, warId: opts.warId },
      importance: 2,
    });
  }
  world.emit('tradeRouteCreated', route);
  return { ok: true, route };
}
