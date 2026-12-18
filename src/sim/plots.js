// 谋划与内乱：复刻 WorldBox 原版 Plot / PlotsLibrary / ClanManager / MapIconLibrary.drawPlots
// 宣战、结盟、自立均先进入为期 24 月（720 日）的谋划期；谋划期间国王/城主所在城池顶着呼吸气泡图标，
// 期满方执行（宣战 / 缔结同盟 / 举旗独立）；首领身故、失城、易国、目标覆灭、条件失效则谋划中止。
import { createKingdom, STAGE_FLOW, getAllianceOf, getRelation, splitTreasuryForSecession } from '../entities/kingdom.js';
import { transferCity, citiesOfKingdom } from '../entities/city.js';
import { foundClan, makeRoyalClan } from '../entities/clan.js';
import {
  installRuler, chooseLord, assignLord, markKingdomEnded,
  vacateLordOffice, vacateGeneralOffice, shiftPersonToCity, isKingPerson,
} from './succession.js';
import {
  declareWar, makePeace, warsOf, hasTruce, isAtWarPair,
  WAR_STOP_MIN_AGE_YEARS, NEW_WAR_PLOT_COST, warCanEndWithPlot, warAttackersWarriors, warDefendersWarriors, warGetAgeYears,
  isThereActiveCityConquest, isThereFightBetween, isTotalWar,
  getWarAttackers, getWarDefenders, isWarAttacker, isWarDefender,
  joinWarAttackers, joinWarDefenders,
} from './war.js';
import {
  formAlliance, joinAlliance, createStopWarPlot, createWarPlot,
  isWarNeeded, canLaunchNewWarPlot, getWarTarget, isOpinionGood,
} from './diplomacy.js';
import { computeGoodCitySites } from './city_sites.js';
import { logEvent } from './events.js';
import { clamp, pairKey } from '../core/util.js';
import { splitInheritTechs } from './research.js';
import { maxCitiesFor } from './city_ai.js';
import { wonderInfluenceBonus } from './wonders.js';
import { forNeighbors4 } from '../world/map_ops.js';
import {
  PLAN_PLOT_MONTHS, PLAN_PLOT_DAYS, plotPower, ensurePlots, registerPlot, removePlot, personHasActivePlot,
  plotAnchorCityIds, plotIconName, plotAccentColor, plotTitle, plotProgress, plotMonthsLeft,
} from './plot_shared.js';

// 原版 PlotsLibrary / PlotAsset / SimGlobalAsset 常量
export const REBELLION_PLOT_MONTHS = 24;
export const REBELLION_PLOT_DAYS = REBELLION_PLOT_MONTHS * 30; // 原版 time_needed_months = 24
export const REBELLION_PLOT_COST = 500; // 原版 cost = 500 影响力
export const STOP_WAR_PLOT_MONTHS = PLAN_PLOT_MONTHS; // 原版 PlotAsset 默认 time_needed_months = 24
export const STOP_WAR_PLOT_DAYS = PLAN_PLOT_DAYS;
export const STOP_WAR_PLOT_COST = 100; // 原版 PlotAsset 默认 cost = 100 影响力
export const STOP_WAR_WARRIOR_RATIO = 2; // 原版 ClanManager.tryPlotStopWar: 己方兵力 >= 敌方 * 2
export const REBELLION_MIN_AGE_YEARS = 15; // rebellions_min_age
export const REBELLION_MIN_WARRIORS = 10; // rebellions_min_warriors
export const REBELLION_UNHAPPY_MOD = 0.1; // rebellions_unhappy_mod
export const INFLUENCE_MAX = 10000; // max_influence
export const UNHAPPY_LOYALTY_THRESHOLD = 0; // 原版 City.isHappy()：忠诚度 >= 0 忠顺，< 0 人心思变

export function sameRoyalClan(world, a, b) {
  if (!a || !b) return false;
  if (a.royalClanId && b.royalClanId && a.royalClanId === b.royalClanId) return true;
  const ra = a.rulerId ? world.getPerson(a.rulerId) : null;
  const rb = b.rulerId ? world.getPerson(b.rulerId) : null;
  return !!(ra?.clanId && rb?.clanId && ra.clanId === rb.clanId);
}

export function isCityHappy(city) {
  const loyalty = city?.loyalty != null ? city.loyalty : 20;
  return loyalty >= UNHAPPY_LOYALTY_THRESHOLD;
}

/** 原版 City.getArmy()：城中 Warrior 人数；本作对应城市守军（garrison）在世兵员 */
export function cityArmyOf(world, city) {
  if (!city || !city.alive) return 0;
  let n = 0;
  for (const a of world.armies) {
    if (!a.alive || a.kind !== 'garrison' || a.homeCityId !== city.id) continue;
    if (a.kingdomId !== city.kingdomId) continue;
    for (const u of a.units) {
      const p = world.getPerson(u.pid);
      if (p && p.alive) n++;
    }
  }
  return n;
}

/** 原版 ClanManager.updatePointsGain：家族成员与在位君主积累影响力（基础 1 + 魅力/4，国王 +4，城主 +2） */
export function accrueInfluence(world) {
  const seen = new Set();
  const grant = (p) => {
    if (!p || !p.alive || seen.has(p.id)) return;
    seen.add(p.id);
    let gain = 1 + Math.floor((p.attr?.mei ?? 40) / 4);
    if (p.role === 'king') {
      gain += 4;
      const rulerK = (world.kingdoms || []).find((k) => k.alive && k.rulerId === p.id);
      if (rulerK) gain += wonderInfluenceBonus(world, rulerK);
    }
    if (p.role === 'lord') gain += 2;
    p.influence = Math.min(INFLUENCE_MAX, (p.influence ?? 0) + gain);
  };
  for (const clan of world.clans || []) {
    if (!clan.alive) continue;
    for (const pid of clan.members || []) grant(world.getPerson(pid));
  }
  for (const k of world.kingdoms || []) {
    if (k.alive && k.rulerId) grant(world.getPerson(k.rulerId));
  }
}

