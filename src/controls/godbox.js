// 神盒（GodBox）宏观控制能力：领土与城市、家族与王位、外交与战争、种族与文明，以及少量温和神力
// 约束：不提供对普通个人的控制、不刷属性/装备、没有破坏性神力与怪物生成
import { genCityName, genKingdomName, genAllianceName, splitPersonName } from '../data/naming.js';
import { STAGE_DEFS, STAGE_FLOW, isKingdomStage } from '../data/stages.js';
import { BUILDING_BY_ID } from '../data/buildings.js';
import { createKingdom, crownKing, kingdomPop, kingdomCities, getAllianceOf, leaveAlliance } from '../entities/kingdom.js';
import {
  createCityObject, foundCity, claimTile, releaseTile, cityAddBuilding, cityRemoveBuilding,
  findBuildingTile, transferCity, citiesOfKingdom,
} from '../entities/city.js';
import { foundClan, addToClan, makeRoyalClan, pickClanChief } from '../entities/clan.js';
import {
  installRuler, assignRulerByGod, assignLordByGod, assignLord, chooseLord, chooseSuccessor,
  designateHeir, startReign, ensureCityLord, ensureKingdomLeadership, assignLord as relabelLord,
} from '../sim/succession.js';
import {
  cedeCity, makePeace, setTruce, captureCity, declareWar, startTotalWar,
  isAtWar, isAtWarPair, isTotalWar, isWarAttacker, warOnSameSide,
  isInWarTogether, haveCommonEnemy, getRandomWarFor,
  joinWarAttackers, joinWarDefenders, removeKingdomFromWar,
} from '../sim/war.js';
import { formAlliance, joinAlliance, dissolveAlliance, setVassal, releaseVassal } from '../sim/diplomacy.js';
import { stageCoup, personalUnion, createRebellionPlot, sameRoyalClan, pickRebelRulerFromScope } from '../sim/plots.js';
import { spawnBand, nearestWalkableTile } from './creation.js';
import { assignArmyTarget, ensureGarrison } from '../sim/armies.js';
import { FORMATION_IDS, FORMATIONS } from '../sim/formation.js';
import { logEvent } from '../sim/events.js';
import { splitInheritTechs } from '../sim/research.js';
import { isWalkableAt, forNeighbors4 } from '../world/map_ops.js';
import { clamp } from '../core/util.js';
import { createPerson } from '../entities/person.js';

function godEvent(world, title, text, refs = {}, importance = 2) {
  return logEvent(world, { type: 'godbox', title, text, refs, importance });
}

// ---------------- 创世 / 温和神力 ----------------

export function godSpawnPeople(world, tileIndex, count = 36) {
  const band = spawnBand(world, tileIndex, clamp(Math.round(count), 4, 120), { timer: 10 });
  if (band) {
    godEvent(world, '撒下火种', `神意垂落，${band.personIds.length}名人类降于荒野，将于此地生息。`, {}, 1);
  }
  return band;
}

export function godBlessHarvest(world, city) {
  if (!city || !city.alive) return false;
  city.resources.food = (city.resources.food || 0) + 90;
  city.morale = clamp((city.morale || 50) + 6, 0, 100);
  city.local.blessedUntil = world.dayIndex + 360;
  godEvent(world, '丰年之祝', `${city.name}蒙受丰年之祝，仓廪充实，民心大悦。`, { cityId: city.id, kingdomId: city.kingdomId }, 1);
  return true;
}

export function godBlessPeace(world, city) {
  if (!city || !city.alive) return false;
  city.morale = clamp((city.morale || 50) + 16, 0, 100);
  city.history.moraleBoost = world.year;
  godEvent(world, '安民之祝', `${city.name}人心惶惶，忽得神意抚慰，众心乃安。`, { cityId: city.id, kingdomId: city.kingdomId }, 1);
  return true;
}

export function godBlessInspiration(world, kingdom) {
  if (!kingdom || !kingdom.alive) return false;
  if (!kingdom.research) kingdom.research = { current: null, progress: 0, target: null };
  kingdom.research.progress = (kingdom.research.progress || 0) + 70;
  godEvent(world, '神启灵感', `${kingdom.name}学者忽有所悟，学问大进。`, { kingdomId: kingdom.id }, 1);
  return true;
}

// ---------------- 领土与城市治理 ----------------

