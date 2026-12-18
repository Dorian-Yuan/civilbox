// 所有界面视图（返回 HTML 字符串；事件由 App 统一委托处理）
import { icon } from './icons.js';
import { sfx } from '../audio/sfx.js';
import { APP_VERSION } from '../core/version.js';
import { formatPop, formatInt, clamp, eraText, pairKey } from '../core/util.js';
import { MAP_TEMPLATES, MAP_SIZES, TEMPLATE_BY_ID } from '../data/map_templates.js';
import { STAGE_DEFS, STAGE_FLOW, isKingdomStage } from '../data/stages.js';
import { TECH_BRANCHES, TECHS, TECH_BY_ID } from '../data/techs.js';
import { BUILDING_BY_ID, POLICY_BUILDINGS } from '../data/buildings.js';
import { WONDERS, WONDER_BY_ID } from '../data/wonders.js';
import { TALENT_BY_ID } from '../data/talents.js';
import { ROLE_NAMES } from '../core/constants.js';
import { KINGDOM_COLORS, rgba, mixHex } from '../data/colors.js';
import {
  worldOverview, chronicle, allKingdoms, allCities, allClans, allWars, rankings, warReport,
  kingdomKings, kingRecordView, posthumousGuide, notables, personDetail, cityPopulationStats,
  clanDetail, cityLords, clanChiefs, tradeRoutesOfKingdom,
} from '../history/shiji.js';
import { kingdomPop, kingdomArea } from '../entities/kingdom.js';
import { getClanMaxMembers } from '../entities/clan.js';
import { cityBuildingEffects, kingdomTechEffects, cityHousingTotal, cityMaxHouses, cityZoneRange, maxCitiesFor } from '../sim/economy.js';
import { calculateCityLoyalty } from '../sim/loyalty.js';
import { techPointsForKingdom } from '../sim/research.js';
import { autoTargetCount, desiredBuildingCount, upgradeMode, maxAllowedLevel, nextLevelRequirementText, buildingUpgradeCost } from '../sim/building_ai.js';
import { FORMATIONS, FORMATION_IDS } from '../sim/formation.js';
import { getBuildingSprite, getWonderSprite } from '../render/sprites.js';
import {
  listKingdomWonders, listKingdomWonderProjects, getWonderStatus, canStartWonder,
  activeWonderEffects, wonderMaintenanceCost,
} from '../sim/wonders.js';
import { RACE_LAW_META } from '../controls/godbox.js';
import { TITLE_INFO, ANCESTOR_TITLES } from '../data/titles.js';
import { plotAnchorCityIds, plotProgress, plotMonthsLeft, plotAccentColor, plotTitle, plotIconName } from '../sim/plot_shared.js';
import { warsOf, isAtWarPair, isTotalWar, getWarTypeAsset } from '../sim/war.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => formatInt(Number.isFinite(n) ? n : 0);
const signed = (n, d = 1) => {
  const v = Number(n) || 0;
  return `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;
};

function crest(text, color, cls = '') {
  return `<span class="entity-crest sm ${cls}" style="background:${esc(color)}">${esc(text)}</span>`;
}
function dot(color) {
  return `<span class="dot dot-lg" style="background:${esc(color || '#888')}"></span>`;
}
function stageBadge(stage) {
  const s = STAGE_DEFS[stage];
  return `<span class="badge ${stage === 'empire' ? 'badge-gold' : stage === 'kingdom' ? 'badge-good' : stage === 'city' ? 'badge-info' : ''}">${esc(s?.name || stage)}</span>`;
}
function kindBadge(kind) {
  if (kind === 'good') return '<span class="badge badge-good">天赋</span>';
  if (kind === 'bad') return '<span class="badge badge-danger">缺陷</span>';
  return '<span class="badge">特质</span>';
}
function link(kind, id, text, extra = '') {
  return `<button class="link-btn" data-action="open" data-kind="${kind}" data-id="${id}">${esc(text)}${extra}</button>`;
}

// 建筑图标（来自地图精灵的 dataURL，缓存）
const bIconCache = new Map();
export function buildingIcon(type, level = 1, color = '#3F9B6B') {
  const key = `${type}|${level}|${color}`;
  if (bIconCache.has(key)) return bIconCache.get(key);
  try {
    const url = getBuildingSprite(type, level, color).toDataURL('image/png');
    bIconCache.set(key, url);
    return url;
  } catch (e) {
    return '';
  }
}

const wIconCache = new Map();
export function wonderIcon(wonderId, color = '#3F9B6B') {
  const key = `${wonderId}|${color}`;
  if (wIconCache.has(key)) return wIconCache.get(key);
  try {
    const url = getWonderSprite(wonderId, color).toDataURL('image/png');
    wIconCache.set(key, url);
    return url;
  } catch (e) {
    return '';
  }
}

// ============================================================
// 起始页
// ============================================================
export function renderStart(app) {
  const c = app.creation;
  const sizes = MAP_SIZES;
  return `
  <div class="start-wrap">
    <button type="button" class="version-tag start-version" data-action="force-refresh" aria-label="当前版本 v${APP_VERSION}，点击强制刷新以更新应用" title="点击强制刷新并更新应用">v${APP_VERSION}</button>
    <header class="start-hero">
      <h1 class="start-title">CIVIL<em>BOX</em></h1>
    </header>
    <section class="start-panel">
      <div class="start-step"><span class="step-no">1</span><h2>选择世界模板</h2></div>
      <div class="template-grid">
        ${MAP_TEMPLATES.map((t) => `
          <button class="template-card ${t.id === c.templateId ? 'active' : ''}" data-action="start-template" data-id="${t.id}">
            <canvas class="template-preview" data-template="${t.id}" width="96" height="144"></canvas>
            <span class="template-name">${esc(t.name)}</span>
          </button>`).join('')}
      </div>
      <div class="start-step"><span class="step-no">2</span><h2>世界尺寸</h2></div>
      <div class="chip-row">
        ${sizes.map((s) => `<button class="chip ${s.id === c.sizeId ? 'active' : ''}" data-action="start-size" data-id="${s.id}">${esc(s.name)} · ${s.width}×${s.height}</button>`).join('')}
      </div>
      <div class="start-step"><span class="step-no">3</span><h2>世界种子</h2></div>
      <div class="start-seed-row">
        <div class="search-box">${icon('globe')}<input id="seed-input" type="text" inputmode="numeric" value="${esc(c.seed)}" data-role="seed" aria-label="世界种子" /></div>
        <button class="btn btn-ghost" data-action="start-random-seed">随机</button>
      </div>
      <button class="btn btn-primary btn-lg" data-action="start-generate">${icon('sparkle')}生成世界</button>
      <button class="btn btn-ghost btn-block" data-action="start-open-saves">${icon('save')}读取已有存档</button>
    </section>
  </div>`;
}

/** 绘制模板缩略预览 */
export function paintTemplatePreview(canvas, templateId, seed) {
  try {
    const w = 40;
    const h = 60;
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    // 动态导入避免启动时地图生成器阻塞首屏
    return import('../world/mapgen.js').then(({ generateMap }) => {
      const map = generateMap({ templateId, width: w, height: h, seed: `${seed}|preview` });
      const ctx = canvas.getContext('2d');
      canvas.width = w;
      canvas.height = h;
      const img = ctx.createImageData(w, h);
      const COL = {
        0: [42, 111, 143], 1: [53, 143, 174], 2: [104, 193, 207], 3: [239, 220, 166],
        4: [143, 203, 114], 5: [116, 183, 101], 6: [141, 157, 127], 7: [122, 138, 136],
      };
      for (let i = 0; i < w * h; i++) {
        let c = COL[map.main[i]] || COL[0];
        if (map.main[i] === 4 || map.main[i] === 5) {
          const top = map.top[i];
          if (top === 2 || top === 3) c = [188, 203, 127];
        }
        if (map.snow[i]) c = [235, 243, 242];
        if (map.trees[i] && (map.main[i] === 4 || map.main[i] === 5)) c = [92, 152, 104];
        const o = i * 4;
        img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
    });
  } catch (e) {
    return Promise.resolve();
  }
}

// ============================================================
// 顶栏 HUD / 底部神盒工具坞 / 悬浮工具条 / 缩微探针
// ============================================================
export function renderTopbar(app) {
  const w = app.world;
  const season = w.seasonName();
  const sid = w.seasonId();
  const speed = app.ui.speed;
  const paused = app.ui.paused;
  const o = worldOverview(w);
  const muted = sfx.isMuted();
  return `
    <div class="topbar-row">
      <div class="top-pill top-date" id="top-date" data-action="open-tab" data-tab="world" title="点击查看世界大势">
        <span class="top-date-main">
          <span class="season-dot season-${sid}"></span>
          <span id="top-date-text">${w.year}年${w.month}月·${season}</span>
        </span>
        <span class="top-world-mini" id="top-world-mini">
          <span>人 <b>${formatPop(o.pop)}</b></span>
          <span>国 <b>${o.kingdoms}</b></span>
          <span>战 <b>${o.warsActive}</b></span>
        </span>
      </div>
      <div class="speed-group">
        <button class="speed-btn play-btn ${paused ? 'paused' : ''}" data-action="toggle-pause" aria-label="${paused ? '继续' : '暂停'}" title="空格键 暂停/继续">${icon(paused ? 'play' : 'pause')}</button>
        ${[1, 2, 4, 8].map((s) => `<button class="speed-btn ${!paused && speed === s ? 'active' : ''}" data-action="speed-set" data-speed="${s}">${s}x</button>`).join('')}
      </div>
      <div class="top-utils">
        <button class="top-fab" data-action="toggle-sfx" aria-label="${muted ? '开启音效' : '静音'}" title="${muted ? '音效：关' : '音效：开'}">${icon(muted ? 'soundOff' : 'soundOn')}</button>
        <button class="wake-btn top-fab ${app.wakeRequested ? 'active' : ''}" data-action="toggle-wake" aria-label="屏幕常亮" aria-pressed="${app.wakeRequested ? 'true' : 'false'}" title="屏幕常亮：${app.wakeRequested ? '开' : '关'}">${icon('wake')}</button>
        <button class="top-fab" data-action="open-tab" data-tab="saves" aria-label="存档" title="存档管理">${icon('save')}</button>
      </div>
    </div>
    <div class="map-modes no-scrollbar">
      ${[
        ['political', '国家', 'crown'],
        ['city', '城市', 'city'],
        ['clan', '家族', 'users'],
        ['alliance', '同盟', 'handshake'],
        ['war', '战争', 'sword'],
        ['trade', '贸易', 'globe'],
        ['terrain', '地形', 'map'],
      ].map(([id, name, ic]) => `<button class="map-mode-btn ${app.ui.mapMode === id ? 'active' : ''}" data-action="map-mode" data-mode="${id}">${icon(ic)}<span>${name}</span></button>`).join('')}
    </div>`;
}

export const DOCK_CATEGORIES = [
  {
    id: 'world', name: '观察', ic: 'world',
    slots: [
      { kind: 'inspect', id: 'inspect', label: '查看', ic: 'target', tone: 'info' },
      { kind: 'tab', id: 'world', label: '大势', ic: 'world' },
      { kind: 'shiji', id: 'chronicle', label: '编年', ic: 'book' },
      { kind: 'shiji', id: 'wars', label: '战史', ic: 'sword' },
      { kind: 'shiji', id: 'plots', label: '谋划', ic: 'fire' },
      { kind: 'tab', id: 'people', label: '名录', ic: 'people' },
      { kind: 'tab', id: 'saves', label: '存档', ic: 'save' },
    ],
  },
  {
    id: 'bless', name: '赐福', ic: 'sparkle',
    slots: [
      { kind: 'tool', id: 'spawnPeople', label: '撒人', ic: 'seed', tone: 'good' },
      { kind: 'tool', id: 'blessHarvest', label: '丰收', ic: 'wheat', tone: 'good' },
      { kind: 'tool', id: 'blessPeace', label: '安民', ic: 'heart', tone: 'good' },
      { kind: 'tool', id: 'blessInspiration', label: '天启', ic: 'sparkle', tone: 'good' },
      { kind: 'tool', id: 'forcePeace', label: '停战', ic: 'dove', tone: 'info' },
    ],
  },
  {
    id: 'land', name: '城疆', ic: 'city',
    slots: [
      { kind: 'tool', id: 'foundCity', label: '筑城', ic: 'castle', tone: 'good' },
      { kind: 'tool', id: 'expandCity', label: '扩城', ic: 'brush', tone: 'good' },
      { kind: 'tool', id: 'shrinkCity', label: '缩城', ic: 'brush', tone: 'danger' },
      { kind: 'tool', id: 'expandKingdom', label: '扩境', ic: 'map', tone: 'good' },
      { kind: 'tool', id: 'shrinkKingdom', label: '缩境', ic: 'map', tone: 'danger' },
      { kind: 'tool', id: 'colonize', label: '殖民', ic: 'fork' },
      { kind: 'tool', id: 'splitCity', label: '分城', ic: 'split' },
      { kind: 'tool', id: 'moveCapital', label: '迁都', ic: 'capital' },
      { kind: 'tool', id: 'transferCity', label: '移交', ic: 'swap' },
    ],
  },
  {
    id: 'dynasty', name: '朝纲', ic: 'crown',
    slots: [
      { kind: 'tool', id: 'assignKing', label: '立君', ic: 'crown' },
      { kind: 'tool', id: 'assignLord', label: '封主', ic: 'userCheck' },
      { kind: 'tool', id: 'designateHeir', label: '立储', ic: 'crown' },
      { kind: 'tool', id: 'createClan', label: '开族', ic: 'users' },
      { kind: 'tool', id: 'setRoyalClan', label: '皇族', ic: 'users' },
      { kind: 'tool', id: 'setKingdomStage', label: '升降', ic: 'crown' },
      { kind: 'tool', id: 'setKingdomSuccessionLaw', label: '国法', ic: 'law' },
      { kind: 'tool', id: 'renameKingdom', label: '改号', ic: 'edit' },
      { kind: 'tool', id: 'setKingdomColor', label: '国色', ic: 'globe' },
      { kind: 'tab', id: 'godbox', label: '法则', ic: 'godbox', tone: 'good' },
    ],
  },
  {
    id: 'diplomacy', name: '邦交', ic: 'sword',
    slots: [
      { kind: 'tool', id: 'whisperWar', label: '煽战', ic: 'sword', tone: 'danger' },
      { kind: 'tool', id: 'alliance', label: '结盟', ic: 'handshake', tone: 'good' },
      { kind: 'tool', id: 'sacredAlliance', label: '圣盟', ic: 'sparkle', tone: 'good' },
      { kind: 'tool', id: 'instigateRebellion', label: '叛乱', ic: 'fire', tone: 'danger' },
      { kind: 'tool', id: 'coup', label: '政变', ic: 'swapCrown', tone: 'danger' },
      { kind: 'tool', id: 'enfeoff', label: '分封', ic: 'crown' },
      { kind: 'tool', id: 'vassal', label: '宗藩', ic: 'flag' },
      { kind: 'tool', id: 'ceasefire', label: '停火', ic: 'hourglass', tone: 'info' },
      { kind: 'tool', id: 'commandArmy', label: '调军', ic: 'army' },
      { kind: 'tool', id: 'setArmyFormation', label: '变阵', ic: 'shield' },
    ],
  },
];

export function renderDock(app) {
  const catId = app.ui.dockCat || 'world';
  const cat = DOCK_CATEGORIES.find((c) => c.id === catId) || DOCK_CATEGORIES[0];
  const curTool = app.ui.tool?.id || null;
  const curSheet = app.ui.sheet?.kind || null;
  const curShijiTab = curSheet === 'shiji' ? (app.ui.shijiTab || 'chronicle') : null;
  const tabsHtml = DOCK_CATEGORIES.map((c) => `
    <button class="dock-tab ${c.id === cat.id ? 'active' : ''}" data-action="dock-cat" data-cat="${c.id}">
      ${icon(c.ic)}<span>${c.name}</span>
    </button>`).join('');
  const slotsHtml = cat.slots.map((s) => {
    let active = false;
    if (s.kind === 'inspect') active = !curTool && !curSheet;
    else if (s.kind === 'tool') active = curTool === s.id;
    else if (s.kind === 'shiji') active = curSheet === 'shiji' && curShijiTab === s.id;
    else if (s.kind === 'tab') active = curSheet === s.id;
    const tone = s.tone ? ` ${s.tone}` : '';
    const act = s.kind === 'inspect'
      ? `data-action="tool-inspect"`
      : s.kind === 'tool'
        ? `data-action="tool-slot" data-tool="${s.id}"`
        : s.kind === 'shiji'
          ? `data-action="open-shiji-tab" data-subtab="${s.id}"`
          : `data-action="open-tab" data-tab="${s.id}"`;
    return `<button class="power-slot${tone}${active ? ' active' : ''}" ${act} title="${esc(s.label)}">${icon(s.ic)}<span>${esc(s.label)}</span></button>`;
  }).join('');
  return `<div class="dock-tabs no-scrollbar">${tabsHtml}</div><div class="dock-slots no-scrollbar">${slotsHtml}</div>`;
}

export function renderToolBar(app) {
  const tool = app.ui.tool;
  if (!tool) return '';
  const creation = !!tool.creation;
  const hint = app.toolHint(tool);
  const countChips = tool.id === 'spawnPeople' ? `
    <div class="tool-bar-row">
      <span class="attr-name">人数</span>
      ${[16, 36, 64].map((n) => `<button class="chip ${Number(tool.count) === n ? 'active' : ''}" data-action="tool-count" data-count="${n}">${n}人</button>`).join('')}
    </div>` : '';
  const brushChips = tool.brush ? `
    <div class="tool-bar-row">
      <span class="attr-name">笔刷</span>
      ${[1, 2, 3].map((b) => `<button class="chip ${Number(tool.brushRadius || 1) === b ? 'active' : ''}" data-action="tool-brush" data-brush="${b}">${b === 1 ? '单格' : b === 2 ? '中圈' : '大圈'}</button>`).join('')}
    </div>` : '';
  const hasBands = (app.world?.bands?.length || 0) > 0;
  return `
    <div class="tool-bar">
      <div class="tool-bar-title">${icon(tool.icon || 'sparkle')}<span>${esc(tool.name)}</span></div>
      <div class="tool-bar-hint">${esc(hint)}</div>
      ${countChips}
      ${brushChips}
      <div class="tool-bar-row">
        ${tool.prefillSummary ? `<span class="badge badge-good">${esc(tool.prefillSummary)}</span>` : ''}
        <span class="spacer"></span>
        ${creation
          ? `<button class="btn btn-primary btn-sm" data-action="start-evolution">${icon('play')}开始演化</button>`
          : `${tool.needs?.length ? `<button class="btn btn-ghost btn-sm" data-action="tool-picker">选名单</button>` : ''}
             <button class="btn btn-danger btn-sm" data-action="tool-cancel">${icon('close')}取消</button>`}
      </div>
    </div>`;
}

// ============================================================
// 游戏卷轴框（ScrollWindow：去除空虚单标签条，内置定位按钮）
// ============================================================
function sheetFrame({ titleHtml, subtitleHtml = '', tabs = null, activeTab = null, bodyHtml, size = 'normal', showBack = false, showClose = true, locate = null }) {
  const showTabs = Array.isArray(tabs) && tabs.length > 1;
  const tabsHtml = showTabs ? `<div class="sheet-tabs no-scrollbar">${tabs.map((t) => `<button class="sheet-tab ${t.id === activeTab ? 'active' : ''}" data-action="sheet-tab" data-tab="${t.id}">${esc(t.name)}</button>`).join('')}</div>` : '';
  const locateHtml = locate ? `<button class="icon-btn" data-action="locate" data-kind="${esc(locate.kind)}" data-id="${esc(locate.id)}" aria-label="定位" title="视角飞往目标">${icon('locate')}</button>` : '';
  return `
    <div class="sheet game-window" data-size="${size}">
      <div class="sheet-head">
        <div class="sheet-title-row">
          ${showBack ? `<button class="icon-btn" data-action="sheet-back" aria-label="返回" title="返回上层">${icon('back')}</button>` : ''}
          <div class="sheet-title-main">
            <div class="sheet-title">${titleHtml}</div>
            ${subtitleHtml ? `<div class="sheet-subtitle">${subtitleHtml}</div>` : ''}
          </div>
          ${locateHtml}
          ${showClose ? `<button class="icon-btn" data-action="sheet-close" aria-label="关闭" title="关闭窗口">${icon('close')}</button>` : ''}
        </div>
        ${tabsHtml}
      </div>
      <div class="sheet-body no-scrollbar">${bodyHtml}</div>
    </div>`;
}

// ============================================================
// 世界总览
// ============================================================
function renderWorldTab(app) {
  const w = app.world;
  const o = worldOverview(w);
  const rankKind = app.ui.worldRank || 'kingdom';
  const rankNames = { kingdom: '国家', city: '城市', clan: '家族' };
  const ranks = rankings(w, rankKind, 8);
  const alive = allKingdoms(w, false);
  const activeWars = w.wars.filter((x) => x.active);
  const recent = chronicle(w, { limit: 5 });
  const body = `
    <div class="hero-stats">
      <div class="hero-stat"><strong>${formatPop(o.pop)}</strong><span>天下人口</span></div>
      <div class="hero-stat"><strong>${o.kingdoms}</strong><span>存续国家</span></div>
      <div class="hero-stat"><strong>${o.cities}</strong><span>城池</span></div>
      <div class="hero-stat"><strong>${o.clans}</strong><span>家族</span></div>
      <div class="hero-stat"><strong>${o.warsActive}</strong><span>进行中的战争</span></div>
      <div class="hero-stat"><strong>${o.routes}</strong><span>活跃商路</span></div>
    </div>
    <div class="section">
      <div class="section-title">天下排行榜<span class="aside">${w.year}年</span></div>
      <div class="chip-row">
        ${Object.entries(rankNames).map(([id, name]) => `<button class="chip ${rankKind === id ? 'active' : ''}" data-action="world-rank" data-kind="${id}">${name}</button>`).join('')}
      </div>
      <div class="card card-soft" style="margin-top:8px;padding:4px 14px">
        <div class="row-list">
          ${ranks.length ? ranks.map((r, idx) => `
            <button class="row rank-row" data-action="open" data-kind="${rankKind}" data-id="${r.id}">
              <span class="rank-no ${idx < 3 ? 'top' : ''}">${idx + 1}</span>
              ${r.color ? dot(r.color) : ''}
              <div class="row-main"><div class="row-title">${esc(r.name)}${r.alive ? '' : ' <span class="badge">已亡</span>'}</div><div class="row-sub">${esc(r.sub || '')}</div></div>
              <div class="row-aside">${num(r.score)}</div>
            </button>`).join('') : `<div class="empty">尚无数据</div>`}
        </div>
      </div>
    </div>
    <div class="section">
      <div class="section-title">列国<span class="aside">${alive.length} 国并立</span></div>
      <div class="card card-soft" style="padding:4px 14px">
        <div class="row-list">
          ${alive.length ? alive.map((k) => {
            const ruler = k.rulerId ? w.getPerson(k.rulerId) : null;
            const cities = k.cities.filter((id) => w.getCity(id)?.alive).length;
            return `<button class="row" data-action="open" data-kind="kingdom" data-id="${k.id}">
              ${crest(k.name.slice(0, 1), k.color)}
              <div class="row-main"><div class="row-title">${esc(k.name)} ${stageBadge(k.stage)}</div><div class="row-sub">${ruler ? esc(ruler.name) + ' · ' : ''}${cities}城 · ${formatPop(kingdomPop(w, k))}人</div></div>
              <span class="row-chevron">${icon('chevron')}</span>
            </button>`;
          }).join('') : `<div class="empty">世上尚无人烟</div>`}
        </div>
      </div>
    </div>
    <div class="section">
      <div class="section-title">战争风云<span class="aside">${activeWars.length ? `${activeWars.length} 场进行中` : '四海升平'}</span></div>
      ${activeWars.length ? activeWars.slice(0, 4).map((war) => {
        const rep = warReport(w, war);
        const a = rep.names.attackers || '攻方';
        const d = rep.names.defenders || '守方';
        const ta = rep.totals.attackers.troops;
        const td = rep.totals.defenders.troops;
        const tot = ta + td || 1;
        const aColor = w.getKingdom(war.mainAttackerId ?? war.attackers[0])?.color || '#c94f45';
        const dColor = isTotalWar(war) ? '#f3961f' : (w.getKingdom(war.mainDefenderId ?? war.defenders[0])?.color || '#3c82c4');
        return `<button class="mini-war" style="width:100%;text-align:left" data-action="open" data-kind="war" data-id="${war.id}">
          <div class="mini-war-head"><span>${esc(war.name)}</span><span class="badge badge-danger">${war.startYear}年起</span></div>
          <div class="mini-war-sides">${esc(a)} <span class="badge">攻</span> vs <span class="badge">守</span> ${esc(d)}</div>
          <div class="ratio-bar"><i style="width:${(ta / tot) * 100}%;background:${aColor}"></i><i style="width:${(td / tot) * 100}%;background:${dColor}"></i></div>
        </button>`;
      }).join('') : `<div class="hint-line">${icon('dove')}天下暂无战事，列国各安其境。</div>`}
    </div>
    ${(() => {
      const als = w.alliances.filter((a) => a.active);
      const vas = Object.entries(w.vassals || {}).filter(([vid]) => w.getKingdom(Number(vid))?.alive);
      const activePlots = (w.plots || []).filter((p) => p && p.state === 'active');
      if (!als.length && !vas.length && !activePlots.length) return '';
      const names = (ids) => ids.map((id) => w.getKingdom(id)?.name || '?').join('、');
      return `<div class="section">
        <div class="section-title">同盟与密谋<span class="aside">${als.length} 盟 · ${activePlots.length} 谋</span></div>
        <div class="action-row" style="margin-top:0">
          ${als.map((a) => `<button class="badge badge-info" data-action="open" data-kind="alliance" data-id="${a.id}">${a.sacred ? '神圣同盟' : '同盟'}「${esc(a.name)}」：${esc(names(a.members))}</button>`).join('')}
          ${vas.map(([vid, v]) => `<span class="badge badge-gold">${esc(w.getKingdom(Number(vid))?.name || '?')} 藩属于 ${esc(w.getKingdom(v.suzerainId)?.name || '?')}</span>`).join('')}
          ${activePlots.slice(0, 4).map((p) => {
            const initK = w.getKingdom(p.initiatorKingdomId);
            const pct = Math.round(plotProgress(w, p) * 100);
            return `<button class="badge badge-gold" data-action="open" data-kind="plot" data-id="${p.id}">${esc(initK?.name || '?')}·${esc(plotTitle(p.type))} ${pct}%</button>`;
          }).join('')}
        </div>
      </div>`;
    })()}
    <div class="section">
      <div class="section-title">近事</div>
      ${timelineHtml(recent)}
    </div>`;
  return sheetFrame({
    titleHtml: `世界大势`,
    subtitleHtml: `${esc(w.name)} · 第 ${w.year} 年 · ${o.kingdoms} 国 ${o.cities} 城`,
    activeTab: 'world',
    tabs: [{ id: 'world', name: '世界' }],
    bodyHtml: body,
    size: 'normal',
  });
}

function timelineHtml(events) {
  if (!events.length) return `<div class="empty">尚无记载</div>`;
  return `<div class="timeline">${events.map((e) => `
    <div class="event-item t-${esc(e.type)}">
      <div class="event-meta"><b>${e.year}年${e.month}月</b>${e.title ? ` · ${esc(e.title)}` : ''}</div>
      <div class="event-text">${esc(e.text)}</div>
    </div>`).join('')}</div>`;
}

// ============================================================
// 史记
// ============================================================
function renderShijiTab(app) {
  const w = app.world;
  const tab = app.ui.shijiTab || 'chronicle';
  const tabs = [
    { id: 'chronicle', name: '编年' }, { id: 'kingdoms', name: '国史' }, { id: 'cities', name: '城志' },
    { id: 'clans', name: '家族志' }, { id: 'wars', name: '战争' }, { id: 'plots', name: '谋划' },
    { id: 'rankings', name: '榜单' }, { id: 'titles', name: '谥法' },
  ];
  let body = '';
  if (tab === 'chronicle') {
    const filter = app.ui.shijiFilter || 'all';
    const filters = [['all', '全部'], ['kingdom', '国家'], ['war', '战争'], ['clan', '家族'], ['city', '城市'], ['tech', '科技'], ['godbox', '神迹']];
    const events = chronicle(w, { filter, limit: 140 });
    body = `
      <div class="chip-row" style="margin-bottom:12px">
        <button class="chip ${app.bannerEnabled ? 'chip-gold' : ''}" data-action="toggle-banner" title="切换地图底部史记快讯播报">${app.bannerEnabled ? '播报：开' : '播报：关'}</button>
        ${filters.map(([id, name]) => `<button class="chip ${filter === id ? 'active' : ''}" data-action="shiji-filter" data-filter="${id}">${name}</button>`).join('')}
      </div>
      ${timelineHtml(events)}`;
  } else if (tab === 'kingdoms') {
    const list = allKingdoms(w, true);
    body = `<div class="row-list card card-soft" style="padding:4px 14px">
      ${list.length ? list.map((k) => {
        const years = (k.alive ? w.year : k.endedYear || w.year) - k.foundedYear;
        const pastKings = (k.history?.kings || []).length;
        const monarchCount = pastKings + (k.alive && k.rulerId ? 1 : 0);
        return `<button class="row" data-action="open" data-kind="kingdom" data-id="${k.id}">
          ${crest(k.name.slice(0, 1), k.color)}
          <div class="row-main"><div class="row-title">${esc(k.name)} ${stageBadge(k.stage)} ${k.alive ? '' : '<span class="badge">已亡</span>'}</div>
          <div class="row-sub">${k.foundedYear}—${k.alive ? '今' : k.endedYear} · ${years}年 · ${monarchCount}位君主</div></div>
          <span class="row-aside">${k.alive ? formatPop(kingdomPop(w, k)) + '人' : ''}</span>
        </button>`;
      }).join('') : `<div class="empty">尚无国家</div>`}
    </div>`;
  } else if (tab === 'cities') {
    const list = allCities(w, true);
    body = `<div class="row-list card card-soft" style="padding:4px 14px">
      ${list.length ? list.map((c) => {
        const k = w.getKingdom(c.kingdomId);
        return `<button class="row" data-action="open" data-kind="city" data-id="${c.id}">
          ${crest(c.name.slice(0, 1), k?.color || '#888')}
          <div class="row-main"><div class="row-title">${esc(c.name)} ${c.alive ? '' : '<span class="badge">已毁</span>'}</div>
          <div class="row-sub">${esc(k?.name || '')} · ${c.foundedYear}年建 · 峰值 ${formatPop(c.history?.popPeak || c.pop || 0)}人</div></div>
          <span class="row-aside">${formatPop(c.pop || 0)}</span>
        </button>`;
      }).join('') : `<div class="empty">尚无城市</div>`}
    </div>`;
  } else if (tab === 'clans') {
    const list = allClans(w, true);
    body = `<div class="row-list card card-soft" style="padding:4px 14px">
      ${list.length ? list.map((cl) => {
        const chief = cl.chiefId ? w.getPerson(cl.chiefId) : null;
        return `<button class="row" data-action="open" data-kind="clan" data-id="${cl.id}">
          ${crest(cl.surname ? cl.surname.slice(0, 1) : '族', cl.royal ? '#c9973c' : '#7a63b8')}
          <div class="row-main"><div class="row-title">${esc(cl.name)} ${cl.royal ? '<span class="badge badge-gold">皇族</span>' : ''} ${cl.alive ? '' : '<span class="badge">已绝</span>'}</div>
          <div class="row-sub">${chief ? '族长 ' + esc(chief.name) + ' · ' : ''}${cl.members?.length || 0}人 · ${cl.foundedYear}年立</div></div>
          <span class="row-chevron">${icon('chevron')}</span>
        </button>`;
      }).join('') : `<div class="empty">尚无家族</div>`}
    </div>`;
  } else if (tab === 'wars') {
    const list = allWars(w);
    body = list.length ? list.map((war) => warCardHtml(app, war, true)).join('') : `<div class="empty">尚无战事</div>`;
  } else if (tab === 'plots') {
    const list = (w.plots || []).filter((p) => p && p.state === 'active');
    body = list.length ? list.map((p) => {
      const months = plotMonthsLeft(w, p);
      const pct = Math.round(plotProgress(w, p) * 100);
      const initK = w.getKingdom(p.initiatorKingdomId);
      const targK = p.targetKingdomId != null ? w.getKingdom(p.targetKingdomId) : null;
      const typeLabel = plotTitle(p.type);
      const city = w.getCity(p.initiatorCityId);
      return `<button class="war-card" style="width:100%;text-align:left" data-action="open" data-kind="plot" data-id="${p.id}">
        <div class="war-title-row">
          <span class="dot" style="background:${plotAccentColor(p.type)}"></span>
          <span class="war-name">${typeLabel}</span>
          <span class="badge badge-gold">${pct}%</span>
          <span class="row-aside" style="margin-left:auto">约${months}月后</span>
        </div>
        <div class="row-sub" style="margin-top:4px">${esc(initK?.name || '?')}${targK ? ` → ${esc(targK.name)}` : ''}${city ? ` (${esc(city.name)})` : ''}</div>
        <div class="bar bar-slim" style="margin-top:6px"><i style="width:${pct}%;background:${plotAccentColor(p.type)}"></i></div>
      </button>`;
    }).join('') : `<div class="empty">${icon('dove')}当前四境安宁，尚无进行中的密谋</div>`;
  } else if (tab === 'rankings') {
    const kind = app.ui.shijiRankKind || 'kingdom';
    const list = rankings(w, kind, 20);
    body = `
      <div class="chip-row" style="margin-bottom:12px">
        ${[['kingdom', '历史国家'], ['city', '历史城市'], ['clan', '历史家族']].map(([id, name]) => `<button class="chip ${kind === id ? 'active' : ''}" data-action="shiji-rank" data-kind="${id}">${name}</button>`).join('')}
      </div>
      <div class="row-list card card-soft" style="padding:4px 14px">
        ${list.length ? list.map((r, idx) => `
          <button class="row rank-row" data-action="open" data-kind="${kind}" data-id="${r.id}">
            <span class="rank-no ${idx < 3 ? 'top' : ''}">${idx + 1}</span>
            ${r.color ? dot(r.color) : ''}
            <div class="row-main"><div class="row-title">${esc(r.name)}${r.alive ? '' : ' <span class="badge">已亡</span>'}</div><div class="row-sub">${esc(r.sub || '')}</div></div>
            <div class="row-aside">${num(r.score)}</div>
          </button>`).join('') : `<div class="empty">尚无记载</div>`}
      </div>`;
  } else if (tab === 'titles') {
    const groups = posthumousGuide();
    const ancestors = `<details class="accordion" data-acc="titles-ancestors"><summary>开国祖号</summary><div class="acc-body">
      ${Object.entries(ANCESTOR_TITLES).map(([name, desc]) => `<div class="kv" style="align-items:flex-start"><span class="king-title" style="min-width:52px">${name}</span><span class="talent-desc">${esc(desc)}</span></div>`).join('')}
    </div></details>`;
    body = `
      <div class="hint-line" style="margin-bottom:10px">${icon('scroll')}君主崩逝后，史官据其治世功过盖棺定论，择一谥号以彰善恶。</div>
      ${ancestors}
      ${Object.entries(groups).map(([group, list]) => `
        <details class="accordion" data-acc="titles-group-${esc(group)}"><summary>${esc(group)}</summary><div class="acc-body">
          ${list.map((t) => `<div class="kv" style="align-items:flex-start;padding:5px 0"><span class="king-title" style="min-width:44px">${esc(t.name)}</span><span class="talent-desc">${esc(t.desc)}</span></div>`).join('')}
        </div></details>`).join('')}`;
  }
  return sheetFrame({
    titleHtml: '史记',
    subtitleHtml: `${esc(w.name)} · 至今 ${w.year} 年 · 编年 ${w.chronicle.length} 条`,
    tabs,
    activeTab: tab,
    bodyHtml: body,
    size: 'tall',
  });
}

// ============================================================
// 神盒
// ============================================================
function godBtn(tool, label, iconName, opts = '') {
  return `<button class="god-btn ${opts}" data-action="tool-start" data-tool="${tool}">${icon(iconName)}<span>${label}</span></button>`;
}

function renderGodboxTab(app) {
  const w = app.world;
  const race = w.raceLaws || {};
  const lawRows = RACE_LAW_META.map((m) => {
    const cur = race[m.key] ?? m.defaultVal ?? 1;
    const text = m.pct ? `${Math.round(cur * 100)}%` : cur.toFixed(m.step < 0.1 ? 2 : 1);
    return `
    <div class="law-row">
      <span class="law-name">${m.name}</span>
      <input type="range" min="${m.min}" max="${m.max}" step="${m.step}" value="${cur}" data-law="${m.key}" aria-label="${m.name}" />
      <span class="law-value" id="law-val-${m.key}">${text}</span>
    </div>`;
  }).join('');
  const body = `
    <div class="hint-line">${icon('sparkle')}神盒只作用于国家、城市、家族、文明与显赫者；普通人的命运交给世界自行演化。</div>

    <div class="god-section">
      <div class="section-title">创世与赐福</div>
      <div class="god-grid">
        ${godBtn('spawnPeople', '撒下火种', 'seed')}
        ${godBtn('blessHarvest', '丰收祝福', 'wheat')}
        ${godBtn('blessPeace', '安定民心', 'heart')}
        ${godBtn('blessInspiration', '神启灵感', 'sparkle')}
      </div>
    </div>

    <div class="god-section">
      <div class="section-title">领土与城市</div>
      <div class="god-grid">
        ${godBtn('expandCity', '扩张城市边界', 'brush')}
        ${godBtn('shrinkCity', '缩减城市边界', 'brush')}
        ${godBtn('splitCity', '分割城市', 'split')}
        ${godBtn('transferCity', '移交城市', 'swap')}
        ${godBtn('moveCapital', '迁都', 'capital')}
        ${godBtn('foundCity', '神意筑城', 'castle')}
        ${godBtn('colonize', '定向殖民', 'fork')}
        ${godBtn('renameCity', '城池更名', 'edit')}
      </div>
    </div>

    <div class="god-section">
      <div class="section-title">家族与王位</div>
      <div class="god-grid">
        ${godBtn('assignKing', '君权神授', 'crown')}
        ${godBtn('assignLord', '指派城主', 'userCheck')}
        ${godBtn('designateHeir', '册封王储', 'crown')}
        ${godBtn('setRoyalClan', '设立皇族', 'users')}
        ${godBtn('createClan', '创建家族', 'users')}
        ${godBtn('addToClan', '归宗入族', 'users')}
        ${godBtn('setClanSuccessionLaw', '族长继承法', 'law')}
        ${godBtn('toggleBloodline', '血脉遗传', 'users')}
        ${godBtn('setKingdomSuccessionLaw', '王位继承法', 'law')}
        ${godBtn('instigateRebellion', '挑唆叛乱', 'fire', 'danger')}
      </div>
    </div>

    <div class="god-section">
      <div class="section-title">外交与战争</div>
      <div class="god-grid">
        ${godBtn('alliance', '缔结同盟', 'handshake')}
        ${godBtn('sacredAlliance', '神圣同盟', 'sparkle')}
        ${godBtn('dissolveAlliance', '解散同盟', 'dove')}
        ${godBtn('vassal', '宗藩绑定', 'flag')}
        ${godBtn('releaseVassal', '解除宗藩', 'flag')}
        ${godBtn('enfeoff', '裂土分封', 'crown')}
        ${godBtn('forcePeace', '和平之约', 'dove')}
        ${godBtn('friendship', '化干戈', 'dove')}
        ${godBtn('ceasefire', '停火之约', 'hourglass')}
        ${godBtn('whisperWar', '挑唆战端', 'sword', 'danger')}
        ${godBtn('spiteWar', '举世皆敌', 'fire', 'danger')}
        ${godBtn('coup', '宫廷政变', 'swapCrown', 'danger')}
        ${godBtn('personalUnion', '共主联邦', 'ring')}
        ${godBtn('reintegrate', '迎还王统', 'ring')}
        ${godBtn('commandArmy', '指挥军队', 'sword')}
        ${godBtn('setArmyFormation', '军队变阵', 'shield')}
      </div>
    </div>

    <div class="god-section">
      <div class="section-title">种族与文明<span class="aside">人类 · 唯一智慧种族</span></div>
      <div class="card card-soft" style="padding:6px 14px">
        ${lawRows}
        <div class="action-row" style="margin-top:4px">
          <button class="btn btn-sm btn-ghost" data-action="race-reset">恢复默认</button>
        </div>
      </div>
      <div class="god-grid" style="margin-top:10px">
        ${godBtn('pickKingdom', '文明实体', 'globe')}
        ${godBtn('expandKingdom', '扩张文明疆域', 'map')}
        ${godBtn('shrinkKingdom', '缩减文明疆域', 'map')}
        ${godBtn('renameKingdom', '文明改号', 'edit')}
        ${godBtn('setKingdomStage', '文明升降', 'crown')}
        ${godBtn('setKingdomColor', '文明改色', 'globe')}
      </div>
    </div>`;
  return sheetFrame({
    titleHtml: '神盒',
    subtitleHtml: '宏观掌控 · 不干预个体',
    tabs: [{ id: 'godbox', name: '神盒' }],
    activeTab: 'godbox',
    bodyHtml: body,
    size: 'tall',
  });
}

// ============================================================
// 名录
// ============================================================
function renderPeopleTab(app) {
  const tab = app.ui.peopleTab || 'notables';
  const body = `
    <div class="chip-row" style="margin-bottom:10px">
      <button class="chip ${tab === 'notables' ? 'active' : ''}" data-action="people-tab" data-tab="notables">显赫者</button>
      <button class="chip ${tab === 'clans' ? 'active' : ''}" data-action="people-tab" data-tab="clans">家族</button>
    </div>
    <div id="people-panel">${renderPeoplePanel(app)}</div>`;
  return sheetFrame({
    titleHtml: '名录',
    subtitleHtml: `${allClans(app.world, false).length} 家 · ${notables(app.world).length} 位显赫者`,
    tabs: [{ id: 'people', name: '名录' }],
    activeTab: 'people',
    bodyHtml: body,
    size: 'tall',
  });
}

export function renderPeoplePanel(app) {
  const w = app.world;
  const tab = app.ui.peopleTab || 'notables';
  const q = (app.ui.peopleQuery || '').trim();
  if (tab === 'clans') {
    let list = allClans(w, false);
    if (q) list = list.filter((c) => c.name.includes(q) || (c.surname || '').includes(q));
    return `
      <div class="search-box" style="margin-bottom:8px">${icon('search')}<input type="search" placeholder="搜索家族" value="${esc(q)}" data-role="people-search" /></div>
      <div class="row-list card card-soft" style="padding:4px 14px">
        ${list.length ? list.slice(0, 80).map((cl) => {
          const chief = cl.chiefId ? w.getPerson(cl.chiefId) : null;
          return `<button class="row" data-action="open" data-kind="clan" data-id="${cl.id}">
            <span class="avatar avatar-sm" style="background:${cl.royal ? '#c9973c' : '#7a63b8'}">${esc((cl.surname || '族').slice(0, 1))}</span>
            <div class="row-main"><div class="row-title">${esc(cl.name)} ${cl.royal ? '<span class="badge badge-gold">皇族</span>' : ''}</div>
            <div class="row-sub">${chief ? '族长 ' + esc(chief.name) + ' · ' : ''}${cl.members.length}/${getClanMaxMembers(cl)}人 · 第${cl.foundedYear}年立</div></div>
            <span class="row-chevron">${icon('chevron')}</span>
          </button>`;
        }).join('') : `<div class="empty">未找到家族</div>`}
      </div>`;
  }
  const filter = app.ui.peopleFilter || 'all';
  const filters = [['all', '全部'], ['royal', '君主'], ['lord', '城主'], ['general', '将军'], ['clan', '家族成员']];
  let list = notables(w, filter);
  if (q) list = list.filter((x) => x.name.includes(q) || x.roleName.includes(q) || (x.sub || '').includes(q));
  return `
    <div class="search-box" style="margin-bottom:8px">${icon('search')}<input type="search" placeholder="搜索姓名、身份、家族" value="${esc(q)}" data-role="people-search" /></div>
    <div class="chip-row" style="margin-bottom:8px">
      ${filters.map(([id, name]) => `<button class="chip ${filter === id ? 'active' : ''}" data-action="people-filter" data-filter="${id}">${name}</button>`).join('')}
    </div>
    <div class="row-list card card-soft" style="padding:4px 14px">
      ${list.length ? list.slice(0, 90).map((n) => `
        <button class="row" data-action="open" data-kind="person" data-id="${n.person.id}">
          <span class="avatar avatar-sm" style="background:${n.color}">${esc(n.person.surname.slice(0, 1))}</span>
          <div class="row-main"><div class="row-title">${esc(n.name)} <span class="badge">${esc(n.roleName)}</span></div><div class="row-sub">${esc(n.sub || '')}</div></div>
          <span class="row-aside">${n.age}岁</span>
        </button>`).join('') : `<div class="empty">未找到符合条件的显赫者</div>`}
    </div>`;
}

// ============================================================
// 存档
// ============================================================
function renderSavesTab(app) {
  const w = app.world;
  const saves = app.savesList || [];
  const body = `
    <div class="action-row">
      <button class="btn btn-primary" data-action="save-new">${icon('save')}立即存档</button>
      <button class="btn btn-ghost" data-action="export-save">${icon('download')}导出</button>
      <button class="btn btn-ghost" data-action="import-save">${icon('upload')}导入</button>
      <input type="file" id="import-file" accept=".json,application/json" class="hidden" />
    </div>
    <div class="card card-soft" style="margin-top:12px">
      <div class="switch-row">
        <div><div class="row-title">自动存档</div></div>
        <button class="switch ${w.settings?.autosave !== false ? 'on' : ''}" data-action="toggle-autosave" aria-label="自动存档开关"></button>
      </div>
    </div>
    <div class="section">
      <div class="section-title">存档槽<span class="aside">${saves.length} 个</span></div>
      <div id="saves-list">
        ${saves.length ? saves.map((s) => saveCardHtml(s, app)).join('') : `<div class="empty">${icon('save')}还没有存档</div>`}
      </div>
    </div>
    <div class="section">
      <div class="section-title">当前世界</div>
      <div class="card card-soft">
        <div class="kv"><span class="k">世界</span><span class="v">${esc(w.name)}</span></div>
        <div class="kv"><span class="k">种子 / 模板</span><span class="v">${esc(w.seed)} · ${esc(TEMPLATE_BY_ID[w.templateId]?.name || w.templateId)}</span></div>
        <div class="kv"><span class="k">尺寸</span><span class="v">${w.width} × ${w.height}</span></div>
      </div>
    </div>`;
  return sheetFrame({
    titleHtml: '存档',
    subtitleHtml: '本地多存档 · 可导入导出',
    tabs: [{ id: 'saves', name: '存档' }],
    activeTab: 'saves',
    bodyHtml: body,
    size: 'tall',
  });
}

function saveCardHtml(s, app) {
  const date = new Date(s.timestamp || Date.now());
  const ds = `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const typeLabel = s.type === 'auto' ? '自动' : s.type === 'export' ? '导出' : '手动';
  return `<div class="save-card">
    <div class="save-head">
      <div class="save-name">${esc(s.name || '未命名存档')} <span class="badge ${s.type === 'auto' ? 'badge-info' : 'badge-good'}">${typeLabel}</span></div>
      <span class="save-meta">${ds}</span>
    </div>
    <div class="save-meta">第 ${s.year || '?'} 年 · ${s.kingdoms || 0} 国 · ${s.cities || 0} 城 · ${formatPop(s.pop || 0)} 人</div>
    <div class="save-actions">
      <button class="btn btn-sm btn-primary" data-action="load-save" data-id="${esc(s.id)}">读取</button>
      <button class="btn btn-sm btn-ghost" data-action="export-slot" data-id="${esc(s.id)}">导出</button>
      <button class="btn btn-sm btn-danger" data-action="delete-save" data-id="${esc(s.id)}">删除</button>
    </div>
  </div>`;
}

