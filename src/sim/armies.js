// 军队：守军与征军编成、行军、接战、围城
import { baseBattleStats } from '../entities/person.js';
import { techsUnlockedEffects } from '../data/techs.js';
import { findPath } from '../world/pathfinding.js';
import {
  startBattle, disbandArmy, removeArmy, armyDisplayName, reinforceBattle,
  ensureFieldArmyLeader, orderFieldArmyReturnHome,
} from './battle.js';
import { isAtWar, warEnemyKingdoms, warsOf } from './war.js';
import { updateCityCaptures } from './capture.js';
import { ensureCityGeneral } from './succession.js';
import { logEvent } from './events.js';
import { clamp } from '../core/util.js';
import { TILE } from '../core/constants.js';
import { isWalkableAt } from '../world/map_ops.js';
import { areAlliedKingdoms } from '../entities/kingdom.js';
import {
  OWN_SUPPLY_PER_DAY, ALLY_SUPPLY_PER_DAY, SEA_SUPPLY_PER_DAY, FOREIGN_SUPPLY_PER_DAY,
  MAX_SUPPLY, FIELD_START_SUPPLY,
} from './supply.js';
import { activeWonderEffects } from './wonders.js';
import {
  ARMY_UPKEEP_PER_SOLDIER, ARMY_UPKEEP_STAGE_MULTIPLIERS, MILITARY_BUDGET_SHARE,
  WARTIME_GARRISON_BUDGET_SHARE, TREASURY_MILITARY_BUDGET_RATE,
} from './economy.js';

const FIELD_STAGE_MAX = { tribe: 1, city: 1, kingdom: 2, empire: 3 };

export function makeArmy(world, opts) {
  const id = world.nextId('army');
  const army = {
    id,
    kingdomId: opts.kingdomId,
    kind: opts.kind || 'field',
    homeCityId: opts.homeCityId || null,
    leaderId: opts.leaderId || null,
    units: [],
    x: opts.x ?? 0,
    y: opts.y ?? 0,
    path: [],
    pathIdx: 0,
    targetCityId: null,
    objective: opts.objective || (opts.kind === 'garrison' ? 'garrison' : 'attack'),
    state: opts.state || (opts.kind === 'garrison' ? 'garrison' : 'idle'),
    formation: opts.formation || 'block',
    stance: 'aggressive',
    battleId: null,
    siegeProgress: 0,
    supply: opts.supply ?? (opts.kind === 'garrison' ? 60 : 50),
    maxSupply: 60,
    hungerAccum: 0,
    createdYear: world.year,
    alive: true,
  };
  world.armies.push(army);
  world.armyById.set(id, army);
  return army;
}

function sideMetaFor(world, kingdom) {
  const eff = techsUnlockedEffects(kingdom?.techs || []);
  return { eff, quality: 0, smith: 0 };
}

export function addUnitToArmy(world, army, person, isLeader = false) {
  if (!person || !person.alive || person.armyId) return null;
  const k = world.getKingdom(army.kingdomId);
  const eff = techsUnlockedEffects(k?.techs || []);
  const wonderArmyMul = activeWonderEffects(world, k).armyPowerMul || 0;
  const base = baseBattleStats(world, person);
  const unit = {
    pid: person.id,
    isLeader,
    hp: Math.round(base.maxHp * (isLeader ? 1.3 : 1)),
    maxHp: Math.round(base.maxHp * (isLeader ? 1.3 : 1)),
    atk: base.atk * (1 + (eff.armyAtkMul || 0) + wonderArmyMul),
    def: base.def * (1 + (eff.armyDefMul || 0) + wonderArmyMul),
    morale: 100,
  };
  person.armyId = army.id;
  if (isLeader) {
    person.notable = true;
    if (!['king', 'lord', 'heir', 'general'].includes(person.role)) person.role = 'general';
  } else {
    if (person.role === 'citizen' || person.role === 'soldier') person.role = 'soldier';
  }
  army.units.push(unit);
  return unit;
}

export function ensureGarrison(world, city) {
  let army = world.armies.find((a) => a.alive && a.kind === 'garrison' && a.homeCityId === city.id);
  if (army) return army;
  const map = world.map;
  army = makeArmy(world, {
    kingdomId: city.kingdomId,
    kind: 'garrison',
    homeCityId: city.id,
    x: (city.center % map.width) + 0.5,
    y: Math.floor(city.center / map.width) + 0.5,
    state: 'garrison',
    objective: 'garrison',
  });
  return army;
}

function syncGarrisonLeader(world, city, army) {
  const leader = city.lordId ? world.getPerson(city.lordId) : null;
  const desiredId = leader && leader.alive ? leader.id : null;
  if (army.leaderId === desiredId) return;
  // 移除旧将领单位
  const oldIdx = army.units.findIndex((u) => u.isLeader);
  if (oldIdx >= 0) {
    const oldPid = army.units[oldIdx].pid;
    army.units.splice(oldIdx, 1);
    const oldP = world.getPerson(oldPid);
    if (oldP && oldP.armyId === army.id) oldP.armyId = null;
  }
  army.leaderId = desiredId;
  if (desiredId) {
    let unit = army.units.find((u) => u.pid === desiredId);
    if (unit) {
      unit.isLeader = true;
      leader.armyId = army.id;
    } else if (!leader.armyId) {
      addUnitToArmy(world, army, leader, true);
    }
  }
}

/** 城市成年人口（16 岁及以上）；优先采用人口统计月度缓存，缺失时即时盘点 */
export function cityAdults(world, city) {
  if (!city || !city.alive) return 0;
  if (Number.isFinite(city.adults)) return city.adults;
  let n = 0;
  for (const p of world.people) {
    if (p.alive && p.cityId === city.id && p.age >= 16) n++;
  }
  city.adults = n;
  return n;
}

/**
 * 守军目标：参考原版 City.getArmyMaxTotalPercentage——按成年人口比例编制，
 * 和平约 10%~13%，战时 +8%，有兵营 +3%；总数绝不超过本城人口与成年人口。
 */
export function garrisonTarget(world, city, kingdom) {
  if (!city || !kingdom) return 0;
  const pop = city.pop || 0;
  if (pop < 12) return 0;
  const adults = cityAdults(world, city);
  if (adults <= 0) return 0;
  const stageIdx = ['tribe', 'city', 'kingdom', 'empire'].indexOf(kingdom.stage);
  const atWar = isAtWar(world, kingdom.id);
  const hasBarracks = (city.buildings || []).some((b) => b.type === 'barracks');
  const pct = 0.10 + stageIdx * 0.01 + (atWar ? 0.08 : 0) + (hasBarracks ? 0.03 : 0);
  const target = Math.floor(adults * clamp(pct, 0.06, 0.30));
  const maxByPop = Math.max(1, Math.floor(pop * 0.35));
  return clamp(Math.max(1, target), 0, Math.min(adults, maxByPop));
}

