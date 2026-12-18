// 战役模拟：军队由个体点组成，不区分兵种；战力由每个人的属性/天赋、将领、阵型与局部遭遇决定
// 局部以少胜多的可能来自：方阵内个体集中、长蛇阵只能逐段接敌、局部人数差导致士气崩溃
import { baseBattleStats } from '../entities/person.js';
import { techsUnlockedEffects } from '../data/techs.js';
import { formationOffsets, placeOffsets, FORMATIONS } from './formation.js';
import { killPerson } from './lifecycle.js';
import { addPersonPrestige } from './prestige.js';
import { activeWonderEffects } from './wonders.js';
import { logEvent } from './events.js';
import { clamp } from '../core/util.js';
import { TILE } from '../core/constants.js';

function sideMeta(world, army) {
  const k = world.getKingdom(army.kingdomId);
  const eff = techsUnlockedEffects(k?.techs || []);
  const home = world.getCity(army.homeCityId);
  const quality = home?.local?.armyQuality || 0;
  const smith = home?.local?.armyAtk || 0;
  const wonderArmyMul = activeWonderEffects(world, k).armyPowerMul || 0;
  const leaderP = army.leaderId ? world.getPerson(army.leaderId) : null;
  return {
    armyId: army.id,
    kingdomId: k?.id || 0,
    kingdomName: k?.name || '无主',
    color: k?.color || '#888888',
    leaderPid: leaderP?.id || null,
    leaderName: leaderP?.name || '无将',
    leaderWu: leaderP?.attr.wu || 40,
    leaderZhi: leaderP?.attr.zhi || 40,
    formation: army.formation || 'block',
    kind: army.kind || 'field',
    eff, quality, smith, wonderArmyMul,
    supply: army.supply ?? 60,
  };
}

function buildBattleUnits(world, army, sideIndex, centerX, centerY, angle, meta, offsets) {
  const n = army.units.length;
  const placed = placeOffsets(offsets, centerX, centerY, angle, 0.25, world.rng);
  const out = [];
  for (let i = 0; i < n; i++) {
    const au = army.units[i];
    const p = world.getPerson(au.pid);
    if (!p || !p.alive) continue;
    const base = baseBattleStats(world, p);
    const isLeader = !!au.isLeader || meta.leaderPid === p.id;
    const atk = base.atk * (1 + (meta.eff.armyAtkMul || 0) + meta.quality + meta.smith + (meta.wonderArmyMul || 0)) * (isLeader ? 1.15 : 1);
    const def = base.def * (1 + (meta.eff.armyDefMul || 0) + meta.quality * 0.5 + (meta.wonderArmyMul || 0)) * (isLeader ? 1.1 : 1);
    const maxHp = Math.round(base.maxHp * 0.62 * (isLeader ? 1.3 : 1));
    const startMorale = Math.max(35, (FORMATIONS[army.formation || 'block']?.morale ?? 95) - (meta.supply <= 0 ? 22 : 0));
    const chargeBase = { block: 0.2, line: 0.16, column: 0.08, wedge: 0.34, circle: 0.05 }[army.formation || 'block'] ?? 0.12;
    const chargeMul = 1 + chargeBase + (isLeader ? 0.12 + (meta.leaderWu || 40) * 0.001 : (meta.leaderWu || 40) * 0.0006);
    out.push({
      pid: p.id,
      armyId: army.id,
      side: sideIndex,
      isLeader,
      slot: offsets[i] ? { dx: offsets[i].dx, dy: offsets[i].dy } : { dx: 0, dy: 0 },
      x: placed[i]?.x ?? centerX,
      y: placed[i]?.y ?? centerY,
      fx: Math.cos(angle),
      fy: Math.sin(angle),
      hp: maxHp,
      maxHp,
      atk,
      def,
      wu: p.attr.wu,
      stamina: 100,
      morale: startMorale,
      cd: world.rng.range(0, 0.6),
      state: 'fight', // fight | rout | dead | escaped
      flash: 0,
      swing: 0,
      rallied: false,
      chargeMul,
      deadT: 0,
      vx: 0,
      vy: 0,
      wanderSeed: world.rng.range(0, Math.PI * 2),
      resolve: world.rng.range(0.85, 1.15),
      luck: world.rng.range(0.9, 1.1),
      nextShock: world.rng.range(4, 9),
    });
  }
  return out;
}

export function armyDisplayName(world, army) {
  if (!army) return '';
  const k = world.getKingdom(army.kingdomId);
  const leader = army.leaderId ? world.getPerson(army.leaderId) : null;
  const kindName = army.kind === 'garrison' ? '守军' : (leader ? `${leader.name}军` : '征军');
  return `${k?.name || ''}·${kindName}`;
}

