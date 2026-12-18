import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTestWorld } from './helpers.mjs';
import { APP_VERSION } from '../src/core/version.js';
import {
  WAR_TYPES, getWarTypeAsset, isTotalWar, warCanEndWithPlot,
  declareWar, startTotalWar, makePeace, updateWars, captureCity,
  isAtWar, isAtWarPair, warsOf, warEnemyKingdoms, getWarDefenders,
  removeKingdomFromWar, hasTruce,
  WAR_DIPLOMACY_TIMEOUT_YEARS, WAR_MIN_WARRIORS, WAR_MIN_TARGET_AGE_YEARS, NEW_WAR_PLOT_COST,
} from '../src/sim/war.js';
import {
  isWarNeeded, canLaunchNewWarPlot, getWarTarget, formAlliance, joinAlliance,
} from '../src/sim/diplomacy.js';
import { tryPlotWar, canStartStopWarPlot, startRebellion, stepPlotsDaily } from '../src/sim/plots.js';
import { runDay } from '../src/sim/simulation.js';
import { setRelation, getAllianceOf } from '../src/entities/kingdom.js';
import { foundCity, citiesOfKingdom } from '../src/entities/city.js';
import { createPerson } from '../src/entities/person.js';
import { addUnitToArmy, ensureGarrison, makeArmy } from '../src/sim/armies.js';
import { startBattle } from '../src/sim/battle.js';
import { godWhisperWar, godSpiteWar, godFriendship, GODBOX } from '../src/controls/godbox.js';
import { warReport } from '../src/history/shiji.js';
import { renderSheet } from '../src/ui/views.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

function makeFieldForce(w, kingdom, city, count) {
  const cx = (city.center % w.width) + 0.5;
  const cy = Math.floor(city.center / w.width) + 0.5;
  const army = makeArmy(w, { kingdomId: kingdom.id, kind: 'field', homeCityId: city.id, x: cx, y: cy, state: 'idle', objective: 'attack' });
  for (let i = 0; i < count; i++) {
    const p = createPerson(w, { city, ageYears: 24, attr: { wu: 55, zhi: 50, zheng: 50, mei: 50, ye: 50, jian: 55 } });
    addUnitToArmy(w, army, p, i === 0);
    if (i === 0) army.leaderId = p.id;
  }
  return army;
}

test('v0.19.x 版本号与 package.json / sw.js 同步维护', () => {
  const [vMaj, vMin] = APP_VERSION.split('.').map(Number);
  assert.ok(vMaj > 0 || vMin >= 19, `预期 >= 0.19，实际 ${APP_VERSION}`);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.version, APP_VERSION);
  const sw = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
  assert.ok(sw.includes(`civilbox-v${APP_VERSION}-`), 'sw.js CACHE 应同步版本号');
});

test('5 类原版战争配置矩阵（WarTypeLibrary）：同盟卷入、全战与可否密议息兵完全一致', () => {
  assert.equal(Object.keys(WAR_TYPES).length, 5);

  const normal = getWarTypeAsset('conquest');
  assert.equal(normal.allianceJoin, true);
  assert.equal(normal.totalWar, false);
  assert.equal(normal.canEndWithPlot, true);
  assert.equal(getWarTypeAsset('normal').id, 'conquest');

  const spite = getWarTypeAsset('spite');
  assert.equal(spite.allianceJoin, false);
  assert.equal(spite.forcedWar, true);
  assert.equal(spite.totalWar, true);
  assert.equal(spite.canEndWithPlot, false);

  const rebellion = getWarTypeAsset('rebellion');
  assert.equal(rebellion.allianceJoin, false);
  assert.equal(rebellion.rebellion, true);
  assert.equal(rebellion.kingdomForNameAttacker, false);
  assert.equal(rebellion.canEndWithPlot, true);

  const inspire = getWarTypeAsset('inspire');
  assert.equal(inspire.allianceJoin, false);
  assert.equal(inspire.rebellion, true);
  assert.equal(inspire.kingdomForNameAttacker, false);
  assert.equal(inspire.canEndWithPlot, true);

  const whisper = getWarTypeAsset('whisper');
  assert.equal(whisper.allianceJoin, true);
  assert.equal(whisper.totalWar, false);
  assert.equal(whisper.canEndWithPlot, false);
  assert.equal(getWarTypeAsset('whisper_of_war').id, 'whisper');

  assert.equal(warCanEndWithPlot({ type: 'conquest' }), true);
  assert.equal(warCanEndWithPlot({ type: 'rebellion' }), true);
  assert.equal(warCanEndWithPlot({ type: 'inspire' }), true);
  assert.equal(warCanEndWithPlot({ type: 'whisper' }), false);
  assert.equal(warCanEndWithPlot({ type: 'spite' }), false);
});

