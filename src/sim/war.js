// 战争：宣战、占领城市、战争分数、WorldBox 原版停战议和与 GodBox 和谈割地
import { genWarName } from '../data/naming.js';
import { logEvent } from './events.js';
import { pairKey, clamp } from '../core/util.js';
import { transferCity, findBuildingTile, citiesOfKingdom } from '../entities/city.js';
import { finalizeKingdomEnd, checkKingdomAlive } from './succession.js';
import { disbandArmy } from './battle.js';
import { addPersonPrestige } from './prestige.js';
import { cancelBuildProject } from './building_ai.js';

// 原版 WorldBox SimGlobalAsset & GodBox PeaceLandCession 常量
export const WAR_STOP_MIN_AGE_YEARS = 10; // SimGlobals.m.minimum_age_before_war_stop
export const WAR_TRUCE_YEARS = 5; // SimGlobals.m.minimum_years_between_wars
export const DEFAULT_PEACE_LAND_CESSION_CHANCE = 0.25; // GodBox 和谈割地默认 25%

export function hasTruce(world, a, b) {
  if (a === b) return false;
  const end = world.truces?.[pairKey(a, b)] ?? -1;
  return end > world.dayIndex;
}

export function setTruce(world, a, b, years = WAR_TRUCE_YEARS) {
  if (!world.truces) world.truces = {};
  world.truces[pairKey(a, b)] = world.dayIndex + 360 * years;
}

/** 原版 WarTypeLibrary.can_end_with_plot：驱虎吞狼（whisper）不可靠 AI 密议息兵结束 */
export function warCanEndWithPlot(war) {
  if (!war) return false;
  return war.type !== 'whisper';
}

/** 原版 Kingdom.getArmy()：统计王国所有在世可战兵员（城防驻军 + 野战征军） */
export function kingdomWarriorsCount(world, kingdomId) {
  let n = 0;
  for (const a of world.armies || []) {
    if (!a.alive || a.kingdomId !== kingdomId) continue;
    for (const u of a.units || []) {
      const p = world.getPerson(u.pid);
      if (p && p.alive) n++;
    }
  }
  return n;
}

/** 原版 War.countAttackersWarriors() */
export function warAttackersWarriors(world, war) {
  let n = 0;
  for (const id of war?.attackers || []) {
    const k = world.getKingdom(id);
    if (k && k.alive) n += kingdomWarriorsCount(world, id);
  }
  return n;
}

/** 原版 War.countDefendersWarriors() */
export function warDefendersWarriors(world, war) {
  let n = 0;
  for (const id of war?.defenders || []) {
    const k = world.getKingdom(id);
    if (k && k.alive) n += kingdomWarriorsCount(world, id);
  }
  return n;
}

/** 原版 DiplomacyHelpers.isThereActiveCityConquest(main_attacker, main_defender) */
export function isThereActiveCityConquest(world, kA, kB) {
  if (!kA || !kB) return false;
  for (const cid of kA.cities || []) {
    const c = world.getCity(cid);
    if (c && c.alive && (c.captureTicks || 0) > 0 && c.beingCapturedBy === kB.id) return true;
  }
  for (const cid of kB.cities || []) {
    const c = world.getCity(cid);
    if (c && c.alive && (c.captureTicks || 0) > 0 && c.beingCapturedBy === kA.id) return true;
  }
  return false;
}

/**
 * 原版 DiplomacyHelpers.isThereFightBetween(main_attacker, main_defender)：
 * 若两主战国间存在进行中的战役，或任一方征军正位于敌国城域领土内，则视为战事胶着不可求和。
 */
export function isThereFightBetween(world, kA, kB) {
  if (!kA || !kB) return false;
  for (const b of world.battles || []) {
    if (!b || !b.active) continue;
    const ka = b.sides?.[0]?.kingdomId;
    const kb = b.sides?.[1]?.kingdomId;
    if ((ka === kA.id && kb === kB.id) || (ka === kB.id && kb === kA.id)) return true;
  }
  const map = world.map;
  if (!map?.owner) return false;
  for (const a of world.armies || []) {
    if (!a.alive || a.kind !== 'field' || a.state === 'routing' || !(a.units?.length > 0)) continue;
    if (a.kingdomId !== kA.id && a.kingdomId !== kB.id) continue;
    const tx = Math.floor(a.x);
    const ty = Math.floor(a.y);
    if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) continue;
    const ownerCityId = map.owner[ty * map.width + tx];
    if (ownerCityId === -1) continue;
    const oc = world.getCity(ownerCityId);
    if (!oc || !oc.alive) continue;
    if (a.kingdomId === kA.id && oc.kingdomId === kB.id) return true;
    if (a.kingdomId === kB.id && oc.kingdomId === kA.id) return true;
  }
  return false;
}

