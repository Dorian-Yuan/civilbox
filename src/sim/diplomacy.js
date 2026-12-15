// 外交：关系变化、宣战决策、同盟、通商、王室联姻、宗藩
import { genAllianceName } from '../data/naming.js';
import { STAGE_DEFS } from '../data/stages.js';
import { pairKey, clamp } from '../core/util.js';
import { addRelation, getRelation, setRelation, getAllianceOf } from '../entities/kingdom.js';
import { declareWar, isAtWar, warsOf, hasTruce } from './war.js';
import { setTradeAgreement, hasTradeAgreement } from './trade.js';
import { logEvent } from './events.js';

export function militaryStrength(world, k) {
  let s = 0;
  for (const cid of k.cities) {
    const c = world.getCity(cid);
    if (!c || !c.alive) continue;
    s += (c.pop || 0) * 0.035 + ((c.local?.armyCap || 0) * 0.5) + (c.local?.defense || 0) * 6;
  }
  for (const a of world.armies) {
    if (a.alive && a.kingdomId === k.id) s += a.units.length * 0.8;
  }
  s *= 1 + (world.getKingdom(k.id)?.techs || []).length * 0.03;
  return s;
}

function maxWars(k) {
  return { tribe: 1, city: 1, kingdom: 2, empire: 3 }[k.stage] || 1;
}

function kingdomAdjacency(world) {
  const map = world.map;
  const w = map.width;
  const h = map.height;
  const pairs = new Map();
  const owner = map.owner;
  const kidOfCity = (cid) => world.getCity(cid)?.kingdomId;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (owner[i] === -1) continue;
      const ka = kidOfCity(owner[i]);
      if (!ka) continue;
      if (x + 1 < w && owner[i + 1] !== -1) {
        const kb = kidOfCity(owner[i + 1]);
        if (kb && kb !== ka) {
          const key = pairKey(ka, kb);
          pairs.set(key, (pairs.get(key) || 0) + 1);
        }
      }
      if (y + 1 < h && owner[i + w] !== -1) {
        const kb = kidOfCity(owner[i + w]);
        if (kb && kb !== ka) {
          const key = pairKey(ka, kb);
          pairs.set(key, (pairs.get(key) || 0) + 1);
        }
      }
    }
  }
  return pairs;
}

export function royalClanMembers(world, k) {
  const clan = k.royalClanId ? world.getClan(k.royalClanId) : null;
  if (!clan || !clan.alive) return [];
  return clan.members.map((id) => world.getPerson(id)).filter((p) => p && p.alive);
}

export function formAlliance(world, kA, kB, opts = {}) {
  if (!kA || !kB || kA.id === kB.id) return null;
  if (getAllianceOf(world, kA.id) || getAllianceOf(world, kB.id)) return null;
  const nameA = opts.useCapital && kA.capitalCityId && world.rng.chance(0.5) ? (world.getCity(kA.capitalCityId)?.name || kA.name) : kA.name;
  const nameB = opts.useCapital && kB.capitalCityId && world.rng.chance(0.5) ? (world.getCity(kB.capitalCityId)?.name || kB.name) : kB.name;
  let name = genAllianceName(world.rng, [nameA, nameB], (n) => world.isNameUsed('alliance', n));
  world.addName('alliance', name);
  const alliance = {
    id: world.nextId('alliance'),
    name,
    members: [kA.id, kB.id],
    sacred: !!opts.sacred,
    foundedYear: world.year,
    active: true,
    endedYear: null,
  };
  world.alliances.push(alliance);
  world.allianceById.set(alliance.id, alliance);
  addRelation(world, kA.id, kB.id, 15);
  logEvent(world, {
    type: 'alliance',
    title: opts.sacred ? '神圣同盟' : '缔结同盟',
    text: `${kA.name}与${kB.name}${opts.sacred ? '歃血为盟，结为神圣同盟' : '会盟而誓，结为同盟'}，号「${name}」。`,
    refs: { kingdomId: kA.id, allianceId: alliance.id },
    importance: 2,
  });
  world.emit('alliance', alliance);
  return alliance;
}

