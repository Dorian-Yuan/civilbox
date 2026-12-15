// 人口统计：出生、死亡、饥荒减员、年龄与家族延续
// 个体记录完整（姓名/属性/天赋/家族），但逐月以聚合速率驱动，避免逐人 AI 开销
import { createPerson, baseLifespan } from '../entities/person.js';
import { killPerson } from './lifecycle.js';
import { addToClan, getClanMaxMembers } from '../entities/clan.js';
import { cityBuildingEffects, kingdomTechEffects } from './economy.js';
import { clamp } from '../core/util.js';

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

  for (const city of world.cities) {
    if (!city.alive) continue;
    const k = world.getKingdom(city.kingdomId);
    if (!k || !k.alive) continue;
    const group = groups.get(city.id) || [];
    city.pop = group.length;
    if (!group.length) continue;
    const fx = cityBuildingEffects(city);
    const eff = kingdomTechEffects(k);
    const lifespanBonus = (eff.lifespanAdd || 0) + fx.lifespan;
    const deathMul = clamp(1 + (eff.deathRateMul || 0) + fx.deathRate, 0.35, 1.5);

    // —— 出生 ——
    let births = 0;
    if (city.foodShortage <= 0 && city.pop > 0) {
      const capacity = 28 + fx.housing;
      const overCap = group.length >= capacity;
      const baseRate = (0.10 / 12) * fertility * growth * (0.72 + city.morale / 250) * (0.92 + (city.prosperity || 50) / 400);
      const crowd = group.length >= capacity ? 0 : group.length > capacity * 0.8 ? 0.35 : 1;
      const expBirths = group.length * baseRate * crowd * (group.length < 14 ? 1.7 : 1);
      births = Math.floor(expBirths) + (world.rng.chance(expBirths - Math.floor(expBirths)) ? 1 : 0);
      births = Math.min(births, 12);
      if (births > 0) {
        const males = group.filter((p) => p.alive && p.gender === 'm' && p.age >= 16 && p.age <= 52);
        const females = group.filter((p) => p.alive && p.gender === 'f' && p.age >= 16 && p.age <= 46);
        if (!males.length || !females.length) births = 0;
        for (let b = 0; b < births; b++) {
          const father = males.length ? world.rng.pick(males) : null;
          const mother = females.length ? world.rng.pick(females) : null;
          if (!father && !mother) break;
          // 家族与姓氏：父母皆有家族时抽签决定加入哪一族，子嗣随该族姓；
          // 仅一方有家族则随该族；双方均无家族随父姓（或母姓）
          const fClanRaw = father?.clanId ? world.getClan(father.clanId) : null;
          const mClanRaw = mother?.clanId ? world.getClan(mother.clanId) : null;
          const fClan = fClanRaw && fClanRaw.alive ? fClanRaw : null;
          const mClan = mClanRaw && mClanRaw.alive ? mClanRaw : null;
          // 家族人数有限（参考原版）：只从尚有空额的父母家族中抽签/继承；皆满则不加入家族
          const hasRoom = (cl) => !!(cl && cl.alive && cl.members.length < getClanMaxMembers(cl));
          let birthClan = null;
          if (fClan && mClan) {
            if (fClan.id === mClan.id) birthClan = hasRoom(fClan) ? fClan : null;
            else {
              const fRoom = hasRoom(fClan);
              const mRoom = hasRoom(mClan);
              if (fRoom && mRoom) birthClan = world.rng.chance(0.5) ? fClan : mClan;
              else if (fRoom) birthClan = fClan;
              else if (mRoom) birthClan = mClan;
            }
          } else {
            const only = fClan || mClan;
            birthClan = hasRoom(only) ? only : null;
          }
          const birthSurname = birthClan ? birthClan.surname : (father?.surname || mother?.surname || null);
          const child = createPerson(world, {
            city,
            father: father || undefined,
            mother: mother || undefined,
            surname: birthSurname,
            ageYears: 0,
          });
          if (father) {
            if (father.notable || father.clanId) {
              father.children = father.children || [];
              father.children.push(child.id);
            }
            if (!father.spouseId && mother && (father.notable || father.clanId)) {
              father.spouseId = mother.id;
              mother.spouseId = father.id;
            }
          }
          if (mother) {
            if (mother.notable || mother.clanId) {
              mother.children = mother.children || [];
              mother.children.push(child.id);
            }
            if (!mother.spouseId && father) mother.spouseId = father.id;
          }
          // 家族延续：入抽签所选家族（受成员上限约束）；血脉遗传仅在入族后生效
          const clan = birthClan;
          if (clan && clan.alive && addToClan(world, clan, child, { silent: true })) {
            if (clan.bloodline) {
              const pool = [...new Set([...(father?.talents || []), ...(mother?.talents || [])])].filter((t) => !child.talents.includes(t));
              if (pool.length) child.talents.push(world.rng.pick(pool));
            }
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
}