/** 开始战役 */
export function startBattle(world, armyA, armyB, opts = {}) {
  if (!armyA || !armyB || !armyA.alive || !armyB.alive) return null;
  if (armyA.id === armyB.id) return null;
  if (armyA.battleId || armyB.battleId) return null;
  if (!armyA.units.length || !armyB.units.length) return null;
  const rng = world.rng;

  // 阵型按“前锋线相距约 1.1 格”布置：长蛇等纵深不会绕过对方，只会以正面接敌
  const offsA = formationOffsets(armyA.units.length, armyA.formation || 'block');
  const offsB = formationOffsets(armyB.units.length, armyB.formation || 'block');
  const extent = (offs) => offs.reduce((m, o) => Math.max(m, o.dy), 0);
  const maxDyA = extent(offsA);
  const maxDyB = extent(offsB);
  let mx0 = (armyA.x + armyB.x) / 2;
  let my0 = (armyA.y + armyB.y) / 2;
  // 战场中心若落在山脉/深水，挪到最近的可行走陆地
  {
    const mw = world.map.width;
    const mh = world.map.height;
    const cx0 = Math.max(0, Math.min(mw - 1, Math.floor(mx0)));
    const cy0 = Math.max(0, Math.min(mh - 1, Math.floor(my0)));
    const okTile = (i) => world.map.main[i] >= 3 && world.map.main[i] <= 6;
    if (!okTile(cy0 * mw + cx0)) {
      let found = false;
      for (let r = 1; r <= 9 && !found; r++) {
        for (let dy = -r; dy <= r && !found; dy++) {
          for (let dx = -r; dx <= r && !found; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const nx = cx0 + dx;
            const ny = cy0 + dy;
            if (nx < 0 || ny < 0 || nx >= mw || ny >= mh) continue;
            if (okTile(ny * mw + nx)) {
              mx0 = nx + 0.5;
              my0 = ny + 0.5;
              found = true;
            }
          }
        }
      }
    }
  }
  let d = Math.hypot(armyB.x - armyA.x, armyB.y - armyA.y);
  let ux = 0;
  let uy = 1;
  if (d > 0.01) { ux = (armyB.x - armyA.x) / d; uy = (armyB.y - armyA.y) / d; }
  const gap = 1.1;
  const ax = mx0 - ux * (gap + maxDyA);
  const ay = my0 - uy * (gap + maxDyA);
  const bx = mx0 + ux * (gap + maxDyB);
  const by = my0 + uy * (gap + maxDyB);
  const angleA = Math.atan2(by - ay, bx - ax);
  const angleB = angleA + Math.PI;
  const metaA = sideMeta(world, armyA);
  const metaB = sideMeta(world, armyB);
  const unitsA = buildBattleUnits(world, armyA, 0, ax, ay, angleA, metaA, offsA);
  const unitsB = buildBattleUnits(world, armyB, 1, bx, by, angleB, metaB, offsB);
  if (!unitsA.length || !unitsB.length) return null;

  armyA.x = ax; armyA.y = ay;
  armyB.x = bx; armyB.y = by;
  const battle = {
    id: world.nextId('battle'),
    aId: armyA.id,
    bId: armyB.id,
    cityId: opts.cityId || null,
    ax, ay, bx, by,
    centerX: (ax + bx) / 2,
    centerY: (ay + by) / 2,
    time: 0,
    active: true,
    sides: [
      { ...metaA, armyIds: [armyA.id], startCount: unitsA.length, startSize: unitsA.length, angle: angleA, anchorX: ax, anchorY: ay },
      { ...metaB, armyIds: [armyB.id], startCount: unitsB.length, startSize: unitsB.length, angle: angleB, anchorX: bx, anchorY: by },
    ],
    units: [...unitsA, ...unitsB],
    fx: [],
    wounds: [],
    clashed: false,
    drill: 1,
    luck: [world.rng.range(0.93, 1.07), world.rng.range(0.93, 1.07)],
    nextEvent: world.rng.range(7, 15),
  };
  world.battles.push(battle);
  world.battleById?.set(battle.id, battle);
  armyA.state = 'fighting';
  armyA.battleId = battle.id;
  armyB.state = 'fighting';
  armyB.battleId = battle.id;
  const place = opts.cityId ? (world.getCity(opts.cityId)?.name || '城下') : '野外';
  logEvent(world, {
    type: 'battle',
    title: '两军对垒',
    text: `${armyDisplayName(world, armyA)}与${armyDisplayName(world, armyB)}在${place}列阵，战端遂启。`,
    refs: { battleId: battle.id, kingdomId: metaA.kingdomId },
    importance: 1,
  });
  world.emit('battleStart', battle);
  return battle;
}

/** 增援：邻近友军加入正在进行的战役，排入己方阵列后方 */
export function reinforceBattle(world, battle, army) {
  if (!battle || !battle.active || !army || !army.alive || army.battleId) return false;
  if (army.kind !== 'field' || !army.units.length) return false;
  const si = battle.sides.findIndex((s) => s.kingdomId === army.kingdomId);
  if (si < 0) return false;
  const meta = battle.sides[si];
  if (!meta.armyIds) meta.armyIds = meta.armyId ? [meta.armyId] : [];
  if (meta.armyIds.includes(army.id)) return false;
  const offs = formationOffsets(army.units.length, army.formation || 'block');
  let maxDy = -Infinity;
  for (const u of battle.units) {
    if (u.side === si && u.state === 'fight' && u.slot) maxDy = Math.max(maxDy, u.slot.dy);
  }
  if (!Number.isFinite(maxDy)) maxDy = 1.2;
  const shift = maxDy + 1.5;
  const armyMeta = {
    ...sideMeta(world, army),
    formation: army.formation || 'block',
    supply: meta.supply,
    eff: meta.eff,
    quality: meta.quality,
    smith: meta.smith,
    leaderWu: meta.leaderWu,
    leaderPid: meta.leaderPid,
    leaderName: meta.leaderName,
    kingdomName: meta.kingdomName,
    color: meta.color,
    kingdomId: meta.kingdomId,
  };
  const shifted = offs.map((o) => ({ dx: o.dx, dy: o.dy + shift }));
  const added = buildBattleUnits(world, army, si, meta.anchorX, meta.anchorY, meta.angle, armyMeta, shifted);
  if (!added.length) return false;
  battle.units.push(...added);
  meta.armyIds.push(army.id);
  meta.startSize = (meta.startSize || 0) + added.length;
  meta.startCount = (meta.startCount || 0) + added.length;
  army.state = 'fighting';
  army.battleId = battle.id;
  army.supply = meta.supply ?? army.supply;
  return true;
}

/** 每帧/定时推进所有战役；dt 为秒（战斗时间） */
export function updateBattles(world, dt) {
  if (!world.battles?.length) return;
  const step = clamp(dt, 0.001, 0.08);
  for (const battle of world.battles.slice()) {
    if (!battle.active) continue;
    // 军队已被解散/移除的战役直接结算，避免残留“幽灵战役”
    const armyA = world.getArmy(battle.aId);
    const armyB = world.getArmy(battle.bId);
    const okA = !!(armyA && armyA.alive);
    const okB = !!(armyB && armyB.alive);
    if (!okA || !okB) {
      let f0 = 0;
      let f1 = 0;
      for (const u of battle.units) {
        if (u.state === 'fight') { if (u.side === 0) f0++; else f1++; }
      }
      let winner = f0 >= f1 ? 0 : 1;
      if (okA && !okB) winner = 0;
      else if (!okA && okB) winner = 1;
      endBattle(world, battle, winner, 'disband');
      continue;
    }
    stepBattle(world, battle, step);
  }
}

const CELL = 2.0;
function cellKey(x, y) {
  return (Math.floor(x / CELL) + 1024) * 4096 + (Math.floor(y / CELL) + 1024);
}

function forEachNear(grid, x, y, radius, fn) {
  const x0 = Math.floor((x - radius) / CELL);
  const x1 = Math.floor((x + radius) / CELL);
  const y0 = Math.floor((y - radius) / CELL);
  const y1 = Math.floor((y + radius) / CELL);
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      const arr = grid.get((cx + 1024) * 4096 + (cy + 1024));
      if (arr) for (const u of arr) fn(u);
    }
  }
}

