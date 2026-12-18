// 创世撒人：在选定地点放下一支人类迁徙队伍，稍后择地筑城，文明自此诞生
import { createPerson } from '../entities/person.js';
import { createKingdom } from '../entities/kingdom.js';
import { foundCity } from '../entities/city.js';
import { installRuler } from '../sim/succession.js';
import { logEvent } from '../sim/events.js';
import { isWalkableAt } from '../world/map_ops.js';
import { findCitySiteForInitialBand } from '../sim/city_sites.js';

export function nearestWalkableTile(world, tileIndex, maxRadius = 8) {
  const map = world.map;
  if (tileIndex >= 0 && tileIndex < map.width * map.height && isWalkableAt(map, tileIndex)) return tileIndex;
  const x0 = tileIndex % map.width;
  const y0 = Math.floor(tileIndex / map.width);
  let best = -1;
  let bd = Infinity;
  for (let dy = -maxRadius; dy <= maxRadius; dy++) {
    for (let dx = -maxRadius; dx <= maxRadius; dx++) {
      const x = x0 + dx;
      const y = y0 + dy;
      if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
      const i = y * map.width + x;
      if (!isWalkableAt(map, i)) continue;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
  }
  return best;
}

/** 撒下一支迁徙人群（玩家创世操作） */
export function spawnBand(world, tileIndex, count = 36, opts = {}) {
  const tile = nearestWalkableTile(world, tileIndex, 10);
  if (tile < 0) return null;
  const map = world.map;
  const w = map.width;
  const band = {
    id: world.nextId('band'),
    center: tile,
    timer: opts.timer ?? world.rng.int(12, 36),
    personIds: [],
  };
  const bandKey = `band_${band.id}`;
  const addMember = (p) => {
    p.cityId = 0;
    p.kingdomId = 0;
    p.bandId = band.id;
    // 用于渲染的小队内位置
    const ang = world.rng.range(0, Math.PI * 2);
    const rad = world.rng.range(0, 1.6);
    p.x = (tile % w) + Math.cos(ang) * rad;
    p.y = Math.floor(tile / w) + Math.sin(ang) * rad;
    band.personIds.push(p.id);
    return p;
  };
  // 以家族为单位组成迁徙队：成婚父母 + 成年子女 + 少量幼童（使开国皇族有足够族人）
  let guard = 0;
  while (band.personIds.length < count && guard++ < 300) {
    const rem = count - band.personIds.length;
    if (rem >= 4 && world.rng.chance(0.72)) {
      const fatherAge = world.rng.int(42, 54);
      const motherAge = world.rng.int(38, 46);
      const father = addMember(createPerson(world, { city: null, gender: 'm', ageYears: fatherAge }));
      const mother = addMember(createPerson(world, { city: null, gender: 'f', ageYears: motherAge }));
      father.spouseId = mother.id;
      mother.spouseId = father.id;
      father.children = father.children || [];
      mother.children = mother.children || [];
      const maxChildAge = Math.max(18, Math.min(24, fatherAge - 20, motherAge - 20));
      const c1 = addMember(createPerson(world, { city: null, ageYears: world.rng.int(18, maxChildAge), father, mother, surname: father.surname }));
      father.children.push(c1.id);
      mother.children.push(c1.id);
      if (band.personIds.length < count && world.rng.chance(0.75)) {
        const c2 = addMember(createPerson(world, { city: null, ageYears: world.rng.int(16, maxChildAge), father, mother, surname: father.surname }));
        father.children.push(c2.id);
        mother.children.push(c2.id);
      }
      if (band.personIds.length < count && world.rng.chance(0.55)) {
        const c3 = addMember(createPerson(world, { city: null, ageYears: world.rng.int(2, 12), father, mother, surname: father.surname }));
        father.children.push(c3.id);
        mother.children.push(c3.id);
      }
    } else {
      const ageRoll = world.rng.next();
      const age = ageRoll < 0.26 ? world.rng.int(2, 14) : ageRoll < 0.88 ? world.rng.int(16, 44) : world.rng.int(45, 60);
      addMember(createPerson(world, { city: null, ageYears: age }));
    }
  }
  world.bands.push(band);
  world.bandById.set(band.id, band);
  world.flags[bandKey] = true;
  world.emit('bandSpawned', band);
  return band;
}

function removeBand(world, band) {
  const i = world.bands.indexOf(band);
  if (i >= 0) world.bands.splice(i, 1);
  world.bandById.delete(band.id);
}

/** 迁徙队落地筑城：文明诞生 */
export function settleBand(world, band, opts = {}) {
  if (!world.bands.includes(band)) return null;
  const people = band.personIds.map((id) => world.getPerson(id)).filter((p) => p && p.alive);
  if (!people.length) {
    removeBand(world, band);
    return null;
  }
  // 原版式择地：同岛最近的「完整平地 4×4 格、无丘陵、岛屿>=100 格、远离既有城址」的可建城格
  const siteInfo = findCitySiteForInitialBand(world, band.center);
  const site = siteInfo ? siteInfo.center : -1;
  if (site < 0) {
    // 无处可居：就近并入已有城市
    const map = world.map;
    const bx = band.center % map.width;
    const by = Math.floor(band.center / map.width);
    let nearest = null;
    let nd = Infinity;
    for (const c of world.cities) {
      if (!c.alive) continue;
      const dx = (c.center % map.width) - bx;
      const dy = Math.floor(c.center / map.width) - by;
      const d = Math.hypot(dx, dy);
      if (d < nd) { nd = d; nearest = c; }
    }
    if (nearest && nd < 40) {
      nearest.pop = (nearest.pop || 0) + people.length;
      for (const p of people) {
        p.cityId = nearest.id;
        p.kingdomId = nearest.kingdomId;
        delete p.bandId;
      }
      logEvent(world, {
        type: 'founding',
        title: '流民入城',
        text: `一支${people.length}人的迁徙队伍无地可居，并入${nearest.name}。`,
        refs: { cityId: nearest.id, kingdomId: nearest.kingdomId },
        importance: 0,
      });
    } else {
      // 弃地解散（归还为普通无城居民，等待下次）
      for (const p of people) delete p.bandId;
    }
    removeBand(world, band);
    return null;
  }
  // 选贤为酋：年长者与才俊优先
  const candidates = people.filter((p) => p.age >= 16);
  const adultPool = candidates.length ? candidates : people;
  let founder = adultPool[0];
  let bestScore = -Infinity;
  // 优先择有成年同姓子嗣的家长为开国者：皇族一脉方有足够族人分任城主与将军
  const withKin = adultPool.filter((p) => people.some((q) => q.alive && q.age >= 16 && q.id !== p.id
    && (q.fatherId === p.id || q.motherId === p.id) && q.surname === p.surname));
  const finalPool = withKin.length ? withKin : adultPool;
  for (const p of finalPool) {
    const adultKin = people.filter((q) => q.alive && q.age >= 16 && q.id !== p.id
      && (q.fatherId === p.id || q.motherId === p.id) && q.surname === p.surname).length;
    const score = p.attr.zheng * 0.3 + p.attr.mei * 0.28 + p.attr.wu * 0.18 + p.attr.zhi * 0.16 + p.age * 0.04 + adultKin * 2 + world.rng.next() * 4;
    if (score > bestScore) { bestScore = score; founder = p; }
  }
  founder.notable = true;

  // 建部落与国家
  const kingdom = createKingdom(world, { stage: 'tribe', founderName: founder.name });
  kingdom.foundedYear = world.year;
  kingdom.history.foundedYear = world.year;
  kingdom.history.founderName = founder.name;
  const city = foundCity(world, {
    kingdom,
    center: site,
    founderName: founder.name,
    radius: 2,
  });
  // 居民入城
  for (const p of people) {
    p.cityId = city.id;
    p.kingdomId = kingdom.id;
    delete p.bandId;
    city.pop = (city.pop || 0) + 1;
  }
  kingdom.capitalCityId = city.id;
  // 君主立国并确立皇族；城主/将军另由皇族优先规则补任（君主、城主、将军互斥）
  installRuler(world, kingdom, founder, { forceRoyal: true });
  // 初始建筑由 AI 后续营造
  city.morale = 72;
  city.prosperity = 42;
  removeBand(world, band);

  logEvent(world, {
    type: 'founding',
    title: '文明诞生',
    text: `${founder.name}率${people.length}人于${city.name}筑城而居，立${kingdom.name}部落，人类文明自此肇始。`,
    refs: { kingdomId: kingdom.id, cityId: city.id, personId: founder.id },
    importance: 3,
  });
  world.emit('settled', { kingdom, city, founder });
  return { kingdom, city };
}

/** 每日推进：迁徙队倒计时与落地 */
export function stepBands(world, days = 1) {
  if (!world.bands.length) return;
  for (const band of world.bands.slice()) {
    band.timer -= days;
    if (band.timer <= 0) settleBand(world, band);
  }
}