/** 原版 War.isActive()：仅检查参战方存续（无人工时间截断、无战分自动求和） */
export function isWarNaturallyActive(world, war) {
  if (!war || !war.active) return false;
  const mainA = world.getKingdom(war.mainAttackerId ?? war.attackers?.[0]);
  const mainD = world.getKingdom(war.mainDefenderId ?? war.defenders?.[0]);
  if (!mainA || !mainA.alive || !mainD || !mainD.alive) return false;
  const ageYears = Math.max(0, (world.dayIndex - (war.startDay || 0)) / 360);
  if (ageYears > 10) {
    if (citiesOfKingdom(world, mainA).length === 0) return false;
    if (citiesOfKingdom(world, mainD).length === 0) return false;
  }
  const aliveA = (war.attackers || []).some((id) => world.getKingdom(id)?.alive);
  const aliveD = (war.defenders || []).some((id) => world.getKingdom(id)?.alive);
  return aliveA && aliveD;
}

export function getActiveWarBetween(world, a, b) {
  if (a === b) return null;
  for (const w of world.wars) {
    if (!w.active) continue;
    const opp = (w.attackers.includes(a) && w.defenders.includes(b)) || (w.defenders.includes(a) && w.attackers.includes(b));
    if (opp) return w;
  }
  return null;
}

export function isAtWarPair(world, a, b) {
  return !!getActiveWarBetween(world, a, b);
}

export function warsOf(world, kingdomId) {
  return world.wars.filter((w) => w.active && (w.attackers.includes(kingdomId) || w.defenders.includes(kingdomId)));
}

export function isAtWar(world, kingdomId) {
  return warsOf(world, kingdomId).length > 0;
}

export function warEnemyKingdoms(world, kingdomId) {
  const set = new Set();
  for (const w of world.wars) {
    if (!w.active) continue;
    if (w.attackers.includes(kingdomId)) for (const d of w.defenders) set.add(d);
    else if (w.defenders.includes(kingdomId)) for (const d of w.attackers) set.add(d);
  }
  set.delete(kingdomId);
  return set;
}

function gatherSide(world, rootId, excludeSet) {
  const side = new Set([rootId]);
  const add = (id) => {
    if (!id || excludeSet.has(id) || side.has(id)) return;
    const k = world.getKingdom(id);
    if (k && k.alive) side.add(id);
  };
  // 同盟
  const root = world.getKingdom(rootId);
  for (const al of world.alliances) {
    if (!al.active) continue;
    if (al.members.includes(rootId)) {
      for (const m of al.members) add(m);
    }
  }
  // 宗藩：宗主与附庸同侧
  for (const [vassalId, v] of Object.entries(world.vassals || {})) {
    const vid = Number(vassalId);
    if (vid === rootId || side.has(vid)) {
      add(v.suzerainId);
      add(vid);
    }
    if (v.suzerainId === rootId) add(vid);
  }
  // 附庸的附庸/同盟的附庸（一轮）
  const snapshot = [...side];
  for (const id of snapshot) {
    for (const [vassalId, v] of Object.entries(world.vassals || {})) {
      if (v.suzerainId === id) add(Number(vassalId));
    }
  }
  return side;
}

/**
 * 宣战
 * type: 'conquest' | 'spite' | 'rebellion' | 'inspire' | 'whisper'
 */
function snapshotWarSides(world, war) {
  const totals = { attackers: { pop: 0, cities: 0, troops: 0 }, defenders: { pop: 0, cities: 0, troops: 0 } };
  for (const side of ['attackers', 'defenders']) {
    for (const id of war[side] || []) {
      const k = world.getKingdom(id);
      if (!k || !k.alive) continue;
      for (const cid of k.cities || []) {
        const c = world.getCity(cid);
        if (c && c.alive) {
          totals[side].pop += c.pop || 0;
          totals[side].cities++;
        }
      }
      for (const a of world.armies || []) {
        if (a.alive && a.kingdomId === id) totals[side].troops += a.units?.length || 0;
      }
    }
  }
  return totals;
}

