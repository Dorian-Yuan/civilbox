// 史记查询：编年、国史、城志、家族志、战争、榜单、人口统计
import { STAGE_DEFS } from '../data/stages.js';
import { TITLE_INFO, ANCESTOR_TITLES } from '../data/titles.js';
import { TALENT_BY_ID } from '../data/talents.js';
import { ROLE_NAMES } from '../core/constants.js';
import { kingdomPop } from '../entities/kingdom.js';
import { isTotalWar, getWarAttackers, getWarDefenders } from '../sim/war.js';

export function worldOverview(world) {
  let pop = 0;
  let kingdoms = 0;
  let cities = 0;
  let clans = 0;
  for (const k of world.kingdoms) if (k.alive) kingdoms++;
  for (const c of world.cities) if (c.alive) { cities++; pop += c.pop || 0; }
  for (const cl of world.clans) if (cl.alive) clans++;
  return {
    year: world.year,
    month: world.month,
    pop,
    kingdoms,
    cities,
    clans,
    warsActive: world.wars.filter((w) => w.active).length,
    warsTotal: world.wars.length,
    battles: world.history.battles?.length || 0,
    alliances: world.alliances.filter((a) => a.active).length,
    routes: world.routes.filter((r) => r.active).length,
    notables: world.people.filter((p) => p.alive && p.notable).length,
  };
}

export function chronicle(world, { filter = 'all', limit = 300, yearFrom = null } = {}) {
  let list = world.chronicle;
  if (filter !== 'all') {
    if (filter === 'war') list = list.filter((e) => ['war', 'battle', 'peace', 'rebellion'].includes(e.type));
    else if (filter === 'kingdom') list = list.filter((e) => ['founding', 'stage', 'succession', 'war', 'peace', 'rebellion', 'alliance'].includes(e.type));
    else if (filter === 'clan') list = list.filter((e) => ['clan', 'succession'].includes(e.type));
    else if (filter === 'city') list = list.filter((e) => ['founding', 'famine', 'trade', 'succession'].includes(e.type) && e.refs?.cityId);
    else if (filter === 'culture' || filter === 'stage') list = list.filter((e) => e.type === 'stage');
    else if (filter === 'tech') list = list.filter((e) => e.type === 'tech');
    else if (filter === 'god') list = list.filter((e) => e.type === 'godbox');
    else list = list.filter((e) => e.type === filter);
  }
  if (yearFrom != null) list = list.filter((e) => e.year >= yearFrom);
  const sorted = list.slice().reverse();
  return sorted.slice(0, limit);
}

export function allKingdoms(world, includeDead = true) {
  const list = world.kingdoms.filter((k) => includeDead || k.alive);
  list.sort((a, b) => Number(b.alive) - Number(a.alive) || (b.prestige || 0) - (a.prestige || 0));
  return list;
}

export function allCities(world, includeDead = true) {
  const list = world.cities.filter((c) => includeDead || c.alive);
  list.sort((a, b) => Number(b.alive) - Number(a.alive) || (b.pop || 0) - (a.pop || 0));
  return list;
}

export function allClans(world, includeDead = true) {
  const list = world.clans.filter((c) => includeDead || c.alive);
  list.sort((a, b) => Number(b.alive) - Number(a.alive) || (b.members?.length || 0) - (a.members?.length || 0));
  return list;
}

export function allWars(world) {
  const list = world.wars.slice();
  list.sort((a, b) => Number(b.active) - Number(a.active) || (b.startYear || 0) - (a.startYear || 0));
  return list;
}

export function warSideNames(world, war) {
  const names = (ids) => (ids || []).map((id) => {
    if (id === 0) return '叛军';
    return world.getKingdom(id)?.name || '佚名';
  }).join('、');
  const attIds = war.active
    ? getWarAttackers(world, war)
    : (war.allAttackers?.length ? war.allAttackers : war.attackers);
  if (isTotalWar(war)) {
    const defIds = war.active ? getWarDefenders(world, war) : (war.allDefenders || []);
    const defLabel = defIds.length > 3 ? `天下诸国（${defIds.length}国）` : (names(defIds) || '天下诸国');
    return { attackers: names(attIds), defenders: defLabel };
  }
  const defIds = war.active
    ? getWarDefenders(world, war)
    : (war.allDefenders?.length ? war.allDefenders : war.defenders);
  return { attackers: names(attIds), defenders: names(defIds) };
}

