import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTestWorld } from './helpers.mjs';
import { APP_VERSION } from '../src/core/version.js';
import {
  declareWar, startTotalWar, makePeace, updateWars, removeKingdomFromWar,
  joinWarAttackers, joinWarDefenders, isWarNaturallyActive, getMainWarBetween,
  getWarAttackers, getWarDefenders, isWarAttacker, isWarDefender, warHasKingdom,
  warIsInWarWith, warOnSameSide, warGetAgeYears, yearsSinceWarEnded,
  hasTruce, captureCity, isAtWarPair, isAtWar, warsOf,
} from '../src/sim/war.js';
import {
  getWarTarget, formAlliance, joinAlliance, kingdomAgeYears, isWarNeeded, createWarPlot,
} from '../src/sim/diplomacy.js';
import { updatePlots, stepPlotsDaily } from '../src/sim/plots.js';
import { createPerson } from '../src/entities/person.js';
import { setRelation, getAllianceOf } from '../src/entities/kingdom.js';
import { citiesOfKingdom, foundCity } from '../src/entities/city.js';
import { addUnitToArmy, ensureGarrison } from '../src/sim/armies.js';
import { findKingdomToJoinAfterCapture } from '../src/sim/capture.js';
import { areReachableByCity } from '../src/sim/city_sites.js';
import { godFriendship, godSpiteWar } from '../src/controls/godbox.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function resetDiplomacy(w) {
  w.wars = [];
  w.warById = new Map();
  w.alliances = [];
  w.allianceById = new Map();
  w.truces = {};
  w.warEndDay = {};
  w.plots = [];
  w.plotById = new Map();
  w.battles = [];
  w.battleById = new Map();
  w.lastPlotDay = -99999;
  for (const k of w.kingdoms) k.lastWarEndDay = -1;
}

function aliveKingdoms(w, n) {
  const ks = w.kingdoms.filter((k) => k.alive && k.rulerId && w.getCity(k.capitalCityId)?.alive);
  assert.ok(ks.length >= n, `应有至少 ${n} 个存世有君国家，实际 ${ks.length}`);
  return ks;
}

function killKingdom(w, k, toK) {
  for (const c of citiesOfKingdom(w, k)) {
    captureCity(w, null, c, { kingdomId: toK.id });
  }
}

function giveWarriors(w, kingdom, count) {
  for (const a of w.armies) {
    if (a.alive && a.kingdomId === kingdom.id) a.units = [];
  }
  const cap = w.getCity(kingdom.capitalCityId) || w.getCity(kingdom.cities[0]);
  const g = ensureGarrison(w, cap);
  for (let i = 0; i < count; i++) {
    const p = createPerson(w, { city: cap, ageYears: 24, attr: { wu: 55, zhi: 50, zheng: 50, mei: 50, ye: 50, jian: 55 } });
    addUnitToArmy(w, g, p, false);
  }
}

function findFreeTile(w) {
  for (let i = 0; i < w.map.owner.length; i++) {
    if (w.map.owner[i] !== -1) continue;
    if (w.map.main[i] !== 4 && w.map.main[i] !== 5) continue;
    return i;
  }
  return -1;
}

test('v0.20+ 版本号与 package.json / sw.js 同步维护', () => {
  const [maj, min] = APP_VERSION.split('.').map(Number);
  assert.ok(maj > 0 || min >= 20, `预期 >= 0.20，实际 ${APP_VERSION}`);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.version, APP_VERSION);
  const sw = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
  assert.ok(sw.includes(`civilbox-v${APP_VERSION}-`), 'sw.js CACHE 应同步版本号');
});