test('战争发动（isWarNeeded + getWarTarget + tryPlotWar）：5年冷却、>10兵、800影响力、选最近弱于己且关系<0目标、只开 conquest', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 20 });
  w.wars = [];
  w.warById = new Map();
  w.plots = [];
  w.plotById = new Map();
  w.alliances = [];
  w.allianceById = new Map();
  w.truces = {};

  const ks = w.kingdoms.filter((k) => k.alive && k.rulerId && w.getCity(k.capitalCityId)?.alive);
  assert.ok(ks.length >= 3, '应有至少 3 个存世国家');
  const [kA, kB, kC] = ks;
  const kingA = w.getPerson(kA.rulerId);
  kingA.role = 'king';
  kingA.age = 30;
  kingA.influence = 1000;
  kA.lastWarEndDay = -1;
  kA.foundedYear = 1;
  kB.foundedYear = 1;
  kC.foundedYear = 1;
  kA.techs = [...new Set([...(kA.techs || []), 'sailing'])];

  // 1) 兵力 <= 10 -> isWarNeeded 为 false
  giveWarriors(w, kA, WAR_MIN_WARRIORS);
  assert.equal(isWarNeeded(w, kA, { goodCitySites: [] }), false, '兵力 <= 10 不得开战');

  // 2) 兵力 > 10 且无空地 -> isWarNeeded 为 true
  giveWarriors(w, kA, 25);
  assert.equal(isWarNeeded(w, kA, { goodCitySites: [] }), true);

  // 3) 距上次终战 <= 5 年 -> isWarNeeded 为 false
  kA.lastWarEndDay = w.dayIndex - WAR_DIPLOMACY_TIMEOUT_YEARS * 360;
  assert.equal(isWarNeeded(w, kA, { goodCitySites: [] }), false, '终战 5 年冷却内不得开战');
  kA.lastWarEndDay = w.dayIndex - (WAR_DIPLOMACY_TIMEOUT_YEARS + 1) * 360;
  assert.equal(isWarNeeded(w, kA, { goodCitySites: [] }), true);

  // 4) getWarTarget：关系 >= 0 跳过；兵力比己强跳过；立国 < 5 年跳过；满足者取最近
  // 注：kC 与 kA 距离在补给可达范围内（可作为进攻目标），kB 距离过远无法维持补给到达，天然被新宣战条件排除
  giveWarriors(w, kB, 40); // 比 A 强（且补给不可达）
  giveWarriors(w, kC, 14);
  for (const other of ks) if (other.id !== kA.id) setRelation(w, kA.id, other.id, 20);
  assert.equal(getWarTarget(w, kA), null, '所有关系皆 >= 0 时无宣战目标');

  setRelation(w, kA.id, kB.id, -40);
  assert.equal(getWarTarget(w, kA), null, '兵力强于己方（且补给不可达）的敌国不选为目标');

  setRelation(w, kA.id, kC.id, -20);
  // 原版 item.getAge() < 5 跳过；getAge = 已过年数 + 1，故已过 3 年（getAge=4）拒绝，已过 4 年（getAge=5）可攻
  kC.foundedYear = w.year - (WAR_MIN_TARGET_AGE_YEARS - 2);
  assert.equal(getWarTarget(w, kA), null, '目标 getAge<5（已过 3 年）不得进攻');
  kC.foundedYear = w.year - (WAR_MIN_TARGET_AGE_YEARS - 1);
  assert.equal(getWarTarget(w, kA)?.id, kC.id, '目标 getAge=5（已过 4 年）即可被选为进攻目标');
  kC.foundedYear = 1;
  assert.equal(getWarTarget(w, kA)?.id, kC.id, '应选中关系<0、兵力弱于己、补给可达且满5年的中立国');

  // 5) 影响力不足 800 不发起；满 800 发起 conquest 谋划并扣除 800 影响力
  kingA.influence = NEW_WAR_PLOT_COST - 1;
  assert.equal(tryPlotWar(w, kingA, { goodCitySites: [] }), null);
  kingA.influence = 1000;
  const plot = tryPlotWar(w, kingA, { goodCitySites: [] });
  assert.ok(plot && plot.type === 'war');
  assert.equal(plot.warType, 'conquest', 'AI 宣战谋划只发起普通征服战 conquest，绝非 spite');
  assert.equal(plot.targetKingdomId, kC.id);
  assert.equal(kingA.influence, 1000 - NEW_WAR_PLOT_COST);

  // 6) 同盟内其他盟邦不可重复发起宣战谋划
  const al = formAlliance(w, kA, kB);
  assert.ok(al);
  assert.equal(canLaunchNewWarPlot(w, kB, { goodCitySites: [] }), false, '盟友已在谋划宣战时不得再启第二场宣战谋划');

  // 7) 若谋划途中与目标结为同盟，check_should_continue 应立即中止谋划
  joinAlliance(w, al, kC);
  stepPlotsDaily(w);
  assert.equal(w.plots.includes(plot), false, '与宣战目标结盟后应立即中止宣战谋划');
});

