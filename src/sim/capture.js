// 城市占领：复刻 WorldBox 原版 City.updateCapture / SimObjectsZones 的守城控制点算法
// 1) 每个城域内，城主的军队与来犯敌军各自提供控制点（每名可战之兵 1 点）；
// 2) 城内瞭望塔为守方追加 10 点/级（原版 tower +10）；
// 3) 每日按原版状态机推进占领值（0~100）：攻方控制点必须压过守方 + 箭塔才能推进；
//    无兵驻守/守方占优/第三国争夺时按比例衰减，达到 100 则完成占领。
import { clamp } from '../core/util.js';
import { isAtWarPair, warsOf, captureCity, isTotalWar, isWarAttacker, isWarDefender, warHasKingdom, warIsInWarWith } from './war.js';
import { endBattle } from './battle.js';
import { forNeighbors4 } from '../world/map_ops.js';

export const CAPTURE_MAX = 100;
// 原版每次结算 +1.1（约 9 秒占满）；本作 1 日≈0.05 秒（1x），换算为约 67 日占满
export const CAPTURE_FILL_PER_DAY = 1.5;
// 原版衰减速率与推进速率之比：无兵 -0.5/1.1，守方占优 -1/1.1，异国争夺 -0.5/1.1
export const CAPTURE_DECAY_IDLE_PER_DAY = 0.7;
export const CAPTURE_DECAY_OWN_PER_DAY = 1.4;
export const CAPTURE_DECAY_CONTEST_PER_DAY = 0.7;
// 原版 flag（守方有兵且城中有军）时会阻止占领值低于 5 时的起步
export const CAPTURE_FLAG_MIN_TICKS = 5;
export const CAPTURE_TOWER_POINTS = 10;
export const CAPTURE_ZONE_RADIUS = 2.6;

export function ensureCaptureState(city) {
  if (!Number.isFinite(city.captureTicks)) city.captureTicks = 0;
  if (city.beingCapturedBy === undefined) city.beingCapturedBy = null;
}

export function clearCityCapture(city) {
  city.captureTicks = 0;
  city.beingCapturedBy = null;
  city.captureInfo = null;
}

/** 城防塔：每座瞭望塔按等级计 10 点（对应原版 tower +10） */
export function cityTowerPoints(city) {
  let pts = 0;
  for (const b of city.buildings || []) {
    if (b.type === 'watchtower') pts += CAPTURE_TOWER_POINTS * Math.max(1, b.level || 1);
  }
  return pts;
}

/** 城市守军（garrison）中仍在世的人数——对应原版 City.getArmy() */
export function cityLevyCount(world, city) {
  if (!city || !city.alive) return 0;
  let n = 0;
  for (const a of world.armies) {
    if (!a.alive || a.kind !== 'garrison' || a.homeCityId !== city.id) continue;
    if (a.kingdomId !== city.kingdomId) continue;
    for (const u of a.units) {
      const p = world.getPerson(u.pid);
      if (p && p.alive) n++;
    }
  }
  return n;
}

export function armyEffectiveUnits(world, army) {
  if (!army || !army.alive) return 0;
  let n = 0;
  for (const u of army.units) {
    const p = world.getPerson(u.pid);
    if (p && p.alive) n++;
  }
  return n;
}

function cityAtTile(world, x, y) {
  const map = world.map;
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return null;
  const cid = map.owner[ty * map.width + tx];
  if (cid === -1) return null;
  return world.getCity(cid);
}

function addCityPoints(pointsByCity, groundByCity, city, kid, n) {
  let pm = pointsByCity.get(city.id);
  if (!pm) { pm = new Map(); pointsByCity.set(city.id, pm); }
  pm.set(kid, (pm.get(kid) || 0) + n);
  let gm = groundByCity.get(city.id);
  if (!gm) { gm = new Map(); groundByCity.set(city.id, gm); }
  gm.set(kid, (gm.get(kid) || 0) + n);
}