function recruitListFromCity(world, city, opts = {}) {
  const excludeNotable = opts.excludeNotable !== false;
  const out = [];
  for (const p of world.people) {
    if (!p.alive || p.cityId !== city.id) continue;
    if (p.armyId) continue;
    if (p.age < (opts.ageMin ?? 16) || p.age > (opts.ageMax ?? 46)) continue;
    if (!['citizen', 'soldier'].includes(p.role)) continue;
    if (excludeNotable && p.notable) continue;
    out.push(p);
  }
  out.sort((a, b) => (b.attr.wu + b.attr.jian * 0.5 + b.age * 0.03) - (a.attr.wu + a.attr.jian * 0.5 + a.age * 0.03));
  return out;
}

export function recruitCitizens(world, city, army, count, opts = {}) {
  if (!city || !army) return 0;
  const armyK = world.getKingdom(army.kingdomId);
  if (!armyK) return 0;
  // 只能在 own 城市征兵：同盟国境内仅可补给，无法征兵
  if (city.kingdomId !== armyK.id) return 0;
  // 国库无钱（0 金）：无法征兵（守军/出征军/补员一视同仁）
  if ((armyK.treasury || 0) <= 0) return 0;
  const list = recruitListFromCity(world, city, opts);
  let added = 0;
  for (const p of list) {
    if (added >= count) break;
    if (!p.alive || p.armyId) continue;
    const u = addUnitToArmy(world, army, p, false);
    if (u) added++;
  }
  return added;
}

function releaseUnitToCitizen(world, army) {
  const idx = army.units.findIndex((u) => !u.isLeader);
  if (idx < 0) return false;
  const u = army.units.splice(idx, 1)[0];
  const p = world.getPerson(u.pid);
  if (p) {
    p.armyId = null;
    if (p.role === 'soldier') p.role = 'citizen';
  }
  return true;
}

function paidUnitsOf(army) {
  return army.units.reduce((n, u) => n + (u.isLeader ? 0 : 1), 0);
}

function kingdomArmyUnits(world, kingdom) {
  let total = 0;
  for (const a of world.armies) {
    if (a.alive && a.kingdomId === kingdom.id) total += paidUnitsOf(a);
  }
  return total;
}

/** 可负担兵额：由月度上缴国库收入 × 军费预算占比 + 国库金币存量 × 月度可用比例 共同决定 */
export function affordableMilitaryUnits(world, kingdom) {
  let remitted = 0;
  for (const cid of kingdom.cities || []) {
    const c = world.getCity(cid);
    if (c && c.alive) remitted += c.production?.gold?.remitted || 0;
  }
  const wfx = activeWonderEffects(world, kingdom);
  const stageMul = (ARMY_UPKEEP_STAGE_MULTIPLIERS[kingdom.stage] ?? 1) * Math.max(0, 1 + (wfx.upkeepMul || 0));
  const perUnit = ARMY_UPKEEP_PER_SOLDIER * stageMul;
  if (perUnit <= 0) return Infinity;
  const treasury = Math.max(0, Number(kingdom.treasury) || 0);
  const budgetGold = remitted * MILITARY_BUDGET_SHARE + treasury * TREASURY_MILITARY_BUDGET_RATE;
  return Math.max(0, Math.floor(budgetGold / perUnit));
}

/** 军费超编裁剪：优先裁减出征军普通士卒，其次裁减守军普通士卒，保留将领 */
function enforceMilitaryBudget(world, kingdom) {
  const affordable = affordableMilitaryUnits(world, kingdom);
  let total = kingdomArmyUnits(world, kingdom);
  if (total <= affordable) return;
  const fields = world.armies
    .filter((a) => a.alive && a.kind === 'field' && a.kingdomId === kingdom.id)
    .sort((a, b) => b.units.length - a.units.length);
  for (const army of fields) {
    if (army.battleId || army.state === 'fighting') continue;
    while (total > affordable) {
      if (!releaseUnitToCitizen(world, army)) break;
      total--;
    }
    if (total <= affordable) break;
  }
  if (total <= affordable) return;
  const garrisons = world.armies
    .filter((a) => a.alive && a.kind === 'garrison' && a.kingdomId === kingdom.id)
    .sort((a, b) => b.units.length - a.units.length);
  for (const army of garrisons) {
    if (army.battleId || army.state === 'fighting') continue;
    while (total > affordable) {
      if (!releaseUnitToCitizen(world, army)) break;
      total--;
    }
    if (total <= affordable) break;
  }
}

export function updateGarrisons(world) {
  const pending = [];
  for (const city of world.cities) {
    if (!city.alive) continue;
    const k = world.getKingdom(city.kingdomId);
    if (!k || !k.alive) continue;
    const army = ensureGarrison(world, city);
    army.kingdomId = city.kingdomId;
    // 清理已故单位
    army.units = army.units.filter((u) => {
      const p = world.getPerson(u.pid);
      return p && p.alive;
    });
    syncGarrisonLeader(world, city, army);
    const target = garrisonTarget(world, city, k);
    // 减员：优先释放普通士兵（非将领、武力低者）
    while (army.units.length > target) {
      const idx = army.units.findIndex((u) => !u.isLeader);
      if (idx < 0) break;
      const u = army.units.splice(idx, 1)[0];
      const p = world.getPerson(u.pid);
      if (p) {
        p.armyId = null;
        if (p.role === 'soldier') p.role = 'citizen';
      }
    }
    pending.push({ city, k, army, target });
  }

  // 按国家收入约束守军总量：兵额不超过可负担军费预算（出征军先占预算，余下供守军）
  const groups = new Map();
  for (const item of pending) {
    let g = groups.get(item.k.id);
    if (!g) {
      enforceMilitaryBudget(world, item.k);
      const fieldUnits = world.armies
        .filter((a) => a.alive && a.kind === 'field' && a.kingdomId === item.k.id)
        .reduce((s, a) => s + paidUnitsOf(a), 0);
      const affordable = affordableMilitaryUnits(world, item.k);
      const atWar = isAtWar(world, item.k.id);
      const garrisonBudget = atWar ? Math.floor(affordable * WARTIME_GARRISON_BUDGET_SHARE) : affordable;
      g = {
        affordable,
        garrisonCap: Math.max(0, Math.min(affordable - fieldUnits, garrisonBudget)),
        items: [],
        total: 0,
      };
      groups.set(item.k.id, g);
    }
    g.items.push(item);
    g.total += paidUnitsOf(item.army);
  }
  for (const g of groups.values()) {
    // 超编裁剪：从兵额最多的守军开始释放普通士兵
    let excess = g.total - g.garrisonCap;
    if (excess > 0) {
      const sorted = g.items.slice().sort((a, b) => b.army.units.length - a.army.units.length);
      for (const item of sorted) {
        if (excess <= 0) break;
        while (excess > 0 && item.army.units.length > 0) {
          const idx = item.army.units.findIndex((u) => !u.isLeader);
          if (idx < 0) break;
          const u = item.army.units.splice(idx, 1)[0];
          const p = world.getPerson(u.pid);
          if (p) {
            p.armyId = null;
            if (p.role === 'soldier') p.role = 'citizen';
          }
          excess--;
          g.total--;
        }
      }
    }
    // 在剩余预算内补员至各城目标
    let remainingCap = Math.max(0, g.garrisonCap - g.total);
    if (remainingCap <= 0) continue;
    for (const item of g.items) {
      const need = item.target - item.army.units.length;
      if (need <= 0) continue;
      const want = Math.min(need, remainingCap);
      if (want <= 0) break;
      const added = recruitCitizens(world, item.city, item.army, want, { excludeNotable: true });
      remainingCap -= added;
      g.total += added;
    }
  }
}