test('参战规则：conquest/whisper 拉双盟；叛乱仅拉友好盟友且二叛并入既有叛乱战；whisper 可令第三方加入既有战事或只退一国之盟', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 5, years: 22 });
  w.wars = [];
  w.warById = new Map();
  w.plots = [];
  w.plotById = new Map();
  w.alliances = [];
  w.allianceById = new Map();
  w.truces = {};

  const ks = w.kingdoms.filter((k) => k.alive && k.cities.length >= 1);
  assert.ok(ks.length >= 4, `应有至少 4 国，实际 ${ks.length}`);
  const [kA, kB, kC, kD] = ks;

  // 1) 三国同盟 [kA, kB, kC]，对 kA -> kB 发动 whisperWar：
  //    原版 ActionLibrary.whisperOfWar：仅 kA 退出同盟，kB 与 kC 维持同盟，且 whisper 拉 kB 盟友 kC 参战！
  const al3 = formAlliance(w, kA, kB);
  joinAlliance(w, al3, kC);
  assert.equal(al3.members.length, 3);
  const wWhisper = godWhisperWar(w, kA.id, kB.id);
  assert.ok(wWhisper && wWhisper.type === 'whisper');
  assert.equal(getAllianceOf(w, kA.id), null, 'kA 应单独退出同盟');
  assert.equal(getAllianceOf(w, kB.id)?.id, al3.id, 'kB 与 kC 应继续维持同盟');
  assert.equal(getAllianceOf(w, kC.id)?.id, al3.id);
  assert.deepEqual(wWhisper.attackers, [kA.id]);
  assert.ok(wWhisper.defenders.includes(kB.id) && wWhisper.defenders.includes(kC.id), 'whisper 应拉入守方同盟 kC');

  // 2) kD 原本中立且与 kB 无共同敌人，对 kD -> kB 发动 whisperWar：
  //    原版 ActionLibrary.whisperOfWar：kD 直接加入既有战争 wWhisper 的攻方（与 kB 对立），不开第二场重复战事！
  const warCountBefore = w.wars.length;
  const joined = godWhisperWar(w, kD.id, kB.id);
  assert.equal(joined?.id, wWhisper.id, '应直接加入 kB 所在的既有战争，而非另起新战');
  assert.equal(w.wars.length, warCountBefore);
  assert.ok(wWhisper.attackers.includes(kD.id), 'kD 应加入攻方与 kB 为敌');
  assert.equal(isAtWarPair(w, kD.id, kB.id), true);
  assert.equal(isAtWarPair(w, kD.id, kC.id), true);

  // 清场测试叛乱参战：旧主 kA 与 kB（交好 >= 0）、kC（交恶 < 0）同盟
  makePeace(w, wWhisper, { keepOccupied: true, silent: true, allowLandCession: false });
  w.alliances = [];
  w.allianceById = new Map();
  w.truces = {};
  const alReb = formAlliance(w, kA, kB);
  joinAlliance(w, alReb, kC);
  setRelation(w, kB.id, kA.id, 30);
  setRelation(w, kC.id, kA.id, -25);

  // 为 kA 增设两座非都城池以便先后触发两起叛乱
  const freeTiles = [];
  for (let i = 0; i < w.map.owner.length && freeTiles.length < 2; i++) {
    if (w.map.owner[i] === -1 && (w.map.main[i] === 4 || w.map.main[i] === 5)) {
      if (!freeTiles.some((t) => Math.hypot((t % w.width) - (i % w.width), Math.floor(t / w.width) - Math.floor(i / w.width)) < 12)) {
        freeTiles.push(i);
      }
    }
  }
  assert.equal(freeTiles.length, 2);
  const sub1 = foundCity(w, { kingdom: kA, center: freeTiles[0], radius: 1, isColony: true });
  const sub2 = foundCity(w, { kingdom: kA, center: freeTiles[1], radius: 1, isColony: true });
  const rLord1 = createPerson(w, { city: sub1, ageYears: 28, role: 'lord', notable: true });
  const rLord2 = createPerson(w, { city: sub2, ageYears: 28, role: 'lord', notable: true });
  sub1.lordId = rLord1.id;
  sub2.lordId = rLord2.id;

  const reb1 = startRebellion(w, sub1, { actorId: rLord1.id });
  assert.ok(reb1 && reb1.war && reb1.war.type === 'rebellion');
  assert.equal(reb1.war.mainAttackerId, kA.id);
  assert.equal(reb1.war.mainDefenderId, reb1.kingdom.id);
  assert.ok(reb1.war.attackers.includes(kB.id), '对旧主交好（>=0）的盟邦 kB 应加入攻方平叛');
  assert.equal(reb1.war.attackers.includes(kC.id), false, '对旧主交恶（<0）的盟邦 kC 不得加入平叛');

  // 第二城再叛：直接加入同一场叛乱战的守方（不新建第二场叛乱战）
  const reb2 = startRebellion(w, sub2, { actorId: rLord2.id });
  assert.ok(reb2 && reb2.war);
  assert.equal(reb2.war.id, reb1.war.id, '旧主已陷叛乱战时，第二起叛乱应并入既有叛乱战守方');
  assert.ok(reb1.war.defenders.includes(reb1.kingdom.id) && reb1.war.defenders.includes(reb2.kingdom.id));
});

