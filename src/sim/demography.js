// 人口统计：出生、死亡、饥荒减员、年龄与家族延续
// 参考 WorldBox 原版人口增减：民居提供住房（housingFree），食物储备决定可生育上限，
// 父母每次生育后进入 8 个月冷却（had_child_timeout），子嗣过多后生育概率减半（max_children）；
// 城市人口始终等于该城在世人物数，出生/死亡/迁徙/战争同步结算。
import { createPerson, baseLifespan } from '../entities/person.js';
import { genPersonName } from '../data/naming.js';
import { killPerson } from './lifecycle.js';
import { addToClan, getClanMaxMembers } from '../entities/clan.js';
import { cityBuildingEffects, kingdomTechEffects, cityHousingTotal } from './economy.js';
import { activeWonderEffects } from './wonders.js';
import { clamp } from '../core/util.js';

export const BIRTH_FOOD_COST = 1; // 原版每次生育消耗一份城市食物
export const BIRTH_COOLDOWN_MONTHS = 8; // 原版 had_child_timeout：父母生育后 8 个月内不再生育
export const BIRTH_CYCLE_MONTHS = 3; // 原版 CityJobLibrary 循环周期：约每 3 个月触发一次 CityBehProduceUnit
export const BASE_MAX_CHILDREN = 4; // 原版人类 max_children = 4（君主 +2）
export const ADULT_AGE = 18; // 原版人类成年年龄（baby < 18 不可生育）

/** 原版 ActorBase.calculateFertility 年龄生育衰减曲线 */
export function ageFertilityFactor(age, lifespan) {
  const ratio = age / Math.max(20, lifespan || 70);
  if (ratio > 0.9) return 0.1;
  if (ratio > 0.7) return 0.2;
  if (ratio > 0.5) return 0.5;
  if (ratio > 0.3) return 0.8;
  return 1.0;
}

function hazardYear(age, lifespan) {
  if (age <= 0) return 0.022;
  if (age < 5) return 0.008;
  if (age < 40) return 0.003;
  const over = age - (lifespan - 12);
  if (age >= lifespan) return 0.7;
  if (over > 0) return 0.008 + 0.012 * Math.exp(over / 5.2);
  return 0.007;
}

export function updateAging(world) {
  for (const p of world.people) {
    if (!p.alive) continue;
    p.age = Math.max(0, world.year - p.birthYear);
    // 属性随岁月与身份缓慢成长（18~55 岁）：君王/城主长于政务魅力，将领士兵长于武勇体魄
    if (p.age >= 18 && p.age <= 55 && world.rng.chance(0.16)) {
      let key;
      if (p.role === 'king' || p.role === 'lord') key = world.rng.pick(['zheng', 'mei', 'zhi']);
      else if (p.role === 'general' || p.role === 'soldier') key = world.rng.chance(0.7) ? 'wu' : 'jian';
      else if (p.role === 'heir') key = world.rng.pick(['zheng', 'mei']);
      else key = world.rng.pick(['wu', 'zhi', 'zheng', 'mei', 'jian']);
      if (key && p.attr[key] < 96) p.attr[key] += 1;
    }
  }
}

/** 原版 CityBehProduceUnit.checkGreatClan 的家族归属：君主之族优先，其次城主之族，其余父母抽签 */
function pickBirthClan(world, kingdom, father, mother) {
  const fClanRaw = father?.clanId ? world.getClan(father.clanId) : null;
  const mClanRaw = mother?.clanId ? world.getClan(mother.clanId) : null;
  const fClan = fClanRaw && fClanRaw.alive ? fClanRaw : null;
  const mClan = mClanRaw && mClanRaw.alive ? mClanRaw : null;
  const hasRoom = (cl) => !!(cl && cl.alive && cl.members.length < getClanMaxMembers(cl));
  const isRuler = (p) => !!(p && kingdom && kingdom.rulerId === p.id);
  const isLeader = (p) => !!(p && p.role === 'lord');
  if (fClan && mClan) {
    if (fClan.id === mClan.id) return hasRoom(fClan) ? fClan : null;
    // 原版：君主之族必选；城主（或将军）之族优先
    const fPriority = isRuler(father) || (isLeader(father) && !isLeader(mother) && !isRuler(mother));
    const mPriority = isRuler(mother) || (isLeader(mother) && !isLeader(father) && !isRuler(father));
    if (fPriority && !mPriority && hasRoom(fClan)) return fClan;
    if (mPriority && !fPriority && hasRoom(mClan)) return mClan;
    const fRoom = hasRoom(fClan);
    const mRoom = hasRoom(mClan);
    if (fRoom && mRoom) return world.rng.chance(0.5) ? fClan : mClan;
    if (fRoom) return fClan;
    if (mRoom) return mClan;
    return null;
  }
  const only = fClan || mClan;
  return hasRoom(only) ? only : null;
}