export function stageIdxOf(k) {
  return ['tribe', 'city', 'kingdom', 'empire'].indexOf(k.stage);
}

export function maxFieldArmies(kingdom) {
  return FIELD_STAGE_MAX[kingdom.stage] || 1;
}

/**
 * 出征军上限：参考原版“战士上限 = 成年人口 × 比例”。
 * 人类基础可动员约 35% 成年人，其中一部分留在守军/生产，出征军按约 28%~36% 成年人计
 * （随阶段与兵营略增）；不再使用会脱离人口的固定高额兵营兵额，且上限绝不超过全国成年人口。
 */
export function fieldArmyCap(world, kingdom) {
  if (!kingdom || !kingdom.alive) return 0;
  const stageIdx = stageIdxOf(kingdom);
  let adults = 0;
  let hasBarracksCities = 0;
  for (const cid of kingdom.cities) {
    const c = world.getCity(cid);
    if (!c || !c.alive) continue;
    adults += cityAdults(world, c);
    if ((c.buildings || []).some((b) => b.type === 'barracks')) hasBarracksCities++;
  }
  if (adults <= 0) return 0;
  const pct = clamp(0.28 + stageIdx * 0.02 + Math.min(0.06, hasBarracksCities * 0.015), 0.2, 0.38);
  let cap = Math.floor(adults * pct);
  if (adults >= 8) cap = Math.max(8, cap);
  else cap = Math.max(1, Math.floor(adults * 0.5));
  return Math.min(adults, clamp(cap, 0, 60 + stageIdx * 30));
}

export function fieldArmyTargetSize(world, kingdom) {
  const stageIdx = stageIdxOf(kingdom);
  const cap = fieldArmyCap(world, kingdom);
  return Math.min(cap, 24 + stageIdx * 8 + (kingdom.cities.length || 1) * 3);
}

/**
 * 选择领兵出征的将军：必须是某城在任将军（每城人口满 100 设一将），且未在军中/战斗中。
 * 返回 { city, general } 或 null。没有可用将军时不出征（避免无将之师与将军闲居城中）。
 */
export function chooseFieldGeneral(world, kingdom) {
  if (!kingdom || !kingdom.alive) return null;
  const scan = () => {
    const list = [];
    for (const cid of kingdom.cities) {
      const city = world.getCity(cid);
      if (!city || !city.alive) continue;
      const g = city.generalId ? world.getPerson(city.generalId) : null;
      if (!g || !g.alive || g.role !== 'general' || g.kingdomId !== kingdom.id) continue;
      if (g.armyId || g.battleId) continue;
      const martial = g.attr.wu * 0.55 + g.attr.jian * 0.18 + g.attr.zhi * 0.15 + g.attr.ye * 0.08 + g.age * 0.04;
      list.push({ city, general: g, score: martial });
    }
    list.sort((a, b) => (b.score - a.score) || ((b.city.pop || 0) - (a.city.pop || 0)) || (a.city.id - b.city.id));
    return list;
  };
  let list = scan();
  if (!list.length) {
    // 补任本应满百人设将的城市后再找
    for (const cid of kingdom.cities) {
      const city = world.getCity(cid);
      if (!city || !city.alive || (city.pop || 0) < 100) continue;
      ensureCityGeneral(world, city);
    }
    list = scan();
  }
  return list[0] || null;
}

export function chooseGeneral(world, kingdom) {
  const pick = chooseFieldGeneral(world, kingdom);
  return pick ? pick.general : null;
}

/** 军队当前是否位于本国领土（所在格所属城市归本国所有） */
export function armyOnOwnTerritory(world, army) {
  if (!world || !army || !army.alive) return false;
  const map = world.map;
  const tx = clamp(Math.floor(army.x), 0, map.width - 1);
  const ty = clamp(Math.floor(army.y), 0, map.height - 1);
  const cid = map.owner[ty * map.width + tx];
  if (cid === -1) return false;
  const city = world.getCity(cid);
  const k = world.getKingdom(army.kingdomId);
  return !!(city && city.alive && k && k.alive && city.kingdomId === k.id);
}

/** 军队当前是否位于同盟国领土（所在格所属城市归同盟国所有） */
export function armyOnAlliedTerritory(world, army) {
  if (!world || !army || !army.alive) return false;
  const map = world.map;
  const tx = clamp(Math.floor(army.x), 0, map.width - 1);
  const ty = clamp(Math.floor(army.y), 0, map.height - 1);
  const cid = map.owner[ty * map.width + tx];
  if (cid === -1) return false;
  const city = world.getCity(cid);
  if (!city || !city.alive) return false;
  return areAlliedKingdoms(world, army.kingdomId, city.kingdomId);
}

