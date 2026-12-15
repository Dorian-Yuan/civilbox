// 战争：宣战、占领城市、战争分数、停战议和、割地
import { genWarName } from '../data/naming.js';
import { logEvent } from './events.js';
import { pairKey, clamp } from '../core/util.js';
import { transferCity, findBuildingTile } from '../entities/city.js';
import { finalizeKingdomEnd, checkKingdomAlive } from './succession.js';
import { disbandArmy } from './battle.js';
import { cancelBuildProject } from './building_ai.js';

export function hasTruce(world, a, b) {
  if (a === b) return false;
  const end = world.truces?.[pairKey(a, b)] ?? -1;
  return end > world.dayIndex;
}

export function setTruce(world, a, b, years = 2) {
  if (!world.truces) world.truces = {};
  world.truces[pairKey(a, b)] = world.dayIndex + 360 * years;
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
    result: null,
  };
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
  logEvent(world, {
    type: 'war',
    title: type === 'rebellion' || type === 'inspire' ? '举兵起事' : '宣战',
    text: `${attacker.name}向${defender.name}宣战，号「${war.name}」。${attackers.length + defenders.length > 2 ? '盟邦亦被卷入。' : ''}`,
    refs: { warId: war.id, kingdomId: attackerId },
    importance: 2,
  });
  world.emit('warStart', war);
  return war;
}

/** 攻占城市 */
export function captureCity(world, army, city) {
  if (!city || !city.alive) return false;
  const capturedBy = world.getKingdom(army.kingdomId);
  const oldK = world.getKingdom(city.kingdomId);
  if (!capturedBy || !capturedBy.alive || !oldK || oldK.id === capturedBy.id) return false;
  const wasCapital = oldK.capitalCityId === city.id;
  // 取消未完工程（退回预留地块）
  if (city.buildProject) {
    cancelBuildProject(world, city);
  }
  transferCity(world, city, capturedBy, { cause: '被占领' });
  city.morale = clamp((city.morale || 50) - 18, 0, 100);
  city.prosperity = clamp((city.prosperity || 50) - 12, 0, 100);
  // 解散残留守军
  for (const a of world.armies.slice()) {
    if (a.alive && a.kind === 'garrison' && a.homeCityId === city.id && a.kingdomId === oldK.id && !a.battleId) {
      disbandArmy(world, a);
    }
  }
  // 战争记录
  const war = getActiveWarBetween(world, capturedBy.id, oldK.id);
  if (war) {
    war.occupied.push({ cityId: city.id, originalKingdomId: oldK.id, byKingdomId: capturedBy.id, year: world.year, ceded: false, wasCapital });
    war.score = clamp((war.score || 0) + 22, -150, 150);
    if (capturedBy.reign) capturedBy.reign.citiesGained = (capturedBy.reign.citiesGained || 0) + 1;
    if (war.type === 'rebellion' && war.defenders.includes(capturedBy.id) && capturedBy.reign) {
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
  logEvent(world, {
    type: 'war',
    title: '城破',
    text: `${capturedBy.name}军攻克${city.name}，${oldK.name}失此${wasCapital ? '都城' : '城'}。`,
    refs: { cityId: city.id, kingdomId: capturedBy.id, warId: war?.id },
    importance: 2,
  });
  checkKingdomAlive(world, oldK, '被灭');
  world.emit('cityCaptured', { cityId: city.id, byKingdomId: capturedBy.id, fromKingdomId: oldK.id });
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

/** 停战议和 */
export function makePeace(world, war, opts = {}) {
  if (!war || !war.active) return;
  const score = war.score || 0;
  const keepOccupied = opts.keepOccupied ?? (score >= 22);
  const attackerWon = keepOccupied || score >= 22;
  const defenderWon = score <= -18 && !keepOccupied;
  let returned = 0;
  if (!keepOccupied) {
    for (const rec of war.occupied) {
      if (rec.ceded) continue;
      const city = world.getCity(rec.cityId);
      const orig = world.getKingdom(rec.originalKingdomId);
      if (city && city.alive && orig && orig.alive && city.kingdomId !== orig.id) {
        transferCity(world, city, orig, { cause: '和谈归还' });
        rec.ceded = false;
        rec.returned = true;
        returned++;
      }
    }
  } else {
    for (const rec of war.occupied) {
      if (!rec.ceded) {
        rec.ceded = true;
        const city = world.getCity(rec.cityId);
        const orig = world.getKingdom(rec.originalKingdomId);
        if (city && orig && !opts.silent) {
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
  }
  war.active = false;
  war.endYear = world.year;
  war.endMonth = world.month;
  war.result = {
    keepOccupied,
    attackerWon,
    defenderWon,
    returned,
    score,
    summary: keepOccupied
      ? '战胜者保有所占城池'
      : defenderWon ? '守方转败为胜，失地尽复' : '双方各还所掠，恢复旧界',
  };
  // 休战期
  for (const a of war.attackers) {
    for (const d of war.defenders) {
      setTruce(world, a, d, opts.truceYears ?? 2);
      world.relations[pairKey(a, d)] = Math.min(world.relations[pairKey(a, d)] ?? 0, -22);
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
  const aNames = war.attackers.map((id) => world.getKingdom(id)?.name).filter(Boolean).join('、');
  const dNames = war.defenders.map((id) => world.getKingdom(id)?.name).filter(Boolean).join('、');
  logEvent(world, {
    type: 'peace',
    title: '停战议和',
    text: `${aNames}与${dNames}罢兵言和（${war.name}）：${war.result.summary}。`,
    refs: { warId: war.id },
    importance: 2,
  });
  world.emit('warEnd', war);
}

/** 月度战争推进：超时/一方无力再战 → 议和 */
export function updateWars(world) {
  for (const war of world.wars) {
    if (!war.active) continue;
    const aliveA = war.attackers.some((id) => world.getKingdom(id)?.alive);
    const aliveD = war.defenders.some((id) => world.getKingdom(id)?.alive);
    if (!aliveA || !aliveD) {
      makePeace(world, war, { keepOccupied: (war.score || 0) >= 0, silent: true });
      continue;
    }
    const months = Math.max(0, (world.dayIndex - war.startDay) / 30);
    const score = war.score || 0;
    if (months >= 8) {
      if (score >= 30 && world.rng.chance(0.2 + Math.min(0.3, months / 120))) {
        makePeace(world, war, { keepOccupied: true });
        continue;
      }
      if (score <= -15 && world.rng.chance(0.14)) {
        makePeace(world, war, { keepOccupied: false });
        continue;
      }
      if (Math.abs(score) < 20 && months >= 14 && world.rng.chance(0.16)) {
        makePeace(world, war, { keepOccupied: false });
        continue;
      }
      if (months >= 42) {
        makePeace(world, war, { keepOccupied: score >= 22 });
      }
    }
  }
}
