// 城市营建 AI：自动规划建筑数量与升级；支持玩家通过营建面板设置配额/升级策略（不直接改单体建筑）
import { BUILDING_BY_ID, POLICY_BUILDINGS } from '../data/buildings.js';
import { STAGE_DEFS } from '../data/stages.js';
import { clamp } from '../core/util.js';
import { cityBuildingEffects, kingdomTechEffects, cityHousingTotal, cityMaxHouses } from './economy.js';
import { activeWonderEffects } from './wonders.js';
import { findBuildingTile, cityAddBuilding, cityRemoveBuilding } from '../entities/city.js';
import { generateCityRoads, generateRoadsFromTile } from './road.js';
import { talentEffect } from '../entities/person.js';
import { forNeighbors4 } from '../world/map_ops.js';

const BUILD_ORDER = [
  'farm', 'house', 'granary', 'lumber', 'quarry', 'market', 'mine', 'barracks',
  'school', 'healer', 'smithy', 'watchtower', 'dock', 'temple', 'walls',
];

/** 建筑金币开支：按文明阶段 1/2/6/10 倍（木/石/铁维持原值） */
export const BUILD_GOLD_STAGE_MULTIPLIERS = { tribe: 1, city: 2, kingdom: 6, empire: 10 };
export const BUILD_GOLD_COST_MULTIPLIER = BUILD_GOLD_STAGE_MULTIPLIERS.empire;

function stageGoldMultiplier(stage) {
  return BUILD_GOLD_STAGE_MULTIPLIERS[stage] ?? BUILD_GOLD_STAGE_MULTIPLIERS.tribe;
}

function scaleBuildCost(cost, stage = 'empire') {
  return {
    wood: cost.wood || 0,
    stone: cost.stone || 0,
    iron: cost.iron || 0,
    gold: (cost.gold || 0) * stageGoldMultiplier(stage),
  };
}

export function buildingUpgradeCost(def, targetLevel, stage = 'empire') {
  const lv = Math.max(1, targetLevel || 1);
  if (def.levelCosts && def.levelCosts[lv - 1]) {
    return scaleBuildCost(def.levelCosts[lv - 1], stage);
  }
  const g = Math.pow(def.costGrow || 1.5, Math.max(0, lv - 1));
  return scaleBuildCost({
    wood: Math.round(def.cost.wood * g),
    stone: Math.round(def.cost.stone * g),
    iron: Math.round(def.cost.iron * g),
    gold: Math.round(def.cost.gold * g),
  }, stage);
}

export function canAffordBuild(world, city, cost) {
  const k = world.getKingdom(city.kingdomId);
  if (!k) return false;
  const r = city.resources;
  return r.wood >= (cost.wood || 0) && r.stone >= (cost.stone || 0) && r.iron >= (cost.iron || 0) && (k.treasury || 0) >= (cost.gold || 0);
}

export function payBuild(world, city, cost) {
  const k = world.getKingdom(city.kingdomId);
  if (!k) return;
  city.resources.wood = Math.max(0, city.resources.wood - (cost.wood || 0));
  city.resources.stone = Math.max(0, city.resources.stone - (cost.stone || 0));
  city.resources.iron = Math.max(0, city.resources.iron - (cost.iron || 0));
  k.treasury = Math.max(0, (k.treasury || 0) - (cost.gold || 0));
}

function cityIsCoastal(world, city) {
  const map = world.map;
  let coast = false;
  for (const i of city.tiles) {
    forNeighbors4(map, i, (j) => {
      if (map.main[j] <= 2) coast = true;
    });
    if (coast) break;
  }
  return coast;
}