test('原版 startWar：主攻/主守对已有战事时返回 null；不检查停战；alliance_join 拉双方全盟且允许名单重叠', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 5, years: 10 });
  resetDiplomacy(w);
  const [A, B, C, D] = aliveKingdoms(w, 4);

  const war = declareWar(w, A.id, B.id, 'conquest', { silentLog: true });
  assert.ok(war);
  assert.equal(war.mainAttackerId, A.id);
  assert.equal(war.mainDefenderId, B.id);
  assert.deepEqual(war.attackers, [A.id]);
  assert.deepEqual(war.defenders, [B.id]);
  assert.equal(war.startedByKingdomName, A.name);

  // 原版 getWar(pAttacker, pDefender) 默认只查主攻/主守对：再次宣战返回 null，而不是返回既有战事
  assert.equal(declareWar(w, A.id, B.id, 'conquest', { silentLog: true }), null);
  assert.equal(declareWar(w, B.id, A.id, 'conquest', { silentLog: true }), null);

  // 原版 startWar 不检查停战期（停战只通过 getWarTarget / 谋划生效）
  war.active = false;
  w.truces[`${Math.min(A.id, B.id)}|${Math.max(A.id, B.id)}`] = w.dayIndex + 3600;
  const forced = declareWar(w, A.id, B.id, 'conquest', { silentLog: true });
  assert.ok(forced, '原版 startWar 不因停战期而拒绝');
  forced.active = false;

  // 非主战盟国对主守国宣战：原版 getWar 只看主攻/主守对 → 仍可另开一场战事
  w.truces = {};
  const mainWar = declareWar(w, A.id, B.id, 'conquest', { silentLog: true });
  joinWarAttackers(w, mainWar, C.id, { silent: true });
  const sideWar = declareWar(w, C.id, B.id, 'conquest', { silentLog: true });
  assert.ok(sideWar && sideWar.id !== mainWar.id, '非主战盟国可另起主攻战事（原版 getWar 仅匹配主战对）');

  // alliance_join：双方同盟成员分别加入攻/守方
  resetDiplomacy(w);
  const alA = formAlliance(w, A, C, { silent: true });
  const alB = formAlliance(w, B, D, { silent: true });
  assert.ok(alA && alB);
  const alWar = declareWar(w, A.id, B.id, 'conquest', { silentLog: true });
  assert.ok(alWar);
  assert.deepEqual([...alWar.attackers].sort((x, y) => x - y), [A.id, C.id].sort((x, y) => x - y));
  assert.deepEqual([...alWar.defenders].sort((x, y) => x - y), [B.id, D.id].sort((x, y) => x - y));

  // 原版 joinAttackers 只检查“不在攻方名单”，不把已在守方名单的国家剔除
  joinWarAttackers(w, alWar, B.id, { silent: true });
  assert.ok(alWar.attackers.includes(B.id) && alWar.defenders.includes(B.id), '原版 joinAttackers/Defenders 不校验对侧名单');
});

