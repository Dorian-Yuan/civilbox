// 国家/文明实体：名称、阶段、颜色、君主、皇族、城市、科技、国库、历史
import { genKingdomName } from '../data/naming.js';
import { nextKingdomColor } from '../data/colors.js';
import { STAGE_DEFS, STAGE_FLOW, isKingdomStage } from '../data/stages.js';
import { logEvent } from '../sim/events.js';
import { foundClan, makeRoyalClan, addToClan } from './clan.js';

export function createKingdom(world, opts = {}) {
  const name = opts.name || genKingdomName(world.rng, (n) => world.isNameUsed('kingdom', n));
  world.addName('kingdom', name);
  const usedColors = world.kingdoms.filter((k) => k.alive).map((k) => k.color);
  const color = opts.color ? { hex: opts.color, name: '' } : nextKingdomColor(usedColors);
  const id = world.nextId('kingdom');
  const k = {
    id,
    name,
    stage: opts.stage || 'tribe',
    stageSinceYear: world.year,
    color: color.hex,
    colorName: color.name,
    foundedYear: world.year,
    founderName: opts.founderName || '',
    rulerId: null,
    heirId: null,
    royalClanId: null,
    capitalCityId: null,
    cities: [],
    treasury: 80,
    techs: [],
    research: { current: null, progress: 0 },
    prestige: 0,
    stability: 60,
    alive: true,
    endedYear: null,
    lastWarEndDay: -1,
    eraBase: null,
    eraYear: 1,
    hasFirstKingAscended: false,
    reign: null,
    history: {
      kings: [],
      capitalMoves: [],
      glory: [],
      wars: [],
      eraUsed: [],
      foundedYear: world.year,
      founderName: opts.founderName || '',
      endCause: null,
    },
    ai: {
      aggression: world.rng.range(0.6, 1.4),
      expansion: world.rng.range(0.7, 1.3),
      diplomacy: world.rng.range(0.7, 1.3),
    },
  };
  world.kingdoms.push(k);
  world.kingdomById.set(id, k);
  return k;
}

/**
 * 叛乱/独立时按城市比例拆分旧国国库：脱离的 takeCityCount 城按占旧国存活城数比例分走国库，
 * 旧国保留其余部分；新国初始国库即为分得份额（守恒转移，不额外增发）。
 */
export function splitTreasuryForSecession(world, oldK, newK, takeCityCount) {
  if (!oldK || !newK) return 0;
  const aliveIds = (oldK.cities || []).filter((cid) => {
    const c = world.getCity(cid);
    return c && c.alive;
  });
  const total = aliveIds.length;
  if (total <= 0) return 0;
  const take = Math.min(total, Math.max(0, takeCityCount || 0));
  const oldTreasury = Math.max(0, oldK.treasury || 0);
  const share = oldTreasury * (take / total);
  oldK.treasury = Math.max(0, oldTreasury - share);
  newK.treasury = share;
  return share;
}

export function kingdomCities(world, k) {
  return k.cities.map((id) => world.getCity(id)).filter((c) => c && c.alive);
}

export function kingdomPopulation(k) {
  let p = 0;
  for (const c of k.cities) {
    // 通过运行时索引取城市对象
    const city = k.__world?.getCity?.(c);
    if (city) p += city.pop || 0;
  }
  return p;
}

export function kingdomPop(world, k) {
  let p = 0;
  for (const cid of k.cities) {
    const c = world.getCity(cid);
    if (c && c.alive) p += c.pop || 0;
  }
  return p;
}

export function kingdomArea(world, k) {
  let n = 0;
  for (const cid of k.cities) {
    const c = world.getCity(cid);
    if (c && c.alive) n += c.tiles.length;
  }
  return n;
}

export function kingdomCapital(world, k) {
  return world.getCity(k.capitalCityId) || null;
}

export function kingdomRuler(world, k) {
  return k.rulerId ? world.getPerson(k.rulerId) : null;
}

/** 加冕/指派君主：设置身份、皇族与世系 */
export function crownKing(world, kingdom, person, opts = {}) {
  if (!kingdom || !person) return;
  const prev = kingdom.rulerId ? world.getPerson(kingdom.rulerId) : null;
  if (prev && prev.id !== person.id && prev.alive) {
    prev.role = 'citizen';
  }
  // 君主与城主/将军互斥：若现任职官，先卸去原职（由后继者补任）
  for (const c of world.cities) {
    if (!c.alive) continue;
    if (c.lordId === person.id) {
      const rec = c.history?.lords?.find((l) => l.personId === person.id && l.toYear == null);
      if (rec) rec.toYear = world.year;
      c.lordId = null;
    }
    if (c.generalId === person.id) c.generalId = null;
  }
  person.role = 'king';
  person.kingdomId = kingdom.id;
  person.notable = true;
  // 君主移居都城（若原本不在都城）
  const cap = world.getCity(kingdom.capitalCityId);
  if (cap && cap.alive && person.cityId !== cap.id) {
    const oldCity = person.cityId ? world.getCity(person.cityId) : null;
    if (oldCity && oldCity.alive) oldCity.pop = Math.max(0, (oldCity.pop || 1) - 1);
    cap.pop = (cap.pop || 0) + 1;
    person.cityId = cap.id;
  }
  kingdom.rulerId = person.id;
  kingdom.heirId = null;
  // 皇族：任何阶段皆确立皇族（优先沿用本国王朝；否则由君主自身家族/新立家族担任）
  let clan = kingdom.royalClanId ? world.getClan(kingdom.royalClanId) : null;
  if (clan && !clan.alive) clan = null;
  if (!clan) {
    if (person.clanId) clan = world.getClan(person.clanId);
    if (!clan) {
      const city = cap || world.getCity(person.cityId) || world.getCity(kingdom.cities[0]);
      clan = foundClan(world, person, city, { silent: true });
    }
    if (clan) makeRoyalClan(world, clan, kingdom, { silent: true });
  } else if (person.clanId !== clan.id) {
    addToClan(world, clan, person, { force: true });
  }
  return person;
}

