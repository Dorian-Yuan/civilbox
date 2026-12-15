// 科技研究：按国力/学堂/君主智谋积累研究点，自动选择下一项科技（玩家可通过神盒指定目标科技）
import { TECHS, TECH_BY_ID, isTechAvailable, techsUnlockedEffects } from '../data/techs.js';
import { cityBuildingEffects } from './economy.js';
import { logEvent } from './events.js';

export function techPointsForKingdom(world, k) {
  const eff = techsUnlockedEffects(k.techs || []);
  const ruler = k.rulerId ? world.getPerson(k.rulerId) : null;
  let base = 0;
  for (const cid of k.cities) {
    const c = world.getCity(cid);
    if (!c || !c.alive) continue;
    const fx = cityBuildingEffects(c);
    base += 1.2 + (c.pop || 0) * 0.002 + fx.research * 0.25;
  }
  let mul = 1 + (eff.researchMul || 0);
  mul *= 0.9 + (ruler ? ruler.attr.zhi / 260 : 0.12);
  mul *= world.raceLaws?.research ?? 1;
  return base * mul;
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
  return world.rng.weighted(avail, (t) => (tierWeight[t.tier] || 1) * (branchWeight[t.branch] || 1));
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

export function setResearchTarget(world, kingdom, techId) {
  if (!kingdom.research) kingdom.research = { current: null, progress: 0, target: null };
  if (techId && !TECH_BY_ID[techId]) return false;
  if (techId && !isTechAvailable(TECH_BY_ID[techId], kingdom.techs || []) && kingdom.research.current !== techId) return false;
  kingdom.research.target = techId || null;
  // 若尚未开始或玩家指定了不同科技，立即切换当前研究（保留进度按比例？直接重置为新科技）
  if (techId && kingdom.research.current !== techId) {
    kingdom.research.current = techId;
    kingdom.research.progress = 0;
  }
  return true;
}