test('原版 War.isActive：getAge()>10（已过>=10年）才检无城；主守/主攻亡即止战；死亡盟邦只剔除，战事继续', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 12 });
  resetDiplomacy(w);
  const [A, D, E, F] = aliveKingdoms(w, 4);

  // D/E/F 结盟，A 向 D 宣战（1 vs 3）
  const al = formAlliance(w, D, E, { silent: true });
  joinAlliance(w, al, F, { silent: true });
  const war = declareWar(w, A.id, D.id, 'conquest', { silentLog: true });
  assert.ok(war);
  assert.equal(war.mainAttackerId, A.id);
  assert.equal(war.mainDefenderId, D.id);
  assert.deepEqual([...war.defenders].sort((x, y) => x - y), [D.id, E.id, F.id].sort((x, y) => x - y));

  // 1) 消灭非主战盟邦 E：仅剔除出活跃守方，战事继续
  killKingdom(w, E, A);
  assert.equal(E.alive, false);
  updateWars(w);
  assert.equal(war.active, true, '非主战盟邦覆灭不得终结战事');
  assert.equal(war.defenders.includes(E.id), false);
  assert.ok(war.allDefenders.includes(E.id), '战史全名单保留已亡参战国');
  assert.ok(war.defenders.includes(D.id) && war.defenders.includes(F.id));

  // 2) 消灭主守国 D：isActive 立即为 false → 整场战事结束；存活盟邦 F 获得冷却与停战
  killKingdom(w, D, A);
  assert.equal(D.alive, false);
  assert.equal(isWarNaturallyActive(w, war), false, '主守国覆灭时 isActive 立即为 false');
  updateWars(w);
  assert.equal(war.active, false);
  assert.equal(war.result.annihilation, true);
  assert.equal(war.result.endReason, 'main_defender_eliminated');
  assert.equal(F.alive, true);
  assert.equal(A.lastWarEndDay, w.dayIndex);
  assert.equal(F.lastWarEndDay, w.dayIndex, 'endForSides 为结束时仍在守方名单的盟邦写 lastWarEnd');
  assert.equal(hasTruce(w, A.id, F.id), true, 'endForSides 为存活敌对国对写停战时间戳');
  assert.equal(isAtWarPair(w, A.id, F.id), false);

  // 3) 战龄判定：getAge() = 已过年数 + 1；>10 等价于已过 >=10 年
  resetDiplomacy(w);
  const war2 = declareWar(w, A.id, F.id, 'conquest', { silentLog: true });
  assert.ok(war2);
  const D2 = w.getKingdom(war2.mainDefenderId);
  const savedCities = D2.cities;
  D2.cities = []; // 模拟“国家对象尚未灭亡但已无城池”的原版窗口
  w.dayIndex = war2.startDay + 9 * 360 + 359; // 已过 9.99 年 → getAge=10（不大于 10）
  assert.equal(warGetAgeYears(w, war2), 10);
  assert.equal(isWarNaturallyActive(w, war2), true, 'getAge<=10 时不因无城判终战');
  w.dayIndex = war2.startDay + 10 * 360; // 已过满 10 年 → getAge=11 > 10
  assert.equal(warGetAgeYears(w, war2), 11);
  assert.equal(isWarNaturallyActive(w, war2), false, 'getAge>10 且主守国无城 → 终战');
  D2.cities = savedCities;
  war2.active = false;
});

test('原版 total_war：isDefender 恒 false、getDefenders 动态天下诸国、hasKingdom 恒 true；非主攻国 removeFromWar 无法退出；终战不给守方写停战', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 12 });
  resetDiplomacy(w);
  const [A, B, C] = aliveKingdoms(w, 3);
  const al = formAlliance(w, A, B, { silent: true });
  assert.ok(al);
  joinAlliance(w, al, C, { silent: true });

  const war = startTotalWar(w, A.id, { silentLog: true });
  assert.ok(war);
  assert.equal(war.mainDefenderId, null);
  assert.deepEqual(war.defenders, [], 'total_war 的守方名单为空（与原版 _hashset_defenders 一致）');
  assert.equal(getAllianceOf(w, A.id), null, '发动总战前退盟');
  assert.equal(getAllianceOf(w, B.id)?.id, al.id, '其余两盟邦保持原同盟（>=2 人同盟不因退盟解散）');
  assert.equal(getAllianceOf(w, C.id)?.id, al.id);

  // getDefenders 动态返回除主攻外的所有存世国家；isDefender 只看名单所以恒 false
  const dynDefs = getWarDefenders(w, war);
  assert.ok(dynDefs.includes(B.id) && dynDefs.includes(C.id));
  assert.equal(isWarDefender(w, war, B.id), false);
  assert.equal(isWarAttacker(war, A.id), true);
  assert.equal(warHasKingdom(w, war, B.id), true);
  assert.equal(warHasKingdom(w, war, C.id), true);
  assert.equal(warOnSameSide(w, war, B.id, C.id), false, '总战守方彼此不在同一方（onTheSameSide 用名单集合）');
  assert.equal(warIsInWarWith(w, war, A.id, B.id), true);
  assert.equal(warIsInWarWith(w, war, B.id, C.id), false, '总战守方彼此不敌对');

  // 非主攻国在 total_war 中调用 removeFromWar：不退出战事（hasKingdom/isInWarWith 对总战恒成立）
  const before = { B: B.lastWarEndDay };
  assert.equal(removeKingdomFromWar(w, war, B, { silent: true }), true);
  assert.equal(war.active, true);
  assert.equal(isAtWarPair(w, A.id, B.id), true, '总战下非主攻国无法通过 removeFromWar 脱战');
  assert.equal(hasTruce(w, A.id, B.id), true, 'removeFromWar 仍写入关系停战时间戳（原版行为）');
  assert.equal(B.lastWarEndDay, w.dayIndex);
  assert.ok(before.B !== B.lastWarEndDay);

  // godFriendship 对总战非主攻国无实际效果（返回 null）
  assert.equal(godFriendship(w, C.id), null);
  assert.equal(war.active, true);

  // 主攻国脱战：战事终结；endForSides 的守方名单为空 → 守方不会得到冷却/停战（原版行为）
  for (const k of [B, C]) { k.lastWarEndDay = -1; }
  w.truces = {};
  w.warEndDay = {};
  const ended = godFriendship(w, A.id);
  assert.ok(ended && ended.ended === true);
  assert.equal(war.active, false);
  assert.equal(A.lastWarEndDay, w.dayIndex, 'removeFromWar 对脱战主攻国调用 checkEndWar');
  assert.equal(B.lastWarEndDay, -1, 'total_war 终战不为动态守方写 lastWarEnd');
  assert.equal(C.lastWarEndDay, -1);
  assert.equal(hasTruce(w, A.id, B.id), false, 'total_war 终战不写守方停战时间戳');
});

