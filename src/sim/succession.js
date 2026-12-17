// 王位/城主/族长继承、年号、谥号定谥
import { genEraBase } from '../data/naming.js';
import { eraYearString } from '../core/util.js';
import { STAGE_DEFS, isKingdomStage } from '../data/stages.js';
import { logEvent } from './events.js';
import { crownKing, kingdomPop, usedEraBases } from '../entities/kingdom.js';
import { foundClan, addToClan, makeRoyalClan, clanAliveMembers, pickClanChief } from '../entities/clan.js';
import { evaluatePosthumous } from '../history/posthumous.js';
import { addPersonPrestige } from './prestige.js';

export function refreshEra(world, kingdom) {
  if (!isKingdomStage(kingdom.stage) || !kingdom.eraBase) return;
  const startYear = kingdom.reign?.startYear ?? kingdom.stageSinceYear;
  kingdom.eraYear = Math.max(1, world.year - startYear + 1);
  kingdom.motto = `${kingdom.eraBase}${eraYearString(kingdom.eraYear)}年`;
  // 同步君主称号
  const ruler = kingdom.rulerId ? world.getPerson(kingdom.rulerId) : null;
  if (ruler && !ruler.customTitle) ruler.title = STAGE_DEFS[kingdom.stage]?.rulerTitle || '国王';
}

function newEraFor(world, kingdom) {
  const used = new Set(kingdom.history.eraUsed || []);
  const active = usedEraBases(world, kingdom.id);
  const base = genEraBase(world.rng, used, active);
  if (!kingdom.history.eraUsed) kingdom.history.eraUsed = [];
  kingdom.history.eraUsed.push(base);
  world.addName('era', base);
  kingdom.eraBase = base;
  kingdom.eraYear = 1;
  kingdom.hasFirstKingAscended = true;
  refreshEra(world, kingdom);
  return base;
}

export function startReign(world, kingdom, person) {
  if (!person) return;
  const pop = kingdomPop(world, kingdom);
  kingdom.reign = {
    index: kingdom.history.kings.length,
    kingId: person.id,
    name: person.name,
    eraBase: kingdom.eraBase,
    startYear: world.year,
    citiesStart: kingdom.cities.length,
    popStart: pop,
    techStart: kingdom.techs.length,
    warCount: 0,
    battlesWon: 0,
    battlesLost: 0,
    citiesGained: 0,
    citiesLost: 0,
    coloniesFounded: 0,
    citiesRecovered: 0,
    capitalLost: false,
    capitalRecovered: false,
    famineDeaths: 0,
    rebellions: 0,
    suppressedRebellions: 0,
    peakPrestige: kingdom.prestige || 0,
    reachedEmpire: kingdom.stage === 'empire',
    stabilitySum: kingdom.stability || 60,
    stabilityMonths: 1,
    talents: [...(person.talents || [])],
  };
  person.title = STAGE_DEFS[kingdom.stage]?.rulerTitle || '国王';
  addPersonPrestige(person, kingdom.reign.index === 0 ? 35 : 20);
  refreshEra(world, kingdom);
}

export function trackReignMonth(world, kingdom) {
  const r = kingdom.reign;
  if (!r) return;
  r.stabilitySum += kingdom.stability || 60;
  r.stabilityMonths++;
  r.peakPrestige = Math.max(r.peakPrestige, kingdom.prestige || 0);
  if (kingdom.stage === 'empire') r.reachedEmpire = true;
}

