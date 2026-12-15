// 王国日常维护：补齐城主/君主、年号刷新、治世统计
import { citiesOfKingdom } from '../entities/city.js';
import { chooseLord, assignLord, chooseSuccessor, installRuler, trackReignMonth, refreshEra } from './succession.js';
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
    // 各城城主补齐
    for (const city of cities) {
      const lord = city.lordId ? world.getPerson(city.lordId) : null;
      if (!lord || !lord.alive) {
        const c = chooseLord(world, city);
        if (c) assignLord(world, city, c, { silent: true });
      }
    }
    // 君主补齐
    const ruler = k.rulerId ? world.getPerson(k.rulerId) : null;
    if (!ruler || !ruler.alive) {
      const succ = chooseSuccessor(world, k, null);
      if (succ) {
        installRuler(world, k, succ, { forceRoyal: true, newEra: true });
      }
    } else {
      const title = STAGE_DEFS[k.stage]?.rulerTitle;
      if (title) ruler.title = title;
    }
    if (k.reign) trackReignMonth(world, k);
    refreshEra(world, k);
  }
}