// ============================================================
// 国家详情
// ============================================================
function renderKingdomSheet(app, sheet) {
  const w = app.world;
  const k = w.getKingdom(sheet.id);
  if (!k) return sheetFrame({ titleHtml: '国家', bodyHtml: `<div class="empty">此国已不存在</div>` });
  const tab = sheet.tab || 'overview';
  const ruler = k.rulerId ? w.getPerson(k.rulerId) : null;
  const capital = w.getCity(k.capitalCityId);
  const alive = k.alive;
  const tabs = [
    { id: 'overview', name: '概览' },
    ...(alive ? [{ id: 'diplomacy', name: '外交' }] : []),
    { id: 'tech', name: '科技' }, { id: 'history', name: '历代君主' },
    ...(alive ? [{ id: 'godbox', name: '神盒' }] : []),
  ];
  let body = '';
  if (tab === 'overview') {
    const pop = kingdomPop(w, k);
    const cities = k.cities.map((id) => w.getCity(id)).filter((c) => c && c.alive);
    const maxCities = maxCitiesFor(k, w);
    const overCityLimit = cities.length > maxCities;
    const eff = kingdomTechEffects(k);
    const mods = [];
    if (eff.foodMul) mods.push(`粮食 ${signed(eff.foodMul * 100, 0)}%`);
    if (eff.woodMul) mods.push(`木材 ${signed(eff.woodMul * 100, 0)}%`);
    if (eff.stoneMul) mods.push(`石料 ${signed(eff.stoneMul * 100, 0)}%`);
    if (eff.ironMul) mods.push(`铁矿 ${signed(eff.ironMul * 100, 0)}%`);
    if (eff.goldMul) mods.push(`金币 ${signed(eff.goldMul * 100, 0)}%`);
    if (eff.researchMul) mods.push(`研究 ${signed(eff.researchMul * 100, 0)}%`);
    if (eff.armyAtkMul) mods.push(`军攻 ${signed(eff.armyAtkMul * 100, 0)}%`);
    if (eff.armyDefMul) mods.push(`军防 ${signed(eff.armyDefMul * 100, 0)}%`);
    if (eff.siegeMul) mods.push(`攻城 ${signed(eff.siegeMul * 100, 0)}%`);
    if (eff.cityDefenseMul) mods.push(`城防 ${signed(eff.cityDefenseMul * 100, 0)}%`);
    const wfx = activeWonderEffects(w, k);
    if (wfx.kingInfluencePerMonth) mods.push(`君威 +${wfx.kingInfluencePerMonth}/月`);
    if (wfx.armyPowerMul) mods.push(`军力 ${signed(wfx.armyPowerMul * 100, 0)}%`);
    if (wfx.loyaltyBonus) mods.push(`忠诚 +${wfx.loyaltyBonus}`);
    if (wfx.researchMul) mods.push(`研究 ${signed(wfx.researchMul * 100, 0)}%`);
    if (wfx.goldIncomeMul) mods.push(`税收 ${signed(wfx.goldIncomeMul * 100, 0)}%`);
    if (wfx.foodProdMul) mods.push(`粮产 ${signed(wfx.foodProdMul * 100, 0)}%`);
    if (wfx.materialProdMul) mods.push(`物产 ${signed(wfx.materialProdMul * 100, 0)}%`);
    if (wfx.buildSpeedMul) mods.push(`施工 ${signed(wfx.buildSpeedMul * 100, 0)}%`);
    if (wfx.tradeGoldMul) mods.push(`商路 ${signed(wfx.tradeGoldMul * 100, 0)}%`);
    if (wfx.tradeRangeMul) mods.push(`商路范围 ${signed(wfx.tradeRangeMul * 100, 0)}%`);
    if (wfx.prestigeBonus) mods.push(`威望 +${wfx.prestigeBonus}`);
    if (wfx.stabilityBonus) mods.push(`稳定 +${wfx.stabilityBonus}`);
    if (wfx.upkeepMul) mods.push(`军费 ${signed(wfx.upkeepMul * 100, 0)}%`);
    if (wfx.birthRateMul) mods.push(`生育 ${signed(wfx.birthRateMul * 100, 0)}%`);
    if (wfx.lifespanBonus) mods.push(`寿命 +${wfx.lifespanBonus}`);
    // 奇观：每国仅能兴建一座，永久显效；落成满 100 年后收岁修维护费并可选择拆除
    const kingdomBuiltWonders = listKingdomWonders(w, k);
    const kingdomWonderProjects = listKingdomWonderProjects(w, k);
    const costTitleOf = (def) => `耗国库金${def.cost.gold}、全国木材${def.cost.wood}、石料${def.cost.stone}、铁矿${def.cost.iron}，工期${def.months}月`;
    const wonderRow = (def, mainHtml, subHtml, actionHtml) => `<div class="build-row wonder-row">
        <div class="build-icon wonder-icon"><img src="${wonderIcon(def.id, k.color)}" alt="" /></div>
        <div class="build-main">
          <div class="build-name">${esc(def.name)}${mainHtml}</div>
          <div class="build-sub">${subHtml}</div>
        </div>
        <div class="wonder-action">${actionHtml}</div>
      </div>`;
    const wonderRows = [];
    if (kingdomBuiltWonders.length) {
      for (const rec of kingdomBuiltWonders) {
        const def = rec.def;
        const mc = wonderMaintenanceCost(def);
        const inMaint = rec.inMaintenance;
        const title = `已历 ${Math.max(0, w.year - rec.builtYear)} 年；自落成第 100 年起每年岁修：金${mc.gold}、木${mc.wood}、石${mc.stone}、铁${mc.iron}`;
        const action = inMaint
          ? `<button class="btn btn-sm btn-soft" title="拆除奇观" data-action="wonder-demolish" data-kingdom="${k.id}" data-wonder="${def.id}" data-city="${rec.cityId}">${icon('trash')}拆除</button>`
          : `<span class="badge badge-good" title="${esc(title)}">永久显效</span>`;
        const sub = `${esc(def.effectText)}${inMaint ? ` · 岁修 金${mc.gold}/木${mc.wood}/石${mc.stone}/铁${mc.iron}` : ''}`;
        wonderRows.push(wonderRow(def, ` <span class="badge badge-gold">显效中</span>${inMaint ? ' <span class="badge badge-info">岁修中</span>' : ''}`, sub, action));
      }
    } else if (kingdomWonderProjects.length) {
      for (const proj of kingdomWonderProjects) {
        const def = proj.def;
        const pct = Math.round(((proj.project.progress || 0) / Math.max(1, proj.project.total || def.months)) * 100);
        wonderRows.push(wonderRow(def, ' <span class="badge badge-gold">在建</span>', esc(def.effectText), `<span class="badge badge-gold">修建 ${pct}%</span>`));
      }
    } else {
      for (const def of WONDERS) {
        const can = canStartWonder(w, k, def.id);
        const costTitle = costTitleOf(def);
        const action = can.ok
          ? `<button class="btn btn-sm btn-primary" title="${esc(costTitle)}" data-action="wonder-build" data-kingdom="${k.id}" data-wonder="${def.id}">${icon('crown')}敕建</button>`
          : `<span class="badge" title="${esc(costTitle)}">${esc(can.reason)}</span>`;
        wonderRows.push(wonderRow(def, '', esc(def.effectText), action));
      }
    }
    const wondersHtml = alive && isKingdomStage(k.stage) ? `<div class="section">
        <div class="section-title">奇观<span class="aside">每国限造一座 · 永久显效</span></div>
        <div class="card card-soft" style="padding:4px 14px">${wonderRows.join('')}</div>
      </div>` : '';
    // 谋划：本国发起的宣战/结盟/自立，以及他国针对本国的宣战、邀盟
    const plots = (w.plots || []).filter((p) => {
      if (!p || p.state !== 'active') return false;
      if (p.type === 'rebellion') return p.initiatorKingdomId === k.id;
      return p.initiatorKingdomId === k.id || p.targetKingdomId === k.id;
    });
    const plotsHtml = plots.length ? `<div class="section">
        <div class="section-title">谋划<span class="aside">${plots.length} 项</span></div>
        <div class="card card-soft" style="padding:4px 14px"><div class="row-list">
          ${plots.map((p) => {
            const monthsLeft = plotMonthsLeft(w, p);
            const pct = Math.round(plotProgress(w, p) * 100);
            const initK = w.getKingdom(p.initiatorKingdomId);
            const targetK = p.targetKingdomId != null ? w.getKingdom(p.targetKingdomId) : null;
            let title = plotTitle(p.type);
            let sub = `约${monthsLeft}月后发动`;
            if (p.type === 'war') {
              if (p.targetKingdomId === k.id && p.initiatorKingdomId !== k.id) {
                title = '敌国备战';
                sub = `${initK?.name || '邻国'}厉兵秣马，图谋本国 · 约${monthsLeft}月后来犯`;
              } else {
                sub = `图谋${targetK?.name || '?'} · 约${monthsLeft}月后举兵`;
              }
            } else if (p.type === 'alliance') {
              sub = `${initK?.name || '?'}与${targetK?.name || '?'}会盟 · 约${monthsLeft}月后缔结`;
            } else if (p.type === 'alliance_join') {
              const al = w.allianceById?.get(p.targetAllianceId);
              sub = `${initK?.name || '?'}欲入「${al?.name || '同盟'}」· 约${monthsLeft}月后加盟`;
            } else if (p.type === 'stop_war') {
              sub = `${initK?.name || '?'}与${targetK?.name || '?'}暗通和议 · 约${monthsLeft}月后停火`;
            } else if (p.type === 'rebellion') {
              const pc = w.getCity(p.initiatorCityId);
              const pl = w.getPerson(p.initiatorPersonId);
              sub = `${pc?.name || '?'} · ${pl?.name || '?'} · 约${monthsLeft}月后举事`;
            }
            return `<div class="row">
              <span class="dot" style="background:${plotAccentColor(p.type)}"></span>
              <div class="row-main"><div class="row-title">${esc(title)}</div><div class="row-sub">${esc(sub)}</div></div>
              <span class="row-aside">${pct}%</span>
            </div>`;
          }).join('')}
        </div></div>
      </div>` : '';
    body = `
      <div class="stat-grid cols-4">
        <div class="stat"><div class="stat-value">${formatPop(pop)}</div><div class="stat-label">人口</div></div>
        <div class="stat"><div class="stat-value${overCityLimit ? ' is-danger' : ''}">${cities.length}/${maxCities}</div><div class="stat-label">城市</div></div>
        <div class="stat"><div class="stat-value">${num(k.treasury || 0)}</div><div class="stat-label">国库（金）</div></div>
        <div class="stat"><div class="stat-value">${(k.techs || []).length}</div><div class="stat-label">科技</div></div>
        <div class="stat"><div class="stat-value">${num(kingdomArea(w, k))}</div><div class="stat-label">领土格</div></div>
        <div class="stat"><div class="stat-value">${k.prestige || 0}</div><div class="stat-label">威望</div></div>
        <div class="stat"><div class="stat-value">${Math.round(k.stability ?? 60)}</div><div class="stat-label">稳定</div></div>
        <div class="stat"><div class="stat-value">${k.history?.peak?.pop ? formatPop(k.history.peak.pop) : formatPop(pop)}</div><div class="stat-label">人口峰值</div></div>
      </div>
      ${currentResearchHtml(k, w)}
      ${mods.length ? `<div class="section"><div class="section-title">国策加成</div><div class="action-row" style="margin-top:0">${mods.map((m) => `<span class="badge badge-good">${esc(m)}</span>`).join('')}</div></div>` : ''}
      ${wondersHtml}
      ${plotsHtml}
      <div class="section">
        <div class="section-title">治下城市<span class="aside${overCityLimit ? ' is-danger' : ''}">${cities.length}/${maxCities} 城</span></div>
        <div class="card card-soft" style="padding:4px 14px"><div class="row-list">
          ${cities.length ? cities.map((c) => {
            const lord = c.lordId ? w.getPerson(c.lordId) : null;
            const gen = c.generalId ? w.getPerson(c.generalId) : null;
            return `<button class="row" data-action="open" data-kind="city" data-id="${c.id}">
              <span class="dot dot-lg" style="background:${k.color || '#888'}"></span>
              <div class="row-main"><div class="row-title">${c.id === k.capitalCityId ? '★ ' : ''}${esc(c.name)} ${c.id === k.capitalCityId ? '<span class="badge badge-gold">都城</span>' : ''}</div>
              <div class="row-sub">${lord ? '城主 ' + esc(lord.name) : '城主空缺'}${gen && gen.alive ? ' · 将军 ' + esc(gen.name) : ''} · ${formatPop(c.pop || 0)}人</div></div>
              <span class="row-aside">${(c.prosperity || 0) | 0}</span>
            </button>`;
          }).join('') : `<div class="empty">暂无城市</div>`}
        </div></div>
      </div>
      `;
  } else if (tab === 'diplomacy') {
    const activeWars = warsOf(w, k.id);
    const al = (w.alliances || []).find((a) => a.active && a.members.includes(k.id)) || null;
    let allianceHtml = '';
    if (al) {
      const members = al.members.map((id) => w.getKingdom(id)).filter((m) => m && m.alive);
      const popOf = (m) => m.cities.reduce((s, cid) => { const c = w.getCity(cid); return s + (c && c.alive ? (c.pop || 0) : 0); }, 0);
      const totalPop = members.reduce((s, m) => s + popOf(m), 0);
      const totalCities = members.reduce((s, m) => s + m.cities.filter((cid) => w.getCity(cid)?.alive).length, 0);
      allianceHtml = `<div class="section">
        <div class="section-title">同盟<span class="aside">${members.length} 国</span></div>
        <div class="card card-soft" style="padding:4px 14px">
          <button class="row" style="width:100%;text-align:left" data-action="open" data-kind="alliance" data-id="${al.id}">
            <div class="row-main">
              <div class="row-title">${icon('handshake')} ${esc(al.name)} ${al.sacred ? '<span class="badge badge-gold">神圣同盟</span>' : '<span class="badge badge-info">同盟</span>'}</div>
              <div class="row-sub">${al.foundedYear || '—'}年缔结 · ${formatPop(totalPop)}人 · ${totalCities} 城</div>
            </div>
            <span class="row-chevron">${icon('chevron')}</span>
          </button>
          <div class="action-row" style="margin:4px 0 8px">${members.map((m) => `<span class="badge ${m.id === k.id ? 'badge-gold' : ''}">${esc(m.name)}</span>`).join('')}</div>
        </div>
      </div>`;
    }
    const others = allKingdoms(w, false).filter((x) => x.alive && x.id !== k.id);
    const relRows = others.map((o) => {
      const rel = getRel(w, k.id, o.id);
      const atWar = isAtWarPair(w, k.id, o.id);
      const allied = !!(al && al.members.includes(o.id));
      const vassalOf = w.vassals?.[o.id]?.suzerainId === k.id;
      const suzerainOf = w.vassals?.[k.id]?.suzerainId === o.id;
      const trade = (w.tradeAgreements || []).includes(pairKey(k.id, o.id));
      const marriage = (w.marriages || []).some((m) => (m.a === k.id && m.b === o.id) || (m.a === o.id && m.b === k.id));
      return { o, rel, atWar, allied, vassalOf, suzerainOf, trade, marriage };
    }).sort((a, b) => (b.atWar ? 1 : 0) - (a.atWar ? 1 : 0) || (b.allied ? 1 : 0) - (a.allied ? 1 : 0) || b.rel - a.rel);
    body = `
      <div class="section" style="margin-top:0">
        <div class="section-title">战事<span class="aside">${activeWars.length ? `${activeWars.length} 场进行中` : '太平'}</span></div>
        ${activeWars.length
          ? activeWars.map((war) => warCardHtml(app, war, true)).join('')
          : `<div class="empty">${icon('dove')}四境无事，暂无战事</div>`}
      </div>
      ${allianceHtml}
      <div class="section">
        <div class="section-title">外交关系<span class="aside">${others.length} 国</span></div>
        <div class="card card-soft" style="padding:4px 14px"><div class="row-list">
          ${relRows.length ? relRows.map((r) => `
            <button class="row" data-action="open" data-kind="kingdom" data-id="${r.o.id}">
              ${dot(r.o.color)}
              <div class="row-main">
                <div class="row-title">${esc(r.o.name)} ${r.atWar ? '<span class="badge badge-danger">交战</span>' : ''}${r.allied ? '<span class="badge badge-info">同盟</span>' : ''}${r.vassalOf ? '<span class="badge">藩属</span>' : ''}${r.suzerainOf ? '<span class="badge">宗主</span>' : ''}${r.trade ? '<span class="badge badge-good">通商</span>' : ''}${r.marriage ? '<span class="badge badge-gold">联姻</span>' : ''}</div>
              </div>
              <span class="row-aside" style="color:${r.rel < -20 ? 'var(--c-danger)' : r.rel > 20 ? 'var(--c-brand-strong)' : 'var(--c-ink-2)'}">${Math.round(r.rel)}</span>
            </button>`).join('') : `<div class="empty">天下只有此一国</div>`}
        </div></div>
      </div>`;
  } else if (tab === 'tech') {
    body = `${currentResearchHtml(k, w)}
      ${[1, 2, 3, 4].map((tier) => `
        <div class="tech-tier-title"><span class="tier-badge">${['一', '二', '三', '四'][tier - 1]}</span>${['草创之技', '立国之技', '兴邦之技', '盛世之技'][tier - 1]}</div>
        <div class="card card-soft" style="padding:2px 14px">
          ${TECHS.filter((t) => t.tier === tier).map((t) => techRowHtml(k, t, w)).join('')}
        </div>`).join('')}`;
  } else if (tab === 'history') {
    const kings = kingdomKings(w, k).map(kingRecordView);
    const current = alive && ruler ? `<div class="card card-soft" style="margin-bottom:10px"><div class="king-card-head"><div class="row-main"><div class="king-name">${esc(ruler.name)} <span class="badge badge-good">在位</span></div><div class="row-sub">${k.eraBase ? `${esc(k.eraBase)}${k.eraYear === 1 ? '元年' : `· 第${k.eraYear}年`}` : ''} · 第 ${k.reign?.startYear || w.year} 年即位</div></div></div></div>` : '';
    const glories = (k.history?.glory || []).map((g) => `<span class="badge badge-gold">${esc(g.title)} · ${g.year}年</span>`).join(' ');
    const moves = (k.history?.capitalMoves || []).map((m) => `${m.year}年迁都${esc(m.toCityName || '')}`).join('；');
    body = `
      ${current}
      ${glories ? `<div class="action-row" style="margin-bottom:10px">${glories}</div>` : ''}
      ${moves ? `<div class="hint-line" style="margin-bottom:10px">${icon('capital')}${moves}</div>` : ''}
      ${kings.length ? kings.map((rec) => kingCardHtml(rec, k)).join('') : `<div class="empty">${icon('scroll')}${alive ? '首任君主尚在位，盖棺之后方有本纪。' : '此国未及称王，无君主本纪。'}</div>`}
      ${k.endedYear || !alive ? `<div class="hint-line" style="margin-top:10px">${icon('info')}${esc(k.name)}于${k.endedYear || w.year}年${esc(k.history?.endCause || '亡国')}，国祚 ${(k.endedYear || w.year) - k.foundedYear} 年。</div>` : ''}`;
  } else if (tab === 'godbox') {
    const t = (tool, label, ic, opts = '') => `<button class="god-btn ${opts}" data-action="tool-start" data-tool="${tool}" data-prefill-kind="kingdom" data-prefill-id="${k.id}">${icon(ic)}<span>${label}</span></button>`;
    body = `
      <div class="god-section" style="margin-top:0">
        <div class="section-title">赐福与神启</div>
        <div class="god-grid">
          <button class="god-btn" data-action="tool-start" data-tool="blessInspiration" data-prefill-kind="kingdom" data-prefill-id="${k.id}">${icon('sparkle')}<span>神启灵感</span></button>
          <button class="god-btn" data-action="tool-start" data-tool="blessHarvest" data-prefill-kind="kingdom" data-prefill-id="${k.id}">${icon('wheat')}<span>丰收祝福</span></button>
          <button class="god-btn" data-action="tool-start" data-tool="blessPeace" data-prefill-kind="kingdom" data-prefill-id="${k.id}">${icon('heart')}<span>安定民心</span></button>
        </div>
      </div>
      <div class="god-section">
        <div class="section-title">国体与君权</div>
        <div class="god-grid">
          ${t('renameKingdom', '改国号', 'edit')}
          ${t('setKingdomColor', '改国色', 'globe')}
          ${t('setKingdomStage', '文明阶段', 'crown')}
          ${t('setKingdomSuccessionLaw', '王位继承法', 'law')}
          ${t('assignKing', '君权神授', 'crown')}
          ${t('designateHeir', '册封王储', 'crown')}
          ${t('setRoyalClan', '设立皇族', 'users')}
          ${t('moveCapital', '迁都', 'capital')}
        </div>
      </div>
      <div class="god-section">
        <div class="section-title">疆域与征伐</div>
        <div class="god-grid">
          ${t('expandKingdom', '扩张文明疆域', 'map')}
          ${t('shrinkKingdom', '缩减文明疆域', 'map')}
          ${t('enfeoff', '裂土分封', 'crown')}
          ${t('alliance', '缔结同盟', 'handshake')}
          ${t('sacredAlliance', '神圣同盟', 'sparkle')}
          ${t('vassal', '宗藩绑定', 'flag')}
          ${t('ceasefire', '停火之约', 'hourglass')}
          ${t('personalUnion', '共主联邦', 'ring')}
          ${t('reintegrate', '迎还王统', 'ring')}
          ${t('coup', '宫廷政变', 'swapCrown', 'danger')}
        </div>
      </div>`;
  }
  return sheetFrame({
    titleHtml: `${dot(k.color)}${esc(k.name)} ${stageBadge(k.stage)} ${alive ? '' : '<span class="badge">已亡</span>'}`,
    subtitleHtml: [
      ruler && alive ? `君主 ${link('person', ruler.id, ruler.name)}` : (alive ? '君主空缺' : `亡于${k.endedYear || '?'}年`),
      capital && capital.alive ? `都城 ${link('city', capital.id, capital.name)}` : '',
      `年号 ${k.eraBase ? esc(k.motto || `${k.eraBase}${k.eraYear === 1 ? '元年' : `第${k.eraYear}年`}`) : '未建元'}`,
      k.foundedYear ? `立于${k.foundedYear}年` : '',
    ].filter(Boolean).join(' · '),
    tabs,
    activeTab: tab,
    bodyHtml: body,
    size: 'tall',
    locate: alive && capital ? { kind: 'kingdom', id: k.id } : null,
  });
}

