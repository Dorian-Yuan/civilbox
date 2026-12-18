// 网格寻路（A*，四方向）：用于军队行军、商路与迁徙
import { TILE } from '../core/constants.js';

class MinHeap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(node) {
    const a = this.a;
    a.push(node);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

function tileCost(main, allowSea, seaCostMul = 1) {
  switch (main) {
    case TILE.SOIL_LOW:
    case TILE.SOIL_HIGH:
      return 1;
    case TILE.SAND:
      return 1.25;
    case TILE.HILLS:
      return 2.4;
    case TILE.SHALLOW_WATER:
      return allowSea ? 3 * seaCostMul : Infinity;
    case TILE.CLOSE_OCEAN:
      return allowSea ? 4.5 * seaCostMul : Infinity;
    case TILE.DEEP_OCEAN:
      return allowSea ? 6.5 * seaCostMul : Infinity;
    default:
      return Infinity;
  }
}

/**
 * A*
 * opts: { allowSea:boolean, maxCost:number, maxExpand:number, seaCostMul:number }
 * 返回 { path:[tileIdx...], cost, seaUsed } 或 null
 */
export function findPath(map, start, goal, opts = {}) {
  const allowSea = !!opts.allowSea;
  const maxCost = opts.maxCost ?? 400;
  const maxExpand = opts.maxExpand ?? 14000;
  const seaCostMul = Number.isFinite(opts.seaCostMul) && opts.seaCostMul > 0 ? opts.seaCostMul : 1;
  if (start === goal) return { path: [start], cost: 0, seaUsed: false };
  const w = map.width;
  const h = map.height;
  const goalX = goal % w;
  const goalY = Math.floor(goal / w);
  const startX = start % w;
  const startY = Math.floor(start / w);

  const gScore = new Map();
  const cameFrom = new Map();
  const heap = new MinHeap();
  const hx = (i) => {
    const x = i % w;
    const y = Math.floor(i / w);
    return (Math.abs(x - goalX) + Math.abs(y - goalY)) * 1.0;
  };
  gScore.set(start, 0);
  heap.push({ i: start, f: hx(start) });
  let expanded = 0;
  let seaUsed = false;

  while (heap.size) {
    const { i } = heap.pop();
    if (i === goal) {
      const path = [goal];
      let cur = goal;
      while (cameFrom.has(cur)) {
        cur = cameFrom.get(cur);
        path.push(cur);
      }
      path.reverse();
      // 判断是否经过水面
      for (const t of path) if (map.main[t] <= TILE.SHALLOW_WATER) seaUsed = true;
      return { path, cost: gScore.get(goal), seaUsed };
    }
    expanded++;
    if (expanded > maxExpand) break;
    const curG = gScore.get(i);
    if (curG > maxCost) continue;
    const x = i % w;
    const y = Math.floor(i / w);
    for (let d = 0; d < 4; d++) {
      const nx = x + (d === 0 ? 1 : d === 1 ? -1 : 0);
      const ny = y + (d === 2 ? 1 : d === 3 ? -1 : 0);
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      const c = tileCost(map.main[j], allowSea, seaCostMul);
      if (!Number.isFinite(c)) continue;
      const ng = curG + c;
      if (ng > maxCost) continue;
      if (ng < (gScore.get(j) ?? Infinity)) {
        gScore.set(j, ng);
        cameFrom.set(j, i);
        heap.push({ i: j, f: ng + hx(j) });
      }
    }
  }
  return null;
}

/** 两格直线是否可通行（用于视距/射程判定） */
export function sampleTileLine(map, x0, y0, x1, y1) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const x = Math.round(x0 + (x1 - x0) * t);
    const y = Math.round(y0 + (y1 - y0) * t);
    const i = y * map.width + x;
    if (map.main[i] === TILE.MOUNTAINS) return false;
  }
  return true;
}
