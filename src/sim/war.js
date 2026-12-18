// 战争：1:1 复刻 WorldBox 0.22.9（WarTypeLibrary / War / WarManager / DiplomacyManager）与 GodBox 和谈割地
import { genWarName } from '../data/naming.js';
import { logEvent } from './events.js';
import { pairKey, clamp } from '../core/util.js';
import { getAllianceOf, leaveAlliance, createKingdom, splitTreasuryForSecession } from '../entities/kingdom.js';
import { transferCity, citiesOfKingdom } from '../entities/city.js';
import { checkKingdomAlive, installRuler, shiftPersonToCity } from './succession.js';
import { killPerson } from './lifecycle.js';
import { splitInheritTechs } from './research.js';
import { disbandArmy, disengageBattle } from './battle.js';
import { addPersonPrestige } from './prestige.js';
import { cancelBuildProject } from './building_ai.js';
import { forNeighbors4 } from '../world/map_ops.js';

// 原版 WorldBox SimGlobalAsset / PlotsLibrary & GodBox PeaceLandCession 常量
export const WAR_STOP_MIN_AGE_YEARS = 10; // SimGlobals.m.minimum_age_before_war_stop
export const WAR_TRUCE_YEARS = 5; // SimGlobals.m.minimum_years_between_wars
export const WAR_DIPLOMACY_TIMEOUT_YEARS = 5; // SimGlobals.m.diplomacy_years_war_timeout
export const WAR_MIN_WARRIORS = 10; // SimGlobals.m.diplomacy_years_war_min_warriors
export const WAR_MIN_TARGET_AGE_YEARS = 5; // SimGlobals.m.minimum_kingdom_age_for_attack
export const NEW_WAR_PLOT_COST = 800; // PlotsLibrary.new_war.cost
export const DEFAULT_PEACE_LAND_CESSION_CHANCE = 0.25; // GodBox 和谈割地默认 25%
/** 求和赔款：败者交出 30% 国库给胜者 */
export const PEACE_INDEMNITY_RATE = 0.3;
/** 国君失都：20% 几率战死；影响力降至原本的 10% */
export const CAPITAL_LOSS_KING_DEATH_CHANCE = 0.2;
export const CAPITAL_LOSS_INFLUENCE_MULTIPLIER = 0.1;
/** 失都独立判定：忠诚度低于此值的非邻都/无商路城市按 (100 - 忠诚度)% 概率独立 */
export const CAPITAL_INDEPENDENCE_LOYALTY_CAP = 100;
/** 失都后的影响力分裂概率：0~1000 影响力对应 35%~5%，与低忠/负忠独立判定叠加 */
export const CAPITAL_SPLIT_MAX_CHANCE = 0.35;
export const CAPITAL_SPLIT_MIN_CHANCE = 0.05;
export const CAPITAL_SPLIT_INFLUENCE_SOFT_CAP = 1000;

/** 失都分裂概率：国君（失都后）影响力越低，额外触发分裂的概率越高（0~1000 映射 35%→5%） */
export function capitalSplitChance(kingInfluence) {
  const inf = clamp(Number(kingInfluence) || 0, 0, CAPITAL_SPLIT_INFLUENCE_SOFT_CAP);
  return clamp(
    CAPITAL_SPLIT_MAX_CHANCE - (CAPITAL_SPLIT_MAX_CHANCE - CAPITAL_SPLIT_MIN_CHANCE) * (inf / CAPITAL_SPLIT_INFLUENCE_SOFT_CAP),
    CAPITAL_SPLIT_MIN_CHANCE,
    CAPITAL_SPLIT_MAX_CHANCE,
  );
}

function citiesShareBorder(world, a, b) {
  if (!a || !b || !a.alive || !b.alive || !a.tiles?.length || !b.tiles?.length) return false;
  const map = world.map;
  if (!map?.owner) return false;
  const [smaller, otherId] = a.tiles.length <= b.tiles.length ? [a, b.id] : [b, a.id];
  for (let ti = 0; ti < smaller.tiles.length; ti++) {
    let adj = false;
    forNeighbors4(map, smaller.tiles[ti], (j) => {
      if (map.owner[j] === otherId) adj = true;
    });
    if (adj) return true;
  }
  return false;
}

export function cityHasTradeRouteWith(world, cityA, cityB) {
  if (!cityA || !cityB) return false;
  return (world.routes || []).some((r) => r && r.active && (
    (r.a === cityA.id && r.b === cityB.id) || (r.a === cityB.id && r.b === cityA.id)
  ));
}

/**
 * 国君失都时某城独立的触发概率（0~1）：
 * 1) 忠诚度为负值（< 0）：必独立，概率 1；
 * 2) 与新都城接壤或与新都城之间有活跃贸易路线：不因本条独立，概率 0；
 * 3) 其余城市忠诚度 n < 100 时按 (100 - n)% 概率独立；n >= 100 为 0。
 */
export function capitalIndependenceChance(world, city, newCap) {
  if (!world || !city || !city.alive) return 0;
  const loyalty = Number.isFinite(city.loyalty) ? city.loyalty : 50;
  if (loyalty < 0) return 1;
  if (loyalty >= CAPITAL_INDEPENDENCE_LOYALTY_CAP) return 0;
  if (newCap && citiesShareBorder(world, city, newCap)) return 0;
  if (newCap && cityHasTradeRouteWith(world, city, newCap)) return 0;
  return clamp((CAPITAL_INDEPENDENCE_LOYALTY_CAP - loyalty) / 100, 0, 1);
}

/** 把触发独立的城市按“领土相连”归并为若干区域（同一区域内城市合建一国，而非逐城独立） */
export function groupIndependentCitiesByRegion(world, cities) {
  const list = (cities || []).filter((c) => c && c.alive);
  const n = list.length;
  const visited = new Array(n).fill(false);
  const adj = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (citiesShareBorder(world, list[i], list[j])) {
        adj[i].push(j);
        adj[j].push(i);
      }
    }
  }
  const groups = [];
  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    const stack = [i];
    visited[i] = true;
    const group = [];
    while (stack.length) {
      const cur = stack.pop();
      group.push(list[cur]);
      for (const nb of adj[cur]) {
        if (!visited[nb]) { visited[nb] = true; stack.push(nb); }
      }
    }
    groups.push(group);
  }
  return groups;
}

/** 从独立区域内的在世原皇族成员中推举新国君 */
function pickRoyalRulerForRegion(world, oldK, group, royalClanId) {
  if (!royalClanId) return null;
  const cityIds = new Set(group.map((c) => c.id));
  const candidates = [];
  for (const p of world.people || []) {
    if (!p || !p.alive || p.age < 16) continue;
    if (p.clanId !== royalClanId) continue;
    if (p.id === oldK.rulerId || p.role === 'king') continue;
    if (!cityIds.has(p.cityId)) continue;
    if (oldK && p.kingdomId !== oldK.id) continue;
    let score = (p.prestige || 0) * 2 + (p.age || 0) * 0.4;
    if (p.role === 'lord') score += 40;
    else if (p.role === 'general') score += 25;
    else if (p.role === 'heir') score += 20;
    score += (p.attr?.zheng ?? 40) * 0.35 + (p.attr?.mei ?? 40) * 0.2 + (p.attr?.wu ?? 40) * 0.15;
    candidates.push({ p, score });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => (b.score - a.score) || (b.p.age - a.p.age) || (a.p.id - b.p.id));
  return candidates[0].p;
}