export function warReport(world, war) {
  const w = world;
  const totals = { attackers: { pop: 0, cities: 0, troops: 0 }, defenders: { pop: 0, cities: 0, troops: 0 } };
  if (!war.active && (war.startTotals || war.endTotals)) {
    const base = war.startTotals || war.endTotals;
    return {
      totals: {
        attackers: { ...(base.attackers || { pop: 0, cities: 0, troops: 0 }) },
        defenders: { ...(base.defenders || { pop: 0, cities: 0, troops: 0 }) },
      },
      startTotals: war.startTotals || null,
      endTotals: war.endTotals || null,
      isSnapshot: true,
      names: warSideNames(world, war),
    };
  }
  const sides = {
    attackers: getWarAttackers(w, war),
    defenders: getWarDefenders(w, war),
  };
  for (const side of ['attackers', 'defenders']) {
    for (const id of sides[side]) {
      const k = w.getKingdom(id);
      if (!k || !k.alive) continue;
      for (const cid of k.cities) {
        const c = w.getCity(cid);
        if (c && c.alive) { totals[side].pop += c.pop || 0; totals[side].cities++; }
      }
      for (const a of w.armies) if (a.alive && a.kingdomId === id) totals[side].troops += a.units.length;
    }
  }
  return { totals, startTotals: war.startTotals || null, endTotals: war.endTotals || null, isSnapshot: false, names: warSideNames(world, war) };
}

export function kingdomKings(world, kingdom) {
  return (kingdom.history?.kings || []).slice().reverse();
}

export function kingRecordView(rec) {
  return {
    ...rec,
    eraText: rec.eraBase ? `${rec.eraBase}` : '',
    titleText: rec.title ? `【${rec.title}】` : '',
    titleNote: rec.titleNote || (rec.titleBase ? (ANCESTOR_TITLES[rec.titleBase] || TITLE_INFO[rec.titleBase]?.desc || '') : ''),
  };
}

export function cityLords(world, city) {
  return (city.history?.lords || []).slice().reverse();
}

export function clanChiefs(clan) {
  return (clan.history?.chiefs || []).slice().reverse();
}

// ---------------- 榜单 ----------------

export function rankings(world, kind = 'kingdom', top = 20) {
  if (kind === 'kingdom') {
    const list = world.kingdoms.map((k) => {
      const curPop = k.alive ? kingdomPop(world, k) : 0;
      const showPop = Math.max(curPop, k.history?.peak?.pop || 0);
      return {
        id: k.id,
        name: k.name,
        color: k.color,
        alive: k.alive,
        stage: k.stage,
        score: k.history?.score ?? Math.round((k.prestige || 0) * 8 + (world.year - k.foundedYear) * 2 + curPop * 0.5),
        sub: `${STAGE_DEFS[k.stage]?.name || ''} · ${k.alive ? `${curPop}人` : `峰值${showPop}人`}`,
        refs: { kingdomId: k.id },
      };
    });
    list.sort((a, b) => b.score - a.score);
    return list.slice(0, top);
  }
  if (kind === 'city') {
    const list = world.cities.map((c) => ({
      id: c.id,
      name: c.name,
      color: world.getKingdom(c.kingdomId)?.color || '#888',
      alive: c.alive,
      score: c.history?.score ?? (c.pop || 0),
      sub: `${c.history?.popPeak || c.pop || 0}人 · ${world.getKingdom(c.kingdomId)?.name || ''}`,
      refs: { cityId: c.id },
    }));
    list.sort((a, b) => b.score - a.score);
    return list.slice(0, top);
  }
  const list = world.clans.map((cl) => ({
    id: cl.id,
    name: cl.name,
    color: null,
    alive: cl.alive,
    score: cl.history?.score ?? (cl.members?.length || 0) * 40,
    sub: `${cl.members?.length || 0}人${cl.royal ? ' · 皇族' : ''}`,
    refs: { clanId: cl.id },
  }));
  list.sort((a, b) => b.score - a.score);
  return list.slice(0, top);
}

// ---------------- 谥法通鉴 ----------------

export function posthumousGuide() {
  const groups = {};
  for (const [base, info] of Object.entries(TITLE_INFO)) {
    if (!groups[info.group]) groups[info.group] = [];
    groups[info.group].push({ base, ...info });
  }
  return groups;
}

// ---------------- 显赫者名录 & 人口统计 ----------------

const ROLE_ORDER = { king: 0, lord: 1, heir: 2, general: 3, soldier: 4, citizen: 5 };

