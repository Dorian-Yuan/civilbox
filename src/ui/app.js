// 应用控制器：状态、事件委托、画布交互、主循环与视图衔接
import { Renderer } from '../render/renderer.js';
import { APP_VERSION } from '../core/version.js';
import { World } from '../world/world.js';
import { runDay } from '../sim/simulation.js';
import { updateBattles, armyDisplayName } from '../sim/battle.js';
import * as G from '../controls/godbox.js';
import { MAP_SIZES, TEMPLATE_BY_ID } from '../data/map_templates.js';
import { STAGE_DEFS, STAGE_FLOW } from '../data/stages.js';
import { KINGDOM_COLORS } from '../data/colors.js';
import { BUILDING_BY_ID, POLICY_BUILDINGS } from '../data/buildings.js';
import { TECH_BY_ID, isTechAvailable } from '../data/techs.js';
import { FORMATIONS, FORMATION_IDS } from '../sim/formation.js';
import { setResearchTarget } from '../sim/research.js';
import {
  setBuildingPolicy, buildingPolicySummary, autoTargetCount, desiredBuildingCount, upgradeMode, maxAllowedLevel,
} from '../sim/building_ai.js';
import { makePeace } from '../sim/war.js';
import { foundClan, addToClan, getClanMaxMembers } from '../entities/clan.js';
import { personDetail, notables, allKingdoms, allCities, allClans } from '../history/shiji.js';
import {
  listSaves, saveGame, loadGame, deleteSave, saveAutosave, exportWorld, importWorld,
} from '../save/persistence.js';
import {
  renderStart, paintTemplatePreview, renderTopbar, renderNav, renderToolBar, renderSheet, esc,
} from './views.js';
import { icon } from './icons.js';

const DAYS_PER_SEC_BASE = 20;
const SPEEDS = [1, 2, 4, 8];