function getRel(w, a, b) {
  const key = pairKey(a, b);
  return w.relations[key] ?? 0;
}

function currentResearchHtml(k, w) {
  const r = k.research;
  if (!r || !r.current) return '';
  const tech = TECH_BY_ID[r.current];
  if (!tech) return '';
  const pct = clamp((r.progress / tech.cost) * 100, 0, 100);
  const speed = techPointsForKingdom(w, k);
  return `<div class="card" style="margin-top:12px;background:var(--c-brand-softer);border-color:transparent">
    <div class="section-title" style="margin-bottom:6px"><span>正在研究 · ${esc(tech.name)}</span><span class="aside">${Math.round(r.progress)} / ${tech.cost}</span></div>
    <div class="bar"><i style="width:${pct}%"></i></div>
    <div class="tech-desc" style="margin-top:6px">${esc(tech.desc)} · 研究速率 +${speed.toFixed(1)}/月</div>
  </div>`;
}

function techRowHtml(k, tech, w) {
  const learned = (k.techs || []).includes(tech.id);
  const isCurrent = k.research?.current === tech.id;
  const prereqOk = tech.req.every((r) => (k.techs || []).includes(r));
  const branch = TECH_BRANCHES[tech.branch] || { name: tech.branch, color: '#888' };
  let actionHtml;
  if (learned) actionHtml = `<span class="badge badge-good">已研</span>`;
  else if (isCurrent) actionHtml = `<span class="badge badge-info">研究中</span>`;
  else if (prereqOk && k.alive) actionHtml = `<button class="btn btn-sm btn-soft" data-action="set-research" data-kingdom="${k.id}" data-tech="${tech.id}">设为当前</button>`;
  else actionHtml = `<span class="badge">未解锁</span>`;
  return `<div class="tech-row">
    <div class="tech-info">
      <div class="tech-name">${esc(tech.name)} <span class="badge" style="background:${rgba(branch.color, 0.16)};color:${mixHex(branch.color, '#14352d', 0.35)}">${esc(branch.name)}</span> ${isCurrent ? `<span class="badge badge-info">${Math.round((k.research?.progress || 0) / tech.cost * 100)}%</span>` : ''}</div>
      <div class="tech-desc">${esc(tech.desc)} · 需 ${tech.cost} 研究点${tech.req.length ? ` · 前置：${tech.req.map((r) => TECH_BY_ID[r]?.name || r).join('、')}` : ''}</div>
    </div>
    <div class="tech-action">${actionHtml}</div>
  </div>`;
}

