// 经济系统：城市资源产出/消耗、粮食、繁荣、民心、国库收入
import { BUILDING_BY_ID } from '../data/buildings.js';
import { techsUnlockedEffects } from '../data/techs.js';
import { seasonOfMonth } from '../core/constants.js';
import { clamp } from '../core/util.js';
import { talentEffect } from '../entities/person.js';
import { logEvent } from './events.js';

const NUM_EFFECT_KEYS = [
  'food', 'wood', 'stone', 'iron', 'gold', 'housing', 'armyCap', 'armyQuality',
  'armyAtk', 'cityDefense', 'morale', 'prestige', 'research', 'deathRate', 'lifespan',
  'tradeRoutes', 'prosperity', 'foodStorage', 'winterLoss', 'tradeRange', 'talentRate',
];

export function cityBuildingEffects(city) {
  const fx = {};
  for (const k of NUM_EFFECT_KEYS) fx[k] = 0;
  fx.seaTrade = false;
  fx.palaceLevel = 1;
  for (const b of city.buildings) {
    const def = BUILDING_BY_ID[b.type];
    if (!def) continue;
    const arr = def.effects;
    const eff = arr[Math.min(Math.max(1, b.level), arr.length) - 1];
    if (!eff) continue;
    for (const [k, v] of Object.entries(eff)) {
      if (typeof v === 'boolean') fx[k] = fx[k] || v;
      else if (typeof v === 'number') fx[k] = (fx[k] || 0) + v;
    }
    if (b.type === 'palace') fx.palaceLevel = b.level;
  }
  return fx;
}

export function kingdomTechEffects(kingdom) {
  if (!kingdom) return techsUnlockedEffects([]);
  return techsUnlockedEffects(kingdom.techs || []);
}

export function cityHasTech(kingdom, techId) {
  return !!kingdom && (kingdom.techs || []).includes(techId);
}