/** 原版 PlotsLibrary.rebellion.check_launch 的起事条件 */
export function canLaunchRebellion(world, k, city, lord) {
  if (!k || !k.alive || !city || !city.alive) return false;
  const capital = world.getCity(k.capitalCityId);
  if (!capital || !capital.alive) return false;
  // 原版：pKingdom.getAge() <= rebellions_min_age(15) 则不可起事（getAge = 已过年数 + 1，故已过 >=15 年即可）
  if (world.year - (k.foundedYear ?? world.year) < REBELLION_MIN_AGE_YEARS) return false;
  if (!lord || !lord.alive) return false;
  if (lord.role === 'king') return false;
  // 起事城市须人心思变，且非都城
  if (isCityHappy(city)) return false;
  if (city.id === k.capitalCityId) return false;
  const army = cityArmyOf(world, city);
  if (army < REBELLION_MIN_WARRIORS) return false;
  const capArmy = cityArmyOf(world, capital);
  let unhappy = 0;
  for (const cid of k.cities) {
    const c = world.getCity(cid);
    if (c && c.alive && !isCityHappy(c)) unhappy++;
  }
  const need = capArmy * (1 - unhappy * REBELLION_UNHAPPY_MOD);
  if (army < need) return false;
  // 若本国正作为主守方陷于起义战事，不得再启密谋
  for (const w of world.wars || []) {
    if (!w.active || w.type !== 'rebellion') continue;
    const mainDef = w.mainDefenderId ?? w.defenders?.[0];
    if (mainDef === k.id) return false;
  }
  // 小国（≤6 城）须已超出本国当前国王可掌控的城数上限，方可裂土
  if (k.cities.length <= 6 && k.cities.length <= maxCitiesFor(k, world)) return false;
  // 同一国家同时只容一起自立密谋
  for (const p of world.plots || []) {
    if (p.state === 'active' && p.type === 'rebellion' && p.initiatorKingdomId === k.id) return false;
  }
  return true;
}

export function createRebellionPlot(world, city, lord, opts = {}) {
  ensurePlots(world);
  const id = world.nextId('plot');
  const plot = {
    id,
    type: 'rebellion',
    state: 'active',
    initiatorPersonId: lord.id,
    initiatorName: lord.name,
    initiatorCityId: city.id,
    initiatorKingdomId: city.kingdomId,
    targetKingdomId: city.kingdomId,
    supporters: [lord.id],
    leaderPersonId: lord.id,
    createdDay: world.dayIndex,
    createdYear: world.year,
    createdMonth: world.month,
    progressMaxDays: REBELLION_PLOT_DAYS,
    cost: REBELLION_PLOT_COST,
    power: plotPower(lord),
    byGod: !!opts.byGod,
  };
  registerPlot(world, plot);
  logEvent(world, {
    type: 'rebellion',
    title: opts.byGod ? '神启异志' : '密谋自立',
    text: `${lord.name}于${city.name}暗结党羽，密谋自立，约${REBELLION_PLOT_MONTHS}月后举事。`,
    refs: { plotId: id, kingdomId: city.kingdomId, cityId: city.id, personId: lord.id },
    importance: 1,
  });
  world.emit('plotStarted', { plot });
  return plot;
}

export function cancelPlot(world, plot, opts = {}) {
  if (!plot || plot.state !== 'active') return;
  plot.state = 'cancelled';
  const anchorCityIds = plotAnchorCityIds(world, plot);
  removePlot(world, plot);
  // 只有自立密谋败露会写入史记；国王的宣战/结盟谋划中止则悄然作罢（气泡消失）
  if (plot.type === 'rebellion' && !opts.silent) {
    const city = world.getCity(plot.initiatorCityId);
    const lord = world.getPerson(plot.initiatorPersonId);
    const k = world.getKingdom(plot.initiatorKingdomId);
    logEvent(world, {
      type: 'rebellion',
      title: '密谋败露',
      text: `${lord?.name || plot.initiatorName || '城主'}于${city?.name || '城中'}密谋自立之事中道而止。`,
      refs: { plotId: plot.id, kingdomId: k?.id, cityId: city?.id, personId: lord?.id },
      importance: 1,
    });
  }
  world.emit('plotCancelled', { plot });
  world.emit('plotEnded', { plot, state: 'cancelled', cityIds: anchorCityIds });
}

function finishPlot(world, plot, state, result, anchorCityIds) {
  plot.state = state;
  removePlot(world, plot);
  if (state === 'finished') world.emit('plotFinished', { plot, result });
  else world.emit('plotCancelled', { plot });
  world.emit('plotEnded', { plot, state, cityIds: anchorCityIds });
  return result;
}

function checkRebellionPlotRunning(world, plot) {
  const person = world.getPerson(plot.initiatorPersonId);
  const city = world.getCity(plot.initiatorCityId);
  const k = world.getKingdom(plot.initiatorKingdomId);
  // 原版 checkInitiatorAndTargets：initiator_actor / initiator_city / initiator_kingdom 存续
  if (!person || !person.alive || !city || !city.alive || !k || !k.alive) return false;
  // 原版 check_should_continue：发起者不能是该国国王；发起者仍须属于 initiator_kingdom
  if (k.rulerId === person.id) return false;
  if (person.kingdomId !== k.id) return false;
  if (!Array.isArray(plot.supporters)) plot.supporters = [plot.initiatorPersonId];
  // 原版 memberRmCheckerSameKingdom：剔除死亡或已易国的支持者
  plot.supporters = plot.supporters.filter((pid) => {
    const p = world.getPerson(pid);
    return p && p.alive && p.kingdomId === k.id;
  });
  if (!plot.supporters.length) return false;
  return true;
}