export function notables(world, filter = 'all') {
  const list = [];
  for (const p of world.people) {
    if (!p.alive) continue;
    if (!p.notable && !p.clanId && !['king', 'lord', 'heir', 'general'].includes(p.role)) continue;
    if (filter === 'royal' && !['king', 'heir'].includes(p.role)) continue;
    if (filter === 'lord' && p.role !== 'lord') continue;
    if (filter === 'general' && p.role !== 'general') continue;
    if (filter === 'clan' && !p.clanId) continue;
    const kingdom = p.kingdomId ? world.getKingdom(p.kingdomId) : null;
    const city = p.cityId ? world.getCity(p.cityId) : null;
    list.push({
      person: p,
      name: p.name,
      role: p.role,
      roleName: p.customTitle || p.title || ROLE_NAMES[p.role] || '显赫者',
      age: p.age,
      color: kingdom?.color || '#888',
      sub: [city?.name, kingdom?.name, p.clanId ? world.getClan(p.clanId)?.name : null].filter(Boolean).join(' · '),
    });
  }
  list.sort((a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) || (b.person.prestige || 0) - (a.person.prestige || 0) || b.age - a.age);
  return list;
}

export function personDetail(world, personId) {
  const p = world.getPerson(personId) || world.archiveById?.get(personId);
  if (!p) return null;
  const city = p.cityId ? world.getCity(p.cityId) : null;
  const kingdom = p.kingdomId ? world.getKingdom(p.kingdomId) : null;
  const clan = p.clanId ? world.getClan(p.clanId) : null;
  const father = p.fatherId ? (world.getPerson(p.fatherId) || world.archiveById?.get(p.fatherId)) : null;
  const mother = p.motherId ? (world.getPerson(p.motherId) || world.archiveById?.get(p.motherId)) : null;
  const spouse = p.spouseId ? (world.getPerson(p.spouseId) || world.archiveById?.get(p.spouseId)) : null;
  return {
    person: p,
    alive: !!p.alive,
    city,
    kingdom,
    clan,
    father,
    mother,
    spouse,
    children: (p.children || []).map((id) => world.getPerson(id) || world.archiveById?.get(id)).filter(Boolean),
    roleName: p.customTitle || p.title || ROLE_NAMES[p.role] || '',
    talents: (p.talents || []).map((id) => TALENT_BY_ID[id]).filter(Boolean),
  };
}

export function cityPopulationStats(world, cityId) {
  const residents = world.people.filter((p) => p.alive && p.cityId === cityId);
  return populationStats(residents);
}

export function kingdomPopulationStats(world, kingdomId) {
  const residents = world.people.filter((p) => p.alive && p.kingdomId === kingdomId);
  return populationStats(residents);
}

function populationStats(residents) {
  const keys = ['wu', 'zhi', 'zheng', 'mei', 'ye', 'jian'];
  const avg = {};
  for (const k of keys) avg[k] = 0;
  let ageSum = 0;
  const talentCounts = new Map();
  const roleCounts = {};
  for (const p of residents) {
    for (const k of keys) avg[k] += p.attr[k] || 0;
    ageSum += p.age || 0;
    roleCounts[p.role] = (roleCounts[p.role] || 0) + 1;
    for (const t of p.talents || []) talentCounts.set(t, (talentCounts.get(t) || 0) + 1);
  }
  const n = residents.length || 1;
  for (const k of keys) avg[k] = Math.round((avg[k] / n) * 10) / 10;
  const topTalents = [...talentCounts.entries()]
    .map(([id, count]) => ({ id, name: TALENT_BY_ID[id]?.name || id, kind: TALENT_BY_ID[id]?.kind || 'neutral', count, pct: Math.round((count / n) * 1000) / 10 }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
  const notableCount = residents.filter((p) => p.notable || p.clanId || ['king', 'lord', 'heir', 'general'].includes(p.role)).length;
  return {
    count: residents.length,
    avgAge: Math.round((ageSum / n) * 10) / 10,
    avg,
    roleCounts,
    notableCount,
    topTalents,
  };
}

export function clanDetail(world, clanId) {
  const clan = world.getClan(clanId);
  if (!clan) return { clan: world.clans.find((c) => c.id === clanId), members: [] };
  const alive = clan.members.map((id) => world.getPerson(id)).filter(Boolean).map((p) => ({ person: p, alive: true }));
  const archived = (world.history.persons || []).filter((p) => p.clanId === clan.id && !world.personById.has(p.id)).map((p) => ({ person: p, alive: false }));
  const members = [...alive, ...archived];
  members.sort((a, b) => Number(b.alive) - Number(a.alive) || (b.person.age || 0) - (a.person.age || 0));
  return { clan, members, aliveMembers: alive.length, archivedMembers: archived.length };
}

export function tradeRoutesOfKingdom(world, kingdomId) {
  const set = new Set();
  for (const id of world.getKingdom(kingdomId)?.cities || []) set.add(id);
  const routes = world.routes.filter((r) => r.active && (set.has(r.a) || set.has(r.b)));
  return routes.map((r) => {
    const a = world.getCity(r.a);
    const b = world.getCity(r.b);
    const other = a && set.has(a.id) ? b : a;
    return { route: r, a, b, other };
  });
}