export function godExpandCityTile(world, city, tileIndex) {
  if (!city || !city.alive) return false;
  if (!isWalkableAt(world.map, tileIndex)) return false;
  if (world.map.owner[tileIndex] === city.id) return false;
  claimTile(world, city, tileIndex, { steal: true });
  city.history.tilePeak = Math.max(city.history.tilePeak || 0, city.tiles.length);
  return true;
}

export function godShrinkCityTile(world, city, tileIndex) {
  if (!city || !city.alive) return false;
  if (world.map.owner[tileIndex] !== city.id) return false;
  if (tileIndex === city.center) return false;
  const map = world.map;
  const bid = map.building[tileIndex];
  if (bid != null && bid >= 0) {
    const b = city.buildings.find((x) => x.id === bid || x.tile === tileIndex);
    if (b) cityRemoveBuilding(world, city, b);
  }
  return releaseTile(world, city, tileIndex);
}

export function godSplitCity(world, city) {
  if (!city || !city.alive) return null;
  const kingdom = world.getKingdom(city.kingdomId);
  if (!kingdom || !kingdom.alive) return null;
  if (city.tiles.length < 12) return null;
  const map = world.map;
  const cx = city.center % map.width;
  const cy = Math.floor(city.center / map.width);
  // 以离旧中心最远的领地为新城中心
  let far = city.center;
  let fd = 0;
  for (const i of city.tiles) {
    const d = Math.hypot((i % map.width) - cx, Math.floor(i / map.width) - cy);
    if (d > fd) { fd = d; far = i; }
  }
  if (far === city.center) return null;
  const newCity = createCityObject(world, { kingdom, center: far, name: genCityName(world.rng, (n) => world.isNameUsed('city', n)), founderName: '神意分城' });
  // 按最近中心划分领地
  const fx = far % map.width;
  const fy = Math.floor(far / map.width);
  for (const i of city.tiles.slice()) {
    if (i === city.center) continue;
    const dOld = Math.hypot((i % map.width) - cx, Math.floor(i / map.width) - cy);
    const dNew = Math.hypot((i % map.width) - fx, Math.floor(i / map.width) - fy);
    if (dNew < dOld) claimTile(world, newCity, i, { steal: true });
  }
  if (newCity.tiles.length < 3) {
    // 归还
    for (const i of newCity.tiles.slice()) claimTile(world, city, i, { steal: true });
    const idx = world.cities.indexOf(newCity);
    if (idx >= 0) world.cities.splice(idx, 1);
    world.cityById.delete(newCity.id);
    kingdom.cities = kingdom.cities.filter((id) => id !== newCity.id);
    return null;
  }
  if (map.building[newCity.center] >= 0) {
    const oldB = city.buildings.find((b) => b.tile === newCity.center);
    if (oldB) cityRemoveBuilding(world, city, oldB);
  }
  cityAddBuilding(world, newCity, 'palace', 1, newCity.center);
  // 分迁居民
  const movers = [];
  for (const p of world.people) {
    if (p.alive && p.cityId === city.id && !['king', 'lord', 'heir'].includes(p.role)) movers.push(p);
  }
  world.rng.shuffle(movers);
  const half = Math.floor(movers.length * 0.45);
  for (let k = 0; k < half; k++) {
    const p = movers[k];
    city.pop = Math.max(0, city.pop - 1);
    p.cityId = newCity.id;
    newCity.pop = (newCity.pop || 0) + 1;
  }
  ensureCityLord(world, newCity);
  godEvent(world, '一城为二', `${city.name}析为二城，新城名曰${newCity.name}，仍属${kingdom.name}。`, { cityId: newCity.id, kingdomId: kingdom.id }, 2);
  return newCity;
}

export function godTransferCity(world, city, toKingdomId) {
  const k = world.getKingdom(toKingdomId);
  if (!k || !k.alive) return false;
  const ok = cedeCity(world, city, k);
  return ok;
}

export function godMoveCapital(world, kingdom, city) {
  if (!kingdom || !kingdom.alive || !city || !city.alive || city.kingdomId !== kingdom.id) return false;
  if (kingdom.capitalCityId === city.id) return false;
  kingdom.capitalCityId = city.id;
  if (!kingdom.history.capitalMoves) kingdom.history.capitalMoves = [];
  kingdom.history.capitalMoves.push({ fromCityId: null, toCityId: city.id, toCityName: city.name, year: world.year });
  godEvent(world, '迁都', `${kingdom.name}迁都于${city.name}。`, { kingdomId: kingdom.id, cityId: city.id }, 2);
  return true;
}