function checkWarPlotRunning(world, plot) {
  const person = world.getPerson(plot.initiatorPersonId);
  const city = world.getCity(plot.initiatorCityId);
  const k = world.getKingdom(plot.initiatorKingdomId);
  const target = world.getKingdom(plot.targetKingdomId);
  // 原版 Plot.checkInitiatorAndTargets：actor / city / kingdom / target_kingdom 均须存续，目标须尚有城池
  if (!person || !person.alive || !city || !city.alive || !k || !k.alive) return false;
  if (!target || !target.alive || citiesOfKingdom(world, target).length === 0) return false;
  // 原版 PlotsLibrary.new_war.check_should_continue：
  // 1) 发起者仍存活（上面已查）；2) 发起国与目标不得同属一个同盟；3) initiator_kingdom 仍满足 isWarNeeded
  const alA = getAllianceOf(world, k.id);
  const alB = getAllianceOf(world, target.id);
  if (alA && alB && alA.id === alB.id) return false;
  if (!isWarNeeded(world, k)) return false;
  return true;
}

function checkAlliancePlotRunning(world, plot) {
  const kA = world.getKingdom(plot.initiatorKingdomId);
  const kB = world.getKingdom(plot.targetKingdomId);
  if (!kA || !kA.alive || !kB || !kB.alive) return false;
  const kingA = world.getPerson(plot.initiatorPersonId);
  const kingB = world.getPerson(plot.targetPersonId);
  if (!kingA || !kingA.alive || kA.rulerId !== kingA.id || kingA.role !== 'king') return false;
  if (!kingB || !kingB.alive || kB.rulerId !== kingB.id || kingB.role !== 'king') return false;
  if (getAllianceOf(world, kA.id) || getAllianceOf(world, kB.id)) return false;
  if (isAtWarPair(world, kA.id, kB.id)) return false;
  if (getRelation(world, kA.id, kB.id) < 12) return false;
  return true;
}

function checkJoinAlliancePlotRunning(world, plot) {
  const k = world.getKingdom(plot.initiatorKingdomId);
  const king = world.getPerson(plot.initiatorPersonId);
  const al = world.allianceById?.get(plot.targetAllianceId) || (world.alliances || []).find((a) => a.id === plot.targetAllianceId);
  if (!k || !k.alive || !king || !king.alive || k.rulerId !== king.id || king.role !== 'king') return false;
  if (!al || !al.active || getAllianceOf(world, k.id)) return false;
  for (const mid of al.members || []) {
    if (isAtWarPair(world, k.id, mid) || getRelation(world, k.id, mid) < 8) return false;
  }
  return true;
}

function checkStopWarPlotRunning(world, plot) {
  const war = world.getWar ? world.getWar(plot.targetWarId) : (world.wars || []).find((w) => w.id === plot.targetWarId);
  // 原版 checkInitiatorAndTargets：target_war 存续（isAlive -> 战事仍在活跃列表）
  if (!war || !war.active) return false;
  const person = world.getPerson(plot.initiatorPersonId);
  const city = world.getCity(plot.initiatorCityId);
  const k = world.getKingdom(plot.initiatorKingdomId);
  if (!person || !person.alive || !city || !city.alive || !k || !k.alive) return false;
  // 原版 stop_war.check_should_continue：仅要求 initiator_actor.isUnitOk()（存活）
  return true;
}

/** 原版 PlotManager.checkIsRunning：校验首领/城市/国家/目标存续，并按谋划类型过滤失效支持者 */
export function checkPlotRunning(world, plot) {
  if (!plot || plot.state !== 'active') return false;
  if (plot.type === 'rebellion') return checkRebellionPlotRunning(world, plot);
  if (plot.type === 'war') return checkWarPlotRunning(world, plot);
  if (plot.type === 'alliance') return checkAlliancePlotRunning(world, plot);
  if (plot.type === 'alliance_join') return checkJoinAlliancePlotRunning(world, plot);
  if (plot.type === 'stop_war') return checkStopWarPlotRunning(world, plot);
  return false;
}

function launchRebellionPlot(world, plot) {
  const city = world.getCity(plot.initiatorCityId);
  const oldK = world.getKingdom(plot.initiatorKingdomId);
  if (!city || !city.alive || !oldK || !oldK.alive || city.kingdomId !== oldK.id) {
    cancelPlot(world, plot);
    return null;
  }
  const supporters = (plot.supporters || [])
    .map((pid) => world.getPerson(pid))
    .filter((p) => p && p.alive && p.kingdomId === oldK.id);
  if (!supporters.length) {
    cancelPlot(world, plot);
    return null;
  }
  supporters.sort((a, b) => plotPower(b) - plotPower(a));
  const leader = supporters[0];
  plot.leaderPersonId = leader.id;
  const anchorCityIds = plotAnchorCityIds(world, plot);
  const res = startRebellion(world, city, { plot, actorId: leader.id, cause: plot.byGod ? '神启挑唆' : '密谋自立' });
  if (!res) return finishPlot(world, plot, 'cancelled', null, anchorCityIds);
  return finishPlot(world, plot, 'finished', res, anchorCityIds);
}

function launchWarPlot(world, plot) {
  if (!checkWarPlotRunning(world, plot)) {
    cancelPlot(world, plot);
    return null;
  }
  const anchorCityIds = plotAnchorCityIds(world, plot);
  const war = declareWar(world, plot.initiatorKingdomId, plot.targetKingdomId, plot.warType || 'conquest');
  if (!war) return finishPlot(world, plot, 'cancelled', null, anchorCityIds);
  return finishPlot(world, plot, 'finished', { war }, anchorCityIds);
}