function stepBattle(world, battle, dt) {
  const rng = world.rng;
  const units = battle.units;
  battle.time += dt;
  if (battle.fx?.length) {
    for (const f of battle.fx) f.t -= dt;
    battle.fx = battle.fx.filter((f) => f.t > 0);
  }
  const map = world.map;
  const w = map.width;
  const h = map.height;
  const defenderGi = battle.cityId ? (battle.sides[0].kind === 'garrison' ? 0 : battle.sides[1].kind === 'garrison' ? 1 : -1) : -1;
  const terrainOf = (x, y) => {
    const tx = clamp(Math.floor(x), 0, w - 1);
    const ty = clamp(Math.floor(y), 0, h - 1);
    const ti = ty * w + tx;
    const m = map.main[ti];
    return { hills: m === TILE.HILLS, forest: !!map.trees?.[ti], water: m <= TILE.SHALLOW_WATER };
  };

  let aliveCount = [0, 0];
  let fighting = [0, 0];
  let sumX = [0, 0];
  let sumY = [0, 0];
  const leaderPos = [null, null];
  for (const u of units) {
    if (u.state === 'fight' || u.state === 'rout') {
      aliveCount[u.side]++;
      sumX[u.side] += u.x;
      sumY[u.side] += u.y;
      if (u.state === 'fight') fighting[u.side]++;
    }
    if (u.isLeader && u.state === 'fight') leaderPos[u.side] = u;
  }
  if (!aliveCount[0] || !aliveCount[1]) {
    endBattle(world, battle, aliveCount[0] ? 0 : 1);
    return;
  }

  // 空间网格
  const grid = new Map();
  for (const u of units) {
    if (u.state !== 'fight' && u.state !== 'rout') continue;
    const key = cellKey(u.x, u.y);
    let arr = grid.get(key);
    if (!arr) { arr = []; grid.set(key, arr); }
    arr.push(u);
  }

  if (!battle.luck) battle.luck = [1, 1];
  if (battle.nextEvent == null) battle.nextEvent = 10;
  const cohesionOf = (side) => (FORMATIONS[battle.sides[side].formation]?.cohesion ?? 0.4);
  const centroid = (side) => ({ x: sumX[side] / aliveCount[side], y: sumY[side] / aliveCount[side] });

  // 接战前尚按队列推进；接战后阵列约束（操典）逐渐消散，人群转为鸟群式的聚集、对齐与分离
  const CONTACT_DIST = 1.32;
  if (battle.clashed) battle.drill = Math.max(0, (battle.drill ?? 1) - dt * 0.22);
  const advSpeed = { block: 0.3, line: 0.26, column: 0.32, wedge: 0.3, circle: 0.18 };
  const anchorInfo = [0, 1].map((si) => {
    const side = battle.sides[si];
    return { ax: side.anchorX, ay: side.anchorY, speed: advSpeed[side.formation] ?? 0.24 };
  });
  if (fighting[0] > 0 && fighting[1] > 0) {
    let minDist = Infinity;
    for (const u of units) {
      if (u.state !== 'fight') continue;
      forEachNear(grid, u.x, u.y, 2.4, (o) => {
        if (o.side === u.side || o.state !== 'fight') return;
        const d = Math.hypot(o.x - u.x, o.y - u.y);
        if (d < minDist) minDist = d;
      });
      if (minDist <= CONTACT_DIST) break;
    }
    if (minDist > CONTACT_DIST) {
      for (const si of [0, 1]) {
        const own = anchorInfo[si];
        const enemy = anchorInfo[1 - si];
        const dx = enemy.ax - own.ax;
        const dy = enemy.ay - own.ay;
        const d = Math.hypot(dx, dy) || 1;
        const step = own.speed * dt;
        own.ax += (dx / d) * step;
        own.ay += (dy / d) * step;
      }
    } else if (!battle.clashed) {
      battle.clashed = true;
      const mx = (anchorInfo[0].ax + anchorInfo[1].ax) / 2;
      const my = (anchorInfo[0].ay + anchorInfo[1].ay) / 2;
      battle.fx.push({ x: mx, y: my, t: 0.5, kind: 'clash' });
    }
  }
  for (const si of [0, 1]) {
    battle.sides[si].anchorX = anchorInfo[si].ax;
    battle.sides[si].anchorY = anchorInfo[si].ay;
    if (battle.sides[si].buffT > 0) battle.sides[si].buffT = Math.max(0, battle.sides[si].buffT - dt);
  }

  // 战场偶发事件：一鼓作气 / 阵中骚动（随机与机会成分）
  if (battle.time >= battle.nextEvent) {
    battle.nextEvent = battle.time + rng.range(8, 16);
    const si = rng.chance(0.5) ? 0 : 1;
    const good = rng.chance(0.5);
    const side = battle.sides[si];
    side.buffT = 8;
    side.buffAtk = good ? 0.14 : -0.1;
    for (const o of units) {
      if (o.side === si && o.state === 'fight') o.morale = clamp(o.morale + (good ? 7 : -8) * (o.resolve ?? 1), 0, 100);
    }
    battle.fx.push({
      x: (side.anchorX + battle.sides[1 - si].anchorX) / 2,
      y: (side.anchorY + battle.sides[1 - si].anchorY) / 2,
      t: 0.5, kind: good ? 'surge' : 'chaos',
    });
  }

  for (const u of units) {
    if (u.state === 'dead' || u.state === 'escaped') continue;
    if (u.flash > 0) u.flash = Math.max(0, u.flash - dt);
    if (u.swing > 0) u.swing = Math.max(0, u.swing - dt);

    if (u.state === 'rout') {
      // 主将临近可收拢溃兵，再战一次
      const lpR = leaderPos[u.side];
      if (!u.rallied && lpR && Math.hypot(lpR.x - u.x, lpR.y - u.y) <= 2.8) {
        u.rallied = true;
        u.state = 'fight';
        u.morale = 26;
        u.stamina = Math.max(u.stamina ?? 0, 35);
        continue;
      }
      // 溃兵向远离敌军方向逃散（带一点慌乱摇摆）
      const ec = centroid(1 - u.side);
      const dx = u.x - ec.x;
      const dy = u.y - ec.y;
      const wob = Math.sin(battle.time * 1.7 + (u.wanderSeed ?? 0)) * 0.45;
      const ca = Math.cos(wob), sa = Math.sin(wob);
      const rx = dx * ca - dy * sa;
      const ry = dx * sa + dy * ca;
      const d = Math.hypot(rx, ry) || 1;
      const sp = 0.95;
      u.vx = (rx / d) * sp;
      u.vy = (ry / d) * sp;
      u.x = clamp(u.x + u.vx * dt, 0.5, w - 0.5);
      u.y = clamp(u.y + u.vy * dt, 0.5, h - 0.5);
      if (Math.hypot(u.x - battle.centerX, u.y - battle.centerY) > 14) u.state = 'escaped';
      continue;
    }

    if (u.cd > 0) u.cd -= dt;

    // 鸟群邻域感知：分离(separation)、对齐(alignment)、聚集(cohesion) + 就近寻敌
    let nearest = null;
    let nd = Infinity;
    let nearRout = null;
    let nrd = Infinity;
    let localAlly = 0;
    let localEnemy = 0;
    let sepX = 0, sepY = 0;
    let cohX = 0, cohY = 0, cohN = 0;
    let aliX = 0, aliY = 0, aliN = 0;
    const SEP_R = 0.52;
    const NEI_R = 2.0;
    forEachNear(grid, u.x, u.y, 6.5, (o) => {
      if (o === u || o.state === 'dead' || o.state === 'escaped') return;
      const ddx = o.x - u.x;
      const ddy = o.y - u.y;
      const dd = ddx * ddx + ddy * ddy;
      if (dd < SEP_R * SEP_R && dd > 1e-8) {
        const d = Math.sqrt(dd);
        const friendly = o.side === u.side;
        const push = ((SEP_R - d) / SEP_R) * (friendly ? 1.0 : 1.8);
        sepX -= (ddx / d) * push;
        sepY -= (ddy / d) * push;
      }
      if (o.side === u.side) {
        if (o.state === 'fight' && dd <= 2.4 * 2.4) localAlly++;
        if (dd <= NEI_R * NEI_R && o.state === 'fight') {
          cohX += ddx; cohY += ddy; cohN++;
          aliX += o.vx || 0; aliY += o.vy || 0; aliN++;
        }
      } else {
        if (o.state === 'fight' && dd <= 2.4 * 2.4) localEnemy++;
        if (o.state === 'fight' && dd < nd) { nd = dd; nearest = o; }
        else if (o.state === 'rout' && dd < nrd && dd <= 3.6 * 3.6) { nrd = dd; nearRout = o; }
      }
    });
    if (!nearest && nearRout) { nearest = nearRout; nd = nrd; }

    const sideMeta = battle.sides[u.side];
    const anchor = anchorInfo[u.side];
    const cosA = Math.cos(sideMeta.angle);
    const sinA = Math.sin(sideMeta.angle);
    const slot = u.slot || { dx: 0, dy: 0 };
    const desiredX = anchor.ax + slot.dx * -sinA + slot.dy * cosA;
    const desiredY = anchor.ay + slot.dx * cosA + slot.dy * sinA;
    const targetDist = nearest ? Math.hypot(nearest.x - u.x, nearest.y - u.y) : Infinity;
    const attackRange = 1.4;

    // 朝向目标（受击/攻击时缓慢转身，侧翼与背后暴露更真实）
    if (nearest) {
      const fdx = nearest.x - u.x;
      const fdy = nearest.y - u.y;
      const fl = Math.hypot(fdx, fdy) || 1;
      const tx = fdx / fl;
      const ty = fdy / fl;
      const turn = Math.min(1, dt * 4.5);
      u.fx = (u.fx ?? tx) + (tx - (u.fx ?? tx)) * turn;
      u.fy = (u.fy ?? ty) + (ty - (u.fy ?? ty)) * turn;
      const nl = Math.hypot(u.fx, u.fy) || 1;
      u.fx /= nl;
      u.fy /= nl;
    }
    // 体力：近身接敌持续消耗气力，脱离接触时缓慢恢复
    if (nearest && targetDist <= 2.6) u.stamina = Math.max(0, (u.stamina ?? 100) - 0.35 * dt);
    else u.stamina = Math.min(100, (u.stamina ?? 100) + 0.22 * dt);

    const coh = cohesionOf(u.side);
    let mvx = 0;
    let mvy = 0;
    // 1) 分离：避免挤叠（敌我之间更难穿透）
    mvx += sepX * 1.25;
    mvy += sepY * 1.25;
    // 2) 对齐：随附近同伴的行进方向，形成流动的群体
    if (aliN > 0) {
      const avx = aliX / aliN;
      const avy = aliY / aliN;
      mvx += (avx - (u.vx || 0)) * (0.7 + coh * 0.55);
      mvy += (avy - (u.vy || 0)) * (0.7 + coh * 0.55);
    }
    // 3) 聚集：向附近同伴的局部中心靠拢，保持松散群体而非严整队列
    if (cohN > 0) {
      const cx0 = cohX / cohN;
      const cy0 = cohY / cohN;
      const cl = Math.hypot(cx0, cy0) || 1;
      const cw = (0.34 + coh * 0.34) * Math.min(1, cl / 1.2);
      mvx += (cx0 / cl) * cw;
      mvy += (cy0 / cl) * cw;
    }
    // 4) 向敌：就近接敌（鸟群流动自然形成局部多打少、侧翼包抄与空隙）
    if (nearest) {
      const ex = (nearest.x - u.x) / (targetDist || 1);
      const ey = (nearest.y - u.y) / (targetDist || 1);
      const ew = targetDist > attackRange * 0.8 ? 0.95 : 0.15;
      mvx += ex * ew;
      mvy += ey * ew;
    }
    // 5) 操典：仅在接战前约束队列，接战后逐渐消散
    const drill = battle.drill ?? 0;
    if (drill > 0.02) {
      const sdx = desiredX - u.x;
      const sdy = desiredY - u.y;
      const sdist = Math.hypot(sdx, sdy) || 1;
      if (sdist > 0.1) {
        mvx += (sdx / sdist) * drill * (0.75 + coh * 0.35);
        mvy += (sdy / sdist) * drill * (0.75 + coh * 0.35);
      }
    }
    // 6) 个体走位扰动（平滑噪声）
    const ws = u.wanderSeed ?? 0;
    mvx += Math.cos(battle.time * 1.05 + ws) * 0.12;
    mvy += Math.sin(battle.time * 0.88 + ws * 1.37) * 0.12;

    const mvLen = Math.hypot(mvx, mvy);
    let spMul = 0.82 + 0.18 * ((u.stamina ?? 100) / 100);
    const k = world.getKingdom(sideMeta.kingdomId);
    if (k && (k.techs || []).includes('tactics')) spMul *= 1.03;
    if (nearest && targetDist <= attackRange) spMul *= 0.4;
    else if (!nearest) spMul *= 0.6;
    const maxSp = 0.62 * spMul; // 战场步速放慢，避免“瞬移式”对冲
    let desVx = 0, desVy = 0;
    if (mvLen > 0.001) {
      desVx = (mvx / mvLen) * maxSp;
      desVy = (mvy / mvLen) * maxSp;
    }
    const accel = Math.min(1, dt * 4.2);
    u.vx = (u.vx || 0) + (desVx - (u.vx || 0)) * accel;
    u.vy = (u.vy || 0) + (desVy - (u.vy || 0)) * accel;
    // 朝向随明显移动方向
    const vmag = Math.hypot(u.vx, u.vy);
    if (vmag > 0.08) {
      const tx = u.vx / vmag;
      const ty = u.vy / vmag;
      const turn = Math.min(1, dt * 3.5);
      u.fx = (u.fx ?? tx) + (tx - (u.fx ?? tx)) * turn;
      u.fy = (u.fy ?? ty) + (ty - (u.fy ?? ty)) * turn;
      const nl = Math.hypot(u.fx, u.fy) || 1;
      u.fx /= nl;
      u.fy /= nl;
    }
    const nx = u.x + u.vx * dt;
    const ny = u.y + u.vy * dt;
    if (nx > 0.4 && ny > 0.4 && nx < w - 0.4 && ny < h - 0.4 && map.main[Math.floor(ny) * w + Math.floor(nx)] !== 7) {
      u.x = nx;
      u.y = ny;
    } else {
      u.vx = 0;
      u.vy = 0;
    }

    // 攻击：命中、会心、个人气运与国家战运共同带来随机与机会成分
    if (nearest && targetDist <= attackRange && u.cd <= 0) {
      u.cd = 0.95 + rng.range(-0.15, 0.2);
      u.swing = 0.16;
      const lpAtk = leaderPos[u.side];
      const inAuraAtk = lpAtk && lpAtk !== u && Math.hypot(lpAtk.x - u.x, lpAtk.y - u.y) <= 7;
      let atkMul = 1;
      if (inAuraAtk) atkMul += 0.08 + sideMeta.leaderWu * 0.0022;
      atkMul *= 0.82 + 0.18 * ((u.stamina ?? 100) / 100);
      if (sideMeta.supply != null && sideMeta.supply <= 0) atkMul *= 0.82;
      if (sideMeta.buffT > 0) atkMul *= 1 + (sideMeta.buffAtk || 0);
      if (u.chargeMul && battle.time < 3.6) { atkMul *= u.chargeMul; u.chargeMul = 0; }
      const atkT = terrainOf(u.x, u.y);
      if (atkT.water) atkMul *= 0.85;
      if (atkT.forest) atkMul *= 0.94;
      if (defenderGi >= 0 && u.side === defenderGi) atkMul *= 1.05;
      if (nearest.state !== 'rout') {
        const tx = u.x - nearest.x;
        const ty = u.y - nearest.y;
        const tl = Math.hypot(tx, ty) || 1;
        const dot = (tx / tl) * (nearest.fx ?? 0) + (ty / tl) * (nearest.fy ?? 0);
        if (dot < -0.45) atkMul *= 1.28;
        else if (dot < 0.25) atkMul *= 1.14;
      } else {
        atkMul *= 1.2;
      }
      let defEff = nearest.state === 'rout' ? nearest.def * 0.5 : nearest.def;
      if (nearest.state !== 'rout') {
        const defT = terrainOf(nearest.x, nearest.y);
        if (defT.hills) defEff *= 1.15;
        if (defT.forest) defEff *= 1.08;
        if (defenderGi >= 0 && nearest.side === defenderGi) defEff *= 1.12;
      }
      atkMul *= (u.luck ?? 1) * (battle.luck[u.side] ?? 1);
      const hitChance = clamp(0.78 + ((u.wu ?? 50) - (nearest.wu ?? 50)) * 0.0035, 0.52, 0.95);
      if (rng.next() <= hitChance) {
        const crit = rng.next() < clamp(0.05 + ((u.wu ?? 50) / 100) * 0.07, 0.05, 0.16);
        const dmg = Math.max(1, (u.atk * atkMul * (crit ? 1.32 : 1.15) * (crit ? 1.65 : 1) - defEff * 0.3) * rng.range(0.78, 1.28));
        nearest.hp -= dmg;
        nearest.flash = 0.18;
        if (battle.fx.length < 140) battle.fx.push({ x: nearest.x, y: nearest.y, t: 0.22 });
        u.morale = clamp(u.morale + 0.3, 0, 100);
        if (nearest.hp <= 0 && nearest.state !== 'dead') {
          nearest.state = 'dead';
          nearest.deadT = battle.time;
          const p = world.getPerson(nearest.pid);
          if (p) killPerson(world, p, '阵亡', { silent: true });
          // 附近友军见同伴阵亡而丧气，敌军则士气一振
          const deadSide = battle.sides[nearest.side];
          deadSide.dead = (deadSide.dead || 0) + 1;
          forEachNear(grid, nearest.x, nearest.y, 3.5, (o) => {
            if (o === nearest || o.state !== 'fight') return;
            if (o.side === nearest.side) o.morale = clamp(o.morale - 8.0 * (o.resolve ?? 1), 0, 100);
            else o.morale = clamp(o.morale + 2.5, 0, 100);
          });
          for (const o of units) {
            if (o.state !== 'fight') continue;
            if (o.side === nearest.side) o.morale = clamp(o.morale - 0.45, 0, 100);
            else o.morale = clamp(o.morale + 0.35, 0, 100);
          }
          if (nearest.isLeader) {
            logEvent(world, {
              type: 'battle',
              title: '将星陨落',
              text: `${battle.sides[nearest.side].leaderName}战死阵中，${battle.sides[nearest.side].kingdomName}军士气大挫。`,
              refs: { battleId: battle.id, kingdomId: battle.sides[nearest.side].kingdomId, personId: nearest.pid },
              importance: 2,
            });
            world.emit('armyFx', {
              type: 'generalFall',
              x: nearest.x,
              y: nearest.y,
              color: battle.sides[nearest.side].color || '#e6b84a',
              kingdomId: battle.sides[nearest.side].kingdomId,
              leaderId: nearest.pid,
              reason: 'battle',
            });
            for (const o of units) {
              if (o.side === nearest.side && (o.state === 'fight' || o.state === 'rout')) {
                o.morale = clamp(o.morale - 26, 0, 100);
                if (o.state === 'fight' && o.morale <= 0) o.state = 'rout';
              }
            }
          }
        }
      } else if (u.morale < 100) {
        u.morale = clamp(u.morale - 0.25, 0, 100);
      }
    }

    // 士气：局部优劣、友军伤亡、主将存亡、偶发心绪波动
    if (u.state === 'fight') {
      let md = 0;
      const lp = leaderPos[u.side];
      const diff = localEnemy - localAlly;
      const resolve = u.resolve ?? 1;
      if (diff > 0) md -= ((1.1 + 0.85 * diff) * dt) / resolve;
      if (localEnemy >= 3 && localEnemy >= localAlly * 1.6) md -= (2.0 * dt) / resolve;
      if (localAlly > localEnemy + 0.5) md += 0.4 * dt;
      const inAura = lp && Math.hypot(lp.x - u.x, lp.y - u.y) <= 7;
      if (inAura) md += 0.4 * dt;
      else md -= 0.35 * dt;
      const ratio = fighting[u.side] / Math.max(1, fighting[1 - u.side]);
      if (ratio < 0.62) md -= (0.75 * dt) / resolve;
      const ownStart = sideMeta.startSize || 1;
      if (fighting[u.side] / ownStart < 0.4) md -= (0.45 * dt) / resolve;
      if (u.hp / u.maxHp < 0.35) md -= 0.8 * dt;
      if (u.isLeader) md += 0.25 * dt;
      if (sideMeta.buffT > 0 && sideMeta.buffAtk) md += (sideMeta.buffAtk > 0 ? 0.5 : -0.6) * dt;
      if (battle.time >= (u.nextShock ?? 5)) {
        u.nextShock = battle.time + rng.range(5, 11);
        md += rng.range(-1.8, 1.2) * resolve;
      }
      u.morale = clamp(u.morale + md, 0, 100);
      if (u.morale <= 0) {
        u.state = 'rout';
        sideMeta.routed = (sideMeta.routed || 0) + 1;
        forEachNear(grid, u.x, u.y, 3.2, (o) => {
          if (o !== u && o.side === u.side && o.state === 'fight') o.morale = clamp(o.morale - 3.5 * (o.resolve ?? 1), 0, 100);
        });
        for (const o of units) {
          if (o !== u && o.side === u.side && o.state === 'fight') o.morale = clamp(o.morale - 1.6, 0, 100);
        }
      }
    }
  }

  // 重新统计
  let f0 = 0;
  let f1 = 0;
  let e0 = 0;
  let e1 = 0;
  for (const u of units) {
    if (u.state === 'fight') {
      if (u.side === 0) f0++; else f1++;
      if (u.side === 0) e0++; else e1++;
    } else if (u.state === 'rout') {
      if (u.side === 0) e0 += 0.25; else e1 += 0.25;
    }
  }
  const timeout = battle.time > 50;
  if (f0 === 0 || f1 === 0 || timeout) {
    let winner = e0 >= e1 ? 0 : 1;
    if (f0 === 0 && f1 === 0) winner = e0 >= e1 ? 0 : 1;
    endBattle(world, battle, winner, timeout ? 'timeout' : 'rout');
  }
}

