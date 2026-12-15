// 主渲染器 v0.2：清晰政治/家族/联盟遮罩、非像素国名与都城标签、军队/围城/战役可视化
import { Camera } from './camera.js';
import { getTerrainCanvas } from './terrain.js';
import { getBuildingSprite } from './sprites.js';
import { formationOffsets, placeOffsets } from '../sim/formation.js';
import { rgba, KINGDOM_COLORS, mixHex } from '../data/colors.js';
import { formatPop, clamp } from '../core/util.js';
import { drawPixelIcon } from '../ui/icons.js';
import { fieldArmyCap, garrisonTarget } from '../sim/armies.js';
import { TILE } from '../core/constants.js';
import { drawBoatIcon, boatPixelForScale } from './ships.js';
import { drawPlotBubble, plotBubbleMetrics } from './plot_bubbles.js';
import { plotAnchorCityIds, plotIconName, plotAccentColor, plotProgress } from '../sim/plot_shared.js';

// 地图标签采用非像素字体（宋体系），与像素 UI 形成层次
const MAP_FONT = '"Songti SC", "Noto Serif SC", "STSong", "SimSun", serif';
const TAG_FONT = '"PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';

const MODE_TINT_ALPHA = { political: 150, city: 148, clan: 140, alliance: 150, war: 88, trade: 94 };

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