test('原版 endWar/endForSides：不归还已占城池、不改领土；冷却与停战只写“结束时仍在名单中”的国家对', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 14 });
  resetDiplomacy(w);
  const [A, B, C] = aliveKingdoms(w, 3);
  const al = formAlliance(w, B, C, { silent: true });
  assert.ok(al);
  const war = declareWar(w, A.id, B.id, 'conquest', { silentLog: true });
  assert.ok(war);

  // 战前给 B 建一座新城，A 在战中攻占它
  const capB = w.getCity(B.capitalCityId);
  const tile = findFreeTile(w);
  assert.ok(tile >= 0);
  const newCity = foundCity(w, { kingdom: B, center: tile, radius: 1, isColony: true });
  assert.ok(capB && newCity);
  assert.equal(captureCity(w, null, newCity, { kingdomId: A.id }), true);
  assert.equal(newCity.kingdomId, A.id);

  // 原版 stop_war 的 action 只是 wars.endWar(war)：不归还已占城池
  makePeace(w, war, { keepOccupied: false, silent: true, allowLandCession: false });
  assert.equal(war.active, false);
  assert.equal(newCity.kingdomId, A.id, '原版终战不归还已占领城池（keepOccupied:false 不再有意义）');
  assert.equal(war.result.returned, 0);

  // endForSides：结束时仍在攻方名单 [A] × 守方名单 [B, C]（开局时 B 的同盟 C 参战）
  assert.equal(A.lastWarEndDay, w.dayIndex);
  assert.equal(B.lastWarEndDay, w.dayIndex);
  assert.equal(C.lastWarEndDay, w.dayIndex, '盟邦 C 在守方名单中，应写冷却');
  assert.equal(hasTruce(w, A.id, B.id), true);
  assert.equal(hasTruce(w, A.id, C.id), true);
});

test('原版 removeFromWar：非主战盟邦脱战仅影响自身与当前敌国；主守脱战整战终结', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 14 });
  resetDiplomacy(w);
  const [A, D, E, F] = aliveKingdoms(w, 4);
  const al = formAlliance(w, D, E, { silent: true });
  joinAlliance(w, al, F, { silent: true });
  const war = declareWar(w, A.id, D.id, 'conquest', { silentLog: true });
  assert.ok(war);
  assert.ok(war.defenders.includes(E.id) && war.defenders.includes(F.id));

  // 1) 非主战守方 E 脱战
  assert.equal(removeKingdomFromWar(w, war, E, { silent: true }), true);
  assert.equal(war.active, true);
  assert.equal(war.defenders.includes(E.id), false);
  assert.equal(isAtWarPair(w, A.id, E.id), false);
  assert.equal(isAtWarPair(w, A.id, D.id), true);
  assert.equal(isAtWarPair(w, A.id, F.id), true);
  assert.equal(hasTruce(w, A.id, E.id), true);
  assert.equal(E.lastWarEndDay, w.dayIndex);

  // 2) 再移除主守 D：原版 removeFromWar 将 state 置 Ended → 整战结束
  assert.equal(removeKingdomFromWar(w, war, D, { silent: true }), true);
  assert.equal(war.active, false, '主守国 removeFromWar 终结整场战争');
  assert.equal(isAtWarPair(w, A.id, F.id), false);
  assert.equal(D.lastWarEndDay, w.dayIndex);
});