test('一对多灭国止战：消灭非主战盟邦继续交战；消灭主目标国（main_defender）当日即终结整场战争并写入冷却、停战与脱离战役', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 16 });
  w.wars = [];
  w.warById = new Map();
  w.alliances = [];
  w.allianceById = new Map();
  w.truces = {};
  w.battles = [];

  const ks = w.kingdoms.filter((k) => k.alive && k.cities.length >= 1);
  assert.ok(ks.length >= 4);
  const [kA, kMainD, kAlly1, kAlly2] = ks;

  // D + Ally1 + Ally2 结盟，A 向 D 宣战（1 vs 3）
  const alDef = formAlliance(w, kMainD, kAlly1);
  joinAlliance(w, alDef, kAlly2);
  const war = declareWar(w, kA.id, kMainD.id, 'conquest', { ignoreTruce: true });
  assert.ok(war);
  assert.equal(war.mainAttackerId, kA.id);
  assert.equal(war.mainDefenderId, kMainD.id);
  assert.equal(war.defenders.length, 3);

  // 1) 消灭非主战盟邦 kAlly1：剔除出活跃守方，但整场战争继续！
  for (const c of citiesOfKingdom(w, kAlly1)) {
    captureCity(w, null, c, { kingdomId: kA.id });
  }
  assert.equal(kAlly1.alive, false);
  updateWars(w);
  assert.equal(war.active, true, '仅消灭非主战盟邦时战争应继续');
  assert.equal(war.defenders.includes(kAlly1.id), false, '已亡非主战盟邦应从活跃名单剔除');
  assert.ok(war.allDefenders.includes(kAlly1.id), '战史全名单应保留已亡参战国');
  assert.ok(war.defenders.includes(kMainD.id) && war.defenders.includes(kAlly2.id));

  // 在 A 与存活盟邦 kAlly2 之间构造正在进行的战役、征军与围城占领进度
  const capA = w.getCity(kA.capitalCityId);
  const capAlly2 = w.getCity(kAlly2.capitalCityId);
  const armyA = makeFieldForce(w, kA, capA, 8);
  const armyAlly2 = makeFieldForce(w, kAlly2, capAlly2, 8);
  const liveBattle = startBattle(w, armyA, armyAlly2, { cityId: capAlly2.id });
  assert.ok(liveBattle && liveBattle.active);
  capAlly2.captureTicks = 45;
  capAlly2.beingCapturedBy = kA.id;

  // 2) 消灭主目标国 kMainD（main_defender），并推进 1 日（runDay）：
  //    原版 War.isActive() 当日即终结整场战争，即便 kAlly2 仍完好存活！
  const beforePeaceLogs = w.chronicle.filter((e) => e.type === 'peace').length;
  for (const c of citiesOfKingdom(w, kMainD)) {
    captureCity(w, null, c, { kingdomId: kA.id });
  }
  assert.equal(kMainD.alive, false);
  assert.equal(kAlly2.alive, true);
  runDay(w, { skipBattles: true });

  assert.equal(war.active, false, '消灭主守国（main_defender）后，1-vs-多整场战争必须当日立即结束');
  assert.equal(war.result.annihilation, true);
  assert.equal(war.result.endReason, 'main_defender_eliminated');
  assert.equal(isAtWarPair(w, kA.id, kAlly2.id), false, '存活盟邦应已停战');
  assert.equal(hasTruce(w, kA.id, kAlly2.id), true, '原版 endForSides：A 与存活盟邦间应写入 5 年停战期');
  assert.equal(kA.lastWarEndDay, w.dayIndex, 'A 应写入 lastWarEndDay 触发 5 年外交宣战冷却');
  assert.equal(kAlly2.lastWarEndDay, w.dayIndex, '存活盟邦也应写入 lastWarEndDay');
  assert.equal(liveBattle.active, false, '终战后 A 与盟邦间正在进行的战役应立即脱离');
  assert.equal(capAlly2.captureTicks, 0, '终战后盟邦城池的占领进度应清零');
  assert.equal(capAlly2.beingCapturedBy, null);
  assert.equal(armyA.alive, true, '无其他战事的征军不应原地蒸发，应转入归途');
  assert.equal(armyA.objective, 'return', '停战后的征军应接到返回都城命令');
  assert.equal(armyAlly2.alive, true, '盟邦征军不应原地蒸发，应转入归途');
  assert.equal(armyAlly2.objective, 'return', '盟邦征军应接到返回都城命令');
  assert.equal(w.chronicle.filter((e) => e.type === 'peace').length, beforePeaceLogs, '灭国止战不得误记「停战议和」');
});