function kingCardHtml(rec, k) {
  const dc = (rec.citiesEnd ?? rec.citiesStart) - rec.citiesStart;
  const dp = (rec.popEnd ?? rec.popStart) - rec.popStart;
  const age = rec.ageAtDeath;
  return `<details class="accordion" data-acc="king-${rec.personId ?? 'u'}-${rec.startYear}-${rec.endYear ?? ''}">
    <summary>
      <span>${esc(rec.name)} <span class="king-title">${rec.title ? `【${esc(rec.title)}】` : ''}</span> <span class="badge">${esc(rec.eraBase || '')}</span></span>
      <span class="king-reign">${rec.startYear}—${rec.endYear} · ${Math.max(0, rec.endYear - rec.startYear)}年</span>
    </summary>
    <div class="acc-body">
      <div class="king-grid">
        <div class="king-cell"><b>${dc >= 0 ? '+' : ''}${dc}</b>城池（${rec.citiesStart}→${rec.citiesEnd}）</div>
        <div class="king-cell"><b>${dp >= 0 ? '+' : ''}${num(dp)}</b>人口（${num(rec.popStart)}→${num(rec.popEnd)}）</div>
        <div class="king-cell"><b>${rec.warCount || 0}</b>在位战事</div>
        <div class="king-cell"><b>${rec.battlesWon || 0} / ${rec.battlesLost || 0}</b>战役胜 / 负</div>
        <div class="king-cell"><b>${rec.famineDeaths || 0}</b>饥荒殁者</div>
        <div class="king-cell"><b>${age != null ? age : '?'}</b>享年</div>
      </div>
      <div class="king-note">${rec.cause ? `崩于${esc(rec.cause)} · ` : ''}${rec.titleNote ? esc(rec.titleNote) : ''}</div>
    </div>
  </details>`;
}

