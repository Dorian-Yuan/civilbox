// 科技研究：研究速度取决于国家整体人口、经济（国库/商路）、城市繁荣与学堂，自动选择下一项科技
// 分裂/独立时，新国家会回退一部分最先进科技并独立攀升，旧国科技不变但会因人口/经济流失而变慢
import { TECHS, TECH_BY_ID, isTechAvailable, techsUnlockedEffects } from '../data/techs.js';
import { cityBuildingEffects, cityHousingTotal } from './economy.js';
import { activeWonderEffects } from './wonders.js';
import { addPersonPrestige } from './prestige.js';
import { logEvent } from './events.js';
import { clamp } from '../core/util.js';

/** 独立/分裂时新国家保留旧国科技的比例（约七成，最先进的三成回退需重研） */
export const SPLIT_TECH_KEEP = 0.7;
/** 全局科技研究速率倍率（v0.18.0 调整为原基线的 3 倍，最快约 650~700 年研完） */
export const RESEARCH_SPEED_MULTIPLIER = 3;

export function techPointsForKingdom(world, k) {
  const eff = techsUnlockedEffects(k.techs || []);
  const wfx = activeWonderEffects(world, k);
  const ruler = k.rulerId ? world.getPerson(k.rulerId) : null;
  let pop = 0;
  let prosWeighted = 0;
  let schoolFx = 0;
  let routes = 0;
  let n = 0;
  for (const cid of k.cities) {
    const c = world.getCity(cid);
    if (!c || !c.alive) continue;
    const fx = cityBuildingEffects(c);
    const cp = c.pop || 0;
    pop += cp;
    prosWeighted += (c.prosperity ?? 50) * Math.max(1, cp);
    schoolFx += fx.research || 0;
    routes += c.local?.tradeRoutes || 0;
    n++;
  }
  if (!n) return 0;
  const prosperity = prosWeighted / Math.max(1, pop);
  // 繁荣因子：繁荣 0 → 0.7，繁荣 100 → 1.1
  const prosperityFactor = 0.7 + (clamp(prosperity, 0, 100) / 100) * 0.4;
  // 经济因子：国库（上限 +25%）与商路（上限 +20%），基础 0.85
  const econFactor = 0.85 + Math.min(0.25, ((k.treasury || 0) / 6000) * 0.25) + Math.min(0.2, routes * 0.015);
  // 人口因子：按总人口平方根增长；学堂/神庙提供额外研究点
  let base = 0.35 + Math.sqrt(Math.max(1, pop)) * 0.055 + Math.min(1.5, schoolFx * 0.006);
  base *= prosperityFactor * econFactor;
  let mul = 1 + (eff.researchMul || 0) + (wfx.researchMul || 0);
  mul *= 0.9 + (ruler ? ruler.attr.zhi / 260 : 0.12);
  mul *= world.raceLaws?.research ?? 1;
  return base * mul * RESEARCH_SPEED_MULTIPLIER;
}

export function pickNextTech(world, k) {
  const techs = k.techs || [];
  const avail = TECHS.filter((t) => isTechAvailable(t, techs));
  if (!avail.length) return null;
  // 玩家指定优先
  if (k.research?.target) {
    const target = TECH_BY_ID[k.research.target];
    if (target && isTechAvailable(target, techs)) return target;
    k.research.target = null;
  }
  const ruler = k.rulerId ? world.getPerson(k.rulerId) : null;
  const traits = new Set(ruler?.talents || []);
  const branchWeight = {
    agriculture: 1.15 + (traits.has('gardener') ? 0.4 : 0),
    civic: 1.0 + (traits.has('sage') || traits.has('genius') ? 0.3 : 0),
    military: 0.9 + (k.ai?.aggression || 1) * 0.25 + (traits.has('wargod') || traits.has('brave') ? 0.4 : 0),
    trade: 0.95 + (traits.has('sailor') ? 0.5 : 0),
    learning: 1.0 + (traits.has('genius') || traits.has('scholar') ? 0.45 : 0),
  };
  const tierWeight = { 1: 5, 2: 3.4, 3: 2.2, 4: 1.4 };
  // 原版 CultureTechLibrary priority=true：前期民居阶梯科技天然高优；当城邑住房/民居座数吃紧时大幅提权
  let crowded = false;
  for (const cid of k.cities || []) {
    const c = world.getCity(cid);
    if (!c || !c.alive) continue;
    if ((c.pop || 0) >= cityHousingTotal(c, k, world) - 4) { crowded = true; break; }
  }
  const housingPriority = (t) => {
    const isHousingTech = !!(t.effects?.houseTier || t.effects?.housingPerHouse || t.effects?.zoneRangeAdd);
    if (crowded && isHousingTech) return 6.0;
    if (t.effects?.houseTier && t.effects.houseTier <= 4) return 2.2;
    return 1;
  };
  return world.rng.weighted(avail, (t) => (tierWeight[t.tier] || 1) * (branchWeight[t.branch] || 1) * housingPriority(t));
}

