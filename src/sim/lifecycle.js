// 人物生命周期：死亡、归档、移除记录，并触发王位/城主继承
import { removeFromClan } from '../entities/clan.js';
import { handleRulerDeath, handleLordDeath, handleGeneralDeath } from './succession.js';

/** 归档显赫者（供家族谱系与历史查询） */
export function archivePerson(world, p) {
  if (!world.history.persons) world.history.persons = [];
  if (!world.archiveById) world.archiveById = new Map();
  if (world.archiveById.has(p.id)) return;
  if (!p.notable && !p.clanId && !['king', 'lord', 'heir', 'general'].includes(p.role)) return;
  const rec = {
    id: p.id,
    surname: p.surname,
    given: p.given,
    name: p.name,
    gender: p.gender,
    birthYear: p.birthYear,
    deathYear: p.deathYear ?? world.year,
    cause: p.cause || null,
    cityId: p.cityId,
    kingdomId: p.kingdomId,
    clanId: p.clanId || null,
    role: p.role,
    title: p.title || '',
    notable: true,
    attr: { ...p.attr },
    talents: [...(p.talents || [])],
    fatherId: p.fatherId || null,
    motherId: p.motherId || null,
    spouseId: p.spouseId || null,
    children: [...(p.children || [])],
    prestige: p.prestige || 0,
  };
  world.history.persons.push(rec);
  world.archiveById.set(p.id, rec);
}

export function removePersonRecord(world, p) {
  const idx = p.__idx;
  if (idx == null || idx < 0 || idx >= world.people.length || world.people[idx] !== p) {
    const k = world.people.indexOf(p);
    if (k < 0) return;
    const last = world.people[world.people.length - 1];
    world.people[k] = last;
    last.__idx = k;
    world.people.pop();
  } else {
    const last = world.people[world.people.length - 1];
    world.people[idx] = last;
    last.__idx = idx;
    world.people.pop();
  }
  world.personById.delete(p.id);
}

/**
 * 人物死亡统一入口：处理城市人口、家族、归档、以及君主/城主继承
 * cause: 病逝 | 寿终 | 阵亡 | 饥荒 | 被杀 | 逝世
 */
export function killPerson(world, p, cause = '病逝', opts = {}) {
  if (!p || !p.alive) return false;
  p.alive = false;
  p.deathYear = world.year;
  p.cause = cause;
  const city = p.cityId ? world.getCity(p.cityId) : null;
  const kingdom = p.kingdomId ? world.getKingdom(p.kingdomId) : null;
  if (city && city.alive) city.pop = Math.max(0, (city.pop || 1) - 1);
  if (p.clanId) removeFromClan(world, p, { silent: !!opts.silent });
  archivePerson(world, p);
  removePersonRecord(world, p);
  if (!opts.skipSuccession) {
    if (kingdom && kingdom.alive && kingdom.rulerId === p.id) {
      handleRulerDeath(world, kingdom, p, cause);
    }
    if (city && city.alive && city.lordId === p.id) {
      handleLordDeath(world, city, p, cause);
    }
    if (city && city.alive && city.generalId === p.id) {
      handleGeneralDeath(world, city, p, cause);
    }
  }
  world.emit('personDied', p);
  return true;
}

export function lookupPersonAny(world, id) {
  if (!id) return null;
  return world.getPerson(id) || world.archiveById?.get(id) || null;
}