function launchAlliancePlot(world, plot) {
  if (!checkAlliancePlotRunning(world, plot)) {
    cancelPlot(world, plot);
    return null;
  }
  const kA = world.getKingdom(plot.initiatorKingdomId);
  const kB = world.getKingdom(plot.targetKingdomId);
  const anchorCityIds = plotAnchorCityIds(world, plot);
  const rel = getRelation(world, kA.id, kB.id);
  const alliance = formAlliance(world, kA, kB, { sacred: rel >= 72, useCapital: true });
  if (!alliance) return finishPlot(world, plot, 'cancelled', null, anchorCityIds);
  return finishPlot(world, plot, 'finished', { alliance }, anchorCityIds);
}

function launchJoinAlliancePlot(world, plot) {
  if (!checkJoinAlliancePlotRunning(world, plot)) {
    cancelPlot(world, plot);
    return null;
  }
  const k = world.getKingdom(plot.initiatorKingdomId);
  const al = world.allianceById?.get(plot.targetAllianceId) || (world.alliances || []).find((a) => a.id === plot.targetAllianceId);
  const anchorCityIds = plotAnchorCityIds(world, plot);
  if (!joinAlliance(world, al, k)) return finishPlot(world, plot, 'cancelled', null, anchorCityIds);
  logEvent(world, {
    type: 'alliance',
    title: '加盟共誓',
    text: `${k.name}正式加入「${al.name}」，与诸盟国同进共退。`,
    refs: { kingdomId: k.id, allianceId: al.id },
    importance: 2,
  });
  return finishPlot(world, plot, 'finished', { alliance: al }, anchorCityIds);
}

function launchStopWarPlot(world, plot) {
  if (!checkStopWarPlotRunning(world, plot)) {
    cancelPlot(world, plot);
    return null;
  }
  const war = world.getWar ? world.getWar(plot.targetWarId) : (world.wars || []).find((w) => w.id === plot.targetWarId);
  const anchorCityIds = plotAnchorCityIds(world, plot);
  // 原版 PlotsLibrary.stop_war.action：直接调用 endWar（保留各自已占领城池，同时触发 GodBox 和谈割地判定）
  const keep = plot.keepOccupied ?? true;
  makePeace(world, war, { keepOccupied: keep });
  return finishPlot(world, plot, 'finished', { war }, anchorCityIds);
}

function isPersonInActiveBattle(world, person) {
  if (!person || !person.alive || !person.armyId) return false;
  const army = world.armyById?.get(person.armyId) || (world.armies || []).find((a) => a.id === person.armyId);
  return !!(army && army.alive && army.battleId);
}

/**
 * 原版 WorldBox ClanManager.tryPlotStopWar + PlotsLibrary.stop_war 判定：
 * 1) 发起者须为在位国王、年满 18 岁、未在战斗中、无其他进行中谋划、影响力 >= 100；
 * 2) 战事允许密议息兵（can_end_with_plot）且持续超过 10 年（minimum_age_before_war_stop = 10）；
 * 3) 主战双方当前无正在占领的城池（isThereActiveCityConquest）且无交锋/入境征军（isThereFightBetween）；
 * 4) 己方阵营现存总兵力 >= 敌方阵营总兵力 × 2（绝对优势方或双方皆枯竭至 0 兵方可发起求和）。
 */
export function canStartStopWarPlot(world, war, kingdom, king) {
  if (!war || !war.active || !kingdom || !kingdom.alive || !king || !king.alive) return false;
  if (kingdom.rulerId !== king.id || king.role !== 'king') return false;
  if ((king.age ?? 0) <= 18) return false;
  if (isPersonInActiveBattle(world, king)) return false;
  if (personHasActivePlot(world, king.id)) return false;
  if ((king.influence ?? 0) < STOP_WAR_PLOT_COST) return false;
  if (!warCanEndWithPlot(war)) return false;

  const isAtt = isWarAttacker(war, kingdom.id);
  const isDef = isWarDefender(world, war, kingdom.id);
  if (!isAtt && !isDef) return false;
  if (isTotalWar(war)) return false;

  // 原版：current.getAge() <= minimum_age_before_war_stop(10) 跳过；getAge = 已过年数 + 1，故已过 >=10 年即可
  if (warGetAgeYears(world, war) <= WAR_STOP_MIN_AGE_YEARS) return false;

  const mainA = world.getKingdom(war.mainAttackerId ?? war.attackers?.[0]);
  const mainD = world.getKingdom(war.mainDefenderId ?? war.defenders?.[0]);
  if (!mainA || !mainA.alive || !mainD || !mainD.alive) return false;

  if (isThereActiveCityConquest(world, mainA, mainD)) return false;
  if (isThereFightBetween(world, mainA, mainD)) return false;

  const attW = warAttackersWarriors(world, war);
  const defW = warDefendersWarriors(world, war);
  if (isAtt) {
    if (attW < defW * STOP_WAR_WARRIOR_RATIO) return false;
  } else if (defW < attW * STOP_WAR_WARRIOR_RATIO) {
    return false;
  }
  return true;
}

/**
 * 原版 WorldBox ClanManager.tryPlotWar + PlotsLibrary.new_war（1:1 复刻）：
 * - 在位国王年满 18 岁、未在战斗中、无其他进行中谋划、影响力 >= 800；
 * - 满足 canLaunchNewWarPlot（isWarNeeded + 同盟内无他国正在谋划宣战）；
 * - 通过 DiplomacyHelpers.getWarTarget 选出最近可攻中立国；
 * - 扣除 800 影响力，开启 24 个月征服战（conquest）宣战谋划。
 */