export function updateResearch(world) {
  for (const k of world.kingdoms) {
    if (!k.alive) continue;
    if (!k.research) k.research = { current: null, progress: 0, target: null };
    if (!k.research.current) {
      const next = pickNextTech(world, k);
      if (!next) continue;
      k.research.current = next.id;
      k.research.progress = 0;
    }
    const tech = TECH_BY_ID[k.research.current];
    if (!tech) {
      k.research.current = null;
      continue;
    }
    k.research.progress += techPointsForKingdom(world, k);
    if (k.research.progress >= tech.cost) {
      if (!k.techs.includes(tech.id)) k.techs.push(tech.id);
      const rulerP = k.rulerId ? world.getPerson(k.rulerId) : null;
      if (rulerP && rulerP.alive) addPersonPrestige(rulerP, 10 * (tech.tier || 1));
      k.research.current = null;
      k.research.progress = 0;
      logEvent(world, {
        type: 'tech',
        title: '科技',
        text: `${k.name}研成「${tech.name}」——${tech.desc}。`,
        refs: { kingdomId: k.id },
        importance: 1,
      });
      world.emit('tech', { kingdomId: k.id, techId: tech.id });
    }
  }
}

/**
 * 分裂/独立/分封时调用：新国家 B 继承旧国 A 约七成科技（只保留较低阶的部分，
 * 最先进的一部分回退，需要独立重新研究）；A 的科技列表与当前研究进度保持不变，
 * 但因城池/人口/经济流失，A 的研究速度会依公式自然变慢。
 */
export function splitInheritTechs(world, child, parent, opts = {}) {
  if (!child || !parent) return { inherited: [], dropped: [] };
  if (!child.research) child.research = { current: null, progress: 0, target: null };
  const keepRatio = clamp(opts.keep ?? SPLIT_TECH_KEEP, 0, 1);
  const src = (parent.techs || []).filter((id) => TECH_BY_ID[id]);
  if (!src.length) {
    child.techs = [];
    return { inherited: [], dropped: [] };
  }
  const ordered = src.slice().sort((a, b) => {
    const ta = TECH_BY_ID[a].tier;
    const tb = TECH_BY_ID[b].tier;
    if (ta !== tb) return ta - tb;
    return TECH_BY_ID[a].cost - TECH_BY_ID[b].cost;
  });
  let keepCount = Math.min(ordered.length, Math.round(ordered.length * keepRatio));
  if (ordered.length >= 2 && keepCount >= ordered.length) keepCount = ordered.length - 1;
  const kept = ordered.slice(0, keepCount);
  // 保证前置科技完整（裁剪后若前置缺失则一并回退）
  const keepSet = new Set(kept);
  const closed = kept.filter((id) => (TECH_BY_ID[id].req || []).every((r) => keepSet.has(r)));
  const dropped = ordered.filter((id) => !closed.includes(id));
  child.techs = closed.slice();
  child.research = { current: null, progress: 0, target: null };
  if (dropped.length && opts.silent !== true) {
    logEvent(world, {
      type: 'tech',
      title: '学术分立',
      text: `${child.name}自立，承${parent.name}旧学，然${dropped.length}项高深之术散佚，须独立重研。`,
      refs: { kingdomId: child.id },
      importance: 1,
    });
  }
  return { inherited: closed.slice(), dropped };
}

/** 理论最快月研究点：鼎盛 8 城帝国（每城 645 人）、繁荣 100、国库充足、商路畅通、满级学堂/神庙、全部研究加成 */
export function theoreticalMaxMonthlyResearch() {
  const cities = [];
  for (let i = 0; i < 8; i++) cities.push({ alive: true, pop: 645, prosperity: 100, local: { tradeRoutes: 2 }, buildings: [{ type: 'school', level: 2 }, { type: 'temple', level: 2 }] });
  const techIds = TECHS.filter((t) => t.effects.researchMul).map((t) => t.id);
  const k = { cities: cities.map((_, i) => i), techs: techIds, rulerId: 1, treasury: 6000 };
  const world = {
    getCity: (id) => cities[id] || null,
    getPerson: (id) => (id === 1 ? { attr: { zhi: 100 } } : null),
    raceLaws: { research: 1 },
  };
  return techPointsForKingdom(world, k);
}

export function setResearchTarget(world, kingdom, techId) {
  if (!kingdom.research) kingdom.research = { current: null, progress: 0, target: null };
  if (techId && !TECH_BY_ID[techId]) return false;
  if (techId && !isTechAvailable(TECH_BY_ID[techId], kingdom.techs || []) && kingdom.research.current !== techId) return false;
  kingdom.research.target = techId || null;
  // 若尚未开始或玩家指定了不同科技，立即切换当前研究（直接重置为新科技）
  if (techId && kingdom.research.current !== techId) {
    kingdom.research.current = techId;
    kingdom.research.progress = 0;
  }
  return true;
}
