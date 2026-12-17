// 忠诚度系统：完整复刻 WorldBox 原版 LoyaltyLibrary + LoyaltyCalculator + City.isHappy()
// 忠诚度为带符号整数（>= 0 忠顺，< 0 人心思变并可触发叛乱密谋），同时保留逐条加减明细 city.loyaltyBreakdown 供城政面板展示。
import { clamp } from '../core/util.js';
import { forNeighbors4 } from '../world/map_ops.js';
import { kingdomTechEffects } from './economy.js';
import { areOnSameLandmass } from './city_sites.js';

export const UNHAPPY_LOYALTY_THRESHOLD = 0; // 原版 City.isHappy(): getLoyalty() >= 0

const MAX_CITIES_BASE = { tribe: 2, city: 3, kingdom: 5, empire: 8 };

const LORD_TRAIT_LOYALTY = {
  ambitious: -25,
  cruel: -15,
  greedy: -12,
  reckless: -8,
  wargod: -6,
  benevolent: 15,
  pious: 12,
  calm: 10,
  diligent: 8,
  sage: 6,
};

const OPPOSITE_TRAITS = [
  ['benevolent', 'cruel'],
  ['calm', 'reckless'],
  ['pious', 'greedy'],
  ['diligent', 'mediocre'],
];

function maxCitiesOf(kingdom) {
  if (!kingdom) return 2;
  const base = MAX_CITIES_BASE[kingdom.stage] || 2;
  const bonus = kingdomTechEffects(kingdom).maxCitiesAdd || 0;
  return base + bonus;
}

function citiesShareBorder(world, a, b) {
  if (!a || !b || !a.tiles?.length || !b.tiles?.length) return false;
  const map = world.map;
  if (!map?.owner) return false;
  const [smaller, otherId] = a.tiles.length <= b.tiles.length ? [a, b.id] : [b, a.id];
  let adj = false;
  for (let idx = 0; idx < smaller.tiles.length && !adj; idx++) {
    forNeighbors4(map, smaller.tiles[idx], (j) => {
      if (map.owner[j] === otherId) adj = true;
    });
  }
  return adj;
}

function kingdomPowerScore(world, k) {
  let pop = 0;
  let bld = 0;
  for (const cid of k.cities || []) {
    const c = world.getCity(cid);
    if (!c || !c.alive) continue;
    pop += c.pop || 0;
    bld += c.buildings?.length || 0;
  }
  let army = 0;
  for (const a of world.armies || []) {
    if (a.alive && a.kingdomId === k.id) army += a.units?.length || 0;
  }
  return pop + army * 2 + (k.cities?.length || 0) * 15 + Math.floor(bld * 0.5);
}

function traitCompatibility(lord, king) {
  if (!lord || !king) return 0;
  const lt = new Set(lord.talents || []);
  const kt = new Set(king.talents || []);
  let mod = 0;
  for (const t of lt) {
    if (kt.has(t)) mod += 6;
  }
  for (const [a, b] of OPPOSITE_TRAITS) {
    if ((lt.has(a) && kt.has(b)) || (lt.has(b) && kt.has(a))) mod -= 15;
  }
  return clamp(mod, -30, 24);
}

function buildLoyaltyContext(world) {
  const aliveK = (world.kingdoms || []).filter((k) => k.alive);
  const powerByK = new Map();
  for (const k of aliveK) powerByK.set(k.id, kingdomPowerScore(world, k));
  const ranked = aliveK.slice().sort((a, b) => (powerByK.get(b.id) - powerByK.get(a.id)) || (a.id - b.id));
  return {
    aliveCount: aliveK.length,
    powerByK,
    supremeId: aliveK.length > 1 ? ranked[0]?.id ?? null : null,
    secondBestId: aliveK.length > 2 ? ranked[1]?.id ?? null : null,
  };
}

/**
 * 计算单城忠诚度及逐条明细（复刻 WorldBox LoyaltyCalculator.calculate + LoyaltyLibrary 全条目）
 */