export function joinAlliance(world, alliance, kingdom) {
  if (!alliance || !alliance.active || !kingdom || !kingdom.alive) return false;
  if (alliance.members.includes(kingdom.id)) return true;
  // 退出旧盟
  const old = getAllianceOf(world, kingdom.id);
  if (old && old.id !== alliance.id) {
    old.members = old.members.filter((id) => id !== kingdom.id);
    if (old.members.length < 2) old.active = false;
  }
  alliance.members.push(kingdom.id);
  for (const m of alliance.members) addRelation(world, m, kingdom.id, 12);
  world.emit('alliance', alliance);
  return true;
}

export function dissolveAlliance(world, alliance) {
  if (!alliance || !alliance.active) return;
  alliance.active = false;
  alliance.endedYear = world.year;
}

function tryRoyalMarriage(world, kA, kB) {
  const clanA = kA.royalClanId ? world.getClan(kA.royalClanId) : null;
  const clanB = kB.royalClanId ? world.getClan(kB.royalClanId) : null;
  if (!clanA || !clanB) return false;
  for (const m of world.marriages || []) {
    if ((m.a === kA.id && m.b === kB.id) || (m.a === kB.id && m.b === kA.id)) return false;
  }
  const free = (clan, gender) => clan.members
    .map((id) => world.getPerson(id))
    .filter((p) => p && p.alive && !p.spouseId && p.gender === gender && p.age >= 16 && p.age <= 36);
  const malesA = free(clanA, 'm');
  const femalesA = free(clanA, 'f');
  const malesB = free(clanB, 'm');
  const femalesB = free(clanB, 'f');
  let pa = null;
  let pb = null;
  if (malesA.length && femalesB.length) { pa = world.rng.pick(malesA); pb = world.rng.pick(femalesB); }
  else if (femalesA.length && malesB.length) { pa = world.rng.pick(malesB); pb = world.rng.pick(femalesA); }
  if (!pa || !pb) return false;
  pa.spouseId = pb.id;
  pb.spouseId = pa.id;
  world.marriages.push({ a: kA.id, b: kB.id, personA: pa.id, personB: pb.id, year: world.year });
  addRelation(world, kA.id, kB.id, 22);
  logEvent(world, {
    type: 'alliance',
    title: '王室联姻',
    text: `${kA.name}${pa.name}与${kB.name}${pb.name}结为连理，两国自此交好。`,
    refs: { kingdomId: kA.id, personId: pa.id },
    importance: 2,
  });
  return true;
}

export function setVassal(world, vassalId, suzerainId, opts = {}) {
  if (!world.vassals) world.vassals = {};
  const v = world.getKingdom(vassalId);
  const s = world.getKingdom(suzerainId);
  if (!v || !s || v.id === s.id || !v.alive || !s.alive) return false;
  world.vassals[vassalId] = { suzerainId, sinceYear: world.year };
  addRelation(world, vassalId, suzerainId, 25);
  logEvent(world, {
    type: 'alliance',
    title: '宗藩之盟',
    text: `${v.name}奉${s.name}为宗主，称藩纳贡，永结宗藩。`,
    refs: { kingdomId: v.id, suzerainId: s.id },
    importance: 2,
  });
  return true;
}

export function releaseVassal(world, vassalId) {
  if (world.vassals?.[vassalId]) {
    const v = world.getKingdom(vassalId);
    const s = world.getKingdom(world.vassals[vassalId].suzerainId);
    delete world.vassals[vassalId];
    if (v && s) {
      logEvent(world, {
        type: 'alliance',
        title: '藩属脱藩',
        text: `${v.name}脱离${s.name}藩属，自立门户。`,
        refs: { kingdomId: v.id },
        importance: 1,
      });
    }
  }
  return true;
}