/** 结束当前君主治世并评定谥号 */
export function finalizeReign(world, kingdom, deadPerson, opts = {}) {
  const r = kingdom.reign;
  if (!r) return null;
  const aliveCities = kingdom.cities.map((id) => world.getCity(id)).filter((c) => c && c.alive);
  const citiesEnd = aliveCities.length;
  const popEnd = aliveCities.reduce((s, c) => s + (c.pop || 0), 0);
  const archived = deadPerson || world.archiveById?.get(r.kingId) || null;
  const ageAtDeath = archived ? (archived.age ?? Math.max(0, (archived.deathYear || world.year) - archived.birthYear)) : null;
  const rec = {
    ...r,
    kingdomId: kingdom.id,
    kingdomName: kingdom.name,
    eraBase: r.eraBase || kingdom.eraBase,
    endYear: world.year,
    citiesEnd,
    popEnd,
    ageAtDeath,
    cause: opts.cause || deadPerson?.cause || '病逝',
    diedInBattle: (opts.cause || deadPerson?.cause) === '阵亡',
    reachedEmpire: r.reachedEmpire || kingdom.stage === 'empire',
    isFounder: r.index === 0,
    isLast: !!opts.kingdomEnding,
    kingdomEnded: !!opts.kingdomEnding,
    avgStability: Math.round(r.stabilitySum / Math.max(1, r.stabilityMonths)),
    title: '',
  };
  if (isKingdomStage(kingdom.stage)) {
    const info = evaluatePosthumous(world, kingdom, rec);
    rec.title = info.title;
    rec.titleBase = info.base;
    rec.titleRank = info.rank;
    rec.titleNote = info.note;
    rec.titleGroup = info.group;
  }
  kingdom.history.kings.push(rec);
  kingdom.reign = null;
  return rec;
}

export function chooseSuccessor(world, kingdom, dead, opts = {}) {
  // 1. 指定储君
  if (kingdom.heirId) {
    const heir = world.getPerson(kingdom.heirId);
    if (heir && heir.alive && heir.id !== dead?.id) return heir;
  }
  const pool = [];
  const seen = new Set();
  const add = (p, bonus = 0) => {
    if (!p || !p.alive || seen.has(p.id) || p.id === dead?.id) return;
    if (p.age < 14) return;
    seen.add(p.id);
    pool.push({ p, bonus });
  };
  const deadChildren = dead?.children || [];
  const deadChildSet = new Set(deadChildren);
  const royalClan = kingdom.royalClanId ? world.getClan(kingdom.royalClanId) : null;
  if (royalClan && royalClan.alive) {
    for (const m of clanAliveMembers(world, royalClan)) {
      const isChild = deadChildSet.has(m.id);
      add(m, isChild ? 30 : 10);
    }
  }
  // 王国内显赫者与领主
  for (const cid of kingdom.cities) {
    const c = world.getCity(cid);
    if (!c || !c.alive) continue;
    const lord = c.lordId ? world.getPerson(c.lordId) : null;
    if (lord) add(lord, 8);
  }
  for (const p of world.people) {
    if (p.alive && p.kingdomId === kingdom.id && p.notable) add(p, 0);
  }
  if (!pool.length) {
    // 兜底：从首都成年居民中挑选
    const cap = world.getCity(kingdom.capitalCityId);
    if (cap) {
      for (const p of world.people) {
        if (p.alive && p.cityId === cap.id && p.age >= 16 && !['soldier'].includes(p.role)) add(p, -5);
      }
    }
  }
  if (!pool.length) return null;
  const law = kingdom.successionLaw || 'eldest';

  const ability = (p) => p.attr.zheng * 0.35 + p.attr.mei * 0.25 + p.attr.wu * 0.2 + p.attr.zhi * 0.2;
  if (law === 'eldest') {
    const kids = pool.filter((x) => deadChildSet.has(x.p.id));
    const group = kids.length ? kids : pool.filter((x) => royalClan && x.p.clanId === royalClan.id);
    const list = group.length ? group : pool;
    list.sort((a, b) => {
      const ma = a.p.gender === 'm' ? 1 : 0;
      const mb = b.p.gender === 'm' ? 1 : 0;
      if (mb !== ma) return mb - ma;
      return b.p.age - a.p.age;
    });
    return list[0].p;
  }
  if (law === 'elective') {
    const lords = pool.filter((x) => x.p.role === 'lord');
    const list = lords.length ? lords : pool;
    list.sort((a, b) => ability(b.p) + b.bonus - (ability(a.p) + a.bonus));
    return list[0].p;
  }
  // able
  pool.sort((a, b) => ability(b.p) + b.bonus - (ability(a.p) + a.bonus));
  return pool[0].p;
}

