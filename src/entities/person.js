// 人物/人口个体：姓名、性别、年龄、六维属性、天赋词条、家族与身份
import { genPersonName } from '../data/naming.js';
import { TALENTS, TALENT_BY_ID } from '../data/talents.js';
import { clamp } from '../core/util.js';
import { ROLES } from '../core/constants.js';

const ATTR_KEYS = ['wu', 'zhi', 'zheng', 'mei', 'ye', 'jian'];
export const ATTR_NAMES = { wu: '武力', zhi: '智谋', zheng: '政务', mei: '魅力', ye: '野心', jian: '健康' };

function rollBaseAttr(rng) {
  return {
    wu: clamp(Math.round(rng.gauss(46, 13)), 5, 92),
    zhi: clamp(Math.round(rng.gauss(46, 13)), 5, 92),
    zheng: clamp(Math.round(rng.gauss(46, 13)), 5, 92),
    mei: clamp(Math.round(rng.gauss(46, 13)), 5, 92),
    ye: clamp(Math.round(rng.gauss(50, 15)), 5, 95),
    jian: clamp(Math.round(rng.gauss(50, 12)), 5, 95),
  };
}

function inheritAttr(rng, father, mother) {
  const base = rollBaseAttr(rng);
  if (!father && !mother) return base;
  const out = {};
  for (const k of ATTR_KEYS) {
    const p1 = father ? father.attr[k] : null;
    const p2 = mother ? mother.attr[k] : null;
    let parentVal;
    if (p1 != null && p2 != null) parentVal = (p1 + p2) / 2;
    else parentVal = p1 != null ? p1 : p2;
    out[k] = clamp(Math.round(parentVal * 0.42 + base[k] * 0.58 + rng.gauss(0, 3)), 3, 96);
  }
  return out;
}

function pickTalents(world, rng, father, mother) {
  const rngLaws = world.raceLaws || {};
  const talentRate = rngLaws.talentRate ?? 1;
  const out = [];
  // 遗传
  for (const parent of [father, mother]) {
    if (!parent || !parent.talents) continue;
    for (const tid of parent.talents) {
      const def = TALENT_BY_ID[tid];
      if (!def) continue;
      if (out.includes(tid)) continue;
      if (rng.chance((def.inherit ?? 0.1) * 0.55)) out.push(tid);
    }
  }
  // 随机天赋
  const countRoll = rng.next();
  let target = 0;
  if (countRoll < 0.34) target = 0;
  else if (countRoll < 0.76) target = 1;
  else if (countRoll < 0.94) target = 2;
  else target = 3;
  const scale = clamp(talentRate, 0.2, 3);
  if (scale > 1 && target < 3 && rng.chance((scale - 1) * 0.35)) target++;
  if (scale < 1 && target > 0 && rng.chance((1 - scale) * 0.5)) target--;
  let guard = 0;
  while (out.length < Math.min(3, target) && guard < 20) {
    guard++;
    const t = rng.weighted(TALENTS, (x) => x.weight);
    if (!out.includes(t.id)) out.push(t.id);
  }
  return out;
}

function applyTalentAttr(attr, talents) {
  for (const tid of talents) {
    const def = TALENT_BY_ID[tid];
    if (!def?.attr) continue;
    for (const k of ATTR_KEYS) {
      if (def.attr[k]) attr[k] = clamp(attr[k] + def.attr[k], 1, 100);
    }
  }
  return attr;
}

/**
 * 创建一名个体
 * opts: { city|null, surname, gender, ageYears, father, mother, clanId, role, notable, talents, attr }
 */
