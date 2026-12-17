// 家族（氏族/家族）：姓氏、成员、族长、皇族、历史
import { genClanName } from '../data/naming.js';
import { logEvent } from '../sim/events.js';
import { clamp } from '../core/util.js';

// 参考 WorldBox 原版 Clan：基础上限 10 人，家族每升 1 级上限 +2/+2/+2/+4（最高 5 级共 20 人）
export const CLAN_BASE_MAX_MEMBERS = 10;
export const CLAN_MAX_LEVEL = 5;
export const CLAN_MONTHS_PER_LEVEL = 300;
const CLAN_LEVEL_MEMBER_BONUS = [0, 2, 4, 6, 10];

export function getClanLevel(clan) {
  return clamp(Math.floor(clan?.level || 1), 1, CLAN_MAX_LEVEL);
}

export function getClanMaxMembers(clan) {
  return CLAN_BASE_MAX_MEMBERS + (CLAN_LEVEL_MEMBER_BONUS[getClanLevel(clan) - 1] || 0);
}

export function updateClans(world) {
  for (const clan of world.clans) {
    if (!clan.alive) continue;
    if (!clan.level) clan.level = 1;
    if (clan.experience == null) clan.experience = 0;
    const lvl = getClanLevel(clan);
    if (lvl >= CLAN_MAX_LEVEL) { clan.level = CLAN_MAX_LEVEL; continue; }
    clan.experience++;
    if (clan.experience >= CLAN_MONTHS_PER_LEVEL * lvl) {
      clan.experience = 0;
      clan.level = lvl + 1;
      logEvent(world, {
        type: 'clan',
        title: '家族兴旺',
        text: `${clan.name}门庭日盛，晋为第${clan.level}等家族（族员上限${getClanMaxMembers(clan)}人）。`,
        refs: { clanId: clan.id },
        importance: 1,
      });
    }
  }
}

export function foundClan(world, founder, city, opts = {}) {
  if (!founder) return null;
  if (founder.clanId) return world.getClan(founder.clanId);
  const originCity = city ? city.name : (opts.originCityName || '');
  const name = genClanName(world.rng, founder.surname, originCity, (n) => world.isNameUsed('clan', n));
  world.addName('clan', name);
  const id = world.nextId('clan');
  const clan = {
    id,
    name,
    surname: founder.surname,
    originCityId: city ? city.id : null,
    originCityName: originCity,
    founderId: founder.id,
    founderName: founder.name,
    chiefId: founder.id,
    members: [founder.id],
    royal: false,
    level: 1,
    experience: 0,
    foundedYear: world.year,
    alive: true,
    endedYear: null,
    color: opts.color || null,
    history: {
      chiefs: [{ personId: founder.id, name: founder.name, fromYear: world.year, toYear: null }],
      royalPeriods: [],
      deaths: 0,
      peakMembers: 1,
      foundedYear: world.year,
    },
  };
  world.clans.push(clan);
  world.clanById.set(id, clan);
  founder.clanId = id;
  founder.notable = true;
  founder.prestige = Math.max(0, Math.round((founder.prestige || 0) + 20));
  // 参考原版家族建立：族长同姓子嗣随父/母入族，形成血缘家族
  let kin = 0;
  for (const p of world.people) {
    if (clan.members.length >= getClanMaxMembers(clan)) break;
    if (kin >= 12) break;
    if (!p.alive || p.clanId || p.id === founder.id) continue;
    if (p.surname !== founder.surname) continue;
    if ((p.fatherId && p.fatherId === founder.id) || (p.motherId && p.motherId === founder.id)) {
      if (addToClan(world, clan, p, { silent: true })) kin++;
    }
  }
  if (!opts.silent) {
    logEvent(world, {
      type: 'clan',
      title: '家族肇始',
      text: `${founder.name}于${originCity || '荒野'}立${name}。`,
      refs: { clanId: id, personId: founder.id, cityId: city?.id, kingdomId: founder.kingdomId || 0 },
      importance: 1,
    });
  }
  return clan;
}