export function declareWar(world, attackerId, defenderId, type = 'conquest', opts = {}) {
  if (attackerId === defenderId) return null;
  const attacker = world.getKingdom(attackerId);
  const defender = world.getKingdom(defenderId);
  if (!attacker || !defender || !attacker.alive || !defender.alive) return null;
  const existing = getActiveWarBetween(world, attackerId, defenderId);
  if (existing) return existing;
  if (!opts.ignoreTruce && hasTruce(world, attackerId, defenderId)) return null;

  const defendersSet = gatherSide(world, defenderId, new Set());
  const attackersSet = gatherSide(world, attackerId, defendersSet);
  // 防止同一国两边参战：优先从防守方移除冲突国
  for (const id of attackersSet) defendersSet.delete(id);
  const attackers = [...attackersSet];
  const defenders = [...defendersSet];

  const nameKey = type === 'rebellion' ? 'rebellion' : type === 'inspire' ? 'inspire' : type === 'whisper' ? 'spite' : type === 'spite' ? 'spite' : 'conquest';
  const nameKingdom = (type === 'rebellion' || type === 'inspire') ? defender : attacker;
  const name = genWarName(world.rng, nameKey, nameKingdom.name);
  const war = {
    id: world.nextId('war'),
    name,
    type,
    attackers,
    defenders,
    mainAttackerId: attackerId,
    mainDefenderId: defenderId,
    startYear: world.year,
    startMonth: world.month,
    startDay: world.dayIndex,
    endYear: null,
    endMonth: null,
    active: true,
    score: 0,
    battles: [],
    casualties: {},
    occupied: [],
    startTotals: null,
    endTotals: null,
    result: null,
  };
  war.startTotals = snapshotWarSides(world, war);
  world.wars.push(war);
  world.warById.set(war.id, war);

  for (const a of attackers) {
    for (const d of defenders) {
      world.relations[pairKey(a, d)] = Math.min(world.relations[pairKey(a, d)] ?? 0, -65);
    }
  }
  for (const k of [...attackers, ...defenders].map((id) => world.getKingdom(id)).filter(Boolean)) {
    if (!k.history.wars) k.history.wars = [];
    k.history.wars.push(war.id);
    if (k.reign) k.reign.warCount = (k.reign.warCount || 0) + 1;
    if (k.ai) k.ai.armyCooldown = 0;
  }
  if (!opts.silentLog) {
    const rebelText = type === 'rebellion'
      ? `${defender.name}举义旗以抗${attacker.name}，号「${war.name}」。`
      : type === 'inspire'
        ? `${attacker.name}向${defender.name}举兵起事，号「${war.name}」。`
        : `${attacker.name}向${defender.name}宣战，号「${war.name}」。`;
    logEvent(world, {
      type: 'war',
      title: type === 'rebellion' ? '义旗既举' : type === 'inspire' ? '举兵起事' : '宣战',
      text: `${rebelText}${attackers.length + defenders.length > 2 ? '盟邦亦被卷入。' : ''}`,
      refs: { warId: war.id, kingdomId: attackerId },
      importance: 2,
    });
  }
  world.emit('warStart', war);
  return war;
}

/**
 * 攻占城市（占领值满后调用）
 * - army 可为空：由 capture.js 按城域控制点完成后调用，opts.kingdomId 指定受城之国
 * - opts.capturingKingdomId 为实际攻取者（同盟战争时受城者可能为战事主战领袖）
 */
