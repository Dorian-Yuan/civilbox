// 世界状态容器：持久数据 + 运行时索引
import { RNG, hashSeed } from '../core/rng.js';
import { DAYS_PER_YEAR, seasonOfMonth } from '../core/constants.js';
import { generateMap } from './mapgen.js';
import { encodeMap, decodeMap } from '../save/codec.js';
import { splitPersonName } from '../data/naming.js';

export const SAVE_VERSION = 1;

const PERSIST_KEYS = [
  'version', 'seed', 'name', 'templateId', 'width', 'height', 'map',
  'year', 'month', 'day', 'dayIndex', 'rngState',
  'kingdoms', 'cities', 'clans', 'people', 'armies', 'wars', 'alliances', 'routes', 'plots', 'bands',
  'relations', 'tradeAgreements', 'truces', 'warEndDay', 'vassals', 'marriages',
  'chronicle', 'history', 'settings', 'raceLaws', 'nextIds', 'usedNames', 'stats', 'battles', 'lastPlotDay',
  'worldRecords', 'flags', 'selected',
];

export class World {
  constructor(data) {
    Object.assign(this, data);
    this.listeners = new Set();
    this.rebuildIndexes();
  }

  static create({ templateId = 'continent', width = 128, height = 192, seed = 1, name = '无名世界' } = {}) {
    const map = generateMap({ templateId, width, height, seed });
    const rng = new RNG(hashSeed(`world|${seed}`));
    const data = {
      version: SAVE_VERSION,
      seed: String(seed),
      name,
      templateId,
      width,
      height,
      map,
      year: 1,
      month: 1,
      day: 1,
      dayIndex: 0,
      rngState: rng.state,
      kingdoms: [],
      cities: [],
      clans: [],
      people: [],
      armies: [],
      wars: [],
      alliances: [],
      routes: [],
      plots: [],
      bands: [],
      battles: [],
      relations: {},
      tradeAgreements: [],
      truces: {},
      warEndDay: {},
      vassals: {},
      marriages: [],
      chronicle: [],
      history: { wars: [], battles: [], kingdoms: [], cities: [], clans: [], persons: [] },
      settings: { autosave: true },
      raceLaws: { fertility: 1, growth: 1, research: 1, aggression: 1, expansion: 1, talentRate: 1, lifespan: 1, peaceCession: 0.25 },
      nextIds: {
        kingdom: 1, city: 1, clan: 1, person: 1, army: 1, war: 1,
        alliance: 1, route: 1, event: 1, battle: 1, plot: 1, band: 1, building: 1,
      },
      usedNames: { kingdom: [], city: [], clan: [], alliance: [], war: [], era: [], world: [] },
      stats: null,
      worldRecords: {},
      flags: {},
      lastPlotDay: -99999,
    };
    const world = new World(data);
    world.rng = rng;
    return world;
  }