export function autoTargetCount(world, city, kingdom, type) {
  const pop = city.pop || 0;
  const techs = kingdom.techs || [];
  const stageOrder = ['tribe', 'city', 'kingdom', 'empire'].indexOf(kingdom.stage);
  const atWar = world.wars.some((w) => w.active && (w.attackers.includes(kingdom.id) || w.defenders.includes(kingdom.id)));
  switch (type) {
    case 'house': {
      // 原版 CityBehBuild + BuildOrderLibrary：民居受 housesMax 硬上限约束，仅在住房紧张时增建新屋
      const maxH = cityMaxHouses(city);
      const curH = city.buildings.filter((b) => b.type === 'house').length;
      const housingNow = cityHousingTotal(city, kingdom, world);
      if (curH === 0) return Math.min(maxH, 1);
      if (housingNow <= pop + 2) return Math.min(maxH, curH + 1);
      return Math.min(maxH, curH);
    }
    case 'farm': return Math.min(12, Math.max(1, Math.ceil(pop / 28)));
    case 'lumber': return pop >= 16 ? Math.min(4, 1 + Math.floor(pop / 85)) : 0;
    case 'quarry': return pop >= 20 ? Math.min(3, 1 + Math.floor(pop / 85)) : 0;
    case 'mine': return techs.includes('metallurgy') && pop >= 35 ? Math.min(3, 1 + Math.floor(pop / 100)) : 0;
    case 'granary': return stageOrder >= 1 && pop >= 24 ? (pop >= 90 ? 2 : 1) : 0;
    case 'market': return stageOrder >= 1 && techs.includes('trade') && pop >= 36 ? (pop >= 100 ? 2 : 1) : 0;
    case 'barracks': return stageOrder >= 1 && (atWar || pop >= 55) ? (pop >= 120 ? 2 : 1) : 0;
    case 'smithy': return techs.includes('bronze') && stageOrder >= 1 ? 1 : 0;
    case 'watchtower': return stageOrder >= 1 && pop >= 42 ? (pop >= 110 ? 2 : 1) : 0;
    case 'walls': return techs.includes('engineering') && stageOrder >= 2 ? 1 : 0;
    case 'school': return techs.includes('writing') && stageOrder >= 1 ? (pop >= 80 ? 2 : 1) : 0;
    case 'healer': return techs.includes('medicine') && stageOrder >= 1 && pop >= 45 ? 1 : 0;
    case 'temple': return techs.includes('philosophy') && stageOrder >= 2 ? 1 : 0;
    case 'dock': return techs.includes('sailing') && stageOrder >= 1 && cityIsCoastal(world, city) ? 1 : 0;
    default: return 0;
  }
}

export function desiredBuildingCount(world, city, kingdom, type) {
  const pol = city.policy?.[type];
  if (pol && pol.target != null) {
    const cap = type === 'house' ? cityMaxHouses(city) : 60;
    return clamp(pol.target, 0, cap);
  }
  return autoTargetCount(world, city, kingdom, type);
}

export function upgradeMode(city, type) {
  return city.policy?.[type]?.upgrade || 'auto';
}

/**
 * 原版科技 + 府邸阶梯上限：
 * - 民居（house）：严格受科技 houseTier（1~6 档）与本城府邸等级（Lv1→1~2, Lv2→3~4, Lv3→5~6）共同约束；
 * - 府邸（palace）：Lv2 需石工（masonry），Lv3 需建筑学（architecture）；
 * - 其他建筑：受文明阶段最大建筑等级约束。
 */
export function maxAllowedLevel(kingdom, def, city = null) {
  if (!kingdom || !def) return 1;
  const techs = kingdom.techs || [];
  if (def.id === 'house') {
    let cap = 1;
    const palaceLv = city ? (city.buildings.find((b) => b.type === 'palace')?.level || 1) : 3;
    for (let lv = 2; lv <= def.maxLevel; lv++) {
      const reqTech = def.levelReqTech?.[lv - 1];
      const reqPalace = def.levelReqPalace?.[lv - 1] || 1;
      if (reqTech && !techs.includes(reqTech)) break;
      if (city && palaceLv < reqPalace) break;
      cap = lv;
    }
    return cap;
  }
  if (def.id === 'palace') {
    let cap = 1;
    for (let lv = 2; lv <= def.maxLevel; lv++) {
      const reqTech = def.levelReqTech?.[lv - 1];
      if (reqTech && !techs.includes(reqTech)) break;
      cap = lv;
    }
    return cap;
  }
  return Math.min(def.maxLevel, STAGE_DEFS[kingdom.stage]?.maxBuildingLevel || 1);
}

/** 返回民居/府邸下一级受阻原因（供营建面板清晰展示科技与建筑约束） */
export function nextLevelRequirementText(kingdom, def, city = null, techById = null) {
  if (!kingdom || !def) return '';
  const curCap = maxAllowedLevel(kingdom, def, city);
  if (curCap >= def.maxLevel) return '';
  const nextLv = curCap + 1;
  const reqTech = def.levelReqTech?.[nextLv - 1];
  const reqPalace = def.levelReqPalace?.[nextLv - 1] || 1;
  const techs = kingdom.techs || [];
  const parts = [];
  if (reqTech && !techs.includes(reqTech)) {
    parts.push(`需科技「${techById?.[reqTech]?.name || reqTech}」`);
  }
  const palaceLv = city ? (city.buildings.find((b) => b.type === 'palace')?.level || 1) : 3;
  if (city && palaceLv < reqPalace) {
    parts.push(`需府邸 Lv.${reqPalace}`);
  }
  return parts.length ? `Lv.${nextLv} ${parts.join('、')}` : '';
}