/** 令增援军前往与目标友军汇合（目标可能移动/围城/在海上，由每日逻辑按需重新寻路） */
export function assignArmyReinforce(world, army, host) {
  if (!army || !army.alive || !host || !host.alive || army.id === host.id) return false;
  const map = world.map;
  const w = map.width;
  const st = nearestWalkableTileToPos(world, army.x, army.y);
  if (st < 0) return false;
  const gx = clamp(Math.floor(host.x), 0, map.width - 1);
  const gy = clamp(Math.floor(host.y), 0, map.height - 1);
  const goal = gy * w + gx;
  const k = world.getKingdom(army.kingdomId);
  const allowSea = !!(k && (k.techs || []).includes('sailing'));
  const res = findPath(map, st, goal, { allowSea, maxCost: allowSea ? 620 : 280, maxExpand: 16000 });
  if (!res) return false;
  army.path = res.path;
  army.pathIdx = res.path.length > 1 ? 1 : 0;
  army.objective = 'reinforce';
  army.reinforceArmyId = host.id;
  army.targetCityId = null;
  army.state = 'marching';
  army.siegeProgress = 0;
  return true;
}

/** 两支同国出征军汇合：增援军全部并入主军（保留主军主将），增援军番号撤销 */
export function mergeFieldArmies(world, host, guest) {
  if (!host || !guest || host === guest) return false;
  if (!host.alive || !guest.alive || host.kind !== 'field' || guest.kind !== 'field') return false;
  if (host.kingdomId !== guest.kingdomId) return false;
  const hostLeader = host.leaderId ? world.getPerson(host.leaderId) : null;
  const hostLeaderAlive = !!(hostLeader && hostLeader.alive && host.units.some((u) => u.pid === hostLeader.id));
  let assignedLeader = false;
  for (const u of guest.units) {
    const p = world.getPerson(u.pid);
    if (!p || !p.alive) continue;
    const makeLeader = !hostLeaderAlive && !assignedLeader && u.isLeader;
    u.isLeader = !!makeLeader;
    if (makeLeader) {
      host.leaderId = p.id;
      assignedLeader = true;
    }
    host.units.push(u);
    p.armyId = host.id;
  }
  if (!hostLeaderAlive && !assignedLeader && guest.leaderId) {
    const gl = world.getPerson(guest.leaderId);
    if (gl && gl.alive) host.leaderId = gl.id;
  }
  guest.units = [];
  removeArmy(world, guest, { silent: true });
  return true;
}

function nearestWalkableTileToPos(world, x, y) {
  const map = world.map;
  const w = map.width;
  const h = map.height;
  const cx = clamp(Math.floor(x), 0, w - 1);
  const cy = clamp(Math.floor(y), 0, h - 1);
  if (isWalkableAt(map, cy * w + cx)) return cy * w + cx;
  let best = -1;
  let bd = Infinity;
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const i = ny * w + nx;
      if (!isWalkableAt(map, i)) continue;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
  }
  return best;
}

export function raiseFieldArmy(world, kingdom, opts = {}) {
  if (!kingdom || !kingdom.alive) return null;
  if ((kingdom.treasury || 0) <= 0) return null; // 国库无钱无法征兵出征
  const cities = kingdom.cities.map((id) => world.getCity(id)).filter((c) => c && c.alive);
  if (!cities.length) return null;
  let reinforceHost = null;
  if (opts.objective === 'reinforce' && opts.reinforceArmyId != null) {
    reinforceHost = world.getArmy(opts.reinforceArmyId);
    if (!reinforceHost || !reinforceHost.alive || reinforceHost.kind !== 'field' || reinforceHost.kingdomId !== kingdom.id) return null;
  }
  // 每次出征必须由在任将军统领；该将军从本城随军出征，不再留在城中
  const pick = chooseFieldGeneral(world, kingdom);
  if (!pick) return null;
  const home = pick.city;
  const leader = pick.general;
  const map = world.map;
  const army = makeArmy(world, {
    kingdomId: kingdom.id,
    kind: 'field',
    homeCityId: home.id,
    leaderId: leader.id,
    x: (home.center % map.width) + 0.5,
    y: Math.floor(home.center / map.width) + 0.5,
    state: 'idle',
    objective: reinforceHost ? 'reinforce' : 'attack',
  });
  if (reinforceHost) army.reinforceArmyId = reinforceHost.id;
  addUnitToArmy(world, army, leader, true);
  const targetSize = fieldArmyTargetSize(world, kingdom);
  const capByReinforce = reinforceHost && opts.maxInitialSize != null ? Math.max(0, Math.floor(opts.maxInitialSize)) : Infinity;
  const capByOpt = opts.maxSize != null ? Math.max(0, Math.floor(opts.maxSize)) : Infinity;
  const initialSize = Math.min(targetSize, capByReinforce, capByOpt, 8 + stageIdxOf(kingdom) * 2 + (opts.initialCount || 0));
  // 优先从将军所在城征发，其次其他城池
  const sortedCities = [home, ...cities.filter((c) => c.id !== home.id).sort((a, b) => (b.pop || 0) - (a.pop || 0))];
  for (const c of sortedCities) {
    if (army.units.length >= initialSize) break;
    // 单城小国也须能凑齐基本出征人数：每城至少可征 8 人（不超过该城人口与剩余编制）
    const quota = Math.max(8, Math.floor((c.pop || 0) * 0.04) + 1);
    const want = Math.min(initialSize - army.units.length, quota);
    if (want > 0) recruitCitizens(world, c, army, want, { excludeNotable: true });
  }
  if (army.units.length < 8) {
    disbandArmy(world, army, { silent: true });
    return null;
  }
  if (reinforceHost) {
    kingdom.ai.reinforceCooldown = 4;
  } else {
    kingdom.ai.armyCooldown = 5;
  }
  army.supply = FIELD_START_SUPPLY;
  logEvent(world, {
    type: 'war',
    title: reinforceHost ? '领兵增援' : '点将出征',
    text: reinforceHost
      ? `${kingdom.name}以${leader.name}将军为将，自${home.name}征发${army.units.length}人驰援前线，往汇${world.getPerson(reinforceHost.leaderId)?.name || '友军'}之师。`
      : `${kingdom.name}以${leader.name}将军为将，自${home.name}征发${army.units.length}人出征。`,
    refs: { kingdomId: kingdom.id, personId: leader.id, cityId: home.id },
    importance: 1,
  });
  if (reinforceHost) {
    assignArmyReinforce(world, army, reinforceHost);
    return army;
  }
  const tgt = pickWarTarget(world, kingdom);
  if (tgt) assignArmyTarget(world, army, tgt.city.id);
  return army;
}

