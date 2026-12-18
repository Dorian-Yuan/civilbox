// 模拟主循环：日/月/年推进与系统编排
import { stepBands } from '../controls/creation.js';
import { updateEconomy, updateKingdomEconomy } from './economy.js';
import { updateDemography, updateAging } from './demography.js';
import { updateCityConstruction } from './building_ai.js';
import { updateCityTerritory, updateCityAI, updateCityLoyalty } from './city_ai.js';
import { updateWartimeBorderPush, stepArmyBorderPush } from './border_war.js';
import { updateResearch } from './research.js';
import { updateTrade } from './trade.js';
import { updateDiplomacy } from './diplomacy.js';
import { updatePlots, stepPlotsDaily } from './plots.js';
import { updateArmyAI, stepArmiesDaily } from './armies.js';
import { updateBattles } from './battle.js';
import { updateWars } from './war.js';
import { updateKingdomAI } from './kingdom_ai.js';
import { updateWonders } from './wonders.js';
import { checkStageEvolution } from './stages.js';
import { refreshEra, finalizeReign } from './succession.js';
import { updatePersonPrestige } from './prestige.js';
import { updateClans } from '../entities/clan.js';
import { kingdomPop } from '../entities/kingdom.js';
import { citiesOfKingdom } from '../entities/city.js';
import { logEvent } from './events.js';

export function runDay(world, opts = {}) {
  world.dayIndex++;
  world.day++;
  let newMonth = false;
  let newYear = false;
  if (world.day > 30) {
    world.day = 1;
    world.month++;
    newMonth = true;
    if (world.month > 12) {
      world.month = 1;
      world.year++;
      newYear = true;
    }
  }
  // 日级系统
  stepBands(world, 1);
  stepArmiesDaily(world);
  if (world.dayIndex % 4 === 0 && (world.wars || []).some((w) => w.active)) {
    stepArmyBorderPush(world);
  }
  stepPlotsDaily(world);
  if (!opts.skipBattles) updateBattles(world, opts.battleDt ?? 0.2);
  // 每日复核战争存续（复刻原版 WarManager.update：主攻/主守国覆灭当日即止战，不拖延至月末）
  if ((world.wars || []).some((w) => w.active)) updateWars(world);
  if (newMonth) runMonthly(world);
  if (newYear) runYearly(world);
  world.syncRng();
  return { newMonth, newYear };
}

export function runMonthly(world) {
  updateEconomy(world);
  updateKingdomEconomy(world);
  updateDemography(world);
  updateClans(world);
  for (const city of world.cities.slice()) {
    if (city.alive) updateCityConstruction(world, city);
  }
  updateWonders(world);
  updateCityTerritory(world);
  updateWartimeBorderPush(world);
  updateCityLoyalty(world);
  updateCityAI(world);
  updateResearch(world);
  updateTrade(world);
  updateKingdomAI(world);
  updateDiplomacy(world);
  updateArmyAI(world);
  updatePlots(world);
  updateWars(world);
  checkStageEvolution(world);
  updatePersonPrestige(world);
  for (const k of world.kingdoms) {
    if (k.alive) refreshEra(world, k);
  }
  world.emit('month', { year: world.year, month: world.month });
}

export function runYearly(world) {
  updateAging(world);
  recordYearlyHistory(world);
  for (const k of world.kingdoms) {
    if (k.alive) refreshEra(world, k);
  }
  world.emit('year', { year: world.year });
}

export function recordYearlyHistory(world) {
  for (const city of world.cities) {
    if (!city.alive) continue;
    if (!city.history) city.history = {};
    city.history.popPeak = Math.max(city.history.popPeak || 0, city.pop || 0);
    city.history.tilePeak = Math.max(city.history.tilePeak || 0, city.tiles.length);
  }
  for (const k of world.kingdoms) {
    if (!k.alive) continue;
    if (!k.history) k.history = {};
    const pop = kingdomPop(world, k);
    const cities = citiesOfKingdom(world, k).length;
    let area = 0;
    for (const cid of k.cities) {
      const c = world.getCity(cid);
      if (c && c.alive) area += c.tiles.length;
    }
    if (!k.history.peak) k.history.peak = { pop: 0, cities: 0, area: 0, prestige: 0, year: world.year };
    const peak = k.history.peak;
    if (pop > peak.pop) { peak.pop = pop; peak.year = world.year; }
    peak.cities = Math.max(peak.cities, cities);
    peak.area = Math.max(peak.area, area);
    peak.prestige = Math.max(peak.prestige, k.prestige || 0);
    // 荣耀记录
    const glories = k.history.glory || (k.history.glory = []);
    const addGlory = (title) => {
      if (!glories.some((g) => g.title === title)) {
        glories.push({ title, year: world.year });
        logEvent(world, {
          type: 'stage',
          title: '国运昌隆',
          text: `${k.name}${title === '帝国' ? '称帝建制，跻身帝国之列' : title === '鼎盛王国' ? '人口繁盛、城池众多，号为鼎盛王国' : '威名远播，已具至高王国之象'}。`,
          refs: { kingdomId: k.id },
          importance: 2,
        });
      }
    };
    if (k.stage === 'empire') addGlory('帝国');
    if (pop >= 1200 && cities >= 4) addGlory('鼎盛王国');
    if ((k.prestige || 0) >= 85 && pop >= 1500) addGlory('至高王国');
    // 历史评分快照（供榜单）
    k.history.score = Math.round(pop * 0.6 + cities * 80 + (k.techs?.length || 0) * 25 + area * 2 + (world.year - k.foundedYear) * 3 + (k.prestige || 0) * 8);
  }
  for (const city of world.cities) {
    const k = world.getKingdom(city.kingdomId);
    city.history.score = Math.round((city.history.popPeak || 0) * 1.2 + (city.history.tilePeak || 0) * 3 + (world.year - city.foundedYear) * 2 + (city.prosperity || 0) * 2);
  }
  for (const clan of world.clans) {
    if (!clan.alive) continue;
    clan.history.score = Math.round(clan.members.length * 40 + (world.year - clan.foundedYear) * 3 + (clan.royal ? 150 : 0) + (clan.history.deaths || 0) * 5);
  }
}

/** 推进若干天（整数天），返回实际推进天数 */
export function advanceDays(world, days, opts = {}) {
  const n = Math.max(0, Math.floor(days));
  for (let i = 0; i < n; i++) runDay(world, opts);
  return n;
}

/** 给 UI/测试用：推进若干年（按日循环） */
export function simulateYears(world, years) {
  return advanceDays(world, Math.round(years * 360));
}