test('宿怨总战（spite / total_war）：退盟独战天下、消灭单个守方不终战、不可靠 stop_war 议和、唯主攻亡或天下仅余 1 国终战', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 16 });
  w.wars = [];
  w.warById = new Map();
  w.alliances = [];
  w.allianceById = new Map();
  w.truces = {};

  const ks = w.kingdoms.filter((k) => k.alive && k.cities.length >= 1);
  assert.ok(ks.length >= 3);
  const [kA, kB, kC] = ks;
  const al = formAlliance(w, kA, kB);
  assert.ok(al && getAllianceOf(w, kA.id)?.id === al.id);

  assert.ok(Object.keys(GODBOX).includes('spiteWar'));
  assert.ok(Object.keys(GODBOX).includes('friendship'));

  const war = godSpiteWar(w, kA.id);
  assert.ok(war && war.active);
  assert.equal(war.type, 'spite');
  assert.equal(isTotalWar(war), true);
  assert.equal(war.mainAttackerId, kA.id);
  assert.equal(war.mainDefenderId, null);
  assert.equal(getAllianceOf(w, kA.id), null, '发动宿怨总战前攻方须先退出同盟');

  // 动态与天下所有其余国家敌对，但守方彼此不敌对
  assert.equal(isAtWarPair(w, kA.id, kB.id), true);
  assert.equal(isAtWarPair(w, kA.id, kC.id), true);
  assert.equal(isAtWarPair(w, kB.id, kC.id), false, '宿怨总战守方彼此并非敌对');
  assert.ok(getWarDefenders(w, war).includes(kB.id) && getWarDefenders(w, war).includes(kC.id));
  assert.equal(warEnemyKingdoms(w, kA.id).has(kC.id), true);
  assert.equal(warEnemyKingdoms(w, kC.id).has(kA.id), true);

  // 重复对同一国发动宿怨总战被拒
  assert.equal(startTotalWar(w, kA.id), null);

  // 宿怨总战不可靠 stop_war 谋划结束
  w.dayIndex = war.startDay + 15 * 360;
  const kingA = w.getPerson(kA.rulerId);
  if (kingA) {
    kingA.role = 'king';
    kingA.age = 30;
    kingA.influence = 500;
    assert.equal(canStartStopWarPlot(w, war, kA, kingA), false, '宿怨总战不可通过 stop_war 议和');
  }

  // 战报与 UI 渲染对 mainDefenderId = null 的总战无异常
  const rep = warReport(w, war);
  assert.ok(rep.totals.defenders.pop > 0);
  const html = renderSheet({ world: w, ui: { sheet: { kind: 'war', id: war.id, tab: 'war' }, sheetStack: [], speed: 1, paused: false } });
  assert.ok(html.includes('宿怨总战'));

  // 消灭单个守方 kB：总战绝不结束！
  for (const c of citiesOfKingdom(w, kB)) captureCity(w, null, c, { kingdomId: kA.id });
  assert.equal(kB.alive, false);
  updateWars(w);
  assert.equal(war.active, true, 'total_war 中消灭单个守方后战争必须继续');
  assert.equal(isAtWarPair(w, kA.id, kC.id), true);

  // 单个守方无法用 friendship 单独退出总战；对主攻国发动 friendship 则终结总战
  assert.equal(godFriendship(w, kC.id), null, '守方不可单独退出 total_war');
  const ended = godFriendship(w, kA.id);
  assert.ok(ended && ended.ended === true);
  assert.equal(war.active, false, '主攻国退出宿怨总战应终结整场总战');
});