export function pickWarTarget(world, kingdom) {
  const enemies = warEnemyKingdoms(world, kingdom.id);
  if (!enemies.size) return null;
  const map = world.map;
  const home = world.getCity(kingdom.capitalCityId) || world.getCity(kingdom.cities[0]);
  if (!home) return null;
  const hx = home.center % map.width;
  const hy = Math.floor(home.center / map.width);
  const allowSea = (kingdom.techs || []).includes('sailing');
  // 优先收复失地
  const candidates = [];
  for (const w of warsOf(world, kingdom.id)) {
    for (const occ of w.occupied) {
      if (occ.originalKingdomId === kingdom.id && !occ.ceded) {
        const c = world.getCity(occ.cityId);
        if (c && c.alive && c.kingdomId !== kingdom.id) candidates.push({ city: c, priority: -20 });
      }
    }
  }
  for (const eid of enemies) {
    const ek = world.getKingdom(eid);
    if (!ek || !ek.alive) continue;
    for (const cid of ek.cities) {
      const c = world.getCity(cid);
      if (!c || !c.alive) continue;
      const dx = (c.center % map.width) - hx;
      const dy = Math.floor(c.center / map.width) - hy;
      const dist = Math.hypot(dx, dy);
      const defense = c.pop * 0.02 + (c.local?.armyCap || 0) * 0.2 + (c.local?.defense || 0) * 10;
      candidates.push({ city: c, priority: dist + defense * 0.3 });
    }
  }
  candidates.sort((a, b) => a.priority - b.priority);
  let tries = 0;
  for (const cand of candidates) {
    if (tries >= 8) break;
    tries++;
    const path = findPath(map, home.center, cand.city.center, { allowSea, maxCost: allowSea ? 420 : 180, maxExpand: 16000 });
    if (path) return { city: cand.city, path: path.path };
  }
  return null;
}

export function assignArmyTarget(world, army, targetCityId, opts = {}) {
  const target = world.getCity(targetCityId);
  if (!target || !target.alive) return false;
  const k = world.getKingdom(army.kingdomId);
  if (!k) return false;
  // 国库空虚：军队只能守城，不允许下达进攻性进军命令
  if (!opts.defend && (k.treasury || 0) <= 0) return false;
  const map = world.map;
  const st = nearestWalkableTileToPos(world, army.x, army.y);
  if (st < 0) return false;
  const allowSea = (k.techs || []).includes('sailing');
  const res = findPath(map, st, target.center, { allowSea, maxCost: allowSea ? 520 : 220, maxExpand: 16000 });
  if (!res) return false;
  army.path = res.path;
  army.pathIdx = res.path.length > 1 ? 1 : 0;
  army.targetCityId = targetCityId;
  army.objective = opts.defend ? 'defend' : 'attack';
  army.state = 'marching';
  army.siegeProgress = 0;
  // 若已抵达目标城（路径极短）
  if (res.path.length <= 1) onArmyArrived(world, army);
  return true;
}