/** 加冕/即位并开启新的治世记录（王国阶段起改元） */
export function installRuler(world, kingdom, person, opts = {}) {
  if (!kingdom || !person) return false;
  crownKing(world, kingdom, person, opts);
  if (isKingdomStage(kingdom.stage)) {
    if (opts.newEra !== false) newEraFor(world, kingdom);
    startReign(world, kingdom, person);
  } else {
    refreshEra(world, kingdom);
  }
  ensureKingdomLeadership(world, kingdom);
  return true;
}

/** 进入王国阶段：确立皇族、年号与首任国王治世记录 */
export function onKingdomStageReached(world, kingdom) {
  const ruler = kingdom.rulerId ? world.getPerson(kingdom.rulerId) : null;
  if (!kingdom.eraBase) newEraFor(world, kingdom);
  if (ruler) {
    crownKing(world, kingdom, ruler, { forceRoyal: true });
    startReign(world, kingdom, ruler);
    ensureKingdomLeadership(world, kingdom);
  }
}

/** 国王/首领去世 */
export function handleRulerDeath(world, kingdom, dead, cause) {
  const wasRealm = isKingdomStage(kingdom.stage);
  let record = null;
  if (wasRealm) {
    record = finalizeReign(world, kingdom, dead, { cause });
  }
  const succ = chooseSuccessor(world, kingdom, dead);
  if (!succ) {
    if (wasRealm) {
      const rec2 = kingdom.history.kings[kingdom.history.kings.length - 1];
      if (rec2) rec2.isLast = true;
    }
    markKingdomEnded(world, kingdom, '绝嗣而亡');
    logEvent(world, {
      type: 'succession',
      title: '社稷倾覆',
      text: `${kingdom.name}${STAGE_DEFS[kingdom.stage]?.rulerTitle || '首领'}${dead.name}去世，国中无人可继，社稷遂绝。`,
      refs: { kingdomId: kingdom.id, personId: dead.id },
      importance: 2,
    });
    return;
  }
  if (wasRealm) {
    newEraFor(world, kingdom);
    crownKing(world, kingdom, succ);
    startReign(world, kingdom, succ);
    ensureKingdomLeadership(world, kingdom);
    const title = record?.title ? `，谥【${record.title}】` : '';
    logEvent(world, {
      type: 'succession',
      title: '君位更迭',
      text: `${kingdom.name}${STAGE_DEFS[kingdom.stage]?.rulerTitle || '国王'}${dead.name}驾崩（${cause}）${title}；${succ.name}即位，改元${kingdom.eraBase}元年。`,
      refs: { kingdomId: kingdom.id, personId: succ.id },
      importance: 2,
    });
  } else {
    crownKing(world, kingdom, succ);
    startReign(world, kingdom, succ);
    ensureKingdomLeadership(world, kingdom);
    logEvent(world, {
      type: 'succession',
      title: '首领继任',
      text: `${kingdom.name}${STAGE_DEFS[kingdom.stage]?.rulerTitle || '首领'}${dead.name}去世，${succ.name}继任。`,
      refs: { kingdomId: kingdom.id, personId: succ.id },
      importance: 1,
    });
  }
}

/** 神盒：直接指派/废黜君主 */
export function assignRulerByGod(world, kingdom, person, opts = {}) {
  if (!kingdom || !kingdom.alive || !person || !person.alive) return false;
  const prev = kingdom.rulerId ? world.getPerson(kingdom.rulerId) : null;
  if (prev && prev.id === person.id) return false;
  if (prev && prev.alive) {
    if (isKingdomStage(kingdom.stage) && kingdom.reign) {
      finalizeReign(world, kingdom, prev, { cause: opts.depose ? '被废' : '让位' });
    }
    prev.role = 'citizen';
  }
  installRuler(world, kingdom, person, { forceRoyal: true, newEra: true });
  logEvent(world, {
    type: 'godbox',
    title: opts.depose ? '废立君主' : '神授君权',
    text: `${person.name}受命成为${kingdom.name}${STAGE_DEFS[kingdom.stage]?.rulerTitle || '君主'}${kingdom.eraBase ? `，改元${kingdom.eraBase}元年` : ''}。`,
    refs: { kingdomId: kingdom.id, personId: person.id },
    importance: 2,
  });
  return true;
}