test('原版 getWarTarget / isWarNeeded 细节：年龄按 getAge()=已过年数+1；关系停战时间默认 0（开世 5 年内不选敌）', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 12 });
  resetDiplomacy(w);
  const [A, B, C] = aliveKingdoms(w, 3);

  // kingdomAgeYears = 已过年数 + 1
  const y0 = w.year;
  A.foundedYear = y0 - 4;
  assert.equal(kingdomAgeYears(w, A), 5);
  A.foundedYear = y0 - 3;
  assert.equal(kingdomAgeYears(w, A), 4);

  // yearsSinceWarEnded 默认时间戳 0：世界开初不足 5 年时目标不可被选
  assert.equal(yearsSinceWarEnded(w, A.id, B.id), Math.floor(w.dayIndex / 360));
  // 构造满足其余条件的战场
  for (const other of w.kingdoms) if (other.id !== A.id) other.foundedYear = 1;
  giveWarriors(w, A, 20);
  giveWarriors(w, B, 12);
  giveWarriors(w, C, 40);
  for (const other of w.kingdoms) if (other.id !== A.id) setRelation(w, A.id, other.id, 20);
  setRelation(w, A.id, B.id, -30);
  // C 比 A 强；B 弱于 A，满足其他条件
  getWarTarget(w, A);
  // B/C 位于不同陆块时受航海连通限制；仅在能选到目标时验证时间门槛
  const targetAt12 = getWarTarget(w, A);
  if (targetAt12) {
    assert.equal(targetAt12.id, B.id, '应选弱于己、关系<0 的 B');
    // 回到开世第 4 年（dayIndex=4*360）：原版 relation.timestamp_last_war_ended 默认 0 → yearsSince=4 <5 跳过
    const savedDay = w.dayIndex;
    const savedYear = w.year;
    w.dayIndex = 4 * 360;
    w.year = 5;
    A.foundedYear = 1; // 此时 A 年龄=5
    B.foundedYear = 1;
    assert.equal(getWarTarget(w, A), null, '开世不足 5 年（yearsSince<5）不选敌');
    w.dayIndex = savedDay;
    w.year = savedYear;
  }

  // isWarNeeded：兵力必须严格 >10；终战冷却 <=5 年拒绝
  resetDiplomacy(w);
  const K = aliveKingdoms(w, 1)[0];
  K.foundedYear = 1;
  for (const other of w.kingdoms) other.foundedYear = 1;
  giveWarriors(w, K, 10);
  assert.equal(isWarNeeded(w, K, { goodCitySites: [] }), false, '兵力=10 不得开战');
  giveWarriors(w, K, 11);
  assert.equal(isWarNeeded(w, K, { goodCitySites: [] }), true);
  K.lastWarEndDay = w.dayIndex - 5 * 360;
  assert.equal(isWarNeeded(w, K, { goodCitySites: [] }), false, '距终战恰好 5 年仍拒绝');
  K.lastWarEndDay = w.dayIndex - 6 * 360;
  assert.equal(isWarNeeded(w, K, { goodCitySites: [] }), true, '距终战 6 年可再战');
});