// ============================================================
// 城市详情
// ============================================================
function renderCitySheet(app, sheet) {
  const w = app.world;
  const city = w.getCity(sheet.id);
  if (!city) return sheetFrame({ titleHtml: '城市', bodyHtml: `<div class="empty">此城已不存在</div>` });
  const k = w.getKingdom(city.kingdomId);
  const tab = sheet.tab || 'overview';
  const lord = city.lordId ? w.getPerson(city.lordId) : null;
  const general = city.generalId ? w.getPerson(city.generalId) : null;
  const alive = city.alive;
  const tabs = [
    { id: 'overview', name: '概览' }, { id: 'build', name: '营建' }, { id: 'people', name: '人口' },
    { id: 'history', name: '城志' }, ...(alive ? [{ id: 'godbox', name: '神盒' }] : []),
  ];
  const prod = city.production;
  let body = '';
  if (tab === 'overview') {
    const garrison = w.armies.find((a) => a.alive && a.kind === 'garrison' && a.homeCityId === city.id);
    const routes = w.routes.filter((r) => r.active && (r.a === city.id || r.b === city.id));
    const season = w.seasonName();
    const res = city.resources || {};
    const resCard = (name, key, value, net, cap, netLabel) => {
      const pct = clamp((value / Math.max(1, cap || 1)) * 100, 0, 100);
      return `<div class="res-card">
        <div class="res-top"><span class="res-name">${name}</span><span class="res-net ${net >= 0 ? 'pos' : 'neg'}">${signed(net)}${netLabel}</span></div>
        <div class="res-value">${num(value)}</div>
        ${cap ? `<div class="bar bar-slim res-bar"><i style="width:${pct}%"></i></div>` : ''}
      </div>`;
    };
    const foodNet = (prod?.food?.net ?? 0);
    const woodNet = (prod?.wood?.net ?? 0);
    const stoneNet = (prod?.stone?.net ?? 0);
    const ironNet = (prod?.iron?.net ?? 0);
    const projName = city.buildProject ? (BUILDING_BY_ID[city.buildProject.type]?.name || city.buildProject.type) : null;
    const projPct = city.buildProject ? clamp((city.buildProject.progress / Math.max(1, city.buildProject.total)) * 100, 0, 100) : 0;
    const wonderProj = city.wonderProject && WONDER_BY_ID[city.wonderProject.wonderId] ? city.wonderProject : null;
    const wonderProjDef = wonderProj ? WONDER_BY_ID[wonderProj.wonderId] : null;
    const wonderProjPct = wonderProj ? clamp(((wonderProj.progress || 0) / Math.max(1, wonderProj.total || 12)) * 100, 0, 100) : 0;
    const capTicks = city.captureTicks > 0 ? Math.round(clamp(city.captureTicks, 0, 100)) : 0;
    const capBy = city.beingCapturedBy ? w.getKingdom(city.beingCapturedBy) : null;
    const siegeArmy = w.armies.find((a) => a.alive && a.state === 'sieging' && a.targetCityId === city.id);
    const cityBattle = (w.battles || []).find((b) => b.active && b.cityId === city.id);
    const activePlots = (w.plots || []).filter((p) => p.state === 'active' && plotAnchorCityIds(w, p).includes(city.id));
    const plotHints = activePlots.map((p) => {
      const pct = Math.round(plotProgress(w, p) * 100);
      const monthsLeft = plotMonthsLeft(w, p);
      const pl = w.getPerson(p.initiatorPersonId);
      if (p.type === 'rebellion' && p.initiatorCityId === city.id) {
        return `<div class="hint-line" style="margin-top:10px;background:var(--c-gold-soft);color:var(--c-gold-strong)">${icon('fire')}城主${esc(pl?.name || '')}密谋自立（${pct}%），约${monthsLeft}月后举事。</div>`;
      }
      if (p.type === 'war' && p.initiatorCityId === city.id) {
        const tk = w.getKingdom(p.targetKingdomId);
        return `<div class="hint-line" style="margin-top:10px;background:var(--c-danger-soft);color:var(--c-danger)">${icon('sword')}国君${esc(pl?.name || '')}整军备战，图谋${esc(tk?.name || '邻国')}（${pct}%），约${monthsLeft}月后举兵。</div>`;
      }
      if (p.type === 'alliance') {
        const kA = w.getKingdom(p.initiatorKingdomId);
        const kB = w.getKingdom(p.targetKingdomId);
        return `<div class="hint-line" style="margin-top:10px;background:var(--c-gold-soft);color:var(--c-gold-strong)">${icon('handshake')}${esc(kA?.name || '?')}与${esc(kB?.name || '?')}密议结盟（${pct}%），约${monthsLeft}月后缔结。</div>`;
      }
      if (p.type === 'alliance_join') {
        const kA = w.getKingdom(p.initiatorKingdomId);
        const al = w.allianceById?.get(p.targetAllianceId);
        return `<div class="hint-line" style="margin-top:10px;background:var(--c-gold-soft);color:var(--c-gold-strong)">${icon('handshake')}${esc(kA?.name || '?')}密议加入「${esc(al?.name || '同盟')}」（${pct}%），约${monthsLeft}月后加盟。</div>`;
      }
      if (p.type === 'stop_war') {
        const kA = w.getKingdom(p.initiatorKingdomId);
        const kB = w.getKingdom(p.targetKingdomId);
        return `<div class="hint-line" style="margin-top:10px;background:var(--c-gold-soft);color:var(--c-gold-strong)">${icon('dove')}${esc(kA?.name || '?')}与${esc(kB?.name || '?')}密议息兵（${pct}%），约${monthsLeft}月后停火。</div>`;
      }
      return '';
    }).join('');
    const housingCap = cityHousingTotal(city, k, w);
    const houseCount = city.buildings.filter((b) => b.type === 'house').length;
    const houseMax = cityMaxHouses(city);
    const zoneRadius = clamp(Math.round(cityZoneRange(w, city, k) * 1.15), 8, 22);
    const loyaltyCalc = city.loyaltyBreakdown ? { total: city.loyalty ?? 0, items: city.loyaltyBreakdown } : calculateCityLoyalty(w, city);
    const loyaltyVal = city.loyalty != null ? city.loyalty : loyaltyCalc.total;
    const loyaltyStr = loyaltyVal > 0 ? `+${loyaltyVal}` : String(loyaltyVal);
    const loyaltyItems = loyaltyCalc.items || [];
    body = `
      <div class="stat-grid cols-4">
        <div class="stat"><div class="stat-value">${formatPop(city.pop || 0)}</div><div class="stat-label">人口</div></div>
        <div class="stat"><div class="stat-value">${formatPop(city.pop || 0)}/${housingCap}</div><div class="stat-label">住房</div></div>
        <div class="stat"><div class="stat-value">${houseCount}/${houseMax}</div><div class="stat-label">民居座数</div></div>
        <div class="stat"><div class="stat-value">${garrison ? garrison.units.length : 0}</div><div class="stat-label">守军</div></div>
        <div class="stat"><div class="stat-value">${city.tiles.length}</div><div class="stat-label">领土·R${zoneRadius}</div></div>
        <div class="stat"><div class="stat-value">${Math.round(city.prosperity || 0)}</div><div class="stat-label">繁荣</div></div>
        <div class="stat"><div class="stat-value">${Math.round(city.morale || 0)}</div><div class="stat-label">民心</div></div>
        <div class="stat"><div class="stat-value" style="${loyaltyVal < 0 ? 'color:var(--c-danger)' : ''}">${loyaltyStr}</div><div class="stat-label">忠诚</div></div>
      </div>
      ${loyaltyItems.length ? `<details class="accordion" data-acc="city-loyalty-${city.id}" style="margin-top:8px"><summary><span>忠诚构成</span><span class="badge ${loyaltyVal < 0 ? 'badge-danger' : 'badge-good'}">${loyaltyVal < 0 ? '人心思变' : '忠顺'} ${loyaltyStr}</span></summary><div class="acc-body">
        ${loyaltyItems.map((it) => `<div class="kv" style="padding:3px 0"><span>${esc(it.label)}</span><b style="color:${it.value >= 0 ? '#2f6b3c' : 'var(--c-danger)'}">${it.value > 0 ? '+' : ''}${it.value}</b></div>`).join('')}
      </div></details>` : ''}
      ${city.foodShortage > 0 ? `<div class="hint-line" style="margin-top:10px;background:var(--c-danger-soft);color:var(--c-danger)">${icon('info')}城中缺粮，恐生饥荒。</div>` : ''}
      ${capTicks > 0 ? `<div class="hint-line" style="margin-top:10px;background:var(--c-danger-soft);color:var(--c-danger)">${icon('sword')}${esc(capBy?.name || '敌军')}占领中（${capTicks}%），城防告急！</div>` : ''}
      ${capTicks <= 0 && (siegeArmy || cityBattle) ? `<div class="hint-line" style="margin-top:10px;background:var(--c-danger-soft);color:var(--c-danger)">${icon('sword')}敌军兵临城下，城防告急！</div>` : ''}
      ${plotHints}
      ${!activePlots.length && loyaltyVal < 0 ? `<div class="hint-line" style="margin-top:10px;background:var(--c-gold-soft);color:var(--c-gold-strong)">${icon('fire')}忠诚为负（${loyaltyStr}），城主或有异志，恐生叛乱。</div>` : ''}
      <div class="section">
        <div class="section-title">物资库存<span class="aside">${esc(season)} · 每月净额</span></div>
        <div class="res-grid">
          ${resCard('粮食', 'food', res.food || 0, foodNet, city.production?.foodCap, '粮')}
          ${resCard('木材', 'wood', res.wood || 0, woodNet, 450, '木')}
          ${resCard('石料', 'stone', res.stone || 0, stoneNet, 450, '石')}
          ${resCard('铁矿', 'iron', res.iron || 0, ironNet, 450, '铁')}
        </div>
      </div>
      ${city.buildProject ? `<div class="section"><div class="section-title">当前工程</div>
        <div class="project-card">${icon('hourglass')}<span>${esc(projName)}${city.buildProject.action === 'upgrade' ? ` → Lv.${city.buildProject.targetLevel}` : city.buildProject.action === 'remove' ? '（拆除）' : ''}</span><div class="bar"><i style="width:${projPct}%"></i></div><span>${Math.round(projPct)}%</span></div></div>` : ''}
      ${wonderProj ? `<div class="section"><div class="section-title">奇观工程</div>
        <div class="project-card">${icon('sparkle')}<span>${esc(wonderProjDef.name)}</span><div class="bar"><i style="width:${wonderProjPct}%"></i></div><span>${Math.round(wonderProjPct)}%</span></div></div>` : ''}
      <div class="section">
        <div class="section-title">贸易伙伴<span class="aside">${routes.length} 条商路</span></div>
        ${routes.length ? `<div class="card card-soft" style="padding:6px 14px"><div class="row-list">
          ${routes.map((r) => {
            const other = w.getCity(r.a === city.id ? r.b : r.a);
            const give = r.a === city.id ? r.aGives : r.bGives;
            const get = r.a === city.id ? r.bGives : r.aGives;
            const nm = (k2) => ({ food: '粮', wood: '木', stone: '石', iron: '铁' }[k2] || '-');
            const isPayer = r.unequal && r.payerKingdomId === city.kingdomId;
            return `<button class="row" data-action="open" data-kind="city" data-id="${other?.id}">
              <span class="dot" style="background:${r.unequal ? '#d63040' : (w.getKingdom(other?.kingdomId)?.color || '#888')}"></span>
              <div class="row-main"><div class="row-title">${esc(other?.name || '?')}</div><div class="row-sub">${esc(w.getKingdom(other?.kingdomId)?.name || '')}</div></div>
              ${r.unequal ? `<span class="badge ${isPayer ? 'badge-danger' : 'badge-gold'}">不平等</span>` : ''}
              <span class="row-aside">${get ? '入' + nm(get) : ''}${give ? ' 出' + nm(give) : ''}</span>
            </button>`;
          }).join('')}
        </div></div>` : `<div class="empty">暂无商路相连</div>`}
      </div>`;
  } else if (tab === 'build') {
    const fx = cityBuildingEffects(city);
    const proj = city.buildProject;
    const projName = proj ? (BUILDING_BY_ID[proj.type]?.name || proj.type) : null;
    const projPct = proj ? clamp((proj.progress / Math.max(1, proj.total)) * 100, 0, 100) : 0;
    const palace = city.buildings.find((b) => b.type === 'palace');
    const palaceLv = palace?.level || 1;
    const palaceDef = BUILDING_BY_ID.palace;
    const palaceTechBonus = kingdomTechEffects(k).housingPerHouse || 0;
    const houseMax = cityMaxHouses(city);
    const houseCount = city.buildings.filter((b) => b.type === 'house').length;
    const housingCap = cityHousingTotal(city, k, w);
    let palaceSub = `最高殿阶 · 住房 +${(palaceDef.effects[2]?.housing || 12) + palaceTechBonus} · 民居上限 +${palaceDef.effects[2]?.maxHouses || 5}`;
    if (palaceLv === 1) {
      const reqs = [];
      if (!(k.techs || []).includes('masonry')) reqs.push('科技「石工」');
      if ((city.pop || 0) < 24) reqs.push('24人');
      if (city.buildings.length < 6) reqs.push('6座建筑');
      palaceSub = reqs.length ? `升 Lv.2 需 ${reqs.join(' · ')}` : '已达升 Lv.2 条件，待料扩建';
    } else if (palaceLv === 2) {
      const reqs = [];
      if (!(k.techs || []).includes('architecture')) reqs.push('科技「建筑学」');
      if ((city.pop || 0) < 65) reqs.push('65人');
      if (city.buildings.length < 12) reqs.push('12座建筑');
      const hasAdv = city.buildings.some((b) => b.type === 'temple' || b.type === 'mine' || b.type === 'barracks' || b.type === 'granary');
      if (!hasAdv) reqs.push('神庙/矿场/兵营/粮仓');
      palaceSub = reqs.length ? `升 Lv.3 需 ${reqs.join(' · ')}` : '已达升 Lv.3 条件，待料扩建';
    }
    body = `
      ${proj ? `<div class="project-card">${icon('hourglass')}<span>${esc(projName)}${proj.action === 'upgrade' ? ` → Lv.${proj.targetLevel}` : proj.action === 'remove' ? '（拆除）' : ''}</span><div class="bar"><i style="width:${projPct}%"></i></div><span>${Math.round(projPct)}%</span></div>` : ''}
      <div class="stat-grid" style="margin-bottom:10px">
        <div class="stat"><div class="stat-value">Lv.${palaceLv}/3</div><div class="stat-label">府邸等级</div></div>
        <div class="stat"><div class="stat-value">${houseCount}/${houseMax}</div><div class="stat-label">民居座数</div></div>
        <div class="stat"><div class="stat-value">${formatPop(city.pop || 0)}/${housingCap}</div><div class="stat-label">住房容量</div></div>
      </div>
      <div class="card card-soft" style="padding:4px 14px">
        <div class="build-row">
          <div class="build-icon"><img src="${buildingIcon('palace', palaceLv, k.color)}" alt="" /></div>
          <div class="build-main">
            <div class="build-name">府邸 <span class="badge">Lv.${palaceLv}/3</span> ${palaceTechBonus > 0 ? `<span class="badge badge-good">科技+${palaceTechBonus}/户</span>` : ''}</div>
            <div class="build-sub">${esc(palaceSub)}</div>
          </div>
        </div>
        ${POLICY_BUILDINGS.map((def) => {
          const auto = autoTargetCount(w, city, k, def.id);
          const desired = desiredBuildingCount(w, city, k, def.id);
          const list = city.buildings.filter((b) => b.type === def.id);
          const mode = upgradeMode(city, def.id);
          const maxLv = maxAllowedLevel(k, def, city);
          const techOk = !def.reqTech || (k.techs || []).includes(def.reqTech);
          const stageIdx = STAGE_FLOW.indexOf(k.stage);
          const stageOk = stageIdx >= STAGE_FLOW.indexOf(def.reqStage);
          const locked = !techOk || !stageOk;
          const hiLv = list.length ? Math.max(...list.map((b) => b.level)) : 0;
          const tierName = def.levelNames && hiLv > 0 ? def.levelNames[Math.min(def.levelNames.length - 1, hiLv - 1)] : '';
          const nextReq = !locked && def.id === 'house' ? nextLevelRequirementText(k, def, city, TECH_BY_ID) : '';
          const lvText = list.length
            ? `Lv.${hiLv}/${maxLv}${tierName ? ' ' + tierName : ''}${nextReq ? ` · ${nextReq}` : ''}`
            : (nextReq || '');
          const reqText = !techOk ? `需科技「${TECH_BY_ID[def.reqTech]?.name || def.reqTech}」` : !stageOk ? `需${STAGE_DEFS[def.reqStage]?.name}` : '';
          const manual = city.policy?.[def.id]?.target != null;
          const countBadge = def.id === 'house' ? `${list.length}/${houseMax}座` : `${list.length}座`;
          return `<div class="build-row">
            <div class="build-icon"><img src="${buildingIcon(def.id, hiLv || 1, k.color)}" alt="" /></div>
            <div class="build-main">
              <div class="build-name">${esc(def.name)} <span class="badge">${countBadge}</span> ${manual ? '<span class="badge badge-info">定额</span>' : ''} ${locked ? `<span class="badge">${esc(reqText)}</span>` : ''}</div>
              <div class="build-sub">${locked ? esc(reqText) : (lvText || '尚未建造')}</div>
            </div>
            <div class="build-actions">
              <div class="stepper">
                <button class="step-btn" data-action="policy-step" data-city="${city.id}" data-type="${def.id}" data-dir="-1" aria-label="减少">${icon('minus')}</button>
                <span class="step-value ${manual ? '' : 'auto'}" data-action="policy-auto" data-city="${city.id}" data-type="${def.id}">${manual ? desired : '自动'}</span>
                <button class="step-btn" data-action="policy-step" data-city="${city.id}" data-type="${def.id}" data-dir="1" aria-label="增加">${icon('plus')}</button>
              </div>
              <div class="policy-seg">
                ${[['auto', '自动'], ['max', '全力'], ['off', '不升级']].map(([id, name]) => `<button class="${mode === id ? 'active' : ''}" data-action="policy-upgrade" data-city="${city.id}" data-type="${def.id}" data-mode="${id}">${name}</button>`).join('')}
              </div>
            </div>
          </div>`;
        }).join('')}
      </div>`;
  } else if (tab === 'people') {
    const st = cityPopulationStats(w, city.id);
    const attrs = [['wu', '武力'], ['zhi', '智谋'], ['zheng', '政务'], ['mei', '魅力'], ['ye', '野心'], ['jian', '健康']];
    const roleNames = { citizen: '平民', soldier: '士兵', lord: '城主', king: '君主', heir: '王储', general: '将军' };
    const roleSummary = Object.entries(st.roleCounts).map(([r, n]) => `<span class="badge">${roleNames[r] || ROLE_NAMES[r] || r} ${n}</span>`).join(' ');
    body = `
      <div class="stat-grid">
        <div class="stat"><div class="stat-value">${formatPop(st.count)}</div><div class="stat-label">在世居民</div></div>
        <div class="stat"><div class="stat-value">${st.notableCount}</div><div class="stat-label">显赫者</div></div>
        <div class="stat"><div class="stat-value">${st.avgAge}</div><div class="stat-label">平均年龄</div></div>
      </div>
      <div class="section">
        <div class="section-title">平均属性</div>
        <div class="attr-panel">
          ${attrs.map(([key, name]) => `<div class="attr-row"><span class="attr-name">${name}</span><div class="bar"><i style="width:${clamp(st.avg[key], 0, 100)}%"></i></div><span class="attr-val">${st.avg[key]}</span></div>`).join('')}
        </div>
      </div>
      <div class="section">
        <div class="section-title">常见天赋</div>
        ${st.topTalents.length ? `<div class="talent-list">${st.topTalents.map((t) => `<div class="talent-row">${kindBadge(t.kind)}<span class="talent-desc"><b>${esc(t.name)}</b> · ${t.count}人 · ${t.pct}%</span></div>`).join('')}</div>` : `<div class="empty">暂无天赋记录</div>`}
      </div>
      <div class="section">
        <div class="section-title">身份构成</div>
        <div class="action-row" style="margin-top:0">${roleSummary || '<span class="badge">无</span>'}</div>
      </div>
      <div class="hint-line" style="margin-top:14px">${icon('info')}普通居民以统计呈现；君主、城主、将军与家族成员等显赫者可在「名录」或「神盒」中逐一查看。</div>`;
  } else if (tab === 'history') {
    const lords = cityLords(w, city);
    const owners = (city.history?.owners || []).slice().reverse();
    body = `
      <div class="stat-grid" style="margin-bottom:10px">
        <div class="stat"><div class="stat-value">${city.foundedYear}</div><div class="stat-label">建城年份</div></div>
        <div class="stat"><div class="stat-value">${formatPop(city.history?.popPeak || city.pop || 0)}</div><div class="stat-label">人口峰值</div></div>
        <div class="stat"><div class="stat-value">${city.history?.tilePeak || city.tiles.length}</div><div class="stat-label">领土峰值</div></div>
      </div>
      <div class="section-title">历代城主</div>
      <div class="card card-soft" style="padding:4px 14px"><div class="row-list">
        ${lords.length ? lords.map((l) => `<div class="row" style="min-height:44px">
          <div class="row-main"><div class="row-title">${l.personId ? `<button class="link-btn" data-action="open" data-kind="person" data-id="${l.personId}">${esc(l.name)}</button>` : esc(l.name)}</div><div class="row-sub">${l.fromYear}—${l.toYear ?? '今'}</div></div>
        </div>`).join('') : `<div class="empty">尚无城主记载</div>`}
      </div></div>
      <div class="section-title" style="margin-top:16px">归属变迁</div>
      <div class="card card-soft" style="padding:4px 14px"><div class="row-list">
        ${owners.map((o) => `<div class="row" style="min-height:42px"><div class="row-main"><div class="row-title">${esc(o.kingdomName || '')}</div><div class="row-sub">${o.fromYear}—${o.toYear ?? '今'}</div></div></div>`).join('')}
      </div></div>`;
  } else if (tab === 'godbox') {
    const t = (tool, label, ic, opts = '') => `<button class="god-btn ${opts}" data-action="tool-start" data-tool="${tool}" data-prefill-kind="city" data-prefill-id="${city.id}">${icon(ic)}<span>${label}</span></button>`;
    body = `
      <div class="god-section" style="margin-top:0">
        <div class="section-title">城政</div>
        <div class="god-grid">
          ${t('blessHarvest', '丰收祝福', 'wheat')}
          ${t('blessPeace', '安定民心', 'heart')}
          ${t('renameCity', '城池更名', 'edit')}
          ${t('expandCity', '扩张城市边界', 'brush')}
          ${t('shrinkCity', '缩减城市边界', 'brush')}
          ${t('splitCity', '分割城市', 'split')}
          ${t('transferCity', '移交他国', 'swap')}
          ${t('moveCapital', '迁都于此', 'capital')}
          ${t('colonize', '定向殖民', 'fork')}
          ${t('assignLord', '指派城主', 'userCheck')}
          ${t('instigateRebellion', '挑唆叛乱', 'fire', 'danger')}
        </div>
      </div>`;
  }
  return sheetFrame({
    titleHtml: `${crest(city.name.slice(0, 1), k?.color || '#888')}<span>${esc(city.name)}</span> ${city.id === k?.capitalCityId ? '<span class="badge badge-gold">都城</span>' : ''} ${alive ? '' : '<span class="badge">已毁</span>'}`,
    subtitleHtml: [
      k ? `归属 ${link('kingdom', k.id, k.name)}` : '',
      k?.eraBase ? `年号 ${esc(k.motto || k.eraBase)}` : '',
      lord ? `城主 ${link('person', lord.id, lord.name)}` : (alive ? '城主空缺' : ''),
      general && general.alive ? `将军 ${link('person', general.id, general.name)}` : (alive && (city.pop || 0) >= 100 ? '将军空缺' : ''),
      city.foundedYear ? `${city.foundedYear}年建` : '',
    ].filter(Boolean).join(' · '),
    tabs,
    activeTab: tab,
    bodyHtml: body,
    size: 'tall',
    locate: alive ? { kind: 'city', id: city.id } : null,
  });
}

