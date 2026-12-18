import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTestWorld } from './helpers.mjs';
import { APP_VERSION } from '../src/core/version.js';
import { maxCitiesFor, kingCityLimitBonus } from '../src/sim/economy.js';
import {
  declareWar, makePeace, updateWars, captureCity, tryPeaceLandCession,
  WAR_STOP_MIN_AGE_YEARS, WAR_TRUCE_YEARS, DEFAULT_PEACE_LAND_CESSION_CHANCE,
  kingdomWarriorsCount, hasTruce,
} from '../src/sim/war.js';
import {
  canStartStopWarPlot, tryPlotStopWar, stepPlotsDaily,
  STOP_WAR_PLOT_COST, STOP_WAR_PLOT_MONTHS,
} from '../src/sim/plots.js';
import { addUnitToArmy, ensureGarrison, raiseFieldArmy } from '../src/sim/armies.js';
import { createPerson } from '../src/entities/person.js';
import { foundCity, citiesOfKingdom, claimTile } from '../src/entities/city.js';
import {
  CITY_CORE_RADIUS, isInCityCore, isTileStealable,
  updateWartimeBorderPush, stepArmyBorderPush,
} from '../src/sim/border_war.js';
import { renderSheet } from '../src/ui/views.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('v0.17+ 版本号与 package.json / sw.js 同步维护', () => {
  const [maj, min] = APP_VERSION.split('.').map(Number);
  assert.ok(maj > 0 || min >= 17, `预期 >= 0.17，实际 ${APP_VERSION}`);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.version, APP_VERSION);
  const sw = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
  assert.ok(sw.includes(`civilbox-v${APP_VERSION}-`), 'sw.js CACHE 应同步版本号');
});

test('国家城市上限随国王政务变化，且国家面板显示 n/m 并在超限时标红', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 30 });
  const k = w.kingdoms.find((x) => x.alive && x.rulerId && x.cities.length >= 2);
  assert.ok(k, '应存在有君主且多城的国家');
  const king = w.getPerson(k.rulerId);
  assert.ok(king && king.alive);

  k.stage = 'kingdom';
  k.techs = [];
  king.attr.zheng = 15; // 昏主 +0 -> 3 + 0 = 3
  assert.equal(kingCityLimitBonus(king), 0);
  assert.equal(maxCitiesFor(k, w), 3);

  king.attr.zheng = 85; // 大才 +4 -> 3 + 4 = 7
  assert.equal(kingCityLimitBonus(king), 4);
  assert.equal(maxCitiesFor(k, w), 7);

  // 未超限（n <= m）：显示 n/m 且不加 is-danger
  const appMock = {
    world: w,
    ui: {
      sheet: { kind: 'kingdom', id: k.id, tab: 'overview' },
      sheetStack: [],
      speed: 1,
      paused: false,
    },
  };
  const liveN = citiesOfKingdom(w, k).length;
  const htmlNormal = renderSheet(appMock);
  assert.ok(htmlNormal.includes(`<div class="stat-value">${liveN}/7</div>`), `正常态应显示 ${liveN}/7`);
  assert.ok(!htmlNormal.includes(`stat-value is-danger">${liveN}/7`), '未超限不应标红');

  // 超限（n > m）：将国王降为昏主且设阶段为 tribe（上限 1），确保 liveN >= 2 > 1
  k.stage = 'tribe';
  king.attr.zheng = 10;
  assert.equal(maxCitiesFor(k, w), 1);
  assert.ok(liveN > 1);
  const htmlOver = renderSheet(appMock);
  assert.ok(htmlOver.includes(`<div class="stat-value is-danger">${liveN}/1</div>`), `超限应标红显示 ${liveN}/1`);
  assert.ok(htmlOver.includes(`aside is-danger">${liveN}/1 城`), '治下城市栏超限也应标红');
});