function collectCityPoints(world) {
  const pointsByCity = new Map();
  const groundByCity = new Map();
  const map = world.map;
  for (const army of world.armies) {
    if (!army.alive) continue;
    const n = armyEffectiveUnits(world, army);
    if (n <= 0) continue;
    if (army.kind === 'garrison') {
      const city = army.homeCityId ? world.getCity(army.homeCityId) : null;
      if (city && city.alive && city.kingdomId === army.kingdomId) {
        addCityPoints(pointsByCity, groundByCity, city, army.kingdomId, n);
      }
      continue;
    }
    if (army.kind !== 'field') continue;
    if (army.state === 'routing' || army.objective === 'return') continue;
    const inCity = new Map(); // cityId -> city
    const ownerCity = cityAtTile(world, army.x, army.y);
    if (ownerCity && ownerCity.alive) inCity.set(ownerCity.id, ownerCity);
    if (army.targetCityId) {
      const tc = world.getCity(army.targetCityId);
      if (tc && tc.alive) {
        const cx = (tc.center % map.width) + 0.5;
        const cy = Math.floor(tc.center / map.width) + 0.5;
        const near = Math.hypot(army.x - cx, army.y - cy) <= CAPTURE_ZONE_RADIUS;
        if (army.state === 'sieging' || near) inCity.set(tc.id, tc);
      }
    }
    if (army.battleId) {
      const b = world.battleById?.get(army.battleId);
      if (b && b.cityId) {
        const bc = world.getCity(b.cityId);
        if (bc && bc.alive) inCity.set(bc.id, bc);
      }
    }
    for (const city of inCity.values()) {
      // 原版只统计本国与敌国军队；盟军不增加占领/守城控制点
      if (army.kingdomId === city.kingdomId || isAtWarPair(world, army.kingdomId, city.kingdomId)) {
        addCityPoints(pointsByCity, groundByCity, city, army.kingdomId, n);
      }
    }
  }
  return { pointsByCity, groundByCity };
}

function stepCityCapture(world, city, points, ground) {
  ensureCaptureState(city);
  const ownKid = city.kingdomId;
  let top = null;
  let topN = -1;
  for (const [kid, n] of points) {
    if (n > topN) { top = kid; topN = n; }
  }
  if (top == null) {
    city.captureTicks = Math.max(0, city.captureTicks - CAPTURE_DECAY_IDLE_PER_DAY);
    if (city.captureTicks <= 0) clearCityCapture(city);
    return null;
  }
  const ownGround = ground.get(ownKid) || 0;
  const ownPoints = points.get(ownKid) || 0;
  const flag = ownPoints > 0 && ownGround > 0;
  let capturer = city.beingCapturedBy;
  if (capturer != null && !world.getKingdom(capturer)?.alive) {
    capturer = null;
    city.beingCapturedBy = null;
  }
  if (top === ownKid || (flag && points.size === 1)) {
    city.captureTicks = Math.max(0, city.captureTicks - CAPTURE_DECAY_OWN_PER_DAY);
    if (city.captureTicks <= 0) clearCityCapture(city);
    return null;
  }
  if (!isAtWarPair(world, top, ownKid) || (flag && city.captureTicks < CAPTURE_FLAG_MIN_TICKS)) {
    return null;
  }
  if (capturer == null || capturer === top) {
    city.captureTicks += CAPTURE_FILL_PER_DAY;
    city.beingCapturedBy = top;
    if (city.captureTicks >= CAPTURE_MAX) return top;
  } else if (isAtWarPair(world, top, capturer)) {
    // 第三国（攻占者的敌国）势力最大：占领受阻并衰减
    city.captureTicks = Math.max(0, city.captureTicks - CAPTURE_DECAY_CONTEST_PER_DAY);
    if (city.captureTicks <= 0) clearCityCapture(city);
  } else {
    // 第三国与攻占者非敌对：仍按原版为 beingCapturedBy 继续推进
    city.captureTicks += CAPTURE_FILL_PER_DAY;
    if (city.captureTicks >= CAPTURE_MAX) return capturer;
  }
  return null;
}

function cityNeighbourKingdoms(world, city) {
  const map = world.map;
  const set = new Set();
  for (const i of city.tiles) {
    forNeighbors4(map, i, (j) => {
      const cid = map.owner[j];
      if (cid === -1 || cid === city.id) return;
      const c = world.getCity(cid);
      if (c && c.alive) set.add(c.kingdomId);
    });
  }
  return set;
}

/**
 * 原版 City.findKingdomToJoinAfterCapture（逐行复刻）：
 * 遍历攻取国（pKingdom = topK）参与的战事：
 * - 跳过 total_war（原版：!war.getAsset().total_war）；
 * - 仅考虑旧主国在该战事中、且攻取国与旧主国互为敌对的战事；
 * - 若攻取国是该战事的主攻或主守 -> 归攻取国（break）；
 * - 旧主国是攻方且存在 main_defender：main_defender 与城相邻 → 归 main_defender；
 *   否则若攻取者与城相邻 → 归攻取者；否则仍归 main_defender；
 * - 旧主国是守方且存在 main_attacker 时同理；
 * - 都不满足则默认归攻取国。
 */