/** 月度人口更新 */
export function updateDemography(world) {
  const groups = new Map();
  for (const p of world.people) {
    if (!p.alive || !p.cityId) continue;
    let arr = groups.get(p.cityId);
    if (!arr) {
      arr = [];
      groups.set(p.cityId, arr);
    }
    arr.push(p);
  }
  const raceLaws = world.raceLaws || {};
  const fertility = raceLaws.fertility ?? 1;
  const lifespanMul = raceLaws.lifespan ?? 1;
  const growth = raceLaws.growth ?? 1;
  const monthIndex = world.year * 12 + world.month;

  for (const city of world.cities) {
    if (!city.alive) continue;
    const k = world.getKingdom(city.kingdomId);
    if (!k || !k.alive) continue;
    const group = groups.get(city.id) || [];
    city.pop = group.length;
    if (!group.length) continue;
    const fx = cityBuildingEffects(city);
    const eff = kingdomTechEffects(k);
    const wfx = activeWonderEffects(world, k);
    const lifespanBonus = (eff.lifespanAdd || 0) + fx.lifespan + (wfx.lifespanBonus || 0);
    const deathMul = clamp(1 + (eff.deathRateMul || 0) + fx.deathRate, 0.35, 1.5);

    // —— 出生（完全复刻原版 CityBehProduceUnit + ActorBase.calculateFertility + CityJobLibrary 节拍）——
    // 条件：无饥荒、有库存粮食、至少有一座建成民居且尚有空余住房（含科技每屋加成）、距上轮生育已满 3 个月、父母成年且未在 8 个月冷却期内
    const hasBuiltHouse = city.buildings.some((b) => b.type === 'house');
    const housingTotal = cityHousingTotal(city, k, world);
    const housingFree = Math.max(0, housingTotal - city.pop);
    const cycleReady = city._lastBirthMonth == null || monthIndex - city._lastBirthMonth >= BIRTH_CYCLE_MONTHS;
    if (cycleReady && hasBuiltHouse && city.foodShortage <= 0 && housingFree > 0 && city.pop > 0) {
      const foodStore = city.resources?.food || 0;
      const maxByFood = Math.floor(foodStore / BIRTH_FOOD_COST);
      if (maxByFood > 0) {
        city._lastBirthMonth = monthIndex;
        // 原版：int pMaxExclusive = population / 7 + 1; int num = Toolbox.randomInt(1, pMaxExclusive);
        const maxExcl = Math.max(2, Math.floor(city.pop / 7) + 1);
        const rawAttempts = world.rng.int(1, maxExcl - 1);
        const attemptCap = Math.min(housingFree, maxByFood, rawAttempts);
        const males = [];
        const females = [];
        for (const p of group) {
          if (!p.alive) continue;
          if (p.age < ADULT_AGE) continue;
          if (p.lastChildMonth != null && monthIndex - p.lastChildMonth < BIRTH_COOLDOWN_MONTHS) continue;
          if (p.gender === 'm' && p.age <= 65) males.push(p);
          else if (p.gender === 'f' && p.age <= 52) females.push(p);
        }
        world.rng.shuffle(males);
        world.rng.shuffle(females);
        let mi = 0;
        let fi = 0;
        for (let attempt = 0; attempt < attemptCap && mi < males.length && fi < females.length; attempt++) {
          const father = males[mi];
          const mother = females[fi];
          mi++;
          fi++;
          const fatherCap = BASE_MAX_CHILDREN + (k.rulerId === father.id ? 2 : 0);
          const motherCap = BASE_MAX_CHILDREN + (k.rulerId === mother.id ? 2 : 0);
          const fatherOver = (father.children?.length || 0) > fatherCap;
          const motherOver = (mother.children?.length || 0) > motherCap;
          const fLs = (baseLifespan(father) + lifespanBonus) * lifespanMul;
          const mLs = (baseLifespan(mother) + lifespanBonus) * lifespanMul;
          // 原版 fertility 随年龄分段衰减（1.0/0.8/0.5/0.2/0.1），子嗣超限概率减半
          const ageMul = (ageFertilityFactor(father.age, fLs) + ageFertilityFactor(mother.age, mLs)) * 0.5;
          const overMul = (fatherOver ? 0.5 : 1) * (motherOver ? 0.5 : 1);
          const chance = clamp(0.62 * ageMul * overMul * fertility * growth * (1 + (wfx.birthRateMul || 0)), 0.02, 0.95);
          if (!world.rng.chance(chance)) continue;
          if ((city.resources?.food || 0) < BIRTH_FOOD_COST) break;
          if ((city.pop || 0) >= housingTotal) break;
          city.resources.food -= BIRTH_FOOD_COST;
          father.lastChildMonth = monthIndex;
          mother.lastChildMonth = monthIndex;
          const birthClan = pickBirthClan(world, k, father, mother);
          // 仅入家族之子随族姓；不属于家族的新生儿随机取姓，不传承父母姓氏
          const birthSurname = birthClan ? birthClan.surname : null;
          const child = createPerson(world, {
            city,
            father,
            mother,
            surname: birthSurname,
            ageYears: 0,
          });
          father.children = father.children || [];
          father.children.push(child.id);
          mother.children = mother.children || [];
          mother.children.push(child.id);
          if (!father.spouseId) {
            father.spouseId = mother.id;
            mother.spouseId = father.id;
          }
          // 家族延续：入所选家族（受成员上限约束）；血脉遗传仅在入族后生效
          if (birthClan && birthClan.alive && addToClan(world, birthClan, child, { silent: true })) {
            if (birthClan.bloodline) {
              const pool = [...new Set([...(father.talents || []), ...(mother.talents || [])])].filter((t) => !child.talents.includes(t));
              if (pool.length) child.talents.push(world.rng.pick(pool));
            }
          } else if (birthClan && !child.clanId) {
            // 若未能入族（例如刚好满员），同样恢复为随机姓氏，避免无族之人沿用族姓
            const rnd = genPersonName(world.rng, null);
            child.surname = rnd.surname;
            child.given = rnd.given;
            child.name = rnd.name;
          }
        }
      }
    }

    // —— 死亡（自然/病亡） ——
    for (const p of group) {
      if (!p.alive) continue;
      const age = Math.max(0, world.year - p.birthYear);
      p.age = age;
      const ls = (baseLifespan(p) + lifespanBonus) * lifespanMul;
      const pYear = hazardYear(age, ls);
      const pMonth = 1 - Math.pow(1 - clamp(pYear * deathMul, 0, 0.95), 1 / 12);
      if (world.rng.chance(pMonth)) {
        killPerson(world, p, age >= ls - 3 ? '寿终' : '病逝', { silent: true });
      }
    }

    // —— 饥荒减员 ——
    if (city.foodShortage > 0 && city.pop > 0) {
      const cons = city.production?.food?.cons || 1;
      const ratio = clamp(city.foodShortage / Math.max(1, cons), 0, 1);
      const target = Math.min(Math.floor(city.pop * 0.05), Math.max(1, Math.ceil(city.pop * (0.008 + ratio * 0.03))));
      const aliveNow = group.filter((p) => p.alive);
      let killed = 0;
      for (let i = 0; i < target && aliveNow.length > 1; i++) {
        const idx = world.rng.intExclusive(aliveNow.length);
        const victim = aliveNow[idx];
        aliveNow.splice(idx, 1);
        if (killPerson(world, victim, '饥荒', { silent: true })) killed++;
      }
      if (killed > 0) {
        city.famineDeaths = (city.famineDeaths || 0) + killed;
        if (k.reign) k.reign.famineDeaths = (k.reign.famineDeaths || 0) + killed;
      }
    }
  }

  // 统一校正：城市人口 = 该城在世人物数（覆盖出生、死亡、迁徙、战争的全部变动）；同步成年人口供兵额计算
  const aliveByCity = new Map();
  const adultsByCity = new Map();
  for (const p of world.people) {
    if (!p.alive || !p.cityId) continue;
    aliveByCity.set(p.cityId, (aliveByCity.get(p.cityId) || 0) + 1);
    if (p.age >= 16) adultsByCity.set(p.cityId, (adultsByCity.get(p.cityId) || 0) + 1);
  }
  for (const city of world.cities) {
    if (!city.alive) continue;
    city.pop = aliveByCity.get(city.id) || 0;
    city.adults = adultsByCity.get(city.id) || 0;
  }
}