export function godFoundCity(world, tileIndex, kingdomId = null) {
  const map = world.map;
  const site = nearestWalkableTile(world, tileIndex, 5);
  if (site < 0) return null;
  if (map.owner[site] !== -1) return null;
  let kingdom = kingdomId ? world.getKingdom(kingdomId) : null;
  let founder = null;
  let people = [];
  if (kingdom) {
    // 从最接近的城市招募自愿者
    const cities = citiesOfKingdom(world, kingdom);
    const src = cities.find((c) => c.alive);
    if (!src) return null;
    for (const p of world.people) {
      if (p.alive && p.cityId === src.id && !['king', 'lord', 'heir', 'soldier', 'general'].includes(p.role) && p.age >= 16) {
        people.push(p);
        if (people.length >= 18) break;
      }
    }
    founder = people[0] || null;
  } else {
    // 新立部落
    const baseCount = 18;
    for (let i = 0; i < baseCount; i++) {
      const age = world.rng.int(16, 42);
      const p = createPerson(world, { city: null, ageYears: age });
      p.cityId = 0; p.kingdomId = 0;
      people.push(p);
    }
    founder = people[0];
    kingdom = createKingdom(world, { stage: 'tribe', founderName: founder.name });
  }
  if (!founder) return null;
  founder.notable = true;
  const city = foundCity(world, { kingdom, center: site, founderName: founder.name, radius: 2 });
  for (const p of people) {
    const old = p.cityId ? world.getCity(p.cityId) : null;
    if (old) old.pop = Math.max(0, old.pop - 1);
    p.cityId = city.id;
    p.kingdomId = kingdom.id;
    city.pop = (city.pop || 0) + 1;
  }
  if (!kingdom.rulerId) {
    installRuler(world, kingdom, founder, { forceRoyal: true, newEra: true });
    foundClan(world, founder, city, { silent: true });
  }
  ensureCityLord(world, city);
  godEvent(world, '神意筑城', `${founder.name}奉神意于${city.name}筑城而居${kingdom.cities.length === 1 ? `，${kingdom.name}始立` : `，仍奉${kingdom.name}`}。`, { cityId: city.id, kingdomId: kingdom.id }, 2);
  return { kingdom, city };
}

export function godColonize(world, fromCity, tileIndex) {
  if (!fromCity || !fromCity.alive) return null;
  const kingdom = world.getKingdom(fromCity.kingdomId);
  if (!kingdom || !kingdom.alive) return null;
  const site = nearestWalkableTile(world, tileIndex, 6);
  if (site < 0 || world.map.owner[site] !== -1) return null;
  const movers = [];
  for (const p of world.people) {
    if (p.alive && p.cityId === fromCity.id && !['king', 'lord', 'heir', 'soldier', 'general'].includes(p.role) && !p.armyId && p.age >= 14) {
      movers.push(p);
      if (movers.length >= 22) break;
    }
  }
  if (movers.length < 6) return null;
  const founder = movers[0];
  founder.notable = true;
  const city = foundCity(world, { kingdom, center: site, founderName: founder.name, radius: 2 });
  for (const p of movers) {
    fromCity.pop = Math.max(0, fromCity.pop - 1);
    p.cityId = city.id;
    city.pop = (city.pop || 0) + 1;
  }
  ensureCityLord(world, city);
  godEvent(world, '神意拓荒', `${founder.name}率${movers.length}户自${fromCity.name}迁于${city.name}，另辟新邑。`, { cityId: city.id, kingdomId: kingdom.id }, 1);
  return city;
}

// ---------------- 家族与王位 ----------------

export function godAssignKing(world, kingdom, person) {
  return assignRulerByGod(world, kingdom, person);
}

export function godAssignLord(world, city, person) {
  return assignLordByGod(world, city, person);
}

export function godDesignateHeir(world, kingdom, person, clear = false) {
  if (clear) {
    designateHeir(world, kingdom, null, { clear: true });
    godEvent(world, '废黜储君', `${kingdom.name}储位暂虚。`, { kingdomId: kingdom.id }, 1);
  } else {
    designateHeir(world, kingdom, person);
    godEvent(world, '册封王储', `${person.name}被册为${kingdom.name}储君。`, { kingdomId: kingdom.id, personId: person.id }, 1);
  }
  return true;
}

export function godSetRoyalClan(world, kingdom, clan) {
  makeRoyalClan(world, clan, kingdom, { silent: true });
  godEvent(world, '皇族更替', `${clan.name}受命为${kingdom.name}法定皇族。`, { kingdomId: kingdom.id, clanId: clan.id }, 2);
  return true;
}