export function calculateCityLoyalty(world, city, ctx = null) {
  const items = [];
  const add = (id, label, val) => {
    const v = Math.round(val);
    if (v !== 0) items.push({ id, label, value: v });
  };
  if (!city || !city.alive) return { total: 0, items };
  const k = world.getKingdom(city.kingdomId);
  if (!k || !k.alive) return { total: 0, items };
  const context = ctx || buildLoyaltyContext(world);
  const cap = world.getCity(k.capitalCityId);
  const isCap = !!(cap && city.id === cap.id);
  const king = k.rulerId ? world.getPerson(k.rulerId) : null;
  const lord = city.lordId ? world.getPerson(city.lordId) : null;

  // 1. world_law_rebellions（种族法则关闭叛乱时直接满忠）
  if (world.raceLaws?.rebellions === false) add('world_law', '法则禁叛', 10000);

  // 2. capital（都城 +1000）
  if (isCap) add('capital', '一国之都', 1000);

  // 3. king_diplomacy（君主魅力+2×政务，按原版 0~50 量级映射）
  if (king && king.alive) {
    const val = Math.round(((king.attr?.mei ?? 45) + (king.attr?.zheng ?? 45) * 2) / 6);
    add('king_diplomacy', '君主威望', val);
  }

  // 4. leader_diplomacy（城主魅力+2×政务，城主愈能干愈易拥兵自重）
  if (!isCap && lord && lord.alive) {
    const val = -Math.round(((lord.attr?.mei ?? 45) + (lord.attr?.zheng ?? 45) * 2) / 6);
    add('leader_diplomacy', '城主权势', val);
  }

  // 5. leader_loyalty（城主野心/天赋 + 君臣性格契合）
  if (!isCap && lord && lord.alive) {
    let traitSum = 0;
    for (const tid of lord.talents || []) traitSum += LORD_TRAIT_LOYALTY[tid] || 0;
    const ye = lord.attr?.ye ?? 50;
    if (ye > 60) traitSum -= Math.round((ye - 60) * 0.55);
    else if (ye < 35) traitSum += Math.round((35 - ye) * 0.35);
    if (king && king.alive) traitSum += traitCompatibility(lord, king);
    add('leader_loyalty', traitSum >= 0 ? '君臣相得' : '城主异志', traitSum);
  }

  // 6. population（与都城人口差：小城顺从 +，人口反超都城 -，上限 ±30）
  if (!isCap && cap && cap.alive) {
    const diff = Math.abs((city.pop || 0) - (cap.pop || 0));
    const mag = Math.min(30, Math.floor(diff / 3));
    add('population', (city.pop || 0) <= (cap.pop || 0) ? '人口逊于都城' : '尾大不掉（人口超都）', (city.pop || 0) <= (cap.pop || 0) ? mag : -mag);
  }

  // 7. zones（与都城疆域差，上限 ±5）
  if (!isCap && cap && cap.alive) {
    const diff = Math.abs((city.tiles?.length || 0) - (cap.tiles?.length || 0));
    const mag = Math.min(5, Math.floor(diff / 40));
    add('zones', (city.tiles?.length || 0) <= (cap.tiles?.length || 0) ? '疆域逊于都城' : '封疆逾于都城', (city.tiles?.length || 0) <= (cap.tiles?.length || 0) ? mag : -mag);
  }

  // 8. distance（距都城距离：天高皇帝远）
  if (!isCap && cap && cap.alive && world.map?.width) {
    const w = world.map.width;
    const dist = Math.hypot((city.center % w) - (cap.center % w), Math.floor(city.center / w) - Math.floor(cap.center / w));
    add('distance', '远离京畿', -Math.floor(dist / 2.2));
  }

  // 9. mood（民心与饥荒）
  const moodVal = Math.round(((city.morale ?? 55) - 55) * 0.45) - (city.foodShortage > 0 ? 15 : 0);
  add('mood', moodVal >= 0 ? '民心安乐' : '民怨沸腾', moodVal);

  // 10. new_city（新建城池前 15 年：+(15 - age) * 5）
  const cityAge = Math.max(0, world.year - (city.foundedYear ?? world.year));
  if (cityAge <= 15) add('new_city', '新建之城', (15 - cityAge) * 5);

  // 11. new_kingdom（新立之国前 5 年：+(5 - age) * 5）
  const kAge = Math.max(0, world.year - (k.foundedYear ?? world.year));
  if (kAge <= 5) add('new_kingdom', '新立之国', (5 - kAge) * 5);

  // 12. cities（超城数上限惩罚：每超 1 城 -25）
  if (!isCap) {
    const maxC = maxCitiesOf(k);
    if ((k.cities?.length || 0) > maxC) {
      add('cities', `超城数上限（${k.cities.length}/${maxC}）`, (maxC - k.cities.length) * 25);
    }
  }

  // 13. superior_enemies（强敌压境同仇敌忾：0~+50）
  let enemyPower = 0;
  for (const war of world.wars || []) {
    if (!war.active) continue;
    let oppIds = null;
    if (war.attackers.includes(k.id)) oppIds = war.defenders;
    else if (war.defenders.includes(k.id)) oppIds = war.attackers;
    if (!oppIds) continue;
    for (const oid of oppIds) enemyPower += context.powerByK.get(oid) || 0;
  }
  if (enemyPower > 0) {
    const myPower = context.powerByK.get(k.id) || 0;
    const bonus = clamp(Math.floor((enemyPower - myPower) / 2), 0, 50);
    add('superior_enemies', '强敌外患', bonus);
  }

  // 14. close_to_capital（与都城领土直接接壤 +20）
  if (!isCap && cap && cap.alive && citiesShareBorder(world, cap, city)) {
    add('close_to_capital', '拱卫京畿', 20);
  }

  // 15. connected_to_capital（与都城同陆连通 +40，隔海孤悬飞地 -65）
  if (!isCap && cap && cap.alive) {
    const connected = areOnSameLandmass(world, cap.center, city.center);
    add('connected_to_capital', connected ? '陆路通京' : '孤悬海外', connected ? 40 : -65);
  }

  // 16. clan（同属皇族 +30，异姓/异族城主 -20）
  if (!isCap && lord && lord.alive && king && king.alive) {
    const sameClan = !!(lord.clanId && king.clanId && lord.clanId === king.clanId);
    add('clan', sameClan ? '同属皇族' : '异姓城主', sameClan ? 30 : -20);
  }

  // 17. new_conquest（本国近 10 年有新近开疆威慑：+(10 - y) * 30）
  if (k.lastConquestYear != null) {
    const yrs = world.year - k.lastConquestYear;
    if (yrs >= 0 && yrs <= 10) add('new_conquest', '新近开疆', (10 - yrs) * 30);
  }

  // 18. part_of_kingdom（本城归属本国不足 10 年缓冲：+(10 - y) * 10）
  const owners = city.history?.owners || [];
  const lastOwner = owners.length ? owners[owners.length - 1] : null;
  if (lastOwner && lastOwner.kingdomId === k.id && lastOwner.fromYear != null) {
    const yrs = world.year - lastOwner.fromYear;
    if (yrs >= 0 && yrs <= 10) add('part_of_kingdom', '初附之城', (10 - yrs) * 10);
  }

  // 19. supreme_kingdom / second_best_kingdom（天下霸主 +100 / 次强威望 +50）
  if (context.supremeId === k.id) add('supreme_kingdom', '天下霸主', 100);
  else if (context.secondBestId === k.id) add('second_best_kingdom', '列强次席', 50);

  // 20. king_rule（君主在位满 5 年起逐年增加威望，上限 +40）
  if (king && king.alive) {
    const startYear = k.reign?.startYear ?? k.foundedYear ?? world.year;
    const reignYears = Math.max(0, world.year - startYear);
    if (reignYears >= 5) add('king_rule', '老君临朝', Math.min(40, reignYears));
  }

  // 21. loyalty_baby_king（幼主临朝 < 18 岁：-50）
  if (king && king.alive && (king.age ?? 20) < 18) {
    add('baby_king', '幼主临朝', -50);
  }

  const total = items.reduce((s, it) => s + it.value, 0);
  return { total, items };
}

/** 月度刷新全部城市忠诚度与明细 */
export function updateCityLoyalty(world) {
  const ctx = buildLoyaltyContext(world);
  for (const city of world.cities) {
    if (!city.alive) continue;
    const { total, items } = calculateCityLoyalty(world, city, ctx);
    city.loyalty = total;
    city.loyaltyBreakdown = items;
  }
}