/**
 * 原版 WorldBox WarTypeLibrary 5 种战争类型配置（WarTypeAsset）：
 * - conquest (normal): 普通征服战；拉双方同盟参战；可密议息兵
 * - spite: 神力宿怨总战（total_war = true, forced_war = true）；攻方先退盟、与天下所有其余国家为敌；不可密议息兵
 * - inspire: 神力/政变起义战；不自动拉同盟；以守方（叛军）命名；可密议息兵
 * - rebellion: 叛乱独立战；不自动拉全盟（仅与旧主交好的盟邦在 startRebellion 中加入攻方）；以守方命名；可密议息兵
 * - whisper (whisper_of_war): 驱虎吞狼；拉双方同盟参战；不可密议息兵
 */
export const WAR_TYPES = {
  conquest: {
    id: 'conquest',
    worldboxId: 'normal',
    label: '征服战',
    nameTemplate: 'conquest',
    kingdomForNameAttacker: true,
    allianceJoin: true,
    forcedWar: false,
    totalWar: false,
    rebellion: false,
    canEndWithPlot: true,
  },
  spite: {
    id: 'spite',
    worldboxId: 'spite',
    label: '宿怨总战',
    nameTemplate: 'spite',
    kingdomForNameAttacker: true,
    allianceJoin: false,
    forcedWar: true,
    totalWar: true,
    rebellion: false,
    canEndWithPlot: false,
  },
  inspire: {
    id: 'inspire',
    worldboxId: 'inspire',
    label: '起义之战',
    nameTemplate: 'inspire',
    kingdomForNameAttacker: false,
    allianceJoin: false,
    forcedWar: false,
    totalWar: false,
    rebellion: true,
    canEndWithPlot: true,
  },
  rebellion: {
    id: 'rebellion',
    worldboxId: 'rebellion',
    label: '叛乱独立',
    nameTemplate: 'rebellion',
    kingdomForNameAttacker: false,
    allianceJoin: false,
    forcedWar: false,
    totalWar: false,
    rebellion: true,
    canEndWithPlot: true,
  },
  whisper: {
    id: 'whisper',
    worldboxId: 'whisper_of_war',
    label: '驱虎吞狼',
    nameTemplate: 'whisper',
    kingdomForNameAttacker: true,
    allianceJoin: true,
    forcedWar: false,
    totalWar: false,
    rebellion: false,
    canEndWithPlot: false,
  },
};

export function getWarTypeAsset(type) {
  if (type === 'normal') return WAR_TYPES.conquest;
  if (type === 'whisper_of_war') return WAR_TYPES.whisper;
  return WAR_TYPES[type] || WAR_TYPES.conquest;
}

export function isTotalWar(war) {
  if (!war) return false;
  return !!(war.totalWar || getWarTypeAsset(war.type).totalWar);
}

export function hasTruce(world, a, b) {
  if (a === b) return false;
  const end = world.truces?.[pairKey(a, b)] ?? -1;
  return end > world.dayIndex;
}

export function setTruce(world, a, b, years = WAR_TRUCE_YEARS) {
  if (a === b) return;
  if (!world.truces) world.truces = {};
  world.truces[pairKey(a, b)] = world.dayIndex + 360 * years;
}

/**
 * 原版 DiplomacyRelation.data.timestamp_last_war_ended = curWorldTime：
 * 记录两国上次战争结束的时刻（原版默认值为 0，故世界开初 5 年内 AI 不会选敌宣战）。
 */
export function noteWarEndedBetween(world, a, b) {
  if (a === b || a == null || b == null) return;
  if (!world.warEndDay) world.warEndDay = {};
  world.warEndDay[pairKey(a, b)] = world.dayIndex;
  setTruce(world, a, b, WAR_TRUCE_YEARS);
}

/** 原版 World.getYearsSince(relation.timestamp_last_war_ended)：默认时间戳 0 */
export function yearsSinceWarEnded(world, a, b) {
  if (a === b) return 9999;
  const t = world.warEndDay?.[pairKey(a, b)] ?? 0;
  return Math.floor(Math.max(0, world.dayIndex - t) / 360);
}

/** 原版 Kingdom.checkEndWar()：记录该国上次终战时刻，触发 5 年外交宣战冷却（diplomacy_years_war_timeout） */
export function checkEndWarKingdom(world, kingdomOrId) {
  const k = typeof kingdomOrId === 'object' ? kingdomOrId : world.getKingdom(kingdomOrId);
  if (!k) return;
  k.lastWarEndDay = world.dayIndex;
}

/** 原版 WarTypeLibrary.can_end_with_plot：驱虎吞狼（whisper）与宿怨总战（spite）不可靠 AI 密议息兵结束 */
export function warCanEndWithPlot(war) {
  if (!war) return false;
  return !!getWarTypeAsset(war.type).canEndWithPlot;
}

/** 原版 CivSystemObject.getAge()：已过年数 + 1（用于战争与王国年龄的严格比较） */
export function warGetAgeYears(world, war) {
  return Math.floor(Math.max(0, (world.dayIndex ?? 0) - (war?.startDay ?? 0)) / 360) + 1;
}

/** 原版 War.getAttackers()：返回数据中的攻方王国 ID 列表（死亡成员在下一次 isActive 时剔除） */
export function getWarAttackers(world, war) {
  if (!war) return [];
  return (war.attackers || []).slice();
}

/** 原版 War.getDefenders()：total_war 动态返回除主攻国外的全部存世文明国家，其余返回当前守方列表 */
export function getWarDefenders(world, war) {
  if (!war) return [];
  if (isTotalWar(war)) {
    const mainA = war.mainAttackerId ?? war.attackers?.[0];
    return (world.kingdoms || []).filter((k) => k.alive && k.id !== mainA).map((k) => k.id);
  }
  return (war.defenders || []).slice();
}

/** 原版 War.isAttacker：只看 _hashset_attackers（即数据中的当前攻方名单） */
export function isWarAttacker(war, kingdomId) {
  if (!war) return false;
  return (war.attackers || []).includes(kingdomId);
}

/** 原版 War.isDefender：只看 _hashset_defenders（total_war 的守方名单为空，不会动态把天下诸国都算作 defender） */
export function isWarDefender(world, war, kingdomId) {
  if (!war) return false;
  return (war.defenders || []).includes(kingdomId);
}

/** 原版 War.hasKingdom(pKingdom)：total_war 对任何国家恒为 true */
export function warHasKingdom(world, war, kingdomId) {
  if (!war) return false;
  if (isTotalWar(war)) return true;
  return (war.attackers || []).includes(kingdomId) || (war.defenders || []).includes(kingdomId);
}

