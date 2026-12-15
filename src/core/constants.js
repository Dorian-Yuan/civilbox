// 全局常量与枚举（地图类型、地形、季节、文明阶段、角色）

export const TILE = {
  DEEP_OCEAN: 0,
  CLOSE_OCEAN: 1,
  SHALLOW_WATER: 2,
  SAND: 3,
  SOIL_LOW: 4,
  SOIL_HIGH: 5,
  HILLS: 6,
  MOUNTAINS: 7,
};

export const TILE_IDS = ['deep_ocean', 'close_ocean', 'shallow_water', 'sand', 'soil_low', 'soil_high', 'hills', 'mountains'];

/** 高度阈值来自 WorldBox TileLibrary（heightMin） */
export const TILE_INFO = [
  { id: 'deep_ocean', name: '深海', minHeight: 0, water: true, walkable: false, buildable: false },
  { id: 'close_ocean', name: '近海', minHeight: 30, water: true, walkable: false, buildable: false },
  { id: 'shallow_water', name: '浅海', minHeight: 70, water: true, walkable: false, buildable: false },
  { id: 'sand', name: '沙滩', minHeight: 98, water: false, walkable: true, buildable: false, farmable: false },
  { id: 'soil_low', name: '低地', minHeight: 108, water: false, walkable: true, buildable: true, farmable: true },
  { id: 'soil_high', name: '高地', minHeight: 128, water: false, walkable: true, buildable: true, farmable: true },
  { id: 'hills', name: '丘陵', minHeight: 199, water: false, walkable: true, buildable: false, farmable: false, rocky: true },
  { id: 'mountains', name: '山脉', minHeight: 210, water: false, walkable: false, buildable: false, farmable: false, rocky: true, block: true },
];

export const TOP = {
  GRASS_LOW: 0,
  GRASS_HIGH: 1,
  STEPPE_LOW: 2,
  STEPPE_HIGH: 3,
};

export const TOP_INFO = [
  { id: 'grass_low', name: '绿地' },
  { id: 'grass_high', name: '高地绿地' },
  { id: 'steppe_low', name: '草原' },
  { id: 'steppe_high', name: '高地草原' },
];

export const SEASONS = [
  { id: 'spring', name: '春', months: [1, 2, 3], foodMul: 0.75 },
  { id: 'summer', name: '夏', months: [4, 5, 6], foodMul: 1.05 },
  { id: 'autumn', name: '秋', months: [7, 8, 9], foodMul: 1.45 },
  { id: 'winter', name: '冬', months: [10, 11, 12], foodMul: 0.25 },
];

export function seasonOfMonth(month) {
  const m = ((month - 1) % 12) + 1;
  if (m <= 3) return SEASONS[0];
  if (m <= 6) return SEASONS[1];
  if (m <= 9) return SEASONS[2];
  return SEASONS[3];
}

export const DAYS_PER_MONTH = 30;
export const MONTHS_PER_YEAR = 12;
export const DAYS_PER_YEAR = DAYS_PER_MONTH * MONTHS_PER_YEAR;

export const STAGES = {
  tribe: { id: 'tribe', order: 0, name: '部落', rulerTitle: '首领', leaderTitle: '酋长', maxBuildingLevel: 1 },
  city: { id: 'city', order: 1, name: '城邦', rulerTitle: '城主', leaderTitle: '城主', maxBuildingLevel: 2 },
  kingdom: { id: 'kingdom', order: 2, name: '王国', rulerTitle: '国王', leaderTitle: '国王', maxBuildingLevel: 3 },
  empire: { id: 'empire', order: 3, name: '帝国', rulerTitle: '皇帝', leaderTitle: '皇帝', maxBuildingLevel: 3 },
};

export const STAGE_ORDER = ['tribe', 'city', 'kingdom', 'empire'];

export const ROLES = {
  CITIZEN: 'citizen',
  SOLDIER: 'soldier',
  LORD: 'lord',
  KING: 'king',
  HEIR: 'heir',
  GENERAL: 'general',
};

export const ROLE_NAMES = {
  citizen: '平民',
  soldier: '士兵',
  lord: '城主',
  king: '君主',
  heir: '王储',
  general: '将军',
};

/** 战争命名模板类型（对应命名 mod 的 war_* 资产） */
export const WAR_TYPES = {
  conquest: { id: 'conquest', name: '征服之战' },
  spite: { id: 'spite', name: '突袭之战' },
  rebellion: { id: 'rebellion', name: '起义' },
  inspire: { id: 'inspire', name: '叛乱' },
  whisper: { id: 'inspire', name: '叛乱' },
};

export const TALENT_KINDS = {
  good: { name: '天赋', tone: 'good' },
  bad: { name: '缺陷', tone: 'bad' },
  neutral: { name: '特质', tone: 'neutral' },
};
