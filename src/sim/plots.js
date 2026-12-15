// 阴谋与内乱：自立起义、宫廷政变、共主联邦、迎还王统
import { createKingdom, STAGE_FLOW } from '../entities/kingdom.js';
import { transferCity, citiesOfKingdom } from '../entities/city.js';
import { foundClan, makeRoyalClan } from '../entities/clan.js';
import { installRuler, chooseLord, assignLord, markKingdomEnded } from './succession.js';
import { declareWar } from './war.js';
import { logEvent } from './events.js';
import { clamp } from '../core/util.js';

export function sameRoyalClan(world, a, b) {
  if (!a || !b) return false;
  if (a.royalClanId && b.royalClanId && a.royalClanId === b.royalClanId) return true;
  const ra = a.rulerId ? world.getPerson(a.rulerId) : null;
  const rb = b.rulerId ? world.getPerson(b.rulerId) : null;
  return !!(ra?.clanId && rb?.clanId && ra.clanId === rb.clanId);
}

/** 一城举旗自立（AI 叛乱 / 神盒挑唆） */
export function startRebellion(world, city, opts = {}) {
  if (!city || !city.alive) return null;
  const oldK = world.getKingdom(city.kingdomId);
  if (!oldK || !oldK.alive) return null;
  const oldCities = citiesOfKingdom(world, oldK);
  if (oldCities.length <= 1) return null;
  let lord = city.lordId ? world.getPerson(city.lordId) : null;
  if (!lord || !lord.alive) {
    lord = chooseLord(world, city);
    if (lord) assignLord(world, city, lord, { silent: true });
  }
  if (!lord || !lord.alive || lord.role === 'king') return null;
  const wasCapital = oldK.capitalCityId === city.id;
  const newStage = oldK.stage === 'empire' ? 'kingdom' : oldK.stage;
  const newK = createKingdom(world, { stage: newStage, founderName: lord.name });
  newK.capitalCityId = city.id;
  transferCity(world, city, newK, { cause: '起义独立' });
  if (!lord.clanId) foundClan(world, lord, city, { silent: true });
  installRuler(world, newK, lord, { forceRoyal: true, newEra: true });
  if (newStage === 'tribe' || newStage === 'city') {
    // 非王国阶段无年号，只需确保身份
    lord.role = 'king';
  }
  const war = declareWar(world, newK.id, oldK.id, 'rebellion', { ignoreTruce: true });
  if (oldK.reign) {
    oldK.reign.rebellions = (oldK.reign.rebellions || 0) + 1;
    oldK.reign.citiesLost = (oldK.reign.citiesLost || 0) + 1;
    if (wasCapital) oldK.reign.capitalLost = true;
  }
  logEvent(world, {
    type: 'rebellion',
    title: opts.coup ? '宫廷政变' : '举旗独立',
    text: opts.coup
      ? `${lord.name}于${city.name}发动政变，另立${newK.name}，与${oldK.name}分庭抗礼。`
      : `${lord.name}据${city.name}自立，建${newK.name}，${oldK.name}之乱遂起。`,
    refs: { kingdomId: newK.id, warId: war?.id, cityId: city.id, personId: lord.id },
    importance: 2,
  });
  world.emit('rebellion', { newKingdomId: newK.id, oldKingdomId: oldK.id, cityId: city.id });
  return { kingdom: newK, war };
}

/** 月度叛乱检查：忠诚度低、野心大、非皇族氏族的城主可能举旗 */
export function checkRebellions(world) {
  const aggr = world.raceLaws?.aggression ?? 1;
  for (const k of world.kingdoms) {
    if (!k.alive) continue;
    const cities = citiesOfKingdom(world, k);
    if (cities.length < 2) continue;
    let started = false;
    for (const city of cities) {
      if (started) break;
      if (city.id === k.capitalCityId) continue;
      const lord = city.lordId ? world.getPerson(city.lordId) : null;
      if (!lord || !lord.alive || lord.role !== 'lord') continue;
      const sameClan = !!(lord.clanId && k.royalClanId && lord.clanId === k.royalClanId);
      let loyalty = (city.morale || 50) * 0.45 + (k.stability || 50) * 0.3 + (sameClan ? 22 : 0);
      loyalty -= Math.max(0, lord.attr.ye - 55) * 0.55;
      const far = Math.hypot((city.center % world.map.width) - (world.getCity(k.capitalCityId) ? world.getCity(k.capitalCityId).center % world.map.width : 0), 0);
      if (far > 12) loyalty -= 4;
      if (loyalty < 27) {
        const chance = 0.008 * aggr * (0.5 + lord.attr.ye / 130) * (sameClan ? 0.35 : 1);
        if (world.rng.chance(chance)) {
          if (startRebellion(world, city)) started = true;
        }
      }
    }
  }
}