export function setBuildingPolicy(world, city, type, patch) {
  if (!city || !BUILDING_BY_ID[type]) return;
  if (!city.policy) city.policy = {};
  const cur = city.policy[type] || { target: null, upgrade: 'auto' };
  city.policy[type] = { ...cur, ...patch };
  if (city.policy[type].target != null) {
    city.policy[type].target = clamp(Math.round(city.policy[type].target), 0, 60);
  }
  world.emit('policy', { cityId: city.id, type });
  return city.policy[type];
}

function completeProject(world, city, p) {
  const map = world.map;
  if (p.action === 'build') {
    const def = BUILDING_BY_ID[p.type];
    let tile = p.tile;
    if (tile == null || tile < 0 || map.building[tile] !== -2) {
      const found = findBuildingTile(world, city, p.type);
      tile = found >= 0 ? found : null;
    }
    if (tile != null) {
      const b = cityAddBuilding(world, city, p.type, 1, tile);
      if (b) {
        b.builtYear = world.year;
      }
    }
  } else if (p.action === 'upgrade') {
    const b = city.buildings.find((x) => x.id === p.buildingId);
    if (b) {
      b.level = Math.max(b.level, p.targetLevel);
      generateCityRoads(world, city);
    }
  } else if (p.action === 'remove') {
    const b = city.buildings.find((x) => x.id === p.buildingId);
    if (b) cityRemoveBuilding(world, city, b);
  }
  city.buildProject = null;
}

export function cancelBuildProject(world, city) {
  const p = city.buildProject;
  if (!p) return;
  if (p.action === 'build' && p.tile != null && world.map.building[p.tile] === -2) world.map.building[p.tile] = -1;
  city.buildProject = null;
}