export function captureCity(world, army, city, opts = {}) {
  if (!city || !city.alive) return false;
  const capturedBy = (opts.kingdomId != null ? world.getKingdom(opts.kingdomId) : null) || (army ? world.getKingdom(army.kingdomId) : null);
  const oldK = world.getKingdom(city.kingdomId);
  if (!capturedBy || !capturedBy.alive || !oldK || oldK.id === capturedBy.id) return false;
  const wasCapital = oldK.capitalCityId === city.id;
  // 取消未完工程（退回预留地块）
  if (city.buildProject) {
    cancelBuildProject(world, city);
  }
  // 原版 removeSoldiers：城内守军解散、兵卒归农（随后随城改隶新国）
  for (const a of world.armies.slice()) {
    if (a.alive && a.kind === 'garrison' && a.homeCityId === city.id && !a.battleId) {
      disbandArmy(world, a);
    }
  }
  transferCity(world, city, capturedBy, { cause: opts.cause || '被占领' });
  capturedBy.lastConquestYear = world.year;
  const capKing = capturedBy.rulerId ? world.getPerson(capturedBy.rulerId) : null;
  if (capKing && capKing.alive) addPersonPrestige(capKing, wasCapital ? 60 : 30);
  const capGen = army?.leaderId ? world.getPerson(army.leaderId) : null;
  if (capGen && capGen.alive) addPersonPrestige(capGen, wasCapital ? 70 : 35);
  city.morale = clamp((city.morale || 50) - 18, 0, 100);
  city.prosperity = clamp((city.prosperity || 50) - 12, 0, 100);
  city.captureTicks = 0;
  city.beingCapturedBy = null;
  city.captureInfo = null;
  // 战争记录：分数以主攻方视角计，守方攻取则扣分
  const war = getActiveWarBetween(world, capturedBy.id, oldK.id);
  if (war) {
    war.occupied.push({
      cityId: city.id,
      originalKingdomId: oldK.id,
      byKingdomId: capturedBy.id,
      capturingKingdomId: opts.capturingKingdomId ?? capturedBy.id,
      year: world.year,
      ceded: false,
      wasCapital,
    });
    const defenderTook = war.defenders.includes(capturedBy.id) && war.attackers.includes(oldK.id);
    const delta = defenderTook ? -22 : 22;
    war.score = clamp((war.score || 0) + delta, -150, 150);
    if (delta > 0 && capturedBy.reign) capturedBy.reign.citiesGained = (capturedBy.reign.citiesGained || 0) + 1;
    // 旧主（起义战事主攻方）收复失地，记为平叛
    if (war.type === 'rebellion' && war.attackers.includes(capturedBy.id) && oldK.id === (war.mainDefenderId ?? war.defenders[0]) && capturedBy.reign) {
      capturedBy.reign.suppressedRebellions = (capturedBy.reign.suppressedRebellions || 0) + 1;
    }
    if (oldK.reign) {
      oldK.reign.citiesLost = (oldK.reign.citiesLost || 0) + 1;
      if (wasCapital) oldK.reign.capitalLost = true;
    }
  }
  // 占领军驻留
  if (army && army.alive) {
    army.state = 'idle';
    army.objective = 'defend';
    army.targetCityId = city.id;
    army.x = (city.center % world.map.width) + 0.5;
    army.y = Math.floor(city.center / world.map.width) + 0.5;
    army.path = [];
    army.pathIdx = 0;
    army.siegeProgress = 0;
    army.supply = army.maxSupply ?? 60;
  }
  const topK = opts.capturingKingdomId != null ? world.getKingdom(opts.capturingKingdomId) : capturedBy;
  const joinNote = topK && topK.alive && topK.id !== capturedBy.id ? `，城归${capturedBy.name}` : '';
  logEvent(world, {
    type: 'war',
    title: '城破',
    text: `${topK?.name || capturedBy.name}军攻克${city.name}${joinNote}，${oldK.name}失此${wasCapital ? '都城' : '城'}。`,
    refs: { cityId: city.id, kingdomId: capturedBy.id, warId: war?.id },
    importance: 2,
  });
  checkKingdomAlive(world, oldK, '被灭');
  world.emit('cityCaptured', { cityId: city.id, byKingdomId: capturedBy.id, fromKingdomId: oldK.id, capturingKingdomId: topK?.id ?? capturedBy.id });
  return true;
}