test('单国/同盟脱战（removeKingdomFromWar / godFriendship）：非主战盟邦脱战余部继续，主战国脱战整战终结', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 16 });
  w.wars = [];
  w.warById = new Map();
  w.alliances = [];
  w.allianceById = new Map();
  w.truces = {};

  const ks = w.kingdoms.filter((k) => k.alive && k.cities.length >= 1);
  assert.ok(ks.length >= 4);
  const [kA, kD, kAlly1, kAlly2] = ks;

  const al = formAlliance(w, kD, kAlly1);
  joinAlliance(w, al, kAlly2);
  const war = declareWar(w, kA.id, kD.id, 'conquest', { ignoreTruce: true });
  assert.equal(war.defenders.length, 3);

  // 1) 仅移除非主战盟邦 kAlly1：kAlly1 获得停战期与 lastWarEndDay，其余 [kD, kAlly2] 继续与 kA 交战
  assert.equal(removeKingdomFromWar(w, war, kAlly1, { silent: true }), true);
  assert.equal(war.active, true, '非主战盟邦脱战后战争应继续');
  assert.equal(war.defenders.includes(kAlly1.id), false);
  assert.equal(isAtWarPair(w, kA.id, kAlly1.id), false);
  assert.equal(hasTruce(w, kA.id, kAlly1.id), true);
  assert.equal(kAlly1.lastWarEndDay, w.dayIndex);
  assert.equal(isAtWarPair(w, kA.id, kD.id), true);
  assert.equal(isAtWarPair(w, kA.id, kAlly2.id), true);

  // 2) 对与主守国 kD 同盟的 kAlly2 施展 godFriendship（原版 eventFriendship 撤出整个同盟含主守国 kD）：整战终结！
  const res = godFriendship(w, kAlly2.id);
  assert.ok(res && res.ended === true);
  assert.equal(war.active, false, '同盟脱战牵涉主守国时整场战事应立即终结');
  assert.equal(isAtWarPair(w, kA.id, kD.id), false);
  assert.equal(hasTruce(w, kA.id, kD.id), true);
});