export function godCreateClan(world, person, city) {
  if (!person || person.clanId) return null;
  const clan = foundClan(world, person, city || world.getCity(person.cityId), { silent: true });
  if (clan) godEvent(world, '开宗立族', `${person.name}承神意开宗立族，号${clan.name}。`, { clanId: clan.id, personId: person.id }, 1);
  return clan;
}

export function godAddToClan(world, clan, person) {
  const ok = addToClan(world, clan, person);
  if (ok) godEvent(world, '归宗入族', `${person.name}归入${clan.name}。`, { clanId: clan.id, personId: person.id }, 1);
  return ok;
}

export function godSetClanSuccessionLaw(world, clan, law) {
  if (!clan) return false;
  clan.successionLaw = law;
  const names = { eldest: '长者为尊', wise: '智囊宗师', brave: '勇武首领', able: '贤能推举' };
  godEvent(world, '族长继承法', `${clan.name}改定族长继承法为「${names[law] || law}」。`, { clanId: clan.id }, 1);
  return true;
}

export function godSetBloodline(world, clan, on = true) {
  if (!clan) return false;
  clan.bloodline = !!on;
  godEvent(world, '血脉遗传', `${clan.name}血脉之锁${on ? '开启：族人子嗣必承其天赋' : '关闭'}。`, { clanId: clan.id }, 1);
  return true;
}

export function godSetKingdomSuccessionLaw(world, kingdom, law) {
  kingdom.successionLaw = law;
  const names = { eldest: '嫡长继承', able: '贤能推举', elective: '诸侯推举' };
  godEvent(world, '王位继承法', `${kingdom.name}改定王位继承法为「${names[law] || law}」。`, { kingdomId: kingdom.id }, 1);
  return true;
}

/** 挑唆叛乱：如原版密谋机制，先由城主暗中谋划（24 个月），期满方举旗独立；神力可越过条件与影响力门槛 */
export function godInstigateRebellion(world, city) {
  if (!city || !city.alive) return null;
  const k = world.getKingdom(city.kingdomId);
  if (!k || !k.alive) return null;
  if (citiesOfKingdom(world, k).length <= 1) return null;
  if (city.id === k.capitalCityId) return null;
  if (!world.plots) world.plots = [];
  const existing = world.plots.find((p) => p.state === 'active' && p.type === 'rebellion' && (p.initiatorCityId === city.id || p.initiatorKingdomId === k.id));
  if (existing) return null;
  let lord = city.lordId ? world.getPerson(city.lordId) : null;
  if (!lord || !lord.alive) {
    lord = pickRebelRulerFromScope(world, [city], k, { initCityId: city.id });
    if (lord && lord.role !== 'lord') assignLord(world, city, lord, { silent: true });
  }
  if (!lord || !lord.alive || lord.role === 'king') return null;
  return createRebellionPlot(world, city, lord, { byGod: true });
}

// ---------------- 外交与战争 ----------------

export function godAlliance(world, aId, bId, sacred = false) {
  const a = world.getKingdom(aId);
  const b = world.getKingdom(bId);
  if (!a || !b || !a.alive || !b.alive || a.id === b.id) return null;
  const alA = getAllianceOf(world, aId);
  const alB = getAllianceOf(world, bId);
  if (alA && alB && alA.id === alB.id) return alA;
  if (alA) { joinAlliance(world, alA, b); return alA; }
  if (alB) { joinAlliance(world, alB, a); return alB; }
  return formAlliance(world, a, b, { sacred: !!sacred, useCapital: true });
}

export function godDissolveAlliance(world, alliance) {
  dissolveAlliance(world, alliance);
  godEvent(world, '解散同盟', `${alliance.name}就此解散。`, {}, 1);
}

export function godSetVassal(world, vassalId, suzerainId) {
  return setVassal(world, vassalId, suzerainId);
}

export function godReleaseVassal(world, vassalId) {
  return releaseVassal(world, vassalId);
}