test('求和算法：无早期超时停火，须满 10 年+无攻城交锋+100影响力+24月谋划（不再要求2倍兵力）', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 20 });
  w.plots = [];
  w.plotById = new Map();
  w.truces = {};
  w.battles = [];
  const ks = w.kingdoms.filter((k) => k.alive && k.rulerId && w.getCity(k.capitalCityId)?.alive);
  assert.ok(ks.length >= 2);
  const [a, b] = ks;
  const kingA = w.getPerson(a.rulerId);
  const kingB = w.getPerson(b.rulerId);
  kingA.role = 'king';
  kingB.role = 'king';
  kingA.age = 30;
  kingB.age = 30;
  kingA.influence = 500;
  kingB.influence = 500;

  const war = declareWar(w, a.id, b.id, 'conquest', { ignoreTruce: true });
  war.attackers = [a.id];
  war.defenders = [b.id];
  war.mainAttackerId = a.id;
  war.mainDefenderId = b.id;

  // 1) 取消 42 月强制超时：推进至开战 8 年且高分，updateWars 绝不提前强行停战
  war.score = 95;
  w.dayIndex = war.startDay + 8 * 360;
  updateWars(w);
  assert.equal(war.active, true, '开战 8 年（未灭国）不应被 updateWars 超时强行停战');

  // 给 A 凑足 2 倍以上兵力，清空 B 军队，测试每一项原版门控
  for (const ar of w.armies) {
    if (ar.alive && (ar.kingdomId === a.id || ar.kingdomId === b.id)) ar.units = [];
  }
  const capA = w.getCity(a.capitalCityId);
  const capB = w.getCity(b.capitalCityId);
  const gA = ensureGarrison(w, capA);
  const gB = ensureGarrison(w, capB);
  for (let i = 0; i < 20; i++) addUnitToArmy(w, gA, createPerson(w, { city: capA, ageYears: 24 }), false);
  for (let i = 0; i < 8; i++) addUnitToArmy(w, gB, createPerson(w, { city: capB, ageYears: 24 }), false);
  assert.equal(kingdomWarriorsCount(w, a.id), 20);
  assert.equal(kingdomWarriorsCount(w, b.id), 8);

  // 2) 原版 current.getAge() <= 10 拒绝：getAge = 已过年数 + 1，故已过 >=10 年即可（差 1 日仍拒绝）
  w.dayIndex = war.startDay + WAR_STOP_MIN_AGE_YEARS * 360 - 1;
  assert.equal(canStartStopWarPlot(w, war, a, kingA), false, '已过未满 10 年不得发起求和');
  w.dayIndex = war.startDay + WAR_STOP_MIN_AGE_YEARS * 360; // 正好 10 年（getAge=11）
  assert.equal(canStartStopWarPlot(w, war, a, kingA), true, '已过满 10 年（getAge=11）即可发起求和');

  // 3) 战龄 > 10 年后，依次验证各项阻断条件
  w.dayIndex = war.startDay + (WAR_STOP_MIN_AGE_YEARS + 1) * 360;

  // 3a) 弱势方（8 < 20*2）在满 10 年且无交锋时同样可发起求和（已取消 2 倍兵力门槛）
  assert.equal(canStartStopWarPlot(w, war, b, kingB), true, '不再要求 2 倍兵力优势，弱势方也可发起求和');

  // 3b) 影响力不足 100 不能发起
  kingA.influence = STOP_WAR_PLOT_COST - 1;
  assert.equal(canStartStopWarPlot(w, war, a, kingA), false, '影响力不足 100 不得发起求和');
  kingA.influence = 300;

  // 3c) 正在攻城（captureTicks > 0）不能发起
  capB.captureTicks = 25;
  capB.beingCapturedBy = a.id;
  assert.equal(canStartStopWarPlot(w, war, a, kingA), false, '正在攻占敌城时不得发起求和');
  capB.captureTicks = 0;
  capB.beingCapturedBy = null;

  // 3d) 有正在进行的战役时不能发起
  w.battles.push({ id: 999, active: true, sides: [{ kingdomId: a.id }, { kingdomId: b.id }] });
  assert.equal(canStartStopWarPlot(w, war, a, kingA), false, '两军交锋期间不得发起求和');
  w.battles.pop();

  // 3e) 驱虎吞狼（whisper）不可用 stop_war 结束
  war.type = 'whisper';
  assert.equal(canStartStopWarPlot(w, war, a, kingA), false, 'whisper 战争不可靠 AI 密议息兵结束');
  war.type = 'conquest';

  // 4) 条件全满足 -> 优势方国王消耗 100 影响力发起 24 个月 stop_war 谋划
  assert.equal(canStartStopWarPlot(w, war, a, kingA), true);
  const plot = tryPlotStopWar(w, kingA);
  assert.ok(plot && plot.type === 'stop_war', '应成功发起原版 stop_war 谋划');
  assert.equal(kingA.influence, 200, '应扣除 100 影响力');
  assert.equal(plot.progressMaxDays, STOP_WAR_PLOT_MONTHS * 30, '谋划周期应为原版 24 个月（720 日）');

  // 5) 谋划期满后自动停战，保留已攻占城池，并设 5 年停战期
  w.dayIndex = plot.createdDay + plot.progressMaxDays;
  stepPlotsDaily(w);
  assert.equal(war.active, false, '24 个月期满后战争应结束');
  assert.equal(hasTruce(w, a.id, b.id), true, '和谈后应进入停战期');
  assert.equal(w.truces[a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`], w.dayIndex + WAR_TRUCE_YEARS * 360);
});

test('GodBox 败者割地机制：默认 25% 概率、保底 1 城豁免首都、割让距胜方都城最近城且原城主下野', () => {
  assert.equal(DEFAULT_PEACE_LAND_CESSION_CHANCE, 0.25);
  const w = makeTestWorld({ seed: 77, width: 128, height: 192, bands: 2, years: 2 });
  assert.equal(w.raceLaws.peaceCession, 0.25, '默认世界法则和谈割地概率应为 25%');

  const ks = w.kingdoms.filter((k) => k.alive);
  assert.ok(ks.length >= 2);
  const [winner, loser] = ks;
  const winCap = w.getCity(winner.capitalCityId);
  const loseCap = w.getCity(loser.capitalCityId);
  assert.ok(winCap && loseCap);

  // 为败方在地图上找两处可建城的空地：一处距胜方都城较近（nearCity），一处较远（farCity）
  const map = w.map;
  const W = map.width;
  const distToWinCap = (idx) => Math.hypot((idx % W) - (winCap.center % W), Math.floor(idx / W) - Math.floor(winCap.center / W));
  const freeLand = [];
  for (let i = 0; i < map.owner.length; i++) {
    if (map.owner[i] === -1 && (map.main[i] === 4 || map.main[i] === 5)) {
      const dWin = distToWinCap(i);
      const dLose = Math.hypot((i % W) - (loseCap.center % W), Math.floor(i / W) - Math.floor(loseCap.center / W));
      if (dWin > 6 && dLose > 6) freeLand.push({ i, dWin });
    }
  }
  freeLand.sort((x, y) => x.dWin - y.dWin);
  assert.ok(freeLand.length >= 20);
  const nearTile = freeLand[0].i;
  const farTile = freeLand[freeLand.length - 1].i;
  assert.ok(distToWinCap(nearTile) + 2 < distToWinCap(farTile), '应选出距离明显有别的近/远两地');

  // 1) 先测试保底原则：败方只有 1 座城（首都）时即使 100% 概率也绝不割地
  assert.equal(citiesOfKingdom(w, loser).length, 1);
  const warSingle = declareWar(w, winner.id, loser.id, 'conquest', { ignoreTruce: true, silentLog: true });
  warSingle.casualties[loser.id] = 200; // 确保 winner 评分远高
  const singleRes = tryPeaceLandCession(w, warSingle, { landCessionChance: 1, silent: true });
  assert.equal(singleRes, null, '败方仅余 1 城时严格保底，不得割地');
  assert.equal(loseCap.kingdomId, loser.id, '首都绝不被割让');
  warSingle.active = false;

  // 2) 给败方新增 nearCity 与 farCity，并为 nearCity 指派在位城主
  const nearCity = foundCity(w, { kingdom: loser, center: nearTile, radius: 1, isColony: true });
  const farCity = foundCity(w, { kingdom: loser, center: farTile, radius: 1, isColony: true });
  const oldLord = createPerson(w, { city: nearCity, ageYears: 32, role: 'lord' });
  nearCity.lordId = oldLord.id;

  const war = declareWar(w, winner.id, loser.id, 'conquest', { ignoreTruce: true, silentLog: true });
  war.attackers = [winner.id];
  war.defenders = [loser.id];
  war.mainAttackerId = winner.id;
  war.mainDefenderId = loser.id;
  war.casualties[loser.id] = 300; // 攻方大胜

  const beforeCedeLogs = w.chronicle.filter((e) => e.title === '和谈割地').length;
  makePeace(w, war, { keepOccupied: true, landCessionChance: 1 });

  assert.ok(war.cededCity, '100% 概率下应触发和谈割地');
  assert.equal(war.cededCity.cityId, nearCity.id, '应割让败方距战胜国首都最近的非首都城池');
  assert.equal(nearCity.kingdomId, winner.id, '被割让城市应归属战胜国');
  assert.equal(farCity.kingdomId, loser.id, '较远非首都城池不应被误割');
  assert.equal(loseCap.kingdomId, loser.id, '败方首都豁免割地');
  assert.equal(nearCity.lordId, null, '割让后原城主应被撤职');
  assert.equal(oldLord.role, 'citizen', '原城主应自动下野为平民');
  assert.equal(w.chronicle.filter((e) => e.title === '和谈割地').length, beforeCedeLogs + 1, '应写入史记「和谈割地」');
  assert.ok(war.occupied.some((o) => o.cityId === nearCity.id && o.ceded && o.peaceCession), '战报城池得失应记录割让');

  // 3) 默认 25% 概率分布校验（400 次独立试验，期望 100 次，合理区间 65~135）
  let hits = 0;
  for (let t = 0; t < 400; t++) {
    // 每次还原 nearCity 归败方
    nearCity.kingdomId = loser.id;
    if (!loser.cities.includes(nearCity.id)) loser.cities.push(nearCity.id);
    winner.cities = winner.cities.filter((id) => id !== nearCity.id);
    const dummyWar = {
      id: 10000 + t,
      attackers: [winner.id],
      defenders: [loser.id],
      mainAttackerId: winner.id,
      mainDefenderId: loser.id,
      casualties: { [loser.id]: 200 },
      occupied: [],
    };
    const r = tryPeaceLandCession(w, dummyWar, { silent: true });
    if (r) hits++;
  }
  assert.ok(hits >= 65 && hits <= 135, `25% 默认割地概率在 400 次中应约命中 100 次，实际 ${hits}`);
});

test('城市核心保护半径（CITY_CORE_RADIUS = 4.5）：战时边境倾轧与大军踏境均不得触及城心核心区', () => {
  assert.equal(CITY_CORE_RADIUS, 4.5);
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 2, years: 20 });
  const ks = w.kingdoms.filter((k) => k.alive);
  assert.ok(ks.length >= 2);
  const [kA, kB] = ks;
  const cityA = w.getCity(kA.capitalCityId);
  const cityB = w.getCity(kB.capitalCityId);
  assert.ok(cityA && cityB);

  const map = w.map;
  const W = map.width;
  const bx = cityB.center % W;
  const by = Math.floor(cityB.center / W);

  // 在距离 B 城 10~14 格处放置一座真实相邻敌城（保证位于 maxReach 内），使两城直接接壤
  let nearEnemyCenter = -1;
  for (let dy = -13; dy <= 13 && nearEnemyCenter < 0; dy++) {
    for (let dx = -13; dx <= 13 && nearEnemyCenter < 0; dx++) {
      const d = Math.hypot(dx, dy);
      if (d < 9.5 || d > 13) continue;
      const tx = bx + dx;
      const ty = by + dy;
      if (tx < 2 || ty < 2 || tx >= W - 2 || ty >= map.height - 2) continue;
      const ti = ty * W + tx;
      if ((map.main[ti] === 4 || map.main[ti] === 5) && map.building[ti] === -1) nearEnemyCenter = ti;
    }
  }
  assert.ok(nearEnemyCenter >= 0, '应在 B 城附近找到可筑敌城的平地');
  const forwardA = foundCity(w, { kingdom: kA, center: nearEnemyCenter, radius: 2, isColony: true });
  // 给前沿敌城填充居民与守军，保证其满足倾轧发动条件
  const gA = ensureGarrison(w, forwardA);
  for (let i = 0; i < 36; i++) addUnitToArmy(w, gA, createPerson(w, { city: forwardA, ageYears: 24 }), false);
  forwardA.pop = 36;

  // 确保 B 城拥有完整核心区（<= 4.5）与部分外围领土（4.5~6.2 格），并将紧邻 B 外围的一圈格划给前沿敌城形成贴脸战线
  const coreTilesB = [];
  const outerTilesB = [];
  for (let dy = -7; dy <= 7; dy++) {
    for (let dx = -7; dx <= 7; dx++) {
      const tx = bx + dx;
      const ty = by + dy;
      if (tx < 1 || ty < 1 || tx >= W - 1 || ty >= map.height - 1) continue;
      const ti = ty * W + tx;
      if (map.main[ti] <= 2 || map.main[ti] === 7) continue;
      const d = Math.hypot(dx, dy);
      if (d <= CITY_CORE_RADIUS) {
        if (map.owner[ti] !== cityB.id) claimTile(w, cityB, ti, { steal: true });
        if (map.owner[ti] === cityB.id) coreTilesB.push(ti);
      } else if (d <= 6.2) {
        if (map.owner[ti] !== cityB.id) claimTile(w, cityB, ti, { steal: true });
        if (map.owner[ti] === cityB.id && map.building[ti] === -1) outerTilesB.push(ti);
      } else if (d <= 7.5 && map.building[ti] === -1) {
        claimTile(w, forwardA, ti, { steal: true });
      }
    }
  }
  assert.ok(coreTilesB.length >= 25, `B 城核心区应有足够陆地格（实际 ${coreTilesB.length}）`);
  assert.ok(outerTilesB.length >= 10, `B 城核心外应有可倾轧外围格（实际 ${outerTilesB.length}）`);

  // 逐格断言核心区内全部不可偷、核心外无建筑格可偷
  for (const ti of coreTilesB) {
    assert.equal(isInCityCore(map, ti, cityB), true);
    assert.equal(isTileStealable(w, ti, cityB), false, '城心核心半径内的地块绝不可被倾轧');
  }
  assert.ok(outerTilesB.some((ti) => isTileStealable(w, ti, cityB)), '核心半径外无建筑地块应可被正常倾轧');

  // 宣战并让前沿敌城重兵长期倾轧 B 城（25 个月）+ 派野战大军直接踩在 B 城核心区边缘执行 stepArmyBorderPush
  declareWar(w, kA.id, kB.id, 'conquest', { ignoreTruce: true, silentLog: true });
  for (let m = 0; m < 25; m++) updateWartimeBorderPush(w);

  const coreEdge = coreTilesB.find((ti) => {
    const d = Math.hypot((ti % W) - bx, Math.floor(ti / W) - by);
    return d >= 3.2 && d <= CITY_CORE_RADIUS && map.building[ti] === -1;
  }) || cityB.center;
  const units = [];
  for (let i = 0; i < 12; i++) units.push({ pid: createPerson(w, { city: forwardA, ageYears: 24 }).id, isLeader: i === 0 });
  w.armies.push({
    id: w.nextId('army'),
    kingdomId: kA.id,
    homeCityId: forwardA.id,
    kind: 'field',
    state: 'marching',
    objective: 'attack',
    x: (coreEdge % W) + 0.5,
    y: Math.floor(coreEdge / W) + 0.5,
    units,
    alive: true,
  });
  for (let s = 0; s < 5; s++) stepArmyBorderPush(w);

  // 核心区内每一格都必须完好归属 B 城，一格不可被倾轧！
  for (const ti of coreTilesB) {
    assert.equal(map.owner[ti], cityB.id, `核心区地块 ${ti}（距城心 ${Math.hypot((ti % W) - bx, Math.floor(ti / W) - by).toFixed(2)}）不得被倾轧`);
  }
  // 同时核心外围确实发生了倾轧
  const lostOuter = outerTilesB.filter((ti) => map.owner[ti] !== cityB.id).length;
  assert.ok(lostOuter > 0, '核心半径外围领土在战时倾轧中应正常被蚕食');
});

test('城邦单道细径拓扑不形成大块 2x2 泥块，且渲染器不再绘制城内装饰性假小人', () => {
  const w = makeTestWorld({ seed: 42, width: 128, height: 192, bands: 4, years: 30 });
  const map = w.map;
  const W = map.width;
  const H = map.height;
  let roadTiles = 0;
  let cityTiles = 0;
  let quads2x2 = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (map.owner[i] !== -1) cityTiles++;
      if ((map.road[i] || 0) > 0) {
        roadTiles++;
        if (x + 1 < W && y + 1 < H
          && map.road[i + 1] > 0 && map.road[i + W] > 0 && map.road[i + W + 1] > 0) {
          quads2x2++;
        }
      }
    }
  }
  assert.ok(roadTiles > 100, `应正常生成城邦小径网（实际 ${roadTiles} 格）`);
  const ratio = roadTiles / Math.max(1, cityTiles);
  assert.ok(ratio < 0.22, `路面占比应克制轻盈（<22%），当前 ${(ratio * 100).toFixed(1)}%`);
  assert.ok(quads2x2 <= Math.max(4, Math.floor(roadTiles * 0.04)), `2×2 实心路块应极少，当前 ${quads2x2}/${roadTiles}`);

  const rendererSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/render/renderer.js'), 'utf8');
  assert.equal(rendererSrc.includes("'citizen'"), false, '渲染器不应再绘制城内装饰性假小人');
});
