// 主渲染器 v0.3：像素微缩生态、道路、季节气象、七大地图视角动态聚焦、谋划/战线与 VFX 特效
import { Camera } from './camera.js';
import { getTerrainCanvas } from './terrain.js';
import { getBuildingSprite, getConstructionSprite, getWonderSprite } from './sprites.js';
import { formationOffsets, placeOffsets } from '../sim/formation.js';
import { rgba, KINGDOM_COLORS, mixHex } from '../data/colors.js';
import { formatPop, clamp } from '../core/util.js';
import { drawPixelIcon } from '../ui/icons.js';
import { fieldArmyCap, garrisonTarget } from '../sim/armies.js';
import { TILE, seasonOfMonth } from '../core/constants.js';
import { drawBoatIcon, boatPixelForScale } from './ships.js';
import { drawPlotBubble, plotBubbleMetrics } from './plot_bubbles.js';
import { plotAnchorCityIds, plotIconName, plotAccentColor, plotProgress } from '../sim/plot_shared.js';
import { drawPixelUnit, drawDeadMarker, drawCaravanSprite } from './units.js';
import { isAtWar, isTotalWar, getWarDefenders } from '../sim/war.js';

// 地图标签采用非像素字体（宋体系），与像素 UI 形成层次
const MAP_FONT = '"Songti SC", "Noto Serif SC", "STSong", "SimSun", serif';
const TAG_FONT = '"PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';

const MODE_TINT_ALPHA = { political: 145, city: 150, clan: 142, alliance: 146, war: 122, trade: 110 };