/** 裂土分封：指定非首都城市独立建国，成为本国藩属 */
export function godEnfeoff(world, kingdom, city, ruler = null) {
  if (!kingdom || !kingdom.alive || !city || !city.alive || city.kingdomId !== kingdom.id) return null;
  if (city.id === kingdom.capitalCityId) return null;
  const oldCities = citiesOfKingdom(world, kingdom);
  if (oldCities.length < 2) return null;
  let lord = ruler || (city.lordId ? world.getPerson(city.lordId) : null);
  if (!lord || !lord.alive) {
    lord = chooseLord(world, city);
    if (lord) assignLord(world, city, lord, { silent: true });
  }
  if (!lord) return null;
  const newStage = kingdom.stage === 'empire' ? 'kingdom' : kingdom.stage;
  const newK = createKingdom(world, { stage: newStage, founderName: lord.name });
  splitInheritTechs(world, newK, kingdom);
  transferCity(world, city, newK, { cause: '裂土分封' });
  newK.capitalCityId = city.id;
  if (!lord.clanId) foundClan(world, lord, city, { silent: true });
  installRuler(world, newK, lord, { forceRoyal: true, newEra: true });
  setVassal(world, newK.id, kingdom.id);
  godEvent(world, '裂土分封', `${kingdom.name}裂${city.name}以封${lord.name}，建${newK.name}，称藩于旧主。`, { kingdomId: newK.id, cityId: city.id, personId: lord.id }, 2);
  return newK;
}

export function godForcePeace(world, war, keepOccupied = true) {
  if (!war || !war.active) return false;
  makePeace(world, war, { keepOccupied });
  return true;
}

export function godCeasefire(world, aId, bId, years = 5) {
  setTruce(world, aId, bId, years);
  godEvent(world, '停战之约', `${world.getKingdom(aId)?.name || ''}与${world.getKingdom(bId)?.name || ''}约定停战${years}年。`, {}, 1);
  return true;
}

/**
 * 驱虎吞狼 / 挑起战端（1:1 复刻 WorldBox ActionLibrary.whisperOfWar）：
 * 1) 若两国已敌对 -> 放弃；
 * 2) 若两国当前在同一场非总战中并肩作战 -> 先将乙国从该战移出（removeFromWar）；
 * 3) 若两国同属一同盟 -> 仅令甲国退出该同盟（Alliance.leave，3+ 盟国时其余盟邦继续同盟）；
 * 4) 若乙国已陷于某场非总战且甲乙无共同敌人 -> 甲国直接加入该战与乙国对立的一方（joinAttackers / joinDefenders）；
 * 5) 否则开启一场新的驱虎吞狼战事（whisper，双方同盟自动卷入，且不可靠 AI 密议息兵结束）。
 */
export function godWhisperWar(world, attackerId, defenderId) {
  const a = world.getKingdom(attackerId);
  const b = world.getKingdom(defenderId);
  if (!a || !b || !a.alive || !b.alive || a.id === b.id) return null;
  if (isAtWarPair(world, a.id, b.id)) return null;

  if (isInWarTogether(world, a.id, b.id)) {
    for (const w of (world.wars || []).slice()) {
      if (w.active && !isTotalWar(w) && warOnSameSide(world, w, a.id, b.id)) {
        removeKingdomFromWar(world, w, b, { silent: true });
      }
    }
  }
  const commonEnemy = haveCommonEnemy(world, a.id, b.id);
  const alA = getAllianceOf(world, a.id);
  const alB = getAllianceOf(world, b.id);
  if (alA && alB && alA.id === alB.id) {
    leaveAlliance(world, a.id);
  }
  const existingWar = getRandomWarFor(world, b.id);
  if (existingWar && !isTotalWar(existingWar) && !commonEnemy) {
    if (isWarAttacker(existingWar, b.id)) {
      joinWarDefenders(world, existingWar, a);
    } else {
      joinWarAttackers(world, existingWar, a);
    }
    godEvent(world, '乘隙参战', `神意暗中唆使，${a.name}借「${existingWar.name}」兴兵攻打${b.name}！`, { kingdomId: a.id, warId: existingWar.id }, 2);
    return existingWar;
  }
  const war = declareWar(world, a.id, b.id, 'whisper', { ignoreTruce: true });
  if (war) {
    godEvent(world, '挑起战端', `神意暗中唆使，${a.name}向${b.name}兴兵发难！`, { kingdomId: a.id, warId: war.id }, 2);
  }
  return war;
}

/** 宿怨总战（1:1 复刻 WorldBox DiplomacyManager.eventSpite）：令该国退出同盟并独自向天下所有其余国家宣战 */
export function godSpiteWar(world, kingdomId) {
  const k = world.getKingdom(kingdomId);
  if (!k || !k.alive) return null;
  const war = startTotalWar(world, k.id);
  if (war) {
    godEvent(world, '宿怨总战', `神降怨毒，${k.name}与天下诸国决裂，四面皆敌！`, { kingdomId: k.id, warId: war.id }, 3);
  }
  return war;
}

