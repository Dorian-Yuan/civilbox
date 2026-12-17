// 个人声望（p.prestige）：君主/城主/将军/王储/族长的月度积累与功绩结算
import { STAGE_FLOW } from '../data/stages.js';

export function addPersonPrestige(person, delta) {
  if (!person || !Number.isFinite(delta) || delta === 0) return 0;
  const next = Math.max(0, Math.round((person.prestige || 0) + delta));
  person.prestige = next;
  return next;
}

/**
 * 月度个人声望积累：
 * - 君主：依文明阶段、国威、治世稳定与魅力/政务按月累积（重灾/动荡时减半）
 * - 城主：依治下城市繁荣与人口按月累积
 * - 将军：在任按月累积，带兵出征时翻倍
 * - 王储/族长：隔月小幅累积
 */
export function updatePersonPrestige(world) {
  const rewarded = new Set();
  for (const k of world.kingdoms || []) {
    if (!k.alive) continue;
    const stageIdx = Math.max(0, STAGE_FLOW.indexOf(k.stage));
    const king = k.rulerId ? world.getPerson(k.rulerId) : null;
    if (king && king.alive) {
      let gain = 1 + stageIdx + Math.floor((k.prestige || 0) / 35);
      if ((king.attr?.mei || 0) + (king.attr?.zheng || 0) >= 120) gain += 1;
      const cap = world.getCity(k.capitalCityId);
      if ((k.stability ?? 60) < 35 || (cap && cap.foodShortage > 0)) {
        gain = Math.max(0, Math.floor(gain * 0.5));
      }
      if (gain > 0) addPersonPrestige(king, gain);
      rewarded.add(king.id);
    }
    const heir = k.heirId ? world.getPerson(k.heirId) : null;
    if (heir && heir.alive && !rewarded.has(heir.id) && (world.month % 2 === 1)) {
      addPersonPrestige(heir, 1 + (stageIdx >= 2 ? 1 : 0));
      rewarded.add(heir.id);
    }
  }

  for (const city of world.cities || []) {
    if (!city.alive) continue;
    const lord = city.lordId ? world.getPerson(city.lordId) : null;
    if (lord && lord.alive && !rewarded.has(lord.id)) {
      let gain = 1 + ((city.prosperity || 0) >= 60 ? 1 : 0) + Math.floor((city.pop || 0) / 80);
      if (city.foodShortage > 0) gain = Math.max(0, gain - 1);
      if (gain > 0) addPersonPrestige(lord, gain);
      rewarded.add(lord.id);
    }
    const gen = city.generalId ? world.getPerson(city.generalId) : null;
    if (gen && gen.alive && !rewarded.has(gen.id)) {
      const onCampaign = !!(gen.armyId && world.getArmy(gen.armyId)?.kind === 'field');
      addPersonPrestige(gen, onCampaign ? 2 : 1);
      rewarded.add(gen.id);
    }
  }

  if (world.month % 2 === 0) {
    for (const clan of world.clans || []) {
      if (!clan.alive || !clan.chiefId || rewarded.has(clan.chiefId)) continue;
      const chief = world.getPerson(clan.chiefId);
      if (chief && chief.alive) {
        addPersonPrestige(chief, Math.max(1, Math.floor((clan.level || 1) / 2)));
        rewarded.add(chief.id);
      }
    }
  }
}