export function markKingdomEnded(world, kingdom, cause) {
  if (!kingdom.alive) return;
  kingdom.alive = false;
  kingdom.endedYear = world.year;
  kingdom.history.endCause = cause || '亡国';
  for (const cid of kingdom.cities.slice()) {
    const c = world.getCity(cid);
    if (c && c.alive && c.kingdomId !== kingdom.id) {
      // 已转移的城市无需处理
    }
  }
  kingdom.cities = kingdom.cities.filter((id) => {
    const c = world.getCity(id);
    return c && c.alive;
  });
  if (kingdom.royalClanId) {
    const clan = world.getClan(kingdom.royalClanId);
    if (clan) {
      for (const rp of clan.history.royalPeriods) {
        if (rp.kingdomId === kingdom.id && rp.toYear == null) rp.toYear = world.year;
      }
      // 仍统治他国的家族保持皇族
      const stillRoyal = world.kingdoms.some((k) => k.alive && k.id !== kingdom.id && k.royalClanId === clan.id);
      clan.royal = stillRoyal;
    }
  }
}

export function finalizeKingdomEnd(world, kingdom, cause = '亡国') {
  if (!kingdom.alive) return;
  const ruler = kingdom.rulerId ? world.getPerson(kingdom.rulerId) : null;
  if (isKingdomStage(kingdom.stage) && kingdom.reign) {
    finalizeReign(world, kingdom, ruler, { cause: '国破', kingdomEnding: true });
  }
  markKingdomEnded(world, kingdom, cause);
  logEvent(world, {
    type: 'founding',
    title: '国家灭亡',
    text: `${kingdom.name}${cause ? `（${cause}）` : ''}，国祚${world.year - kingdom.foundedYear}年而终。`,
    refs: { kingdomId: kingdom.id },
    importance: 2,
  });
}

// ---------------- 职官：君主 / 城主 / 将军（三者互斥） ----------------

function findLordCity(world, person) {
  if (!person) return null;
  return world.cities.find((c) => c.alive && c.lordId === person.id) || null;
}

function findGeneralCity(world, person) {
  if (!person) return null;
  return world.cities.find((c) => c.alive && c.generalId === person.id) || null;
}

export function isKingPerson(world, person) {
  if (!person) return false;
  if (person.role === 'king') return true;
  return world.kingdoms.some((k) => k.alive && k.rulerId === person.id);
}

function eligibleOfficeCandidate(p, minAge, maxAge) {
  if (!p || !p.alive) return false;
  if (p.age < minAge || p.age > maxAge) return false;
  if (p.armyId) return false;
  if (p.role !== 'citizen') return false; // 君主、城主、将军、王储、士兵均不参与任命
  return true;
}

function shiftPersonToCity(world, person, city) {
  if (person.cityId === city.id) {
    person.kingdomId = city.kingdomId;
    return;
  }
  const old = person.cityId ? world.getCity(person.cityId) : null;
  if (old && old.alive) old.pop = Math.max(0, (old.pop || 1) - 1);
  person.cityId = city.id;
  person.kingdomId = city.kingdomId;
  city.pop = (city.pop || 0) + 1;
}

function detachFromArmy(world, person) {
  if (!person?.armyId) return;
  const army = world.getArmy ? world.getArmy(person.armyId) : world.armies.find((a) => a.id === person.armyId);
  if (army) {
    const idx = army.units.findIndex((u) => u.pid === person.id);
    if (idx >= 0) army.units.splice(idx, 1);
    if (army.leaderId === person.id) army.leaderId = null;
  }
  person.armyId = null;
}

export function vacateLordOffice(world, city, opts = {}) {
  if (!city) return;
  const p = city.lordId ? world.getPerson(city.lordId) : null;
  if (p) {
    const rec = city.history?.lords?.find((l) => l.personId === p.id && l.toYear == null);
    if (rec) rec.toYear = world.year;
  }
  city.lordId = null;
  if (p && p.alive && p.role === 'lord' && opts.demote !== false) p.role = 'citizen';
}