/**
 * 化干戈为玉帛（逐行复刻 WorldBox DiplomacyManager.eventFriendship）：
 * 1) 从该国参与的战事中随机取一场（wars.getWars(kingdom).GetRandom）；
 * 2) 若该国无同盟：仅对该国调用 war.removeFromWar(kingdom)；
 * 3) 否则对同盟内全部成员逐个调用 war.removeFromWar(member)（不因战事已 Ended 而中断）；
 * 4) 主攻/主守被移除时该战事随之终结；total_war 下非主攻国调用 removeFromWar 并不能退出总战。
 */
export function godFriendship(world, kingdomId) {
  const k = world.getKingdom(kingdomId);
  if (!k || !k.alive) return null;
  const war = getRandomWarFor(world, k.id);
  if (!war) return null;
  const totalWar = isTotalWar(war);
  const al = getAllianceOf(world, k.id);
  let touched = false;
  if (!al || !al.active) {
    touched = removeKingdomFromWar(world, war, k, { silent: true });
  } else {
    for (const mid of [...(al.members || [])]) {
      const m = world.getKingdom(mid);
      if (!m) continue;
      if (removeKingdomFromWar(world, war, m, { silent: true })) touched = true;
    }
  }
  if (!touched) return null;
  if (totalWar && war.active) return null;
  godEvent(world, '化干戈为玉帛', war.active
    ? `神降仁德，${k.name}${al ? '及诸盟邦' : ''}退出「${war.name}」，独享太平。`
    : `神降仁德，${k.name}罢兵息战，「${war.name}」就此终结。`, { kingdomId: k.id, warId: war.id }, 2);
  return { war, ended: !war.active };
}

/** 干预正在进行的谋划：cancel 中止 / finish 立即促成（仅推进至完成） */
export function godPlotIntervene(world, plotId, mode = 'cancel') {
  const plot = world?.plotById?.get(plotId) || (world?.plots || []).find((p) => p.id === plotId);
  if (!plot || plot.state !== 'active') return false;
  if (mode === 'cancel') {
    plot.state = 'cancelled';
    const idx = world.plots.indexOf(plot);
    if (idx >= 0) world.plots.splice(idx, 1);
    world.emit('plotEnded', { plot, state: 'cancelled' });
    godEvent(world, '天意止谋', `冥冥之中一道神意落下，「${plot.name || '密谋'}」悄然瓦解。`, { kingdomId: plot.initiatorKingdomId }, 1);
    return true;
  }
  if (mode === 'finish') {
    plot.progressDays = plot.progressMaxDays || 720;
    plot.createdDay = Math.min(plot.createdDay || 0, world.dayIndex - (plot.progressMaxDays || 720));
    return true;
  }
  return false;
}

export function godCoup(world, kingdom) {
  return stageCoup(world, kingdom);
}

export function godPersonalUnion(world, bigId, smallId, reintegrate = false) {
  return personalUnion(world, bigId, smallId, { reintegrate, force: reintegrate });
}

export function godCommandArmy(world, army, targetCityId) {
  if (!army || !army.alive) return false;
  const ok = assignArmyTarget(world, army, targetCityId, { defend: army.kingdomId === world.getCity(targetCityId)?.kingdomId });
  if (ok) {
    const c = world.getCity(targetCityId);
    godEvent(world, '指挥军队', `${world.getKingdom(army.kingdomId)?.name || ''}军受命${army.kingdomId === c?.kingdomId ? '回防' : '进军'}${c?.name || '目标'}。`, { kingdomId: army.kingdomId, cityId: targetCityId }, 1);
  }
  return ok;
}

export function godSetArmyFormation(world, army, formation) {
  if (!army || !FORMATION_IDS.includes(formation)) return false;
  army.formation = formation;
  godEvent(world, '变阵', `${world.getKingdom(army.kingdomId)?.name || ''}军改列为「${FORMATIONS[formation].name}」。`, { kingdomId: army.kingdomId }, 0);
  return true;
}

// ---------------- 种族与文明 ----------------

const RACE_LAW_RANGE = {
  fertility: [0.3, 2.5],
  growth: [0.3, 2.5],
  research: [0.3, 2.5],
  aggression: [0.1, 2.5],
  expansion: [0.3, 2.5],
  talentRate: [0.3, 2.5],
  lifespan: [0.7, 1.5],
  peaceCession: [0, 1],
};