/** 每月执行：推进当前工程或规划下一项工程 */
export function updateCityConstruction(world, city) {
  const kingdom = world.getKingdom(city.kingdomId);
  if (!kingdom || !kingdom.alive) return;
  const techEff = kingdomTechEffects(kingdom);
  const wfx = activeWonderEffects(world, kingdom);
  const lord = city.lordId ? world.getPerson(city.lordId) : null;
  const speedMul = 1 + (techEff.buildSpeedMul || 0) + (wfx.buildSpeedMul || 0) + (lord ? lord.attr.zheng / 400 + talentEffect(lord, 'production').mul * 0.4 : 0);

  if (city.buildProject) {
    const p = city.buildProject;
    const def = BUILDING_BY_ID[p.type];
    const total = def.months[Math.min(Math.max(1, p.targetLevel || 1) - 1, def.months.length - 1)] || 3;
    p.progress = (p.progress || 0) + 1 * speedMul;
    p.total = total;
    if (p.progress >= total) completeProject(world, city, p);
    return; // 每月只推进当前工程
  }

  if (!city.buildings.length) return;
  // 原版 CityBehBuild：被围攻/占领中不新开工程
  if (city.captureTicks > 0 || city.beingCapturedBy) return;
  const map = world.map;
  // 当前数量
  const counts = {};
  for (const b of city.buildings) counts[b.type] = (counts[b.type] || 0) + 1;

  // 1) 超额拆除（仅按玩家手动定额拆除，避免因人口波动误拆已有民居）
  for (const type of ['house', 'farm', 'lumber', 'quarry', 'mine', 'granary', 'market', 'barracks', 'school', 'healer', 'smithy', 'watchtower', 'dock', 'temple', 'walls']) {
    const pol = city.policy?.[type];
    if (!pol || pol.target == null) continue;
    const desired = desiredBuildingCount(world, city, kingdom, type);
    if ((counts[type] || 0) > desired) {
      const list = city.buildings.filter((b) => b.type === type).sort((a, b) => a.level - b.level);
      const b = list[0];
      if (b) {
        city.buildProject = { action: 'remove', type, buildingId: b.id, level: b.level, targetLevel: 0, progress: 0, total: 1, tile: null };
        return;
      }
    }
  }

  // 2) 府邸升级（严格对应原版 BuildOrderLibrary hall_0 → hall_1 → hall_2 门槛）
  const palace = city.buildings.find((b) => b.type === 'palace');
  if (palace) {
    const pDef = BUILDING_BY_ID.palace;
    const pCap = maxAllowedLevel(kingdom, pDef, city);
    const pop = city.pop || 0;
    const bCount = city.buildings.length;
    const hasAdvanced = city.buildings.some((b) => ['barracks', 'mine', 'temple', 'market'].includes(b.type));
    const palaceReady =
      (palace.level === 1 && pCap >= 2 && pop >= 24 && bCount >= 6) ||
      (palace.level === 2 && pCap >= 3 && pop >= 65 && bCount >= 12 && hasAdvanced);
    if (palaceReady) {
      const cost = buildingUpgradeCost(pDef, palace.level + 1, kingdom.stage);
      if (canAffordBuild(world, city, cost)) {
        payBuild(world, city, cost);
        city.buildProject = {
          action: 'upgrade', type: 'palace', buildingId: palace.id, level: palace.level, targetLevel: palace.level + 1,
          progress: 0, total: pDef.months[Math.min(palace.level, pDef.months.length - 1)] || 4, tile: null,
        };
        return;
      }
    }
  }

  // 3) 其他建筑升级（民居优先补足住房，严格遵循科技与府邸阶梯）
  const upgradeCandidates = city.buildings.filter((b) => b.type !== 'palace');
  upgradeCandidates.sort((a, b) => {
    if (a.type === 'house' && b.type !== 'house') return -1;
    if (b.type === 'house' && a.type !== 'house') return 1;
    return a.level - b.level;
  });
  for (const b of upgradeCandidates) {
    const def = BUILDING_BY_ID[b.type];
    if (!def) continue;
    const mode = upgradeMode(city, b.type);
    if (mode === 'off') continue;
    const cap = maxAllowedLevel(kingdom, def, city);
    if (b.level >= cap) continue;
    const pop = city.pop || 0;
    const bCount = city.buildings.length;
    let autoOk = false;
    if (b.type === 'house') {
      // 原版 BuildOrderLibrary：民居满足科技与府邸等级即可逐座升级（Lv1→2 需人口≥10、建筑≥5）
      autoOk = b.level === 1 ? (pop >= 10 && bCount >= 5) : true;
    } else {
      autoOk =
        (b.level === 1 && pop >= 30 && kingdom.stage !== 'tribe') ||
        (b.level === 2 && pop >= 75 && (kingdom.stage === 'kingdom' || kingdom.stage === 'empire'));
    }
    if (mode === 'auto' && !autoOk) continue;
    const cost = buildingUpgradeCost(def, b.level + 1, kingdom.stage);
    if (!canAffordBuild(world, city, cost)) continue;
    payBuild(world, city, cost);
    city.buildProject = {
      action: 'upgrade', type: b.type, buildingId: b.id, level: b.level, targetLevel: b.level + 1,
      progress: 0, total: def.months[Math.min(b.level, def.months.length - 1)] || 4, tile: null,
    };
    return;
  }

  // 4) 新建（余粮不足或近饥荒时优先田亩与粮仓，余粮充裕时民居优先；民居严格受 housesMax 封顶）
  const foodCons = city.production?.food?.cons || Math.max(1, (city.pop || 0) * 0.34);
  const foodStore = city.resources?.food || 0;
  const foodSafe = foodStore >= foodCons * 3.5 && (city.foodShortage || 0) <= 0;
  const baseOrder = foodSafe
    ? ['house', 'farm', 'lumber', 'quarry', 'granary', 'market', 'mine', 'barracks', 'school', 'healer', 'smithy', 'watchtower', 'dock', 'temple', 'walls']
    : BUILD_ORDER;
  const order = baseOrder.slice();
  for (const type of order) {
    const def = BUILDING_BY_ID[type];
    if (!def) continue;
    const desired = desiredBuildingCount(world, city, kingdom, type);
    if ((counts[type] || 0) >= desired) continue;
    if (type === 'house' && (counts.house || 0) >= cityMaxHouses(city)) continue;
    const maxLv = maxAllowedLevel(kingdom, def, city);
    if (maxLv < 1) continue;
    if (def.reqTech && !(kingdom.techs || []).includes(def.reqTech)) continue;
    if (def.reqStage && ['tribe', 'city', 'kingdom', 'empire'].indexOf(kingdom.stage) < ['tribe', 'city', 'kingdom', 'empire'].indexOf(def.reqStage)) continue;
    const cost = buildingUpgradeCost(def, 1, kingdom.stage);
    if (!canAffordBuild(world, city, cost)) continue;
    const tile = findBuildingTile(world, city, type);
    if (tile < 0) continue;
    payBuild(world, city, cost);
    map.building[tile] = -2; // 预留地块
    city.buildProject = { action: 'build', type, buildingId: null, level: 0, targetLevel: 1, progress: 0, total: def.months[0] || 3, tile };
    return;
  }
}

/** 营建面板中某建筑类型的概况 */
export function buildingPolicySummary(world, city, type) {
  const def = BUILDING_BY_ID[type];
  if (!def) return null;
  const k = world.getKingdom(city.kingdomId);
  const list = city.buildings.filter((b) => b.type === type);
  const count = list.length;
  const maxLv = k ? maxAllowedLevel(k, def, city) : def.maxLevel;
  const auto = k ? autoTargetCount(world, city, k, type) : 0;
  const desired = k ? desiredBuildingCount(world, city, k, type) : 0;
  const upgrade = upgradeMode(city, type);
  return { def, count, maxLevel: maxLv, auto, desired, upgrade, levels: list.map((b) => b.level) };
}