export function addToClan(world, clan, person, opts = {}) {
  if (!clan || !person || !clan.alive) return false;
  if (person.clanId === clan.id) return true;
  // 参考原版 addUnit：家族人数达到上限后不再接纳新成员（君主入皇族等可用 force 例外）
  if (!opts.force && clan.members.length >= getClanMaxMembers(clan)) return false;
  if (person.clanId) removeFromClan(world, person, { silent: true });
  person.clanId = clan.id;
  person.notable = true;
  // 族中人物皆为同姓：入族后随族姓，保留其名
  if (clan.surname && person.surname !== clan.surname) {
    person.surname = clan.surname;
    if (person.given) person.name = `${clan.surname}${person.given}`;
  }
  if (!clan.members.includes(person.id)) clan.members.push(person.id);
  clan.history.peakMembers = Math.max(clan.history.peakMembers, clan.members.length);
  return true;
}

export function removeFromClan(world, person, opts = {}) {
  if (!person?.clanId) return;
  const clan = world.getClan(person.clanId);
  person.clanId = null;
  if (!clan) return;
  const idx = clan.members.indexOf(person.id);
  if (idx >= 0) clan.members.splice(idx, 1);
  if (!opts.silent) clan.history.deaths++;
  if (clan.chiefId === person.id && !opts.keepChief) {
    const newChief = pickClanChief(world, clan);
    clan.chiefId = newChief ? newChief.id : null;
    const rec = clan.history.chiefs.find((c) => c.personId === person.id && c.toYear == null);
    if (rec) rec.toYear = world.year;
    if (newChief) {
      clan.history.chiefs.push({ personId: newChief.id, name: newChief.name, fromYear: world.year, toYear: null });
      newChief.role = newChief.role === 'king' || newChief.role === 'lord' ? newChief.role : newChief.role;
    }
  }
  if (clan.members.length === 0 && clan.alive) {
    clan.alive = false;
    clan.endedYear = world.year;
    for (const rp of clan.history.royalPeriods) if (rp.toYear == null) rp.toYear = world.year;
    if (!opts.silent) {
      logEvent(world, {
        type: 'clan',
        title: '家族绝嗣',
        text: `${clan.name}至此绝嗣，门庭凋零。`,
        refs: { clanId: clan.id },
        importance: 1,
      });
    }
  }
}

export function pickClanChief(world, clan) {
  const alive = clan.members.map((id) => world.getPerson(id)).filter((p) => p && p.alive);
  if (!alive.length) return null;
  const law = clan.successionLaw || 'eldest';
  const score = (p) => {
    const base = (p.role === 'king' ? 60 : p.role === 'lord' ? 30 : 0);
    if (law === 'wise') return base + p.attr.zhi * 0.7 + p.attr.zheng * 0.6 + p.attr.mei * 0.2;
    if (law === 'brave') return base + p.attr.wu * 0.8 + p.attr.jian * 0.4 + p.attr.ye * 0.2;
    if (law === 'able') return base + (p.attr.zhi + p.attr.zheng + p.attr.mei + p.attr.wu) * 0.45;
    return base + (p.age || 0) * 1.5 + (p.attr.zheng + p.attr.mei) * 0.4;
  };
  alive.sort((a, b) => {
    const sa = score(a);
    const sb = score(b);
    return sb - sa;
  });
  return alive[0];
}

export function clanAliveMembers(world, clan) {
  return clan.members.map((id) => world.getPerson(id)).filter((p) => p && p.alive);
}

export function makeRoyalClan(world, clan, kingdom, opts = {}) {
  if (!clan || !kingdom) return;
  const prev = kingdom.royalClanId ? world.getClan(kingdom.royalClanId) : null;
  if (prev && prev.id !== clan.id) {
    prev.royal = false;
    for (const rp of prev.history.royalPeriods) if (rp.kingdomId === kingdom.id && rp.toYear == null) rp.toYear = world.year;
  }
  kingdom.royalClanId = clan.id;
  if (!clan.royal) {
    clan.royal = true;
    const existing = clan.history.royalPeriods.find((r) => r.kingdomId === kingdom.id && r.toYear == null);
    if (!existing) clan.history.royalPeriods.push({ kingdomId: kingdom.id, kingdomName: kingdom.name, fromYear: world.year, toYear: null });
    if (!opts.silent) {
      logEvent(world, {
        type: 'clan',
        title: '皇族确立',
        text: `${clan.name}成为${kingdom.name}的皇族。`,
        refs: { clanId: clan.id, kingdomId: kingdom.id },
        importance: 1,
      });
    }
  }
}

export function clanLabel(clan) {
  if (!clan) return '';
  return clan.name;
}