/** 原版 War.isInWarWith(pKingdom, pTarget) */
export function warIsInWarWith(world, war, a, b) {
  if (!war || !war.active) return false;
  if (isTotalWar(war)) {
    const mainA = war.mainAttackerId ?? war.attackers?.[0];
    if (a === mainA) return true;
    if (b === mainA) return true;
  }
  const att = war.attackers || [];
  const def = war.defenders || [];
  if (att.includes(a) && def.includes(b)) return true;
  if (def.includes(a) && att.includes(b)) return true;
  return false;
}

/** 原版 War.onTheSameSide(pKingdom1, pKingdom2)：基于攻/守名单集合判断 */
export function warOnSameSide(world, war, a, b) {
  if (!war || !war.active) return false;
  const att = war.attackers || [];
  if (att.includes(a) && att.includes(b)) return true;
  const def = war.defenders || [];
  if (def.includes(a) && def.includes(b)) return true;
  return false;
}

/** 原版 Kingdom.getArmy()：统计王国所有在世可战兵员（城防驻军 + 野战征军）；已亡之国为 0 */
export function kingdomWarriorsCount(world, kingdomId) {
  const k = world.getKingdom(kingdomId);
  if (k && k.alive === false) return 0;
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
  for (const id of getWarAttackers(world, war)) {
    n += kingdomWarriorsCount(world, id);
  }
  return n;
}