/** 结束战役：结算伤亡、撤退、战报与战争分数 */
export function endBattle(world, battle, winnerSide, reason = '') {
  if (!battle.active) return;
  battle.active = false;
  const idx = world.battles.indexOf(battle);
  if (idx >= 0) world.battles.splice(idx, 1);
  world.battleById?.delete(battle.id);

  const sideKingdoms = [battle.sides[0].kingdomId, battle.sides[1].kingdomId];
  const dead = [0, 0];
  const routed = [0, 0];
  const seenDead = new Set();
  for (const u of battle.units) {
    if (u.state === 'dead') {
      if (!seenDead.has(u.pid)) {
        seenDead.add(u.pid);
        dead[u.side]++;
      }
    } else if (u.state === 'rout' || u.state === 'escaped') routed[u.side]++;
  }
  // 同步双方军队（含中途加入的增援部队）
  for (let si = 0; si < 2; si++) {
    const meta = battle.sides[si];
    const armyIds = meta.armyIds && meta.armyIds.length ? meta.armyIds : [meta.armyId];
    for (const aid of armyIds) {
      const army = world.getArmy(aid);
      if (!army || !army.alive) continue;
      army.x = meta.anchorX ?? army.x;
      army.y = meta.anchorY ?? army.y;
      army.units = army.units.filter((au) => {
        const p = world.getPerson(au.pid);
        return p && p.alive;
      });
      army.battleId = null;
      const won = winnerSide === si;
      if (won) {
        if (army.kind === 'garrison') {
          army.state = 'garrison';
          army.objective = 'garrison';
          army.targetCityId = null;
        } else {
          army.state = 'idle';
          army.objective = 'defend';
        }
      } else if (army.kind === 'garrison') {
        // 守军溃败：解散守军（幸存者回归平民）
        for (const au of army.units) {
          const p = world.getPerson(au.pid);
          if (p) {
            p.armyId = null;
            if (!['king', 'lord', 'heir', 'general'].includes(p.role)) p.role = 'citizen';
          }
        }
        army.units = [];
        army.alive = false;
        army.state = 'routed';
        removeArmy(world, army);
        continue;
      } else {
        // 征军败退：无论还剩多少士卒或仅余主将，都先推举将领并整队踏上归途（返回动画）
        ensureFieldArmyLeader(world, army);
        if (army.units.length === 0) {
          removeArmy(world, army, { reason: 'destroyed' });
          continue;
        }
        orderFieldArmyReturnHome(world, army);
        if (!army.alive) continue;
      }
      if (army.kind === 'field') {
        // 将领阵亡：从幸存者中推举新将
        ensureFieldArmyLeader(world, army);
        if (army.units.length === 0) {
          removeArmy(world, army, { reason: 'destroyed' });
          continue;
        }
        if (!army.leaderId && army.units.length < 3) {
          disbandArmy(world, army);
        }
      }
    }
  }

  // 战报
  const metaA = battle.sides[0];
  const metaB = battle.sides[1];
  const kA = world.getKingdom(metaA.kingdomId);
  const kB = world.getKingdom(metaB.kingdomId);
  const winnerMeta = battle.sides[winnerSide];
  const loserMeta = battle.sides[1 - winnerSide];
  const winnerK = winnerSide === 0 ? kA : kB;
  const loserK = winnerSide === 0 ? kB : kA;
  const city = battle.cityId ? world.getCity(battle.cityId) : null;
  const place = city ? city.name : '野外';
  const report = {
    id: battle.id,
    warId: null,
    year: world.year,
    month: world.month,
    day: world.day,
    cityId: battle.cityId,
    x: Math.round(battle.centerX),
    y: Math.round(battle.centerY),
    place,
    sides: [
      { armyId: metaA.armyId, kingdomId: metaA.kingdomId, kingdomName: metaA.kingdomName, color: metaA.color, leaderName: metaA.leaderName, start: metaA.startSize, dead: dead[0] },
      { armyId: metaB.armyId, kingdomId: metaB.kingdomId, kingdomName: metaB.kingdomName, color: metaB.color, leaderName: metaB.leaderName, start: metaB.startSize, dead: dead[1] },
    ],
    winnerSide,
    winnerKingdomId: winnerK?.id || 0,
    winnerName: winnerK?.name || '',
    loserName: loserK?.name || '',
    duration: Math.round(battle.time * 10) / 10,
    reason,
  };

  // 关联战争：更新战争分数与伤亡（兼容全战 total_war）
  let war = null;
  if (kA && kB && kA.id !== kB.id) {
    for (const w of world.wars) {
      if (!w.active) continue;
      if (w.totalWar || w.type === 'spite') {
        const mainA = w.mainAttackerId ?? w.attackers?.[0];
        if (kA.id === mainA || kB.id === mainA) { war = w; break; }
        continue;
      }
      const kaAtt = w.attackers.includes(kA.id);
      const kaDef = w.defenders.includes(kA.id);
      const kbAtt = w.attackers.includes(kB.id);
      const kbDef = w.defenders.includes(kB.id);
      if ((kaAtt && kbDef) || (kaDef && kbAtt)) { war = w; break; }
    }
  }
  if (war) {
    report.warId = war.id;
    war.battles.push(report);
    war.casualties[kA.id] = (war.casualties[kA.id] || 0) + dead[0];
    war.casualties[kB.id] = (war.casualties[kB.id] || 0) + dead[1];
    const kaIsAttacker = war.attackers.includes(kA.id);
    const winnerIsA = winnerSide === 0;
    const winnerIsAttacker = winnerIsA ? kaIsAttacker : !kaIsAttacker;
    const delta = 6 + Math.min(6, Math.abs(dead[0] - dead[1]) * 0.15);
    war.score = clamp((war.score || 0) + (winnerIsAttacker ? delta : -delta), -120, 120);
  }
  // 君主治世统计与战功声望
  const wk = winnerK;
  const lk = loserK;
  if (wk && wk.reign) wk.reign.battlesWon = (wk.reign.battlesWon || 0) + 1;
  if (lk && lk.reign) lk.reign.battlesLost = (lk.reign.battlesLost || 0) + 1;
  const loserDead = dead[1 - winnerSide] || 0;
  const wLeader = winnerMeta.leaderId ? world.getPerson(winnerMeta.leaderId) : null;
  const lLeader = loserMeta.leaderId ? world.getPerson(loserMeta.leaderId) : null;
  if (wLeader && wLeader.alive) addPersonPrestige(wLeader, 25 + Math.min(40, Math.floor(loserDead / 2)));
  if (lLeader && lLeader.alive) addPersonPrestige(lLeader, -6);
  const wKing = wk?.rulerId ? world.getPerson(wk.rulerId) : null;
  const lKing = lk?.rulerId ? world.getPerson(lk.rulerId) : null;
  if (wKing && wKing.alive) addPersonPrestige(wKing, 15 + Math.min(25, Math.floor(loserDead / 3)));
  if (lKing && lKing.alive) addPersonPrestige(lKing, -4);

  if (!world.history.battles) world.history.battles = [];
  world.history.battles.push(report);

  logEvent(world, {
    type: 'battle',
    title: '战役',
    text: `${winnerK ? winnerK.name : winnerMeta.kingdomName}与${loserK ? loserK.name : loserMeta.kingdomName}战于${place}：${winnerMeta.leaderName}所部获胜，双方阵亡 ${dead[0]} / ${dead[1]} 人。`,
    refs: { battleId: battle.id, warId: war?.id, kingdomId: winnerK?.id },
    importance: 2,
  });
  world.emit('battleEnd', report);
}

