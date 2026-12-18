// 经济系统：城市资源产出/消耗、粮食、繁荣、民心、国库收入
import { BUILDING_BY_ID } from '../data/buildings.js';
import { techsUnlockedEffects } from '../data/techs.js';
import { seasonOfMonth } from '../core/constants.js';
import { clamp } from '../core/util.js';
import { talentEffect } from '../entities/person.js';
import { activeWonderEffects } from './wonders.js';
import { logEvent } from './events.js';

const NUM_EFFECT_KEYS = [
  'food', 'wood', 'stone', 'iron', 'gold', 'housing', 'maxHouses', 'zoneRange', 'armyCap', 'armyQuality',
  'armyAtk', 'cityDefense', 'morale', 'prestige', 'research', 'deathRate', 'lifespan',
  'tradeRoutes', 'prosperity', 'foodStorage', 'winterLoss', 'tradeRange', 'talentRate',
];

export function cityBuildingEffects(city, world = null) {
  const fx = {};
  for (const k of NUM_EFFECT_KEYS) fx[k] = 0;
  fx.seaTrade = false;
  fx.palaceLevel = 1;
  const owner = world?.map?.owner || null;
  for (const b of city.buildings) {
    // 非当前领土范围内的建筑不提供任何属性加成
    if (owner && b.tile != null && b.tile >= 0 && owner[b.tile] !== city.id) continue;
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

/**
 * 原版 City.updateStatus 住房总容量：
 * 累加所有已建成且 housing > 0 的建筑基础住房，且每座建筑额外叠加文化住房科技加成（housing_1/2/3：+1/+2/+3）。
 */
export function cityHousingTotal(city, kingdom = null, world = null) {
  if (!city || !city.buildings) return 0;
  const bonusPerBuilding = kingdom ? (kingdomTechEffects(kingdom).housingPerHouse || 0) : 0;
  const owner = world?.map?.owner || null;
  let total = 0;
  for (const b of city.buildings) {
    // 非本城当前领土范围内的建筑不提供居住人口上限
    if (owner && b.tile != null && b.tile >= 0 && owner[b.tile] !== city.id) continue;
    const def = BUILDING_BY_ID[b.type];
    if (!def) continue;
    const eff = def.effects[Math.min(Math.max(1, b.level), def.effects.length) - 1];
    const baseH = eff?.housing || 0;
    if (baseH > 0) total += baseH + bonusPerBuilding;
  }
  return Math.max(0, Math.floor(total));
}

/**
 * 原版 CityBehCheckCitizenTasks.checkHouses 民居座数上限（housesMax）：
 * 领土面积折算（每 26 格 +1，对应原版全半径城疆下的 zones.Count / 9）+ 府邸/粮仓/集市/神庙等公共建筑提供的 maxHouses。
 */
export function cityMaxHouses(city) {
  if (!city) return 0;
  const tiles = city.tiles?.length || city.territoryCount || 0;
  const fromTerritory = Math.floor(tiles / 26);
  // 原版 bonfire(3)+hall(2)+well(3)+statue(3)=11，同类公共建筑不靠重复堆砌突破上限
  const fromBuildings = Math.min(11, Math.floor(cityBuildingEffects(city).maxHouses || 0));
  return Math.max(1, fromTerritory + fromBuildings);
}

/**
 * 原版 City.updateStatus 城疆范围（zoneRange）：
 * 基础 7 + 建筑（瞭望塔/神庙，至多 +2）+ 城主政务 + 疆域科技（zones_1/2/3）。
 */
export function cityZoneRange(world, city, kingdom) {
  const fx = cityBuildingEffects(city);
  const eff = kingdomTechEffects(kingdom);
  const lord = city?.lordId && world ? world.getPerson(city.lordId) : null;
  const lordBonus = lord ? Math.floor((lord.attr?.zheng || 0) / 30) : 0;
  const bldZone = Math.min(2, Math.floor(fx.zoneRange || 0));
  return 7 + bldZone + lordBonus + Math.floor(eff.zoneRangeAdd || 0);
}

export function cityHasTech(kingdom, techId) {
  return !!kingdom && (kingdom.techs || []).includes(techId);
}

const MAX_CITIES_BASE = { tribe: 0, city: 1, kingdom: 3, empire: 6 };

/**
 * 国王政务对可掌控城市上限的加成（对应 WorldBox ActorBase: S.cities += (int)stewardship / 6 + 1）：
 * 政务 0..100 映射为 0..5 城，常主（40~59）+2，昏主（<20）+0，明君（60~79）+3，大才（80+）+4~5。
 */
export function kingCityLimitBonus(king) {
  if (!king || !king.alive) return 0;
  const zheng = clamp(king.attr?.zheng ?? 40, 0, 100);
  return Math.floor(zheng / 20);
}

/**
 * 当前国王可掌控的城市上限（复刻 WorldBox Kingdom.getMaxCities()）：
 * 阶段基础（0/1/3/6）+ 国王政务加成（0~5，常主 +2 对应 2/3/5/8）+ 科技加成（律法/科举/行省制），保底 1 城。
 * 未传入 world 时按常主（+2）估算，兼容单参调用。
 */
export function maxCitiesFor(kingdom, world = null) {
  if (!kingdom) return 1;
  const base = MAX_CITIES_BASE[kingdom.stage] ?? 0;
  const techBonus = kingdomTechEffects(kingdom).maxCitiesAdd || 0;
  let kingBonus = 2;
  if (world && typeof world.getPerson === 'function') {
    const king = kingdom.rulerId ? world.getPerson(kingdom.rulerId) : null;
    kingBonus = kingCityLimitBonus(king);
  }
  return Math.max(1, base + kingBonus + techBonus);
}

/** 城市月收入估算（不含贸易），供 UI/预算展示 */
/**
 * 城市金币上缴国库系数：
 * 1) 按忠诚度：忠诚度 > 100 全额上缴（100%）；0~100 按忠诚度百分比上缴；< 0 不上缴；
 * 2) 行政损耗：超过国家可掌控城数上限（maxCitiesFor，动态计算不硬编码）的“新城”，
 *    仅对这些超额新城按每超 1 城 -10% 折算（最低保留 30% 税款），旧核心城市不受影响。
 */
export function cityTaxRemitFactor(world, kingdom, city) {
  if (!city || !city.alive) return 0;
  const rawLoyalty = Number.isFinite(city.loyalty) ? city.loyalty : 100;
  let loyaltyFactor;
  if (rawLoyalty < 0) loyaltyFactor = 0;
  else if (rawLoyalty > 100) loyaltyFactor = 1;
  else loyaltyFactor = rawLoyalty / 100;
  let adminFactor = 1;
  if (kingdom && Array.isArray(kingdom.cities)) {
    const aliveCities = [];
    for (const cid of kingdom.cities) {
      const c = world.getCity(cid);
      if (c && c.alive) aliveCities.push(c);
    }
    const cap = maxCitiesFor(kingdom, world);
    if (aliveCities.length > cap) {
      const idx = aliveCities.findIndex((c) => c.id === city.id);
      if (idx >= cap) {
        const overCount = aliveCities.length - cap;
        adminFactor = Math.max(ADMIN_OVER_CITY_TAX_MIN_FACTOR, 1 - ADMIN_OVER_CITY_TAX_LOSS_PER_CITY * overCount);
      }
    }
  }
  return clamp(loyaltyFactor * adminFactor, 0, 1);
}

export function calcCityMonthly(world, city) {
  const kingdom = world.getKingdom(city.kingdomId);
  const eff = kingdomTechEffects(kingdom);
  const fx = cityBuildingEffects(city, world);
  const wfx = activeWonderEffects(world, kingdom);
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
  const naturalFood = Math.min(10, farmTiles * 0.05 + Math.min(4, treeSum * 0.015));
  const foodProd = (fx.food + naturalFood) * season.foodMul * (1 + eff.foodMul + lordFood + rulerTalent * 0.3 + (wfx.foodProdMul || 0));
  const matMul = 1 + (wfx.materialProdMul || 0);
  const woodProd = (fx.wood + treeSum * 0.1) * (1 + eff.woodMul + lordProd + rulerTalent * 0.5) * matMul;
  const stoneProd = (fx.stone * (1 + eff.stoneMul + lordProd + rulerTalent * 0.5) + hillTiles * 0.04 + farmTiles * 0.018) * matMul;
  const ironProd = (fx.iron * (1 + eff.ironMul + lordProd + rulerTalent * 0.5) + hillTiles * 0.012) * matMul;
  const foodCons = pop * 0.34;
  const goldIncome = (pop * 0.045 + fx.gold) * (1 + eff.goldMul + lordAdmin + (city.prosperity || 50) / 220 + rulerTalent * 0.5 + (wfx.goldIncomeMul || 0));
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

    // 国库收入：城市税收/集市金币 + 商路金币，先按忠诚度/行政损耗与战时税率折算，再扣本城维护费
    const tradeGold = city.local?.tradeGoldLast || 0;
    if (city.local) city.local.tradeGoldLast = 0;
    const grossGold = calc.gold.income + tradeGold;
    const atWar = kingdomIsAtWar(world, kingdom.id);
    const warTaxMul = atWar ? WARTIME_TAX_MULTIPLIER : 1;
    const remitFactor = cityTaxRemitFactor(world, kingdom, city);
    const taxedGold = grossGold * remitFactor * warTaxMul;
    const rawMaintenance = cityMaintenanceFee(city, grossGold);
    const maintenance = Math.min(rawMaintenance, taxedGold * MAX_CITY_MAINTENANCE_SHARE);
    const goldIncome = Math.max(0, taxedGold - maintenance);
    kingdom.treasury = Math.max(0, (kingdom.treasury || 0) + goldIncome);

    // 繁荣
    const foodSecurity = shortage > 0 ? -25 : clamp(food / Math.max(1, calc.food.cons * 2), 0, 1) * 12;
    const tradeRoutes = city.local?.tradeRoutes || 0;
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
      gold: {
        income: round2(grossGold), maintenance: round2(maintenance), taxed: round2(taxedGold),
        remitted: round2(goldIncome), remitFactor: round2(remitFactor), warTaxMul, trade: round2(tradeGold),
      },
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

/** 每名士兵每月基础军费（1 金/月），按文明阶段 1/1/1.5/2 倍收取 */
export const ARMY_UPKEEP_PER_SOLDIER = 1;
export const ARMY_UPKEEP_STAGE_MULTIPLIERS = { tribe: 1, city: 1, kingdom: 1.5, empire: 2 };
/** 国库空虚时每月逃兵比例（10% 非将领士兵） */
export const BROKE_DESERT_RATE = 0.1;
/** 基础人口/建筑维护费（已降低）：每城超过 80 人的部分每人 0.1 金，超出 60 建筑等级每级 0.03 金 */
export const POP_UPKEEP_FREE = 80;
export const POP_UPKEEP_PER_PERSON = 0.1;
export const BUILDING_MAINTENANCE_FREE_LEVELS = 60;
export const BUILDING_MAINTENANCE_PER_LEVEL = 0.03;
/** 超额新城行政损耗：超过城限上限的新城每多 1 城税收 -10%，最低保留 30% */
export const ADMIN_OVER_CITY_TAX_LOSS_PER_CITY = 0.1;
export const ADMIN_OVER_CITY_TAX_MIN_FACTOR = 0.3;
/** 收入挂钩维护费：城市月金币收入超过免征额后按档累进收取，保护低收入城市 */
export const MAINTENANCE_EXEMPT_INCOME = 15;
export const MAINTENANCE_BRACKETS = [
  { upTo: 60, rate: 0.6 },
  { upTo: 120, rate: 0.9 },
  { upTo: null, rate: 0.99 },
];
export const MAX_CITY_MAINTENANCE_SHARE = 0.97;
/** 国库管理费：超过免缴储备的部分按档累进收取，使国库随规模渐近增长（对数曲线） */
export const TREASURY_FEE_FREE = 100;
export const TREASURY_FEE_BRACKETS = [
  { upTo: 1500, rate: 0.004 },
  { upTo: 4000, rate: 0.012 },
  { upTo: null, rate: 0.03 },
];
/** 军队军费预算占城市上缴国库收入的比例 */
export const MILITARY_BUDGET_SHARE = 0.35;
/** 国库金币存量每月可额外支撑的军费预算比例（让国库储蓄也参与招募/维持军队） */
export const TREASURY_MILITARY_BUDGET_RATE = 0.03;
/** 战时守军最多占用的军费预算比例（其余预留给出征军，保证有财力出征/补员） */
export const WARTIME_GARRISON_BUDGET_SHARE = 0.5;
/** 战时城市税率倍率：交战国城市上缴税基 ×2 */
export const WARTIME_TAX_MULTIPLIER = 2;

/** 国家是否处于交战状态（含全战/宿怨战的动态守方） */
function kingdomIsAtWar(world, kingdomId) {
  for (const w of world.wars || []) {
    if (!w || !w.active) continue;
    if ((w.attackers || []).includes(kingdomId) || (w.defenders || []).includes(kingdomId)) return true;
    if (w.totalWar || w.type === 'spite') return true;
  }
  return false;
}

/** 城市月度维护费：低固定人口/建筑费 + 与金币收入挂钩的累进比例费，最高不超过城市收入的 97% */
export function cityMaintenanceFee(city, grossGold = 0) {
  if (!city || grossGold <= 0) return 0;
  const pop = city.pop || 0;
  const levelSum = (city.buildings || []).reduce((s, b) => s + (b.level || 1), 0);
  let fee = Math.max(0, pop - POP_UPKEEP_FREE) * POP_UPKEEP_PER_PERSON
    + Math.max(0, levelSum - BUILDING_MAINTENANCE_FREE_LEVELS) * BUILDING_MAINTENANCE_PER_LEVEL;
  let remaining = Math.max(0, grossGold - MAINTENANCE_EXEMPT_INCOME);
  let prev = MAINTENANCE_EXEMPT_INCOME;
  for (const br of MAINTENANCE_BRACKETS) {
    if (remaining <= 0) break;
    const upper = br.upTo == null ? Infinity : br.upTo;
    const width = Math.max(0, upper - prev);
    const slice = Math.min(remaining, width);
    if (slice > 0) {
      fee += slice * br.rate;
      remaining -= slice;
    }
    prev = upper;
  }
  return clamp(fee, 0, grossGold * MAX_CITY_MAINTENANCE_SHARE);
}

/** 国库管理费：对超过免缴储备的国库存量按档累进计费 */
export function treasuryManagementFee(treasury) {
  let remaining = Math.max(0, (treasury || 0) - TREASURY_FEE_FREE);
  if (remaining <= 0) return 0;
  let fee = 0;
  let prev = TREASURY_FEE_FREE;
  for (const br of TREASURY_FEE_BRACKETS) {
    if (remaining <= 0) break;
    const upper = br.upTo == null ? Infinity : br.upTo;
    const slice = Math.min(remaining, Math.max(0, upper - prev));
    if (slice > 0) {
      fee += slice * br.rate;
      remaining -= slice;
    }
    prev = upper;
  }
  return fee;
}

/** 王国层级的月度统计（国库军费、威望、稳定） */
export function updateKingdomEconomy(world) {
  for (const k of world.kingdoms) {
    if (!k.alive) continue;
    const wfx = activeWonderEffects(world, k);
    // 军费：每名士兵 1 金/月 × 阶段倍率（部落1/城邦1/王国1.5/帝国2；奇观可提供军费减免）
    const stageUpkeepMul = ARMY_UPKEEP_STAGE_MULTIPLIERS[k.stage] ?? 1;
    let upkeep = 0;
    for (const a of world.armies) {
      if (!a.alive || a.kingdomId !== k.id) continue;
      // 将领/城主本身不计入普通士卒军费，仅按普通士兵人数收取
      const soldiers = a.units.reduce((n, u) => n + (u.isLeader ? 0 : 1), 0);
      upkeep += soldiers * ARMY_UPKEEP_PER_SOLDIER * stageUpkeepMul;
    }
    upkeep = Math.max(0, upkeep * (1 + (wfx.upkeepMul || 0)));
    const afterUpkeep = Math.max(0, (k.treasury || 0) - upkeep);
    const treasuryFee = treasuryManagementFee(afterUpkeep);
    k.treasury = Math.max(0, afterUpkeep - treasuryFee);
    // 国库无钱（0 金）：军队按比例逃散（战斗中的部队延后到战后结算）
    if ((k.treasury || 0) <= 0) {
      for (const army of world.armies) {
        if (!army.alive || army.kingdomId !== k.id) continue;
        if (army.battleId || army.state === 'fighting') continue;
        if (!army.units || army.units.length <= 1) continue;
        const deserters = Math.max(1, Math.floor(army.units.length * BROKE_DESERT_RATE));
        let removed = 0;
        for (let i = 0; i < deserters; i++) {
          const idx = army.units.findIndex((u) => !u.isLeader);
          if (idx < 0) break;
          const u = army.units.splice(idx, 1)[0];
          const p = world.getPerson(u.pid);
          if (p) {
            p.armyId = null;
            if (p.role === 'soldier') p.role = 'citizen';
          }
          removed++;
        }
        if (removed === 0) continue;
      }
    }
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
    prestige += wfx.prestigeBonus || 0;
    k.prestige = clamp(Math.round(prestige), 0, 100);
    // 稳定度
    let avgMorale = 0;
    for (const cid of k.cities) {
      const c = world.getCity(cid);
      if (c && c.alive) avgMorale += c.morale || 50;
    }
    avgMorale = k.cities.length ? avgMorale / k.cities.length : 50;
    const atWarCount = world.wars.filter((w) => w.active && (w.attackers.includes(k.id) || w.defenders.includes(k.id))).length;
    const stabTarget = clamp(40 + avgMorale * 0.45 + (k.eraBase ? 5 : 0) - atWarCount * 6 + (k.techs.includes('provincial') ? 8 : 0) + (wfx.stabilityBonus || 0), 0, 100);
    k.stability = clamp((k.stability ?? 60) + (stabTarget - k.stability) * 0.15, 0, 100);
  }
}