/** 城市月收入估算（不含贸易），供 UI/预算展示 */
export function calcCityMonthly(world, city) {
  const kingdom = world.getKingdom(city.kingdomId);
  const eff = kingdomTechEffects(kingdom);
  const fx = cityBuildingEffects(city);
  const season = seasonOfMonth(world.month);
  const lord = city.lordId ? world.getPerson(city.lordId) : null;
  const ruler = kingdom?.rulerId ? world.getPerson(kingdom.rulerId) : null;
  const lordAdmin = lord ? lord.attr.zheng / 500 : 0;
  const lordProd = lord ? talentEffect(lord, 'production').mul : 0;
  const lordFood = lord ? talentEffect(lord, 'food').mul : 0;
  const rulerTalent = ruler ? talentEffect(ruler, 'production').mul * 0.5 : 0;
  const map = world.map;
  let farmTiles = 0;
  let treeSum = 0;
  let hillTiles = 0;
  for (const i of city.tiles) {
    const m = map.main[i];
    if (m === 4 || m === 5) farmTiles++;
    else if (m === 6) hillTiles++;
    treeSum += map.trees[i] || 0;
  }
  const pop = city.pop || 0;
  const naturalFood = Math.min(20, farmTiles * 0.08 + Math.min(8, treeSum * 0.02));
  const foodProd = (fx.food + naturalFood) * season.foodMul * (1 + eff.foodMul + lordFood + rulerTalent * 0.3);
  const woodProd = (fx.wood + treeSum * 0.1) * (1 + eff.woodMul + lordProd + rulerTalent * 0.5);
  const stoneProd = fx.stone * (1 + eff.stoneMul + lordProd + rulerTalent * 0.5) + hillTiles * 0.03 + farmTiles * 0.08;
  const ironProd = fx.iron * (1 + eff.ironMul + lordProd + rulerTalent * 0.5) + hillTiles * 0.012;
  const foodCons = pop * 0.3;
  const goldIncome = (pop * 0.045 + fx.gold) * (1 + eff.goldMul + lordAdmin + (city.prosperity || 50) / 220 + rulerTalent * 0.5);
  const researchPoints = (pop * 0.014 + fx.research) * (1 + eff.researchMul);
  return {
    season, fx, eff, pop,
    farmTiles, treeSum, hillTiles,
    food: { prod: round2(foodProd), cons: round2(foodCons), net: round2(foodProd - foodCons) },
    wood: { prod: round2(woodProd), net: round2(woodProd) },
    stone: { prod: round2(stoneProd), net: round2(stoneProd) },
    iron: { prod: round2(ironProd), net: round2(ironProd) },
    gold: { income: round2(goldIncome) },
    research: round2(researchPoints),
  };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

/** 月度经济更新（在人口统计之前执行，写入 foodShortage 供饥荒判定） */
export function updateEconomy(world) {
  const season = seasonOfMonth(world.month);
  for (const city of world.cities) {
    if (!city.alive) continue;
    const kingdom = world.getKingdom(city.kingdomId);
    if (!kingdom || !kingdom.alive) continue;
    const calc = calcCityMonthly(world, city);
    const { fx, eff } = calc;
    const lord = city.lordId ? world.getPerson(city.lordId) : null;
    const ruler = kingdom.rulerId ? world.getPerson(kingdom.rulerId) : null;
    const stageOrder = ['tribe', 'city', 'kingdom', 'empire'].indexOf(kingdom.stage);

    // 资源仓储上限
    const foodCap = 200 + (city.pop || 0) * 0.8 + fx.foodStorage + stageOrder * 60;
    const resCap = 300 + stageOrder * 100;
    const res = city.resources;

    // 粮食
    let food = res.food + calc.food.prod - calc.food.cons;
    let shortage = 0;
    if (food < 0) {
      shortage = -food;
      food = 0;
    }
    // 冬季储粮损耗（粮仓减免）
    if (season.id === 'winter' && food > 0) {
      const lossRate = 0.036 * (1 - clamp(fx.winterLoss, 0, 0.8));
      food *= 1 - lossRate;
    }
    food = clamp(food, 0, foodCap);
    res.food = food;

    // 其它资源
    res.wood = clamp(res.wood + calc.wood.prod, 0, resCap * 1.5);
    res.stone = clamp(res.stone + calc.stone.prod, 0, resCap * 1.5);
    res.iron = clamp(res.iron + calc.iron.prod, 0, resCap);

    // 国库收入（贸易金币由 trade.js 直接计入，此处只计税收/集市）
    const tradeGold = city.local?.tradeGoldLast || 0;
    const goldIncome = calc.gold.income + tradeGold;
    if (city.local) city.local.tradeGoldLast = 0;
    kingdom.treasury = Math.max(0, (kingdom.treasury || 0) + goldIncome);

    // 繁荣
    const foodSecurity = shortage > 0 ? -25 : clamp(food / Math.max(1, calc.food.cons * 2), 0, 1) * 12;
    const tradeRoutes = city.local?.tradeRoutes || 0;
    const atWar = world.wars.some((w) => w.active && (w.attackers.includes(kingdom.id) || w.defenders.includes(kingdom.id)));
    const marketBonus = city.buildings.some((b) => b.type === 'market') ? 6 : 0;
    const prosTarget = clamp(
      22 + foodSecurity + fx.prosperity * 1.5 + marketBonus + tradeRoutes * 4 + stageOrder * 4 + (atWar ? -6 : 0)
      + (lord ? (lord.attr.zheng - 50) * 0.1 : -3),
      0, 100
    );
    city.prosperity = clamp(city.prosperity + (prosTarget - city.prosperity) * 0.25, 0, 100);

    // 民心
    const lordMei = lord ? lord.attr.mei * 0.12 : 0;
    const rulerMei = ruler ? ruler.attr.mei * 0.06 : 0;
    const moraleTarget = clamp(
      32 + city.prosperity * 0.32 + fx.morale + lordMei + rulerMei
      - (atWar ? 8 : 0) - (shortage > 0 ? 22 : 0)
      + stageOrder * 3
      + (kingdom.stability - 50) * 0.15,
      0, 100
    );
    city.morale = clamp(city.morale + (moraleTarget - city.morale) * 0.2, 0, 100);

    // 城市本地缓存
    city.local.defense = fx.cityDefense;
    city.local.prestige = fx.prestige + stageOrder * 2;
    city.local.armyCap = fx.armyCap;
    city.local.armyQuality = fx.armyQuality;
    city.local.armyAtk = fx.armyAtk;
    city.local.research = fx.research;
    city.local.tradeCapacity = 2 + fx.tradeRoutes;
    city.local.foodShortage = shortage;
    city.local.foodCap = foodCap;
    city.local.seaTrade = fx.seaTrade;
    city.local.tradeRange = fx.tradeRange;
    city.local.lifespan = fx.lifespan;
    city.local.deathRate = fx.deathRate;
    city.foodShortage = shortage;
    city.production = {
      ...calc,
      gold: { income: round2(goldIncome), trade: round2(tradeGold) },
      foodCap,
    };

    // 饥荒事件
    if (shortage > 0) {
      if (!city.famineLevel) {
        city.famineLevel = 1;
        logEvent(world, {
          type: 'famine',
          title: '饥荒',
          text: `${city.name}粮尽，城中乏食，饿殍将起。`,
          refs: { cityId: city.id, kingdomId: kingdom.id },
          importance: 2,
        });
        if (kingdom.reign) kingdom.reign._famineThisReign = true;
      }
    } else if (city.famineLevel) {
      city.famineLevel = 0;
    }
  }
}

/** 王国层级的月度统计（国库军费、威望、稳定） */
export function updateKingdomEconomy(world) {
  for (const k of world.kingdoms) {
    if (!k.alive) continue;
    // 军费
    let upkeep = 0;
    for (const a of world.armies) {
      if (!a.alive || a.kingdomId !== k.id) continue;
      upkeep += a.units.length * 0.35;
    }
    k.treasury = Math.max(0, (k.treasury || 0) - upkeep);
    // 威望
    let prestige = 0;
    let pop = 0;
    for (const cid of k.cities) {
      const c = world.getCity(cid);
      if (!c || !c.alive) continue;
      pop += c.pop || 0;
      prestige += c.local?.prestige || 0;
    }
    const stageIdx = ['tribe', 'city', 'kingdom', 'empire'].indexOf(k.stage);
    prestige += k.cities.length * 4 + (k.techs?.length || 0) * 2 + pop / 140 + stageIdx * 3;
    if (k.treasury > 300) prestige += 2;
    k.prestige = clamp(Math.round(prestige), 0, 100);
    // 稳定度
    let avgMorale = 0;
    for (const cid of k.cities) {
      const c = world.getCity(cid);
      if (c && c.alive) avgMorale += c.morale || 50;
    }
    avgMorale = k.cities.length ? avgMorale / k.cities.length : 50;
    const atWarCount = world.wars.filter((w) => w.active && (w.attackers.includes(k.id) || w.defenders.includes(k.id))).length;
    const stabTarget = clamp(40 + avgMorale * 0.45 + (k.eraBase ? 5 : 0) - atWarCount * 6 + (k.techs.includes('provincial') ? 8 : 0), 0, 100);
    k.stability = clamp((k.stability ?? 60) + (stabTarget - k.stability) * 0.15, 0, 100);
  }
}