function findRetreatPath(world, army, targetTile) {
  const map = world.map;
  const sx = clamp(Math.round(army.x), 0, map.width - 1);
  const sy = clamp(Math.round(army.y), 0, map.height - 1);
  const startTile = sy * map.width + sx;
  // 找附近可走格
  let st = startTile;
  if (!(map.main[st] >= 3 && map.main[st] <= 6)) {
    let best = -1;
    let bd = 1e9;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const nx = sx + dx;
        const ny = sy + dy;
        if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height) continue;
        const i = ny * map.width + nx;
        if (map.main[i] < 3 || map.main[i] > 6) continue;
        const d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = i; }
      }
    }
    if (best >= 0) st = best;
  }
  const k = world.getKingdom(army.kingdomId);
  const allowSea = !!(k && (k.techs || []).includes('sailing'));
  // 动态引入避免循环依赖问题（pathfinding 无循环）
  const landPath = findPathLocal(map, st, targetTile, allowSea);
  if (landPath) return landPath;
  // 撤退寻路若陆路受阻，允许借道海面撤回，避免败军原地蒸发
  return allowSea ? null : findPathLocal(map, st, targetTile, true);
}

/**
 * 令战败/停战后的征军返回本国都城（或最近己城）：
 * 沿路径逐日行军（地图上可见返回动画），抵达后发出 armyEnter 归城特效；仅在无战事时解散番号。
 */