/** 和平割地：把某城直接让与另一国（神盒 / 和谈） */
export function cedeCity(world, city, toKingdom, opts = {}) {
  if (!city || !toKingdom || !toKingdom.alive) return false;
  const oldK = world.getKingdom(city.kingdomId);
  if (!oldK || oldK.id === toKingdom.id) return false;
  const wasCapital = oldK.capitalCityId === city.id;
  transferCity(world, city, toKingdom, { cause: '割地' });
  if (oldK.reign) {
    oldK.reign.citiesLost = (oldK.reign.citiesLost || 0) + 1;
    if (wasCapital) oldK.reign.capitalLost = true;
  }
  if (toKingdom.reign) toKingdom.reign.citiesGained = (toKingdom.reign.citiesGained || 0) + 1;
  logEvent(world, {
    type: 'godbox',
    title: '割地',
    text: `${oldK.name}将${city.name}割让予${toKingdom.name}。`,
    refs: { cityId: city.id, kingdomId: toKingdom.id },
    importance: 2,
  });
  checkKingdomAlive(world, oldK, '割地亡国');
  world.emit('cityCaptured', { cityId: city.id, byKingdomId: toKingdom.id, fromKingdomId: oldK.id });
  return true;
}

/**
 * 战败方和谈割地（复刻 GodBox PeaceLandCession.endWar_Prefix）：
 * 1) 依双方阵亡（×2）+ 现存兵力 + 城数×10 判定胜败方；
 * 2) 严格保底：败方仅余 ≤1 座城池绝不割地，首都豁免割地；
 * 3) 依概率（默认 25%，可由 raceLaws.peaceCession 或 opts.landCessionChance 调整）触发；
 * 4) 选败方距战胜国首都最近的非首都城池割让，原城主自动下野。
 */
export function tryPeaceLandCession(world, war, opts = {}) {
  if (!war) return null;
  const kA = world.getKingdom(war.mainAttackerId ?? war.attackers?.[0]);
  const kB = world.getKingdom(war.mainDefenderId ?? war.defenders?.[0]);
  if (!kA || !kB || !kA.alive || !kB.alive || kA.id === kB.id) return null;

  const chance = opts.landCessionChance != null
    ? Number(opts.landCessionChance)
    : (world.raceLaws?.peaceCession ?? DEFAULT_PEACE_LAND_CESSION_CHANCE);
  if (!(chance > 0)) return null;

  let deadAttackers = 0;
  for (const id of war.attackers || []) deadAttackers += war.casualties?.[id] || 0;
  let deadDefenders = 0;
  for (const id of war.defenders || []) deadDefenders += war.casualties?.[id] || 0;

  const citiesA = citiesOfKingdom(world, kA);
  const citiesB = citiesOfKingdom(world, kB);
  const scoreA = (deadDefenders * 2) + kingdomWarriorsCount(world, kA.id) + (citiesA.length * 10);
  const scoreB = (deadAttackers * 2) + kingdomWarriorsCount(world, kB.id) + (citiesB.length * 10);

  const winner = scoreA >= scoreB ? kA : kB;
  const loser = scoreA >= scoreB ? kB : kA;
  const loserCities = winner === kA ? citiesB : citiesA;
  const winnerCities = winner === kA ? citiesA : citiesB;

  // 严格保底原则：败方仅有 1 座城市时绝不割地
  if (loserCities.length <= 1) return null;
  if (!world.rng.chance(clamp(chance, 0, 1))) return null;

  const map = world.map;
  const W = map?.width || 1;
  const tileDist = (t1, t2) => Math.hypot((t1 % W) - (t2 % W), Math.floor(t1 / W) - Math.floor(t2 / W));
  const winCap = winner.capitalCityId ? world.getCity(winner.capitalCityId) : null;
  const hasWinCap = !!(winCap && winCap.alive);

  let bestCity = null;
  let minDistance = Infinity;
  for (const c of loserCities) {
    if (!c || !c.alive || c.id === loser.capitalCityId) continue;
    let d = Infinity;
    if (hasWinCap) {
      d = tileDist(c.center, winCap.center);
    } else {
      for (const wc of winnerCities) {
        if (!wc || !wc.alive) continue;
        const cd = tileDist(c.center, wc.center);
        if (cd < d) d = cd;
      }
    }
    if (d < minDistance) {
      minDistance = d;
      bestCity = c;
    }
  }
  if (!bestCity || !bestCity.alive) return null;

  if (bestCity.buildProject) cancelBuildProject(world, bestCity);
  for (const a of world.armies.slice()) {
    if (a.alive && a.kind === 'garrison' && a.homeCityId === bestCity.id && !a.battleId) {
      disbandArmy(world, a);
    }
  }
  const oldLord = bestCity.lordId ? world.getPerson(bestCity.lordId) : null;
  const deposedLordName = oldLord && oldLord.alive ? oldLord.name : null;
  // 1. 原城主自动下野；2. 割让移交给战胜国
  transferCity(world, bestCity, winner, { cause: '和谈割地', replaceLord: true });
  bestCity.captureTicks = 0;
  bestCity.beingCapturedBy = null;
  bestCity.captureInfo = null;
  winner.lastConquestYear = world.year;
  if (loser.reign) loser.reign.citiesLost = (loser.reign.citiesLost || 0) + 1;
  if (winner.reign) winner.reign.citiesGained = (winner.reign.citiesGained || 0) + 1;

  const rec = {
    cityId: bestCity.id,
    cityName: bestCity.name,
    fromKingdomId: loser.id,
    toKingdomId: winner.id,
    deposedLordId: oldLord?.id ?? null,
    deposedLordName,
    year: world.year,
  };
  war.cededCity = rec;
  if (!Array.isArray(war.occupied)) war.occupied = [];
  war.occupied.push({
    cityId: bestCity.id,
    originalKingdomId: loser.id,
    byKingdomId: winner.id,
    capturingKingdomId: winner.id,
    year: world.year,
    ceded: true,
    peaceCession: true,
    wasCapital: false,
  });

  if (!opts.silent) {
    logEvent(world, {
      type: 'war',
      title: '和谈割地',
      text: `${loser.name}于和谈中向战胜国${winner.name}割让距其都城最近之城${bestCity.name}${deposedLordName ? `，原城主${deposedLordName}自动下野` : ''}。`,
      refs: { cityId: bestCity.id, kingdomId: winner.id, warId: war.id },
      importance: 2,
    });
  }
  world.emit('cityCaptured', {
    cityId: bestCity.id,
    byKingdomId: winner.id,
    fromKingdomId: loser.id,
    capturingKingdomId: winner.id,
    peaceCession: true,
  });
  return rec;
}