export function tryPlotWar(world, king, opts = {}) {
  if (!king || !king.alive || king.role !== 'king') return null;
  if ((king.age ?? 0) <= 18) return null;
  if (isPersonInActiveBattle(world, king)) return null;
  if (personHasActivePlot(world, king.id)) return null;
  if ((king.influence ?? 0) < NEW_WAR_PLOT_COST) return null;
  const kingdom = world.getKingdom(king.kingdomId);
  if (!kingdom || !kingdom.alive || kingdom.rulerId !== king.id) return null;
  if (!canLaunchNewWarPlot(world, kingdom, opts)) return null;
  const target = getWarTarget(world, kingdom);
  if (!target) return null;
  const plot = createWarPlot(world, kingdom, target, {
    warType: 'conquest',
    cost: NEW_WAR_PLOT_COST,
    enforceWarNeeded: true,
  });
  if (plot) {
    king.influence = Math.max(0, (king.influence ?? 0) - NEW_WAR_PLOT_COST);
  }
  return plot;
}

/** 原版 ClanManager.tryPlotStopWar：检查该国王是否可对某场战事发起或加入 stop_war 谋划 */
export function tryPlotStopWar(world, king) {
  if (!king || !king.alive || king.role !== 'king') return null;
  const kingdom = world.getKingdom(king.kingdomId);
  if (!kingdom || !kingdom.alive || kingdom.rulerId !== king.id) return null;
  const myWars = warsOf(world, kingdom.id);
  if (!myWars.length) return null;

  let chosenWar = null;
  for (const war of myWars) {
    if (canStartStopWarPlot(world, war, kingdom, king)) {
      chosenWar = war;
      break;
    }
  }
  if (!chosenWar) return null;

  // 若该战事已有进行中的 stop_war 谋划，直接作为支持者加入（原版 ClanManager.cs:304-311）
  const existing = (world.plots || []).find((p) => p.state === 'active' && p.type === 'stop_war' && p.targetWarId === chosenWar.id);
  if (existing) {
    if (!Array.isArray(existing.supporters)) existing.supporters = [];
    if (!existing.supporters.includes(king.id)) existing.supporters.push(king.id);
    return existing;
  }

  const plot = createStopWarPlot(world, chosenWar, kingdom, {
    months: STOP_WAR_PLOT_MONTHS,
    cost: STOP_WAR_PLOT_COST,
    keepOccupied: true,
  });
  if (plot) {
    king.influence = Math.max(0, (king.influence ?? 0) - STOP_WAR_PLOT_COST);
  }
  return plot;
}

/** 谋划期满：按谋划类型执行（宣战 / 缔结同盟 / 加入同盟 / 举旗独立 / 议和息兵） */
export function launchPlot(world, plot) {
  if (!plot || plot.state !== 'active') return null;
  if (plot.type === 'war') return launchWarPlot(world, plot);
  if (plot.type === 'alliance') return launchAlliancePlot(world, plot);
  if (plot.type === 'alliance_join') return launchJoinAlliancePlot(world, plot);
  if (plot.type === 'rebellion') return launchRebellionPlot(world, plot);
  if (plot.type === 'stop_war') return launchStopWarPlot(world, plot);
  cancelPlot(world, plot);
  return null;
}

/** 每日推进密谋：校验存续；谋划满 24 个月则起事 */
export function stepPlotsDaily(world) {
  if (!world.plots || !world.plots.length) return;
  for (const plot of world.plots.slice()) {
    if (!plot || plot.state !== 'active') continue;
    if (!checkPlotRunning(world, plot)) {
      cancelPlot(world, plot);
      continue;
    }
    const elapsed = world.dayIndex - (plot.createdDay ?? world.dayIndex);
    const maxDays = plot.progressMaxDays ?? REBELLION_PLOT_DAYS;
    if (elapsed >= maxDays) launchPlot(world, plot);
  }
}

/** 每月：积累影响力，并按原版 ClanManager.checkClanMembers 检查国王息兵谋划（stop_war）与城主自立密谋（rebellion） */
export function updatePlots(world) {
  ensurePlots(world);
  accrueInfluence(world);
  // 原版 ClanManager._timestamp_last_plot：任意一项新谋划发起后 10 worldTime 单位（2 个月）内，
  // 其余家族成员/国王/城主都不再发起新谋划。
  if (world.dayIndex - (world.lastPlotDay ?? -1e9) < 60) return;
  let plottedThisTick = false;
  // 1) 原版 ClanManager.checkActionKing：先尝试 new_war（宣战谋划），再尝试 stop_war（息兵谋划）
  const goodCitySites = computeGoodCitySites(world);
  const kingsOrder = world.kingdoms.filter((k) => k.alive && k.rulerId);
  world.rng.shuffle(kingsOrder);
  for (const k of kingsOrder) {
    const king = world.getPerson(k.rulerId);
    if (!king || !king.alive || king.role !== 'king') continue;
    const created = tryPlotWar(world, king, { goodCitySites }) || tryPlotStopWar(world, king);
    if (created) {
      world.lastPlotDay = world.dayIndex;
      plottedThisTick = true;
      break;
    }
  }
  if (plottedThisTick) return;
  // 2) 原版 ClanManager.checkActionLeader -> tryPlotRebellion
  const plottingKingdoms = new Set();
  for (const p of world.plots) {
    if (p.state === 'active' && p.type === 'rebellion') plottingKingdoms.add(p.initiatorKingdomId);
  }
  for (const k of world.kingdoms) {
    if (!k.alive) continue;
    if (plottingKingdoms.has(k.id)) continue;
    const cities = citiesOfKingdom(world, k);
    if (cities.length < 2) continue;
    for (const city of cities) {
      if (city.id === k.capitalCityId) continue;
      const lord = city.lordId ? world.getPerson(city.lordId) : null;
      if (!lord || !lord.alive) continue;
      if (lord.role === 'king') continue;
      if (lord.age <= 18) continue; // 原版 age <= 18 不谋划
      if ((lord.influence ?? 0) < REBELLION_PLOT_COST) continue;
      // 已身处任何密谋之中者不可另起密谋
      let inPlot = false;
      for (const p of world.plots) {
        if (p.state === 'active' && (p.initiatorPersonId === lord.id || (p.supporters || []).includes(lord.id))) { inPlot = true; break; }
      }
      if (inPlot) continue;
      if (!canLaunchRebellion(world, k, city, lord)) continue;
      const plot = createRebellionPlot(world, city, lord);
      if (plot) {
        lord.influence = Math.max(0, (lord.influence ?? 0) - REBELLION_PLOT_COST);
        plottingKingdoms.add(k.id);
        world.lastPlotDay = world.dayIndex;
        break; // 每国每月至多谋划一起新密谋
      }
    }
  }
}