// ============================================================
// 家族详情
// ============================================================
// 同盟详情
// ============================================================
function renderAllianceSheet(app, sheet) {
  const w = app.world;
  const al = w.getAlliance ? w.getAlliance(sheet.id) : w.alliances.find((a) => a.id === sheet.id);
  if (!al) return sheetFrame({ titleHtml: '同盟', bodyHtml: `<div class="empty">${icon('handshake')}此同盟已不存在</div>`, size: 'normal' });
  const members = al.members.map((id) => w.getKingdom(id)).filter((k) => k && k.alive);
  const popOf = (k) => k.cities.reduce((s, cid) => { const c = w.getCity(cid); return s + (c && c.alive ? (c.pop || 0) : 0); }, 0);
  const cityOf = (k) => k.cities.filter((cid) => w.getCity(cid)?.alive).length;
  const totalPop = members.reduce((s, k) => s + popOf(k), 0);
  const totalCities = members.reduce((s, k) => s + cityOf(k), 0);
  const body = `
    <div class="stat-grid cols-4">
      <div class="stat"><div class="stat-value">${members.length}</div><div class="stat-label">成员国</div></div>
      <div class="stat"><div class="stat-value">${formatPop(totalPop)}</div><div class="stat-label">总人口</div></div>
      <div class="stat"><div class="stat-value">${totalCities}</div><div class="stat-label">城池</div></div>
      <div class="stat"><div class="stat-value">${Math.max(0, w.year - (al.foundedYear || w.year))}</div><div class="stat-label">盟约年数</div></div>
    </div>
    <div class="card card-soft" style="margin-top:10px">
      <div class="kv"><span class="k">性质</span><span class="v">${al.sacred ? '神圣同盟' : '普通同盟'}</span></div>
      <div class="kv"><span class="k">缔结</span><span class="v">${al.foundedYear || '—'}年${al.active ? '至今' : ` · ${al.endedYear || ''}年解散`}</span></div>
    </div>
    <div class="section">
      <div class="section-title">成员国<span class="aside">${members.length} 国</span></div>
      <div class="card card-soft" style="padding:4px 14px">
        ${members.length ? members.map((k) => `
          <button class="row" data-action="open" data-kind="kingdom" data-id="${k.id}">
            ${dot(k.color)}
            <div class="row-main"><div class="row-title">${esc(k.name)} ${stageBadge(k.stage)}</div><div class="row-sub">${cityOf(k)} 城 · ${formatPop(popOf(k))} 人</div></div>
            <span class="row-chevron">${icon('chevron')}</span>
          </button>`).join('') : `<div class="empty">已无存活成员国</div>`}
      </div>
    </div>`;
  return sheetFrame({
    titleHtml: `${icon('handshake')}<span>${esc(al.name)}</span> ${al.sacred ? '<span class="badge badge-gold">神圣同盟</span>' : '<span class="badge badge-info">同盟</span>'} ${al.active ? '' : '<span class="badge">已解散</span>'}`,
    subtitleHtml: [`${al.foundedYear || '?'}年缔结`, `${members.length} 国`].filter(Boolean).join(' · '),
    tabs: [{ id: 'alliance', name: '同盟' }],
    activeTab: 'alliance',
    bodyHtml: body,
    size: 'normal',
    locate: al.active ? { kind: 'alliance', id: al.id } : null,
  });
}