export function setKingdomStage(world, kingdom, stage, opts = {}) {
  if (!kingdom || kingdom.stage === stage) return;
  const old = kingdom.stage;
  kingdom.stage = stage;
  kingdom.stageSinceYear = world.year;
  // 府邸升格遵循科技前置（原版 hall_1 需石工，hall_2 需建筑学），不绕过建筑科技约束
  const capital = world.getCity(kingdom.capitalCityId);
  if (capital) {
    const palace = capital.buildings.find((b) => b.type === 'palace');
    if (palace) {
      const techs = kingdom.techs || [];
      const desired = stage === 'empire' && techs.includes('architecture')
        ? 3
        : (stage === 'kingdom' || stage === 'empire') && techs.includes('masonry')
          ? 2
          : 1;
      if (desired > palace.level) palace.level = desired;
    }
  }
  if (stage === 'kingdom' && !kingdom.eraBase) {
    // 王国建立时年号先以国都命名（若已存在），首位国王登基时确立“XX元年”
  }
  if (!opts.silent) {
    logEvent(world, {
      type: 'stage',
      title: '文明演进',
      text: `${kingdom.name}由${STAGE_DEFS[old]?.name || old}迈入${STAGE_DEFS[stage]?.name || stage}。`,
      refs: { kingdomId: kingdom.id },
      importance: 2,
    });
  }
  world.emit('stage', { kingdomId: kingdom.id, old, stage });
}

export function usedEraBases(world, excludeKingdomId = null) {
  const set = new Set();
  for (const k of world.kingdoms) {
    if (!k.alive || k.id === excludeKingdomId) continue;
    if (k.eraBase) set.add(k.eraBase);
  }
  return set;
}

export function relationKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function getRelation(world, a, b) {
  if (a === b) return 100;
  return world.relations[relationKey(a, b)] ?? 0;
}

export function addRelation(world, a, b, delta) {
  if (a === b) return 100;
  const key = relationKey(a, b);
  const v = Math.max(-100, Math.min(100, (world.relations[key] ?? 0) + delta));
  world.relations[key] = v;
  return v;
}

export function setRelation(world, a, b, value) {
  if (a === b) return 100;
  const v = Math.max(-100, Math.min(100, value));
  world.relations[relationKey(a, b)] = v;
  return v;
}

export function isAtWar(world, a, b) {
  if (a === b) return false;
  for (const w of world.wars) {
    if (!w.active) continue;
    if (w.totalWar || w.type === 'spite') {
      const mainA = w.mainAttackerId ?? w.attackers?.[0];
      if ((a === mainA && world.getKingdom(b)?.alive) || (b === mainA && world.getKingdom(a)?.alive)) return true;
      continue;
    }
    if (w.attackers.includes(a) && w.defenders.includes(b)) return true;
    if (w.attackers.includes(b) && w.defenders.includes(a)) return true;
  }
  return false;
}

export function isAllied(world, a, b) {
  if (a === b) return true;
  for (const al of world.alliances) {
    if (al.active && al.members.includes(a) && al.members.includes(b)) return true;
  }
  return false;
}

export function getAllianceOf(world, kingdomId) {
  return world.alliances.find((al) => al.active && al.members.includes(kingdomId)) || null;
}

/** 两国是否互为同盟国（不含同一国家） */
export function areAlliedKingdoms(world, aId, bId) {
  if (aId == null || bId == null || aId === bId) return false;
  const ka = world.getKingdom(aId);
  const kb = world.getKingdom(bId);
  if (!ka?.alive || !kb?.alive) return false;
  const alA = getAllianceOf(world, aId);
  if (!alA) return false;
  return alA.members.includes(bId);
}

/** 退出同盟（复刻原版 Alliance.leave：退盟后成员不足 2 国则同盟自动解散） */
export function leaveAlliance(world, kingdomId) {
  const kid = typeof kingdomId === 'object' ? kingdomId?.id : kingdomId;
  if (kid == null) return null;
  const al = getAllianceOf(world, kid);
  if (!al) return null;
  al.members = al.members.filter((id) => id !== kid);
  const aliveCount = al.members.filter((id) => world.getKingdom(id)?.alive).length;
  if (aliveCount < 2) {
    al.active = false;
    al.endedYear = world.year;
  }
  world.emit('alliance', al);
  return al;
}

export function stageNameOf(k) {
  return STAGE_DEFS[k.stage]?.name || k.stage;
}

export function canAdvanceStage(k) {
  const def = STAGE_DEFS[k.stage];
  return def?.evolveTo || null;
}

export { STAGE_FLOW, isKingdomStage };