// 兼容旧接口名
export const checkRebellions = updatePlots;

function cityNeighbourIds(world, city) {
  const map = world.map;
  const out = new Set();
  for (const i of city.tiles || []) {
    forNeighbors4(map, i, (j) => {
      const cid = map.owner[j];
      if (cid === -1 || cid === city.id) return;
      const c = world.getCity(cid);
      if (c && c.alive) out.add(c.id);
    });
  }
  return out;
}

/** 原版 DiplomacyHelpers.checkMoreAlignedCities：从新国相邻的旧国城池中随机拉拢一座（不含旧国都城） */
export function checkMoreAlignedCities(world, newK, oldK) {
  const seen = new Set();
  const cands = [];
  for (const cid of newK.cities) {
    const c = world.getCity(cid);
    if (!c || !c.alive) continue;
    for (const nid of cityNeighbourIds(world, c)) {
      if (seen.has(nid)) continue;
      seen.add(nid);
      const nc = world.getCity(nid);
      if (!nc || !nc.alive) continue;
      if (nc.kingdomId !== oldK.id) continue;
      if (nc.id === oldK.capitalCityId) continue;
      cands.push(nc);
    }
  }
  if (!cands.length) return false;
  // 原版 !randomBool()：约半数候选愿意响应
  const willing = cands.filter(() => world.rng.chance(0.5));
  const pick = world.rng.pick(willing.length ? willing : cands);
  if (!pick) return false;
  const wasCap = oldK.capitalCityId === pick.id;
  transferCity(world, pick, newK, { cause: '响应起义' });
  if (oldK.reign) {
    oldK.reign.citiesLost = (oldK.reign.citiesLost || 0) + 1;
    if (wasCap) oldK.reign.capitalLost = true;
  }
  return true;
}

/**
 * 从谋反范围（所有参与起事与响应的城池）内推举已有显赫人物作为新王，避免无视当地名望之士从零提拔路人：
 * 优先级：
 * 1) 显式密谋首领（opts.actorId，若健在、非旧王且属谋反范围或本即密谋发起者且为显赫/族人/职官）；
 * 2) 谋反范围内各城现有城主（起事主城城主优先，其次按声望+属性+年齿）；
 * 3) 谋反范围内各城现有将军（按声望+武政魅+年齿）；
 * 4) 谋反范围内已有显赫人物与家族成员（notable / clanId，族长与高声望优先）；
 * 5) 兜底：若整个谋反范围内无任何显赫者/族人，才从谋反范围内成年平民中择贤。
 */
export function pickRebelRulerFromScope(world, rebelCities, oldK = null, opts = {}) {
  const cities = (rebelCities || []).filter((c) => c && c.alive);
  if (!cities.length) return null;
  const cityIdSet = new Set(cities.map((c) => c.id));
  const initCityId = opts.initCityId ?? cities[0].id;
  const isEligible = (p) => {
    if (!p || !p.alive) return false;
    if (oldK && p.id === oldK.rulerId) return false;
    if (isKingPerson(world, p)) return false;
    if ((p.age ?? 0) < 16) return false;
    return true;
  };
  const notableScore = (p, roleBonus = 0) => {
    const clan = p.clanId ? world.getClan(p.clanId) : null;
    const chiefBonus = clan && clan.chiefId === p.id ? 25 : 0;
    const clanBonus = p.clanId ? 20 : 0;
    const notBonus = p.notable ? 15 : 0;
    const homeBonus = p.cityId === initCityId ? 12 : 0;
    const attrSum = (p.attr?.zheng ?? 40) * 0.4 + (p.attr?.mei ?? 40) * 0.3 + (p.attr?.wu ?? 40) * 0.2 + (p.attr?.zhi ?? 40) * 0.1;
    return roleBonus + chiefBonus + clanBonus + notBonus + homeBonus + (p.prestige || 0) * 2 + attrSum + (p.age ?? 20) * 0.3;
  };

  // 1) 若明确指定了谋划首领且其本身为健在显赫/职官/族人，尊重密谋首领
  if (opts.actorId != null) {
    const actor = world.getPerson(opts.actorId);
    if (isEligible(actor) && (actor.role === 'lord' || actor.role === 'general' || actor.notable || actor.clanId || cityIdSet.has(actor.cityId))) {
      return actor;
    }
  }

  // 2) 谋反范围内现有城主
  const lords = [];
  const seen = new Set();
  for (const c of cities) {
    const l = c.lordId ? world.getPerson(c.lordId) : null;
    if (isEligible(l) && !seen.has(l.id)) {
      seen.add(l.id);
      lords.push(l);
    }
  }
  if (lords.length) {
    lords.sort((a, b) => {
      const aInit = a.cityId === initCityId ? 1 : 0;
      const bInit = b.cityId === initCityId ? 1 : 0;
      if (bInit !== aInit) return bInit - aInit;
      return (notableScore(b, 80) - notableScore(a, 80)) || (a.id - b.id);
    });
    return lords[0];
  }

  // 3) 谋反范围内现有将军
  const generals = [];
  for (const c of cities) {
    const g = c.generalId ? world.getPerson(c.generalId) : null;
    if (isEligible(g) && !seen.has(g.id)) {
      seen.add(g.id);
      generals.push(g);
    }
  }
  if (generals.length) {
    generals.sort((a, b) => (notableScore(b, 60) - notableScore(a, 60)) || (a.id - b.id));
    return generals[0];
  }

  // 4) 谋反范围内所有已有显赫人物或家族成员
  const elites = [];
  for (const p of world.people) {
    if (!cityIdSet.has(p.cityId) || !isEligible(p) || seen.has(p.id)) continue;
    if (p.notable || p.clanId) {
      seen.add(p.id);
      elites.push(p);
    }
  }
  if (elites.length) {
    elites.sort((a, b) => (notableScore(b, 30) - notableScore(a, 30)) || (a.id - b.id));
    return elites[0];
  }

  // 5) 兜底：仅当谋反范围内全无显赫人物与族人时，才从谋反城池成年平民中择贤
  const locals = [];
  for (const p of world.people) {
    if (!cityIdSet.has(p.cityId) || !isEligible(p)) continue;
    locals.push(p);
  }
  if (!locals.length) return null;
  locals.sort((a, b) => (notableScore(b, 0) - notableScore(a, 0)) || (a.id - b.id));
  return locals[0];
}