export function vacateGeneralOffice(world, city, opts = {}) {
  if (!city) return;
  const p = city.generalId ? world.getPerson(city.generalId) : null;
  city.generalId = null;
  if (p && p.alive && p.role === 'general' && opts.demote !== false) p.role = 'citizen';
}

/**
 * 原版 CityBehCheckLeader.tryGetClanLeader：
 * 先在全境皇族中选任（按年齿排序），无可用皇族时才从本城平民中择贤开族。
 */
export function chooseLord(world, city, dead = null) {
  if (!city || !city.alive) return null;
  const k = world.getKingdom(city.kingdomId);
  if (!k || !k.alive) return null;
  const royalClan = k.royalClanId ? world.getClan(k.royalClanId) : null;
  if (royalClan && royalClan.alive) {
    const royal = clanAliveMembers(world, royalClan).filter((p) => p.id !== dead?.id && p.kingdomId === k.id && eligibleOfficeCandidate(p, 16, 80));
    if (royal.length) {
      royal.sort((a, b) => (a.age !== b.age ? b.age - a.age : a.id - b.id));
      return royal[0];
    }
  }
  // 无皇族可用：从本城未入族平民中择贤（实在无未入族者才从非皇族族人中选）
  const pool = [];
  for (const p of world.people) {
    if (!p.alive || p.id === dead?.id) continue;
    if (p.cityId !== city.id || p.kingdomId !== k.id) continue;
    if (!eligibleOfficeCandidate(p, 16, 80)) continue;
    if (p.clanId === k.royalClanId) continue;
    const score = p.attr.zheng * 0.35 + p.attr.mei * 0.25 + p.attr.wu * 0.15 + p.attr.zhi * 0.1 + p.age * 0.05 + (p.clanId ? 0 : 6);
    pool.push({ p, score });
  }
  if (!pool.length) return null;
  const clanless = pool.filter((x) => !x.p.clanId);
  const list = clanless.length ? clanless : pool;
  list.sort((a, b) => (b.score - a.score) || (a.p.id - b.p.id));
  return list[0].p;
}

export function chooseGeneralForCity(world, city, dead = null) {
  if (!city || !city.alive) return null;
  const k = world.getKingdom(city.kingdomId);
  if (!k || !k.alive) return null;
  const martial = (p) => p.attr.wu * 0.55 + p.attr.jian * 0.18 + p.attr.zhi * 0.15 + p.attr.ye * 0.08 + p.age * 0.04;
  // 先皇族
  const royalClan = k.royalClanId ? world.getClan(k.royalClanId) : null;
  if (royalClan && royalClan.alive) {
    const royal = clanAliveMembers(world, royalClan).filter((p) => p.id !== dead?.id && p.kingdomId === k.id && eligibleOfficeCandidate(p, 18, 58));
    if (royal.length) {
      royal.sort((a, b) => (martial(b) - martial(a)) || (a.id - b.id));
      return royal[0];
    }
  }
  // 无皇族可用：本城平民择勇武
  const pool = [];
  for (const p of world.people) {
    if (!p.alive || p.id === dead?.id) continue;
    if (p.cityId !== city.id || p.kingdomId !== k.id) continue;
    if (!eligibleOfficeCandidate(p, 18, 58)) continue;
    if (p.clanId === k.royalClanId) continue;
    pool.push({ p, score: martial(p) + (p.clanId ? 0 : 6) });
  }
  if (!pool.length) return null;
  const clanless = pool.filter((x) => !x.p.clanId);
  const list = clanless.length ? clanless : pool;
  list.sort((a, b) => (b.score - a.score) || (a.p.id - b.p.id));
  return list[0].p;
}

