// 王国日常维护：补齐君主/城主/将军、年号刷新、治世统计
import { citiesOfKingdom } from '../entities/city.js';
import { crownKing } from '../entities/kingdom.js';
import { chooseSuccessor, installRuler, trackReignMonth, refreshEra, ensureKingdomLeadership } from './succession.js';
import { STAGE_DEFS } from '../data/stages.js';

export function updateKingdomAI(world) {
  for (const k of world.kingdoms) {
    if (!k.alive) continue;
    const cities = citiesOfKingdom(world, k);
    if (!cities.length) continue;
    // 都城有效化
    if (!k.capitalCityId || !world.getCity(k.capitalCityId)?.alive) {
      k.capitalCityId = cities[0].id;
    }
    // 君主补齐
    const ruler = k.rulerId ? world.getPerson(k.rulerId) : null;
    if (!ruler || !ruler.alive) {
      const succ = chooseSuccessor(world, k, null);
      if (succ) installRuler(world, k, succ, { forceRoyal: true, newEra: true });
    } else {
      const title = STAGE_DEFS[k.stage]?.rulerTitle;
      if (title) ruler.title = title;
      // 旧存档兼容：部落/城邦阶段或无皇族的国家补立皇族，并卸去君主兼任的城主/将军
      if (!k.royalClanId) crownKing(world, k, ruler, { forceRoyal: true });
    }
    // 各城城主/将军补齐（皇族优先；每城满 100 人设一将；君主-城主-将军互斥）
    ensureKingdomLeadership(world, k);
    if (k.reign) trackReignMonth(world, k);
    refreshEra(world, k);
  }
}