export function orderFieldArmyReturnHome(world, army, opts = {}) {
  if (!army || !army.alive || army.kind !== 'field') return false;
  if (army.objective === 'return' && army.state === 'marching' && Array.isArray(army.path) && army.pathIdx < army.path.length) {
    return true;
  }
  const k = world.getKingdom(army.kingdomId);
  let home = world.getCity(army.homeCityId);
  if (!home || !home.alive) home = k?.capitalCityId ? world.getCity(k.capitalCityId) : null;
  if (!home || !home.alive) {
    home = (k?.cities || []).map((id) => world.getCity(id)).find((c) => c && c.alive) || null;
  }
  army.battleId = null;
  army.siegeProgress = 0;
  army.reinforceArmyId = null;
  if (!home) {
    disbandArmy(world, army, { reason: 'return' });
    return false;
  }
  const path = findRetreatPath(world, army, home.center);
  if (path && path.length) {
    army.objective = 'return';
    army.state = 'marching';
    army.targetCityId = home.id;
    army.path = path;
    army.pathIdx = path.length > 1 ? 1 : 0;
    if (!opts.silent) {
      world.emit('armyFx', {
        type: 'armyRetreat',
        x: army.x,
        y: army.y,
        color: k?.color || '#e2ab3b',
        kingdomId: army.kingdomId,
        leaderId: army.leaderId || null,
        reason: opts.reason || 'return',
      });
    }
    return true;
  }
  // 已身处城心或无路可退：在都城位置收拢，播放归城动画后按战事状态决定是否解散
  army.x = (home.center % world.width) + 0.5;
  army.y = Math.floor(home.center / world.width) + 0.5;
  army.state = 'idle';
  army.objective = 'defend';
  army.targetCityId = null;
  army.path = [];
  army.pathIdx = 0;
  if (!opts.silent) {
    world.emit('armyFx', {
      type: 'armyEnter',
      x: army.x,
      y: army.y,
      color: k?.color || '#e2ab3b',
      kingdomId: army.kingdomId,
      leaderId: army.leaderId || null,
      reason: 'return',
    });
  }
  const atWar = (world.wars || []).some((w) => w && w.active
    && ((w.attackers || []).includes(army.kingdomId)
      || (w.defenders || []).includes(army.kingdomId)
      || (w.totalWar && w.mainAttackerId !== army.kingdomId)
      || w.type === 'spite'));
  if (!atWar) disbandArmy(world, army, { silent: true });
  return true;
}