export function assignLord(world, city, person, opts = {}) {
  if (!city || !city.alive || !person || !person.alive) return false;
  const k = world.getKingdom(city.kingdomId);
  if (!k || !k.alive) return false;
  // 君主不得兼任城主
  if (isKingPerson(world, person)) return false;
  // 互斥：卸去别处城主/将军之职
  const oldLordCity = findLordCity(world, person);
  if (oldLordCity && oldLordCity.id !== city.id) vacateLordOffice(world, oldLordCity, { demote: false, silent: true });
  const oldGenCity = findGeneralCity(world, person);
  if (oldGenCity) vacateGeneralOffice(world, oldGenCity, { demote: false, silent: true });
  if (person.armyId) detachFromArmy(world, person);
  const prev = city.lordId ? world.getPerson(city.lordId) : null;
  if (prev && prev.id !== person.id) {
    const rec = city.history.lords.find((l) => l.personId === prev.id && l.toYear == null);
    if (rec) rec.toYear = world.year;
    if (prev.alive && prev.role === 'lord') prev.role = 'citizen';
  }
  person.role = 'lord';
  person.notable = true;
  shiftPersonToCity(world, person, city);
  person.kingdomId = k.id;
  city.lordId = person.id;
  addPersonPrestige(person, 10);
  const open = city.history.lords.find((l) => l.toYear == null);
  if (open) open.toYear = world.year;
  city.history.lords.push({ personId: person.id, name: person.name, fromYear: world.year, toYear: null, title: '城主' });
  // 参考原版家族建立：无皇族可用的平民城主上任时开宗立族
  if (!person.clanId) foundClan(world, person, city, { silent: !!opts.silent });
  if (!opts.silent) {
    logEvent(world, {
      type: 'succession',
      title: '城主继任',
      text: `${person.name}成为${city.name}城主${k ? `（${k.name}）` : ''}。`,
      refs: { cityId: city.id, kingdomId: city.kingdomId, personId: person.id },
      importance: city.id === k?.capitalCityId ? 1 : 0,
    });
  }
  return true;
}

export function assignGeneral(world, city, person, opts = {}) {
  if (!city || !city.alive || !person || !person.alive) return false;
  const k = world.getKingdom(city.kingdomId);
  if (!k || !k.alive) return false;
  if (isKingPerson(world, person)) return false;
  if (person.role === 'lord' || findLordCity(world, person)) return false;
  const oldGenCity = findGeneralCity(world, person);
  if (oldGenCity && oldGenCity.id !== city.id) vacateGeneralOffice(world, oldGenCity, { demote: false, silent: true });
  if (person.armyId) detachFromArmy(world, person);
  const prev = city.generalId ? world.getPerson(city.generalId) : null;
  if (prev && prev.id !== person.id && prev.alive && prev.role === 'general') prev.role = 'citizen';
  person.role = 'general';
  person.notable = true;
  shiftPersonToCity(world, person, city);
  person.kingdomId = k.id;
  city.generalId = person.id;
  addPersonPrestige(person, 10);
  // 平民将军上任时同样开宗立族
  if (!person.clanId) foundClan(world, person, city, { silent: !!opts.silent });
  if (!opts.silent) {
    logEvent(world, {
      type: 'succession',
      title: '将军受命',
      text: `${person.name}受命为${city.name}将军。`,
      refs: { cityId: city.id, kingdomId: k.id, personId: person.id },
      importance: 0,
    });
  }
  return true;
}

export function handleLordDeath(world, city, dead, cause) {
  const rec = city.history.lords.find((l) => l.personId === dead.id && l.toYear == null);
  if (rec) rec.toYear = world.year;
  city.lordId = null;
  const succ = chooseLord(world, city, dead);
  if (succ) {
    assignLord(world, city, succ, { silent: false });
  } else {
    city.history.lords.push({ personId: null, name: '无主', fromYear: world.year, toYear: null, title: '空位' });
  }
}

export function handleGeneralDeath(world, city, dead, cause) {
  if (!city || city.generalId !== dead.id) return;
  city.generalId = null;
  // 若将军正在征军之中，由战役结算推举接任者；否则即刻补任
  if (!dead.armyId) ensureCityGeneral(world, city);
}