/** 停战议和（一方已覆灭时转为灭国结算，不记议和；默认按原版保留所占城池，并触发 GodBox 和谈割地判定） */
export function makePeace(world, war, opts = {}) {
  if (!war || !war.active) return;
  const score = war.score || 0;
  // 一方阵营或主战国已覆灭：此战随灭国而止，所占领土归胜者，不再书写「罢兵言和」
  const aliveAttackers = war.attackers.filter((id) => world.getKingdom(id)?.alive);
  const aliveDefenders = war.defenders.filter((id) => world.getKingdom(id)?.alive);
  const mainAAlive = !!world.getKingdom(war.mainAttackerId ?? war.attackers?.[0])?.alive;
  const mainDAlive = !!world.getKingdom(war.mainDefenderId ?? war.defenders?.[0])?.alive;
  const annihilation = opts.annihilation ?? (aliveAttackers.length === 0 || aliveDefenders.length === 0 || !mainAAlive || !mainDAlive);
  // 原版 WorldBox WarManager.endWar 停战不退还已攻占城池；仅显式传 keepOccupied: false 时按旧界归还
  const keepOccupied = annihilation ? true : (opts.keepOccupied ?? true);
  const attackerWon = annihilation
    ? (mainAAlive && !mainDAlive) || (aliveAttackers.length > 0 && aliveDefenders.length === 0)
    : (score > 0 || (keepOccupied && score >= 0));
  const defenderWon = annihilation
    ? (mainDAlive && !mainAAlive) || (aliveDefenders.length > 0 && aliveAttackers.length === 0)
    : (score < 0);
  let returned = 0;
  // 同一城可能数度易手：战前归属取本战首次被占记录，当前归属取最后一次记录
  const prewarOwner = new Map();
  const latestRec = new Map();
  for (const rec of war.occupied) {
    if (!prewarOwner.has(rec.cityId)) prewarOwner.set(rec.cityId, rec.originalKingdomId);
    latestRec.set(rec.cityId, rec);
  }
  if (!keepOccupied) {
    for (const [cityId, origId] of prewarOwner) {
      const city = world.getCity(cityId);
      const orig = world.getKingdom(origId);
      if (city && city.alive && orig && orig.alive && city.kingdomId !== orig.id) {
        transferCity(world, city, orig, { cause: '和谈归还' });
        const rec = latestRec.get(cityId);
        if (rec) { rec.ceded = false; rec.returned = true; }
        returned++;
      }
    }
  } else {
    for (const [cityId, rec] of latestRec) {
      if (rec.ceded) continue;
      rec.ceded = true;
      const city = world.getCity(cityId);
      const preId = prewarOwner.get(cityId);
      const orig = world.getKingdom(preId);
      if (city && city.alive && orig && city.kingdomId !== orig.id && !opts.silent && !annihilation) {
        logEvent(world, {
          type: 'war',
          title: '割地求和',
          text: `${orig.name}将${city.name}割让予${city.kingdomId ? world.getKingdom(city.kingdomId)?.name : ''}。`,
          refs: { cityId: city.id, warId: war.id },
          importance: 2,
        });
      }
    }
  }
  // GodBox 和谈割地：仅非灭国且非「罢兵还地」时按概率（默认 25%）令败方割让距胜方都城最近非都城池
  const allowCession = !annihilation && opts.allowLandCession !== false && (opts.keepOccupied !== false || opts.landCessionChance != null);
  const cededCity = allowCession ? tryPeaceLandCession(world, war, opts) : null;

  war.endTotals = snapshotWarSides(world, war);
  war.active = false;
  war.endYear = world.year;
  war.endMonth = world.month;
  const annihilationSummary = !mainDAlive && mainAAlive
    ? '守方覆灭，城归攻方'
    : !mainAAlive && mainDAlive
      ? '攻方覆灭，守方得存'
      : '两败俱伤，战事遂止';
  const basePeaceSummary = keepOccupied
    ? (cededCity ? `各守其地，${world.getKingdom(cededCity.fromKingdomId)?.name || '败方'}割让${cededCity.cityName}` : '罢兵休战，各守既得城池')
    : (defenderWon ? '守方转败为胜，失地尽复' : '双方各还所掠，恢复旧界');
  war.result = {
    keepOccupied,
    attackerWon,
    defenderWon,
    returned,
    score,
    annihilation,
    cededCity,
    summary: annihilation ? annihilationSummary : basePeaceSummary,
  };
  // 休战期（原版 SimGlobals.m.minimum_years_between_wars = 5 年）
  if (!annihilation) {
    for (const a of war.attackers) {
      for (const d of war.defenders) {
        setTruce(world, a, d, opts.truceYears ?? WAR_TRUCE_YEARS);
        world.relations[pairKey(a, d)] = Math.min(world.relations[pairKey(a, d)] ?? 0, -22);
      }
    }
  }
  // 无其他战事的王国解散征军
  const participants = [...new Set([...war.attackers, ...war.defenders])];
  for (const kid of participants) {
    const k = world.getKingdom(kid);
    if (!k) continue;
    if (!isAtWar(world, kid)) {
      for (const a of world.armies.slice()) {
        if (a.alive && a.kind === 'field' && a.kingdomId === kid && !a.battleId) disbandArmy(world, a);
      }
    }
  }
  // 灭国之战已在城破时记「国家灭亡」，不再追加停战议和
  if (!annihilation && !opts.silent) {
    const aNames = war.attackers.map((id) => world.getKingdom(id)?.name).filter(Boolean).join('、');
    const dNames = war.defenders.map((id) => world.getKingdom(id)?.name).filter(Boolean).join('、');
    logEvent(world, {
      type: 'peace',
      title: '停战议和',
      text: `${aNames}与${dNames}罢兵言和（${war.name}）：${war.result.summary}。`,
      refs: { warId: war.id },
      importance: 2,
    });
  }
  world.emit('warEnd', war);
}

/**
 * 月度战争推进（完全复刻 WorldBox WarManager.update + War.isActive）：
 * 取消人为 42 月超时与早期随机停战，仅当一方覆灭/主战国无城可守时自然终战；
 * 双方尚存时的停战一律经由 plots.js 的原版 stop_war 谋划（战龄 > 10 年、无围城交战、2 倍兵力优势、24 月谋划期）达成。
 */
export function updateWars(world) {
  for (const war of world.wars) {
    if (!war.active) continue;
    if (!isWarNaturallyActive(world, war)) {
      makePeace(world, war, { keepOccupied: true, silent: true, annihilation: true });
    }
  }
}
