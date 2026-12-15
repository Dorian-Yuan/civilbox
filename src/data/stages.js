// 文明阶段：部落 → 城邦 → 王国 → 帝国（阶段驱动解锁）
// 阈值按人口、城市数、科技、立国年数、威望综合判定；由 sim/stages.js 检查

export const STAGE_DEFS = {
  tribe: {
    id: 'tribe', order: 0, name: '部落', rulerTitle: '首领',
    maxBuildingLevel: 1, evolveTo: 'city', motto: '逐水草而居',
    requirements: { pop: 140, cities: 1, techs: 0, ageYears: 4, prestige: 0, buildings: 6 },
  },
  city: {
    id: 'city', order: 1, name: '城邦', rulerTitle: '城主',
    maxBuildingLevel: 2, evolveTo: 'kingdom', motto: '筑城自守，往来通商',
    requirements: { pop: 420, cities: 2, techs: 3, ageYears: 8, prestige: 0, buildings: 0 },
  },
  kingdom: {
    id: 'kingdom', order: 2, name: '王国', rulerTitle: '国王',
    maxBuildingLevel: 3, evolveTo: 'empire', motto: '立国称王，开疆拓土',
    requirements: { pop: 1600, cities: 4, techs: 10, ageYears: 25, prestige: 60, buildings: 0 },
  },
  empire: {
    id: 'empire', order: 3, name: '帝国', rulerTitle: '皇帝',
    maxBuildingLevel: 3, evolveTo: null, motto: '四海宾服，万邦来朝',
    requirements: null,
  },
};

export const STAGE_FLOW = ['tribe', 'city', 'kingdom', 'empire'];

/** 只有王国及以上才称“王国/帝国”，部落与城邦是更早的文明形态 */
export function isKingdomStage(stage) {
  return stage === 'kingdom' || stage === 'empire';
}

export function stageName(stage) {
  return STAGE_DEFS[stage]?.name || stage;
}

export function rulerTitleOf(stage) {
  return STAGE_DEFS[stage]?.rulerTitle || '首领';
}