// ============================================================
function renderClanSheet(app, sheet) {
  const w = app.world;
  const { clan, members, aliveMembers, archivedMembers } = clanDetail(w, sheet.id);
  if (!clan) return sheetFrame({ titleHtml: '家族', bodyHtml: `<div class="empty">此家族已不存在</div>` });
  const chief = clan.chiefId ? w.getPerson(clan.chiefId) : null;
  const origin = clan.originCityId ? w.getCity(clan.originCityId) : null;
  const chiefList = clanChiefs(clan);
  const aliveList = members.filter((m) => m.alive);
  const deadList = members.filter((m) => !m.alive);
  const memberRow = (m, idx) => {
    const p = m.person;
    const k = p.kingdomId ? w.getKingdom(p.kingdomId) : null;
    const roleName = p.title || ROLE_NAMES[p.role] || '显赫者';
    const isChief = clan.chiefId === p.id;
    return `<button class="clan-member" data-action="open" data-kind="person" data-id="${p.id}">
      <span class="avatar avatar-sm" style="background:${m.alive ? (k?.color || '#7a63b8') : '#9fb1ab'}">${esc((p.surname || '族').slice(0, 1))}</span>
      <div class="row-main"><div class="row-title">${esc(p.name)} <span class="badge ${isChief ? 'badge-gold' : ''}">${isChief ? '族长' : roleName}</span>${m.alive ? '' : ' <span class="badge">故</span>'}</div>
      <div class="row-sub">${m.alive ? `${p.age}岁 · ` : ''}${esc(roleName)}${k ? ' · ' + esc(k.name) : ''}</div></div>
      <span class="clan-gen">${clan.royal ? '皇族' : ''}</span>
    </button>`;
  };
  const body = `
    <div class="stat-grid cols-4">
      <div class="stat"><div class="stat-value">${aliveMembers}/${getClanMaxMembers(clan)}</div><div class="stat-label">在世成员</div></div>
      <div class="stat"><div class="stat-value">${archivedMembers}</div><div class="stat-label">历代故人</div></div>
      <div class="stat"><div class="stat-value">${clan.level || 1}</div><div class="stat-label">家族等级</div></div>
      <div class="stat"><div class="stat-value">${w.year - clan.foundedYear}</div><div class="stat-label">传承年数</div></div>
    </div>
    <div class="card card-soft" style="margin-top:10px">
      <div class="kv"><span class="k">发源</span><span class="v">${origin ? link('city', origin.id, origin.name) : esc(clan.originCityName || '荒野')}</span></div>
      <div class="kv"><span class="k">族长</span><span class="v">${chief ? link('person', chief.id, chief.name) : '空缺'}</span></div>
      <div class="kv"><span class="k">历代族长</span><span class="v">${chiefList.length} 位</span></div>
    </div>
    ${clan.history?.royalPeriods?.length ? `<div class="section"><div class="section-title">皇族岁月</div><div class="action-row" style="margin-top:0">${clan.history.royalPeriods.map((rp) => `<span class="badge badge-gold">${esc(w.getKingdom(rp.kingdomId)?.name || rp.kingdomName)} ${rp.fromYear}—${rp.toYear ?? '今'}</span>`).join('')}</div></div>` : ''}
    <div class="section">
      <div class="section-title">在世成员<span class="aside">${aliveMembers} 人</span></div>
      <div class="card card-soft" style="padding:4px 14px">
        ${aliveList.length ? aliveList.map(memberRow).join('') : `<div class="empty">已无在世成员</div>`}
      </div>
    </div>
    ${deadList.length ? `<div class="section"><details class="accordion" data-acc="clan-dead-${clan.id}"><summary>历代故人 · ${deadList.length} 位</summary><div class="acc-body" style="padding:0">${deadList.slice(0, 60).map(memberRow).join('')}</div></details></div>` : ''}
    <div class="section">
      <div class="section-title">族长世系</div>
      <div class="card card-soft" style="padding:4px 14px"><div class="row-list">
        ${chiefList.length ? chiefList.map((c) => `<div class="row" style="min-height:42px"><div class="row-main"><div class="row-title">${c.personId ? `<button class="link-btn" data-action="open" data-kind="person" data-id="${c.personId}">${esc(c.name)}</button>` : esc(c.name)}</div><div class="row-sub">${c.fromYear}—${c.toYear ?? '今'}</div></div></div>`).join('') : `<div class="empty">无记载</div>`}
      </div></div>
    </div>
    <div class="god-section">
      <div class="section-title">家族神盒</div>
      <div class="god-grid">
        <button class="god-btn" data-action="tool-start" data-tool="setRoyalClan" data-prefill-kind="clan" data-prefill-id="${clan.id}">${icon('crown')}<span>设为皇族</span></button>
        <button class="god-btn" data-action="tool-start" data-tool="setClanSuccessionLaw" data-prefill-kind="clan" data-prefill-id="${clan.id}">${icon('law')}<span>族长继承法</span></button>
        <button class="god-btn ${clan.bloodline ? 'gold' : ''}" data-action="toggle-bloodline" data-clan="${clan.id}">${icon('users')}<span>血脉遗传：${clan.bloodline ? '开' : '关'}</span></button>
        <button class="god-btn" data-action="tool-start" data-tool="renameClan" data-prefill-kind="clan" data-prefill-id="${clan.id}">${icon('edit')}<span>家族改号</span></button>
        <button class="god-btn" data-action="tool-start" data-tool="addToClan" data-prefill-kind="clan" data-prefill-id="${clan.id}">${icon('users')}<span>归宗入族</span></button>
      </div>
    </div>`;
  return sheetFrame({
    titleHtml: `${crest(clan.surname ? clan.surname.slice(0, 1) : '族', clan.royal ? '#c9973c' : '#7a63b8')}<span>${esc(clan.name)}</span> ${clan.royal ? '<span class="badge badge-gold">皇族</span>' : ''} ${clan.alive ? '' : '<span class="badge">已绝</span>'}`,
    subtitleHtml: [`${clan.foundedYear}年立`, clan.originCityName ? `源自${esc(clan.originCityName)}` : ''].filter(Boolean).join(' · '),
    tabs: [{ id: 'clan', name: '家族' }],
    activeTab: 'clan',
    bodyHtml: body,
    size: 'tall',
    locate: origin && origin.alive ? { kind: 'city', id: origin.id } : null,
  });
}

// ============================================================
// 人物详情
// ============================================================
function renderPersonSheet(app, sheet) {
  const w = app.world;
  const d = personDetail(w, sheet.id);
  if (!d) return sheetFrame({ titleHtml: '人物', bodyHtml: `<div class="empty">此人已不可考</div>` });
  const p = d.person;
  const color = d.kingdom?.color || '#2f8f6b';
  const attrs = [['wu', '武力'], ['zhi', '智谋'], ['zheng', '政务'], ['mei', '魅力'], ['ye', '野心'], ['jian', '健康']];
  // 若曾为君主，找本纪
  let kingRec = null;
  for (const k of w.kingdoms) {
    const rec = (k.history?.kings || []).find((r) => r.kingId === p.id);
    if (rec) { kingRec = { k, rec: kingRecordView(rec) }; break; }
  }
  const familyChips = [];
  if (d.father) familyChips.push(`<span class="family-chip"><span class="relation">父</span>${link('person', d.father.id, d.father.name)}</span>`);
  if (d.mother) familyChips.push(`<span class="family-chip"><span class="relation">母</span>${link('person', d.mother.id, d.mother.name)}</span>`);
  if (d.spouse) familyChips.push(`<span class="family-chip"><span class="relation">配偶</span>${link('person', d.spouse.id, d.spouse.name)}</span>`);
  for (const c of d.children.slice(0, 8)) familyChips.push(`<span class="family-chip"><span class="relation">子女</span>${link('person', c.id, c.name)}</span>`);
  const isNotable = p.notable || p.clanId || ['king', 'lord', 'heir', 'general'].includes(p.role);
  const actions = [];
  if (p.alive && isNotable) {
    actions.push(`<button class="god-btn" data-action="tool-start" data-tool="renamePerson" data-prefill-kind="person" data-prefill-id="${p.id}">${icon('edit')}<span>赐名</span></button>`);
    actions.push(`<button class="god-btn" data-action="tool-start" data-tool="assignKing" data-prefill-kind="person" data-prefill-id="${p.id}">${icon('crown')}<span>君权神授</span></button>`);
    actions.push(`<button class="god-btn" data-action="tool-start" data-tool="assignLord" data-prefill-kind="person" data-prefill-id="${p.id}">${icon('userCheck')}<span>任命城主</span></button>`);
    actions.push(`<button class="god-btn" data-action="tool-start" data-tool="designateHeir" data-prefill-kind="person" data-prefill-id="${p.id}">${icon('crown')}<span>册封王储</span></button>`);
    actions.push(`<button class="god-btn" data-action="tool-start" data-tool="setPersonTitle" data-prefill-kind="person" data-prefill-id="${p.id}">${icon('scroll')}<span>赐号</span></button>`);
    if (!p.clanId) actions.push(`<button class="god-btn" data-action="create-clan" data-person="${p.id}">${icon('users')}<span>开宗立族</span></button>`);
    else actions.push(`<button class="god-btn" data-action="tool-start" data-tool="addToClan" data-prefill-kind="person" data-prefill-id="${p.id}">${icon('users')}<span>改入他族</span></button>`);
  }
  const body = `
    <div class="stat-grid cols-4">
      <div class="stat"><div class="stat-value">${p.alive ? p.age : (p.deathYear - p.birthYear)}</div><div class="stat-label">${p.alive ? '年龄' : '享年'}</div></div>
      <div class="stat"><div class="stat-value">${p.alive ? '在世' : (p.deathYear || '?') + '年'}</div><div class="stat-label">${p.alive ? '状态' : '谢世'}</div></div>
      <div class="stat"><div class="stat-value">${p.gender === 'm' ? '男' : '女'}</div><div class="stat-label">性别</div></div>
      <div class="stat"><div class="stat-value">${num(p.prestige || 0)}</div><div class="stat-label">声望</div></div>
    </div>
    ${!p.alive ? `<div class="hint-line" style="margin-top:10px">${icon('hourglass')}${esc(p.cause || '逝世')}${kingRec ? ` · 谥【${kingRec.rec.title}】` : ''}</div>` : ''}
    <div class="section">
      <div class="section-title">属性</div>
      <div class="attr-panel">
        ${attrs.map(([key, name]) => `<div class="attr-row"><span class="attr-name">${name}</span><div class="bar"><i style="width:${clamp(p.attr[key], 0, 100)}%"></i></div><span class="attr-val">${p.attr[key]}</span></div>`).join('')}
      </div>
    </div>
    <div class="section">
      <div class="section-title">天赋</div>
      ${d.talents.length ? `<div class="talent-list">${d.talents.map((t) => `<div class="talent-row">${kindBadge(t.kind)}<span class="talent-desc"><b>${esc(t.name)}</b> · ${esc(t.desc)}</span></div>`).join('')}</div>` : `<div class="empty">资质平平，未显天赋</div>`}
    </div>
    <div class="section">
      <div class="section-title">亲缘</div>
      <div class="family-row">${familyChips.length ? familyChips.join('') : `<span class="badge">无记载</span>`}</div>
    </div>
    ${kingRec ? `<div class="section"><div class="section-title">为君纪要</div>${kingCardHtml(kingRec.rec, kingRec.k)}</div>` : ''}
    ${actions.length ? `<div class="god-section"><div class="section-title">显赫者神盒</div><div class="god-grid">${actions.join('')}</div></div>` : ''}`;
  return sheetFrame({
    titleHtml: `${crest(p.surname.slice(0, 1), color)}<span>${esc(p.name)}</span> <span class="badge ${p.alive ? 'badge-good' : ''}">${esc(d.roleName || '显赫者')}</span>`,
    subtitleHtml: [
      d.city ? link('city', d.city.id, d.city.name) : '',
      d.kingdom ? link('kingdom', d.kingdom.id, d.kingdom.name) : '',
      d.clan ? link('clan', d.clan.id, d.clan.name) : '',
    ].filter(Boolean).join(' · ') || '布衣之身',
    tabs: [{ id: 'person', name: '人物' }],
    activeTab: 'person',
    bodyHtml: body,
    size: 'tall',
  });
}

// ============================================================
// 军队
// ============================================================
const ARMY_STATE = { garrison: '驻守', marching: '行军', fighting: '交战中', sieging: '围城中', idle: '待命', routed: '溃退' };

function renderArmySheet(app, sheet) {
  const w = app.world;
  const a = w.getArmy(sheet.id);
  if (!a) return sheetFrame({ titleHtml: '军队', bodyHtml: `<div class="empty">此军已不存在</div>` });
  const k = w.getKingdom(a.kingdomId);
  const leader = a.leaderId ? w.getPerson(a.leaderId) : null;
  const home = w.getCity(a.homeCityId);
  const units = a.units.map((u) => w.getPerson(u.pid)).filter(Boolean);
  const avgWu = units.length ? Math.round(units.reduce((s, p) => s + p.attr.wu, 0) / units.length) : 0;
  const avgJian = units.length ? Math.round(units.reduce((s, p) => s + p.attr.jian, 0) / units.length) : 0;
  const target = a.targetCityId ? w.getCity(a.targetCityId) : null;
  const reinforceHost = a.objective === 'reinforce' && a.reinforceArmyId ? w.getArmy(a.reinforceArmyId) : null;
  let targetHtml = target ? `${a.objective === 'defend' ? '回防 ' : '进军 '}${link('city', target.id, target.name)}` : '无';
  if (reinforceHost) {
    const hostLeader = reinforceHost.leaderId ? w.getPerson(reinforceHost.leaderId) : null;
    targetHtml = `增援 ${esc(hostLeader?.name || '友军')}`;
  } else if (a.objective === 'reinforce') {
    targetHtml = '增援';
  }
  const battle = a.battleId ? w.battles.find((b) => b.id === a.battleId) : null;
  let battleHtml = '';
  if (battle) {
    const cnt = [0, 0];
    for (const u of battle.units) if (u.state === 'fight' || u.state === 'rout') cnt[u.side] += u.state === 'fight' ? 1 : 0.3;
    const tot = cnt[0] + cnt[1] || 1;
    battleHtml = `<div class="war-card" style="margin-top:12px">
      <div class="war-title-row"><span class="war-name">${esc(battle.sides[0].kingdomName)} vs ${esc(battle.sides[1].kingdomName)}</span><span class="badge badge-danger">交战中</span></div>
      <div class="ratio-bar" style="margin-top:10px"><i style="width:${(cnt[0] / tot) * 100}%;background:${battle.sides[0].color}"></i><i style="width:${(cnt[1] / tot) * 100}%;background:${battle.sides[1].color}"></i></div>
      <div class="war-sides"><div class="war-side"><b>${esc(battle.sides[0].leaderName)}</b><span>${battle.sides[0].kingdomName}</span></div><span class="war-vs">战</span><div class="war-side"><b>${esc(battle.sides[1].leaderName)}</b><span>${battle.sides[1].kingdomName}</span></div></div>
    </div>`;
  }
  const body = `
    <div class="stat-grid cols-4">
      <div class="stat"><div class="stat-value">${a.units.length}</div><div class="stat-label">兵力</div></div>
      <div class="stat"><div class="stat-value">${avgWu}</div><div class="stat-label">平均武力</div></div>
      <div class="stat"><div class="stat-value">${avgJian}</div><div class="stat-label">平均健康</div></div>
      <div class="stat"><div class="stat-value">${ARMY_STATE[a.state] || a.state}</div><div class="stat-label">军态</div></div>
    </div>
    <div class="card card-soft" style="margin-top:10px">
      <div class="kv"><span class="k">所属</span><span class="v">${k ? link('kingdom', k.id, k.name) : '—'}</span></div>
      <div class="kv"><span class="k">${a.kind === 'field' ? '将军' : '主将'}</span><span class="v">${leader ? link('person', leader.id, leader.name) : '无将'}</span></div>
      <div class="kv"><span class="k">驻地</span><span class="v">${home ? link('city', home.id, home.name) : '—'}</span></div>
      <div class="kv"><span class="k">目标</span><span class="v">${targetHtml}</span></div>
      ${a.kind === 'field' ? `<div class="kv"><span class="k">补给</span><span class="v" style="color:${(a.supply ?? 60) <= 10 ? 'var(--c-danger)' : 'var(--c-ink)'}">${Math.round(a.supply ?? 60)} / ${a.maxSupply ?? 60} 日</span></div>` : ''}
      ${a.kind === 'field' && target && target.alive && target.beingCapturedBy === a.kingdomId && (target.captureTicks || 0) > 0 ? `<div class="kv"><span class="k">占领进度</span><span class="v">${Math.round(clamp(target.captureTicks, 0, 100))}%</span></div>` : ''}
    </div>
    ${battleHtml}
    <div class="section">
      <div class="section-title">阵型<span class="aside">${esc(FORMATIONS[a.formation]?.desc || '')}</span></div>
      <div class="chip-row">
        ${FORMATION_IDS.map((id) => `<button class="chip ${a.formation === id ? 'active' : ''}" data-action="set-formation" data-army="${a.id}" data-formation="${id}">${esc(FORMATIONS[id].name)}</button>`).join('')}
      </div>
    </div>
    <div class="section">
      <div class="section-title">指挥</div>
      <div class="god-grid">
        <button class="god-btn" data-action="tool-start" data-tool="commandArmy" data-prefill-kind="army" data-prefill-id="${a.id}">${icon('target')}<span>指定进军目标</span></button>
        ${k && a.kind === 'field' ? `<button class="god-btn" data-action="open" data-kind="kingdom" data-id="${k.id}" data-tab="overview">${icon('crown')}<span>所属国家</span></button>` : ''}
      </div>
      ${a.kind === 'field' && (a.supply ?? 60) <= 0 ? `<div class="hint-line" style="margin-top:10px;background:var(--c-danger-soft);color:var(--c-danger)">${icon('info')}粮草已尽！士卒开始逃散，速返本国城池或领土就粮。</div>` : ''}
      <div class="hint-line" style="margin-top:10px">${icon('info')}军队由个体士兵与主将组成，行军速度受地形与本国道路影响，深入敌境会消耗补给；海外/海上部队无法直接补员，须返回本国领土或由另一支将军带领的增援军汇合补充；以少胜多取决于局部遭遇、士气、侧翼与将才。</div>
    </div>`;
  return sheetFrame({
    titleHtml: `${crest((k?.name || '军').slice(0, 1), k?.color || '#888')}<span>${esc(k?.name || '')}${a.kind === 'garrison' ? '守军' : (leader ? leader.name + '军' : '征军')}</span> <span class="badge ${a.kind === 'garrison' ? '' : 'badge-good'}">${a.kind === 'garrison' ? '守军' : '征军'}</span>`,
    subtitleHtml: `${leader ? (a.kind === 'field' ? '将军 ' : '主将 ') + link('person', leader.id, leader.name) : '主将空缺'}${home ? ' · 驻 ' + link('city', home.id, home.name) : ''}`,
    tabs: [{ id: 'army', name: '军队' }],
    activeTab: 'army',
    bodyHtml: body,
    size: 'normal',
  });
}