test('原版城破归属：total_war 跳过；非主战盟国攻取得城归本阵营主战领袖（含邻接三元式）', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 8 });
  resetDiplomacy(w);
  const [K1, K2, K3] = aliveKingdoms(w, 3);
  const city2 = w.getCity(K2.capitalCityId);

  // 普通战：K1 主攻、K3 为盟军（非主战），K2 主守
  const war = declareWar(w, K1.id, K2.id, 'conquest', { silentLog: true });
  joinWarAttackers(w, war, K3.id, { silent: true });
  const joinNormal = findKingdomToJoinAfterCapture(w, city2, K3);
  assert.equal(joinNormal.id, K1.id, '非主战盟国攻取，原版归战事主攻国');

  // 主攻亲自攻取：归自己
  assert.equal(findKingdomToJoinAfterCapture(w, city2, K1).id, K1.id);

  // 若攻取者并非任何战事参与方：默认归攻取者
  war.active = false;
  assert.equal(findKingdomToJoinAfterCapture(w, city2, K3).id, K3.id);

  // total_war：跳过该战事（不按守方动态名单改归属），默认归攻取者
  const tw = godSpiteWar(w, K1.id);
  assert.ok(tw);
  assert.equal(findKingdomToJoinAfterCapture(w, city2, K3).id, K3.id, 'total_war 不参与城破归属判定');
});

test('跨海可达性：同陆块无需科技直接可达；跨海以造船术 sailing 为门槛（不采用原版 2500 格海洋阈值）', () => {
  const width = 10, height = 3;
  const main = new Uint8Array(width * height); // 0 = 水
  for (let y = 0; y < height; y++) {
    for (const x of [0, 1, 2, 7, 8, 9]) main[y * width + x] = 4; // 两块被水隔开的陆地
  }
  const world = { map: { width, height, main } };
  const tileLeft = 0;
  const tileSameIsland = 1;
  const tileRight = 8;
  assert.equal(areReachableByCity(world, tileLeft, tileSameIsland, null), true, '同陆块直接可达，不看科技');
  assert.equal(areReachableByCity(world, tileLeft, tileRight, null), false, '跨海且无造船术不可达');
  assert.equal(areReachableByCity(world, tileLeft, tileRight, { techs: [] }), false);
  assert.equal(areReachableByCity(world, tileLeft, tileRight, { techs: ['sailing'] }), true, '掌握造船术（sailing）即可跨海');
});

test('原版谋划续存与全局 2 个月节拍：new_war 需持续满足 isWarNeeded；lastPlotDay 生效', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 12 });
  resetDiplomacy(w);
  const [A, B] = aliveKingdoms(w, 2);
  // 准备 war-ready A
  while (citiesOfKingdom(w, A).length < 4) {
    const tile = findFreeTile(w);
    if (tile < 0) break;
    foundCity(w, { kingdom: A, center: tile, radius: 1, isColony: true });
  }
  giveWarriors(w, A, 12);
  A.lastWarEndDay = -1;
  assert.equal(isWarNeeded(w, A), true);
  w.truces = {};

  const plot = createWarPlot(w, A, B, { warType: 'conquest' });
  assert.ok(plot);
  // 谋划途中失去 isWarNeeded（例如进入终战冷却）：check_should_continue → isWarNeeded 为 false → 谋划中止
  A.lastWarEndDay = w.dayIndex;
  stepPlotsDaily(w);
  assert.equal(w.plots.includes(plot), false, 'new_war.check_should_continue: isWarNeeded 不成立则中止');
  // 且此时 isWarNeeded 本身为 false（冷却 5 年内），不会立刻再起新的宣战谋划
  A.lastWarEndDay = w.dayIndex;
  const before = w.plots.length;
  updatePlots(w);
  assert.equal(w.plots.length, before, '终战冷却内不发起宣战谋划');

  // 全局谋划节拍：最近 2 个月内已有谋划发起 → updatePlots 不再发起任何新谋划
  A.lastWarEndDay = -1;
  A.rulerId && (w.getPerson(A.rulerId).influence = 5000);
  w.lastPlotDay = w.dayIndex;
  const before2 = w.plots.length;
  updatePlots(w);
  assert.equal(w.plots.length, before2, '2 个月谋划节拍内不得再起新谋划');
});