/** 当前地图模式下的某城市代表色 */
export function modeColorOfCity(world, city, mode) {
  const k = world.getKingdom(city.kingdomId);
  if (!k) return '#8b7a63';
  if (mode === 'clan') {
    const lord = city.lordId ? world.getPerson(city.lordId) : null;
    let clan = lord?.clanId ? world.getClan(lord.clanId) : null;
    if (!clan && k.royalClanId) clan = world.getClan(k.royalClanId);
    return clan ? (clan.color || clanColorOf(clan)) : '#8b7a63';
  }
  if (mode === 'alliance') {
    const al = world.alliances.find((a) => a.active && a.members.includes(k.id));
    return al ? allianceColorOf(al) : '#8b7a63';
  }
  return k.color;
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
    this.plotGhosts = [];
    this._worldUnsub = null;
    this.resize();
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
    this._worldUnsub = world.on((type, payload) => {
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
    const timeMs = now ?? (typeof performance !== 'undefined' ? performance.now() : 0);

    let overlay = null;
    if (mode !== 'terrain') {
      overlay = this.buildOverlay(world, mode);
      // 领土淡彩（像素对齐，不模糊）
      ctx.drawImage(overlay.tint, 0, 0, overlay.tint.width, overlay.tint.height, p0.x, p0.y, wpx, hpx);
      // 边界：加深遮罩后，仅以细而清晰的国色深线勾边，不再使用粗重描边
      const minX = vis.x0 - 1, maxX = vis.x1 + 1, minY = vis.y0 - 1, maxY = vis.y1 + 1;
      for (const [k, arr] of overlay.groups) {
        const [color, kind] = k.split('|');
        if (kind === 'city' && mode !== 'city' && scale < 4.8) continue;
        ctx.beginPath();
        for (let i = 0; i < arr.length; i += 4) {
          const x1 = arr[i], y1 = arr[i + 1], x2 = arr[i + 2], y2 = arr[i + 3];
          if (Math.min(x1, x2) < minX || Math.max(x1, x2) > maxX || Math.min(y1, y2) < minY || Math.max(y1, y2) > maxY) continue;
          ctx.moveTo(p0.x + x1 * scale, p0.y + y1 * scale);
          ctx.lineTo(p0.x + x2 * scale, p0.y + y2 * scale);
        }
        if (kind === 'city') {
          ctx.strokeStyle = rgba(mixHex(color, '#1a0f08', 0.35), mode === 'city' ? 0.62 : 0.4);
          ctx.lineWidth = mode === 'city' ? clamp(scale * 0.22, 1.2, 2) : 1;
          ctx.setLineDash(mode === 'city' ? [4, 3] : [2, 3]);
          ctx.lineCap = 'butt';
        } else {
          ctx.strokeStyle = rgba(mixHex(color, '#140b05', 0.38), 0.95);
          ctx.lineWidth = clamp(scale * 0.3, 1.5, 2.4);
          ctx.setLineDash([]);
          ctx.lineCap = 'square';
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // 贸易路线
    if (mode === 'trade') {
      for (const route of world.routes) {
        if (!route.active || !route.path || route.path.length < 2) continue;
        ctx.strokeStyle = route.sea ? 'rgba(40,112,176,0.95)' : 'rgba(176,118,32,0.95)';
        ctx.lineWidth = clamp(scale * 0.26, 1.8, 3.2);
        ctx.setLineDash([7, 5]);
        ctx.beginPath();
        const stepN = Math.max(1, Math.floor(route.path.length / 56));
        let started = false;
        for (let i = 0; i < route.path.length; i += stepN) {
          const t = route.path[i];
          const x = sxOf((t % world.width) + 0.5);
          const y = syOf(Math.floor(t / world.width) + 0.5);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        const last = route.path[route.path.length - 1];
        ctx.lineTo(sxOf((last % world.width) + 0.5), syOf(Math.floor(last / world.width) + 0.5));
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // 海上商船：沿活跃海路往返航行（贸易视图叠加于蓝色航线之上，其他视图亦可见）
    if (mode !== 'terrain' && scale >= 1.6) {
      const shipPixel = boatPixelForScale(scale);
      for (const route of world.routes) {
        if (!route.active) continue;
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
        const ca = world.getCity(route.a);
        const shipColor = ca ? (world.getKingdom(ca.kingdomId)?.color || '#c94f45') : '#c94f45';
        const bob = Math.round(Math.sin(timeMs / 340 + st.seed * 12) * 0.66);
        drawBoatIcon(ctx, 'merchant', sx, sy, shipPixel, shipColor, {
          facing: st.facing,
          bob,
          wake: true,
          wakePhase: (timeMs / 520 + st.seed) % 1,
        });
      }
    }

    // 建筑
    if (scale >= 4.2) {
      const draws = [];
      for (const city of world.cities) {
        if (!city.alive) continue;
        const k = world.getKingdom(city.kingdomId);
        if (!k) continue;
        const cx = city.center % world.width, cy = Math.floor(city.center / world.width);
        const scx = sxOf(cx + 0.5), scy = syOf(cy + 0.5);
        if (scx < -90 || scy < -90 || scx > vw + 90 || scy > vh + 90) continue;
        for (const b of city.buildings) {
          if (b.x > vis.x1 + 2 || b.x < vis.x0 - 2 || b.y > vis.y1 + 2 || b.y < vis.y0 - 2) continue;
          const isPalace = b.type === 'palace';
          const size = scale * (isPalace ? 2.3 + 0.35 * b.level : 1.75 + 0.1 * b.level);
          draws.push({ x: sxOf(b.x + 0.5), y: syOf(b.y + 0.55), size, type: b.type, level: b.level, color: k.color, yKey: b.y });
        }
      }
      draws.sort((a, b) => a.yKey - b.yKey);
      for (const d of draws) {
        const sp = getBuildingSprite(d.type, d.level, d.color);
        ctx.drawImage(sp, d.x - d.size / 2, d.y - d.size * 0.68, d.size, d.size);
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

    // 标签避让排版：优先保证都城/选中标签，再放城市名与军队标签
    const safeTop = Math.max(0, uiState.labelTop ?? 0);
    const safeBottom = Math.min(vh, uiState.labelBottom ?? vh);
    const occupied = [];
    const overlaps = (a, b) => a.x < b.x + b.w + 4 && a.x + a.w + 4 > b.x && a.y < b.y + b.h + 3 && a.y + a.h + 3 > b.y;
    const placeBox = (w, h, cx, cy, gap = 12, allowOverlap = false) => {
      const cands = [
        [0, -(gap + h / 2)], [0, gap + h / 2],
        [gap + w / 2, 0], [-(gap + w / 2), 0],
        [w * 0.35 + gap, -(gap + h / 2)], [-(w * 0.35 + gap), -(gap + h / 2)],
        [w * 0.35 + gap, gap + h / 2], [-(w * 0.35 + gap), gap + h / 2],
        [0, -(gap + h * 1.5 + 8)], [0, gap + h * 1.5 + 8],
        [0, -(gap + h * 2.5 + 18)], [0, gap + h * 2.5 + 18],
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
    const reserve = (x, y, w, h) => { occupied.push({ x: x - w / 2, y: y - h / 2, w, h }); };
    const battlePanelRect = (cx, cy) => {
      const pw = clamp(scale * 15, 144, 196);
      const ph = 52;
      const x = clamp(Math.round(cx - pw / 2), 4, Math.max(4, vw - pw - 4));
      const y = clamp(Math.round(cy - scale * 2.2 - ph - 18), safeTop + 2, Math.max(safeTop + 2, safeBottom - ph - 2));
      return { x, y, w: pw, h: ph };
    };

    // 预占位：战役面板、战场/征军标记（避免被城市名遮盖）
    for (const battle of world.battles) {
      if (!battle.active) continue;
      const bx = sxOf(battle.centerX);
      const by = syOf(battle.centerY);
      if (bx < -80 || by < -80 || bx > vw + 80 || by > vh + 80) continue;
      reserve(bx, by, 16, 16);
      const pr = battlePanelRect(bx, by);
      occupied.push({ x: pr.x - 2, y: pr.y - 2, w: pr.w + 4, h: pr.h + 4 });
    }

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
    const selected = uiState.selection || null;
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
      if (scale < 4.2) {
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
      if (isCap && mode === 'political') drawPixelIcon(ctx, 'crown', sx, sy - r - 7, scale >= 3.4 ? 1.3 : 1, '#ffe08a', '#2d1c10');
      // 密谋中的城市：城头火种标记，概览缩放亦可见
      if (!isCap && plotByCity.has(city.id)) drawPixelIcon(ctx, 'fire', sx, sy - r - 8, scale >= 3.4 ? 1.3 : 1, '#d67a2e', '#2d1c10');
      cityInfos.push({ city, k, sx, sy, color, isCap, isSel });
    }

    // 谋划气泡：在标签排版前为国王/起事城上方的呼吸气泡预留位置，避免被国名/城名遮挡
    const plotBubbles = [];
    const bubbleMetrics = plotBubbleMetrics(scale);
    const plotCityCount = new Map();
    for (const plot of world.plots || []) {
      if (!plot || plot.state !== 'active') continue;
      for (const cid of plotAnchorCityIds(world, plot)) {
        const city = world.getCity(cid);
        if (!city || !city.alive) continue;
        const sx = sxOf((city.center % world.width) + 0.5);
        const sy = syOf(Math.floor(city.center / world.width) + 0.5);
        if (sx < -60 || sy < -60 || sx > vw + 60 || sy > vh + 60) continue;
        const n = plotCityCount.get(cid) || 0;
        plotCityCount.set(cid, n + 1);
        const bx = sx + n * (bubbleMetrics.boxW + 6);
        const tipY = sy - bubbleMetrics.tipGap;
        const rect = {
          x: Math.round(bx - bubbleMetrics.boxW / 2 - 2),
          y: Math.round(tipY - bubbleMetrics.tailH - bubbleMetrics.boxH - 2),
          w: bubbleMetrics.boxW + 4,
          h: bubbleMetrics.boxH + bubbleMetrics.tailH + 4,
        };
        occupied.push(rect);
        plotBubbles.push({ plot, cityId: cid, x: bx, y: sy, rect });
      }
    }

    // 国家标签（方案 B · 无底板国名 + 数据小字）：
    // 首行以羊皮纸柔边衬托国色宋体「国名·都城」与小色块；次行以小人/刀剑图标 + 数字显示人口与现有/最大军队
    // 不画底板，最大程度保留地图可见性；空间不足时退为仅国名一行，仍放不下则省略，放大后可见
    const nameFs = scale >= 4.6 ? 19 : 16;
    const subFs = scale >= 4.6 ? 12 : 11;
    const iconPix = 1;
    const ICON_SZ = Math.ceil(12 * iconPix);
    const subH = 15;
    const dotW = 15;
    const HALO = 'rgba(252,246,229,0.92)';
    const capTitleOf = (info) => `${info.k.name}·${info.city.name}`;
    const capSubOf = (info) => {
      const { city, k } = info;
      // 人口显示为王国总人口（所有治下城市之和），与全国军队数/上限同一口径
      const popTxt = formatPop(kPopOf(k));
      const armyTxt = `${armyNow.get(k.id) || 0}/${armyMaxOf(k)}`;
      let flagTxt = '';
      if (besieged.has(city.id)) flagTxt = '围城中';
      else if (plotByCity.has(city.id)) flagTxt = '密谋中';
      else if (city.loyalty != null && city.loyalty < 45) flagTxt = '人心思变';
      return { popTxt, armyTxt, flagTxt };
    };
    const capSubWidth = (m) => {
      ctx.font = `600 ${subFs}px ${TAG_FONT}`;
      let w = ICON_SZ + 4 + ctx.measureText(m.popTxt).width + 10 + ICON_SZ + 4 + ctx.measureText(m.armyTxt).width;
      if (m.flagTxt) w += 8 + ctx.measureText(m.flagTxt).width;
      return w;
    };
    if (mode === 'political') {
      const caps = cityInfos.filter((i) => i.isCap)
        .sort((a, b) => (b.isSel - a.isSel) || (b.k.cities?.length || 0) - (a.k.cities?.length || 0) || (kPopOf(b.k) - kPopOf(a.k)) || (b.city.pop || 0) - (a.city.pop || 0));
      const gap = scale * 0.85 + 9;
      for (const info of caps) {
        const { sx, sy, isSel, color } = info;
        const title = capTitleOf(info);
        const m = capSubOf(info);
        ctx.font = `700 ${nameFs}px ${MAP_FONT}`;
        const tw = ctx.measureText(title).width;
        const h1 = nameFs + 4;
        const fullW = Math.ceil(Math.max(tw + dotW, capSubWidth(m)));
        const fullH = h1 + 2 + subH;
        const rect = placeBox(fullW, fullH, sx, sy, gap, isSel);
        if (rect) {
          this.labelHits.push({ x: rect.x, y: rect.y, w: rect.w, h: rect.h, kind: 'kingdom', id: info.k.id });
          const bx = rect.x;
          const by = rect.y;
          // 首行：小色块 + 国名·都城（国色 + 羊皮纸柔边，无黑描边）
          const dy = by + Math.round(h1 / 2);
          ctx.fillStyle = 'rgba(20,12,6,0.72)';
          ctx.fillRect(bx - 1, dy - 5, 11, 11);
          ctx.fillStyle = color;
          ctx.fillRect(bx, dy - 4, 9, 9);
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
          // 次行：人口/军队小图标 + 数字（深棕字 + 浅色描边）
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
          if (m.flagTxt) {
            x0 += ctx.measureText(m.armyTxt).width + 8;
            ctx.fillStyle = m.flagTxt === '围城中' ? '#b5453a' : '#a05a1e';
            ctx.fillText(m.flagTxt, x0, sy2 + 0.5);
          }
          ctx.textAlign = 'start';
          ctx.textBaseline = 'alphabetic';
          continue;
        }
        // 空间不足：仅保留一行国名（无数据小字），仍用无底板柔边文字
        const nameOnlyFs = nameFs - 2;
        ctx.font = `700 ${nameOnlyFs}px ${MAP_FONT}`;
        const nw = Math.ceil(ctx.measureText(title).width) + dotW;
        const nh = nameOnlyFs + 6;
        const rect2 = placeBox(nw, nh, sx, sy, gap, isSel);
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

    // 征军军旗标签（优先于普通城市名，但让位于都城标签）
    const armyLabels = new Map();
    for (const army of world.armies) {
      if (!army.alive || army.kind !== 'field' || army.battleId) continue;
      const sfx = sxOf(army.x), sfy = syOf(army.y);
      if (sfx < -50 || sfy < -50 || sfx > vw + 50 || sfy > vh + 50) continue;
      const k = world.getKingdom(army.kingdomId);
      const leader = army.leaderId ? world.getPerson(army.leaderId) : null;
      const isSel = selected && selected.kind === 'army' && selected.id === army.id;
      const label = `${leader ? leader.name : (k?.name || '') + '征军'} · ${army.units.length}`;
      ctx.font = `700 12px ${TAG_FONT}`;
      const tw = ctx.measureText(label).width;
      const bw = Math.ceil(tw) + 20;
      const bh = 22;
      const showSupply = isSel || scale >= 5.5;
      const rect = placeBox(bw, bh + (showSupply ? 7 : 0), sfx, sfy, Math.max(12, scale * 1.4 + 8), isSel);
      if (rect) armyLabels.set(army.id, { rect, label, bw, bh, showSupply });
    }

    // 城市地名：非像素宋体、国色、浅色柔边（不用黑描边）
    // 城市/家族/联盟/地形/贸易/战争显示全部城市；政治视图只显示被选中的非首都城市（首都由国家标签呈现）
    if (scale >= 2.3) {
      const fs = scale >= 5 ? 14 : 12;
      const names = (mode === 'political' ? cityInfos.filter((i) => i.isSel && !i.isCap) : cityInfos)
        .sort((a, b) => (b.isSel - a.isSel) || (b.isCap - a.isCap) || (b.city.pop || 0) - (a.city.pop || 0));
      for (const info of names) {
        const { city, sx, sy, color, isSel } = info;
        let label = city.name;
        if (scale >= 7) label += ` · ${formatPop(city.pop || 0)}`;
        ctx.font = `700 ${fs}px ${MAP_FONT}`;
        const tw = ctx.measureText(label).width;
        const rect = placeBox(Math.ceil(tw) + 6, fs + 7, sx, sy, scale * 0.7 + 8, isSel);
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
          ctx.fillRect(Math.round(lx + tw / 2 + 4), Math.round(ly - 4), 8, 8);
        } else if (plotByCity.has(city.id)) {
          ctx.fillStyle = '#a05a1e';
          ctx.fillRect(Math.round(lx + tw / 2 + 4), Math.round(ly - 4), 8, 8);
        }
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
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

    // 围城 / 占领标记
    for (const [cityId, info] of besieged) {
      const city = world.getCity(cityId);
      if (!city || !city.alive) continue;
      const prog = info?.progress || 0;
      const sx = sxOf((city.center % world.width) + 0.5);
      const sy = syOf(Math.floor(city.center / world.width) + 0.5);
      const r = Math.max(18, scale * 4.2);
      ctx.strokeStyle = 'rgba(20,12,6,0.6)';
      ctx.lineWidth = 4;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#e2ab3b';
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
      ctx.fillStyle = world.getKingdom(info?.by)?.color || '#e2ab3b';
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
        const r = clamp(scale * 0.18, 1.3, 2.8);
        for (let i = 0; i < army.units.length; i++) {
          const au = army.units[i];
          const pt = placed[i];
          if (!pt) continue;
          const ux = sxOf(pt.x), uy = syOf(pt.y);
          ctx.fillStyle = au.isLeader ? '#ffe6a0' : color;
          ctx.fillRect(Math.round(ux - r), Math.round(uy - r), Math.round(r * 2), Math.round(r * 2));
          ctx.strokeStyle = au.isLeader ? '#2d1c10' : 'rgba(20,12,6,0.65)';
          ctx.lineWidth = au.isLeader ? 1.6 : 0.8;
          ctx.strokeRect(Math.round(ux - r) - 0.5, Math.round(uy - r) - 0.5, Math.round(r * 2) + 1, Math.round(r * 2) + 1);
        }
      } else {
        const r = clamp(scale * 0.55, 2.5, 4.5);
        ctx.fillStyle = color;
        ctx.fillRect(Math.round(sfx - r), Math.round(sfy - r), Math.round(r * 2), Math.round(r * 2));
        ctx.strokeStyle = '#fff3d0';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(Math.round(sfx - r) - 0.5, Math.round(sfy - r) - 0.5, Math.round(r * 2) + 1, Math.round(r * 2) + 1);
      }
      // 军旗标签（排版已在城市标签阶段统一完成，无空位时省略）
      const tagInfo = armyLabels.get(army.id);
      if (tagInfo) {
        const { rect, label, bw, bh, showSupply } = tagInfo;
        const { x: bx, y: by } = rect;
        ctx.fillStyle = 'rgba(16,10,5,0.4)';
        ctx.fillRect(bx + 2, by + 2, bw, bh);
        ctx.fillStyle = 'rgba(252,246,228,0.96)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = isSel ? '#e2ab3b' : '#2d1c10';
        ctx.lineWidth = 2;
        ctx.strokeRect(bx + 1, by + 1, bw - 2, bh - 2);
        ctx.fillStyle = color;
        ctx.fillRect(bx + 5, by + 4, 10, 7);
        ctx.strokeStyle = '#2d1c10';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + 4.5, by + 3.5, 11, 8);
        ctx.fillStyle = '#2b1b10';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = `700 12px ${TAG_FONT}`;
        ctx.fillText(label, bx + 17, by + 12);
        ctx.textAlign = 'start';
        if (showSupply) {
          const sy2 = by + bh + 3;
          ctx.fillStyle = '#2d1c10';
          ctx.fillRect(bx - 1, sy2 - 1, bw + 2, 6);
          const ratio = clamp((army.supply ?? 60) / (army.maxSupply ?? 60), 0, 1);
          ctx.fillStyle = ratio > 0.5 ? '#4f8f5b' : ratio > 0.2 ? '#d9a43a' : '#b5453a';
          ctx.fillRect(bx, sy2, Math.round(bw * ratio), 4);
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
      // 以简化的色点呈现个体与群体（不绘制小人）；动静由阵形散聚与交锋火光体现
      for (const u of battle.units) {
        if (u.state === 'dead' || u.state === 'escaped') continue;
        const sx = sxOf(u.x), sy = syOf(u.y);
        if (sx < -20 || sy < -20 || sx > vw + 20 || sy > vh + 20) continue;
        al[u.side]++;
        const r = (u.isLeader ? 1.5 : 1) * clamp(scale * 0.2, 1.3, 2.8);
        if (u.state === 'rout') {
          eff[u.side] += 0.25;
          ctx.strokeStyle = rgba(colors[u.side], 0.8);
          ctx.lineWidth = 1.4;
          ctx.strokeRect(Math.round(sx - r), Math.round(sy - r), Math.round(r * 2), Math.round(r * 2));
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
      if (scale >= 2.0) {
        const pr = battlePanelRect(cx, cy);
        const { x: bx, y: by, w: pw, h: ph } = pr;
        ctx.fillStyle = 'rgba(10,6,3,0.45)';
        ctx.fillRect(bx + 2, by + 2, pw, ph);
        ctx.fillStyle = 'rgba(36,23,13,0.95)';
        ctx.fillRect(bx, by, pw, ph);
        ctx.strokeStyle = '#e2ab3b';
        ctx.lineWidth = 2;
        ctx.strokeRect(bx + 1, by + 1, pw - 2, ph - 2);
        ctx.fillStyle = 'rgba(244,228,189,0.16)';
        ctx.fillRect(bx + 2, by + 2, pw - 4, 1);
        const midX = bx + pw / 2;
        // 第一行：双方国名 + 色块，中央刀剑
        drawPixelIcon(ctx, 'sword', midX, by + 13, 1, '#ffe6a0', '#2d1c10');
        ctx.font = `700 12px ${TAG_FONT}`;
        ctx.textBaseline = 'middle';
        const cutName = (s) => {
          const n = String(s.kingdomName || '');
          return n.length > 3 ? n.slice(0, 3) : n;
        };
        const leftName = cutName(battle.sides[0]);
        const rightName = cutName(battle.sides[1]);
        ctx.textAlign = 'left';
        let lx = bx + 9;
        ctx.fillStyle = colors[0];
        ctx.fillRect(lx, by + 9, 8, 8);
        ctx.strokeStyle = '#0d0804';
        ctx.lineWidth = 1;
        ctx.strokeRect(lx - 0.5, by + 8.5, 9, 9);
        ctx.fillStyle = '#f4e4bd';
        ctx.fillText(leftName, lx + 12, by + 13.5);
        ctx.textAlign = 'right';
        const rx = bx + pw - 9;
        const rsx = rx - 8;
        ctx.fillStyle = colors[1];
        ctx.fillRect(rsx, by + 9, 8, 8);
        ctx.strokeStyle = '#0d0804';
        ctx.strokeRect(rsx - 0.5, by + 8.5, 9, 9);
        ctx.fillStyle = '#f4e4bd';
        ctx.fillText(rightName, rx - 12, by + 13.5);
        // 第二行：存活兵力（小人图标 + 数字）
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        drawPixelIcon(ctx, 'pop', bx + 15, by + 27, 1, '#f4e4bd', null);
        ctx.fillStyle = '#ffe6a0';
        ctx.fillText(String(al[0]), bx + 24, by + 27.5);
        ctx.textAlign = 'right';
        drawPixelIcon(ctx, 'pop', bx + pw - 15, by + 27, 1, '#f4e4bd', null);
        ctx.fillText(String(al[1]), bx + pw - 24, by + 27.5);
        ctx.textAlign = 'left';
        // 第三行：兵力优势条
        const total = eff[0] + eff[1] || 1;
        const barW = pw - 20;
        const barH = 8;
        const barX = bx + 10;
        const barY = by + 38;
        ctx.fillStyle = '#160d07';
        ctx.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
        const w0 = Math.round((barW * eff[0]) / total);
        ctx.fillStyle = colors[0];
        ctx.fillRect(barX, barY, Math.max(2, w0), barH);
        ctx.fillStyle = colors[1];
        ctx.fillRect(barX + w0, barY, Math.max(2, barW - w0), barH);
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.fillRect(barX, barY, barW, 2);
        ctx.textBaseline = 'alphabetic';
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
    // 谋划气泡：悬于谋划国王的都城（宣战/结盟）或起事城主之城（自立）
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
        kind: p.type === 'rebellion' ? 'city' : 'kingdom',
        id: p.type === 'rebellion' ? p.initiatorCityId : p.initiatorKingdomId,
      });
    }

    // 工具笔刷
    const tool = uiState.tool;
    const pointer = uiState.pointerWorld;
    if (tool && pointer && tool.tileTool) {
      const sx = sxOf(pointer.x + 0.5);
      const sy = syOf(pointer.y + 0.5);
      const r = (tool.brush || 1) * scale;
      ctx.fillStyle = 'rgba(226,171,59,0.18)';
      ctx.fillRect(sx - r, sy - r, r * 2, r * 2);
      ctx.strokeStyle = '#e2ab3b';
      ctx.lineWidth = 2;
      ctx.strokeRect(sx - r, sy - r, r * 2, r * 2);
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