// ============================================================
// 战争 / 战役
// ============================================================
function warCardHtml(app, war, showActions = true) {
  const w = app.world;
  const rep = warReport(w, war);
  const typeAsset = getWarTypeAsset(war.type);
  const aColor = w.getKingdom(war.mainAttackerId ?? war.attackers[0])?.color || '#c94f45';
  const dColor = isTotalWar(war) ? '#f3961f' : (w.getKingdom(war.mainDefenderId ?? war.defenders[0])?.color || '#3c82c4');
  const ta = rep.totals.attackers.troops;
  const td = rep.totals.defenders.troops;
  const pa = rep.totals.attackers.pop;
  const pd = rep.totals.defenders.pop;
  const at = ta + td || 1;
  const score = war.score || 0;
  const pct = clamp((score + 150) / 300, 0, 1) * 100;
  const dur = ((war.active ? w.dayIndex : (war.endYear ? war.endYear * 360 + (war.endMonth || 1) * 30 : w.dayIndex)) - (war.startYear * 360 + (war.startMonth || 1) * 30));
  const durMonths = Math.max(0, Math.floor(dur / 30));
  const totalDead = Object.values(war.casualties || {}).reduce((s, n) => s + n, 0);
  const endTag = rep.isSnapshot && rep.endTotals ? ` · 战后余民 ${formatPop(rep.endTotals.attackers.pop)} / ${formatPop(rep.endTotals.defenders.pop)}` : '';
  return `<div class="war-card">
    <div class="war-title-row">
      <span class="war-name">${esc(war.name)}</span>
      <span class="badge ${isTotalWar(war) ? 'badge-gold' : ''}">${esc(typeAsset.label)}</span>
      <span class="badge ${war.active ? 'badge-danger' : ''}">${war.active ? '进行中' : '已结束'}</span>
      ${war.result ? `<span class="badge">${esc(war.result.summary || '')}</span>` : ''}
      <span class="row-aside" style="margin-left:auto">${war.startYear}年 · ${durMonths >= 12 ? `${Math.floor(durMonths / 12)}年${durMonths % 12}月` : `${durMonths}月`}</span>
    </div>
    <div class="war-sides">
      <div class="war-side"><b>${esc(rep.names.attackers || '攻方')}</b><span>${rep.isSnapshot ? '开战' : '攻'} · ${formatPop(pa)}人</span></div>
      <span class="war-vs">⚔</span>
      <div class="war-side"><b>${esc(rep.names.defenders || '守方')}</b><span>${rep.isSnapshot ? '开战' : '守'} · ${formatPop(pd)}人</span></div>
    </div>
    <div class="war-ratio-wrap">
      <span class="war-troop">${rep.isSnapshot ? '开战兵' : '兵'} ${ta}</span>
      <div class="ratio-bar"><i style="width:${(ta / at) * 100}%;background:${aColor}"></i><i style="width:${(td / at) * 100}%;background:${dColor}"></i></div>
      <span class="war-troop">${rep.isSnapshot ? '开战兵' : '兵'} ${td}</span>
    </div>
    <div class="war-score">
      <span class="war-score-label">战局</span>
      <div class="bar"><i style="width:${pct}%;background:linear-gradient(90deg, ${dColor}, ${aColor})"></i></div>
      <span class="row-aside">${score > 0 ? '攻方+' : '守方+'}${Math.abs(Math.round(score))}</span>
    </div>
    ${(war.battles?.length || endTag) ? `<div class="battle-row" style="padding-top:2px"><span class="badge">战役 ${war.battles?.length || 0}</span><span class="battle-sub">阵亡 ${totalDead} 人${endTag}</span></div>` : ''}
    ${war.occupied?.length ? `<div class="battle-row"><span class="badge">占城 ${war.occupied.length}</span><span class="battle-sub">${war.occupied.map((o) => esc(w.getCity(o.cityId)?.name || '')).join('、')}</span></div>` : ''}
    ${showActions ? `<div class="action-row">
      <button class="btn btn-sm btn-primary" data-action="open" data-kind="war" data-id="${war.id}">查看战报</button>
    </div>` : ''}
  </div>`;
}

function renderWarSheet(app, sheet) {
  const w = app.world;
  const war = w.getWar(sheet.id);
  if (!war) return sheetFrame({ titleHtml: '战争', bodyHtml: `<div class="empty">此战已不可考</div>` });
  const battles = (war.battles || []).slice().reverse();
  const occ = war.occupied || [];
  const casualties = Object.entries(war.casualties || {}).filter(([, n]) => n > 0);
  const body = `
    ${warCardHtml(app, war, false)}
    <div class="section">
      <div class="section-title">战役编年<span class="aside">${battles.length} 役</span></div>
      ${battles.length ? `<div class="card card-soft" style="padding:6px 14px">
        ${battles.map((b) => {
          const win = b.winnerSide === 0 ? b.sides[0] : b.sides[1];
          const lose = b.winnerSide === 0 ? b.sides[1] : b.sides[0];
          return `<button class="battle-row" style="width:100%;text-align:left" data-action="open" data-kind="battle" data-id="${b.id}">
            <div class="battle-main"><div class="battle-title">${b.year}年${b.month}月 · ${esc(b.place)}之战</div>
            <div class="battle-sub">${esc(b.sides[0].leaderName)}（${b.sides[0].start}人） vs ${esc(b.sides[1].leaderName)}（${b.sides[1].start}人） · 阵亡 ${b.sides[0].dead}/${b.sides[1].dead}</div></div>
            <span class="badge ${win.kingdomId === war.attackers[0] ? 'badge-danger' : 'badge-info'}">${esc(win.kingdomName)}胜</span>
          </button>`;
        }).join('')}
      </div>` : `<div class="empty">两军尚未交锋</div>`}
    </div>
    ${occ.length ? `<div class="section"><div class="section-title">城池得失</div><div class="card card-soft" style="padding:4px 14px"><div class="row-list">
      ${occ.map((o) => {
        const c = w.getCity(o.cityId);
        return `<button class="row" data-action="open" data-kind="city" data-id="${o.cityId}">
          <span class="dot dot-lg" style="background:${w.getKingdom(c?.kingdomId)?.color || '#888'}"></span>
          <div class="row-main"><div class="row-title">${esc(c?.name || '?')}</div><div class="row-sub">${o.year}年 · 原属${esc(w.getKingdom(o.originalKingdomId)?.name || '?')}</div></div>
          <span class="badge ${o.ceded ? 'badge-gold' : o.returned ? 'badge-good' : ''}">${o.ceded ? '割让' : o.returned ? '归还' : '占领'}</span>
        </button>`;
      }).join('')}
    </div></div></div>` : ''}
    ${casualties.length ? `<div class="section"><div class="section-title">阵亡</div><div class="action-row" style="margin-top:0">${casualties.map(([id, n]) => `<span class="badge badge-danger">${esc(w.getKingdom(Number(id))?.name || '?')} ${n}人</span>`).join('')}</div></div>` : ''}
    ${!war.active && war.result?.winnerId != null && war.result?.loserId != null
      && w.getKingdom(war.result.winnerId)?.alive && w.getKingdom(war.result.loserId)?.alive
      ? `<div class="section"><div class="section-title">战后处置<span class="aside">胜者 ${esc(w.getKingdom(war.result.winnerId)?.name || '')}</span></div>
        ${(() => {
          const forced = war.result.forcedTradeRouteId ? w.routeById?.get?.(war.result.forcedTradeRouteId) : null;
          if (forced && forced.active && forced.unequal) {
            return `<div class="hint-line" style="background:var(--c-gold-soft);color:var(--c-gold-strong)">${icon('gold')}已强开不平等商路：${esc(w.getCity(forced.a)?.name || '')}—${esc(w.getCity(forced.b)?.name || '')}，${esc(w.getKingdom(forced.beneficiaryKingdomId)?.name || '胜者')}独享其利。</div>`;
          }
          return `<div class="god-grid"><button class="god-btn" data-action="war-force-trade" data-war="${war.id}">${icon('gold')}<span>强开商路</span></button></div>`;
        })()}
      </div>` : ''}
    ${war.active ? `<div class="section"><div class="section-title">神盒调停</div><div class="god-grid">
      <button class="god-btn" data-action="war-peace" data-war="${war.id}" data-keep="1">${icon('dove')}<span>神意停战</span></button>
    </div></div>` : ''}`;
  return sheetFrame({
    titleHtml: `<span>${esc(war.name)}</span> ${war.active ? '<span class="badge badge-danger">进行中</span>' : '<span class="badge">已结束</span>'}`,
    subtitleHtml: `${war.startYear}年${war.startMonth}月 · ${war.active ? '至今 ' + w.year : '至 ' + (war.endYear || w.year)}年`,
    tabs: [{ id: 'war', name: '战争' }],
    activeTab: 'war',
    bodyHtml: body,
    size: 'tall',
    locate: war.active ? { kind: 'war', id: war.id } : null,
  });
}

function renderBattleSheet(app, sheet) {
  const w = app.world;
  const rep = (w.history.battles || []).find((b) => b.id === sheet.id);
  if (!rep) {
    const live = w.battles.find((b) => b.id === sheet.id);
    if (!live) return sheetFrame({ titleHtml: '战役', bodyHtml: `<div class="empty">此役已不可考</div>` });
    return sheetFrame({ titleHtml: '战役', bodyHtml: `<div class="empty">战役进行中</div>` });
  }
  const win = rep.winnerSide === 0 ? rep.sides[0] : rep.sides[1];
  const body = `
    <div class="stat-grid">
      <div class="stat"><div class="stat-value">${rep.year}年${rep.month}月</div><div class="stat-label">战役时间</div></div>
      <div class="stat"><div class="stat-value">${esc(rep.place)}</div><div class="stat-label">战场</div></div>
      <div class="stat"><div class="stat-value">${rep.duration}s</div><div class="stat-label">交锋用时</div></div>
    </div>
    <div class="war-card" style="margin-top:12px">
      ${rep.sides.map((s, i) => `
        <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:${i === 0 ? '1px solid var(--c-line)' : 'none'}">
          ${dot(s.color)}
          <div style="flex:1;min-width:0">
            <div class="row-title">${esc(s.kingdomName)} · ${esc(s.leaderName)} ${i === rep.winnerSide ? '<span class="badge badge-good">胜</span>' : '<span class="badge">败</span>'}</div>
            <div class="row-sub">出战 ${s.start} 人 · 阵亡 ${s.dead} 人 · 生还 ${s.start - s.dead} 人</div>
          </div>
        </div>`).join('')}
    </div>
    <div class="hint-line" style="margin-top:12px">${icon('sword')}此役由${esc(win.kingdomName)}获胜。胜负由两军每个人的属性、天赋、将领与阵型局部遭遇共同决定。</div>`;
  return sheetFrame({
    titleHtml: `${esc(rep.place)}之战`,
    subtitleHtml: `${rep.sides[0].kingdomName} vs ${rep.sides[1].kingdomName}`,
    tabs: [{ id: 'battle', name: '战役' }],
    activeTab: 'battle',
    bodyHtml: body,
    size: 'normal',
  });
}

// ============================================================
// 通用选择器
// ============================================================
function renderPickerSheet(app, sheet) {
  const pk = app.picker;
  if (!pk) return sheetFrame({ titleHtml: '选择', bodyHtml: `<div class="empty">无选项</div>` });
  const q = (pk.query || '').trim();
  let items = pk.items || [];
  if (q) items = items.filter((it) => String(it.label).includes(q) || String(it.sub || '').includes(q));
  const body = `
    ${(pk.items || []).length > 7 ? `<div class="search-box" style="margin-bottom:8px">${icon('search')}<input type="search" placeholder="搜索" value="${esc(q)}" data-role="picker-search" /></div>` : ''}
    <div class="row-list card card-soft" style="padding:4px 14px">
      ${items.length ? items.slice(0, 150).map((it) => `
        <button class="picker-row" data-action="pick-option" data-id="${esc(it.id)}">
          ${it.color ? dot(it.color) : ''}
          ${it.initial ? `<span class="avatar avatar-sm" style="background:${esc(it.color || '#7a63b8')}">${esc(it.initial)}</span>` : ''}
          <div class="row-main"><div class="row-title">${esc(it.label)}</div>${it.sub ? `<div class="row-sub">${esc(it.sub)}</div>` : ''}</div>
          <span class="row-chevron">${icon('chevron')}</span>
        </button>`).join('') : `<div class="empty">没有符合条件的目标</div>`}
    </div>`;
  return sheetFrame({
    titleHtml: esc(pk.title || '选择目标'),
    subtitleHtml: pk.prompt || '',
    tabs: [{ id: 'picker', name: '选择' }],
    activeTab: 'picker',
    bodyHtml: body,
    size: 'normal',
    showBack: true,
    showClose: false,
  });
}

function renderPlotSheet(app, sheet) {
  const w = app.world;
  const p = w.plotById?.get(sheet.id) || (w.plots || []).find((x) => x.id === sheet.id);
  if (!p) return sheetFrame({ titleHtml: '谋划', bodyHtml: `<div class="empty">${icon('scroll')}此项谋划已结束或瓦解</div>` });
  const initK = w.getKingdom(p.initiatorKingdomId);
  const targK = p.targetKingdomId != null ? w.getKingdom(p.targetKingdomId) : null;
  const city = w.getCity(p.initiatorCityId);
  const leader = w.getPerson(p.initiatorPersonId);
  const months = plotMonthsLeft(w, p);
  const pct = Math.round(plotProgress(w, p) * 100);
  const targAl = p.targetAllianceId != null ? w.allianceById?.get(p.targetAllianceId) : null;
  const targWar = p.targetWarId != null ? (w.getWar ? w.getWar(p.targetWarId) : null) : null;
  const typeTitle = plotTitle(p.type);
  const typeIcon = plotIconName(p.type);
  const body = `
    <div class="card card-soft">
      <div class="section-title" style="margin-bottom:6px"><span>谋划进展</span><span class="aside">${pct}% · 约 ${months} 月后发动</span></div>
      <div class="bar bar-gold"><i style="width:${pct}%;background:${plotAccentColor(p.type)}"></i></div>
    </div>
    <div class="card card-soft" style="margin-top:10px">
      <div class="kv"><span class="k">类型</span><span class="v">${typeTitle}</span></div>
      <div class="kv"><span class="k">主谋</span><span class="v">${leader ? link('person', leader.id, leader.name) : '未知'}</span></div>
      ${initK ? `<div class="kv"><span class="k">发起国</span><span class="v">${link('kingdom', initK.id, initK.name)}</span></div>` : ''}
      ${city ? `<div class="kv"><span class="k">谋划所在</span><span class="v">${link('city', city.id, city.name)}</span></div>` : ''}
      ${targK ? `<div class="kv"><span class="k">相关之国</span><span class="v">${link('kingdom', targK.id, targK.name)}</span></div>` : ''}
      ${targAl ? `<div class="kv"><span class="k">目标同盟</span><span class="v">${link('alliance', targAl.id, targAl.name)}</span></div>` : ''}
      ${targWar ? `<div class="kv"><span class="k">相关战事</span><span class="v">${link('war', targWar.id, targWar.name)}</span></div>` : ''}
    </div>
    <div class="god-section">
      <div class="section-title">天意干预</div>
      <div class="god-grid">
        <button class="god-btn gold" data-action="plot-intervene" data-plot="${p.id}" data-mode="finish">${icon('sparkle')}<span>推波助澜（立刻发动）</span></button>
        <button class="god-btn danger" data-action="plot-intervene" data-plot="${p.id}" data-mode="cancel">${icon('close')}<span>悄然瓦解（中止密谋）</span></button>
      </div>
    </div>`;
  return sheetFrame({
    titleHtml: `${icon(typeIcon)}<span>${typeTitle}</span> <span class="badge badge-gold">${pct}%</span>`,
    subtitleHtml: `${esc(initK?.name || '')}${targK ? ` → ${esc(targK.name)}` : ''}`,
    bodyHtml: body,
    size: 'normal',
    locate: city ? { kind: 'city', id: city.id } : null,
  });
}

// ============================================================
// 路由
// ============================================================
export function renderSheet(app) {
  const sheet = app.ui.sheet;
  if (!sheet) return '';
  switch (sheet.kind) {
    case 'world': return renderWorldTab(app);
    case 'shiji': return renderShijiTab(app);
    case 'godbox': return renderGodboxTab(app);
    case 'people': return renderPeopleTab(app);
    case 'saves': return renderSavesTab(app);
    case 'kingdom': return renderKingdomSheet(app, sheet);
    case 'city': return renderCitySheet(app, sheet);
    case 'clan': return renderClanSheet(app, sheet);
    case 'alliance': return renderAllianceSheet(app, sheet);
    case 'person': return renderPersonSheet(app, sheet);
    case 'army': return renderArmySheet(app, sheet);
    case 'war': return renderWarSheet(app, sheet);
    case 'battle': return renderBattleSheet(app, sheet);
    case 'plot': return renderPlotSheet(app, sheet);
    case 'picker': return renderPickerSheet(app, sheet);
    default: return '';
  }
}