import { findPath } from '../world/pathfinding.js';
function findPathLocal(map, a, b, allowSea) {
  const r = findPath(map, a, b, { allowSea, maxCost: 200, maxExpand: 8000 });
  return r?.path || null;
}

/** 征军主将阵亡或不在军中时，从幸存者中按武力+剑术推举新将并补任空缺的城将军职位 */
export function ensureFieldArmyLeader(world, army) {
  if (!army || !army.alive || army.kind !== 'field') return null;
  const leader = army.leaderId ? world.getPerson(army.leaderId) : null;
  const leaderInArmy = leader && leader.alive && army.units.some((au) => au.pid === leader.id);
  if (leaderInArmy) return leader;
  const living = army.units.map((au) => world.getPerson(au.pid)).filter((p) => p && p.alive);
  if (!living.length) {
    army.leaderId = null;
    return null;
  }
  living.sort((a, b) => b.attr.wu + b.attr.jian - (a.attr.wu + a.attr.jian));
  const next = living[0];
  for (const au of army.units) au.isLeader = au.pid === next.id;
  army.leaderId = next.id;
  next.notable = true;
  if (!['king', 'lord', 'heir'].includes(next.role)) next.role = 'general';
  const homeCity = army.homeCityId ? world.getCity(army.homeCityId) : null;
  if (homeCity && homeCity.alive) {
    const curG = homeCity.generalId ? world.getPerson(homeCity.generalId) : null;
    if (!curG || !curG.alive || curG.role !== 'general') {
      if (next.cityId !== homeCity.id) {
        const oldCity = next.cityId ? world.getCity(next.cityId) : null;
        if (oldCity && oldCity.alive) oldCity.pop = Math.max(0, (oldCity.pop || 1) - 1);
        next.cityId = homeCity.id;
        next.kingdomId = homeCity.kingdomId;
        homeCity.pop = (homeCity.pop || 0) + 1;
      }
      homeCity.generalId = next.id;
      next.role = 'general';
    }
  }
  return next;
}

