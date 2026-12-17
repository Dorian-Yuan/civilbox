// 文明阶段演进检查（部落 → 城邦 → 王国 → 帝国）
import { STAGE_DEFS } from '../data/stages.js';
import { setKingdomStage, kingdomPop } from '../entities/kingdom.js';
import { onKingdomStageReached } from './succession.js';
import { addPersonPrestige } from './prestige.js';
import { logEvent } from './events.js';

export function kingdomStageMetrics(world, k) {
  let pop = 0;
  let buildings = 0;
  const aliveCities = [];
  for (const cid of k.cities) {
    const c = world.getCity(cid);
    if (!c || !c.alive) continue;
    aliveCities.push(c);
    pop += c.pop || 0;
    buildings += c.buildings.length;
  }
  return {
    pop,
    cities: aliveCities.length,
    buildings,
    techs: (k.techs || []).length,
    ageYears: world.year - k.foundedYear,
    prestige: k.prestige || 0,
  };
}

export function checkStageEvolution(world) {
  for (const k of world.kingdoms) {
    if (!k.alive) continue;
    const def = STAGE_DEFS[k.stage];
    const next = def?.evolveTo;
    if (!next) continue;
    const req = def.requirements;
    if (!req) continue;
    const m = kingdomStageMetrics(world, k);
    if (
      m.pop >= req.pop &&
      m.cities >= req.cities &&
      m.techs >= req.techs &&
      m.ageYears >= req.ageYears &&
      m.prestige >= req.prestige &&
      m.buildings >= req.buildings
    ) {
      const old = k.stage;
      setKingdomStage(world, k, next, { silent: true });
      const rulerP = k.rulerId ? world.getPerson(k.rulerId) : null;
      if (rulerP && rulerP.alive) {
        addPersonPrestige(rulerP, next === 'empire' ? 100 : next === 'kingdom' ? 60 : 30);
      }
      if (next === 'kingdom' || next === 'empire') {
        onKingdomStageReached(world, k);
        if (next === 'empire') {
          logEvent(world, {
            type: 'stage',
            title: '帝国建立',
            text: `${k.name}疆域辽阔、威加海内，${k.rulerId ? world.getPerson(k.rulerId)?.name || '' : ''}称帝，改元${k.eraBase}元年。`,
            refs: { kingdomId: k.id },
            importance: 3,
          });
        }
      } else {
        logEvent(world, {
          type: 'stage',
          title: '文明演进',
          text: `${k.name}由${STAGE_DEFS[old].name}迈入${STAGE_DEFS[next].name}${k.rulerId && world.getPerson(k.rulerId) ? '，' + world.getPerson(k.rulerId).name + '受推为主' : ''}。`,
          refs: { kingdomId: k.id },
          importance: 2,
        });
      }
    }
  }
}