function hexToRgbArr(hex) {
  const h = (hex || '#888888').replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

function clanColorOf(clan) {
  return KINGDOM_COLORS[(clan.id * 7 + 3) % KINGDOM_COLORS.length].hex;
}
function allianceColorOf(alliance) {
  return KINGDOM_COLORS[(alliance.id * 5 + 2) % KINGDOM_COLORS.length].hex;
}

function isWaterTile(map, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return false;
  return map.main[ty * map.width + tx] <= TILE.SHALLOW_WATER;
}

/** 提取商路中最长的连续水路段，并缓存为折线点（仅存于渲染器 WeakMap，不写入存档） */
function buildSeaRouteLine(world, route) {
  if (!route || !route.sea || !route.path || route.path.length < 2) return null;
  const map = world.map;
  const w = world.width;
  let best = null;
  let cur = null;
  for (const t of route.path) {
    if (map.main[t] <= TILE.SHALLOW_WATER) {
      if (!cur) cur = [];
      cur.push(t);
    } else {
      if (cur && (!best || cur.length > best.length)) best = cur;
      cur = null;
    }
  }
  if (cur && (!best || cur.length > best.length)) best = cur;
  if (!best || best.length < 2) return null;
  const pts = best.map((t) => ({ x: (t % w) + 0.5, y: Math.floor(t / w) + 0.5 }));
  const dists = [0];
  for (let i = 1; i < pts.length; i++) {
    dists.push(dists[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  return { pts, dists, total: dists[dists.length - 1] };
}

/** 商船沿海上商路往返航行：返回当前位置、朝向与浮动相位 */
function seaShipState(world, route, line, timeMs) {
  const total = Math.max(1e-6, line.total);
  const duration = clamp(total / 2.0, 4.5, 22); // 单程秒数
  const seed = ((Math.abs(route.id) * 0.6180339887) % 1);
  const phase = (((timeMs / 1000) / duration) + seed) % 2;
  const going = phase <= 1;
  const back = going ? phase : 2 - phase;
  const target = back * total;
  let seg = 0;
  while (seg < line.dists.length - 2 && line.dists[seg + 1] < target) seg++;
  const a = line.pts[seg];
  const b = line.pts[Math.min(line.pts.length - 1, seg + 1)];
  const span = Math.max(1e-6, line.dists[seg + 1] - line.dists[seg]);
  const f = clamp((target - line.dists[seg]) / span, 0, 1);
  const x = a.x + (b.x - a.x) * f;
  const y = a.y + (b.y - a.y) * f;
  const dir = going ? 1 : -1;
  const overallDx = line.pts[line.pts.length - 1].x - line.pts[0].x;
  const facing = overallDx * dir < 0 ? -1 : 1;
  return { x, y, facing, seed };
}

/** 提取陆路商队往返折线（非海路连续段或直连段） */
function buildLandRouteLine(world, route) {
  if (!route || route.sea || !route.path || route.path.length < 2) return null;
  const w = world.width;
  const step = Math.max(1, Math.floor(route.path.length / 28));
  const pts = [];
  for (let i = 0; i < route.path.length; i += step) {
    const t = route.path[i];
    pts.push({ x: (t % w) + 0.5, y: Math.floor(t / w) + 0.5 });
  }
  const last = route.path[route.path.length - 1];
  pts.push({ x: (last % w) + 0.5, y: Math.floor(last / w) + 0.5 });
  const dists = [0];
  for (let i = 1; i < pts.length; i++) {
    dists.push(dists[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  if (dists[dists.length - 1] < 2) return null;
  return { pts, dists, total: dists[dists.length - 1] };
}

/** 城邦子城微调区别色（城市视图下同一王国各城呈现明暗/冷暖差） */
export function cityDistinctColor(world, city, k) {
  const base = k?.color || '#8b7a63';
  if (!city || k?.capitalCityId === city.id) return base;
  const variants = ['#fff0b8', '#2a3d45', '#d9a44a', '#5b4232'];
  const mixTarget = variants[city.id % variants.length];
  const weight = 0.14 + ((city.id * 7) % 3) * 0.06;
  return mixHex(base, mixTarget, weight);
}

const captureTileCache = new WeakMap();

/** 参考 WorldBox CapturingZonesCalculator：按距城心距离排序城域地块，取出当前占领进度覆盖之地块子集 */
export function capturedTileSlice(world, city, progress) {
  if (!city || !city.tiles?.length || progress <= 0) return [];
  const mw = world.width;
  let sorted = captureTileCache.get(city.tiles);
  if (!sorted || sorted.count !== city.tiles.length || sorted.center !== city.center) {
    const cx = city.center % mw;
    const cy = Math.floor(city.center / mw);
    const ordered = city.tiles.slice().sort((a, b) => {
      const da = Math.hypot((a % mw) - cx, Math.floor(a / mw) - cy);
      const db = Math.hypot((b % mw) - cx, Math.floor(b / mw) - cy);
      return da - db;
    });
    sorted = { count: city.tiles.length, center: city.center, ordered };
    captureTileCache.set(city.tiles, sorted);
  }
  const count = clamp(Math.ceil(sorted.ordered.length * clamp(progress, 0, 1)), 0, sorted.ordered.length);
  return sorted.ordered.slice(0, count);
}

/** 当前地图模式下的某城市代表色（参考 WorldBox ZoneCalculator：联盟视图保留未结盟国家本色，战争/贸易视图弱化非当事国） */
export function modeColorOfCity(world, city, mode) {
  const k = world.getKingdom(city.kingdomId);
  if (!k) return '#8b7a63';
  if (mode === 'city') return cityDistinctColor(world, city, k);
  if (mode === 'clan') {
    const lord = city.lordId ? world.getPerson(city.lordId) : null;
    let clan = lord?.clanId ? world.getClan(lord.clanId) : null;
    if (!clan && k.royalClanId) clan = world.getClan(k.royalClanId);
    return clan ? (clan.color || clanColorOf(clan)) : '#8b7a63';
  }
  if (mode === 'alliance') {
    const al = world.alliances.find((a) => a.active && a.members.includes(k.id));
    return al ? allianceColorOf(al) : mixHex(k.color, '#d8cfb8', 0.22);
  }
  if (mode === 'war') {
    const atWar = isAtWar(world, k.id);
    if (atWar) return city.captureTicks > 15 ? mixHex(k.color, '#e04838', 0.28) : k.color;
    return mixHex(k.color, '#857d6e', 0.72);
  }
  if (mode === 'trade') {
    const routes = city.local?.tradeRoutes || 0;
    const hasMarket = (city.buildings || []).some((b) => b.type === 'market' || b.type === 'dock');
    if (routes > 0 || hasMarket) return mixHex(k.color, '#e2ab3b', 0.14);
    return mixHex(k.color, '#8b7e68', 0.56);
  }
  return k.color;
}

/** 确定性稳定排序：杜绝人口 ±1 波动导致相邻国名/城名每帧互换优先级而闪烁 */
export function stableLabelSort(a, b) {
  const selDiff = (b.isSel ? 1 : 0) - (a.isSel ? 1 : 0);
  if (selDiff !== 0) return selDiff;
  const capDiff = (b.isCap ? 1 : 0) - (a.isCap ? 1 : 0);
  if (capDiff !== 0) return capDiff;
  const kidDiff = (a.k?.id ?? 0) - (b.k?.id ?? 0);
  if (kidDiff !== 0) return kidDiff;
  return (a.city?.id ?? 0) - (b.city?.id ?? 0);
}

/** 战时视图分层策略：远景轻量化（不挡视野），近景/选中/战争视图再展开详情 */
export function warDisplayProfile(scale, mode = 'political', isSelected = false) {
  const battleStyle = (isSelected || scale >= 4.8) ? 'full' : 'compact';
  let armyLabelStyle = 'none';
  if (isSelected || scale >= 4.8 || (mode === 'war' && scale >= 3.2)) armyLabelStyle = 'full';
  else if (scale >= 2.2) armyLabelStyle = 'pill';
  return {
    battleStyle,
    armyLabelStyle,
    showMinorPlotsInWar: scale >= 3.8 || mode === 'war',
  };
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.camera = new Camera();
    this.world = null;
    this.dpr = 1;
    this.overlay = null;
    this.seaRouteCache = new WeakMap();
    this.landRouteCache = new WeakMap();
    this.plotGhosts = [];
    this.vfx = [];
    this._labelCamKey = '';
    this._labelSlotCache = new Map();
    this._worldUnsub = null;
    this.resize();
  }

  triggerFx(kind, wx, wy, color = '#ffe08a', duration = null) {
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const dur = Number.isFinite(duration)
      ? duration
      : (kind === 'shock' ? 750 : kind === 'generalFall' ? 1100 : kind === 'armyExit' ? 760 : kind === 'armyEnter' ? 680 : 620);
    this.vfx.push({ kind, wx, wy, color, at: now, duration: dur });
    if (this.vfx.length > 64) this.vfx.splice(0, this.vfx.length - 64);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width || window.innerWidth);
    const h = Math.max(1, rect.height || window.innerHeight);
    this.dpr = Math.min(2.5, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.camera.setViewport(w, h);
    if (this.world) this.camera.clampView();
  }

  attach(world) {
    this.world = world;
    if (this._worldUnsub) {
      try { this._worldUnsub(); } catch (e) { /* ignore */ }
    }
    this.plotGhosts = [];
    this._labelCamKey = '';
    this._labelSlotCache = new Map();
    this._worldUnsub = world.on((type, payload) => {
      if (type === 'armyFx' && payload) {
        this.triggerFx(payload.type || 'armyExit', payload.x, payload.y, payload.color || '#ffe08a', payload.duration);
      }
      if (type === 'plotEnded' && payload?.plot) {
        const ids = Array.isArray(payload.cityIds) ? payload.cityIds : plotAnchorCityIds(world, payload.plot);
        this.plotGhosts.push({
          plot: payload.plot,
          state: payload.state,
          cityIds: ids,
          at: (typeof performance !== 'undefined' ? performance.now() : Date.now()),
        });
      }
    });
    this.camera.setMap(world.width, world.height);
    this.camera.fitAll(10);
    this.overlay = null;
  }

  // ---------- 领土遮罩/边界缓存 ----------
  buildOverlay(world, mode) {
    const w = world.width;
    const h = world.height;
    const ver = world.__mapVersion || 0;
    let sig = world.kingdoms.map((k) => `${k.id}:${k.color}`).join(',') + '|' + world.cities.filter((c) => c.alive).length;
    if (mode === 'clan') sig += '|' + world.cities.filter((c) => c.alive).map((c) => c.lordId || 0).join('.');
    if (mode === 'alliance') sig += '|' + world.alliances.filter((a) => a.active).map((a) => `${a.id}:${a.members.join('.')}`).join(';');
    if (mode === 'war') sig += '|' + world.wars.filter((x) => x.active).map((x) => `${x.id}:${x.type}:${x.attackers.join('.')}-${isTotalWar(x) ? 'ALL' : x.defenders.join('.')}`).join(';');
    if (mode === 'trade') sig += '|' + world.cities.filter((c) => c.alive).map((c) => `${c.id}:${c.local?.tradeRoutes || 0}`).join('.');
    if (mode === 'city') sig += '|' + world.cities.filter((c) => c.alive).map((c) => `${c.id}:${c.kingdomId}`).join('.');
    const key = `${ver}|${sig}|${mode}`;
    if (this.overlay && this.overlay.key === key) return this.overlay;

    const tint = document.createElement('canvas');
    tint.width = w;
    tint.height = h;
    const tctx = tint.getContext('2d');
    const img = tctx.createImageData(w, h);
    const data = img.data;
    const groups = new Map();
    const colorCache = new Map();
    const colOf = (owner) => {
      let col = colorCache.get(owner);
      if (col === undefined) {
        const city = world.getCity(owner);
        col = city && city.alive ? modeColorOfCity(world, city, mode) : '#8b7a63';
        colorCache.set(owner, col);
      }
      return col;
    };
    const addSeg = (x1, y1, x2, y2, color, kind) => {
      const k = `${color}|${kind}`;
      let arr = groups.get(k);
      if (!arr) { arr = []; groups.set(k, arr); }
      arr.push(x1, y1, x2, y2);
    };
    const alpha = MODE_TINT_ALPHA[mode] ?? 72;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const owner = world.map.owner[i];
        if (owner === -1) continue;
        const city = world.getCity(owner);
        if (!city || !city.alive) continue;
        const color = colOf(owner);
        const rgb = hexToRgbArr(color);
        const o = i * 4;
        data[o] = rgb[0]; data[o + 1] = rgb[1]; data[o + 2] = rgb[2]; data[o + 3] = alpha;
        const check = (nx, ny, isRight) => {
          if (nx >= w || ny >= h) return;
          const j = ny * w + nx;
          const no = world.map.owner[j];
          if (no === owner) return;
          const edge = isRight ? [x + 1, y, x + 1, y + 1] : [x, y + 1, x + 1, y + 1];
          if (no === -1) { addSeg(edge[0], edge[1], edge[2], edge[3], color, 'outer'); return; }
          const nc = colOf(no);
          if (nc !== color) addSeg(edge[0], edge[1], edge[2], edge[3], color, 'kingdom');
          else addSeg(edge[0], edge[1], edge[2], edge[3], color, 'city');
        };
        check(x + 1, y, true);
        check(x, y + 1, false);
      }
    }
    tctx.putImageData(img, 0, 0);
    this.overlay = { key, tint, groups };
    return this.overlay;
  }

  // ---------- 主渲染 ----------
  render(now, uiState = {}) {
    const timeMs = now ?? (typeof performance !== 'undefined' ? performance.now() : 0);
    this.camera.updateAnim(timeMs);
    const { ctx, camera } = this;
    const world = this.world;
    const vw = camera.vw;
    const vh = camera.vh;
    const scale = camera.scale;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#16262a';
    ctx.fillRect(0, 0, vw, vh);
    if (!world) return;
    this.labelHits = [];

    const mode = uiState.mapMode || 'political';
    const tc = getTerrainCanvas(world);
    const p0 = camera.worldToScreen(0, 0);
    const wpx = world.width * scale;
    const hpx = world.height * scale;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tc, 0, 0, tc.width, tc.height, p0.x, p0.y, wpx, hpx);

    const vis = camera.visibleTiles();
    const sxOf = (wx) => p0.x + wx * scale;
    const syOf = (wy) => p0.y + wy * scale;
    const map = world.map;
    const mw = world.width;

    // 季节大地轻染 & 动态水波微光（轻量可见区采样）
    const season = seasonOfMonth(world.month);
    if (season.id === 'winter') {
      ctx.fillStyle = 'rgba(206,232,250,0.08)';
      ctx.fillRect(Math.max(0, p0.x), Math.max(0, p0.y), Math.min(vw, wpx), Math.min(vh, hpx));
    } else if (season.id === 'autumn') {
      ctx.fillStyle = 'rgba(220,164,62,0.05)';
      ctx.fillRect(Math.max(0, p0.x), Math.max(0, p0.y), Math.min(vw, wpx), Math.min(vh, hpx));
    }
    if (scale >= 2.2) {
      const stride = scale < 4.5 ? 4 : scale < 8 ? 3 : 2;
      const glintLen = Math.max(2, Math.round(scale * 0.42));
      const glintH = Math.max(1, Math.round(scale * 0.12));
      const tWave = timeMs / 1000;
      for (let ty = vis.y0; ty <= vis.y1; ty += stride) {
        for (let tx = vis.x0; tx <= vis.x1; tx += stride) {
          const i = ty * mw + tx;
          const m = map.main[i];
          if (m > TILE.SHALLOW_WATER) continue;
          const hsh = ((tx * 73856093) ^ (ty * 19349663)) >>> 0;
          if ((hsh % 5) !== 0) continue;
          const ph = Math.sin(tWave * 2.1 + (hsh % 31));
          if (ph < 0.2) continue;
          const gx = Math.round(sxOf(tx + 0.15 + Math.sin(tWave + (hsh % 7)) * 0.22));
          const gy = Math.round(syOf(ty + 0.45));
          ctx.fillStyle = m === TILE.SHALLOW_WATER ? `rgba(235,252,250,${(ph * 0.42).toFixed(2)})` : `rgba(210,242,250,${(ph * 0.22).toFixed(2)})`;
          ctx.fillRect(gx, gy, glintLen, glintH);
        }
      }
    }

    // 城邦小径（土径 1 / 青石径 2）：轻盈柔边单道小径 + 微幅自然蜿蜒，不遮蔽绿意也不画生硬黑框
    if (scale >= 2.5 && map.road) {
      const mh = world.height;
      const roadAnchor = (tx, ty) => {
        const idx = ty * mw + tx;
        if (map.building?.[idx] >= 0) {
          return [sxOf(tx + 0.5), syOf(ty + 0.58)];
        }
        const h = (((tx * 73856093) ^ (ty * 19349663) ^ 0x5bd1e995) >>> 0);
        const jx = (((h & 0xff) / 255) - 0.5) * 0.16;
        const jy = ((((h >>> 8) & 0xff) / 255) - 0.5) * 0.16;
        return [sxOf(tx + 0.5 + jx), syOf(ty + 0.5 + jy)];
      };
      const dirtSegs = [];
      const stoneSegs = [];
      const loneNodes = [];
      const pebbles = [];
      const x0 = Math.max(0, vis.x0 - 1);
      const y0 = Math.max(0, vis.y0 - 1);
      const x1 = Math.min(mw - 1, vis.x1 + 1);
      const y1 = Math.min(mh - 1, vis.y1 + 1);

      for (let ty = y0; ty <= y1; ty++) {
        for (let tx = x0; tx <= x1; tx++) {
          const i = ty * mw + tx;
          const rv = map.road[i];
          if (!rv) continue;
          const [ax, ay] = roadAnchor(tx, ty);
          const hasE = tx + 1 < mw && map.road[i + 1] > 0;
          const hasS = ty + 1 < mh && map.road[i + mw] > 0;
          const hasW = tx > 0 && map.road[i - 1] > 0;
          const hasN = ty > 0 && map.road[i - mw] > 0;
          let linked = hasE || hasS || hasW || hasN;

          const pushSeg = (nx, ny, nrv) => {
            const [bx, by] = roadAnchor(nx, ny);
            const arr = (rv >= 2 && nrv >= 2) ? stoneSegs : dirtSegs;
            arr.push(ax, ay, bx, by);
          };
          if (hasE) pushSeg(tx + 1, ty, map.road[i + 1]);
          if (hasS) pushSeg(tx, ty + 1, map.road[i + mw]);
          // 对角桥接：仅当未通过正交邻格连通时才斜向连起，顺滑过渡转角
          if (!hasE && !hasS && tx + 1 < mw && ty + 1 < mh && map.road[i + mw + 1] > 0) {
            pushSeg(tx + 1, ty + 1, map.road[i + mw + 1]);
            linked = true;
          }
          if (!hasW && !hasS && tx > 0 && ty + 1 < mh && map.road[i + mw - 1] > 0) {
            pushSeg(tx - 1, ty + 1, map.road[i + mw - 1]);
            linked = true;
          }
          if (!linked && map.building?.[i] < 0) {
            loneNodes.push(ax, ay, rv);
          }
          if (scale >= 6.0 && map.building?.[i] < 0) {
            const h = (((tx * 19349663) ^ (ty * 83492791)) >>> 0);
            if ((h % 3) === 0) {
              pebbles.push(ax + (((h >>> 4) & 7) - 3.5) * scale * 0.02, ay + (((h >>> 8) & 7) - 3.5) * scale * 0.02, rv, (h >>> 12) & 1);
            }
          }
        }
      }

      const strokeSegs = (segs, width, color) => {
        if (!segs.length) return;
        ctx.beginPath();
        for (let k = 0; k < segs.length; k += 4) {
          ctx.moveTo(segs[k], segs[k + 1]);
          ctx.lineTo(segs[k + 2], segs[k + 3]);
        }
        ctx.lineWidth = width;
        ctx.strokeStyle = color;
        ctx.stroke();
      };

      const wSoft = Math.max(2.2, scale * 0.31);
      const wCore = Math.max(1.2, scale * 0.19);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // 第一层：柔和踏草羽化边（与草地自然融色）
      strokeSegs(dirtSegs, wSoft, 'rgba(164, 146, 96, 0.28)');
      strokeSegs(stoneSegs, wSoft, 'rgba(138, 136, 122, 0.28)');
      // 第二层：纤细暖调小径主体
      strokeSegs(dirtSegs, wCore, 'rgba(218, 196, 148, 0.74)');
      strokeSegs(stoneSegs, wCore, 'rgba(208, 204, 192, 0.80)');
      // 孤立短石阶点
      if (loneNodes.length) {
        const r = Math.max(1, wCore * 0.52);
        for (let k = 0; k < loneNodes.length; k += 3) {
          ctx.fillStyle = loneNodes[k + 2] >= 2 ? 'rgba(208, 204, 192, 0.72)' : 'rgba(218, 196, 148, 0.68)';
          ctx.beginPath();
          ctx.arc(loneNodes[k], loneNodes[k + 1], r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // 近景微粒碎石/浅纹点缀
      if (pebbles.length) {
        const ps = Math.max(1, Math.round(scale * 0.065));
        for (let k = 0; k < pebbles.length; k += 4) {
          const isStone = pebbles[k + 2] >= 2;
          const light = pebbles[k + 3] === 0;
          ctx.fillStyle = isStone
            ? (light ? 'rgba(248, 245, 236, 0.42)' : 'rgba(126, 122, 112, 0.26)')
            : (light ? 'rgba(246, 232, 196, 0.38)' : 'rgba(148, 124, 82, 0.24)');
          ctx.fillRect(Math.round(pebbles[k]), Math.round(pebbles[k + 1]), ps, ps);
        }
      }
      ctx.restore();
    }

    let overlay = null;
    if (mode !== 'terrain') {
      overlay = this.buildOverlay(world, mode);
      // 领土淡彩随缩放自适应淡出（参考 WorldBox ZoneCalculator：远观着色分明，近观露出生动田野屋舍与道路）
      const zoomFillAlpha = mode === 'political' || mode === 'city'
        ? clamp(1 - (scale - 3.8) / 8.5, 0.14, 1)
        : clamp(1 - (scale - 4.8) / 10, 0.24, 1);
      ctx.save();
      ctx.globalAlpha = zoomFillAlpha;
      ctx.drawImage(overlay.tint, 0, 0, overlay.tint.width, overlay.tint.height, p0.x, p0.y, wpx, hpx);
      ctx.restore();
      const minX = vis.x0 - 1, maxX = vis.x1 + 1, minY = vis.y0 - 1, maxY = vis.y1 + 1;
      for (const [k, arr] of overlay.groups) {
        const [color, kind] = k.split('|');
        if (kind === 'city' && mode !== 'city' && scale < 4.5) continue;
        ctx.beginPath();
        for (let i = 0; i < arr.length; i += 4) {
          const x1 = arr[i], y1 = arr[i + 1], x2 = arr[i + 2], y2 = arr[i + 3];
          if (Math.min(x1, x2) < minX || Math.max(x1, x2) > maxX || Math.min(y1, y2) < minY || Math.max(y1, y2) > maxY) continue;
          ctx.moveTo(p0.x + x1 * scale, p0.y + y1 * scale);
          ctx.lineTo(p0.x + x2 * scale, p0.y + y2 * scale);
        }
        if (kind === 'city') {
          ctx.strokeStyle = rgba(mixHex(color, '#1a0f08', 0.35), mode === 'city' ? 0.72 : 0.42);
          ctx.lineWidth = mode === 'city' ? clamp(scale * 0.24, 1.3, 2.2) : 1;
          ctx.setLineDash(mode === 'city' ? [4, 3] : [2, 3]);
          ctx.lineCap = 'butt';
        } else {
          ctx.strokeStyle = rgba(mixHex(color, '#140b05', 0.38), mode === 'war' ? 0.88 : 0.96);
          ctx.lineWidth = clamp(scale * 0.32, 1.6, 2.8);
          ctx.setLineDash([]);
          ctx.lineCap = 'square';
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // 同盟连线（联盟视图显示同盟诸国都城间的金色誓盟虚线）
    if (mode === 'alliance') {
      for (const al of world.alliances || []) {
        if (!al.active || (al.members?.length || 0) < 2) continue;
        const caps = al.members
          .map((id) => world.getCity(world.getKingdom(id)?.capitalCityId))
          .filter((c) => c && c.alive);
        if (caps.length < 2) continue;
        const alCol = allianceColorOf(al);
        ctx.strokeStyle = rgba(alCol, 0.88);
        ctx.lineWidth = clamp(scale * 0.24, 1.8, 3.0);
        ctx.setLineDash([6, 4]);
        for (let i = 1; i < caps.length; i++) {
          const ax = sxOf((caps[0].center % mw) + 0.5);
          const ay = syOf(Math.floor(caps[0].center / mw) + 0.5);
          const bx = sxOf((caps[i].center % mw) + 0.5);
          const by = syOf(Math.floor(caps[i].center / mw) + 0.5);
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }
      }
      ctx.setLineDash([]);
    }

    // 战争视图：交战双方主战都城之间的战线弧与双剑徽记（支持 total_war 一对多连线）
    if (mode === 'war') {
      for (const war of world.wars || []) {
        if (!war.active) continue;
        const ka = world.getKingdom(war.mainAttackerId ?? war.attackers?.[0]);
        const ca = ka ? world.getCity(ka.capitalCityId) : null;
        if (!ca || !ca.alive) continue;
        const defIds = isTotalWar(war)
          ? getWarDefenders(world, war)
          : [war.mainDefenderId ?? war.defenders?.[0]].filter((id) => id != null);
        const ax = sxOf((ca.center % mw) + 0.5);
        const ay = syOf(Math.floor(ca.center / mw) + 0.5);
        for (const did of defIds) {
          const kd = world.getKingdom(did);
          const cd = kd ? world.getCity(kd.capitalCityId) : null;
          if (!cd || !cd.alive) continue;
          const dx = sxOf((cd.center % mw) + 0.5);
          const dy = syOf(Math.floor(cd.center / mw) + 0.5);
          const mx = (ax + dx) / 2;
          const my = (ay + dy) / 2 - Math.min(48, Math.hypot(dx - ax, dy - ay) * 0.18);
          ctx.strokeStyle = 'rgba(20,10,6,0.38)';
          ctx.lineWidth = 3.2;
          ctx.setLineDash([7, 5]);
          ctx.lineDashOffset = -(timeMs / 45);
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.quadraticCurveTo(mx, my, dx, dy);
          ctx.stroke();
          ctx.strokeStyle = isTotalWar(war) ? 'rgba(243,150,31,0.82)' : 'rgba(229,77,59,0.74)';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.quadraticCurveTo(mx, my, dx, dy);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.lineDashOffset = 0;
          const cx = (ax + dx) * 0.25 + mx * 0.5;
          const cy = (ay + dy) * 0.25 + my * 0.5;
          ctx.fillStyle = '#2d1c10';
          ctx.fillRect(Math.round(cx - 8), Math.round(cy - 8), 16, 16);
          ctx.fillStyle = isTotalWar(war) ? '#b85c14' : '#a43129';
          ctx.fillRect(Math.round(cx - 7), Math.round(cy - 7), 14, 14);
          drawPixelIcon(ctx, 'sword', cx, cy, 0.9, 'multi', null);
          this.labelHits.push({ x: cx - 10, y: cy - 10, w: 20, h: 20, kind: 'war', id: war.id });
        }
      }
    }

    // 贸易路线（与陆路商队动画配合）
    if (mode === 'trade') {
      for (const route of world.routes) {
        if (!route.active || !route.path || route.path.length < 2) continue;
        // 不平等（强开）商路用绯红色区分，普通海路蓝、陆路金
        ctx.strokeStyle = route.unequal ? 'rgba(214,48,64,0.96)' : route.sea ? 'rgba(40,126,196,0.92)' : 'rgba(186,126,34,0.92)';
        ctx.lineWidth = clamp(scale * 0.26, 1.8, 3.2);
        ctx.setLineDash([7, 5]);
        ctx.lineDashOffset = -(timeMs / (route.sea ? 65 : 85));
        ctx.beginPath();
        const stepN = Math.max(1, Math.floor(route.path.length / 56));
        let started = false;
        for (let i = 0; i < route.path.length; i += stepN) {
          const t = route.path[i];
          const x = sxOf((t % mw) + 0.5);
          const y = syOf(Math.floor(t / mw) + 0.5);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        const last = route.path[route.path.length - 1];
        ctx.lineTo(sxOf((last % mw) + 0.5), syOf(Math.floor(last / mw) + 0.5));
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
    }

    // 海上商船与陆路商旅马车（贸易/政治视图鲜活呈现商路）
    if (mode !== 'terrain' && scale >= 1.6) {
      const shipPixel = boatPixelForScale(scale);
      for (const route of world.routes) {
        if (!route.active) continue;
        const ca = world.getCity(route.a);
        const shipColor = route.unequal ? '#d63040' : (ca ? (world.getKingdom(ca.kingdomId)?.color || '#c94f45') : '#c94f45');
        if (route.sea) {
          let line = this.seaRouteCache.get(route);
          if (line === undefined) {
            line = buildSeaRouteLine(world, route);
            this.seaRouteCache.set(route, line);
          }
          if (!line) continue;
          const st = seaShipState(world, route, line, timeMs);
          const sx = sxOf(st.x);
          const sy = syOf(st.y);
          if (sx < -40 || sy < -40 || sx > vw + 40 || sy > vh + 40) continue;
          const bob = Math.round(Math.sin(timeMs / 340 + st.seed * 12) * 0.66);
          drawBoatIcon(ctx, 'merchant', sx, sy, shipPixel, shipColor, {
            facing: st.facing,
            bob,
            wake: true,
            wakePhase: (timeMs / 520 + st.seed) % 1,
          });
        } else if (scale >= 2.8) {
          let line = this.landRouteCache.get(route);
          if (line === undefined) {
            line = buildLandRouteLine(world, route);
            this.landRouteCache.set(route, line);
          }
          if (!line) continue;
          const st = seaShipState(world, route, line, timeMs * 0.72);
          const sx = sxOf(st.x);
          const sy = syOf(st.y);
          if (sx < -30 || sy < -30 || sx > vw + 30 || sy > vh + 30) continue;
          const bob = Math.round(Math.sin(timeMs / 240 + st.seed * 8) * 0.5);
          drawCaravanSprite(ctx, sx, sy, clamp(Math.floor(scale / 3.4), 1, 2), shipColor, { facing: st.facing, bob });
        }
      }
    }

    // 建筑 & 在建脚手架
    if (scale >= 3.4) {
      const draws = [];
      for (const city of world.cities) {
        if (!city.alive) continue;
        const k = world.getKingdom(city.kingdomId);
        if (!k) continue;
        const cx = city.center % mw, cy = Math.floor(city.center / mw);
        const scx = sxOf(cx + 0.5), scy = syOf(cy + 0.5);
        const cullM = Math.max(140, scale * 24);
        if (scx < -cullM || scy < -cullM || scx > vw + cullM || scy > vh + cullM) continue;
        for (const b of city.buildings) {
          if (b.x > vis.x1 + 2 || b.x < vis.x0 - 2 || b.y > vis.y1 + 2 || b.y < vis.y0 - 2) continue;
          const isPalace = b.type === 'palace';
          const isHouse = b.type === 'house';
          const isWonder = b.type === 'wonder';
          const size = scale * (
            isWonder ? 3.3
            : isPalace ? 2.35 + 0.35 * b.level
            : isHouse ? 1.62 + 0.09 * Math.min(6, b.level)
            : 1.75 + 0.12 * b.level
          );
          draws.push({
            x: sxOf(b.x + 0.5), y: syOf(b.y + (isWonder ? 0.66 : 0.58)), size, type: b.type, level: b.level,
            wonderId: isWonder ? b.wonderId : null, color: k.color, yKey: b.y, construct: false,
          });
        }
        const bp = city.buildProject;
        if (bp && bp.action === 'build' && bp.tile != null && bp.tile >= 0) {
          const bx = bp.tile % mw;
          const by = Math.floor(bp.tile / mw);
          if (bx >= vis.x0 - 2 && bx <= vis.x1 + 2 && by >= vis.y0 - 2 && by <= vis.y1 + 2) {
            const prog = clamp((bp.progress || 0) / Math.max(1, bp.total || 3), 0, 1);
            draws.push({ x: sxOf(bx + 0.5), y: syOf(by + 0.58), size: scale * 1.85, prog, yKey: by + 0.01, construct: true });
          }
        }
        const wp = city.wonderProject;
        if (wp && wp.tile != null && wp.tile >= 0) {
          const wxp = wp.tile % mw;
          const wyp = Math.floor(wp.tile / mw);
          if (wxp >= vis.x0 - 2 && wxp <= vis.x1 + 2 && wyp >= vis.y0 - 2 && wyp <= vis.y1 + 2) {
            const prog = clamp((wp.progress || 0) / Math.max(1, wp.total || 12), 0, 1);
            draws.push({ x: sxOf(wxp + 0.5), y: syOf(wyp + 0.64), size: scale * 2.7, prog, yKey: wyp + 0.01, construct: true, wonderScaffold: true });
          }
        }
      }
      draws.sort((a, b) => a.yKey - b.yKey);
      for (const d of draws) {
        if (d.construct) {
          const sp = getConstructionSprite(d.prog);
          ctx.drawImage(sp, d.x - d.size / 2, d.y - d.size * 0.68, d.size, d.size);
        } else if (d.wonderId) {
          const sp = getWonderSprite(d.wonderId, d.color);
          ctx.drawImage(sp, d.x - d.size / 2, d.y - d.size * 0.76, d.size, d.size);
        } else {
          const sp = getBuildingSprite(d.type, d.level, d.color);
          ctx.drawImage(sp, d.x - d.size / 2, d.y - d.size * 0.68, d.size, d.size);
        }
      }
    }

    // 战况预计算：被攻打/占领中的城市、密谋中的城市、各国兵力/兵力上限
    const besieged = new Map(); // cityId -> { progress(0~1), by(kingdomId) }
    for (const city of world.cities) {
      if (!city.alive) continue;
      if (city.captureTicks > 0 && city.beingCapturedBy) {
        besieged.set(city.id, { progress: clamp(city.captureTicks / 100, 0, 1), by: city.beingCapturedBy });
      }
    }
    for (const a of world.armies) {
      if (!a.alive || a.kind !== 'field') continue;
      if (a.state === 'sieging' && a.targetCityId) {
        const c = world.getCity(a.targetCityId);
        if (!c || !c.alive) continue;
        if (!besieged.has(c.id)) besieged.set(c.id, { progress: clamp((c.captureTicks || 0) / 100, 0, 1), by: a.kingdomId });
      }
    }
    for (const b of world.battles || []) {
      if (!b.active || !b.cityId) continue;
      const c = world.getCity(b.cityId);
      if (!c || !c.alive || besieged.has(c.id)) continue;
      const attacker = b.sides.find((s) => s.kingdomId !== c.kingdomId) || b.sides[0];
      besieged.set(c.id, { progress: clamp((c.captureTicks || 0) / 100, 0, 1), by: attacker?.kingdomId });
    }
    const plotByCity = new Map();
    for (const p of world.plots || []) {
      if (p.state === 'active' && p.type === 'rebellion') plotByCity.set(p.initiatorCityId, p);
    }
    // 现役军队按在世单位统计（阵亡者立即从统计中移除，不等战役结算）
    const armyNow = new Map();
    for (const a of world.armies) {
      if (!a.alive) continue;
      let aliveN = 0;
      for (const u of a.units) {
        const p = world.getPerson(u.pid);
        if (p && p.alive) aliveN++;
      }
      armyNow.set(a.kingdomId, (armyNow.get(a.kingdomId) || 0) + aliveN);
    }
    const armyMaxCache = new Map();
    const armyMaxOf = (k) => {
      if (!k) return 0;
      if (armyMaxCache.has(k.id)) return armyMaxCache.get(k.id);
      let mx = fieldArmyCap(world, k);
      for (const cid of k.cities) {
        const c = world.getCity(cid);
        if (c && c.alive) mx += garrisonTarget(world, c, k);
      }
      armyMaxCache.set(k.id, mx);
      return mx;
    };

    // 静态标签（国名/城名/家族/同盟）优先固定占位，彻底与战时动态标牌隔离，避免因人口±1或行军/战役导致闪烁跳动
    const safeTop = Math.max(0, uiState.labelTop ?? 0);
    const safeBottom = Math.min(vh, uiState.labelBottom ?? vh);
    const selected = uiState.selection || null;
    const camKey = `${mode}|${Math.round(scale * 10)}|${Math.round(camera.x * 2)}|${Math.round(camera.y * 2)}|${Math.round(safeTop / 4)}|${Math.round(safeBottom / 4)}|${selected?.kind || ''}:${selected?.id || ''}`;
    if (this._labelCamKey !== camKey) {
      this._labelCamKey = camKey;
      this._labelSlotCache.clear();
    }
    const staticOccupied = [];
    const overlaps = (a, b) => a.x < b.x + b.w + 4 && a.x + a.w + 4 > b.x && a.y < b.y + b.h + 3 && a.y + a.h + 3 > b.y;
    const placeStaticBox = (cacheKey, w, h, cx, cy, gap = 12, allowOverlap = false) => {
      if (cy < safeTop - 10 || cy > safeBottom + 10 || cx < -24 || cx > vw + 24) return null;
      // 碰撞盒宽度按 16px 阶梯量化，数字从 99→100 变化时不改变碰撞结果，杜绝闪烁
      const qw = Math.max(w, Math.ceil(w / 16) * 16);
      const slots = [
        [0, -(gap + h / 2)],
        [0, gap + h / 2],
      ];
      const buildRect = (slotIdx) => {
        const [dx, dy] = slots[slotIdx];
        const x = Math.max(4, Math.min(vw - w - 4, Math.round(cx + dx - w / 2)));
        const y = Math.max(safeTop, Math.min(safeBottom - h, Math.round(cy + dy - h / 2)));
        if (x < 4 || y < safeTop || x + w > vw - 4 || y + h > safeBottom) return null;
        return { x, y, w, h, qx: Math.max(4, Math.round(cx + dx - qw / 2)), qw };
      };
      const testHit = (r) => staticOccupied.some((o) => overlaps({ x: r.qx, y: r.y, w: r.qw, h: r.h }, o));
      const cached = this._labelSlotCache.get(cacheKey);
      if (cached !== undefined) {
        if (cached === -1) {
          if (!allowOverlap) return null;
        } else {
          const r = buildRect(cached);
          if (r && (allowOverlap || !testHit(r))) {
            staticOccupied.push({ x: r.qx, y: r.y, w: r.qw, h: r.h });
            return { x: r.x, y: r.y, w: r.w, h: r.h };
          }
        }
      }
      for (let si = 0; si < slots.length; si++) {
        const r = buildRect(si);
        if (!r) continue;
        if (!testHit(r)) {
          staticOccupied.push({ x: r.qx, y: r.y, w: r.qw, h: r.h });
          this._labelSlotCache.set(cacheKey, si);
          return { x: r.x, y: r.y, w: r.w, h: r.h };
        }
      }
      if (!allowOverlap) {
        this._labelSlotCache.set(cacheKey, -1);
        return null;
      }
      const r0 = buildRect(0) || { x: Math.max(4, Math.min(vw - w - 4, Math.round(cx - w / 2))), y: Math.max(safeTop, Math.round(cy - gap - h)), w, h, qx: Math.max(4, Math.round(cx - qw / 2)), qw };
      staticOccupied.push({ x: r0.qx, y: r0.y, w: r0.qw, h: r0.h });
      this._labelSlotCache.set(cacheKey, 0);
      return { x: r0.x, y: r0.y, w: r0.w, h: r0.h };
    };
    const battlePanelRect = (cx, cy, compact = false) => {
      const pw = compact ? 74 : clamp(scale * 11.5, 126, 148);
      const ph = compact ? 18 : 42;
      const x = clamp(Math.round(cx - pw / 2), 4, Math.max(4, vw - pw - 4));
      const y = clamp(Math.round(cy - scale * 1.4 - ph - (compact ? 6 : 12)), safeTop + 2, Math.max(safeTop + 2, safeBottom - ph - 2));
      return { x, y, w: pw, h: ph };
    };

    // 国家人口缓存
    const kPopCache = new Map();
    const kPopOf = (k) => {
      if (kPopCache.has(k.id)) return kPopCache.get(k.id);
      let s = 0;
      for (const cid of k.cities) { const c = world.getCity(cid); if (c && c.alive) s += c.pop || 0; }
      kPopCache.set(k.id, s);
      return s;
    };

    // 收集城市信息并绘制标记
    const cityInfos = [];
    for (const city of world.cities) {
      if (!city.alive) continue;
      const k = world.getKingdom(city.kingdomId);
      if (!k) continue;
      const cx = city.center % world.width;
      const cy = Math.floor(city.center / world.width);
      const sx = sxOf(cx + 0.5);
      const sy = syOf(cy + 0.5);
      if (sx < -70 || sy < -70 || sx > vw + 70 || sy > vh + 70) continue;
      const color = modeColorOfCity(world, city, mode);
      const isCap = k.capitalCityId === city.id;
      const isSel = !!(selected && ((selected.kind === 'city' && selected.id === city.id) || (selected.kind === 'kingdom' && selected.id === city.kingdomId)));
      const r = Math.max(3, scale * 0.55);
      if (scale < 3.4) {
        ctx.fillStyle = color;
        ctx.fillRect(Math.round(sx - r / 2), Math.round(sy - r / 2), Math.round(r), Math.round(r));
        ctx.strokeStyle = '#1d120a';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(Math.round(sx - r / 2) - 0.5, Math.round(sy - r / 2) - 0.5, Math.round(r) + 1, Math.round(r) + 1);
        if (isCap) {
          ctx.fillStyle = '#ffe59a';
          ctx.fillRect(Math.round(sx) - 1, Math.round(sy) - 1, 3, 3);
        }
      }
      if (isCap && (mode === 'political' || mode === 'war')) drawPixelIcon(ctx, 'crown', sx, sy - r - 8, scale >= 3.4 ? 1.2 : 1, 'multi', null);
      if (mode === 'trade' && (city.local?.tradeRoutes > 0 || (city.buildings || []).some((b) => b.type === 'market' || b.type === 'dock'))) {
        drawPixelIcon(ctx, 'gold', sx, sy - r - 8, scale >= 3.4 ? 1.15 : 1, 'multi', null);
      }
      // 密谋中的城市：城头火种标记，概览缩放亦可见
      if (!isCap && plotByCity.has(city.id)) drawPixelIcon(ctx, 'fire', sx, sy - r - 8, scale >= 3.4 ? 1.2 : 1, 'multi', null);
      cityInfos.push({ city, k, sx, sy, color, isCap, isSel });
    }

    // 国家标签（固定锚位、无底板国名 + 人口/军队数据，不塞易变状态文字避免宽窄跳动闪烁）
    const nameFs = scale >= 4.6 ? 19 : 16;
    const subFs = scale >= 4.6 ? 12 : 11;
    const iconPix = 1;
    const ICON_SZ = Math.ceil(14 * iconPix);
    const subH = 15;
    const dotW = 15;
    const HALO = 'rgba(252,246,229,0.92)';
    const capTitleOf = (info) => `${info.k.name}·${info.city.name}`;
    const capSubOf = (info) => {
      const { city, k } = info;
      const popTxt = formatPop(kPopOf(k));
      const armyTxt = `${armyNow.get(k.id) || 0}/${armyMaxOf(k)}`;
      const alertCol = besieged.has(city.id) ? '#c93e32' : (plotByCity.has(city.id) || (city.loyalty != null && city.loyalty < 0)) ? '#d48224' : null;
      return { popTxt, armyTxt, alertCol };
    };
    const capSubWidth = (m) => {
      ctx.font = `600 ${subFs}px ${TAG_FONT}`;
      return ICON_SZ + 4 + ctx.measureText(m.popTxt).width + 10 + ICON_SZ + 4 + ctx.measureText(m.armyTxt).width;
    };
    if (mode === 'political') {
      const caps = cityInfos.filter((i) => i.isCap).sort(stableLabelSort);
      const gap = scale * 0.85 + 9;
      for (const info of caps) {
        const { sx, sy, isSel, color } = info;
        const title = capTitleOf(info);
        const m = capSubOf(info);
        ctx.font = `700 ${nameFs}px ${MAP_FONT}`;
        const tw = ctx.measureText(title).width;
        const h1 = nameFs + 4;
        // 为次行数字预留稳定最小宽度，避免 99→100 切换 1/2 行模式导致跳动
        const fullW = Math.ceil(Math.max(tw + dotW, capSubWidth(m), 94));
        const fullH = h1 + 2 + subH;
        const rect = placeStaticBox(`cap:${info.k.id}`, fullW, fullH, sx, sy, gap, isSel);
        if (rect) {
          this.labelHits.push({ x: rect.x, y: rect.y, w: rect.w, h: rect.h, kind: 'kingdom', id: info.k.id });
          const bx = rect.x;
          const by = rect.y;
          const dy = by + Math.round(h1 / 2);
          ctx.fillStyle = 'rgba(20,12,6,0.72)';
          ctx.fillRect(bx - 1, dy - 5, 11, 11);
          ctx.fillStyle = color;
          ctx.fillRect(bx, dy - 4, 9, 9);
          if (m.alertCol) {
            ctx.fillStyle = m.alertCol;
            ctx.fillRect(bx + 6, dy - 6, 5, 5);
          }
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';
          ctx.font = `700 ${nameFs}px ${MAP_FONT}`;
          const tx = bx + dotW;
          ctx.strokeStyle = HALO;
          ctx.lineWidth = 3.6;
          ctx.strokeText(title, tx, dy);
          ctx.fillStyle = color;
          ctx.fillText(title, tx, dy);
          const sy2 = by + h1 + 2 + subH / 2;
          let x0 = bx + 2;
          drawPixelIcon(ctx, 'pop', x0 + ICON_SZ / 2, sy2 - 0.5, iconPix, '#3c2a18', HALO);
          x0 += ICON_SZ + 4;
          ctx.font = `600 ${subFs}px ${TAG_FONT}`;
          ctx.strokeStyle = HALO;
          ctx.lineWidth = 3.2;
          ctx.strokeText(m.popTxt, x0, sy2 + 0.5);
          ctx.fillStyle = '#2f2013';
          ctx.fillText(m.popTxt, x0, sy2 + 0.5);
          x0 += ctx.measureText(m.popTxt).width + 10;
          drawPixelIcon(ctx, 'army', x0 + ICON_SZ / 2, sy2 - 0.5, iconPix, '#3c2a18', HALO);
          x0 += ICON_SZ + 4;
          ctx.strokeText(m.armyTxt, x0, sy2 + 0.5);
          ctx.fillText(m.armyTxt, x0, sy2 + 0.5);
          ctx.textAlign = 'start';
          ctx.textBaseline = 'alphabetic';
          continue;
        }
        // 空间不足：仅保留一行国名
        const nameOnlyFs = nameFs - 2;
        ctx.font = `700 ${nameOnlyFs}px ${MAP_FONT}`;
        const nw = Math.ceil(ctx.measureText(title).width) + dotW;
        const nh = nameOnlyFs + 6;
        const rect2 = placeStaticBox(`cap1:${info.k.id}`, nw, nh, sx, sy, gap, isSel);
        if (!rect2) continue;
        this.labelHits.push({ x: rect2.x, y: rect2.y, w: rect2.w, h: rect2.h, kind: 'kingdom', id: info.k.id });
        const bx = rect2.x;
        const by = rect2.y + rect2.h / 2;
        ctx.fillStyle = 'rgba(20,12,6,0.72)';
        ctx.fillRect(bx - 1, by - 5, 11, 11);
        ctx.fillStyle = color;
        ctx.fillRect(bx, by - 4, 9, 9);
        ctx.font = `700 ${nameOnlyFs}px ${MAP_FONT}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = HALO;
        ctx.lineWidth = 3.4;
        ctx.strokeText(title, bx + dotW, by);
        ctx.fillStyle = color;
        ctx.fillText(title, bx + dotW, by);
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
      }
    }

    // 家族视图与同盟视图专有地图标签（同样走固定槽位，杜绝闪烁）
    if (mode === 'clan') {
      const shownClans = new Set();
      for (const info of cityInfos.slice().sort(stableLabelSort)) {
        const k = info.k;
        const lord = info.city.lordId ? world.getPerson(info.city.lordId) : null;
        const clan = (lord?.clanId ? world.getClan(lord.clanId) : null) || (k.royalClanId ? world.getClan(k.royalClanId) : null);
        if (!clan || !clan.alive || shownClans.has(clan.id)) continue;
        shownClans.add(clan.id);
        const label = `${clan.name} · ${clan.members.length}人`;
        ctx.font = `700 13px ${MAP_FONT}`;
        const tw = ctx.measureText(label).width;
        const rect = placeStaticBox(`clan:${clan.id}`, Math.ceil(tw) + 18, 20, info.sx, info.sy, scale * 0.8 + 10, info.isSel);
        if (!rect) continue;
        this.labelHits.push({ x: rect.x, y: rect.y, w: rect.w, h: rect.h, kind: 'clan', id: clan.id });
        const lx = rect.x + 15;
        const ly = rect.y + rect.h / 2;
        ctx.fillStyle = 'rgba(20,12,6,0.72)';
        ctx.fillRect(rect.x, ly - 5, 10, 10);
        ctx.fillStyle = info.color;
        ctx.fillRect(rect.x + 1, ly - 4, 8, 8);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = HALO;
        ctx.lineWidth = 3.4;
        ctx.strokeText(label, lx, ly);
        ctx.fillStyle = info.color;
        ctx.fillText(label, lx, ly);
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
      }
    } else if (mode === 'alliance') {
      for (const al of world.alliances || []) {
        if (!al.active || !al.members?.length) continue;
        const leadK = world.getKingdom(al.members[0]);
        const cap = leadK ? world.getCity(leadK.capitalCityId) : null;
        if (!cap || !cap.alive) continue;
        const ax = sxOf((cap.center % mw) + 0.5);
        const ay = syOf(Math.floor(cap.center / mw) + 0.5);
        if (ax < -60 || ay < -60 || ax > vw + 60 || ay > vh + 60) continue;
        const col = allianceColorOf(al);
        const label = `${al.name} (${al.members.length}国)`;
        ctx.font = `700 14px ${MAP_FONT}`;
        const tw = ctx.measureText(label).width;
        const rect = placeStaticBox(`al:${al.id}`, Math.ceil(tw) + 20, 22, ax, ay, scale * 0.85 + 11, false);
        if (!rect) continue;
        this.labelHits.push({ x: rect.x, y: rect.y, w: rect.w, h: rect.h, kind: 'alliance', id: al.id });
        const ly = rect.y + rect.h / 2;
        drawPixelIcon(ctx, 'alliance', rect.x + 8, ly, 1, 'multi', null);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = HALO;
        ctx.lineWidth = 3.6;
        ctx.strokeText(label, rect.x + 17, ly);
        ctx.fillStyle = col;
        ctx.fillText(label, rect.x + 17, ly);
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
      }
    }

    // 城市地名（先于动态行军/战役/谋划气泡排版，采用稳定 ID 排序与固定槽位，不再闪烁跳动）
    if (scale >= 2.3) {
      const fs = scale >= 5 ? 14 : 12;
      const names = (mode === 'political'
        ? cityInfos.filter((i) => !i.isCap && (i.isSel || scale >= 4.4))
        : cityInfos)
        .sort(stableLabelSort);
      for (const info of names) {
        const { city, sx, sy, color, isSel } = info;
        let label = city.name;
        if (scale >= 7) label += ` · ${formatPop(city.pop || 0)}`;
        ctx.font = `700 ${fs}px ${MAP_FONT}`;
        const tw = ctx.measureText(label).width;
        const rect = placeStaticBox(`city:${city.id}`, Math.ceil(tw) + 6, fs + 7, sx, sy, scale * 0.7 + 8, isSel);
        if (!rect) continue;
        this.labelHits.push({ x: rect.x, y: rect.y, w: rect.w, h: rect.h, kind: 'city', id: city.id });
        const lx = rect.x + rect.w / 2;
        const ly = rect.y + rect.h / 2;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(252,246,229,0.86)';
        ctx.lineWidth = 3;
        ctx.strokeText(label, lx, ly);
        ctx.fillStyle = color;
        ctx.fillText(label, lx, ly);
        if (besieged.has(city.id)) {
          ctx.fillStyle = '#b5453a';
          ctx.fillRect(Math.round(lx + tw / 2 + 4), Math.round(ly - 4), 7, 7);
        } else if (plotByCity.has(city.id) || (city.loyalty != null && city.loyalty < 0)) {
          ctx.fillStyle = '#a05a1e';
          ctx.fillRect(Math.round(lx + tw / 2 + 4), Math.round(ly - 4), 7, 7);
        }
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
      }
    }

    // 动态战时/行军/谋划占位表：避开已固定的国名/城名，远景全面轻量化不挡地图
    const occupied = staticOccupied.slice();
    const placeTransientBox = (w, h, cx, cy, gap = 10, allowOverlap = false) => {
      if (cy < safeTop - 10 || cy > safeBottom + 10 || cx < -24 || cx > vw + 24) return null;
      const cands = [
        [0, -(gap + h / 2)], [0, gap + h / 2],
        [gap + w / 2, 0], [-(gap + w / 2), 0],
      ];
      for (const [dx, dy] of cands) {
        const x = Math.max(4, Math.min(vw - w - 4, Math.round(cx + dx - w / 2)));
        const y = Math.max(safeTop, Math.min(safeBottom - h, Math.round(cy + dy - h / 2)));
        if (x < 4 || y < safeTop || x + w > vw - 4 || y + h > safeBottom) continue;
        const rect = { x, y, w, h };
        if (!occupied.some((o) => overlaps(rect, o))) { occupied.push(rect); return rect; }
      }
      if (!allowOverlap) return null;
      const x = Math.max(4, Math.min(vw - w - 4, Math.round(cx - w / 2)));
      const y = Math.max(safeTop, Math.min(safeBottom - h, Math.round(cy - gap - h)));
      const rect = { x, y, w, h };
      occupied.push(rect);
      return rect;
    };

    const hasActiveWar = (world.wars || []).some((w) => w.active);
    const baseWarProf = warDisplayProfile(scale, mode, false);

    // 谋划气泡：每城至多展示 1 枚，战时远景过滤交战区低优和谈/结盟气泡，避免满屏杂乱
    const plotBubbles = [];
    const bubbleMetrics = plotBubbleMetrics(scale);
    const plotSeenCity = new Set();
    const plotPriority = (p) => (p.type === 'rebellion' ? 3 : p.type === 'war' ? 2 : 1);
    const sortedPlots = (world.plots || []).filter((p) => p && p.state === 'active').slice().sort((a, b) => plotPriority(b) - plotPriority(a) || a.id - b.id);
    for (const plot of sortedPlots) {
      if (hasActiveWar && !baseWarProf.showMinorPlotsInWar && (plot.type === 'stop_war' || plot.type === 'alliance' || plot.type === 'alliance_join')) {
        continue;
      }
      for (const cid of plotAnchorCityIds(world, plot)) {
        if (plotSeenCity.has(cid)) continue;
        const city = world.getCity(cid);
        if (!city || !city.alive) continue;
        if (hasActiveWar && !baseWarProf.showMinorPlotsInWar && besieged.has(cid) && plot.type !== 'rebellion') continue;
        const sx = sxOf((city.center % world.width) + 0.5);
        const sy = syOf(Math.floor(city.center / world.width) + 0.5);
        if (sx < -60 || sy < -60 || sx > vw + 60 || sy > vh + 60) continue;
        plotSeenCity.add(cid);
        const tipY = sy - bubbleMetrics.tipGap;
        const rect = {
          x: Math.round(sx - bubbleMetrics.boxW / 2 - 2),
          y: Math.round(tipY - bubbleMetrics.tailH - bubbleMetrics.boxH - 2),
          w: bubbleMetrics.boxW + 4,
          h: bubbleMetrics.boxH + bubbleMetrics.tailH + 4,
        };
        occupied.push(rect);
        plotBubbles.push({ plot, cityId: cid, x: sx, y: sy, rect });
      }
    }

    // 征军标签分层：远景用极小兵力数字胶囊（不遮图），近景/战争视图/选中再显示将名旗牌（至多 6 面）
    const armyLabels = new Map();
    const fieldArmies = (world.armies || [])
      .filter((a) => a.alive && a.kind === 'field' && !a.battleId)
      .sort((a, b) => {
        const sa = selected && selected.kind === 'army' && selected.id === a.id ? 1 : 0;
        const sb = selected && selected.kind === 'army' && selected.id === b.id ? 1 : 0;
        return (sb - sa) || ((b.units?.length || 0) - (a.units?.length || 0)) || (a.id - b.id);
      });
    let fullArmyTagCount = 0;
    for (const army of fieldArmies) {
      const sfx = sxOf(army.x), sfy = syOf(army.y);
      if (sfx < -50 || sfy < -50 || sfx > vw + 50 || sfy > vh + 50) continue;
      const isSel = !!(selected && selected.kind === 'army' && selected.id === army.id);
      const prof = warDisplayProfile(scale, mode, isSel);
      if (prof.armyLabelStyle === 'none') continue;
      if (prof.armyLabelStyle === 'pill' || (!isSel && fullArmyTagCount >= 6)) {
        const countTxt = String(army.units.length);
        const pw = Math.max(18, countTxt.length * 7 + 8);
        const ph = 14;
        const rect = placeTransientBox(pw, ph, sfx, sfy, Math.max(7, scale * 0.9 + 4), isSel);
        if (rect) armyLabels.set(army.id, { style: 'pill', rect, label: countTxt, bw: pw, bh: ph, showSupply: false });
        continue;
      }
      const k = world.getKingdom(army.kingdomId);
      const leader = army.leaderId ? world.getPerson(army.leaderId) : null;
      const label = `${leader ? leader.name : (k?.name || '') + '军'} · ${army.units.length}`;
      ctx.font = `700 11px ${TAG_FONT}`;
      const tw = ctx.measureText(label).width;
      const bw = Math.ceil(tw) + 16;
      const bh = 18;
      const supplyRatio = clamp((army.supply ?? 60) / (army.maxSupply ?? 60), 0, 1);
      const showSupply = isSel || supplyRatio < 0.45;
      const rect = placeTransientBox(bw, bh + (showSupply ? 6 : 0), sfx, sfy, Math.max(10, scale * 1.1 + 6), isSel);
      if (rect) {
        fullArmyTagCount++;
        armyLabels.set(army.id, { style: 'full', rect, label, bw, bh, showSupply });
      }
    }

    // 流民队伍
    for (const band of world.bands) {
      const bx = band.center % world.width;
      const by = Math.floor(band.center / world.width);
      if (bx < vis.x0 - 2 || bx > vis.x1 + 2 || by < vis.y0 - 2 || by > vis.y1 + 2) continue;
      for (const pid of band.personIds) {
        const p = world.getPerson(pid);
        if (!p || !p.alive) continue;
        const px = sxOf((p.x ?? bx) + 0.5);
        const py = syOf((p.y ?? by) + 0.5);
        ctx.fillStyle = '#efe2c2';
        ctx.fillRect(Math.round(px - 1.5), Math.round(py - 1.5), 3, 3);
        ctx.strokeStyle = '#5c4630';
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(px - 1.5) - 0.5, Math.round(py - 1.5) - 0.5, 4, 4);
      }
      if (scale >= 2.4) {
        const sx0 = sxOf(bx + 0.5);
        const sy0 = syOf(by + 0.5) - scale * 1.4 - 14;
        ctx.font = `600 12px ${TAG_FONT}`;
        const tw = ctx.measureText('流民').width;
        ctx.fillStyle = 'rgba(244,228,189,0.94)';
        ctx.fillRect(Math.round(sx0 - tw / 2 - 5), Math.round(sy0 - 9), Math.round(tw + 10), 18);
        ctx.strokeStyle = '#2d1c10';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(Math.round(sx0 - tw / 2 - 5) + 0.5, Math.round(sy0 - 9) + 0.5, Math.round(tw + 10) - 1, 17);
        ctx.fillStyle = '#5c4128';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('流民', sx0, sy0 + 0.5);
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
      }
    }

    // 行军路线（征军）
    for (const army of world.armies) {
      if (!army.alive || army.kind !== 'field' || army.battleId) continue;
      const isSel = selected && selected.kind === 'army' && selected.id === army.id;
      if (!isSel && mode !== 'war') continue;
      if (!army.path || army.pathIdx >= army.path.length) continue;
      const drawPath = (color, width, dash) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.moveTo(sxOf(army.x), syOf(army.y));
        for (let i = Math.max(0, army.pathIdx); i < army.path.length; i += Math.max(1, Math.floor(army.path.length / 40))) {
          const t = army.path[i];
          ctx.lineTo(sxOf((t % world.width) + 0.5), syOf(Math.floor(t / world.width) + 0.5));
        }
        const last = army.path[army.path.length - 1];
        ctx.lineTo(sxOf((last % world.width) + 0.5), syOf(Math.floor(last / world.width) + 0.5));
        ctx.stroke();
      };
      drawPath('rgba(20,12,6,0.5)', clamp(scale * 0.2, 2, 3.4), [7, 5]);
      drawPath(isSel ? 'rgba(255,235,170,0.98)' : 'rgba(255,248,225,0.9)', clamp(scale * 0.12, 1.4, 2), [7, 5]);
      ctx.setLineDash([]);
    }

    // 围城 / 占领标记与渐进占领瓦片高亮（参考 WorldBox MapIconLibrary.drawCapturingZones）
    for (const [cityId, info] of besieged) {
      const city = world.getCity(cityId);
      if (!city || !city.alive) continue;
      const prog = info?.progress || 0;
      const byCol = world.getKingdom(info?.by)?.color || '#e2ab3b';
      if (mode !== 'terrain' && prog > 0.02) {
        const capTiles = capturedTileSlice(world, city, prog);
        if (capTiles.length) {
          const pulseA = (0.34 + 0.18 * Math.sin(timeMs / 180)).toFixed(2);
          ctx.fillStyle = rgba(byCol, Number(pulseA));
          const ts = Math.ceil(scale);
          for (const ti of capTiles) {
            const tx = ti % mw, ty = Math.floor(ti / mw);
            if (tx < vis.x0 - 1 || tx > vis.x1 + 1 || ty < vis.y0 - 1 || ty > vis.y1 + 1) continue;
            ctx.fillRect(Math.floor(sxOf(tx)), Math.floor(syOf(ty)), ts, ts);
          }
        }
      }
      const sx = sxOf((city.center % world.width) + 0.5);
      const sy = syOf(Math.floor(city.center / world.width) + 0.5);
      const r = Math.max(18, scale * 4.2);
      ctx.strokeStyle = 'rgba(20,12,6,0.6)';
      ctx.lineWidth = 4;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = byCol;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      const bw = 56, bh = 12;
      const bx = Math.round(sx - bw / 2);
      const by = Math.round(sy + r + 6);
      ctx.fillStyle = '#2d1c10';
      ctx.fillRect(bx - 2, by - 2, bw + 4, bh + 4);
      ctx.fillStyle = '#d9bf88';
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = byCol;
      ctx.fillRect(bx, by, Math.round(bw * clamp(prog, 0, 1)), bh);
      ctx.font = `700 12px ${TAG_FONT}`;
      ctx.textAlign = 'center';
      const txt = `占领 ${Math.round(prog * 100)}%`;
      ctx.strokeStyle = 'rgba(20,12,6,0.85)';
      ctx.lineWidth = 3;
      ctx.strokeText(txt, sx, by - 6);
      ctx.fillStyle = '#fff3d0';
      ctx.fillText(txt, sx, by - 6);
      ctx.textAlign = 'start';
    }

    // 战争箭头提示（参考 WorldBox arrows_army_targets：战争/选中视角下指示征军攻势去向）
    for (const army of world.armies) {
      if (!army.alive || army.kind !== 'field' || army.battleId || !army.targetCityId) continue;
      const isSel = selected && selected.kind === 'army' && selected.id === army.id;
      if (!isSel && mode !== 'war') continue;
      if (army.objective === 'return' || army.state === 'routing') continue;
      const tc = world.getCity(army.targetCityId);
      if (!tc || !tc.alive || tc.kingdomId === army.kingdomId) continue;
      const ax = sxOf(army.x), ay = syOf(army.y);
      const tx = sxOf((tc.center % mw) + 0.5), ty = syOf(Math.floor(tc.center / mw) + 0.5);
      const distPx = Math.hypot(tx - ax, ty - ay);
      if (distPx < 14) continue;
      const kCol = world.getKingdom(army.kingdomId)?.color || '#e54d3b';
      const ang = Math.atan2(ty - ay, tx - ax);
      const ex = tx - Math.cos(ang) * Math.max(8, scale * 1.4);
      const ey = ty - Math.sin(ang) * Math.max(8, scale * 1.4);
      ctx.strokeStyle = rgba(kCol, 0.86);
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.lineDashOffset = -(timeMs / 48);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
      const ah = 7;
      ctx.fillStyle = kCol;
      ctx.beginPath();
      ctx.moveTo(ex + Math.cos(ang) * 4, ey + Math.sin(ang) * 4);
      ctx.lineTo(ex - Math.cos(ang - 0.52) * ah, ey - Math.sin(ang - 0.52) * ah);
      ctx.lineTo(ex - Math.cos(ang + 0.52) * ah, ey - Math.sin(ang + 0.52) * ah);
      ctx.closePath();
      ctx.fill();
    }

    // 征军（行军/围城/待命，未进入战役的）
    for (const army of world.armies) {
      if (!army.alive || army.kind !== 'field' || army.battleId) continue;
      const sfx = sxOf(army.x);
      const sfy = syOf(army.y);
      if (sfx < -50 || sfy < -50 || sfx > vw + 50 || sfy > vh + 50) continue;
      const k = world.getKingdom(army.kingdomId);
      const color = k?.color || '#888';
      const leader = army.leaderId ? world.getPerson(army.leaderId) : null;
      const isSel = selected && selected.kind === 'army' && selected.id === army.id;
      let angle = 0;
      if (army.path && army.pathIdx < army.path.length) {
        const t = army.path[army.pathIdx];
        angle = Math.atan2(Math.floor(t / world.width) + 0.5 - army.y, (t % world.width) + 0.5 - army.x);
      } else if (army.targetCityId) {
        const c = world.getCity(army.targetCityId);
        if (c) angle = Math.atan2(Math.floor(c.center / world.width) + 0.5 - army.y, (c.center % world.width) + 0.5 - army.x);
      }
      const onSea = isWaterTile(world.map, Math.floor(army.x), Math.floor(army.y));
      if (onSea) {
        // 军队渡海：绘制运输船图标，取代陆上军阵/方块标记
        const facing = Math.cos(angle) < -0.05 ? -1 : 1;
        const moving = army.state === 'marching';
        const bob = Math.round(Math.sin(timeMs / 360 + army.id * 1.7) * 0.66);
        drawBoatIcon(ctx, 'transport', sfx, sfy, boatPixelForScale(scale), color, {
          facing,
          bob,
          wake: moving,
          wakePhase: (timeMs / 420 + army.id * 0.23) % 1,
        });
      } else if (scale >= 3.2) {
        const ring = army.state === 'sieging' && army.targetCityId;
        const offsets = formationOffsets(army.units.length, ring ? 'circle' : (army.formation || 'block'));
        const placed = placeOffsets(offsets, army.x, army.y, ring ? 0 : angle, 0, null);
        const upx = clamp(Math.floor(scale / 4.2), 1, 3);
        const facing = Math.cos(angle) < -0.15 ? -1 : 1;
        const step = Math.floor(timeMs / 210 + army.id) % 2;
        for (let i = 0; i < army.units.length; i++) {
          const au = army.units[i];
          const pt = placed[i];
          if (!pt) continue;
          const ux = sxOf(pt.x), uy = syOf(pt.y);
          drawPixelUnit(ctx, ux, uy, upx, 'soldier', color, { isLeader: !!au.isLeader, facing, step });
        }
      } else {
        const r = clamp(scale * 0.55, 2.5, 4.5);
        ctx.fillStyle = color;
        ctx.fillRect(Math.round(sfx - r), Math.round(sfy - r), Math.round(r * 2), Math.round(r * 2));
        ctx.strokeStyle = '#fff3d0';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(Math.round(sfx - r) - 0.5, Math.round(sfy - r) - 0.5, Math.round(r * 2) + 1, Math.round(r * 2) + 1);
      }
      // 军旗标签（远景轻量数字胶囊，近景/战争视图/选中展开紧凑将名牌）
      const tagInfo = armyLabels.get(army.id);
      if (tagInfo) {
        const { style, rect, label, bw, bh, showSupply } = tagInfo;
        const { x: bx, y: by } = rect;
        this.labelHits.push({ x: bx, y: by, w: bw, h: bh, kind: 'army', id: army.id });
        if (style === 'pill') {
          ctx.fillStyle = 'rgba(24,15,9,0.82)';
          ctx.fillRect(bx, by, bw, bh);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
          ctx.fillStyle = '#f8ecd0';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = `700 10px ${TAG_FONT}`;
          ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
          ctx.textAlign = 'start';
        } else {
          ctx.fillStyle = 'rgba(16,10,5,0.34)';
          ctx.fillRect(bx + 1, by + 1, bw, bh);
          ctx.fillStyle = 'rgba(252,246,228,0.9)';
          ctx.fillRect(bx, by, bw, bh);
          ctx.strokeStyle = isSel ? '#e2ab3b' : '#2d1c10';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
          ctx.fillStyle = color;
          ctx.fillRect(bx + 4, by + 5, 7, 7);
          ctx.fillStyle = '#2b1b10';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.font = `700 11px ${TAG_FONT}`;
          ctx.fillText(label, bx + 14, by + bh / 2 + 0.5);
          ctx.textAlign = 'start';
          if (showSupply) {
            const sy2 = by + bh + 2;
            ctx.fillStyle = '#2d1c10';
            ctx.fillRect(bx, sy2, bw, 4);
            const ratio = clamp((army.supply ?? 60) / (army.maxSupply ?? 60), 0, 1);
            ctx.fillStyle = ratio > 0.5 ? '#4f8f5b' : ratio > 0.2 ? '#d9a43a' : '#b5453a';
            ctx.fillRect(bx + 1, sy2 + 1, Math.max(1, Math.round((bw - 2) * ratio)), 2);
          }
        }
      }
      if (isSel) {
        const pulse = 1 + Math.sin((performance.now() || 0) / 260) * 0.08;
        ctx.strokeStyle = 'rgba(255,226,140,0.95)';
        ctx.lineWidth = 2.2;
        const r = Math.max(20, scale * 3.2) * pulse;
        ctx.strokeRect(Math.round(sfx - r), Math.round(sfy - r), Math.round(r * 2), Math.round(r * 2));
      }
      ctx.textBaseline = 'alphabetic';
    }

    // 战役：像素小人、遗骸、战尘与双方兵力面板
    for (const battle of world.battles) {
      if (!battle.active) continue;
      const colors = battle.sides.map((s) => s.color || '#888');
      const eff = [0, 0];
      const al = [0, 0];
      const cx = sxOf(battle.centerX);
      const cy = syOf(battle.centerY);
      // 战役：像素士兵与遗骸盾牌（近景像素士兵，远景紧凑像素点）
      const upx = clamp(Math.floor(scale / 4.2), 1, 3);
      const usePixelUnit = scale >= 3.4;
      for (const u of battle.units) {
        const sx = sxOf(u.x), sy = syOf(u.y);
        if (sx < -20 || sy < -20 || sx > vw + 20 || sy > vh + 20) continue;
        if (u.state === 'dead') {
          if (usePixelUnit) drawDeadMarker(ctx, sx, sy, upx, colors[u.side]);
          continue;
        }
        if (u.state === 'escaped') continue;
        al[u.side]++;
        const r = (u.isLeader ? 1.5 : 1) * clamp(scale * 0.2, 1.3, 2.8);
        if (u.state === 'rout') {
          eff[u.side] += 0.25;
          ctx.strokeStyle = rgba(colors[u.side], 0.85);
          ctx.lineWidth = 1.4;
          ctx.strokeRect(Math.round(sx - r), Math.round(sy - r), Math.round(r * 2), Math.round(r * 2));
        } else if (usePixelUnit) {
          eff[u.side] += 1;
          const facing = (u.fx ?? 1) < -0.1 ? -1 : 1;
          const step = Math.floor(timeMs / 170 + (u.pid || 0)) % 2;
          drawPixelUnit(ctx, sx, sy, upx, 'soldier', colors[u.side], {
            isLeader: !!u.isLeader,
            facing,
            step,
            flash: (u.flash || 0) > 0,
            swing: (u.swing || 0) > 0,
          });
        } else {
          eff[u.side] += 1;
          ctx.fillStyle = u.flash > 0 ? '#fff6dc' : colors[u.side];
          ctx.fillRect(Math.round(sx - r), Math.round(sy - r), Math.round(r * 2), Math.round(r * 2));
          ctx.lineWidth = u.isLeader ? 1.5 : 0.7;
          ctx.strokeStyle = u.isLeader ? '#ffe08a' : 'rgba(18,10,5,0.6)';
          ctx.strokeRect(Math.round(sx - r) - 0.5, Math.round(sy - r) - 0.5, Math.round(r * 2) + 1, Math.round(r * 2) + 1);
          if ((u.swing || 0) > 0) {
            const fx = u.fx ?? 1, fy = u.fy ?? 0;
            ctx.strokeStyle = 'rgba(255,246,220,0.8)';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(sx + fx * 2, sy + fy * 2);
            ctx.lineTo(sx + fx * (3 + r * 2.2), sy + fy * (3 + r * 2.2));
            ctx.stroke();
          }
        }
      }
      // 战场特效：交锋战尘 / 兵器火花
      for (const f of battle.fx || []) {
        const px = sxOf(f.x), py = syOf(f.y);
        if (f.kind === 'clash' || f.kind === 'surge' || f.kind === 'chaos') {
          const k = clamp(f.t / 0.5, 0, 1);
          const rad = (1 - k) * 14 + 4;
          const col = f.kind === 'chaos' ? '196,90,70' : '255,236,180';
          ctx.strokeStyle = `rgba(${col},${k * 0.9})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(px, py, rad, 0, Math.PI * 2);
          ctx.stroke();
          if (f.kind === 'clash') {
            ctx.fillStyle = `rgba(226,196,140,${k * 0.55})`;
            ctx.fillRect(Math.round(px - rad), Math.round(py + 2), 3, 2);
            ctx.fillRect(Math.round(px + rad - 3), Math.round(py - 2), 3, 2);
          }
        } else {
          ctx.fillStyle = `rgba(255,220,120,${clamp(f.t * 4, 0, 1)})`;
          ctx.fillRect(Math.round(px), Math.round(py) - 6, 2, 2);
          ctx.fillRect(Math.round(px) - 5, Math.round(py), 2, 2);
          ctx.fillRect(Math.round(px) + 4, Math.round(py) + 2, 2, 2);
        }
      }
      if (scale >= 1.8) {
        const isBattleSel = !!(selected && selected.kind === 'battle' && selected.id === battle.id);
        const bProf = warDisplayProfile(scale, mode, isBattleSel);
        const compact = bProf.battleStyle === 'compact';
        const pr = battlePanelRect(cx, cy, compact);
        const { x: bx, y: by, w: pw, h: ph } = pr;
        this.labelHits.push({ x: bx, y: by, w: pw, h: ph, kind: 'battle', id: battle.id });
        if (compact) {
          // 远景轻量交战胶囊：[色点 左兵 ⚔ 右兵 色点]，不遮挡周边城邦与疆界
          ctx.fillStyle = 'rgba(26,16,9,0.86)';
          ctx.fillRect(bx, by, pw, ph);
          ctx.strokeStyle = '#d4a13a';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(bx + 0.5, by + 0.5, pw - 1, ph - 1);
          const midX = bx + pw / 2;
          const midY = by + ph / 2;
          ctx.fillStyle = colors[0];
          ctx.fillRect(bx + 4, midY - 3, 6, 6);
          ctx.fillStyle = colors[1];
          ctx.fillRect(bx + pw - 10, midY - 3, 6, 6);
          drawPixelIcon(ctx, 'sword', midX, midY, 0.85, 'multi', null);
          ctx.font = `700 10px ${TAG_FONT}`;
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#ffe8a6';
          ctx.textAlign = 'left';
          ctx.fillText(String(al[0]), bx + 13, midY + 0.5);
          ctx.textAlign = 'right';
          ctx.fillText(String(al[1]), bx + pw - 13, midY + 0.5);
          ctx.textAlign = 'start';
          ctx.textBaseline = 'alphabetic';
        } else {
          // 近景/选中：精致半透明战况面板
          ctx.fillStyle = 'rgba(10,6,3,0.38)';
          ctx.fillRect(bx + 2, by + 2, pw, ph);
          ctx.fillStyle = 'rgba(32,20,11,0.9)';
          ctx.fillRect(bx, by, pw, ph);
          ctx.strokeStyle = isBattleSel ? '#ffe08a' : '#d4a13a';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(bx + 0.5, by + 0.5, pw - 1, ph - 1);
          const midX = bx + pw / 2;
          drawPixelIcon(ctx, 'sword', midX, by + 11, 0.9, 'multi', null);
          ctx.font = `700 11px ${TAG_FONT}`;
          ctx.textBaseline = 'middle';
          const cutName = (s) => {
            const n = String(s.kingdomName || '');
            return n.length > 3 ? n.slice(0, 3) : n;
          };
          const leftName = cutName(battle.sides[0]);
          const rightName = cutName(battle.sides[1]);
          ctx.textAlign = 'left';
          ctx.fillStyle = colors[0];
          ctx.fillRect(bx + 7, by + 7, 7, 7);
          ctx.fillStyle = '#f4e4bd';
          ctx.fillText(`${leftName} ${al[0]}`, bx + 17, by + 11);
          ctx.textAlign = 'right';
          ctx.fillStyle = colors[1];
          ctx.fillRect(bx + pw - 14, by + 7, 7, 7);
          ctx.fillStyle = '#f4e4bd';
          ctx.fillText(`${al[1]} ${rightName}`, bx + pw - 17, by + 11);
          ctx.textAlign = 'left';
          const total = eff[0] + eff[1] || 1;
          const barW = pw - 14;
          const barH = 7;
          const barX = bx + 7;
          const barY = by + 27;
          ctx.fillStyle = '#160d07';
          ctx.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
          const w0 = Math.round((barW * eff[0]) / total);
          ctx.fillStyle = colors[0];
          ctx.fillRect(barX, barY, Math.max(2, w0), barH);
          ctx.fillStyle = colors[1];
          ctx.fillRect(barX + w0, barY, Math.max(2, barW - w0), barH);
          ctx.textBaseline = 'alphabetic';
        }
      }
    }

    // 选中高亮
    if (selected) {
      let city = null;
      if (selected.kind === 'city') city = world.getCity(selected.id);
      else if (selected.kind === 'kingdom') city = world.getCity(world.getKingdom(selected.id)?.capitalCityId);
      else if (selected.kind === 'clan') city = world.getCity(world.getClan(selected.id)?.originCityId);
      else if (selected.kind === 'alliance') {
        const al = world.alliances.find((a) => a.id === selected.id);
        const firstK = al ? world.getKingdom(al.members.find((id) => world.getKingdom(id)?.alive)) : null;
        city = world.getCity(firstK?.capitalCityId);
      }
      else if (selected.kind === 'person') {
        const p = world.getPerson(selected.id);
        if (p) {
          city = world.getCity(p.cityId);
          if (p.armyId) {
            const a = world.getArmy(p.armyId);
            if (a && a.alive && !a.battleId) city = null;
          }
        }
      }
      if (city && city.alive) {
        const sx = sxOf((city.center % world.width) + 0.5);
        const sy = syOf(Math.floor(city.center / world.width) + 0.5);
        const pulse = 1 + Math.sin((performance.now() || 0) / 300) * 0.08;
        ctx.fillStyle = 'rgba(226,171,59,0.16)';
        ctx.beginPath();
        ctx.arc(sx, sy, scale * 2.6 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffe08a';
        ctx.lineWidth = 2.2;
        ctx.setLineDash([5, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (selected.kind === 'battle') {
        const b = world.battles.find((x) => x.id === selected.id);
        if (b) {
          const sx = sxOf(b.centerX), sy = syOf(b.centerY);
          ctx.strokeStyle = 'rgba(255,226,140,0.95)';
          ctx.lineWidth = 2.2;
          ctx.strokeRect(Math.round(sx - scale * 3.4), Math.round(sy - scale * 3.4), Math.round(scale * 6.8), Math.round(scale * 6.8));
        }
      }
    }

    // 谋划气泡：谋划结束/中止后的短暂对勾/叉号残影
    if (this.plotGhosts.length) {
      this.plotGhosts = this.plotGhosts.filter((g) => timeMs - g.at < 2200);
    }
    for (const g of this.plotGhosts) {
      const age = Math.max(0, timeMs - g.at);
      const alpha = Math.max(0, 1 - age / 2200);
      for (const cid of g.cityIds || []) {
        const city = world.getCity(cid);
        if (!city || !city.alive) continue;
        const gx = sxOf((city.center % world.width) + 0.5);
        const gy = syOf(Math.floor(city.center / world.width) + 0.5);
        if (gx < -60 || gy < -60 || gx > vw + 60 || gy > vh + 60) continue;
        drawPlotBubble(ctx, gx, gy, {
          scale,
          icon: plotIconName(g.plot.type),
          accent: plotAccentColor(g.plot.type),
          timeMs,
          seed: (g.plot.id || 0) * 0.37,
          progress: 1,
          ghostState: g.state,
          ghostAlpha: alpha,
          ghostRise: age / 140,
        });
      }
    }
    // 谋划气泡：悬于谋划国王的都城（宣战/结盟）或起事城主之城（自立），点击打开谋划详情卡
    for (const b of plotBubbles) {
      const p = b.plot;
      drawPlotBubble(ctx, b.x, b.y, {
        scale,
        icon: plotIconName(p.type),
        accent: plotAccentColor(p.type),
        timeMs,
        seed: (p.id || 0) * 0.37,
        progress: plotProgress(world, p),
      });
      this.labelHits.push({
        x: b.rect.x,
        y: b.rect.y,
        w: b.rect.w,
        h: b.rect.h,
        kind: 'plot',
        id: p.id,
      });
    }

    // 飘动像素云影与季节飘絮（参考 WorldBehaviourClouds）
    const cloudCount = 5;
    for (let ci = 0; ci < cloudCount; ci++) {
      const speed = 1.1 + (ci % 3) * 0.35;
      const cxWorld = (((timeMs / 1000) * speed + ci * (mw * 0.28)) % (mw + 36)) - 18;
      const cyWorld = ((ci * 37 + 14) % Math.max(12, world.height - 16)) + 8;
      const csx = sxOf(cxWorld);
      const csy = syOf(cyWorld);
      const cw = scale * (10 + (ci % 2) * 5);
      const ch = scale * 4.5;
      if (csx + cw < -40 || csy + ch < -40 || csx - cw > vw + 40 || csy - ch > vh + 40) continue;
      ctx.fillStyle = 'rgba(14,22,28,0.11)';
      ctx.fillRect(Math.round(csx - cw / 2), Math.round(csy), Math.round(cw), Math.round(ch));
      ctx.fillRect(Math.round(csx - cw * 0.3), Math.round(csy - ch * 0.45), Math.round(cw * 0.6), Math.round(ch * 0.45));
      ctx.fillStyle = 'rgba(255,252,244,0.13)';
      ctx.fillRect(Math.round(csx - cw / 2), Math.round(csy - ch * 1.1), Math.round(cw), Math.round(ch * 0.85));
      ctx.fillRect(Math.round(csx - cw * 0.3), Math.round(csy - ch * 1.5), Math.round(cw * 0.6), Math.round(ch * 0.45));
    }
    if (season.id === 'winter' || season.id === 'autumn' || season.id === 'spring') {
      const snowCol = season.id === 'winter' ? 'rgba(244,250,255,0.65)' : season.id === 'autumn' ? 'rgba(218,138,44,0.48)' : 'rgba(255,212,226,0.48)';
      ctx.fillStyle = snowCol;
      for (let pi = 0; pi < 22; pi++) {
        const px = ((pi * 173 + timeMs * (0.018 + (pi % 3) * 0.008)) % vw);
        const py = safeTop + ((pi * 97 + timeMs * (0.025 + (pi % 2) * 0.012)) % Math.max(40, safeBottom - safeTop));
        const sz = (pi % 3 === 0) ? 3 : 2;
        ctx.fillRect(Math.round(px), Math.round(py), sz, sz);
      }
    }

    // 玩家施法 / 军队离场阵亡 VFX 像素粒子特效
    if (this.vfx.length) {
      this.vfx = this.vfx.filter((v) => timeMs - v.at < v.duration);
      for (const v of this.vfx) {
        const p = clamp((timeMs - v.at) / v.duration, 0, 1);
        const alpha = 1 - p;
        const sx = sxOf(v.wx), sy = syOf(v.wy);
        if (v.kind === 'generalFall') {
          // 将星陨落：金十字星坠落 + 王旗碎片四散 + 暗红方环扩散
          const unit = Math.max(2, Math.round(scale * 0.5));
          const rad = (1.0 + p * 3.4) * Math.max(4, scale);
          ctx.strokeStyle = rgba('#7b2620', alpha * 0.85);
          ctx.lineWidth = Math.max(1.5, 3 * (1 - p * 0.5));
          ctx.strokeRect(Math.round(sx - rad), Math.round(sy - rad), Math.round(rad * 2), Math.round(rad * 2));
          for (let k = 0; k < 8; k++) {
            const ang = k * 0.785 + p * 1.8;
            const dist = rad * (0.35 + p * 0.55);
            const px = Math.round(sx + Math.cos(ang) * dist);
            const py = Math.round(sy + Math.sin(ang) * dist + p * scale * 0.9);
            ctx.fillStyle = rgba(k % 2 ? '#b5453a' : (v.color || '#e6b84a'), alpha * 0.9);
            ctx.fillRect(px - Math.floor(unit / 2), py - Math.floor(unit / 2), unit, unit);
          }
          const starX = Math.round(sx + Math.sin(p * 6) * scale * 0.7);
          const starY = Math.round(sy - (1 - p) * Math.max(6, scale * 2.2) + p * Math.max(5, scale * 1.8));
          const starHalf = Math.max(4, Math.round(scale * 0.5));
          ctx.fillStyle = rgba('#2d1c10', alpha * 0.7);
          ctx.fillRect(starX - starHalf - 1, starY - starHalf - 1, starHalf * 2 + 2, starHalf * 2 + 2);
          ctx.fillStyle = rgba('#ffe08a', alpha);
          ctx.fillRect(starX - 1, starY - starHalf, 3, starHalf * 2);
          ctx.fillRect(starX - starHalf, starY - 1, starHalf * 2, 3);
          ctx.fillStyle = rgba('#fff6dc', alpha);
          ctx.fillRect(starX - 1, starY - 1, 3, 3);
          continue;
        }
        if (v.kind === 'armyExit') {
          // 征军溃散/撤编离场：残旗倾倒缩小、尘土飞扬
          const unit = Math.max(2, Math.round(scale * 0.42));
          const rad = (0.7 + p * 2.4) * Math.max(3, scale);
          ctx.strokeStyle = rgba('#e8dcc0', alpha * 0.5);
          ctx.lineWidth = Math.max(1.5, 2.5 * (1 - p * 0.5));
          ctx.strokeRect(Math.round(sx - rad), Math.round(sy - rad), Math.round(rad * 2), Math.round(rad * 2));
          const bw = Math.max(3, Math.round(scale * 0.95 * (1 - p * 0.5)));
          const bh = Math.max(2, Math.round(scale * 0.65 * (1 - p * 0.55)));
          const bx = Math.round(sx - bw / 2 + p * scale * 0.65);
          const by = Math.round(sy - scale * 0.75 + p * scale * 1.45);
          ctx.fillStyle = rgba('#2d1c10', alpha * 0.65);
          ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
          ctx.fillStyle = rgba(v.color || '#8b7a63', alpha * 0.95);
          ctx.fillRect(bx, by, bw, bh);
          ctx.fillStyle = rgba('#6b4a2b', alpha * 0.9);
          ctx.fillRect(Math.round(bx + bw * 0.45), Math.round(by - bh * 0.45), Math.max(2, Math.round(scale * 0.18)), Math.max(3, Math.round(bh * 1.45)));
          for (let k = 0; k < 5; k++) {
            const ang = k * 1.256 + p * 1.2;
            const dist = rad * (0.55 + p * 0.35);
            const px = Math.round(sx + Math.cos(ang) * dist);
            const py = Math.round(sy + Math.sin(ang) * dist - p * scale * 0.6);
            ctx.fillStyle = rgba(k % 2 ? '#e8dcc0' : '#b8a582', alpha * 0.65);
            ctx.fillRect(px, py, unit, unit);
          }
          continue;
        }
        if (v.kind === 'armyRetreat') {
          // 征军败退折返起点：浅色尘环 + 向后拖曳的像素尘土，提示军队正在撤回都城
          const unit = Math.max(2, Math.round(scale * 0.4));
          const rad = (0.6 + p * 1.8) * Math.max(3, scale);
          ctx.strokeStyle = rgba('#f1e7cf', alpha * 0.62);
          ctx.lineWidth = Math.max(1.5, 2.5 * (1 - p * 0.5));
          ctx.strokeRect(Math.round(sx - rad), Math.round(sy - rad), Math.round(rad * 2), Math.round(rad * 2));
          for (let k = 0; k < 5; k++) {
            const ang = k * 1.256 + 0.7;
            const dist = rad * (0.35 + p * 0.55);
            const px = Math.round(sx + Math.cos(ang) * dist);
            const py = Math.round(sy + Math.sin(ang) * dist + p * scale * 0.5);
            ctx.fillStyle = rgba(k % 2 ? '#f1e7cf' : (v.color || '#e2ab3b'), alpha * 0.7);
            ctx.fillRect(px, py, unit, unit);
          }
          continue;
        }
        if (v.kind === 'armyEnter') {
          // 征军归城收拢：小旗收束、归营尘环与星点
          const unit = Math.max(2, Math.round(scale * 0.4));
          const rad = (0.5 + (1 - p) * 2.2) * Math.max(3, scale);
          ctx.strokeStyle = rgba('#ffe08a', alpha * 0.75);
          ctx.lineWidth = Math.max(1.5, 2.5 * (1 - p * 0.4));
          ctx.strokeRect(Math.round(sx - rad), Math.round(sy - rad), Math.round(rad * 2), Math.round(rad * 2));
          const fw = Math.max(4, Math.round(scale * 0.6));
          const fh = Math.max(3, Math.round(scale * 0.6 * (0.35 + p * 0.65)));
          const fx0 = Math.round(sx - fw / 2);
          const fy0 = Math.round(sy - fh);
          ctx.fillStyle = rgba('#2d1c10', alpha * 0.5);
          ctx.fillRect(fx0 - 1, fy0 - 1, fw + 2, fh + 2);
          ctx.fillStyle = rgba(v.color || '#8b7a63', alpha * 0.95);
          ctx.fillRect(fx0, fy0, fw, Math.max(3, Math.round(fh * 0.72)));
          for (let k = 0; k < 4; k++) {
            const ang = k * 1.571 + 0.4;
            const dist = rad * (0.5 + p * 0.3);
            const px = Math.round(sx + Math.cos(ang) * dist);
            const py = Math.round(sy + Math.sin(ang) * dist);
            ctx.fillStyle = rgba('#e8dcc0', alpha * 0.7);
            ctx.fillRect(px, py, unit, unit);
          }
          continue;
        }
        const rad = (0.8 + p * 3.2) * Math.max(4, scale);
        ctx.strokeStyle = rgba(v.color, alpha * 0.9);
        ctx.lineWidth = Math.max(1.5, 3 * (1 - p * 0.5));
        ctx.strokeRect(Math.round(sx - rad), Math.round(sy - rad), Math.round(rad * 2), Math.round(rad * 2));
        ctx.fillStyle = rgba(v.color, alpha);
        for (let k = 0; k < 6; k++) {
          const ang = k * 1.047 + p * 2.4;
          const dist = rad * (0.7 + p * 0.5);
          const x = Math.round(sx + Math.cos(ang) * dist);
          const y = Math.round(sy + Math.sin(ang) * dist - p * 12);
          ctx.fillRect(x - 1, y - 1, 3, 3);
        }
      }
    }

    // 两步直点外交/军事箭头（参考 WorldBox whisper_of_war 连线提示）
    const tool = uiState.tool;
    const pointer = uiState.pointerWorld;
    if (tool && tool.stepA && pointer) {
      let ax = null, ay = null, col = '#e2ab3b';
      if (tool.stepA.kind === 'kingdom') {
        const k = world.getKingdom(tool.stepA.id);
        const cap = k ? world.getCity(k.capitalCityId) : null;
        if (cap) { ax = (cap.center % mw) + 0.5; ay = Math.floor(cap.center / mw) + 0.5; col = k.color; }
      } else if (tool.stepA.kind === 'city') {
        const c = world.getCity(tool.stepA.id);
        if (c) { ax = (c.center % mw) + 0.5; ay = Math.floor(c.center / mw) + 0.5; }
      } else if (tool.stepA.kind === 'army') {
        const a = world.getArmy(tool.stepA.id);
        if (a) { ax = a.x; ay = a.y; }
      }
      if (ax != null) {
        const x1 = sxOf(ax), y1 = syOf(ay);
        const x2 = sxOf(pointer.x + 0.5), y2 = syOf(pointer.y + 0.5);
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2 - 28;
        ctx.strokeStyle = 'rgba(20,12,6,0.75)';
        ctx.lineWidth = 4;
        ctx.setLineDash([8, 5]);
        ctx.lineDashOffset = -(timeMs / 40);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(mx, my, x2, y2);
        ctx.stroke();
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(mx, my, x2, y2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineDashOffset = 0;
      }
    }

    // 工具笔刷（方形网格/圆形准星提示）
    if (tool && pointer && (tool.tileTool || tool.directMap)) {
      const sx = sxOf(pointer.x + 0.5);
      const sy = syOf(pointer.y + 0.5);
      const r = (tool.brush || 1) * scale;
      ctx.fillStyle = 'rgba(226,171,59,0.22)';
      ctx.fillRect(Math.round(sx - r), Math.round(sy - r), Math.round(r * 2), Math.round(r * 2));
      ctx.strokeStyle = '#ffe18a';
      ctx.lineWidth = 2;
      ctx.strokeRect(Math.round(sx - r), Math.round(sy - r), Math.round(r * 2), Math.round(r * 2));
    }
    if (tool && tool.data?.cityId) {
      const c = world.getCity(tool.data.cityId);
      if (c && c.alive) {
        const sx = sxOf((c.center % world.width) + 0.5);
        const sy = syOf(Math.floor(c.center / world.width) + 0.5);
        ctx.strokeStyle = '#ffe08a';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.arc(sx, sy, scale * 2.6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    if (tool && tool.data?.kingdomId) {
      const k = world.getKingdom(tool.data.kingdomId);
      if (k) {
        const c = world.getCity(k.capitalCityId);
        if (c) {
          const sx = sxOf((c.center % world.width) + 0.5);
          const sy = syOf(Math.floor(c.center / world.width) + 0.5);
          ctx.strokeStyle = rgba(k.color, 0.95);
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(sx, sy, scale * 2.6, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
  }

  hitTest(sx, sy, mapMode = 'political') {
    const world = this.world;
    if (!world) return null;
    // 按当前地图视图解析点击到的实体：家族视图点领土→家族；联盟视图→同盟（未结盟则国家）；
    // 国家视图点疆域→国家、点城池标记/地名→城市；城市/地形视图→城市；战争/贸易视图→国家
    const resolveCity = (city, preferCity = false) => {
      if (!city) return null;
      const k = world.getKingdom(city.kingdomId);
      if (!k) return { kind: 'city', id: city.id };
      if (mapMode === 'clan') {
        const lord = city.lordId ? world.getPerson(city.lordId) : null;
        const clan = (lord?.clanId ? world.getClan(lord.clanId) : null) || (k.royalClanId ? world.getClan(k.royalClanId) : null);
        return clan ? { kind: 'clan', id: clan.id } : { kind: 'kingdom', id: k.id };
      }
      if (mapMode === 'alliance') {
        const al = world.alliances.find((a) => a.active && a.members.includes(k.id));
        return al ? { kind: 'alliance', id: al.id } : { kind: 'kingdom', id: k.id };
      }
      if (mapMode === 'political') return preferCity ? { kind: 'city', id: city.id } : { kind: 'kingdom', id: k.id };
      if (mapMode === 'war' || mapMode === 'trade') return { kind: 'kingdom', id: k.id };
      return { kind: 'city', id: city.id };
    };
    // 1) 地图标签优先：
    //    - 国家标签（仅国家视图）→ 国家
    //    - 城市名标签：城市/地形视图→城市，国家视图→城市，家族→家族，联盟→同盟/国家，战争/贸易→国家
    const hits = this.labelHits || [];
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i];
      if (sx >= h.x && sx <= h.x + h.w && sy >= h.y && sy <= h.y + h.h) {
        if (h.kind === 'kingdom') return { kind: 'kingdom', id: h.id };
        if (h.kind === 'city') {
          const c = world.getCity(h.id);
          return c ? resolveCity(c, true) : { kind: 'city', id: h.id };
        }
        return { kind: h.kind, id: h.id };
      }
    }
    const { camera } = this;
    const w = camera.screenToWorld(sx, sy);
    const scale = camera.scale;
    for (const b of world.battles) {
      if (Math.hypot(b.centerX - w.x, b.centerY - w.y) <= 3.4) return { kind: 'battle', id: b.id };
    }
    let bestArmy = null;
    let bd = Infinity;
    for (const a of world.armies) {
      if (!a.alive || a.kind !== 'field' || a.battleId) continue;
      const d = Math.hypot(a.x - w.x, a.y - w.y);
      if (d < Math.max(1.6, 13 / scale) && d < bd) { bd = d; bestArmy = a; }
    }
    if (bestArmy) return { kind: 'army', id: bestArmy.id };
    for (const band of world.bands) {
      const bx = band.center % world.width;
      const by = Math.floor(band.center / world.width);
      if (Math.hypot(bx + 0.5 - w.x, by + 0.5 - w.y) < 1.6) return { kind: 'band', id: band.id };
    }
    // 2) 城市中心（城池标记附近）优先判为城市
    let bestCity = null;
    let cd = Infinity;
    for (const c of world.cities) {
      if (!c.alive) continue;
      const d = Math.hypot((c.center % world.width) + 0.5 - w.x, Math.floor(c.center / world.width) + 0.5 - w.y);
      if (d <= Math.max(1.3, 10 / scale) && d < cd) { cd = d; bestCity = c; }
    }
    if (bestCity) return resolveCity(bestCity, true);
    // 3) 领土：按当前地图视图解析（见 resolveCity）
    const tx = Math.floor(w.x);
    const ty = Math.floor(w.y);
    if (tx >= 0 && ty >= 0 && tx < world.width && ty < world.height) {
      const owner = world.map.owner[ty * world.width + tx];
      if (owner !== -1) {
        const c = world.getCity(owner);
        if (c && c.alive) return resolveCity(c, false);
      }
    }
    return null;
  }
}