export const RACE_LAW_META = [
  { key: 'fertility', name: '生育率', min: 0.3, max: 2.5, step: 0.1 },
  { key: 'growth', name: '人口增长', min: 0.3, max: 2.5, step: 0.1 },
  { key: 'research', name: '研究速度', min: 0.3, max: 2.5, step: 0.1 },
  { key: 'aggression', name: '侵略倾向', min: 0.1, max: 2.5, step: 0.1 },
  { key: 'expansion', name: '扩张倾向', min: 0.3, max: 2.5, step: 0.1 },
  { key: 'talentRate', name: '天赋概率', min: 0.3, max: 2.5, step: 0.1 },
  { key: 'lifespan', name: '寿命', min: 0.7, max: 1.5, step: 0.05 },
  { key: 'peaceCession', name: '和谈割地', min: 0, max: 1, step: 0.05, defaultVal: 0.25, pct: true },
];

export function godSetRaceLaw(world, key, value) {
  if (!world.raceLaws) world.raceLaws = {};
  const range = RACE_LAW_RANGE[key];
  if (!range) return false;
  world.raceLaws[key] = clamp(Number(value), range[0], range[1]);
  world.emit('raceLaw', { key, value: world.raceLaws[key] });
  return true;
}

export function godResetRaceLaws(world) {
  world.raceLaws = { fertility: 1, growth: 1, research: 1, aggression: 1, expansion: 1, talentRate: 1, lifespan: 1, peaceCession: 0.25 };
  world.emit('raceLaw', {});
  return true;
}

export function godSetKingdomStage(world, kingdom, stage) {
  if (!kingdom || !kingdom.alive || !STAGE_DEFS[stage]) return false;
  if (kingdom.stage === stage) return false;
  const old = kingdom.stage;
  kingdom.stage = stage;
  kingdom.stageSinceYear = world.year;
  const capital = world.getCity(kingdom.capitalCityId);
  if (capital) {
    const palace = capital.buildings.find((b) => b.type === 'palace');
    if (palace) {
      const wanted = stage === 'kingdom' ? 2 : stage === 'empire' ? 3 : 1;
      palace.level = Math.max(palace.level, wanted);
    }
  }
  if (isKingdomStage(stage)) {
    const ruler = kingdom.rulerId ? world.getPerson(kingdom.rulerId) : null;
    if (ruler) {
      crownKing(world, kingdom, ruler, { forceRoyal: true });
      if (!kingdom.eraBase || !kingdom.reign) {
        installRuler(world, kingdom, ruler, { forceRoyal: true, newEra: !kingdom.eraBase });
      } else {
        startReign(world, kingdom, ruler);
        ensureKingdomLeadership(world, kingdom);
      }
    }
  }
  godEvent(world, '文明升降', `${kingdom.name}由${STAGE_DEFS[old].name}改为${STAGE_DEFS[stage].name}。`, { kingdomId: kingdom.id }, 2);
  return true;
}

export function godSetKingdomColor(world, kingdom, hex) {
  if (!kingdom || !hex) return false;
  kingdom.color = hex;
  world.__mapVersion = (world.__mapVersion || 0) + 100;
  world.emit('recolor', { kingdomId: kingdom.id });
  return true;
}

export function godRenameKingdom(world, kingdom, name) {
  const clean = String(name || '').trim();
  if (!kingdom || !clean || clean.length > 8) return false;
  if (world.isNameUsed('kingdom', clean) && clean !== kingdom.name) return false;
  const old = kingdom.name;
  kingdom.name = clean;
  world.addName('kingdom', clean);
  logEvent(world, { type: 'godbox', title: '更名改号', text: `${old}更国号为${clean}。`, refs: { kingdomId: kingdom.id }, importance: 1 });
  return true;
}

export function godRenameCity(world, city, name) {
  const clean = String(name || '').trim();
  if (!city || !clean || clean.length > 8) return false;
  if (world.isNameUsed('city', clean) && clean !== city.name) return false;
  const old = city.name;
  city.name = clean;
  world.addName('city', clean);
  logEvent(world, { type: 'godbox', title: '城池更名', text: `${old}更名为${clean}。`, refs: { cityId: city.id, kingdomId: city.kingdomId }, importance: 1 });
  return true;
}

export function godRenameClan(world, clan, name) {
  const clean = String(name || '').trim();
  if (!clan || !clean || clean.length > 16) return false;
  const old = clan.name;
  clan.name = clean;
  logEvent(world, { type: 'godbox', title: '家族改号', text: `${old}改称${clean}。`, refs: { clanId: clan.id }, importance: 1 });
  return true;
}