export function createPerson(world, opts = {}) {
  const rng = world.rng;
  const city = opts.city || null;
  const father = opts.father || null;
  const mother = opts.mother || null;
  // 非家族新生儿默认随机取姓，仅当显式指定 surname（如入族随族姓或初始迁徙宗亲）时才沿用指定姓氏
  const surname = opts.surname || null;
  const nm = genPersonName(rng, surname);
  const gender = opts.gender || (rng.chance(0.5) ? 'm' : 'f');
  const ageYears = opts.ageYears ?? 0;
  const talents = opts.talents || pickTalents(world, rng, father, mother);
  let attr = opts.attr || inheritAttr(rng, father, mother);
  attr = applyTalentAttr(attr, talents);
  const id = world.nextId('person');
  const p = {
    id,
    surname: nm.surname,
    given: nm.given,
    name: nm.name,
    gender,
    birthYear: world.year - ageYears,
    age: ageYears,
    alive: true,
    deathYear: null,
    cause: null,
    cityId: city ? city.id : 0,
    kingdomId: city ? city.kingdomId : 0,
    clanId: opts.clanId || null,
    role: opts.role || ROLES.CITIZEN,
    notable: !!opts.notable,
    attr,
    talents,
    fatherId: father ? father.id : null,
    motherId: mother ? mother.id : null,
    spouseId: null,
    children: [],
    armyId: null,
    prestige: opts.prestige || 0,
    title: opts.title || '',
  };
  p.__idx = world.people.length;
  world.people.push(p);
  world.personById.set(id, p);
  if (city) {
    city.pop = (city.pop || 0) + 1;
    if (opts.countAsChild !== false && typeof city.childCount === 'number') {
      // 记录年龄结构，供统计展示
      const bucket = ageYears < 16 ? 'children' : ageYears < 50 ? 'adults' : 'elders';
      city.ageBuckets = city.ageBuckets || { children: 0, adults: 0, elders: 0 };
      city.ageBuckets[bucket] = (city.ageBuckets[bucket] || 0) + 1;
    }
  }
  if (opts.notable) markNotable(world, p);
  return p;
}

export function markNotable(world, p) {
  if (!p) return;
  if (p.notable) return;
  p.notable = true;
  p.__wasNotable = true; // 运行时标记（序列化忽略 __ 前缀）
  world.emit('notable', p);
}

export function personAge(world, p) {
  return Math.max(0, world.year - p.birthYear);
}

/** 基础预期寿命（不含科技/医馆） */
export function baseLifespan(p) {
  let ls = 52 + (p.attr?.jian ?? 50) * 0.36;
  for (const tid of p.talents || []) {
    const def = TALENT_BY_ID[tid];
    if (def?.effects?.lifespan) ls += def.effects.lifespan;
  }
  return Math.max(18, ls);
}

export function talentEffect(p, key) {
  let mul = 0;
  let add = 0;
  for (const tid of p.talents || []) {
    const def = TALENT_BY_ID[tid];
    const v = def?.effects?.[key];
    if (typeof v === 'number') {
      if (['lifespan', 'seaTravel'].includes(key)) add += v;
      else mul += v;
    }
  }
  return { mul, add };
}

/** 战斗基础数值（个人），不含军队/将领加成 */
export function baseBattleStats(world, p) {
  const a = p.attr;
  let atkMul = 1;
  let defMul = 1;
  let hpAdd = 0;
  for (const tid of p.talents || []) {
    const e = TALENT_BY_ID[tid]?.effects;
    if (!e) continue;
    if (e.battleAtk) atkMul += e.battleAtk;
    if (e.battleDef) defMul += e.battleDef;
  }
  let ageMod = 1;
  const age = personAge(world, p);
  if (age < 18) ageMod = 0.72;
  else if (age > 55) ageMod = Math.max(0.55, 1 - (age - 55) * 0.015);
  if (age < 14) ageMod = 0.4;
  return {
    maxHp: Math.round((26 + a.jian * 0.55 + a.wu * 0.12 + hpAdd) * (0.7 + ageMod * 0.3)),
    atk: (4.5 + a.wu * 0.22) * atkMul * ageMod,
    def: (1.2 + a.jian * 0.05 + a.wu * 0.05) * defMul * ageMod,
  };
}

export function attrAverage(people, key) {
  if (!people.length) return 0;
  let s = 0;
  for (const p of people) s += p.attr[key] || 0;
  return s / people.length;
}

export function talentDef(id) {
  return TALENT_BY_ID[id];
}

export { ATTR_KEYS };