/** 宫廷政变：都城城主率同族城池另立新朝（神盒/阴谋触发） */
export function stageCoup(world, kingdom, opts = {}) {
  if (!kingdom || !kingdom.alive) return null;
  const capital = world.getCity(kingdom.capitalCityId);
  if (!capital || !capital.alive) return null;
  const cities = citiesOfKingdom(world, kingdom);
  if (cities.length < 2) return null;
  let lord = capital.lordId ? world.getPerson(capital.lordId) : null;
  if (!lord || !lord.alive) {
    lord = chooseLord(world, capital);
    if (lord) assignLord(world, capital, lord, { silent: true });
  }
  if (!lord || lord.role === 'king') return null;
  const newStage = kingdom.stage === 'empire' ? 'kingdom' : kingdom.stage;
  const newK = createKingdom(world, { stage: newStage, founderName: lord.name });
  const targets = [capital];
  if (lord.clanId) {
    for (const c of cities) {
      if (c.id === capital.id) continue;
      const cl = c.lordId ? world.getPerson(c.lordId) : null;
      if (cl && cl.alive && cl.clanId === lord.clanId) targets.push(c);
    }
  }
  if (targets.length >= cities.length) {
    // 至少留一城给旧朝
    targets.splice(targets.length - 1, 1);
  }
  for (const c of targets) transferCity(world, c, newK, { cause: '政变分裂' });
  newK.capitalCityId = capital.id;
  if (!lord.clanId) foundClan(world, lord, capital, { silent: true });
  installRuler(world, newK, lord, { forceRoyal: true, newEra: true });
  const war = declareWar(world, newK.id, kingdom.id, 'inspire', { ignoreTruce: true });
  logEvent(world, {
    type: 'rebellion',
    title: '宫廷政变',
    text: `${lord.name}于${capital.name}发动政变，携${targets.length}城另立${newK.name}，${kingdom.name}正统内战爆发。`,
    refs: { kingdomId: newK.id, warId: war?.id, cityId: capital.id, personId: lord.id },
    importance: 3,
  });
  world.emit('rebellion', { newKingdomId: newK.id, oldKingdomId: kingdom.id, cityId: capital.id });
  return { kingdom: newK, war };
}

/** 共主联邦 / 迎还王统：同宗两国和平合并（强国为主，弱国并入） */
export function personalUnion(world, bigId, smallId, opts = {}) {
  const big = world.getKingdom(bigId);
  const small = world.getKingdom(smallId);
  if (!big || !small || !big.alive || !small.alive || big.id === small.id) return false;
  if (!opts.force && !sameRoyalClan(world, big, small)) return false;
  const smallCities = citiesOfKingdom(world, small);
  const lost = smallCities.length;
  for (const c of smallCities) transferCity(world, c, big, { cause: opts.reintegrate ? '迎还王统' : '共主联邦' });
  if (big.reign) big.reign.citiesGained = (big.reign.citiesGained || 0) + lost;
  const smallRuler = small.rulerId ? world.getPerson(small.rulerId) : null;
  if (smallRuler && smallRuler.alive) {
    smallRuler.role = 'citizen';
    smallRuler.notable = true;
  }
  markKingdomEnded(world, small, opts.reintegrate ? '迎还王统' : '共主联邦');
  logEvent(world, {
    type: 'rebellion',
    title: opts.reintegrate ? '迎还王统' : '共主联邦',
    text: opts.reintegrate
      ? `${small.name}开城迎还${big.name}王统，${lost}城重归版图，两国复为一统。`
      : `${big.name}与${small.name}同宗共主，${lost}城和平并入${big.name}，联邦遂成。`,
    refs: { kingdomId: big.id },
    importance: 3,
  });
  world.emit('union', { bigId: big.id, smallId: small.id });
  return true;
}

export { makeRoyalClan, STAGE_FLOW, clamp };