export class App {
  constructor() {
    this.canvas = document.getElementById('map');
    this.gameUi = document.getElementById('game-ui');
    this.startEl = document.getElementById('start-screen');
    this.modalRoot = document.getElementById('modal-root');
    this.toastEl = document.getElementById('toast');
    this.renderer = new Renderer(this.canvas);
    this.world = null;
    this.screen = 'start';
    this.ui = this._blankUi();
    this.creation = {
      templateId: 'continent',
      sizeId: 'standard',
      seed: String(Math.floor(Math.random() * 900000 + 10000)),
    };
    this.savesList = [];
    this.picker = null;
    this.modal = null;
    this.drag = null;
    this.pinch = null;
    this.pointers = new Map();
    this.accum = 0;
    this.lastFrame = performance.now();
    this.lastAutoSaveDay = 0;
    this.lastSheetRefresh = 0;
    this.sheetDirty = false;
    this.sheetScroll = {};
    this.sheetKey = null;
    this._lastTap = { time: 0, x: 0, y: 0 };
    this._toastTimer = null;
    this.wakeLock = null;
    this.wakeRequested = false;
    try { this.wakeRequested = localStorage.getItem('civilbox_wake') === '1'; } catch (e) { /* ignore */ }
    this._buildTools();
    this._bind();
    this.showStart();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  _blankUi() {
    return {
      tab: null, sheet: null, stack: [], mapMode: 'political', speed: 1, paused: true,
      tool: null, selection: null, pointerWorld: null, creationMode: false,
      worldRank: 'kingdom', shijiTab: 'chronicle', shijiFilter: 'all', shijiRankKind: 'kingdom',
      peopleTab: 'notables', peopleFilter: 'all', peopleQuery: '',
    };
  }

  // ============================================================
  // 事件绑定
  // ============================================================
  _bind() {
    window.addEventListener('resize', () => { this.renderer.resize(); });
    document.addEventListener('click', (e) => this._onClick(e));
    document.addEventListener('input', (e) => this._onInput(e));
    document.addEventListener('change', (e) => this._onChange(e));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.wakeRequested && this.screen === 'game' && !this.wakeLock) {
        this.acquireWakeLock();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.modal) this.modalCancel();
        else if (this.ui.tool) this.cancelTool();
        else if (this.ui.sheet) this.closeSheet();
      }
    });
    this.canvas.addEventListener('pointerdown', (e) => this._onPointerDown(e));
    window.addEventListener('pointermove', (e) => this._onPointerMove(e));
    window.addEventListener('pointerup', (e) => this._onPointerUp(e));
    window.addEventListener('pointercancel', (e) => this._onPointerUp(e));
    this.canvas.addEventListener('wheel', (e) => {
      if (this.screen !== 'game') return;
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const factor = Math.exp(-e.deltaY * 0.0015);
      this.renderer.camera.zoomAt(e.clientX - rect.left, e.clientY - rect.top, this.ui.speed ? factor : factor);
    }, { passive: false });
  }

  // ============================================================
  // 起始界面
  // ============================================================
  showStart() {
    this.screen = 'start';
    this.releaseWakeLock();
    this.startEl.classList.remove('hidden');
    this.gameUi.classList.add('hidden');
    this.startEl.innerHTML = renderStart(this);
    this._paintPreviews();
  }

  _paintPreviews() {
    const canvases = this.startEl.querySelectorAll('.template-preview');
    for (const c of canvases) {
      const id = c.dataset.template;
      paintTemplatePreview(c, id, this.creation.seed).catch(() => {});
    }
  }

  startGenerate() {
    const input = this.startEl.querySelector('#seed-input');
    const seed = (input?.value || this.creation.seed || '1').trim() || '1';
    this.creation.seed = seed;
    const size = MAP_SIZES.find((s) => s.id === this.creation.sizeId) || MAP_SIZES[1];
    const tpl = TEMPLATE_BY_ID[this.creation.templateId] || null;
    this.world = World.create({
      templateId: this.creation.templateId,
      width: size.width,
      height: size.height,
      seed,
      name: `${tpl?.name || '未知'}世界`,
    });
    this.enterGame(true);
  }

  // ============================================================
  // 进入游戏 / 外壳
  // ============================================================
  enterGame(freshCreation = false) {
    this.screen = 'game';
    this.startEl.classList.add('hidden');
    this.gameUi.classList.remove('hidden');
    this.renderer.attach(this.world);
    const prevTab = null;
    this.ui = this._blankUi();
    this.ui.paused = freshCreation;
    this.picker = null;
    this.modal = null;
    this.modalRoot.innerHTML = '';
    this.accum = 0;
    this.drag = null;
    this.pinch = null;
    this.pointers.clear();
    this.sheetScroll = {};
    this.sheetKey = null;
    this.lastAutoSaveDay = this.world.dayIndex;
    this.world.on((type, payload) => {
      if (['month', 'event', 'battleEnd', 'warEnd', 'warStart', 'stage', 'raceLaw', 'recolor', 'policy', 'tech'].includes(type)) this.sheetDirty = true;
      if (type === 'event' && payload && payload.importance >= 2 && !this.ui.creationMode) this.showEventBanner(payload);
    });
    this.gameUi.innerHTML = `
      <div class="topbar" id="topbar"></div>
      <div id="event-banner" class="event-banner" data-action="open-shiji-chronicle"></div>
      <div id="sheet-root"></div>
      <div id="tool-bar-root"></div>
      <div class="version-tag version-bottom">v${APP_VERSION}</div>
      <nav class="bottom-nav" id="bottom-nav"></nav>`;
    this.topbarEl = document.getElementById('topbar');
    this.eventBannerEl = document.getElementById('event-banner');
    this.sheetRoot = document.getElementById('sheet-root');
    this.toolbarRoot = document.getElementById('tool-bar-root');
    this.navEl = document.getElementById('bottom-nav');
    this.navEl.innerHTML = renderNav(this);
    this.sheetKindKey = null;
    if (freshCreation) {
      this.ui.creationMode = true;
      this.gameUi.classList.add('creation-mode');
      this.startTool('spawnPeople', { creation: true });
      this.renderAll();
    } else {
      this.ui.creationMode = false;
      this.ui.paused = false;
      this.gameUi.classList.remove('creation-mode');
      this.renderAll();
    }
    if (this.wakeRequested) this.acquireWakeLock();
  }

  // ------------------------------------------------------------
  // 屏幕常亮（Screen Wake Lock API；iOS 16.4+ Safari/PWA 支持）
  // ------------------------------------------------------------
  _refreshWakeButton() {
    const b = this.topbarEl?.querySelector('.wake-btn');
    if (!b) return;
    b.classList.toggle('active', !!this.wakeRequested);
    b.title = `屏幕常亮：${this.wakeRequested ? '开' : '关'}`;
    b.setAttribute('aria-pressed', this.wakeRequested ? 'true' : 'false');
  }

  async acquireWakeLock() {
    if (!('wakeLock' in navigator)) return false;
    try {
      if (this.wakeLock) return true;
      const sentinel = await navigator.wakeLock.request('screen');
      this.wakeLock = sentinel;
      try {
        sentinel.addEventListener('release', () => {
          if (this.wakeLock === sentinel) {
            this.wakeLock = null;
            this._refreshWakeButton();
          }
        });
      } catch (e) { /* ignore */ }
      this._refreshWakeButton();
      return true;
    } catch (e) {
      this.wakeLock = null;
      this._refreshWakeButton();
      return false;
    }
  }

  releaseWakeLock() {
    if (this.wakeLock) {
      try { this.wakeLock.release(); } catch (e) { /* ignore */ }
      this.wakeLock = null;
    }
    this._refreshWakeButton();
  }

  toggleWakeLock() {
    if (this.wakeRequested) {
      this.wakeRequested = false;
      try { localStorage.setItem('civilbox_wake', '0'); } catch (e) { /* ignore */ }
      this.releaseWakeLock();
      this.toast('屏幕常亮已关闭');
      return;
    }
    if (!('wakeLock' in navigator)) { this.toast('当前浏览器不支持屏幕常亮'); return; }
    this.wakeRequested = true;
    try { localStorage.setItem('civilbox_wake', '1'); } catch (e) { /* ignore */ }
    this.acquireWakeLock().then((ok) => {
      if (ok) {
        this.toast('屏幕常亮已开启');
      } else {
        this.wakeRequested = false;
        try { localStorage.setItem('civilbox_wake', '0'); } catch (e) { /* ignore */ }
        this.toast('屏幕常亮不可用（需 HTTPS 且系统支持）');
        this._refreshWakeButton();
      }
    });
  }

  showEventBanner(e) {
    const el = this.eventBannerEl;
    if (!el) return;
    el.innerHTML = `${icon('book')}<span>${esc(`${e.year}年${e.month}月 · ${e.text}`)}</span>`;
    el.classList.add('show');
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => el.classList.remove('show'), 4200);
  }

  renderAll() {
    if (this.screen !== 'game') return;
    this.topbarEl.innerHTML = renderTopbar(this);
    this.updateNavActive();
    this.renderSheetRoot();
    this.renderToolBar();
  }

  updateNavActive() {
    if (!this.navEl) return;
    const kind = this.ui.sheet?.kind;
    const active = ['world', 'shiji', 'godbox', 'people', 'saves'].includes(kind) ? kind : null;
    for (const el of this.navEl.querySelectorAll('.nav-item')) {
      el.classList.toggle('active', el.dataset.tab === active);
    }
  }

  renderToolBar() {
    if (!this.ui.tool || this.ui.sheet?.kind === 'picker') {
      this.toolbarRoot.innerHTML = '';
      return;
    }
    this.toolbarRoot.innerHTML = renderToolBar(this);
  }

  _sheetKey() {
    const s = this.ui.sheet;
    if (!s) return null;
    if (s.kind === 'picker') return `picker|${this.picker?.title || ''}|${this.picker?.items?.length || 0}`;
    return `${s.kind}|${s.id || ''}|${s.tab || ''}|${this.ui.shijiTab || ''}|${this.ui.worldRank || ''}|${this.ui.shijiRankKind || ''}|${this.ui.peopleTab || ''}|${this.ui.peopleFilter || ''}`;
  }

  renderSheetRoot() {
    const sheet = this.ui.sheet;
    if (!sheet || (this.ui.tool && sheet.kind !== 'picker')) {
      this.sheetRoot.innerHTML = '';
      this.sheetKey = null;
      this.sheetKindKey = null;
      return;
    }
    const key = this._sheetKey();
    const kindKey = `${sheet.kind}|${sheet.id || ''}`;
    const existing = this.sheetRoot.querySelector('.sheet');
    const prevBody = existing?.querySelector('.sheet-body');
    if (prevBody && this.sheetKey) this.sheetScroll[this.sheetKey] = prevBody.scrollTop;
    const saved = prevBody && this.sheetKindKey === kindKey ? prevBody.scrollTop : (this.sheetScroll[key] || 0);
    const html = renderSheet(this);
    // 同一种抽屉（同一实体/页签）只更新头部与内容，不重建 .sheet 容器，避免刷新时反复播放动画造成闪烁
    if (existing && this.sheetKindKey === kindKey) {
      const tmp = document.createElement('div');
      tmp.innerHTML = html;
      const next = tmp.firstElementChild;
      if (next && next.classList.contains('sheet')) {
        if (existing.dataset.size !== next.dataset.size) existing.dataset.size = next.dataset.size || 'normal';
        const oldHead = existing.querySelector('.sheet-head');
        const newHead = next.querySelector('.sheet-head');
        if (oldHead && newHead) oldHead.innerHTML = newHead.innerHTML;
        const oldBody = existing.querySelector('.sheet-body');
        const newBody = next.querySelector('.sheet-body');
        if (oldBody && newBody) {
          oldBody.innerHTML = newBody.innerHTML;
          oldBody.scrollTop = saved;
        }
        this.sheetKey = key;
        this.sheetScroll[key] = saved;
        return;
      }
    }
    this.sheetRoot.innerHTML = html;
    this.sheetKey = key;
    this.sheetKindKey = kindKey;
    const body = this.sheetRoot.querySelector('.sheet-body');
    if (body) body.scrollTop = saved;
  }

  // ============================================================
  // 抽屉导航
  // ============================================================
  openTab(tab) {
    if (this.ui.tool) return;
    if (this.ui.sheet?.kind === tab && this.ui.stack.length === 0) {
      this.ui.sheet = null;
      this.ui.tab = null;
      this.renderAll();
      return;
    }
    this.ui.tab = tab;
    this.ui.stack = [];
    this.ui.sheet = { kind: tab };
    if (tab === 'saves') this.refreshSaves();
    this.renderAll();
  }

  openEntity(kind, id, opts = {}) {
    if (this.ui.tool) return;
    const { replace = false, ...rest } = opts;
    if (replace) this.ui.stack = [];
    else if (this.ui.sheet && this.ui.sheet.kind !== 'picker') this.ui.stack.push({ ...this.ui.sheet });
    this.ui.sheet = { kind, id: Number(id), ...rest };
    this.sheetDirty = false;
    this.renderAll();
  }

  closeSheet() {
    this.ui.stack = [];
    if (this.ui.tab && this.ui.sheet?.kind !== this.ui.tab) {
      this.ui.sheet = { kind: this.ui.tab };
    } else {
      this.ui.sheet = null;
      this.ui.tab = null;
    }
    this.renderAll();
  }

  backSheet() {
    if (this.ui.sheet?.kind === 'picker') {
      this.cancelTool();
      return;
    }
    if (this.ui.stack.length) {
      this.ui.sheet = this.ui.stack.pop();
      this.renderAll();
    } else {
      this.closeSheet();
    }
  }

  // ============================================================
  // 提示 / 弹层
  // ============================================================
  toast(msg) {
    if (!msg) return;
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), 2300);
  }

  openConfirm({ title, text, okLabel = '确定', danger = false, onOk }) {
    this.modal = { type: 'confirm', title, text, okLabel, danger, onOk };
    this.renderModal();
  }

  openPrompt({ title, text = '', value = '', placeholder = '', okLabel = '确定', onOk, onCancel }) {
    this.modal = { type: 'prompt', title, text, value, placeholder, okLabel, onOk, onCancel };
    this.renderModal();
    setTimeout(() => {
      const inp = document.getElementById('modal-input');
      if (inp) { inp.focus(); inp.select?.(); }
    }, 60);
  }

  renderModal() {
    const m = this.modal;
    if (!m) {
      this.modalRoot.innerHTML = '';
      return;
    }
    if (m.type === 'custom') {
      this.modalRoot.innerHTML = `<div class="modal-backdrop" data-action="modal-backdrop">${m.html}</div>`;
      return;
    }
    this.modalRoot.innerHTML = `
      <div class="modal-backdrop" data-action="modal-backdrop">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-title">${m.title}</div>
          ${m.text ? `<div class="modal-text">${m.text}</div>` : ''}
          ${m.type === 'prompt' ? `<input id="modal-input" class="modal-input" type="text" value="${String(m.value ?? '').replace(/"/g, '&quot;')}" placeholder="${m.placeholder || ''}" maxlength="24" />` : ''}
          <div class="modal-actions">
            <button class="btn btn-ghost" data-action="modal-cancel">取消</button>
            <button class="btn ${m.danger ? 'btn-danger' : 'btn-primary'}" data-action="modal-confirm">${m.okLabel || '确定'}</button>
          </div>
        </div>
      </div>`;
  }

  modalConfirm() {
    const m = this.modal;
    if (!m) return;
    if (m.type === 'prompt') {
      const val = document.getElementById('modal-input')?.value ?? '';
      this.modal = null;
      this.renderModal();
      if (m.onOk) m.onOk(val);
    } else {
      this.modal = null;
      this.renderModal();
      if (m.onOk) m.onOk();
    }
  }

  modalCancel() {
    const m = this.modal;
    this.modal = null;
    this.renderModal();
    if (m && m.onCancel) m.onCancel();
  }

  // ============================================================
  // 存档
  // ============================================================
  async refreshSaves() {
    try {
      this.savesList = await listSaves();
    } catch (e) {
      console.warn(e);
      this.savesList = [];
    }
    if (this.ui.sheet?.kind === 'saves') this.renderSheetRoot();
  }

  async openStartSaves() {
    const list = await listSaves().catch(() => []);
    if (!list.length) { this.toast('还没有存档'); return; }
    const cards = list.map((s) => `
      <button class="picker-row" data-action="start-load-save" data-id="${s.id}">
        <span class="avatar avatar-sm" style="background:#2f8f6b">${icon('save', 'ic')}</span>
        <div class="row-main"><div class="row-title">${s.name || '存档'}</div><div class="row-sub">第${s.year || '?'}年 · ${s.kingdoms || 0}国 · ${s.pop || 0}人</div></div>
        <span class="row-chevron">${icon('chevron')}</span>
      </button>`).join('');
    const html = `<div class="modal" style="max-width:400px">
      <div class="modal-title">读取存档</div>
      <div class="row-list" style="margin-top:8px">${cards}</div>
      <div class="modal-actions"><button class="btn btn-ghost btn-block" data-action="modal-cancel">关闭</button></div>
    </div>`;
    this.modal = { type: 'custom', html };
    this.renderModal();
  }

  async loadSlot(id) {
    try {
      const res = await loadGame(id);
      if (!res) { this.toast('读取失败：存档不存在'); return; }
      this.world = res.world;
      this.enterGame(false);
      this.toast('已读取存档');
    } catch (e) {
      console.error(e);
      this.toast('读取失败：存档已损坏');
    }
  }

  async loadSaveWithConfirm(id) {
    if (this.world) {
      this.openConfirm({
        title: '读取存档',
        text: '当前世界的未保存进度将会丢失，确定读取此存档吗？',
        okLabel: '读取',
        onOk: () => this.loadSlot(id),
      });
    } else {
      this.loadSlot(id);
    }
  }

  saveNewPrompt() {
    const def = `${this.world.name} · ${this.world.year}年`;
    this.openPrompt({
      title: '保存世界',
      text: '为这份存档起个名字',
      value: def,
      placeholder: '存档名称',
      okLabel: '存档',
      onOk: async (val) => {
        const name = (val || '').trim() || def;
        const id = `save_${Date.now()}`;
        await saveGame(id, this.world, { name, type: 'manual' });
        this.toast('已存档');
        this.refreshSaves();
      },
    });
  }

  exportCurrent() {
    try {
      const text = exportWorld(this.world);
      this._download(`civilbox-${this.world.name}-${this.world.year}年.json`, text);
      this.toast('已导出存档文件');
    } catch (e) {
      console.error(e);
      this.toast('导出失败');
    }
  }

  async exportSlot(id) {
    try {
      const res = await loadGame(id);
      if (!res) return;
      this._download(`civilbox-${res.meta.name || '存档'}.json`, exportWorld(res.world));
      this.toast('已导出存档文件');
    } catch (e) {
      console.error(e);
      this.toast('导出失败');
    }
  }

  _download(filename, text) {
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  _onImportFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const { world } = importWorld(String(reader.result));
        this.world = world;
        this.enterGame(false);
        this.toast('已导入存档');
      } catch (e) {
        console.error(e);
        this.toast('导入失败：不是有效的存档文件');
      }
    };
    reader.readAsText(file);
  }

  // ============================================================
  // 神盒工具定义
  // ============================================================
  _buildTools() {
    const T = (name, iconName, extra = {}) => ({ name, icon: iconName, ...extra });
    this.TOOLS = {
      spawnPeople: T('撒下人类火种', 'seed', {
        tile: true, tapOnly: true, count: 36,
        hint: '轻点陆地，撒下一支人类迁徙队伍；拖拽可移动地图。人群将择地筑城，建立部落。',
        creationHint: '轻点陆地，撒下人类的火种（可多次撒播）。每一支人群都会择地筑城，建立属于自己的部落。',
      }),
      blessHarvest: T('丰收祝福', 'wheat', { needs: ['city'], prompts: { city: '选择受祝福的城市' } }),
      blessPeace: T('安定民心', 'heart', { needs: ['city'], prompts: { city: '选择安抚民心的城市' } }),
      blessInspiration: T('神启灵感', 'sparkle', { needs: ['kingdom'], prompts: { kingdom: '选择受启发的国家' } }),
      expandCity: T('扩张城市边界', 'brush', { tile: true, brush: true, needs: ['city'], prompts: { city: '选择要扩张的城市' }, hint: '在陆地点击或拖过格子，将其划入所选城市。' }),
      shrinkCity: T('缩减城市边界', 'brush', { tile: true, brush: true, needs: ['city'], prompts: { city: '选择要缩减的城市' }, hint: '点击或拖过所选城市的领土，将其削离。' }),
      colonize: T('定向殖民', 'fork', { tile: true, tapOnly: true, needs: ['city'], prompts: { city: '选择派遣移民的城市' }, hint: '点击一处无主陆地，所选城市将派遣移民前往筑城。' }),
      foundCity: T('神意筑城', 'castle', { tile: true, tapOnly: true, hint: '点击一处无主陆地，让一支先民筑城立邦，另立新部落。' }),
      expandKingdom: T('扩张文明疆域', 'map', { tile: true, brush: true, needs: ['kingdom'], prompts: { kingdom: '选择要扩张疆域的文明' }, hint: '点击或拖过与所选文明相邻的陆地，将其纳入版图。' }),
      shrinkKingdom: T('缩减文明疆域', 'map', { tile: true, brush: true, needs: ['kingdom'], prompts: { kingdom: '选择要缩减疆域的文明' }, hint: '点击或拖过所选文明的领土，将其削离。' }),
      splitCity: T('分割城市', 'split', { needs: ['city'], prompts: { city: '选择要一分为二的城市' } }),
      transferCity: T('移交城市', 'swap', { needs: ['city', 'kingdom'], prompts: { city: '选择要移交的城市', kingdom: '选择接收的国家' } }),
      moveCapital: T('迁都', 'capital', { needs: ['city'], prompts: { city: '选择新的都城' } }),
      assignKing: T('君权神授', 'crown', { needs: ['kingdom', 'person'], prompts: { kingdom: '选择国家', person: '选择新君人选' } }),
      assignLord: T('指派城主', 'userCheck', { needs: ['city', 'person'], prompts: { city: '选择城市', person: '选择城主' } }),
      designateHeir: T('册封王储', 'crown', { needs: ['kingdom', 'person'], prompts: { kingdom: '选择国家', person: '选择王储人选' } }),
      setRoyalClan: T('设立皇族', 'users', { needs: ['kingdom', 'clan'], prompts: { kingdom: '选择国家', clan: '选择法定皇族' } }),
      createClan: T('创建家族', 'users', { needs: ['person'], prompts: { person: '选择开族之人' } }),
      addToClan: T('归宗入族', 'users', { needs: ['clan', 'person'], prompts: { clan: '选择家族', person: '选择加入者' } }),
      setClanSuccessionLaw: T('族长继承法', 'law', { needs: ['clan', 'law'], prompts: { clan: '选择家族', law: '选择族长继承法' } }),
      toggleBloodline: T('血脉遗传', 'users', { needs: ['clan'], prompts: { clan: '选择家族' } }),
      setKingdomSuccessionLaw: T('王位继承法', 'law', { needs: ['kingdom', 'law'], prompts: { kingdom: '选择国家', law: '选择王位继承法' } }),
      instigateRebellion: T('挑唆叛乱', 'fire', { needs: ['city'], prompts: { city: '选择举旗的城市' } }),
      alliance: T('缔结同盟', 'handshake', { needs: ['kingdom', 'kingdom2'], prompts: { kingdom: '选择第一国', kingdom2: '选择第二国' } }),
      sacredAlliance: T('神圣同盟', 'sparkle', { needs: ['kingdom', 'kingdom2'], prompts: { kingdom: '选择第一国', kingdom2: '选择第二国' } }),
      dissolveAlliance: T('解散同盟', 'dove', { needs: ['alliance'], prompts: { alliance: '选择要解散的同盟' } }),
      vassal: T('宗藩绑定', 'flag', { needs: ['kingdom', 'kingdom2'], prompts: { kingdom: '选择宗主国', kingdom2: '选择藩属国' } }),
      releaseVassal: T('解除宗藩', 'flag', { needs: ['vassalKingdom'], prompts: { vassalKingdom: '选择要解除的藩属' } }),
      enfeoff: T('裂土分封', 'crown', { needs: ['city'], prompts: { city: '选择要分封出去的城市（不可为都城）' } }),
      forcePeace: T('和平之约', 'dove', { needs: ['war'], prompts: { war: '选择要终结的战争' } }),
      ceasefire: T('停火之约', 'hourglass', { needs: ['kingdom', 'kingdom2'], prompts: { kingdom: '选择一国', kingdom2: '选择另一国' } }),
      coup: T('宫廷政变', 'swapCrown', { needs: ['kingdom'], prompts: { kingdom: '选择发生政变的国家' } }),
      personalUnion: T('共主联邦', 'ring', { needs: ['kingdom', 'kingdom2'], prompts: { kingdom: '选择主导国（强国）', kingdom2: '选择并入国（弱国）' } }),
      reintegrate: T('迎还王统', 'ring', { needs: ['kingdom', 'kingdom2'], prompts: { kingdom: '选择宗主国', kingdom2: '选择迎还之国' } }),
      commandArmy: T('指挥军队', 'sword', { needs: ['army', 'city'], prompts: { army: '选择军队', city: '选择目标城市（敌城则进军，己城则回防）' } }),
      setArmyFormation: T('军队变阵', 'shield', { needs: ['army', 'formation'], prompts: { army: '选择军队', formation: '选择阵型' } }),
      renameKingdom: T('文明改号', 'edit', { needs: ['kingdom', 'text'], prompts: { kingdom: '选择要改号的国家' }, promptTitle: '输入新的国号', promptPlaceholder: '国号（最多 8 字）' }),
      renameCity: T('城池更名', 'edit', { needs: ['city', 'text'], prompts: { city: '选择要更名的城市' }, promptTitle: '输入新的城名', promptPlaceholder: '城名（最多 8 字）' }),
      renameClan: T('家族改号', 'edit', { needs: ['clan', 'text'], prompts: { clan: '选择要改号的家族' }, promptTitle: '输入新的家族名', promptPlaceholder: '家族名（最多 16 字）' }),
      renamePerson: T('赐名', 'edit', { needs: ['person', 'text'], prompts: { person: '选择要赐名的人物' }, promptTitle: '输入新名字', promptPlaceholder: '例如：赵诚明' }),
      setPersonTitle: T('赐号', 'scroll', { needs: ['person', 'text'], prompts: { person: '选择要赐号的人物' }, promptTitle: '输入尊号 / 头衔', promptPlaceholder: '例如：忠武侯' }),
      setKingdomStage: T('文明升降', 'crown', { needs: ['kingdom', 'stage'], prompts: { kingdom: '选择国家', stage: '选择文明阶段' } }),
      setKingdomColor: T('文明改色', 'globe', { needs: ['kingdom', 'color'], prompts: { kingdom: '选择国家', color: '选择国家颜色' } }),
      pickKingdom: T('文明实体', 'globe', { needs: ['kingdom'], prompts: { kingdom: '选择要查看的文明' } }),
    };
  }

  startTool(toolId, opts = {}) {
    const def = this.TOOLS[toolId];
    if (!def) return;
    let needs = def.needs ? [...def.needs] : [];
    const data = {};
    let prefillSummary = '';
    if (opts.prefillKind && opts.prefillId != null) {
      let kind = opts.prefillKind;
      let id = Number(opts.prefillId);
      if ((toolId === 'blessHarvest' || toolId === 'blessPeace') && kind === 'kingdom') {
        const k = this.world.getKingdom(id);
        if (k?.capitalCityId) { kind = 'city'; id = k.capitalCityId; }
      } else if (toolId === 'blessInspiration' && kind === 'city') {
        const c = this.world.getCity(id);
        if (c) { kind = 'kingdom'; id = c.kingdomId; }
      }
      if (needs.includes(kind)) {
        data[kind] = id;
        needs = needs.filter((x) => x !== kind);
        prefillSummary = this._describeSlot(kind, id);
      }
    }
    const tool = {
      id: toolId, name: def.name, icon: def.icon,
      tile: !!def.tile, tapOnly: !!def.tapOnly, brush: !!def.brush,
      count: def.count || 36, hint: def.hint || '',
      data, needs, prefillSummary, creation: !!opts.creation,
    };
    if (opts.creation) tool.hint = def.creationHint || def.hint;
    // 若没有待选槽位且是直达工具，立即应用
    this.ui.tool = tool;
    this.ui.sheet = null;
    this.ui.stack = [];
    this.picker = null;
    this.advanceTool();
  }

  advanceTool() {
    const tool = this.ui.tool;
    if (!tool) return;
    const def = this.TOOLS[tool.id];
    if (tool.needs.length) {
      const slot = tool.needs[0];
      if (slot === 'text') {
        this.openPrompt({
          title: def.promptTitle || `输入${def.name}所需名称`,
          value: '',
          placeholder: def.promptPlaceholder || '输入内容',
          okLabel: '确定',
          onOk: (val) => {
            if (!this.ui.tool) return;
            const v = (val || '').trim();
            if (!v) { this.advanceTool(); return; }
            this.ui.tool.data.text = v;
            this.ui.tool.needs.shift();
            this.advanceTool();
          },
          onCancel: () => { this.cancelTool(); },
        });
        return;
      }
      const items = this.buildPickerItems(slot, tool);
      if (!items.length) {
        this.toast(this.toolEmptyMessage(slot));
        this.cancelTool();
        return;
      }
      const slotPrompt = (def.prompts && def.prompts[slot]) || this._slotPrompt(slot);
      this.picker = {
        title: slotPrompt,
        prompt: '点击选择目标',
        items,
        query: '',
        onPick: (item) => {
          if (!this.ui.tool) return;
          this.ui.tool.data[slot] = item.id;
          this.ui.tool.prefillSummary = this._describeSlot(slot, item.id);
          this.ui.tool.needs.shift();
          this.picker = null;
          this.ui.sheet = null;
          this.advanceTool();
        },
      };
      this.ui.sheet = { kind: 'picker' };
      this.renderSheetRoot();
      this.renderToolBar();
      return;
    }
    if (def.tile) {
      this.ui.sheet = null;
      this.picker = null;
      this.renderAll();
      return;
    }
    this.applyToolTarget(tool);
  }

  toolEmptyMessage(slot) {
    if (slot === 'war') return '当前没有进行中的战争';
    if (slot === 'alliance') return '当前没有同盟';
    if (slot === 'vassalKingdom') return '当前没有藩属国';
    if (slot === 'army') return '当前没有可指挥的征军';
    if (slot === 'city') return '当前没有可选择的城市';
    if (slot === 'kingdom' || slot === 'kingdom2') return '没有可选择的国家';
    if (slot === 'person') return '没有符合条件的显赫者';
    return '没有可选的目标';
  }

  _slotPrompt(slot) {
    return {
      city: '选择城市', kingdom: '选择国家', kingdom2: '选择第二个国家', person: '选择人物',
      clan: '选择家族', army: '选择军队', war: '选择战争', alliance: '选择同盟', law: '选择法则',
      stage: '选择文明阶段', color: '选择颜色', formation: '选择阵型', vassalKingdom: '选择藩属国',
    }[slot] || '选择目标';
  }

  _describeSlot(slot, id) {
    const w = this.world;
    if (!w) return '';
    if (slot === 'city') { const c = w.getCity(id); return c ? `城市：${c.name}` : ''; }
    if (slot === 'kingdom' || slot === 'kingdom2') { const k = w.getKingdom(id); return k ? `国家：${k.name}` : ''; }
    if (slot === 'person') { const p = w.getPerson(id) || w.archiveById?.get(id); return p ? `人物：${p.name}` : ''; }
    if (slot === 'clan') { const c = w.getClan(id); return c ? `家族：${c.name}` : ''; }
    if (slot === 'army') { const a = w.getArmy(id); return a ? `军队：${armyDisplayName(w, a)}` : ''; }
    if (slot === 'war') { const wa = w.getWar(id); return wa ? `战争：${wa.name}` : ''; }
    if (slot === 'alliance') { const al = w.getAlliance(id); return al ? `同盟：${al.name}` : ''; }
    if (slot === 'law') return '继承法已定';
    if (slot === 'stage') return `阶段：${STAGE_DEFS[id]?.name || id}`;
    if (slot === 'color') return '颜色已定';
    if (slot === 'formation') return `阵型：${FORMATIONS[id]?.name || id}`;
    if (slot === 'vassalKingdom') { const k = w.getKingdom(id); return k ? `藩属：${k.name}` : ''; }
    return '';
  }

  buildPickerItems(slot, tool) {
    const w = this.world;
    const d = tool.data;
    if (slot === 'kingdom' || slot === 'kingdom2') {
      const exclude = new Set();
      if (slot === 'kingdom2' && d.kingdom != null) exclude.add(d.kingdom);
      if (tool.id === 'transferCity' && d.city != null) {
        const c = w.getCity(d.city);
        if (c) exclude.add(c.kingdomId);
      }
      return w.kingdoms.filter((k) => k.alive && !exclude.has(k.id)).map((k) => {
        const ruler = k.rulerId ? w.getPerson(k.rulerId) : null;
        return {
          id: k.id, label: k.name, color: k.color,
          sub: `${STAGE_DEFS[k.stage]?.name || k.stage} · ${ruler ? ruler.name : '无君'} · ${k.cities.length}城`,
        };
      });
    }
    if (slot === 'city') {
      return w.cities.filter((c) => c.alive).map((c) => {
        const k = w.getKingdom(c.kingdomId);
        return { id: c.id, label: `${c.id === k?.capitalCityId ? '★ ' : ''}${c.name}`, color: k?.color || '#888', sub: `${k?.name || ''} · ${c.pop || 0}人` };
      }).sort((a, b) => a.label.localeCompare(b.label));
    }
    if (slot === 'person') {
      let pool;
      if (d.cityId != null) {
        pool = w.people.filter((p) => p.alive && p.cityId === d.cityId && p.age >= 14);
      } else if (d.kingdomId != null && ['assignKing', 'designateHeir'].includes(tool.id)) {
        pool = w.people.filter((p) => p.alive && p.kingdomId === d.kingdomId && p.age >= 14);
      } else {
        pool = w.people.filter((p) => p.alive && p.age >= 14 && (p.notable || p.clanId || ['king', 'lord', 'heir', 'general'].includes(p.role)));
        if (pool.length < 8) pool = w.people.filter((p) => p.alive && p.age >= 16);
      }
      const roleOrder = { king: 0, lord: 1, heir: 2, general: 3, citizen: 4, soldier: 5 };
      pool.sort((a, b) => {
        const na = (a.notable || a.clanId ? 0 : 1) - (b.notable || b.clanId ? 0 : 1);
        if (na) return na;
        const ra = (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9);
        if (ra) return ra;
        return (b.age || 0) - (a.age || 0);
      });
      return pool.slice(0, 120).map((p) => {
        const k = p.kingdomId ? w.getKingdom(p.kingdomId) : null;
        const c = p.cityId ? w.getCity(p.cityId) : null;
        return {
          id: p.id, label: p.name, initial: (p.surname || '人').slice(0, 1), color: k?.color || '#2f8f6b',
          sub: `${p.customTitle || (p.role === 'king' ? '君主' : p.role === 'lord' ? '城主' : p.role === 'heir' ? '王储' : p.role === 'general' ? '将军' : p.clanId ? '家族成员' : '显赫者')} · ${c?.name || ''} · ${p.age}岁`,
        };
      });
    }
    if (slot === 'clan') {
      return w.clans.filter((c) => c.alive).map((c) => {
        const chief = c.chiefId ? w.getPerson(c.chiefId) : null;
        return { id: c.id, label: c.name, initial: (c.surname || '族').slice(0, 1), color: c.royal ? '#c9973c' : '#7a63b8', sub: `${chief ? '族长 ' + chief.name + ' · ' : ''}${c.members.length}人${c.royal ? ' · 皇族' : ''}` };
      });
    }
    if (slot === 'army') {
      return w.armies.filter((a) => a.alive && a.kind === 'field').map((a) => ({
        id: a.id, label: armyDisplayName(w, a),
        sub: `${a.units.length}人 · ${a.state === 'marching' ? '行军' : a.state === 'fighting' ? '交战' : a.state === 'sieging' ? '围城' : '待命'}`,
      }));
    }
    if (slot === 'war') {
      return w.wars.filter((x) => x.active).map((wa) => ({
        id: wa.id, label: wa.name, sub: `${wa.attackers.map((id) => w.getKingdom(id)?.name).join('、')} vs ${wa.defenders.map((id) => w.getKingdom(id)?.name).join('、')}`,
      }));
    }
    if (slot === 'alliance') {
      return w.alliances.filter((a) => a.active).map((a) => ({
        id: a.id, label: a.name, sub: a.members.map((id) => w.getKingdom(id)?.name).filter(Boolean).join(' · '),
      }));
    }
    if (slot === 'vassalKingdom') {
      return Object.entries(w.vassals || {}).filter(([vid]) => w.getKingdom(Number(vid))?.alive)
        .map(([vid, v]) => ({ id: Number(vid), label: w.getKingdom(Number(vid))?.name || '?', sub: `宗主 ${w.getKingdom(v.suzerainId)?.name || ''}` }));
    }
    if (slot === 'law') {
      const laws = tool.id === 'setClanSuccessionLaw'
        ? [['eldest', '长者为尊', '年长且德高者继任'], ['wise', '智囊宗师', '智谋政务出众者继任'], ['brave', '勇武首领', '武力与胆魄最盛者继任'], ['able', '贤能推举', '综合才干最高者继任']]
        : [['eldest', '嫡长继承', '长子优先，余子次之'], ['able', '贤能推举', '才干最出众者继位'], ['elective', '诸侯推举', '由诸城主推举']];
      return laws.map(([id, label, sub]) => ({ id, label, sub }));
    }
    if (slot === 'stage') {
      return STAGE_FLOW.map((id) => ({ id, label: STAGE_DEFS[id].name, sub: `${STAGE_DEFS[id].rulerTitle} · 建筑上限 Lv.${STAGE_DEFS[id].maxBuildingLevel}` }));
    }
    if (slot === 'color') {
      return KINGDOM_COLORS.map((c) => ({ id: c.hex, label: c.name, sub: c.hex, color: c.hex }));
    }
    if (slot === 'formation') {
      return FORMATION_IDS.map((id) => ({ id, label: FORMATIONS[id].name, sub: FORMATIONS[id].desc }));
    }
    return [];
  }

  _paintTileFromEvent(tile) {
    const tool = this.ui.tool;
    if (!tool || !tool.tile) return;
    if (tile < 0) return;
    this.applyTileTool(tool, tile);
  }

  applyTileTool(tool, tile) {
    const w = this.world;
    switch (tool.id) {
      case 'spawnPeople': {
        const band = G.godSpawnPeople(w, tile, tool.count);
        return !!band;
      }
      case 'expandCity': {
        const city = w.getCity(tool.data.city);
        return city ? G.godExpandCityTile(w, city, tile) : false;
      }
      case 'shrinkCity': {
        const city = w.getCity(tool.data.city);
        return city ? G.godShrinkCityTile(w, city, tile) : false;
      }
      case 'colonize': {
        const city = w.getCity(tool.data.city);
        const res = city ? G.godColonize(w, city, tile) : null;
        if (res) { this.toast(`${res.name} 已筑成`); this.endTool(true); return true; }
        return false;
      }
      case 'foundCity': {
        const res = G.godFoundCity(w, tile, null);
        if (res) { this.toast(`${res.city.name} 已筑成，${res.kingdom.name}始立`); this.endTool(true); return true; }
        return false;
      }
      case 'expandKingdom': {
        const k = w.getKingdom(tool.data.kingdom);
        return k ? G.godExpandKingdomTile(w, k, tile) : false;
      }
      case 'shrinkKingdom': {
        const k = w.getKingdom(tool.data.kingdom);
        return k ? G.godShrinkKingdomTile(w, k, tile) : false;
      }
      default:
        return false;
    }
  }

  applyToolTarget(tool) {
    const w = this.world;
    const d = tool.data;
    let msg = '';
    let ok = true;
    try {
      switch (tool.id) {
        case 'blessHarvest': {
          const city = w.getCity(d.city);
          ok = city ? G.godBlessHarvest(w, city) : false;
          if (ok) msg = `${city.name} 蒙受丰年之祝`;
          break;
        }
        case 'blessPeace': {
          const city = w.getCity(d.city);
          ok = city ? G.godBlessPeace(w, city) : false;
          if (ok) msg = `${city.name} 民心乃安`;
          break;
        }
        case 'blessInspiration': {
          const k = w.getKingdom(d.kingdom);
          ok = k ? G.godBlessInspiration(w, k) : false;
          if (ok) msg = `${k.name} 学者忽有所悟`;
          break;
        }
        case 'splitCity': {
          const city = w.getCity(d.city);
          const nc = city ? G.godSplitCity(w, city) : null;
          ok = !!nc;
          msg = ok ? `一城为二，新城名 ${nc.name}` : '此城太小，无法分割';
          break;
        }
        case 'transferCity': {
          const city = w.getCity(d.city);
          const k = w.getKingdom(d.kingdom);
          ok = city && k ? G.godTransferCity(w, city, k.id) : false;
          msg = ok ? `${city.name} 已移交 ${k.name}` : '移交失败';
          break;
        }
        case 'moveCapital': {
          const city = w.getCity(d.city);
          const k = city ? w.getKingdom(city.kingdomId) : null;
          ok = city && k ? G.godMoveCapital(w, k, city) : false;
          msg = ok ? `${k.name} 迁都于 ${city.name}` : '迁都失败';
          break;
        }
        case 'assignKing': {
          const k = w.getKingdom(d.kingdom);
          const p = w.getPerson(d.person);
          ok = k && p ? G.godAssignKing(w, k, p) : false;
          msg = ok ? `${p.name} 受命为 ${k.name} 君主` : '指派失败';
          break;
        }
        case 'assignLord': {
          const c = w.getCity(d.city);
          const p = w.getPerson(d.person);
          ok = c && p ? G.godAssignLord(w, c, p) : false;
          msg = ok ? `${p.name} 受命执掌 ${c.name}` : '指派失败';
          break;
        }
        case 'designateHeir': {
          const k = w.getKingdom(d.kingdom);
          const p = w.getPerson(d.person);
          ok = k && p ? G.godDesignateHeir(w, k, p, false) : false;
          msg = ok ? `${p.name} 被册为 ${k.name} 储君` : '册封失败';
          break;
        }
        case 'setRoyalClan': {
          const k = w.getKingdom(d.kingdom);
          const cl = w.getClan(d.clan);
          ok = k && cl ? G.godSetRoyalClan(w, k, cl) : false;
          msg = ok ? `${cl.name} 成为 ${k.name} 皇族` : '设立失败';
          break;
        }
        case 'createClan': {
          const p = w.getPerson(d.person);
          const cl = p ? G.godCreateClan(w, p, w.getCity(p.cityId)) : null;
          ok = !!cl;
          msg = ok ? `${cl.name} 就此立族` : '开族失败';
          break;
        }
        case 'addToClan': {
          const cl = w.getClan(d.clan);
          const p = w.getPerson(d.person);
          ok = cl && p ? G.godAddToClan(w, cl, p) : false;
          msg = ok ? `${p.name} 归入 ${cl.name}` : (cl && cl.members.length >= getClanMaxMembers(cl) ? `${cl.name}已满（上限${getClanMaxMembers(cl)}人）` : '入族失败');
          break;
        }
        case 'setClanSuccessionLaw': {
          const cl = w.getClan(d.clan);
          ok = cl ? G.godSetClanSuccessionLaw(w, cl, d.law) : false;
          msg = ok ? '族长继承法已改定' : '改定失败';
          break;
        }
        case 'toggleBloodline': {
          const cl = w.getClan(d.clan);
          ok = cl ? G.godSetBloodline(w, cl, !cl.bloodline) : false;
          msg = ok ? `${cl.name} 血脉遗传已${cl.bloodline ? '开启' : '关闭'}` : '操作失败';
          break;
        }
        case 'setKingdomSuccessionLaw': {
          const k = w.getKingdom(d.kingdom);
          ok = k ? G.godSetKingdomSuccessionLaw(w, k, d.law) : false;
          msg = ok ? '王位继承法已改定' : '改定失败';
          break;
        }
        case 'instigateRebellion': {
          const c = w.getCity(d.city);
          const res = c ? G.godInstigateRebellion(w, c) : null;
          ok = !!res;
          msg = ok ? `${c.name} 举旗自立，${res.kingdom.name}立` : '此城无法独立（或已是都城/仅此一城）';
          break;
        }
        case 'alliance':
        case 'sacredAlliance': {
          const sacred = tool.id === 'sacredAlliance';
          const res = G.godAlliance(w, d.kingdom, d.kingdom2, sacred);
          ok = !!res;
          msg = ok ? `${sacred ? '神圣同盟' : '同盟'}「${res.name}」既成` : '缔盟失败';
          break;
        }
        case 'dissolveAlliance': {
          const al = w.getAlliance(d.alliance);
          if (al) { G.godDissolveAlliance(w, al); msg = `「${al.name}」已解散`; } else ok = false;
          break;
        }
        case 'vassal': {
          ok = G.godSetVassal(w, d.kingdom2, d.kingdom);
          msg = ok ? '宗藩之盟已立' : '绑定失败';
          break;
        }
        case 'releaseVassal': {
          ok = G.godReleaseVassal(w, d.vassalKingdom);
          msg = ok ? '藩属已脱藩' : '操作失败';
          break;
        }
        case 'enfeoff': {
          const city = w.getCity(d.city);
          const k = city ? w.getKingdom(city.kingdomId) : null;
          const nk = city && k ? G.godEnfeoff(w, k, city) : null;
          ok = !!nk;
          msg = ok ? `${city.name} 分封为 ${nk.name}，称藩于 ${k.name}` : '分封失败（都城或仅有一城不可分封）';
          break;
        }
        case 'forcePeace': {
          const war = w.getWar(d.war);
          ok = war ? G.godForcePeace(w, war, true) : false;
          msg = ok ? '战事已息，战胜者保有所占' : '操作失败';
          break;
        }
        case 'ceasefire': {
          ok = G.godCeasefire(w, d.kingdom, d.kingdom2, 5);
          msg = ok ? '停火五年之约已定' : '操作失败';
          break;
        }
        case 'coup': {
          const k = w.getKingdom(d.kingdom);
          const res = k ? G.godCoup(w, k) : null;
          ok = !!res;
          msg = ok ? `宫廷政变！${res.kingdom.name} 另立` : '政变失败（都城无城主或仅有一城）';
          break;
        }
        case 'personalUnion':
        case 'reintegrate': {
          const reintegrate = tool.id === 'reintegrate';
          ok = G.godPersonalUnion(w, d.kingdom, d.kingdom2, reintegrate);
          msg = ok ? (reintegrate ? '王统已合，两国为一' : '共主联邦既成') : '合并失败（需同宗或无效目标）';
          break;
        }
        case 'commandArmy': {
          const army = w.getArmy(d.army);
          ok = army ? G.godCommandArmy(w, army, d.city) : false;
          msg = ok ? '军令已下' : '军令无法送达（路径不通或目标无效）';
          break;
        }
        case 'setArmyFormation': {
          const army = w.getArmy(d.army);
          ok = army ? G.godSetArmyFormation(w, army, d.formation) : false;
          msg = ok ? `改为「${FORMATIONS[d.formation]?.name}」` : '变阵失败';
          break;
        }
        case 'renameKingdom': {
          const k = w.getKingdom(d.kingdom);
          ok = k ? G.godRenameKingdom(w, k, d.text) : false;
          msg = ok ? `国号已改为 ${d.text}` : '更名失败：重名或字数过长';
          break;
        }
        case 'renameCity': {
          const c = w.getCity(d.city);
          ok = c ? G.godRenameCity(w, c, d.text) : false;
          msg = ok ? `城名已改为 ${d.text}` : '更名失败：重名或字数过长';
          break;
        }
        case 'renameClan': {
          const cl = w.getClan(d.clan);
          ok = cl ? G.godRenameClan(w, cl, d.text) : false;
          msg = ok ? `家族改称 ${d.text}` : '改号失败';
          break;
        }
        case 'renamePerson': {
          const p = w.getPerson(d.person);
          ok = p ? G.godRenamePerson(w, p, d.text) : false;
          msg = ok ? `赐名「${d.text}」` : '赐名失败';
          break;
        }
        case 'setPersonTitle': {
          const p = w.getPerson(d.person);
          ok = p ? G.godSetPersonTitle(w, p, d.text) : false;
          msg = ok ? `赐号「${d.text}」` : '赐号失败';
          break;
        }
        case 'setKingdomStage': {
          const k = w.getKingdom(d.kingdom);
          ok = k ? G.godSetKingdomStage(w, k, d.stage) : false;
          msg = ok ? `${k.name} 变为${STAGE_DEFS[d.stage].name}` : '调整失败';
          break;
        }
        case 'setKingdomColor': {
          const k = w.getKingdom(d.kingdom);
          ok = k ? G.godSetKingdomColor(w, k, d.color) : false;
          msg = ok ? '国色已改' : '改色失败';
          break;
        }
        case 'pickKingdom': {
          this.ui.tool = null;
          this.endTool(false);
          this.openEntity('kingdom', d.kingdom, { tab: 'godbox' });
          return;
        }
        default:
          ok = false;
      }
    } catch (e) {
      console.error('[tool apply]', e);
      ok = false;
      msg = '操作失败';
    }
    if (!ok && !msg) msg = '操作未成功';
    this.endTool(true);
    if (msg) this.toast(msg);
  }

  endTool(reopen = true) {
    this.ui.tool = null;
    this.picker = null;
    this.modal = null;
    this.modalRoot.innerHTML = '';
    this.ui.sheet = null;
    this.ui.stack = [];
    if (this.ui.creationMode && reopen) {
      // 离开创世态时，若尚未开始演化则重新显示创世工具
      if (!this.world || !this.world.kingdoms.some((k) => k.alive)) {
        this.ui.tool = null;
        this.renderAll();
        return;
      }
      this.ui.creationMode = false;
      this.gameUi.classList.remove('creation-mode');
    }
    if (reopen && this.ui.tab) this.ui.sheet = { kind: this.ui.tab };
    this.renderAll();
  }

  cancelTool() {
    if (this.ui.tool?.creation) {
      // 创世工具不允许取消；留在创世态
      this.advanceTool();
      return;
    }
    this.endTool(true);
  }

  toolHint(tool) {
    return tool?.hint || '';
  }

  startEvolution() {
    if (!this.world || this.world.dayIndex > 0) return;
    const hasBand = this.world.bands.length > 0;
    if (!hasBand) { this.toast('请先在陆地上撒下至少一支人群'); return; }
    this.ui.creationMode = false;
    this.gameUi.classList.remove('creation-mode');
    this.ui.tool = null;
    this.ui.paused = false;
    this.lastAutoSaveDay = this.world.dayIndex;
    this.renderAll();
    this.toast('文明之火已燃，岁月开始流转');
  }

  // ============================================================
  // 输入事件
  // ============================================================
  _onClick(e) {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    const ds = el.dataset;
    if (action === 'modal-backdrop') {
      if (e.target === el) this.modalCancel();
      return;
    }
    this.handleAction(action, ds, el, e);
  }

  handleAction(action, ds, el, e) {
    const w = this.world;
    switch (action) {
      // —— 起始页 ——
      case 'start-template':
        this.creation.templateId = ds.id;
        this.startEl.innerHTML = renderStart(this);
        this._paintPreviews();
        break;
      case 'start-size':
        this.creation.sizeId = ds.id;
        this.startEl.innerHTML = renderStart(this);
        this._paintPreviews();
        break;
      case 'start-random-seed':
        this.creation.seed = String(Math.floor(Math.random() * 900000 + 10000));
        this.startEl.innerHTML = renderStart(this);
        this._paintPreviews();
        break;
      case 'start-generate':
        this.startGenerate();
        break;
      case 'start-open-saves':
        this.openStartSaves();
        break;
      case 'start-load-save':
        this.modal = null;
        this.renderModal();
        this.loadSlot(ds.id);
        break;

      // —— 顶栏/导航 ——
      case 'open-tab':
        this.openTab(ds.tab);
        break;
      case 'toggle-wake':
        this.toggleWakeLock();
        break;
      case 'map-mode':
        this.ui.mapMode = ds.mode;
        this.topbarEl.innerHTML = renderTopbar(this);
        break;
      case 'speed-set':
        this.ui.speed = Number(ds.speed) || 1;
        this.ui.paused = false;
        this.topbarEl.innerHTML = renderTopbar(this);
        break;
      case 'toggle-pause':
        this.ui.paused = !this.ui.paused;
        this.topbarEl.innerHTML = renderTopbar(this);
        break;

      // —— 抽屉 ——
      case 'sheet-close':
        this.closeSheet();
        break;
      case 'sheet-back':
        this.backSheet();
        break;
      case 'sheet-tab': {
        if (!this.ui.sheet) break;
        if (this.ui.sheet.kind === 'shiji') {
          this.ui.shijiTab = ds.tab;
        } else {
          this.ui.sheet = { ...this.ui.sheet, tab: ds.tab };
        }
        this.renderSheetRoot();
        break;
      }
      case 'open': {
        const kind = ds.kind;
        const id = Number(ds.id);
        if (!w) break;
        if (kind === 'battle') {
          const report = (w.history.battles || []).find((b) => b.id === id);
          if (report) { this.openEntity('battle', id); break; }
          const live = w.battles.find((b) => b.id === id);
          if (live) { this.openEntity('war', this._warIdForLiveBattle(live)); break; }
          this.toast('此役已不可考');
          break;
        }
        const opts = {};
        if (ds.tab) opts.tab = ds.tab;
        this.openEntity(kind, id, opts);
        break;
      }
      case 'world-rank':
        this.ui.worldRank = ds.kind;
        this.renderSheetRoot();
        break;
      case 'shiji-filter':
        this.ui.shijiFilter = ds.filter;
        this.renderSheetRoot();
        break;
      case 'shiji-rank':
        this.ui.shijiRankKind = ds.kind;
        this.renderSheetRoot();
        break;
      case 'people-tab':
        this.ui.peopleTab = ds.tab;
        this.ui.peopleQuery = '';
        this.renderSheetRoot();
        break;
      case 'people-filter':
        this.ui.peopleFilter = ds.filter;
        this.renderSheetRoot();
        break;

      // —— 奇观/研究/营建 ——
      case 'set-research': {
        const k = w.getKingdom(Number(ds.kingdom));
        if (!k) break;
        const tech = TECH_BY_ID[ds.tech];
        if (!tech) break;
        const ok = setResearchTarget(w, k, tech.id);
        this.toast(ok ? `已定「${tech.name}」为当前研究` : '无法研究此科技');
        this.renderSheetRoot();
        break;
      }
      case 'policy-step': {
        const city = w.getCity(Number(ds.city));
        if (!city) break;
        const k = w.getKingdom(city.kingdomId);
        const type = ds.type;
        const cur = city.policy?.[type]?.target != null ? city.policy[type].target : (k ? autoTargetCount(w, city, k, type) : 0);
        const next = Math.max(0, Math.min(60, cur + Number(ds.dir)));
        setBuildingPolicy(w, city, type, { target: next });
        this.renderSheetRoot();
        break;
      }
      case 'policy-auto': {
        const city = w.getCity(Number(ds.city));
        if (!city) break;
        setBuildingPolicy(w, city, ds.type, { target: null });
        this.renderSheetRoot();
        break;
      }
      case 'policy-upgrade': {
        const city = w.getCity(Number(ds.city));
        if (!city) break;
        setBuildingPolicy(w, city, ds.type, { upgrade: ds.mode });
        this.renderSheetRoot();
        break;
      }

      // —— 神盒工具 ——
      case 'tool-start':
        this.startTool(ds.tool, { prefillKind: ds.prefillKind, prefillId: ds.prefillId });
        break;
      case 'tool-count': {
        if (!this.ui.tool) break;
        this.ui.tool.count = Number(ds.count) || 36;
        this.renderToolBar();
        break;
      }
      case 'tool-cancel':
        this.cancelTool();
        break;
      case 'tool-done':
        this.endTool(true);
        break;
      case 'start-evolution':
        this.startEvolution();
        break;
      case 'open-shiji-chronicle':
        if (this.eventBannerEl) this.eventBannerEl.classList.remove('show');
        this.ui.shijiTab = 'chronicle';
        this.ui.tab = 'shiji';
        this.ui.sheet = { kind: 'shiji' };
        this.ui.stack = [];
        this.renderAll();
        break;
      case 'pick-option': {
        if (!this.picker) break;
        const item = this.picker.items.find((it) => String(it.id) === String(ds.id));
        if (item && this.picker.onPick) this.picker.onPick(item);
        break;
      }
      case 'race-reset':
        G.godResetRaceLaws(w);
        this.toast('人类种族法则已恢复默认');
        this.renderSheetRoot();
        break;
      case 'toggle-bloodline': {
        const cl = w.getClan(Number(ds.clan));
        if (!cl) break;
        G.godSetBloodline(w, cl, !cl.bloodline);
        this.toast(`血脉遗传已${cl.bloodline ? '开启' : '关闭'}`);
        this.renderSheetRoot();
        break;
      }
      case 'create-clan': {
        const p = w.getPerson(Number(ds.person));
        if (!p) break;
        const cl = G.godCreateClan(w, p, w.getCity(p.cityId));
        this.toast(cl ? `${cl.name} 就此立族` : '开族失败');
        this.renderSheetRoot();
        break;
      }
      case 'war-peace': {
        const war = w.getWar(Number(ds.war));
        if (!war) break;
        makePeace(w, war, { keepOccupied: ds.keep === '1' });
        this.toast('战事已息');
        this.renderSheetRoot();
        break;
      }
      case 'set-formation': {
        const army = w.getArmy(Number(ds.army));
        if (!army) break;
        G.godSetArmyFormation(w, army, ds.formation);
        this.renderSheetRoot();
        break;
      }

      // —— 存档 ——
      case 'save-new':
        this.saveNewPrompt();
        break;
      case 'export-save':
        this.exportCurrent();
        break;
      case 'import-save': {
        const input = document.getElementById('import-file');
        if (input) input.click();
        break;
      }
      case 'load-save':
        this.loadSaveWithConfirm(ds.id);
        break;
      case 'delete-save':
        this.openConfirm({
          title: '删除存档',
          text: '删除后无法恢复，确定要删除这个存档吗？',
          okLabel: '删除',
          danger: true,
          onOk: async () => {
            await deleteSave(ds.id);
            this.toast('已删除存档');
            this.refreshSaves();
          },
        });
        break;
      case 'export-slot':
        this.exportSlot(ds.id);
        break;
      case 'toggle-autosave':
        w.settings.autosave = w.settings?.autosave === false ? true : false;
        this.toast(`自动存档已${w.settings.autosave ? '开启' : '关闭'}`);
        this.renderSheetRoot();
        break;

      // —— 弹层 ——
      case 'modal-confirm':
        this.modalConfirm();
        break;
      case 'modal-cancel':
        this.modalCancel();
        break;
      default:
        break;
    }
  }

  _warIdForLiveBattle(battle) {
    const w = this.world;
    const ka = w.getKingdom(battle.sides[0].kingdomId);
    const kb = w.getKingdom(battle.sides[1].kingdomId);
    for (const war of w.wars) {
      if (!war.active) continue;
      if (ka && kb) {
        const aIn = war.attackers.includes(ka.id) || war.defenders.includes(ka.id);
        const bIn = war.attackers.includes(kb.id) || war.defenders.includes(kb.id);
        if (aIn && bIn) return war.id;
      }
    }
    const any = w.wars.find((x) => x.active);
    return any ? any.id : 0;
  }

  _onInput(e) {
    const t = e.target;
    if (!t || !t.dataset) return;
    if (t.dataset.role === 'seed') {
      this.creation.seed = t.value;
      return;
    }
    if (t.dataset.law) {
      const key = t.dataset.law;
      const val = Number(t.value);
      G.godSetRaceLaw(this.world, key, val);
      const lab = document.getElementById(`law-val-${key}`);
      if (lab) lab.textContent = val.toFixed(val % 1 === 0 ? 1 : 2);
      return;
    }
    if (t.dataset.role === 'people-search') {
      this.ui.peopleQuery = t.value;
      this._filterRows(this.sheetRoot, t.value, '.row-list .row');
      return;
    }
    if (t.dataset.role === 'picker-search') {
      if (this.picker) this.picker.query = t.value;
      this._filterRows(this.sheetRoot, t.value, '.picker-row');
      return;
    }
  }

  _onChange(e) {
    const t = e.target;
    if (!t || !t.dataset) return;
    if (t.id === 'import-file') {
      const f = t.files && t.files[0];
      if (f) this._onImportFile(f);
      t.value = '';
    }
  }

  _filterRows(root, query, selector) {
    const q = (query || '').trim().toLowerCase();
    const rows = root.querySelectorAll(selector);
    for (const r of rows) {
      const txt = (r.textContent || '').toLowerCase();
      r.style.display = !q || txt.includes(q) ? '' : 'none';
    }
  }

  // ============================================================
  // 画布交互
  // ============================================================
  _canvasPos(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  _tileAtWorld(wpos) {
    const w = this.world;
    if (!w) return -1;
    const tx = Math.floor(wpos.x);
    const ty = Math.floor(wpos.y);
    if (tx < 0 || ty < 0 || tx >= w.width || ty >= w.height) return -1;
    return ty * w.width + tx;
  }

  _onPointerDown(e) {
    if (this.screen !== 'game') return;
    try { this.canvas.setPointerCapture?.(e.pointerId); } catch (err) { /* ignore */ }
    const pos = this._canvasPos(e);
    const pt = { x: pos.x, y: pos.y, sx: pos.x, sy: pos.y, moved: false, type: e.pointerType };
    this.pointers.set(e.pointerId, pt);
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      this.drag = null;
      e.preventDefault();
      return;
    }
    if (this.pointers.size === 1) {
      const tool = this.ui.tool;
      if (tool && tool.tile && !tool.tapOnly) {
        const wpos = this.renderer.camera.screenToWorld(pos.x, pos.y);
        this.ui.pointerWorld = wpos;
        this.drag = { mode: 'paint', pointerId: e.pointerId, lastTile: -1 };
        const tile = this._tileAtWorld(wpos);
        if (tile >= 0) {
          this.drag.lastTile = tile;
          this._paintTileFromEvent(tile);
        }
      } else {
        this.drag = { mode: 'pan', pointerId: e.pointerId, moved: false };
      }
      if (e.pointerType === 'mouse') this.ui.pointerWorld = this.renderer.camera.screenToWorld(pos.x, pos.y);
    }
  }

  _onPointerMove(e) {
    if (this.screen !== 'game') return;
    const pos = this._canvasPos(e);
    if (!this.pointers.has(e.pointerId)) {
      if (e.pointerType === 'mouse' && !this.pointers.size) {
        this.ui.pointerWorld = this.renderer.camera.screenToWorld(pos.x, pos.y);
      }
      return;
    }
    const pt = this.pointers.get(e.pointerId);
    const dx = pos.x - pt.x;
    const dy = pos.y - pt.y;
    pt.x = pos.x;
    pt.y = pos.y;
    if (Math.hypot(pos.x - pt.sx, pos.y - pt.sy) > 8) pt.moved = true;

    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      if (this.pinch) {
        const factor = dist / Math.max(1, this.pinch.dist);
        if (Math.abs(factor - 1) > 0.002) this.renderer.camera.zoomAt(cx, cy, factor);
        this.renderer.camera.panPixels(cx - this.pinch.cx, cy - this.pinch.cy);
      }
      this.pinch = { dist, cx, cy };
      e.preventDefault();
      return;
    }

    const d = this.drag;
    if (!d || d.pointerId !== e.pointerId) return;
    if (d.mode === 'pan') {
      if (pt.moved) {
        this.renderer.camera.panPixels(dx, dy);
        d.moved = true;
        this.ui.pointerWorld = null;
      }
    } else if (d.mode === 'paint') {
      const wpos = this.renderer.camera.screenToWorld(pos.x, pos.y);
      this.ui.pointerWorld = wpos;
      const tile = this._tileAtWorld(wpos);
      if (tile >= 0 && tile !== d.lastTile) {
        d.lastTile = tile;
        this._paintTileFromEvent(tile);
      }
    }
  }

  _onPointerUp(e) {
    if (this.screen !== 'game') return;
    const pt = this.pointers.get(e.pointerId);
    if (!pt) return;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 1) {
      // 双指变单指：重置拖动，避免视角跳变
      const [id, p] = [...this.pointers.entries()][0];
      this.pinch = null;
      this.drag = { mode: 'pan', pointerId: id, moved: true };
      return;
    }
    if (this.pointers.size === 0) {
      const d = this.drag;
      this.pinch = null;
      this.drag = null;
      if (!pt.moved && d && d.mode === 'pan') {
        this._handleTap(pt.x, pt.y);
      }
    }
  }

  _handleTap(sx, sy) {
    const w = this.world;
    if (!w) return;
    const cam = this.renderer.camera;
    const tool = this.ui.tool;
    if (tool?.tile) {
      const wpos = cam.screenToWorld(sx, sy);
      const tile = this._tileAtWorld(wpos);
      if (tile >= 0) this._paintTileFromEvent(tile);
      return;
    }
    // 双击缩放
    const now = performance.now();
    if (now - this._lastTap.time < 320 && Math.hypot(sx - this._lastTap.x, sy - this._lastTap.y) < 32) {
      cam.zoomAt(sx, sy, 1.8);
      this._lastTap = { time: 0, x: 0, y: 0 };
      return;
    }
    this._lastTap = { time: now, x: sx, y: sy };

    const hit = this.renderer.hitTest(sx, sy, this.ui.mapMode);
    if (hit) {
      if (hit.kind === 'band') {
        const band = w.bandById.get(hit.id);
        if (band) this.toast(`流民队伍 · ${band.personIds.length}人，将于约${Math.max(0, Math.ceil(band.timer))}日后择地筑城`);
        return;
      }
      if (hit.kind === 'battle') {
        const live = w.battles.find((b) => b.id === hit.id);
        if (live) {
          const warId = this._warIdForLiveBattle(live);
          if (warId) this.openEntity('war', warId);
          else this.openEntity('army', live.aId);
        }
        return;
      }
      // 连续点击同类型实体（国家/城市/家族/同盟）时，面板直接切换而不累积返回栈
      const replace = hit.kind === this.ui.sheet?.kind
        && ['kingdom', 'city', 'clan', 'alliance'].includes(hit.kind);
      this.ui.selection = hit;
      this.openEntity(hit.kind, hit.id, replace ? { replace: true } : {});
      return;
    }
    // 点击空地
    if (this.modal) return;
    if (this.ui.sheet && this.ui.sheet.kind !== 'picker') {
      this.closeSheet();
    } else {
      this.ui.selection = null;
    }
  }

  // ============================================================
  // 主循环
  // ============================================================
  _loop(now) {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    const w = this.world;
    if (w && this.screen === 'game') {
      if (!this.ui.paused) {
        const dps = DAYS_PER_SEC_BASE * this.ui.speed;
        this.accum += dt * dps;
        let steps = 0;
        let battleDebt = 0;
        while (this.accum >= 1 && steps < 16) {
          this.accum -= 1;
          runDay(w, { skipBattles: true });
          battleDebt += 0.2; // 与离线/测试推进一致：每模拟日 0.2 战斗秒
          steps++;
        }
        if (this.accum > 4) this.accum = 0;
        if (!this.ui.tool || this.ui.sheet?.kind === 'picker') {
          // 战役推进与模拟历法绑定，避免加速时战争已议和而战役仍滞留
          while (battleDebt > 0.0001) {
            const s = Math.min(0.08, battleDebt);
            updateBattles(w, s);
            battleDebt -= s;
          }
        }
        // 自动存档：每 3 年一次，且无进行中的战役
        if (w.settings?.autosave !== false && w.dayIndex - this.lastAutoSaveDay >= 1080 && w.battles.length === 0) {
          this.lastAutoSaveDay = w.dayIndex;
          saveAutosave(w).catch(() => {});
        }
        if (w.battles.length) {
          // 有战役时提高面板刷新频率（若不希望打断输入已由 refresh 逻辑防护）
          if (now - this.lastSheetRefresh > 850) this.sheetDirty = true;
        }
      }
      // 日期文字轻量刷新
      const dateEl = this.topbarEl?.querySelector('#top-date-text');
      if (dateEl) {
        const txt = `${w.year}年 ${w.month}月 · ${w.seasonName()}`;
        if (dateEl.textContent !== txt) dateEl.textContent = txt;
        const dotEl = this.topbarEl.querySelector('.season-dot');
        if (dotEl) {
          const cls = `season-dot season-${w.seasonId()}`;
          if (dotEl.className !== cls) dotEl.className = cls;
        }
      }
      const topR = this.topbarEl?.getBoundingClientRect();
      const navR = this.navEl?.getBoundingClientRect();
      const labelTop = topR ? topR.bottom + 4 : 0;
      let labelBottom = navR ? navR.top - 4 : this.renderer.camera.vh;
      const sheetEl = this.sheetRoot?.querySelector('.sheet');
      if (sheetEl) {
        const sr = sheetEl.getBoundingClientRect();
        if (sr.height > 0 && sr.top - 4 > labelTop + 70) labelBottom = Math.min(labelBottom, sr.top - 4);
      }
      this.renderer.render(now, {
        selection: this.ui.selection,
        tool: this.ui.tool,
        pointerWorld: this.ui.pointerWorld,
        mapMode: this.ui.mapMode,
        labelTop,
        labelBottom,
      });
      this._maybeRefreshSheet(now);
    }
    requestAnimationFrame(this._loop);
  }

  _maybeRefreshSheet(now) {
    if (!this.ui.sheet || this.ui.sheet.kind === 'picker') return;
    if (this.modal) return;
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
    if (this.ui.tool) return;
    if (!this.sheetDirty) return;
    if (now - this.lastSheetRefresh < 600) return;
    this.lastSheetRefresh = now;
    this.sheetDirty = false;
    this.renderSheetRoot();
  }
}