/** 月度外交推进 */
export function updateDiplomacy(world) {
  const adjacency = kingdomAdjacency(world);
  // 外交关系覆盖所有在场国家（远交近攻都可能发生；是否接壤/可达由宣战条件另行判定）
  const contact = new Set(adjacency.keys());
  {
    const aliveKs = world.kingdoms.filter((k) => k.alive);
    for (let i = 0; i < aliveKs.length; i++) {
      for (let j = i + 1; j < aliveKs.length; j++) {
        contact.add(pairKey(aliveKs[i].id, aliveKs[j].id));
      }
    }
  }
  // 确保接触国家关系有初值
  for (const key of contact) {
    if (world.relations[key] == null) {
      const [a, b] = key.split('|').map(Number);
      const ka = world.getKingdom(a);
      const kb = world.getKingdom(b);
      const dip = ((ka?.ai?.diplomacy || 1) + (kb?.ai?.diplomacy || 1)) * 2.5;
      const agg = ((ka?.ai?.aggression || 1) + (kb?.ai?.aggression || 1)) * 2;
      world.relations[key] = Math.round(clamp(world.rng.range(-8, 30) + dip - agg, -60, 60));
    }
  }
  const aggrLaw = world.raceLaws?.aggression ?? 1;
  const keys = Object.keys(world.relations);
  for (const key of keys) {
    let v = world.relations[key];
    const [a, b] = key.split('|').map(Number);
    const ka = world.getKingdom(a);
    const kb = world.getKingdom(b);
    if (!ka || !kb || !ka.alive || !kb.alive) continue;
    const atWarPair = world.wars.some((w) => w.active && ((w.attackers.includes(a) && w.defenders.includes(b)) || (w.attackers.includes(b) && w.defenders.includes(a))));
    if (!atWarPair) {
      // 和平岁月自然缓和旧怨
      v += (0 - v) * 0.01;
      const truceEnd = world.truces?.[key] ?? -1;
      if (truceEnd > world.dayIndex) v += 0.35;
      else if (adjacency.has(key)) {
        v -= 0.14 * aggrLaw * ((ka.ai?.aggression || 1) + (kb.ai?.aggression || 1)) * 0.5;
      } else if (contact.has(key)) {
        // 相距不远的邻邦即使尚未接壤也逐步积怨
        v -= 0.06 * aggrLaw * ((ka.ai?.aggression || 1) + (kb.ai?.aggression || 1)) * 0.5;
      }
    }
    if (hasTradeAgreement(world, a, b)) v += 0.45;
    if (getAllianceOf(world, a) && getAllianceOf(world, a)?.id === getAllianceOf(world, b)?.id) v += 0.5;
    if (world.vassals?.[a]?.suzerainId === b || world.vassals?.[b]?.suzerainId === a) v += 0.35;
    if ((world.marriages || []).some((m) => (m.a === a && m.b === b) || (m.a === b && m.b === a))) v += 0.18;
    world.relations[key] = clamp(v, -100, 100);
  }

  const kingdoms = world.kingdoms.filter((k) => k.alive);
  const order = kingdoms.slice();
  world.rng.shuffle(order);
  for (const k of order) {
    if (!k.alive) continue;
    const myWars = warsOf(world, k.id);
    const myStrength = militaryStrength(world, k);
    const ruler = k.rulerId ? world.getPerson(k.rulerId) : null;
    const ambition = ruler ? ruler.attr.ye / 100 : 0.4;

    // 1) 宣战考虑
    if (myWars.length < maxWars(k)) {
      let bestTarget = null;
      let bestScore = -Infinity;
      for (const other of kingdoms) {
        if (other.id === k.id || !other.alive) continue;
        if (isAtWar(world, other.id) && warsOf(world, other.id).length >= maxWars(other) + 1) continue;
        if (hasTruce(world, k.id, other.id)) continue;
        const rel = getRelation(world, k.id, other.id);
        if (rel > -10) continue;
        const adj = adjacency.has(pairKey(k.id, other.id));
        const dist = kingdomDistance(world, k, other);
        if (!adj && dist > 40 && !(hasTech(k, 'sailing') && dist <= 90)) continue;
        const strength = militaryStrength(world, other);
        const ratio = myStrength / Math.max(1, strength);
        if (ratio < 0.85) continue;
        const alli = getAllianceOf(world, other.id);
        if (alli && myWars.length >= 1) continue;
        let score = -rel * 0.5 + (adj ? 22 : 0) - dist * 0.15 + Math.min(18, ratio * 8) + (ruler?.attr.ye || 0) * 0.1;
        if (score > bestScore) { bestScore = score; bestTarget = other; }
      }
      if (bestTarget) {
        const rel = getRelation(world, k.id, bestTarget.id);
        const ratio = myStrength / Math.max(1, militaryStrength(world, bestTarget));
        const chance = 0.028 * (k.ai?.aggression || 1) * aggrLaw * (0.6 + ambition) * (rel < -45 ? 1.5 : 1) * (ratio > 1.25 ? 1.4 : 1);
        if (world.rng.chance(chance)) {
          const type = ambition > 0.6 || ratio > 1.25 ? 'conquest' : 'spite';
          declareWar(world, k.id, bestTarget.id, type);
        }
      }
    }

    // 2) 同盟 / 通商 / 联姻 / 宗藩
    const stageIdx = ['tribe', 'city', 'kingdom', 'empire'].indexOf(k.stage);
    for (const other of kingdoms) {
      if (other.id === k.id || !other.alive) continue;
      if (isAtWar(world, k.id) && isAtWar(world, other.id)) {
        // 若正与同一敌人交战，可考虑结盟
      }
      const warBetween = world.wars.some((w) => w.active && ((w.attackers.includes(k.id) && w.defenders.includes(other.id)) || (w.defenders.includes(k.id) && w.attackers.includes(other.id))));
      if (warBetween) continue;
      const rel = getRelation(world, k.id, other.id);
      const dist = kingdomDistance(world, k, other);
      if (dist > 45) continue;
      // 同盟
      if (k.stage !== 'tribe' && other.stage !== 'tribe') {
        if (rel >= 32 && !getAllianceOf(world, k.id) && !getAllianceOf(world, other.id) && world.rng.chance(0.06)) {
          formAlliance(world, k, other, { sacred: rel >= 72, useCapital: true });
          continue;
        }
      }
      // 通商
      if (rel >= 2 && hasTech(k, 'trade') && hasTech(other, 'trade') && !hasTradeAgreement(world, k.id, other.id) && world.rng.chance(0.06)) {
        setTradeAgreement(world, k.id, other.id, true);
        addRelation(world, k.id, other.id, 8);
        logEvent(world, {
          type: 'trade',
          title: '通商之约',
          text: `${k.name}与${other.name}缔结通商之约，商旅往来不绝。`,
          refs: { kingdomId: k.id },
          importance: 1,
        });
        continue;
      }
      // 联姻
      if (rel >= 10 && k.stage !== 'tribe' && other.stage !== 'tribe' && k.royalClanId && other.royalClanId && world.rng.chance(0.05)) {
        tryRoyalMarriage(world, k, other);
      }
      // 宗藩
      if (k.stage === 'empire' && stageIdx >= 2 && other.stage !== 'empire' && rel >= 30 && !world.vassals?.[other.id] && world.rng.chance(0.025)) {
        const ratio = myStrength / Math.max(1, militaryStrength(world, other));
        if (ratio > 1.6) setVassal(world, other.id, k.id);
      }
    }
  }
}

function hasTech(k, techId) {
  return (k.techs || []).includes(techId);
}

function kingdomDistance(world, a, b) {
  const ca = world.getCity(a.capitalCityId) || world.getCity(a.cities[0]);
  const cb = world.getCity(b.capitalCityId) || world.getCity(b.cities[0]);
  if (!ca || !cb) return 999;
  const map = world.map;
  return Math.hypot((ca.center % map.width) - (cb.center % map.width), Math.floor(ca.center / map.width) - Math.floor(cb.center / map.width));
}

export { tryRoyalMarriage };