/** 原版 War.countDefendersWarriors() */
export function warDefendersWarriors(world, war) {
  let n = 0;
  for (const id of getWarDefenders(world, war)) {
    n += kingdomWarriorsCount(world, id);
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

function ensureWarHistoryLists(war) {
  if (!Array.isArray(war.allAttackers)) war.allAttackers = [...(war.attackers || [])];
  if (!Array.isArray(war.allDefenders)) war.allDefenders = [...(war.defenders || [])];
  if (!Array.isArray(war.withdrawn)) war.withdrawn = [];
}

/**
 * 原版 War.isActive() 逐行复刻：
 * 1) 已标记 Ended -> false；
 * 2) 主攻国覆灭 -> false；
 * 3) total_war：存世文明国 <= 1 -> false；否则主守国存亡不参与判定；
 * 4) 非 total_war：主守国覆灭 -> false；且当 getAge() > 10（已过年数 >= 10）时，主攻国或主守国城池数为 0 -> false；
 * 5) 清退名单中已覆灭的国家（非 total_war 才清守方），并重建攻守集合；
 * 6) total_war：攻方名单为空或天下仅余 1 国 -> false；非 total_war：任一方名单为空 -> false。
 */
export function isWarNaturallyActive(world, war) {
  if (!war || !war.active || war.state === 'ended') return false;
  const totalWar = isTotalWar(war);
  const mainA = world.getKingdom(war.mainAttackerId);
  if (!mainA || !mainA.alive) return false;

  ensureWarHistoryLists(war);
  const aliveCivCount = (world.kingdoms || []).filter((k) => k.alive).length;
  if (totalWar) {
    if (aliveCivCount <= 1) return false;
  } else {
    const mainD = world.getKingdom(war.mainDefenderId);
    if (!mainD || !mainD.alive) return false;
    if (warGetAgeYears(world, war) > 10) {
      if (citiesOfKingdom(world, mainA).length === 0) return false;
      if (citiesOfKingdom(world, mainD).length === 0) return false;
    }
  }

  // 原版 War.cs：遍历当前攻/守名单，把已覆灭（不在王国管理器/已亡）的国家从数据名单移除（保留在 all* 供战史展示）
  let pruned = false;
  for (const id of war.attackers.slice()) {
    if (!war.allAttackers.includes(id)) war.allAttackers.push(id);
    if (!world.getKingdom(id)?.alive) {
      war.attackers = war.attackers.filter((x) => x !== id);
      pruned = true;
    }
  }
  if (!totalWar) {
    for (const id of war.defenders.slice()) {
      if (!war.allDefenders.includes(id)) war.allDefenders.push(id);
      if (!world.getKingdom(id)?.alive) {
        war.defenders = war.defenders.filter((x) => x !== id);
        pruned = true;
      }
    }
  }

  if (totalWar) {
    if (war.attackers.length === 0 || aliveCivCount <= 1) return false;
  } else if (war.attackers.length === 0 || war.defenders.length === 0) {
    return false;
  }
  if (pruned) world.emit('warUpdate', war);
  return true;
}

/** 原版 WarManager.getWar(pAttacker, pDefender, pOnlyMain = true)：只匹配主攻/主守对 */
export function getMainWarBetween(world, a, b) {
  if (a === b) return null;
  for (const w of world.wars || []) {
    if (!w.active) continue;
    const mainA = w.mainAttackerId ?? null;
    const mainD = w.mainDefenderId ?? null;
    if ((mainA === a && mainD === b) || (mainA === b && mainD === a)) return w;
  }
  return null;
}

/** 原版 WarManager.getWar(pAttacker, pDefender, pOnlyMain)（默认传 false 时按 isInWarWith 找战事） */
export function getActiveWarBetween(world, a, b, opts = {}) {
  if (a === b) return null;
  if (opts.onlyMain) return getMainWarBetween(world, a, b);
  for (const w of world.wars || []) {
    if (!w.active) continue;
    if (warIsInWarWith(world, w, a, b)) return w;
  }
  return null;
}

export function isAtWarPair(world, a, b) {
  return !!getActiveWarBetween(world, a, b);
}

/** 原版 WarManager.getWars(pKingdom)：原版管理器只持有活跃战事 */
export function warsOf(world, kingdomId) {
  return (world.wars || []).filter((w) => w.active && warHasKingdom(world, w, kingdomId));
}

/** 原版 WarManager.hasWars(pKingdom) */
export function isAtWar(world, kingdomId) {
  return warsOf(world, kingdomId).length > 0;
}

/** 原版 WarManager.getRandomWarFor(pKingdom) */
export function getRandomWarFor(world, kingdomId) {
  const list = warsOf(world, kingdomId);
  if (!list.length) return null;
  return world.rng ? world.rng.pick(list) : list[0];
}

/** 原版 Kingdom.isEnemy / WarManager.getEnemiesOf(pKingdom)：遍历存世文明国家，isInWarWith 即敌对 */
export function warEnemyKingdoms(world, kingdomId) {
  const set = new Set();
  const self = world.getKingdom(kingdomId);
  if (!self || !self.alive) return set;
  for (const k of world.kingdoms || []) {
    if (!k.alive || k.id === kingdomId) continue;
    if (isAtWarPair(world, kingdomId, k.id)) set.add(k.id);
  }
  return set;
}

/** 原版 WarManager.haveCommonEnemy(pKingdom1, pKingdom2) */
export function haveCommonEnemy(world, aId, bId) {
  if (aId === bId) return false;
  const eA = warEnemyKingdoms(world, aId);
  if (!eA.size) return false;
  const eB = warEnemyKingdoms(world, bId);
  for (const id of eA) {
    if (eB.has(id)) return true;
  }
  return false;
}

/** 原版 Kingdom.isInWarTogether(pKingdom)：同一场战事中 onTheSameSide */
export function isInWarTogether(world, aId, bId) {
  if (aId === bId) return false;
  for (const w of warsOf(world, aId)) {
    if (warOnSameSide(world, w, aId, bId)) return true;
  }
  return false;
}

/** 原版 WarManager.getNeutralKingdoms(pKingdom, pOnlyWithoutWars, pOnlyWithoutAlliances) */
export function getNeutralKingdoms(world, kingdomId, opts = {}) {
  const onlyWithoutWars = !!opts.onlyWithoutWars;
  const onlyWithoutAlliances = !!opts.onlyWithoutAlliances;
  const myAl = getAllianceOf(world, kingdomId);
  const out = [];
  for (const k of world.kingdoms || []) {
    if (!k.alive || k.id === kingdomId) continue;
    if (isAtWarPair(world, kingdomId, k.id)) continue;
    if (onlyWithoutWars && isAtWar(world, k.id)) continue;
    const otherAl = getAllianceOf(world, k.id);
    if (onlyWithoutAlliances && otherAl) continue;
    if (myAl && otherAl && myAl.id === otherAl.id) continue;
    out.push(k);
  }
  return out;
}

function registerWarParticipant(world, war, k) {
  if (!k) return;
  if (!k.history) k.history = {};
  if (!k.history.wars) k.history.wars = [];
  if (!k.history.wars.includes(war.id)) k.history.wars.push(war.id);
  if (k.reign) k.reign.warCount = (k.reign.warCount || 0) + 1;
  if (k.ai) k.ai.armyCooldown = 0;
}

/**
 * 原版 War.joinAttackers(pKingdom)：只要不在攻方名单中就加入（不检查是否已在守方名单），
 * 随后 prepare；原版不在此改写任何外交关系或士气数据。
 */
export function joinWarAttackers(world, war, kingdomOrId, opts = {}) {
  if (!war || !war.active) return false;
  const k = typeof kingdomOrId === 'object' ? kingdomOrId : world.getKingdom(kingdomOrId);
  if (!k) return false;
  ensureWarHistoryLists(war);
  if (war.attackers.includes(k.id)) return false;
  war.attackers.push(k.id);
  if (!war.allAttackers.includes(k.id)) war.allAttackers.push(k.id);
  registerWarParticipant(world, war, k);
  if (!opts.silent) world.emit('warJoin', { war, kingdomId: k.id, side: 'attackers' });
  return true;
}

/** 原版 War.joinDefenders(pKingdom)：同上，加入守方名单（total_war 也照常写入数据名单） */
export function joinWarDefenders(world, war, kingdomOrId, opts = {}) {
  if (!war || !war.active) return false;
  const k = typeof kingdomOrId === 'object' ? kingdomOrId : world.getKingdom(kingdomOrId);
  if (!k) return false;
  ensureWarHistoryLists(war);
  if (war.defenders.includes(k.id)) return false;
  war.defenders.push(k.id);
  if (!war.allDefenders.includes(k.id)) war.allDefenders.push(k.id);
  registerWarParticipant(world, war, k);
  if (!opts.silent) world.emit('warJoin', { war, kingdomId: k.id, side: 'defenders' });
  return true;
}

function snapshotWarSides(world, war) {
  const totals = { attackers: { pop: 0, cities: 0, troops: 0 }, defenders: { pop: 0, cities: 0, troops: 0 } };
  const sideMap = {
    attackers: getWarAttackers(world, war),
    defenders: getWarDefenders(world, war),
  };
  for (const side of ['attackers', 'defenders']) {
    for (const id of sideMap[side]) {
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

/**
 * 原版 War.initWar：创建战事对象并把主攻/主守加入名单（原版 joinAttackers/joinDefenders + prepare）。
 * 名称取自 pType.name_template；kingdom_for_name_attacker 为真用攻方国名，否则用守方国名。
 */
function createWarRecord(world, attacker, defender, asset, opts = {}) {
  const nameKingdom = asset.kingdomForNameAttacker ? attacker : (defender || attacker);
  const war = {
    id: world.nextId('war'),
    name: genWarName(world.rng, asset.nameTemplate, nameKingdom.name),
    type: asset.id,
    totalWar: !!asset.totalWar,
    state: 'active',
    active: true,
    attackers: [],
    defenders: [],
    allAttackers: [],
    allDefenders: [],
    withdrawn: [],
    mainAttackerId: attacker.id,
    mainDefenderId: defender ? defender.id : null,
    startedByKingName: attacker.rulerId ? (world.getPerson(attacker.rulerId)?.name || '-') : '-',
    startedByKingdomName: attacker.name,
    startYear: world.year,
    startMonth: world.month,
    startDay: world.dayIndex,
    endYear: null,
    endMonth: null,
    endDay: null,
    score: 0,
    battles: [],
    casualties: {},
    occupied: [],
    startTotals: null,
    endTotals: null,
    result: null,
  };
  world.wars.push(war);
  world.warById.set(war.id, war);
  joinWarAttackers(world, war, attacker.id, { silent: true });
  if (defender) joinWarDefenders(world, war, defender.id, { silent: true });
  return war;
}

/**
 * 原版 DiplomacyManager.startTotalWar（宿怨总战 spite）：
 * - World.world.kingdoms.Count == 1 或攻方已有一场进行中的 total_war -> 拒绝；
 * - 攻方若在同盟中，先退出同盟（Alliance.leave）；
 * - 主守方置空（null），天下所有其余存世国家通过 getDefenders() 动态成为守方。
 */
export function startTotalWar(world, attackerId, opts = {}) {
  const attacker = world.getKingdom(attackerId);
  if (!attacker) return null;
  const aliveCivs = (world.kingdoms || []).filter((k) => k.alive);
  if (aliveCivs.length <= 1) return null;
  for (const w of warsOf(world, attackerId)) {
    if (isTotalWar(w) && w.mainAttackerId === attackerId) return null;
  }
  if (getAllianceOf(world, attackerId)) {
    leaveAlliance(world, attackerId);
  }
  const asset = getWarTypeAsset('spite');
  const war = createWarRecord(world, attacker, null, asset, opts);
  // UI/战史快照用：总战期间动态守方；war.defenders 保持为空（与原版 _hashset_defenders 一致）
  war.allDefenders = aliveCivs.filter((k) => k.id !== attackerId).map((k) => k.id);
  war.startTotals = snapshotWarSides(world, war);
  if (!opts.silentLog) {
    logEvent(world, {
      type: 'war',
      title: '举世皆敌',
      text: `${attacker.name}与天下诸国反目成仇，独自向四海宣战，号「${war.name}」。`,
      refs: { warId: war.id, kingdomId: attackerId },
      importance: 3,
    });
  }
  world.emit('warStart', war);
  return war;
}

/**
 * 原版 DiplomacyManager.startWar（逐行复刻）：
 * type: 'conquest' ('normal') | 'spite' | 'rebellion' | 'inspire' | 'whisper' ('whisper_of_war')
 * - asset.total_war -> startTotalWar；
 * - attacker == defender -> null；
 * - 仅当“主攻—主守”已存在战事（getWar 默认 pOnlyMain = true）-> 返回 null（不是返回既有战事）；
 * - startWar 本身不检查停战期、关系、兵力或存亡（这些由 getWarTarget / 谋划 / 国王 AI 决定）；
 * - 仅 asset.alliance_join 为 true 时，把攻守双方所在同盟的全部成员分别 joinAttackers / joinDefenders；
 * - rebellion / inspire 不自动拉全盟（rebellion 仅在 startRebellion 中拉对旧主友好的盟邦入攻方）。
 */
export function declareWar(world, attackerId, defenderId, type = 'conquest', opts = {}) {
  const asset = getWarTypeAsset(type);
  if (asset.totalWar) {
    return startTotalWar(world, attackerId, opts);
  }
  if (attackerId === defenderId || defenderId == null) return null;
  const attacker = world.getKingdom(attackerId);
  const defender = world.getKingdom(defenderId);
  if (!attacker || !defender) return null;
  // 原版 WarManager.getWar(pAttacker, pDefender) 默认只查主攻/主守对；已有则 startWar 返回 null
  if (getMainWarBetween(world, attackerId, defenderId)) return null;

  const war = createWarRecord(world, attacker, defender, asset, opts);
  if (asset.allianceJoin) {
    const alA = getAllianceOf(world, attackerId);
    const alD = getAllianceOf(world, defenderId);
    if (alA) {
      for (const mId of alA.members || []) {
        const mk = world.getKingdom(mId);
        if (mk) joinWarAttackers(world, war, mk, { silent: true });
      }
    }
    if (alD) {
      for (const mId of alD.members || []) {
        const mk = world.getKingdom(mId);
        if (mk) joinWarDefenders(world, war, mk, { silent: true });
      }
    }
  }

  war.startTotals = snapshotWarSides(world, war);
  if (!opts.silentLog) {
    const rebelText = asset.id === 'rebellion'
      ? `${defender.name}举义旗以抗${attacker.name}，号「${war.name}」。`
      : asset.id === 'inspire'
        ? `${defender.name}揭竿起事以抗${attacker.name}，号「${war.name}」。`
        : `${attacker.name}向${defender.name}宣战，号「${war.name}」。`;
    logEvent(world, {
      type: 'war',
      title: asset.id === 'rebellion' ? '义旗既举' : asset.id === 'inspire' ? '揭竿起事' : '宣战',
      text: `${rebelText}${war.attackers.length + war.defenders.length > 2 ? '盟邦亦被卷入。' : ''}`,
      refs: { warId: war.id, kingdomId: attackerId },
      importance: 2,
    });
  }
  world.emit('warStart', war);
  return war;
}

/** 清理已不再处于交战状态的两国间的在途战役、城池占领进度与闲置征军 */
function cleanupPostWarCombat(world, kingdomIds = null) {
  for (const battle of (world.battles || []).slice()) {
    if (!battle || !battle.active) continue;
    const k0 = battle.sides?.[0]?.kingdomId;
    const k1 = battle.sides?.[1]?.kingdomId;
    if (k0 != null && k1 != null && k0 !== k1 && !isAtWarPair(world, k0, k1)) {
      disengageBattle(world, battle);
    }
  }
  for (const city of world.cities || []) {
    if (!city.alive || city.beingCapturedBy == null) continue;
    if (!isAtWarPair(world, city.beingCapturedBy, city.kingdomId)) {
      city.captureTicks = 0;
      city.beingCapturedBy = null;
      city.captureInfo = null;
    }
  }
  const checkIds = kingdomIds ? [...new Set(kingdomIds)] : (world.kingdoms || []).map((k) => k.id);
  for (const kid of checkIds) {
    if (!isAtWar(world, kid)) {
      for (const a of (world.armies || []).slice()) {
        if (a.alive && a.kind === 'field' && a.kingdomId === kid && !a.battleId) {
          disbandArmy(world, a);
        }
      }
    } else {
      // 仍在其他战争中：仅重置指向已停战国城池的围城/行军目标
      for (const a of world.armies || []) {
        if (!a.alive || a.kind !== 'field' || a.kingdomId !== kid || a.battleId) continue;
        if (a.targetCityId) {
          const tc = world.getCity(a.targetCityId);
          if (tc && tc.kingdomId !== kid && !isAtWarPair(world, kid, tc.kingdomId)) {
            a.state = 'idle';
            a.targetCityId = null;
            a.path = [];
            a.pathIdx = 0;
            a.siegeProgress = 0;
          }
        }
      }
    }
  }
}

/**
 * 原版 War.removeFromWar(pKingdom) 逐行复刻：
 * 1) 若该国在攻方名单：给当前守方名单中的每个国家写 relation.timestamp_last_war_ended；
 *    否则：给当前攻方名单中的每个国家写 timestamp_last_war_ended（total_war 中只含主攻国）；
 * 2) 从攻/守两份数据名单中移除该国；
 * 3) 若该国是 main_attacker 或 main_defender -> 战事置为 Ended（下一次 WarManager.update 走 endWar/endForSides）；
 * 4) 无论是否主战国，都调用 pKingdom.checkEndWar() 记 lastWarEnd；
 * 5) prepare 重建集合（原版每次 removeFromWar 都会触发）。
 * 注意：total_war 的 isAttacker 只看名单（只有主攻国），非主攻国调用时不会退出总战，
 *       因为 total_war 的 hasKingdom/isInWarWith 对天下诸国恒成立。
 */
export function removeKingdomFromWar(world, war, kingdomOrId, opts = {}) {
  if (!war) return false;
  const k = typeof kingdomOrId === 'object' ? kingdomOrId : world.getKingdom(kingdomOrId);
  const kid = k?.id ?? (typeof kingdomOrId === 'number' ? kingdomOrId : null);
  if (kid == null) return false;
  ensureWarHistoryLists(war);

  const wasAtt = (war.attackers || []).includes(kid);
  if (wasAtt) {
    for (const oppId of war.defenders || []) {
      if (oppId !== kid) noteWarEndedBetween(world, kid, oppId);
    }
  } else {
    for (const oppId of war.attackers || []) {
      if (oppId !== kid) noteWarEndedBetween(world, kid, oppId);
    }
  }
  const opponents = wasAtt ? [...(war.defenders || [])] : [...(war.attackers || [])];
  war.attackers = (war.attackers || []).filter((id) => id !== kid);
  war.defenders = (war.defenders || []).filter((id) => id !== kid);
  if (!war.withdrawn.includes(kid)) war.withdrawn.push(kid);

  const isMain = kid === war.mainAttackerId || (war.mainDefenderId != null && kid === war.mainDefenderId);
  if (isMain) war.state = 'ended';
  checkEndWarKingdom(world, kid);

  // 原版由 WarManager.update 在下一帧把 Ended 战事 endWar；离散日推进中即时结算等价
  if (isMain && war.active) {
    endWar(world, war, {
      silent: opts.silent,
      endReason: opts.endReason || 'friendship',
      allowLandCession: opts.allowLandCession ?? false,
      keepOccupied: opts.keepOccupied ?? true,
    });
    return true;
  }
  if (war.active) {
    cleanupPostWarCombat(world, [kid, ...opponents]);
    if (!opts.silent) world.emit('warLeave', { war, kingdomId: kid });
  }
  return true;
}

/**
 * 国君失都处理（当旧国尚有城池时调用）：
 * 1) 国君撤往新都（若原在陷落都城，随城转移的国籍先修正回旧国）；
 * 2) 20% 几率战死（由继承系统推举新君）；若存活，影响力降至原值的 10%；
 * 3) 其余城池独立判定（参考叛乱事件做区域性独立，而非逐城各自立国）：
 *    - 忠诚度为负值的城市一定触发独立；
 *    - 与新都城不接壤且与新都城无活跃贸易路线、忠诚度 n < 100 的城市，以 (100 - n)% 概率触发独立；
 *    - 额外保留影响力分裂：按失都后国君影响力计算 capitalSplitChance（0~1000 → 35%~5%）掷一次，
 *      命中时即使其余城市忠诚均 >=100，也会将原皇族城主/有原皇族成员的城市纳入独立触发（与上述两条叠加）；
 *    - 触发独立的城市按领土接壤关系归并为若干区域；每个区域合建一个新国家，
 *      从区域内原皇族成员中推举新国君，并加入/发起对旧国的叛乱战事；
 *    - 旧国当前新都城不参与独立，确保原国家延续。
 */
export function handleCapitalLoss(world, oldK, lostCity, opts = {}) {
  if (!oldK || !oldK.alive) return null;
  const remaining = citiesOfKingdom(world, oldK);
  if (!remaining.length) return null;
  let newCap = world.getCity(oldK.capitalCityId);
  if (!newCap || !newCap.alive) newCap = remaining[0];
  if (oldK.capitalCityId !== newCap.id) oldK.capitalCityId = newCap.id;
  if (oldK.reign) oldK.reign.capitalLost = true;

  let king = oldK.rulerId ? world.getPerson(oldK.rulerId) : null;
  const influenceBefore = king?.influence ?? 0;
  let kingDied = false;
  let effectiveInfluence = 0;

  if (king && king.alive) {
    // 国君原在陷落都城时已被 transferCity 改籍；先迁回新都并恢复本国国籍
    const curCity = king.cityId ? world.getCity(king.cityId) : null;
    if (king.kingdomId !== oldK.id || !curCity || !curCity.alive || curCity.kingdomId !== oldK.id) {
      shiftPersonToCity(world, king, newCap);
    }
    king.kingdomId = oldK.id;
    const deathChance = opts.kingDeathChance ?? CAPITAL_LOSS_KING_DEATH_CHANCE;
    if (world.rng.chance(deathChance)) {
      killPerson(world, king, '战死');
      kingDied = true;
      effectiveInfluence = 0;
    } else {
      const mult = opts.influenceMultiplier ?? CAPITAL_LOSS_INFLUENCE_MULTIPLIER;
      king.influence = Math.floor(Math.max(0, influenceBefore) * mult);
      effectiveInfluence = king.influence;
    }
  } else {
    effectiveInfluence = 0;
  }

  const royalClanId = oldK.royalClanId || (king?.clanId ?? null);
  const splits = [];
  // 先按“负忠诚必独立 / 远离新都且无商路按(100-n)%概率独立”筛出触发城市
  const remainingCities = citiesOfKingdom(world, oldK).filter((c) => c && c.alive && c.id !== oldK.capitalCityId && c.kingdomId === oldK.id);
  const triggeredCities = [];
  const triggeredIds = new Set();
  for (const city of remainingCities) {
    const prob = opts.independenceChanceOverride != null && typeof opts.independenceChanceOverride === 'function'
      ? opts.independenceChanceOverride(city)
      : capitalIndependenceChance(world, city, newCap);
    if (prob >= 1) { triggeredCities.push(city); triggeredIds.add(city.id); }
    else if (prob > 0 && world.rng.chance(prob)) { triggeredCities.push(city); triggeredIds.add(city.id); }
  }
  // 额外保留：按失都后国君影响力计算的分裂概率与上述判定叠加；命中时即使无低忠城市也会促成分裂
  const splitChance = opts.splitChance ?? capitalSplitChance(effectiveInfluence);
  let influenceSplitTriggered = false;
  if (splitChance > 0 && world.rng.chance(splitChance)) {
    influenceSplitTriggered = true;
    let extra = remainingCities.filter((c) => {
      const lord = c.lordId ? world.getPerson(c.lordId) : null;
      return !!(lord && lord.alive && lord.role !== 'king' && royalClanId && lord.clanId === royalClanId);
    });
    if (!extra.length && royalClanId) {
      extra = remainingCities.filter((c) => (world.people || []).some((p) => p && p.alive && p.age >= 16
        && p.clanId === royalClanId && p.cityId === c.id && p.id !== oldK.rulerId && p.role !== 'king'));
    }
    for (const c of extra) {
      if (!triggeredIds.has(c.id)) { triggeredIds.add(c.id); triggeredCities.push(c); }
    }
  }
  // 参考叛乱事件：按领土接壤归并区域，每个区域合建一个由原皇族成员统治的新国家
  const regions = groupIndependentCitiesByRegion(world, triggeredCities);
  for (const group of regions) {
    if (!oldK.alive) break;
    if (!group.length) continue;
    const ruler = pickRoyalRulerForRegion(world, oldK, group, royalClanId);
    if (!ruler) continue; // 区域内无原皇族成员可推举，维持旧国
    const newStage = oldK.stage === 'empire' ? 'kingdom' : oldK.stage;
    const newK = createKingdom(world, { stage: newStage, founderName: ruler.name });
    splitInheritTechs(world, newK, oldK, { silent: true });
    const capitalCity = group.slice().sort((a, b) => ((b.pop || 0) - (a.pop || 0)) || (a.id - b.id))[0];
    newK.capitalCityId = capitalCity.id;
    // 失都独立：按脱离城市比例拆分旧国国库
    splitTreasuryForSecession(world, oldK, newK, group.length);
    for (const city of group) {
      transferCity(world, city, newK, { cause: '失都独立' });
      if (oldK.reign) oldK.reign.citiesLost = (oldK.reign.citiesLost || 0) + 1;
    }
    installRuler(world, newK, ruler, { forceRoyal: true, newEra: true });
    if (newStage === 'tribe' || newStage === 'city') ruler.role = 'king';
    // 与旧国进入叛乱战事（若旧国已有主攻叛乱战则并入守方）
    let war = null;
    for (const w of warsOf(world, oldK.id)) {
      if (!w.active || w.type !== 'rebellion') continue;
      const mainAtt = w.mainAttackerId ?? w.attackers?.[0];
      if (mainAtt === oldK.id) { war = w; break; }
    }
    if (war) joinWarDefenders(world, war, newK, { silent: true });
    else war = declareWar(world, oldK.id, newK.id, 'rebellion', { ignoreTruce: true, silentLog: true });
    const cityIds = group.map((c) => c.id);
    const cityNames = group.map((c) => c.name).join('、');
    const rec = {
      cityId: capitalCity.id, cityName: capitalCity.name, cityIds, cityNames,
      kingdomId: newK.id, kingdomName: newK.name, rulerId: ruler.id, rulerName: ruler.name, warId: war?.id ?? null,
    };
    splits.push(rec);
    logEvent(world, {
      type: 'rebellion',
      title: '失都分裂',
      text: `${oldK.name}都城陷落、威信动摇，${cityNames}等地原皇族${ruler.name}被推举为主，建${newK.name}${group.length > 1 ? `，据${group.length}城自立` : '自立'}。`,
      refs: { kingdomId: newK.id, oldKingdomId: oldK.id, cityId: capitalCity.id, personId: ruler.id, warId: war?.id },
      importance: 3,
    });
    world.emit('rebellion', { newKingdomId: newK.id, oldKingdomId: oldK.id, cityId: capitalCity.id, cityIds, extraCities: group.length - 1, cause: 'capital_lost' });
  }
  return {
    kingDied,
    kingInfluence: effectiveInfluence,
    splitChance,
    influenceSplitTriggered,
    triggeredCityIds: triggeredCities.map((c) => c.id),
    splits,
  };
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
  if (city.buildProject) {
    cancelBuildProject(world, city);
  }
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
    const defenderTook = isWarDefender(world, war, capturedBy.id) && isWarAttacker(war, oldK.id);
    const delta = defenderTook ? -22 : 22;
    war.score = clamp((war.score || 0) + delta, -150, 150);
    if (delta > 0 && capturedBy.reign) capturedBy.reign.citiesGained = (capturedBy.reign.citiesGained || 0) + 1;
    if (war.type === 'rebellion' && isWarAttacker(war, capturedBy.id) && oldK.id === (war.mainDefenderId ?? war.defenders[0]) && capturedBy.reign) {
      capturedBy.reign.suppressedRebellions = (capturedBy.reign.suppressedRebellions || 0) + 1;
    }
    if (oldK.reign) {
      oldK.reign.citiesLost = (oldK.reign.citiesLost || 0) + 1;
      if (wasCapital) oldK.reign.capitalLost = true;
    }
  }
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
  if (wasCapital && oldK.alive && citiesOfKingdom(world, oldK).length > 0) {
    handleCapitalLoss(world, oldK, city, { capturedBy });
  }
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
export function getPeaceWinnerLoser(world, war) {
  if (!war || isTotalWar(war)) return null;
  const kA = world.getKingdom(war.mainAttackerId ?? war.attackers?.[0]);
  const kB = world.getKingdom(war.mainDefenderId ?? war.defenders?.[0]);
  if (!kA || !kB || !kA.alive || !kB.alive || kA.id === kB.id) return null;
  let deadAttackers = 0;
  for (const id of (war.allAttackers || war.attackers || [])) deadAttackers += war.casualties?.[id] || 0;
  let deadDefenders = 0;
  for (const id of (war.allDefenders || war.defenders || [])) deadDefenders += war.casualties?.[id] || 0;
  const citiesA = citiesOfKingdom(world, kA);
  const citiesB = citiesOfKingdom(world, kB);
  const scoreA = (deadDefenders * 2) + kingdomWarriorsCount(world, kA.id) + (citiesA.length * 10);
  const scoreB = (deadAttackers * 2) + kingdomWarriorsCount(world, kB.id) + (citiesB.length * 10);
  const winner = scoreA >= scoreB ? kA : kB;
  const loser = scoreA >= scoreB ? kB : kA;
  return {
    winner, loser,
    winnerCities: winner === kA ? citiesA : citiesB,
    loserCities: winner === kA ? citiesB : citiesA,
  };
}

export function tryPeaceLandCession(world, war, opts = {}) {
  if (!war || isTotalWar(war)) return null;
  const kA = world.getKingdom(war.mainAttackerId ?? war.attackers?.[0]);
  const kB = world.getKingdom(war.mainDefenderId ?? war.defenders?.[0]);
  if (!kA || !kB || !kA.alive || !kB.alive || kA.id === kB.id) return null;

  const chance = opts.landCessionChance != null
    ? Number(opts.landCessionChance)
    : (world.raceLaws?.peaceCession ?? DEFAULT_PEACE_LAND_CESSION_CHANCE);
  if (!(chance > 0)) return null;

  const wl = getPeaceWinnerLoser(world, war);
  if (!wl) return null;
  const { winner, loser, winnerCities, loserCities } = wl;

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

/**
 * 原版 WarManager.endWar（逐行复刻）+ War.endForSides：
 * 1) 标记战事结束并移出管理器（civilbox 保留对象供战史/UI，active=false）；
 * 2) 对“结束时仍在攻/守名单中的国家”逐个 checkEndWar（写 lastWarEnd）；
 * 3) 对“结束时仍在攻方名单 × 守方名单”的每一对国家写 relation.timestamp_last_war_ended；
 *    （total_war 的守方名单为空，因此不会给动态守方写停战时间戳——与原版一致）
 * 4) 原版不归还已占城池、不自动改换领土归属；本函数只做运行时清理（脱离无战事的战役/围城/征军）。
 * 5) 唯一附加钩子：GodBox 和平割地（mod 扩展），仅在非灭国、非总战、非 silent 时按世界法则概率触发，可关。
 */
export function endWar(world, war, opts = {}) {
  if (!war || !war.active) return false;
  ensureWarHistoryLists(war);
  const totalWar = isTotalWar(war);
  const score = war.score || 0;
  const mainAId = war.mainAttackerId ?? null;
  const mainDId = totalWar ? null : (war.mainDefenderId ?? null);
  const mainA = mainAId != null ? world.getKingdom(mainAId) : null;
  const mainD = mainDId != null ? world.getKingdom(mainDId) : null;
  const mainAAlive = !!mainA?.alive;
  const mainDAlive = !!mainD?.alive;

  const endSideA = [...new Set(war.attackers || [])];
  const endSideD = [...new Set(war.defenders || [])];
  const aliveAttackers = endSideA.filter((id) => world.getKingdom(id)?.alive);
  const aliveDefenders = totalWar
    ? getWarDefenders(world, war).filter((id) => world.getKingdom(id)?.alive)
    : endSideD.filter((id) => world.getKingdom(id)?.alive);
  const annihilation = opts.annihilation ?? false;

  // GodBox 扩展：和谈割地（非原版；可通过世界法则 peaceCession=0 或 allowLandCession:false 关闭）
  let cededCity = null;
  const cessionChance = opts.landCessionChance != null ? Number(opts.landCessionChance) : (world.raceLaws?.peaceCession ?? 0);
  if (!annihilation && !totalWar && opts.allowLandCession !== false && !opts.silent && cessionChance > 0) {
    cededCity = tryPeaceLandCession(world, war, opts);
  }

  war.endTotals = snapshotWarSides(world, war);
  war.active = false;
  war.state = 'ended';
  war.alive = false;
  war.endYear = world.year;
  war.endMonth = world.month;
  war.endDay = world.dayIndex;

  // ---- 原版 War.endForSides() ----
  for (const id of endSideA) {
    const k = world.getKingdom(id);
    if (k) checkEndWarKingdom(world, k);
  }
  for (const id of endSideD) {
    const k = world.getKingdom(id);
    if (k) checkEndWarKingdom(world, k);
  }
  for (const a of endSideA) {
    for (const d of endSideD) {
      if (a !== d) noteWarEndedBetween(world, a, d);
    }
  }

  // 运行时清理：无战事国家间的在途战役/围城/闲置征军
  const allAffected = [...new Set([...(war.allAttackers || []), ...(war.allDefenders || []), ...endSideA, ...endSideD, ...(totalWar ? aliveDefenders : [])])];
  cleanupPostWarCombat(world, allAffected);

  const survivingDefAllies = !totalWar && !mainDAlive && aliveDefenders.some((id) => id !== mainDId);
  const survivingAttAllies = !totalWar && !mainAAlive && aliveAttackers.some((id) => id !== mainAId);
  const annihilationSummary = totalWar
    ? (mainAAlive ? '独霸四海，余国尽亡' : '主战国覆灭，总战遂止')
    : !mainDAlive && mainAAlive
      ? (survivingDefAllies ? '主守国覆灭，诸盟邦随止' : '守方覆灭，城归攻方')
      : !mainAAlive && mainDAlive
        ? (survivingAttAllies ? '主攻国覆灭，诸盟邦随止' : '攻方覆灭，守方得存')
        : '两败俱伤，战事遂止';
  // 求和赔款：非灭国和平结束时，败者交出 30% 国库给胜者
  let indemnity = null;
  let peaceWinnerId = null;
  let peaceLoserId = null;
  if (!annihilation && !totalWar && mainAAlive && mainDAlive) {
    const wl = getPeaceWinnerLoser(world, war);
    if (wl) {
      peaceWinnerId = wl.winner.id;
      peaceLoserId = wl.loser.id;
      const amount = Math.floor(Math.max(0, wl.loser.treasury || 0) * PEACE_INDEMNITY_RATE);
      if (amount > 0) {
        wl.loser.treasury = Math.max(0, (wl.loser.treasury || 0) - amount);
        wl.winner.treasury = (wl.winner.treasury || 0) + amount;
      }
      indemnity = { fromId: wl.loser.id, toId: wl.winner.id, amount };
    }
  }
  const indemnityNote = indemnity && indemnity.amount > 0
    ? `，${world.getKingdom(indemnity.fromId)?.name || '败方'}赔款${indemnity.amount}金`
    : '';
  const basePeaceSummary = (cededCity
    ? `各守其地，${world.getKingdom(cededCity.fromKingdomId)?.name || '败方'}割让${cededCity.cityName}`
    : '罢兵休战，各守既得城池') + indemnityNote;
  const attackerWon = annihilation
    ? (mainAAlive && !mainDAlive) || (aliveAttackers.length > 0 && aliveDefenders.length === 0)
    : score >= 0;
  const defenderWon = annihilation
    ? (mainDAlive && !mainAAlive) || (aliveDefenders.length > 0 && aliveAttackers.length === 0)
    : score < 0;
  const endReason = opts.endReason || (annihilation ? classifyWarEndReason(world, war) : 'peace');

  war.result = {
    keepOccupied: true,
    attackerWon,
    defenderWon,
    returned: 0,
    score,
    annihilation,
    endReason,
    cededCity,
    indemnity,
    winnerId: peaceWinnerId,
    loserId: peaceLoserId,
    summary: annihilation ? annihilationSummary : basePeaceSummary,
  };

  // 灭国之战不记「停战议和」（史册已由城破/国家灭亡事件记述）
  if (!annihilation && !opts.silent) {
    const aNames = (endSideA.length ? endSideA : (war.allAttackers || [])).map((id) => world.getKingdom(id)?.name).filter(Boolean).join('、') || '攻方';
    const dNames = totalWar
      ? '天下诸国'
      : ((endSideD.length ? endSideD : (war.allDefenders || [])).map((id) => world.getKingdom(id)?.name).filter(Boolean).join('、') || '守方');
    logEvent(world, {
      type: 'peace',
      title: '停战议和',
      text: `${aNames}与${dNames}罢兵言和（${war.name}）：${war.result.summary}。`,
      refs: { warId: war.id },
      importance: 2,
    });
  }
  world.emit('warEnd', war);
  return true;
}

function classifyWarEndReason(world, war) {
  const totalWar = isTotalWar(war);
  const mainA = world.getKingdom(war.mainAttackerId);
  const mainD = totalWar ? null : world.getKingdom(war.mainDefenderId);
  const aliveCivCount = (world.kingdoms || []).filter((k) => k.alive).length;
  if (totalWar) {
    if (!mainA || !mainA.alive) return 'main_attacker_eliminated';
    if (aliveCivCount <= 1) return 'total_war_victory';
    if ((war.attackers || []).length === 0) return 'main_attacker_eliminated';
    return 'total_war_victory';
  }
  if (!mainD || !mainD.alive) return 'main_defender_eliminated';
  if (!mainA || !mainA.alive) return 'main_attacker_eliminated';
  if (warGetAgeYears(world, war) > 10 && (citiesOfKingdom(world, mainA).length === 0 || citiesOfKingdom(world, mainD).length === 0)) {
    return 'no_cities_timeout';
  }
  if ((war.attackers || []).length === 0) return 'main_attacker_eliminated';
  if ((war.defenders || []).length === 0) return 'main_defender_eliminated';
  return 'war_ended';
}

/** 兼容旧接口：以“非灭国”方式结束战事（原版 stop_war / 神力调停均走 endWar） */
export function makePeace(world, war, opts = {}) {
  return endWar(world, war, { ...opts, annihilation: opts.annihilation ?? false });
}

/**
 * 原版 WarManager.update（逐行复刻）：遍历存活战事，isActive() 为 false 的立即 endWar。
 * - 非 total_war：主攻/主守任一覆灭即终战（一对多中主守覆灭，其余盟邦全部随止）；
 *   非主战盟邦覆灭仅剔除名单、战事继续；
 * - total_war：单个守方覆灭不终战，仅主攻覆灭或天下仅余 ≤1 国时终战；
 * - 战龄 getAge()>10（已过年数≥10）且主攻或主守无城时也终战。
 */
export function updateWars(world) {
  for (const war of world.wars || []) {
    if (!war || !war.active) continue;
    if (!isWarNaturallyActive(world, war)) {
      endWar(world, war, { annihilation: true, endReason: classifyWarEndReason(world, war), silent: true });
    }
  }
}