/** 一城举旗自立（密谋期满 / 神盒挑唆） */
export function startRebellion(world, city, opts = {}) {
  if (!city || !city.alive) return null;
  const oldK = world.getKingdom(city.kingdomId);
  if (!oldK || !oldK.alive) return null;
  const oldCities = citiesOfKingdom(world, oldK);
  if (oldCities.length <= 1) return null;

  // 先汇总谋反范围（起事主城 + 密谋支持者所在城），以便主城城主空缺时优先从整个谋反范围的已有显赫人物中推举新王
  const rebelCities = [city];
  const rebelCityIds = new Set([city.id]);
  const supporters = Array.isArray(opts.plot?.supporters) ? opts.plot.supporters : [];
  for (const pid of supporters) {
    const supporter = world.getPerson(pid);
    const sc = supporter?.cityId ? world.getCity(supporter.cityId) : null;
    if (!sc || !sc.alive || rebelCityIds.has(sc.id) || sc.kingdomId !== oldK.id || sc.id === oldK.capitalCityId) continue;
    rebelCityIds.add(sc.id);
    rebelCities.push(sc);
  }

  const wasCapital = oldK.capitalCityId === city.id;
  const newStage = oldK.stage === 'empire' ? 'kingdom' : oldK.stage;

  // 预先按原版规则收集响应起义的邻接旧城，纳入谋反范围后再选定新王
  const tempLimitK = { stage: newStage, techs: oldK.techs || [], rulerId: null };
  const remainAfterCore = Math.max(0, oldCities.length - rebelCities.length);
  const estMaxJoin = Math.min(Math.floor(remainAfterCore / 3), Math.max(0, maxCitiesFor(tempLimitK) - rebelCities.length));
  const alignedExtra = [];
  for (let i = 0; i < estMaxJoin; i++) {
    const seenN = new Set();
    const cands = [];
    for (const rc of rebelCities) {
      for (const nid of cityNeighbourIds(world, rc)) {
        if (seenN.has(nid) || rebelCityIds.has(nid)) continue;
        seenN.add(nid);
        const nc = world.getCity(nid);
        if (!nc || !nc.alive || nc.kingdomId !== oldK.id || nc.id === oldK.capitalCityId) continue;
        cands.push(nc);
      }
    }
    if (!cands.length) break;
    const willing = cands.filter(() => world.rng.chance(0.5));
    const pick = world.rng.pick(willing.length ? willing : cands);
    if (!pick) break;
    rebelCityIds.add(pick.id);
    rebelCities.push(pick);
    alignedExtra.push(pick);
  }

  const lord = pickRebelRulerFromScope(world, rebelCities, oldK, {
    actorId: opts.actorId,
    initCityId: city.id,
  });
  if (!lord || !lord.alive || isKingPerson(world, lord)) return null;

  // 若被推举者原任谋反城池中的城主或将军，先卸原职（建国后由 ensureKingdomLeadership 按皇族优先补任）
  for (const rc of rebelCities) {
    if (rc.lordId === lord.id) vacateLordOffice(world, rc, { demote: false });
    if (rc.generalId === lord.id) vacateGeneralOffice(world, rc, { demote: false });
  }
  shiftPersonToCity(world, lord, city);

  const newK = createKingdom(world, { stage: newStage, founderName: lord.name });
  splitInheritTechs(world, newK, oldK);
  newK.capitalCityId = city.id;
  // 叛乱独立：按脱离城市比例拆分旧国国库
  splitTreasuryForSecession(world, oldK, newK, rebelCities.length);
  for (const rc of rebelCities) {
    const rcWasCap = oldK.capitalCityId === rc.id;
    transferCity(world, rc, newK, { cause: rc.id === city.id ? '起义独立' : '响应起义' });
    if (oldK.reign) {
      oldK.reign.citiesLost = (oldK.reign.citiesLost || 0) + 1;
      if (rcWasCap) oldK.reign.capitalLost = true;
    }
  }
  if (!lord.clanId) foundClan(world, lord, city, { silent: true });
  installRuler(world, newK, lord, { forceRoyal: true, newEra: true });
  if (newStage === 'tribe' || newStage === 'city') lord.role = 'king';
  // 原版 DiplomacyHelpers.startRebellion（1:1 复刻）：
  // - 若旧国已有以自己为主攻方的叛乱战，新叛国直接加入该战守方（joinDefenders）；
  // - 否则发起新的 rebellion 战事（不自动拉全盟），仅旧国同盟中对旧主交好（relation >= 0）的盟邦加入攻方平叛！
  let war = null;
  for (const w of warsOf(world, oldK.id)) {
    if (!w.active || w.type !== 'rebellion') continue;
    const mainAtt = w.mainAttackerId ?? w.attackers[0];
    if (mainAtt === oldK.id) { war = w; break; }
  }
  if (war) {
    joinWarDefenders(world, war, newK);
  } else {
    war = declareWar(world, oldK.id, newK.id, 'rebellion', { ignoreTruce: true, silentLog: true });
    if (war) {
      const oldAl = getAllianceOf(world, oldK.id);
      if (oldAl && oldAl.active) {
        for (const allyId of oldAl.members || []) {
          if (allyId === oldK.id || allyId === newK.id) continue;
          const ally = world.getKingdom(allyId);
          if (ally && ally.alive && isOpinionGood(world, ally.id, oldK.id)) {
            joinWarAttackers(world, war, ally);
          }
        }
      }
    }
  }
  if (oldK.reign) {
    oldK.reign.rebellions = (oldK.reign.rebellions || 0) + 1;
    if (wasCapital) oldK.reign.capitalLost = true;
  }
  const joined = rebelCities.length;
  logEvent(world, {
    type: 'rebellion',
    title: opts.coup ? '宫廷政变' : '举旗独立',
    text: opts.coup
      ? `${lord.name}于${city.name}发动政变，另立${newK.name}，与${oldK.name}分庭抗礼。`
      : `${lord.name}据${city.name}自立，建${newK.name}${joined > 1 ? `，邻城${joined - 1}座响应` : ''}，${oldK.name}之乱遂起。`,
    refs: { kingdomId: newK.id, warId: war?.id, cityId: city.id, personId: lord.id, plotId: opts.plot?.id },
    importance: 2,
  });
  world.emit('rebellion', { newKingdomId: newK.id, oldKingdomId: oldK.id, cityId: city.id, extraCities: joined - 1 });
  return { kingdom: newK, war };
}