export function godRenamePerson(world, person, name) {
  const clean = String(name || '').replace(/\s+/g, '');
  if (!person || !clean || clean.length > 8) return false;
  const old = person.name;
  const parts = splitPersonName(clean);
  person.surname = parts.surname;
  person.given = parts.given;
  person.name = parts.name;
  logEvent(world, { type: 'godbox', title: '赐名', text: `${old}蒙神赐名「${parts.name}」。`, refs: { personId: person.id }, importance: 1 });
  return true;
}

export function godSetPersonTitle(world, person, title) {
  if (!person) return false;
  const clean = String(title || '').trim().slice(0, 12);
  if (!clean) return false;
  person.customTitle = clean;
  logEvent(world, { type: 'godbox', title: '赐号', text: `${person.name}受赐尊号「${clean}」。`, refs: { personId: person.id }, importance: 1 });
  return true;
}

/** 文明疆域画笔：把地块纳入该文明（最近城市）；返回 bool */
export function godExpandKingdomTile(world, kingdom, tileIndex) {
  if (!kingdom || !kingdom.alive) return false;
  if (!isWalkableAt(world.map, tileIndex)) return false;
  const owner = world.map.owner[tileIndex];
  if (owner !== -1 && world.getCity(owner)?.kingdomId === kingdom.id) return false;
  const cities = citiesOfKingdom(world, kingdom);
  if (!cities.length) return false;
  const map = world.map;
  const tx = tileIndex % map.width;
  const ty = Math.floor(tileIndex / map.width);
  let best = cities[0];
  let bd = Infinity;
  for (const c of cities) {
    const d = Math.hypot((c.center % map.width) - tx, Math.floor(c.center / map.width) - ty);
    if (d < bd) { bd = d; best = c; }
  }
  // 需与本国已有领地相邻（或本就在其领内）
  let adjacent = false;
  forNeighbors4(map, tileIndex, (j) => {
    const o = map.owner[j];
    if (o !== -1 && world.getCity(o)?.kingdomId === kingdom.id) adjacent = true;
  });
  if (!adjacent) return false;
  claimTile(world, best, tileIndex, { steal: true });
  return true;
}

export function godShrinkKingdomTile(world, kingdom, tileIndex) {
  if (!kingdom || !kingdom.alive) return false;
  const owner = world.map.owner[tileIndex];
  if (owner === -1) return false;
  const city = world.getCity(owner);
  if (!city || city.kingdomId !== kingdom.id) return false;
  return godShrinkCityTile(world, city, tileIndex);
}

export const GODBOX = {
  spawnPeople: godSpawnPeople,
  blessHarvest: godBlessHarvest,
  blessPeace: godBlessPeace,
  blessInspiration: godBlessInspiration,
  expandCityTile: godExpandCityTile,
  shrinkCityTile: godShrinkCityTile,
  splitCity: godSplitCity,
  transferCity: godTransferCity,
  moveCapital: godMoveCapital,
  foundCity: godFoundCity,
  colonize: godColonize,
  assignKing: godAssignKing,
  assignLord: godAssignLord,
  designateHeir: godDesignateHeir,
  setRoyalClan: godSetRoyalClan,
  createClan: godCreateClan,
  addToClan: godAddToClan,
  setClanSuccessionLaw: godSetClanSuccessionLaw,
  setBloodline: godSetBloodline,
  setKingdomSuccessionLaw: godSetKingdomSuccessionLaw,
  instigateRebellion: godInstigateRebellion,
  alliance: godAlliance,
  dissolveAlliance: godDissolveAlliance,
  setVassal: godSetVassal,
  releaseVassal: godReleaseVassal,
  enfeoff: godEnfeoff,
  forcePeace: godForcePeace,
  friendship: godFriendship,
  ceasefire: godCeasefire,
  whisperWar: godWhisperWar,
  spiteWar: godSpiteWar,
  plotIntervene: godPlotIntervene,
  coup: godCoup,
  personalUnion: godPersonalUnion,
  commandArmy: godCommandArmy,
  setArmyFormation: godSetArmyFormation,
  setRaceLaw: godSetRaceLaw,
  resetRaceLaws: godResetRaceLaws,
  setKingdomStage: godSetKingdomStage,
  setKingdomColor: godSetKingdomColor,
  renameKingdom: godRenameKingdom,
  renameCity: godRenameCity,
  renameClan: godRenameClan,
  renamePerson: godRenamePerson,
  setPersonTitle: godSetPersonTitle,
  expandKingdomTile: godExpandKingdomTile,
  shrinkKingdomTile: godShrinkKingdomTile,
};