export function findKingdomToJoinAfterCapture(world, city, topK) {
  if (!topK || !topK.alive) return topK;
  const cityK = world.getKingdom(city.kingdomId);
  if (!cityK) return topK;
  let join = null;
  const pWars = warsOf(world, topK.id);
  for (const war of pWars) {
    if (!war.active) continue;
    if (isTotalWar(war)) continue;
    if (!warHasKingdom(world, war, cityK.id)) continue;
    if (!warIsInWarWith(world, war, topK.id, cityK.id)) continue;
    const mainA = war.mainAttackerId ?? null;
    const mainD = war.mainDefenderId ?? null;
    if (mainA === topK.id || mainD === topK.id) break;
    const neighbours = cityNeighbourKingdoms(world, city);
    if (isWarAttacker(war, cityK.id) && mainD != null) {
      join = !neighbours.has(mainD)
        ? (!neighbours.has(topK.id) ? world.getKingdom(mainD) : topK)
        : world.getKingdom(mainD);
      break;
    }
    if (isWarDefender(world, war, cityK.id) && mainA != null) {
      join = !neighbours.has(mainA)
        ? (!neighbours.has(topK.id) ? world.getKingdom(mainA) : topK)
        : world.getKingdom(mainA);
      break;
    }
  }
  if (!join) join = topK;
  // 原版种族校验：本作只有人类一种族，恒等通过
  return join && join.alive ? join : topK;
}

export function finishCityCapture(world, city, capturingKingdomId) {
  if (!city || !city.alive) return false;
  const topK = world.getKingdom(capturingKingdomId);
  const cityK = world.getKingdom(city.kingdomId);
  if (!topK || !topK.alive || !cityK || !cityK.alive || topK.id === cityK.id) {
    clearCityCapture(city);
    return false;
  }
  // 结束城下之战：攻取方获胜（原版城破时城内守军解散）
  for (const battle of world.battles.slice()) {
    if (!battle.active || battle.cityId !== city.id) continue;
    let winSide = battle.sides.findIndex((s) => s.kingdomId === capturingKingdomId);
    if (winSide < 0) winSide = battle.sides.findIndex((s) => s.kingdomId !== city.kingdomId && isAtWarPair(world, s.kingdomId, city.kingdomId));
    if (winSide >= 0) endBattle(world, battle, winSide, 'capture');
  }
  const joinK = findKingdomToJoinAfterCapture(world, city, topK);
  // 选出城下的攻取军，城破后令其驻守（无军则仅移交城池）
  const map = world.map;
  const cx = (city.center % map.width) + 0.5;
  const cy = Math.floor(city.center / map.width) + 0.5;
  let capArmy = null;
  let capN = -1;
  for (const a of world.armies) {
    if (!a.alive || a.kind !== 'field' || a.kingdomId !== topK.id) continue;
    const near = a.targetCityId === city.id || Math.hypot(a.x - cx, a.y - cy) <= 3.2;
    if (!near) continue;
    const n = armyEffectiveUnits(world, a);
    if (n > capN) { capN = n; capArmy = a; }
  }
  clearCityCapture(city);
  const ok = captureCity(world, capArmy, city, { kingdomId: joinK.id, capturingKingdomId: topK.id });
  if (!ok) clearCityCapture(city);
  return ok;
}

/** 每日推进所有城市的占领状态（在军队移动/接战之后调用） */
export function updateCityCaptures(world) {
  const { pointsByCity, groundByCity } = collectCityPoints(world);
  const finishes = [];
  for (const city of world.cities) {
    if (!city.alive) continue;
    ensureCaptureState(city);
    const pm = pointsByCity.get(city.id) || new Map();
    const gm = groundByCity.get(city.id) || new Map();
    let hasForeign = false;
    for (const [kid, n] of pm) {
      if (kid !== city.kingdomId && n > 0) { hasForeign = true; break; }
    }
    // 无外敌且无占领进度：仅本国守军/箭塔驻守，无需推进状态机
    if (!hasForeign && city.captureTicks <= 0 && city.beingCapturedBy == null) {
      city.captureInfo = null;
      continue;
    }
    const towerPts = cityTowerPoints(city);
    if (towerPts > 0) pm.set(city.kingdomId, (pm.get(city.kingdomId) || 0) + towerPts);
    const finishedBy = stepCityCapture(world, city, pm, gm);
    if (pm.size > 0 || city.captureTicks > 0) {
      let top = null;
      let topN = -1;
      for (const [kid, n] of pm) if (n > topN) { top = kid; topN = n; }
      city.captureInfo = {
        points: [...pm.entries()],
        topKingdomId: top,
        attackerKingdomId: city.beingCapturedBy,
        ownUnits: gm.get(city.kingdomId) || 0,
        towerPoints: towerPts,
        tick: Math.round(clamp(city.captureTicks, 0, CAPTURE_MAX)),
        updatedDay: world.dayIndex,
      };
    } else {
      city.captureInfo = null;
    }
    if (finishedBy != null) finishes.push({ city, byId: finishedBy });
  }
  for (const { city, byId } of finishes) {
    if (!city.alive) continue;
    finishCityCapture(world, city, byId);
  }
}