  rebuildIndexes() {
    this.kingdomById = new Map(this.kingdoms.map((x) => [x.id, x]));
    this.cityById = new Map(this.cities.map((x) => [x.id, x]));
    this.clanById = new Map(this.clans.map((x) => [x.id, x]));
    this.personById = new Map(this.people.map((x) => [x.id, x]));
    this.people.forEach((p, i) => { p.__idx = i; });
    this.archiveById = new Map((this.history?.persons || []).map((x) => [x.id, x]));
    // 人物姓名兼容：旧存档中「姓 名」带空格的写法统一为拆分字段 + 无空格展示名
    const fixName = (rec) => {
      if (!rec) return;
      const parts = splitPersonName(rec.name || `${rec.surname || ''}${rec.given || ''}`);
      if (!rec.surname) rec.surname = parts.surname;
      if (!rec.given) rec.given = parts.given;
      rec.name = `${rec.surname || ''}${rec.given || ''}` || parts.name;
    };
    this.people.forEach(fixName);
    (this.history?.persons || []).forEach(fixName);
    // 家族姓氏一致：族中人物随族姓
    for (const p of this.people) {
      if (!p.clanId) continue;
      const cl = this.clanById.get(p.clanId);
      if (cl && cl.surname && p.surname !== cl.surname) {
        p.surname = cl.surname;
        if (p.given) p.name = `${cl.surname}${p.given}`;
      }
    }
    // 家族名兼容：去掉旧存档家族名中的空格（如「禄 族 · 重京」→「禄族·重京」）
    const fixClanName = (c) => { if (c && typeof c.name === 'string') c.name = c.name.replace(/\s+/g, ''); };
    this.clans.forEach(fixClanName);
    (this.history?.clans || []).forEach(fixClanName);
    this.armyById = new Map(this.armies.map((x) => [x.id, x]));
    this.warById = new Map(this.wars.map((x) => [x.id, x]));
    this.allianceById = new Map(this.alliances.map((x) => [x.id, x]));
    this.routeById = new Map(this.routes.map((x) => [x.id, x]));
    if (!this.truces) this.truces = {};
    if (!this.warEndDay) this.warEndDay = {};
    if (!this.plots) this.plots = [];
    this.plotById = new Map(this.plots.map((x) => [x.id, x]));
    this.bandById = new Map(this.bands.map((x) => [x.id, x]));
    if (!this.battles) this.battles = [];
    this.battleById = new Map(this.battles.map((x) => [x.id, x]));
    this.nameSets = {};
    for (const [k, arr] of Object.entries(this.usedNames || {})) this.nameSets[k] = new Set(arr);
    for (const k of ['kingdom', 'city', 'clan', 'alliance', 'war', 'era', 'world']) {
      if (!this.nameSets[k]) this.nameSets[k] = new Set();
    }
    for (const c of this.clans) if (c?.name) this.nameSets.clan.add(c.name);
    if (!this.rng) {
      this.rng = new RNG(1);
      this.rng.state = this.rngState >>> 0;
    }
  }

  syncRng() {
    if (this.rng) this.rngState = this.rng.state;
  }

  // ---- id 生成 ----
  nextId(kind) {
    const id = this.nextIds[kind] ?? 1;
    this.nextIds[kind] = id + 1;
    return id;
  }

  // ---- 名称占用 ----
  isNameUsed(kind, name) {
    return this.nameSets[kind]?.has(name) || false;
  }

  addName(kind, name) {
    if (!this.usedNames[kind]) this.usedNames[kind] = [];
    if (!this.nameSets[kind]) this.nameSets[kind] = new Set();
    if (!this.nameSets[kind].has(name)) {
      this.nameSets[kind].add(name);
      this.usedNames[kind].push(name);
    }
  }

  // ---- 便捷查询 ----
  getKingdom(id) { return this.kingdomById.get(id) || null; }
  getCity(id) { return this.cityById.get(id) || null; }
  getClan(id) { return this.clanById.get(id) || null; }
  getPerson(id) { return this.personById.get(id) || null; }
  getArmy(id) { return this.armyById.get(id) || null; }
  getWar(id) { return this.warById.get(id) || null; }
  getAlliance(id) { return this.allianceById.get(id) || null; }

  aliveKingdoms() { return this.kingdoms.filter((k) => k.alive); }
  aliveCities() { return this.cities.filter((c) => c.alive); }
  aliveClans() { return this.clans.filter((c) => c.alive); }
  alivePeople() { return this.people; }

  season() { return seasonOfMonth(this.month); }
  seasonId() { return this.season().id; }
  seasonName() { return this.season().name; }
  get totalDays() { return this.dayIndex; }

  // ---- 事件总线（UI 刷新用，不序列化） ----
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(type, payload) {
    for (const fn of this.listeners) {
      try { fn(type, payload); } catch (e) { console.error('[world emit]', e); }
    }
  }

  // ---- 序列化 ----
  toJSON() {
    this.syncRng();
    const out = {};
    for (const k of PERSIST_KEYS) out[k] = this[k];
    out.map = encodeMap(this.map);
    out.version = SAVE_VERSION;
    return out;
  }

  static fromJSON(data) {
    const copy = { ...data };
    copy.map = decodeMap(data.map);
    const world = new World(copy);
    if (world.rngState != null) {
      world.rng = RNG.fromJSON(world.rngState);
    }
    delete copy.rngState;
    return world;
  }
}