/** 补齐城主：城中至少 3 人；优先皇族，无皇族才提拔平民开族 */
export function ensureCityLord(world, city) {
  if (!city || !city.alive) return false;
  const k = world.getKingdom(city.kingdomId);
  if (!k || !k.alive) return false;
  const cur = city.lordId ? world.getPerson(city.lordId) : null;
  if (cur && cur.alive && cur.role === 'lord' && cur.kingdomId === k.id) return true;
  if (cur) {
    const rec = city.history?.lords?.find((l) => l.personId === cur.id && l.toYear == null);
    if (rec) rec.toYear = world.year;
  }
  city.lordId = null;
  if ((city.pop || 0) < 3) return false;
  const cand = chooseLord(world, city);
  if (!cand) return false;
  return assignLord(world, city, cand, { silent: true });
}

/** 补齐将军：每城人口满 100 可设一将（每城至多一员）；皇族优先，无皇族才提拔平民开族 */
export function ensureCityGeneral(world, city) {
  if (!city || !city.alive) return false;
  const k = world.getKingdom(city.kingdomId);
  if (!k || !k.alive) return false;
  const cur = city.generalId ? world.getPerson(city.generalId) : null;
  if (cur && cur.alive && cur.role === 'general' && cur.kingdomId === k.id) return true;
  city.generalId = null;
  if ((city.pop || 0) < 100) return false;
  // 旧存档兼容：城内已有无职将军则直接归位
  const legacy = world.people.find((p) => p.alive && p.cityId === city.id && p.kingdomId === k.id && p.role === 'general' && !p.armyId);
  if (legacy) return assignGeneral(world, city, legacy, { silent: true });
  const cand = chooseGeneralForCity(world, city);
  if (!cand) return false;
  return assignGeneral(world, city, cand, { silent: true });
}

export function ensureKingdomLeadership(world, kingdom) {
  if (!kingdom || !kingdom.alive) return;
  for (const cid of kingdom.cities) {
    const city = world.getCity(cid);
    if (!city || !city.alive) continue;
    ensureCityLord(world, city);
    ensureCityGeneral(world, city);
  }
}

/** 神盒：指派城主（君主不可兼任；原将军职自动卸去） */
export function assignLordByGod(world, city, person) {
  if (!city || !city.alive || !person || !person.alive) return false;
  const ok = assignLord(world, city, person, { silent: true });
  if (!ok) return false;
  logEvent(world, {
    type: 'godbox',
    title: '指派城主',
    text: `${person.name}受命执掌${city.name}。`,
    refs: { cityId: city.id, kingdomId: city.kingdomId, personId: person.id },
    importance: 1,
  });
  return true;
}

/** 指定继承人（王储）：若原任城主/将军则卸去原职并另补人选 */
export function designateHeir(world, kingdom, person, opts = {}) {
  if (!kingdom || !person) return;
  if (!opts.clear && isKingPerson(world, person)) return; // 君主不可册为储君
  if (kingdom.heirId && kingdom.heirId !== person.id) {
    const old = world.getPerson(kingdom.heirId);
    if (old && old.alive && old.role === 'heir') old.role = 'citizen';
  }
  if (opts.clear) {
    kingdom.heirId = null;
    return;
  }
  const vacated = [];
  for (const c of world.cities) {
    if (!c.alive) continue;
    if (c.lordId === person.id) { vacateLordOffice(world, c, { demote: false, silent: true }); vacated.push({ city: c, kind: 'lord' }); }
    if (c.generalId === person.id) { vacateGeneralOffice(world, c, { demote: false, silent: true }); vacated.push({ city: c, kind: 'general' }); }
  }
  kingdom.heirId = person.id;
  person.role = 'heir';
  person.notable = true;
  person.kingdomId = kingdom.id;
  for (const v of vacated) {
    if (!v.city.alive) continue;
    if (v.kind === 'lord') ensureCityLord(world, v.city);
    else ensureCityGeneral(world, v.city);
  }
}

export function checkKingdomAlive(world, kingdom, cause = '亡国') {
  if (!kingdom || !kingdom.alive) return;
  const anyAlive = kingdom.cities.some((id) => {
    const c = world.getCity(id);
    return c && c.alive;
  });
  if (!anyAlive) finalizeKingdomEnd(world, kingdom, cause);
}