export function removeArmy(world, army, opts = {}) {
  if (army && army.alive && army.kind === 'field' && !opts.silent && !opts.noFx) {
    const k = world.getKingdom(army.kingdomId);
    world.emit('armyFx', {
      type: opts.fxType || 'armyExit',
      x: army.x,
      y: army.y,
      color: k?.color || '#8b7a63',
      kingdomId: army.kingdomId,
      leaderId: army.leaderId || null,
      reason: opts.reason || '',
    });
  }
  army.alive = false;
  const i = world.armies.indexOf(army);
  if (i >= 0) world.armies.splice(i, 1);
  world.armyById?.delete(army.id);
}

export function disbandArmy(world, army, opts = {}) {
  if (!army) return;
  for (const au of army.units) {
    const p = world.getPerson(au.pid);
    if (p && p.alive) {
      p.armyId = null;
      if (p.role === 'general') {
        // 将军归城仍任原职（若仍是本城在任将军）；否则解职
        const c = p.cityId ? world.getCity(p.cityId) : null;
        if (!(c && c.alive && c.generalId === p.id && c.kingdomId === p.kingdomId)) p.role = 'citizen';
      } else if (!['king', 'lord', 'heir'].includes(p.role)) {
        p.role = 'citizen';
      }
    }
  }
  const fxType = opts.reason === 'return' ? 'armyEnter' : (opts.fxType || 'armyExit');
  army.units = [];
  removeArmy(world, army, { ...opts, fxType });
}

/** 和平或脱战时立即脱离进行中的战役（双方不再交战时不再继续厮杀） */
export function disengageBattle(world, battle) {
  if (!battle || !battle.active) return;
  battle.active = false;
  const bi = world.battles.indexOf(battle);
  if (bi >= 0) world.battles.splice(bi, 1);
  world.battleById?.delete(battle.id);
  for (const side of battle.sides || []) {
    const aids = side.armyIds?.length ? side.armyIds : (side.armyId ? [side.armyId] : []);
    for (const aid of aids) {
      const army = world.getArmy ? world.getArmy(aid) : world.armies.find((a) => a.id === aid);
      if (!army || !army.alive) continue;
      army.units = (army.units || []).filter((au) => {
        const p = world.getPerson(au.pid);
        return p && p.alive;
      });
      army.battleId = null;
      if (army.kind === 'garrison') {
        army.state = 'garrison';
        army.objective = 'garrison';
        army.targetCityId = null;
      } else {
        army.state = 'idle';
        army.objective = 'defend';
        army.targetCityId = null;
        army.path = [];
        army.pathIdx = 0;
        army.siegeProgress = 0;
      }
    }
  }
}