/** 宫廷政变：都城城主率同族城池另立新朝（神盒/阴谋触发） */
export function stageCoup(world, kingdom, opts = {}) {
  if (!kingdom || !kingdom.alive) return null;
  const capital = world.getCity(kingdom.capitalCityId);
  if (!capital || !capital.alive) return null;
  const cities = citiesOfKingdom(world, kingdom);
  if (cities.length < 2) return null;
  let lord = capital.lordId ? world.getPerson(capital.lordId) : null;
  if (!lord || !lord.alive) {
    lord = chooseLord(world, capital);
    if (lord) assignLord(world, capital, lord, { silent: true });
  }
  if (!lord || lord.role === 'king') return null;
  const newStage = kingdom.stage === 'empire' ? 'kingdom' : kingdom.stage;
  const newK = createKingdom(world, { stage: newStage, founderName: lord.name });
  splitInheritTechs(world, newK, kingdom);
  const targets = [capital];
  if (lord.clanId) {
    for (const c of cities) {
      if (c.id === capital.id) continue;
      const cl = c.lordId ? world.getPerson(c.lordId) : null;
      if (cl && cl.alive && cl.clanId === lord.clanId) targets.push(c);
    }
  }
  if (targets.length >= cities.length) {
    // 至少留一城给旧朝
    targets.splice(targets.length - 1, 1);
  }
  // 政变分裂：按脱离城市比例拆分旧国国库
  splitTreasuryForSecession(world, kingdom, newK, targets.length);
  for (const c of targets) transferCity(world, c, newK, { cause: '政变分裂' });
  newK.capitalCityId = capital.id;
  if (!lord.clanId) foundClan(world, lord, capital, { silent: true });
  installRuler(world, newK, lord, { forceRoyal: true, newEra: true });
  // 原版 City.useInspire：旧朝为主攻、新立政权为主守，不自动拉入同盟
  const war = declareWar(world, kingdom.id, newK.id, 'inspire', { ignoreTruce: true });
  logEvent(world, {
    type: 'rebellion',
    title: '宫廷政变',
    text: `${lord.name}于${capital.name}发动政变，携${targets.length}城另立${newK.name}，${kingdom.name}正统内战爆发。`,
    refs: { kingdomId: newK.id, warId: war?.id, cityId: capital.id, personId: lord.id },
    importance: 3,
  });
  world.emit('rebellion', { newKingdomId: newK.id, oldKingdomId: kingdom.id, cityId: capital.id });
  return { kingdom: newK, war };
}

/** 共主联邦 / 迎还王统：同宗两国和平合并（强国为主，弱国并入） */
export function personalUnion(world, bigId, smallId, opts = {}) {
  const big = world.getKingdom(bigId);
  const small = world.getKingdom(smallId);
  if (!big || !small || !big.alive || !small.alive || big.id === small.id) return false;
  if (!opts.force && !sameRoyalClan(world, big, small)) return false;
  const smallCities = citiesOfKingdom(world, small);
  const lost = smallCities.length;
  for (const c of smallCities) transferCity(world, c, big, { cause: opts.reintegrate ? '迎还王统' : '共主联邦' });
  if (big.reign) big.reign.citiesGained = (big.reign.citiesGained || 0) + lost;
  const smallRuler = small.rulerId ? world.getPerson(small.rulerId) : null;
  if (smallRuler && smallRuler.alive) {
    smallRuler.role = 'citizen';
    smallRuler.notable = true;
  }
  markKingdomEnded(world, small, opts.reintegrate ? '迎还王统' : '共主联邦');
  logEvent(world, {
    type: 'rebellion',
    title: opts.reintegrate ? '迎还王统' : '共主联邦',
    text: opts.reintegrate
      ? `${small.name}开城迎还${big.name}王统，${lost}城重归版图，两国复为一统。`
      : `${big.name}与${small.name}同宗共主，${lost}城和平并入${big.name}，联邦遂成。`,
    refs: { kingdomId: big.id },
    importance: 3,
  });
  world.emit('union', { bigId: big.id, smallId: small.id });
  return true;
}

export {
  makeRoyalClan, STAGE_FLOW, clamp,
  PLAN_PLOT_MONTHS, PLAN_PLOT_DAYS, plotPower, plotAnchorCityIds, plotIconName, plotAccentColor, plotTitle,
  plotProgress, plotMonthsLeft,
};