function terrainSpeed(world, army, tileIdx) {
  const map = world.map;
  const m = map.main[tileIdx];
  const k = world.getKingdom(army.kingdomId);
  const sailing = (k?.techs || []).includes('sailing');
  let sp;
  // 战役行军速度：1 日约 0.05 秒（1x），平地步速约 0.45 格/日（跨 30 格约 67 日/2 月）
  switch (m) {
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
  const owner = map.owner[tileIdx];
  if (owner !== -1 && world.getCity(owner)?.kingdomId === army.kingdomId) sp *= 1.25;
  if (m <= TILE.SHALLOW_WATER && sailing) sp *= 1.15;
  return sp;
}

function moveArmy(world, army, days = 1) {
  if (army.state !== 'marching' || !army.path || !army.path.length) return;
  const map = world.map;
  const w = map.width;
  let budget = 1.0 * days;
  let guard = 0;
  while (budget > 0.0001 && army.pathIdx < army.path.length && guard++ < 80) {
    const node = army.path[army.pathIdx];
    const nx = (node % w) + 0.5;
    const ny = Math.floor(node / w) + 0.5;
    const dx = nx - army.x;
    const dy = ny - army.y;
    const d = Math.hypot(dx, dy);
    const sp = terrainSpeed(world, army, node) || 0.4;
    const can = budget * sp;
    if (can >= d) {
      army.x = nx;
      army.y = ny;
      budget -= d / sp;
      army.pathIdx++;
    } else {
      army.x += (dx / d) * can;
      army.y += (dy / d) * can;
      budget = 0;
    }
  }
  if (army.pathIdx >= army.path.length) {
    onArmyArrived(world, army);
  }
}

function onArmyArrived(world, army) {
  if (army.objective === 'return') {
    const k = world.getKingdom(army.kingdomId);
    army.state = 'idle';
    army.objective = 'defend';
    army.targetCityId = null;
    army.path = [];
    army.pathIdx = 0;
    army.siegeProgress = 0;
    world.emit('armyFx', {
      type: 'armyEnter',
      x: army.x,
      y: army.y,
      color: k?.color || '#e2ab3b',
      kingdomId: army.kingdomId,
      leaderId: army.leaderId || null,
      reason: 'return',
    });
    if (!isAtWar(world, army.kingdomId)) {
      disbandArmy(world, army, { silent: true });
    }
    return;
  }
  if (army.objective === 'defend' || army.objective === 'reinforce') {
    army.state = 'idle';
    return;
  }
  // attack
  const target = army.targetCityId ? world.getCity(army.targetCityId) : null;
  if (!target || !target.alive || target.kingdomId === army.kingdomId || !isAtWar(world, army.kingdomId)) {
    army.state = 'idle';
    army.targetCityId = null;
    const next = pickWarTarget(world, world.getKingdom(army.kingdomId));
    if (next) assignArmyTarget(world, army, next.city.id);
    return;
  }
  army.state = 'idle';
}

function armyNear(world, army, x, y, r) {
  return Math.hypot(army.x - x, army.y - y) <= r;
}

/** 军队是否在本国城市附近/本国领土上（用于国库空虚时只守城判定） */
function armyDefendingHome(world, k, army) {
  if (!k || !army) return false;
  const map = world.map;
  const tx = clamp(Math.floor(army.x), 0, map.width - 1);
  const ty = clamp(Math.floor(army.y), 0, map.height - 1);
  const cid = map.owner[ty * map.width + tx];
  if (cid !== -1) {
    const oc = world.getCity(cid);
    if (oc && oc.alive && oc.kingdomId === k.id) return true;
  }
  for (const cityId of k.cities || []) {
    const c = world.getCity(cityId);
    if (!c || !c.alive) continue;
    if (Math.hypot((c.center % map.width) + 0.5 - army.x, Math.floor(c.center / map.width) + 0.5 - army.y) <= 7) return true;
  }
  return false;
}

function engageNearby(world, army) {
  if (!army.alive || economyGuard(army)) return false;
  if (!isAtWar(world, army.kingdomId)) return false;
  const enemies = warEnemyKingdoms(world, army.kingdomId);
  if (!enemies.size) return false;
  const ownK = world.getKingdom(army.kingdomId);
  const broke = !ownK || (ownK.treasury || 0) <= 0;
  // 国库空虚：只能守城；仅在靠近本国城市时迎击来犯敌军
  const canFight = !broke || armyDefendingHome(world, ownK, army);
  // 1) 敌方征军
  if (canFight) {
    for (const other of world.armies) {
      if (!other.alive || other.kind !== 'field' || other.state === 'fighting' || other.state === 'routing') continue;
      if (other.battleId) continue;
      if (!enemies.has(other.kingdomId)) continue;
      if (Math.hypot(other.x - army.x, other.y - army.y) <= 3.4) {
        const b = startBattle(world, army, other, { cityId: null });
        if (b) return true;
      }
    }
  }
  // 国库空虚时不得主动进攻/围困敌方城市
  if (broke) return false;
  // 2) 敌方城市（守军或围城）
  const map = world.map;
  for (const eid of enemies) {
    const ek = world.getKingdom(eid);
    if (!ek || !ek.alive) continue;
    for (const cid of ek.cities) {
      const city = world.getCity(cid);
      if (!city || !city.alive) continue;
      const cx = (city.center % map.width) + 0.5;
      const cy = Math.floor(city.center / map.width) + 0.5;
      if (Math.hypot(army.x - cx, army.y - cy) > 2.3) continue;
      const garrison = ensureGarrison(world, city);
      garrison.units = garrison.units.filter((u) => {
        const p = world.getPerson(u.pid);
        return p && p.alive;
      });
      if (garrison.units.length > 0 && !garrison.battleId) {
        const b = startBattle(world, army, garrison, { cityId: city.id });
        if (b) return true;
      }
      // 无守军 → 围城
      if (army.state !== 'sieging' || army.targetCityId !== city.id) {
        army.state = 'sieging';
        army.targetCityId = city.id;
        army.siegeProgress = 0;
        army.objective = 'attack';
        logEvent(world, {
          type: 'war',
          title: '兵临城下',
          text: `${armyDisplayName(world, army)}兵临${city.name}城下，四面围之。`,
          refs: { cityId: city.id, kingdomId: army.kingdomId },
          importance: 1,
        });
      }
      return true;
    }
  }
  return false;
}

function economyGuard(army) {
  return army.state === 'fighting' || army.battleId;
}

function cleanupStaleSieges(world) {
  for (const army of world.armies) {
    if (!army.alive || army.state !== 'sieging' || army.battleId) continue;
    const city = army.targetCityId ? world.getCity(army.targetCityId) : null;
    if (!city || !city.alive || city.kingdomId === army.kingdomId || !isAtWar(world, army.kingdomId)) {
      army.state = 'idle';
      army.siegeProgress = 0;
    }
  }
}

/** 每日推进军队：行军、接战、城域占领 */
export function stepArmiesDaily(world) {
  // 清理失效单位
  for (const army of world.armies.slice()) {
    if (!army.alive) continue;
    if (army.battleId) continue;
    const hadLeader = army.kind === 'field' && !!army.leaderId;
    army.units = army.units.filter((u) => {
      const p = world.getPerson(u.pid);
      return p && p.alive;
    });
    if (army.kind === 'field' && army.units.length === 0) {
      removeArmy(world, army, { reason: 'destroyed', fxType: hadLeader ? 'generalFall' : 'armyExit' });
    } else if (army.kind === 'field') {
      ensureFieldArmyLeader(world, army);
    }
  }
  // 和平时已脱离战斗的征军：先整队踏上归途（带返回动画），抵达都城后再解散
  for (const army of world.armies.slice()) {
    if (!army.alive || army.kind !== 'field' || army.battleId) continue;
    if (army.state === 'fighting' || army.state === 'sieging') continue;
    if (warsOf(world, army.kingdomId).length > 0) continue;
    if (army.objective === 'return') continue;
    orderFieldArmyReturnHome(world, army);
  }
  // 国库空虚：军队无力进攻，只能守城（取消围城/进攻行军并回守本城）
  for (const army of world.armies.slice()) {
    if (!army.alive || army.kind !== 'field' || army.battleId) continue;
    if (army.state === 'fighting' || army.state === 'routing') continue;
    if (army.objective === 'reinforce' || army.objective === 'return' || army.objective === 'defend') continue;
    const k = world.getKingdom(army.kingdomId);
    if (!k || (k.treasury || 0) > 0) continue;
    army.state = 'idle';
    army.path = [];
    army.pathIdx = 0;
    army.targetCityId = null;
    army.siegeProgress = 0;
    army.objective = 'defend';
    const homeId = army.homeCityId || k.capitalCityId || (k.cities && k.cities[0]);
    if (homeId != null) assignArmyTarget(world, army, homeId, { defend: true });
  }
  // 补给：在本国城池或本国领土上恢复补给；在同盟国境内按本国土地的一半恢复；深入敌境逐日消耗；
  // 渡海同样消耗但仅陆地的一半速度；国虚无钱无法补给；断粮会逃散减员
  for (const army of world.armies.slice()) {
    if (!army.alive || army.kind !== 'field' || army.battleId) continue;
    const w = world;
    const map = w.map;
    const tx = clamp(Math.floor(army.x), 0, map.width - 1);
    const ty = clamp(Math.floor(army.y), 0, map.height - 1);
    const owner = map.owner[ty * map.width + tx];
    const k = w.getKingdom(army.kingdomId);
    const onSea = map.main[ty * map.width + tx] <= TILE.SHALLOW_WATER;
    const canResupply = !!k && (k.treasury || 0) > 0;
    let supplyZone = null; // 'own' 本国土地 | 'ally' 同盟国土地（半额补给）
    if (!onSea) {
      if (owner !== -1) {
        const ownerCity = w.getCity(owner);
        const ownerKid = ownerCity && ownerCity.alive ? ownerCity.kingdomId : null;
        if (ownerKid === army.kingdomId) supplyZone = 'own';
        else if (ownerKid != null && areAlliedKingdoms(w, army.kingdomId, ownerKid)) supplyZone = 'ally';
      }
      if (!supplyZone && k) {
        for (const cid of k.cities) {
          const c = w.getCity(cid);
          if (!c || !c.alive) continue;
          if (Math.hypot((c.center % map.width) + 0.5 - army.x, Math.floor(c.center / map.width) + 0.5 - army.y) <= 5.5) { supplyZone = 'own'; break; }
        }
      }
    }
    if (onSea) {
      // 渡海也要消耗补给，仅为陆地行军消耗速度的一半（海上不恢复补给）
      army.supply = Math.max(0, (army.supply ?? 40) + SEA_SUPPLY_PER_DAY);
    } else if (supplyZone === 'own') {
      // 国库空虚：无法补给（不恢复；留在本国土地不额外消耗）
      if (canResupply) army.supply = Math.min(army.maxSupply ?? MAX_SUPPLY, (army.supply ?? 40) + OWN_SUPPLY_PER_DAY);
    } else if (supplyZone === 'ally') {
      // 同盟国境内：仅能获得本国土地上一半的补给
      if (canResupply) army.supply = Math.min(army.maxSupply ?? MAX_SUPPLY, (army.supply ?? 40) + ALLY_SUPPLY_PER_DAY);
    } else {
      army.supply = Math.max(0, (army.supply ?? 40) + FOREIGN_SUPPLY_PER_DAY);
    }
    if (army.supply <= 0 && army.units.length > 1) {
      army.hungerAccum = (army.hungerAccum || 0) + 1;
      if (army.hungerAccum >= 2) {
        army.hungerAccum = 0;
        const idx = army.units.findIndex((u) => !u.isLeader);
        if (idx >= 0) {
          const au = army.units.splice(idx, 1)[0];
          const p = w.getPerson(au.pid);
          if (p) {
            p.armyId = null;
            if (p.role === 'soldier') p.role = 'citizen';
          }
        }
      }
    } else if (army.hungerAccum) {
      army.hungerAccum = 0;
    }
    if (army.kind === 'field' && army.units.length <= 1 && army.state !== 'fighting' && (army.supply ?? 40) <= 0) {
      disbandArmy(w, army, { reason: 'starved' });
    }
  }
  for (const army of world.armies.slice()) {
    if (!army.alive || army.battleId) continue;
    if (army.state === 'marching') moveArmy(world, army, 1);
  }
  cleanupStaleSieges(world);
  // 增援汇合：领兵增援的将军抵达友军附近后合兵；目标移动时定期重新寻路
  for (const army of world.armies.slice()) {
    if (!army.alive || army.kind !== 'field' || army.objective !== 'reinforce') continue;
    const host = army.reinforceArmyId ? world.getArmy(army.reinforceArmyId) : null;
    if (!host || !host.alive || host.kind !== 'field' || host.kingdomId !== army.kingdomId) {
      army.objective = 'attack';
      army.reinforceArmyId = null;
      army.state = 'idle';
      army.path = [];
      army.pathIdx = 0;
      continue;
    }
    if (!army.battleId && !host.battleId && Math.hypot(host.x - army.x, host.y - army.y) <= 2.2) {
      mergeFieldArmies(world, host, army);
      continue;
    }
    if (army.battleId) continue;
    army._reinforceRepath = (army._reinforceRepath ?? 0) - 1;
    if (army._reinforceRepath <= 0 || !army.path || army.pathIdx >= army.path.length || army.state !== 'marching') {
      army._reinforceRepath = 6;
      assignArmyReinforce(world, army, host);
    }
  }
  for (const army of world.armies.slice()) {
    if (!army.alive || army.kind !== 'field' || army.battleId) continue;
    if (army.state === 'routing') continue;
    if (['idle', 'marching', 'sieging', 'garrison'].includes(army.state)) {
      engageNearby(world, army);
    }
  }
  // 城域占领：按城内攻守军力与箭塔控制点推进 / 衰减占领值
  updateCityCaptures(world);
  // 增援：邻近的友军加入正在进行的战役
  if (world.battles.length) {
    for (const battle of world.battles) {
      if (!battle.active) continue;
      for (const army of world.armies) {
        if (!army.alive || army.kind !== 'field' || army.battleId) continue;
        if (Math.hypot(army.x - battle.centerX, army.y - battle.centerY) > 3.2) continue;
        if (!isAtWar(world, army.kingdomId)) continue;
        const side = battle.sides.find((s) => s.kingdomId === army.kingdomId);
        if (!side) continue;
        if ((side.armyIds || [side.armyId]).includes(army.id)) continue;
        reinforceBattle(world, battle, army);
      }
    }
  }
}

/** 每月军队 AI：补员、成军、选目标、回防、驻军维护 */
export function updateArmyAI(world) {
  updateGarrisons(world);
  for (const k of world.kingdoms) {
    if (!k.alive) continue;
    if (k.ai.armyCooldown > 0) k.ai.armyCooldown = Math.max(0, k.ai.armyCooldown - 1);
    if (k.ai.reinforceCooldown > 0) k.ai.reinforceCooldown = Math.max(0, k.ai.reinforceCooldown - 1);
    enforceMilitaryBudget(world, k);
    const wars = warsOf(world, k.id);
    if (!wars.length) continue;
    const fieldArmies = world.armies.filter((a) => a.alive && a.kind === 'field' && a.kingdomId === k.id);
    const stageIdx = stageIdxOf(k);
    const fieldCap = fieldArmyCap(world, k);
    const targetSize = Math.min(fieldCap, 24 + stageIdx * 8 + k.cities.length * 3);

    // 超编裁剪：全国人口下降或兵额调整后，未参战征军先裁减普通士卒回乡
    let fieldTotal = fieldArmies.reduce((s, a) => s + a.units.length, 0);
    for (const army of fieldArmies) {
      if (fieldTotal <= fieldCap) break;
      if (army.battleId || army.state === 'fighting') continue;
      while (fieldTotal > fieldCap) {
        const idx = army.units.findIndex((u) => !u.isLeader);
        if (idx < 0) break;
        const u = army.units.splice(idx, 1)[0];
        const p = world.getPerson(u.pid);
        if (p) {
          p.armyId = null;
          if (p.role === 'soldier') p.role = 'citizen';
        }
        fieldTotal--;
      }
      if (army.units.length === 0) removeArmy(world, army);
    }
    // 补员：共享全国出征军总兵额，并受军费收入预算约束，避免多支征军叠加超编
    let budgetLeft = Math.max(0, affordableMilitaryUnits(world, k) - kingdomArmyUnits(world, k));
    let remainingField = Math.min(Math.max(0, fieldCap - fieldTotal), budgetLeft);
    for (const army of fieldArmies) {
      if (!army.alive) continue;
      if (remainingField <= 0) break;
      if (army.battleId || army.state === 'fighting' || army.state === 'sieging') continue;
      // 海外/海上/非本国领土上的部队不能凭空直接补员，只能回本国土地或等待增援军汇合
      if (!armyOnOwnTerritory(world, army)) continue;
      if (army.units.length >= targetSize) continue;
      if ((k.treasury || 0) < 8) break;
      const need = Math.min(8, targetSize - army.units.length, remainingField);
      const cities = k.cities.map((id) => world.getCity(id)).filter((c) => c && c.alive).sort((a, b) => b.pop - a.pop);
      let added = 0;
      for (const c of cities) {
        if (added >= need) break;
        if ((c.pop || 0) < 30) continue;
        const want = Math.min(need - added, Math.max(1, Math.floor((c.pop || 0) * 0.05) + 1));
        added += recruitCitizens(world, c, army, want, { excludeNotable: true });
      }
      remainingField = Math.max(0, remainingField - added);
      budgetLeft = Math.max(0, budgetLeft - added);
    }

    // 海外/海上部队补员：若另有闲置将军，派其领兵前往汇合（一支征军带兵前往，并入后取得兵源）
    if ((k.ai.reinforceCooldown || 0) <= 0 && remainingField >= 8 && (k.treasury || 0) >= 24) {
      const hasConvoy = world.armies.some((a) => a.alive && a.kind === 'field' && a.kingdomId === k.id && a.objective === 'reinforce');
      if (!hasConvoy) {
        const abroadNeed = fieldArmies
          .filter((a) => a.alive && a.objective !== 'reinforce' && a.objective !== 'return'
            && a.state !== 'routing' && a.units.length < targetSize && !armyOnOwnTerritory(world, a))
          .sort((a, b) => (a.units.length - b.units.length) || (a.id - b.id));
        const host = abroadNeed[0];
        if (host) {
          const convoy = raiseFieldArmy(world, k, { objective: 'reinforce', reinforceArmyId: host.id, maxInitialSize: remainingField });
          if (convoy) {
            remainingField = Math.max(0, remainingField - convoy.units.length);
            k.ai.reinforceCooldown = 4;
          }
        }
      }
    }

    // 成军
    const activeField = world.armies.filter((a) => a.alive && a.kind === 'field' && a.kingdomId === k.id && a.state !== 'return' && a.objective !== 'return');
    if (activeField.length < maxFieldArmies(k) && (k.ai.armyCooldown || 0) <= 0 && (k.treasury || 0) >= 24) {
      const totalSoldiers = activeField.reduce((s, a) => s + a.units.length, 0);
      const remainingMil = Math.max(0, affordableMilitaryUnits(world, k) - kingdomArmyUnits(world, k));
      if (totalSoldiers < fieldCap * 0.75 && remainingMil >= 8) {
        const hasManpower = k.cities.some((id) => {
          const c = world.getCity(id);
          return c && c.alive && (c.pop || 0) >= 65;
        });
        if (hasManpower) raiseFieldArmy(world, k, { maxSize: remainingMil });
      }
    }
    enforceMilitaryBudget(world, k);

    // 回防：本国城市真正受到威胁时（敌已入界/兵临城下/正被围攻），令最近征军回援
    for (const cid of k.cities) {
      const city = world.getCity(cid);
      if (!city || !city.alive) continue;
      const cx = (city.center % world.map.width) + 0.5;
      const cy = Math.floor(city.center / world.map.width) + 0.5;
      let threat = null;
      for (const a of world.armies) {
        if (!threatensCity(world, k, city, a)) continue;
        threat = a;
        break;
      }
      if (!threat) continue;
      let best = null;
      let bd = Infinity;
      for (const a of fieldArmies) {
        if (!a.alive || a.battleId) continue;
        if (a.state === 'sieging') continue;
        if (a.objective === 'reinforce') continue;
        const d = Math.hypot(a.x - cx, a.y - cy);
        if (d < bd) { bd = d; best = a; }
      }
      if (best && (best.targetCityId !== city.id || best.objective !== 'defend')) {
        assignArmyTarget(world, best, city.id, { defend: true });
      }
    }

    // 选目标
    for (const army of fieldArmies) {
      if (!army.alive || army.battleId) continue;
      if (army.objective === 'reinforce') continue;
      if ((k.treasury || 0) <= 0) continue; // 国库空虚只能守城，不再主动选敌进攻
      if (army.state === 'fighting' || army.state === 'sieging') continue;
      if (army.state === 'marching' && army.targetCityId) continue;
      if (army.state === 'idle' && army.objective === 'defend' && army.targetCityId) {
        // 是否仍在守城：城仍受威胁则不动，否则另择目标
        const homeC = world.getCity(army.targetCityId);
        if (homeC && homeC.alive) {
          let threatNear = false;
          for (const a of world.armies) {
            if (!threatensCity(world, k, homeC, a)) continue;
            threatNear = true;
            break;
          }
          if (threatNear) continue;
        }
      }
      const tgt = pickWarTarget(world, k);
      if (tgt) assignArmyTarget(world, army, tgt.city.id);
    }
  }
}

/** 敌军是否对本城构成实际威胁：围攻/攻向此城/已入我方或中立地界逼近/已至城下 */
function threatensCity(world, k, city, a) {
  if (!a || !a.alive || a.kingdomId === k.id) return false;
  if (a.state === 'fighting') return false;
  if (!warEnemyKingdoms(world, k.id).has(a.kingdomId)) return false;
  if (a.kind === 'garrison') {
    if (a.battleId) {
      const b = world.battleById?.get(a.battleId);
      if (b && b.active && b.cityId === city.id) return true;
    }
    return false;
  }
  if (a.kind !== 'field') return false;
  const map = world.map;
  const cx = (city.center % map.width) + 0.5;
  const cy = Math.floor(city.center / map.width) + 0.5;
  const d = Math.hypot(a.x - cx, a.y - cy);
  if (a.state === 'sieging' && a.targetCityId === city.id) return true;
  if (a.battleId) {
    const b = world.battleById?.get(a.battleId);
    if (b && b.active && b.cityId === city.id) return true;
  }
  if (a.objective === 'attack' && a.targetCityId === city.id && d <= 9) return true;
  if (d <= 2.6) return true;
  if (d <= 4.5) {
    const tx = clamp(Math.floor(a.x), 0, map.width - 1);
    const ty = clamp(Math.floor(a.y), 0, map.height - 1);
    const oc = map.owner[ty * map.width + tx];
    const ownerCity = oc !== -1 ? world.getCity(oc) : null;
    if (!ownerCity || ownerCity.kingdomId !== a.kingdomId) return true;
  }
  return false;
}
