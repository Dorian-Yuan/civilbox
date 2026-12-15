// 主渲染器：地形、领土、边界、建筑、标签、军队、战役、贸易路线与选中/工具提示
import { Camera } from './camera.js';
import { getTerrainCanvas } from './terrain.js';
import { getBuildingSprite } from './sprites.js';
import { formationOffsets, placeOffsets } from '../sim/formation.js';
import { rgba } from '../data/colors.js';
import { drawPixelIcon } from '../ui/icons.js';
import { formatPop, clamp } from '../core/util.js';

const FONT = '"Fusion Pixel 12px Proportional Simplified Chinese", monospace';
const SERIF = FONT;

function hexToRgbArr(hex) {
  const h = (hex || '#888888').replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.camera = new Camera();
    this.world = null;
    this.dpr = 1;
    this.overlay = null;
    this.lastFrame = 0;
    this.fps = 60;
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
    this.camera.setMap(world.width, world.height);
    this.camera.fitAll(10);
    this.overlay = null;
  }

  // ---------- 政治覆盖层缓存 ----------
  buildOverlay(world, mode) {
    const w = world.width;
    const h = world.height;
    const ver = world.__mapVersion || 0;
    const sig = world.kingdoms.map((k) => `${k.id}:${k.color}`).join(',') + '|' + world.cities.length + '|' + world.cities.filter((c) => c.alive).length;
    const key = `${ver}|${sig}|${mode}`;
    if (this.overlay && this.overlay.key === key) return this.overlay;
    const tint = document.createElement('canvas');
    tint.width = w;
    tint.height = h;
    const tctx = tint.getContext('2d');
    const img = tctx.createImageData(w, h);
    const data = img.data;
    const groups = new Map();
    const labels = new Map();
    const addSeg = (x1, y1, x2, y2, color, kind) => {
      const k = `${color}|${kind}`;
      let arr = groups.get(k);
      if (!arr) { arr = []; groups.set(k, arr); }
      arr.push(x1, y1, x2, y2);
    };
    const tintAlpha = mode === 'war' ? 34 : mode === 'trade' ? 34 : 44;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const owner = world.map.owner[i];
        if (owner === -1) continue;
        const city = world.getCity(owner);
        if (!city || !city.alive) continue;
        const k = world.getKingdom(city.kingdomId);
        if (!k) continue;
        const rgb = hexToRgbArr(k.color);
        // 领土淡色填充
        const o = i * 4;
        data[o] = rgb[0]; data[o + 1] = rgb[1]; data[o + 2] = rgb[2]; data[o + 3] = tintAlpha;
        // 标签累计（按城市人口加权）
        if (city.center === i) {
          const info = labels.get(k.id) || { id: k.id, x: 0, y: 0, w: 0, color: k.color, name: k.name, capital: null, pop: 0 };
          const wgt = Math.max(12, city.pop || 0);
          info.x += x * wgt;
          info.y += y * wgt;
          info.w += wgt;
          info.pop += city.pop || 0;
          if (city.id === k.capitalCityId) info.capital = { x, y };
          labels.set(k.id, info);
        }
        // 边界
        const check = (nx, ny, isRight) => {
          if (nx >= w || ny >= h) return;
          const j = ny * w + nx;
          const no = world.map.owner[j];
          if (no === owner) return;
          if (no === -1) {
            if (isRight) addSeg(x + 1, y, x + 1, y + 1, k.color, 'outer');
            else addSeg(x, y + 1, x + 1, y + 1, k.color, 'outer');
            return;
          }
          const c2 = world.getCity(no);
          if (!c2 || !c2.alive) return;
          if (c2.kingdomId !== city.kingdomId) {
            if (isRight) addSeg(x + 1, y, x + 1, y + 1, k.color, 'kingdom');
            else addSeg(x, y + 1, x + 1, y + 1, k.color, 'kingdom');
          } else {
            if (isRight) addSeg(x + 1, y, x + 1, y + 1, k.color, 'city');
            else addSeg(x, y + 1, x + 1, y + 1, k.color, 'city');
          }
        };
        check(x + 1, y, true);
        check(x, y + 1, false);
      }
    }
    tctx.putImageData(img, 0, 0);
    const labelList = [];
    for (const info of labels.values()) {
      if (info.w > 0) labelList.push({ ...info, x: info.x / info.w, y: info.y / info.w });
      else if (info.capital) labelList.push(info);
    }
    this.overlay = { key, tint, groups, labels: labelList };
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
    ctx.fillStyle = '#bfe2e6';
    ctx.fillRect(0, 0, vw, vh);
    if (!world) return;

    const mode = uiState.mapMode || 'political';
    const tc = getTerrainCanvas(world);
    const p0 = camera.worldToScreen(0, 0);
    const wpx = world.width * scale;
    const hpx = world.height * scale;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tc, 0, 0, tc.width, tc.height, p0.x, p0.y, wpx, hpx);

    const vis = camera.visibleTiles();

    // 领土淡彩 + 边界
    let overlay = null;
    if (mode !== 'terrain') {
      overlay = this.buildOverlay(world, mode);
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = mode === 'terrain' ? 0 : 1;
      ctx.drawImage(overlay.tint, 0, 0, overlay.tint.width, overlay.tint.height, p0.x, p0.y, wpx, hpx);
      ctx.globalAlpha = 1;
      ctx.imageSmoothingEnabled = false;
      // 边界
      for (const [k, arr] of overlay.groups) {
        const [color, kind] = k.split('|');
        if (kind === 'city') {
          if (scale < 3.6) continue;
          ctx.strokeStyle = rgba(color, 0.42);
          ctx.lineWidth = clamp(scale * 0.1, 0.7, 1.5);
          ctx.setLineDash([3, 3]);
        } else {
          ctx.strokeStyle = rgba(color, kind === 'outer' ? 0.85 : 0.92);
          ctx.lineWidth = clamp(scale * (kind === 'outer' ? 0.18 : 0.26), 1.1, 3.6);
          ctx.setLineDash([]);
        }
        ctx.lineCap = 'round';
        ctx.beginPath();
        const minX = vis.x0 - 1;
        const maxX = vis.x1 + 1;
        const minY = vis.y0 - 1;
        const maxY = vis.y1 + 1;
        for (let i = 0; i < arr.length; i += 4) {
          const x1 = arr[i];
          const y1 = arr[i + 1];
          const x2 = arr[i + 2];
          const y2 = arr[i + 3];
          if (Math.min(x1, x2) < minX || Math.max(x1, x2) > maxX || Math.min(y1, y2) < minY || Math.max(y1, y2) > maxY) continue;
          ctx.moveTo(p0.x + x1 * scale, p0.y + y1 * scale);
          ctx.lineTo(p0.x + x2 * scale, p0.y + y2 * scale);
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // 可选：淡化非地图区网格（无）
    const sxOf = (wx) => p0.x + wx * scale;
    const syOf = (wy) => p0.y + wy * scale;

    // 贸易路线
    if (mode === 'trade') {
      for (const route of world.routes) {
        if (!route.active || !route.path || route.path.length < 2) continue;
        const kmp = mode === 'trade';
        ctx.strokeStyle = route.sea ? 'rgba(56,130,190,0.85)' : 'rgba(196,142,52,0.85)';
        ctx.lineWidth = clamp(scale * 0.22, 1.5, 3);
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        const stepN = Math.max(1, Math.floor(route.path.length / 48));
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

    // 王国大字标签（置于城市标签上方，先画以免遮挡城市名）
    if (overlay && scale >= 2.0 && mode === 'political') {
      for (const info of overlay.labels) {
        const sx = sxOf(info.x + 0.5);
        const sy = syOf(info.y + 0.5);
        if (sx < -80 || sy < -60 || sx > vw + 80 || sy > vh + 60) continue;
        const k = world.getKingdom(info.id);
        if (!k || !k.alive) continue;
        const fs = scale >= 4.5 ? 24 : 12;
        const yOff = scale >= 4.5 ? 46 : 40;
        ctx.font = `400 ${fs}px ${SERIF}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.lineWidth = fs >= 24 ? 4 : 3;
        ctx.strokeText(info.name, sx, sy - yOff);
        ctx.fillStyle = rgba(info.color, 0.92);
        ctx.fillText(info.name, sx, sy - yOff);
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
      }
    }

    // 建筑（缩放到一定比例才显示细节）
    if (scale >= 4.2) {
      const draws = [];
      const margin = 30;
      for (const city of world.cities) {
        if (!city.alive) continue;
        const k = world.getKingdom(city.kingdomId);
        if (!k) continue;
        const cx = city.center % world.width;
        const cy = Math.floor(city.center / world.width);
        const scx = sxOf(cx + 0.5);
        const scy = syOf(cy + 0.5);
        if (scx < -80 || scy < -80 || scx > vw + 80 || scy > vh + 80) continue;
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

    // 城市标记与标签
    const selected = uiState.selection || null;
    for (const city of world.cities) {
      if (!city.alive) continue;
      const cx = city.center % world.width;
      const cy = Math.floor(city.center / world.width);
      const sx = sxOf(cx + 0.5);
      const sy = syOf(cy + 0.5);
      if (sx < -40 || sy < -40 || sx > vw + 40 || sy > vh + 40) continue;
      const k = world.getKingdom(city.kingdomId);
      const color = k?.color || '#888';
      const isCap = k && k.capitalCityId === city.id;
      const isSel = selected && ((selected.kind === 'city' && selected.id === city.id) || (selected.kind === 'kingdom' && selected.id === city.kingdomId));
      // 小地图标点时画圆点
      if (scale < 4.2) {
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(2, scale * 0.38), 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(255,255,255,0.92)';
        ctx.stroke();
        if (isCap) {
          ctx.fillStyle = '#fff7dc';
          ctx.beginPath();
          ctx.arc(sx, sy, Math.max(1, scale * 0.14), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // 标签
      const showLabel = scale >= 3.1 || isCap && scale >= 2.3 || isSel;
      if (showLabel) {
        const fs = 12;
        let text = `${isCap ? '★ ' : ''}${city.name}`;
        if (scale >= 6.2) text += ` · ${formatPop(city.pop || 0)}`;
        ctx.font = `600 ${fs}px ${FONT}`;
        const tw = ctx.measureText(text).width;
        const padX = 5;
        const dotW = 8;
        const bw = tw + padX * 2 + dotW;
        const bh = 18;
        const bx = sx - bw / 2;
        const by = sy - scale * 0.9 - bh - (scale >= 4.2 ? 6 : 2);
        ctx.fillStyle = 'rgba(244,228,189,0.94)';
        ctx.fillRect(Math.round(bx), Math.round(by), Math.round(bw), bh);
        ctx.lineWidth = 2;
        ctx.strokeStyle = isSel ? rgba(color, 0.95) : '#2d1c10';
        ctx.strokeRect(Math.round(bx) + 0.5, Math.round(by) + 0.5, Math.round(bw) - 1, bh - 1);
        ctx.fillStyle = color;
        ctx.fillRect(Math.round(bx + padX - 1), Math.round(by + bh / 2 - 3), 6, 6);
        ctx.strokeStyle = '#2d1c10';
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(bx + padX - 1) + 0.5, Math.round(by + bh / 2 - 3) + 0.5, 5, 5);
        ctx.fillStyle = '#17342d';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, bx + padX + dotW, by + bh / 2 + 0.5);
        ctx.textAlign = 'start';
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
        ctx.beginPath();
        ctx.arc(px, py, clamp(scale * 0.16, 1.2, 2.8), 0, Math.PI * 2);
        ctx.fillStyle = '#efe2c2';
        ctx.fill();
        ctx.lineWidth = 0.9;
        ctx.strokeStyle = '#7a6a50';
        ctx.stroke();
      }
      // 提示圈
      if (scale >= 2.4) {
        ctx.font = `400 12px ${FONT}`;
        const label = '流民';
        const tw = ctx.measureText(label).width;
        const sx0 = sxOf(bx + 0.5);
        const sy0 = syOf(by + 0.5) - scale * 1.3 - 16;
        ctx.fillStyle = 'rgba(255,250,236,0.92)';
        this.roundRect(ctx, sx0 - tw / 2 - 6, sy0 - 8, tw + 12, 16, 8);
        ctx.fill();
        ctx.fillStyle = '#7a6744';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, sx0, sy0 + 0.5);
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
      }
    }

    // 行军路线（征军）
    for (const army of world.armies) {
      if (!army.alive || army.kind !== 'field' || !army.path || !army.path.length) continue;
      if (army.state !== 'marching' && army.state !== 'idle') continue;
      if (army.battleId) continue;
      const isSel = selected && selected.kind === 'army' && selected.id === army.id;
      if (!isSel && mode !== 'war') continue;
      ctx.strokeStyle = isSel ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.55)';
      ctx.lineWidth = clamp(scale * 0.16, 1.2, 2.4);
      ctx.setLineDash([2, 5]);
      ctx.beginPath();
      ctx.moveTo(sxOf(army.x), syOf(army.y));
      for (let i = Math.max(0, army.pathIdx); i < army.path.length; i += Math.max(1, Math.floor(army.path.length / 40))) {
        const t = army.path[i];
        ctx.lineTo(sxOf((t % world.width) + 0.5), syOf(Math.floor(t / world.width) + 0.5));
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 征军（非战斗状态）
    for (const army of world.armies) {
      if (!army.alive || army.kind !== 'field' || army.battleId) continue;
      const sfx = sxOf(army.x);
      const sfy = syOf(army.y);
      if (sfx < -40 || sfy < -40 || sfx > vw + 40 || sfy > vh + 40) continue;
      const k = world.getKingdom(army.kingdomId);
      const color = k?.color || '#888';
      const leader = army.leaderId ? world.getPerson(army.leaderId) : null;
      const isSel = selected && selected.kind === 'army' && selected.id === army.id;
      // 朝向：沿路径方向
      let angle = 0;
      if (army.path && army.pathIdx < army.path.length) {
        const t = army.path[army.pathIdx];
        const tx = (t % world.width) + 0.5;
        const ty = Math.floor(t / world.width) + 0.5;
        angle = Math.atan2(ty - army.y, tx - army.x);
      } else if (army.targetCityId) {
        const c = world.getCity(army.targetCityId);
        if (c) angle = Math.atan2(Math.floor(c.center / world.width) + 0.5 - army.y, (c.center % world.width) + 0.5 - army.x);
      }
      if (scale >= 3.2) {
        const offsets = formationOffsets(army.units.length, army.formation || 'block');
        const placed = placeOffsets(offsets, army.x, army.y, angle, 0, null);
        for (let i = 0; i < army.units.length; i++) {
          const au = army.units[i];
          const pt = placed[i];
          if (!pt) continue;
          const ux = sxOf(pt.x);
          const uy = syOf(pt.y);
          ctx.beginPath();
          ctx.arc(ux, uy, (au.isLeader ? 1.5 : 1) * clamp(scale * 0.17, 1.3, 3), 0, Math.PI * 2);
          ctx.fillStyle = au.isLeader ? '#fff2c8' : color;
          ctx.fill();
          ctx.lineWidth = au.isLeader ? 1.4 : 0.8;
          ctx.strokeStyle = au.isLeader ? color : 'rgba(20,40,35,0.55)';
          ctx.stroke();
        }
      } else {
        ctx.beginPath();
        ctx.arc(sfx, sfy, clamp(scale * 0.5, 2.4, 4.5), 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
      }
      // 军旗与兵力徽标
      const fs = 12;
      const badge = `${army.units.length}`;
      ctx.font = `700 ${fs}px ${FONT}`;
      const tw = ctx.measureText(badge).width;
      const bx = sfx - (tw + 18) / 2;
      const by = sfy - scale * 1.6 - 24;
      ctx.fillStyle = color;
      this.roundRect(ctx, bx, by, tw + 18, fs + 7, (fs + 7) / 2);
      ctx.fill();
      ctx.strokeStyle = isSel ? '#ffe9a6' : 'rgba(255,255,255,0.9)';
      ctx.lineWidth = isSel ? 2 : 1.2;
      this.roundRect(ctx, bx, by, tw + 18, fs + 7, (fs + 7) / 2);
      ctx.stroke();
      // 旗
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.moveTo(bx + 7, by + (fs + 7) / 2 - 3.5);
      ctx.lineTo(bx + 12.5, by + (fs + 7) / 2);
      ctx.lineTo(bx + 7, by + (fs + 7) / 2 + 3.5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, bx + 14, by + (fs + 7) / 2 + 0.5);
      ctx.textAlign = 'start';
      if (isSel || scale >= 5.2) {
        const name = leader ? `${leader.name}军` : '征军';
        ctx.font = `400 12px ${FONT}`;
        const nw = ctx.measureText(name).width;
        ctx.fillStyle = 'rgba(255,255,255,0.88)';
        this.roundRect(ctx, sfx - nw / 2 - 5, by - fs - 5, nw + 10, fs + 3, 6);
        ctx.fill();
        ctx.fillStyle = '#17342d';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(name, sfx, by - fs / 2 - 3);
        ctx.textAlign = 'start';
      }
      if (isSel) {
        ctx.beginPath();
        ctx.arc(sfx, sfy, scale * 3.2 + Math.sin((performance.now() || 0) / 260) * 2, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,225,140,0.9)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.textBaseline = 'alphabetic';
    }

    // 战役单位与标记
    for (const battle of world.battles) {
      if (!battle.active) continue;
      const colors = battle.sides.map((s) => s.color || '#888');
      let eff = [0, 0];
      for (const u of battle.units) {
        if (u.state === 'dead' || u.state === 'escaped') continue;
        const sx = sxOf(u.x);
        const sy = syOf(u.y);
        if (sx < -20 || sy < -20 || sx > vw + 20 || sy > vh + 20) continue;
        const r = (u.isLeader ? 1.55 : 1) * clamp(scale * 0.18, 1.3, 3.1);
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        if (u.state === 'rout') {
          ctx.strokeStyle = rgba(colors[u.side], 0.75);
          ctx.lineWidth = 1.3;
          ctx.stroke();
          eff[u.side] += 0.25;
        } else {
          ctx.fillStyle = u.flash > 0 ? '#fff6dc' : colors[u.side];
          ctx.fill();
          ctx.lineWidth = u.isLeader ? 1.6 : 0.8;
          ctx.strokeStyle = u.isLeader ? '#ffe08a' : 'rgba(18,40,34,0.55)';
          ctx.stroke();
          eff[u.side] += 1;
        }
      }
      // 战役标记（交叉刀剑 + 战力条）
      const cx = sxOf(battle.centerX);
      const cy = syOf(battle.centerY);
      if (scale >= 2.2) {
        const total = eff[0] + eff[1] || 1;
        const barW = clamp(scale * 6, 46, 90);
        const barH = 8;
        const bx = Math.round(cx - barW / 2);
        const by = Math.round(cy - scale * 2.2 - 30);
        ctx.fillStyle = '#2d1c10';
        ctx.fillRect(bx - 2, by - 2, barW + 4, barH + 4);
        const w0 = Math.round((barW * eff[0]) / total);
        ctx.fillStyle = colors[0];
        ctx.fillRect(bx, by, Math.max(2, w0), barH);
        ctx.fillStyle = colors[1];
        ctx.fillRect(bx + w0, by, Math.max(2, barW - w0), barH);
        // 像素短剑标记
        ctx.fillStyle = '#2d1c10';
        ctx.fillRect(Math.round(cx) - 10, by - 28, 20, 20);
        ctx.strokeStyle = '#e2ab3b';
        ctx.lineWidth = 2;
        ctx.strokeRect(Math.round(cx) - 9, by - 27, 18, 18);
        drawPixelIcon(ctx, 'sword', cx, by - 18, 1.2, '#f8e6b0');
      }
    }

    // 选中高亮（城市/王国/人物对应城市）
    if (selected) {
      let city = null;
      let ringColor = 'rgba(255,220,130,0.95)';
      if (selected.kind === 'city') city = world.getCity(selected.id);
      else if (selected.kind === 'kingdom') {
        const k = world.getKingdom(selected.id);
        if (k) city = world.getCity(k.capitalCityId);
      } else if (selected.kind === 'clan') {
        const cl = world.getClan(selected.id);
        if (cl) city = world.getCity(cl.originCityId);
      } else if (selected.kind === 'person') {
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
        ctx.beginPath();
        ctx.arc(sx, sy, scale * 2.1 * pulse, 0, Math.PI * 2);
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
      if (selected.kind === 'battle') {
        const b = world.battles.find((x) => x.id === selected.id);
        if (b) {
          const sx = sxOf(b.centerX);
          const sy = syOf(b.centerY);
          ctx.beginPath();
          ctx.arc(sx, sy, scale * 3.2, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255,220,130,0.9)';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
    }

    // 工具笔刷
    const tool = uiState.tool;
    const pointer = uiState.pointerWorld;
    if (tool && pointer && tool.tileTool) {
      const sx = sxOf(pointer.x + 0.5);
      const sy = syOf(pointer.y + 0.5);
      const r = (tool.brush || 1) * scale;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(47,143,107,0.16)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(47,143,107,0.9)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (tool && tool.data?.cityId) {
      const c = world.getCity(tool.data.cityId);
      if (c && c.alive) {
        const sx = sxOf((c.center % world.width) + 0.5);
        const sy = syOf(Math.floor(c.center / world.width) + 0.5);
        ctx.beginPath();
        ctx.arc(sx, sy, scale * 2.3, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(47,143,107,0.9)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    if (tool && tool.data?.kingdomId) {
      const k = world.getKingdom(tool.data.kingdomId);
      if (k) {
        const c = world.getCity(k.capitalCityId);
        if (c) {
          const sx = sxOf((c.center % world.width) + 0.5);
          const sy = syOf(Math.floor(c.center / world.width) + 0.5);
          ctx.beginPath();
          ctx.arc(sx, sy, scale * 2.3, 0, Math.PI * 2);
          ctx.strokeStyle = rgba(k.color, 0.95);
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }
      }
    }
  }

  roundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  hitTest(sx, sy, uiState = {}) {
    const world = this.world;
    if (!world) return null;
    const { camera } = this;
    const w = camera.screenToWorld(sx, sy);
    const scale = camera.scale;
    // 1) 战役
    for (const b of world.battles) {
      if (Math.hypot(b.centerX - w.x, b.centerY - w.y) <= 3) return { kind: 'battle', id: b.id };
    }
    // 2) 征军
    let bestArmy = null;
    let bd = Infinity;
    for (const a of world.armies) {
      if (!a.alive || a.kind !== 'field' || a.battleId) continue;
      const d = Math.hypot(a.x - w.x, a.y - w.y);
      if (d < Math.max(1.4, 12 / scale) && d < bd) { bd = d; bestArmy = a; }
    }
    if (bestArmy) return { kind: 'army', id: bestArmy.id };
    // 3) 流民
    for (const band of world.bands) {
      const bx = band.center % world.width;
      const by = Math.floor(band.center / world.width);
      if (Math.hypot(bx + 0.5 - w.x, by + 0.5 - w.y) < 1.6) return { kind: 'band', id: band.id };
    }
    // 4) 城市（先按领土，再按最近城市中心）
    const tx = Math.floor(w.x);
    const ty = Math.floor(w.y);
    if (tx >= 0 && ty >= 0 && tx < world.width && ty < world.height) {
      const owner = world.map.owner[ty * world.width + tx];
      if (owner !== -1) {
        const c = world.getCity(owner);
        if (c && c.alive) return { kind: 'city', id: c.id };
      }
    }
    let bestCity = null;
    let cd = Infinity;
    for (const c of world.cities) {
      if (!c.alive) continue;
      const d = Math.hypot((c.center % world.width) + 0.5 - w.x, Math.floor(c.center / world.width) + 0.5 - w.y);
      if (d <= Math.max(1.2, 9 / scale) && d < cd) { cd = d; bestCity = c; }
    }
    if (bestCity) return { kind: 'city', id: bestCity.id };
    return null;
  }
}
