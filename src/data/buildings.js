// 建筑定义：由城市 AI 自动规划营造，玩家可通过“营建面板”调整配额与升级策略（不直接改单体建筑）
// terrain: 'land' 任意可建陆地 | 'farm' 低地/高地 | 'forest' 需邻近树林 | 'hill' 需邻近丘陵/山脉 | 'coast' 需沿海
// effects: 每一级的效果；economy.js 依据这些字段计算产出与防御

export const BUILDINGS = [
  {
    id: 'palace', name: '府邸', category: 'civic', maxLevel: 3,
    reqStage: 'tribe', reqTech: null, terrain: 'land', auto: true,
    cost: { wood: 18, stone: 12, iron: 0, gold: 12 }, costGrow: 1.8, months: [1, 4, 6],
    levelCosts: [
      { wood: 0, stone: 0, iron: 0, gold: 0 },
      { wood: 24, stone: 18, iron: 0, gold: 12 },
      { wood: 30, stone: 42, iron: 6, gold: 40 },
    ],
    levelReqTech: [null, 'masonry', 'architecture'],
    effects: [
      { prestige: 6, admin: 0.06, housing: 0, maxHouses: 5, maxLevel: 0 },
      { prestige: 14, admin: 0.12, housing: 6, maxHouses: 5, maxLevel: 0 },
      { prestige: 26, admin: 0.2, housing: 12, maxHouses: 5, maxLevel: 0 },
    ],
    desc: '一城之治所（营寨 → 城府 → 王宫），升格后扩充民居座数上限并解锁高阶民居',
  },
  {
    id: 'house', name: '民居', category: 'housing', maxLevel: 6,
    reqStage: 'tribe', reqTech: null, terrain: 'land', auto: false,
    cost: { wood: 12, stone: 0, iron: 0, gold: 0 }, costGrow: 1.45, months: [2, 3, 3, 4, 5, 6],
    levelNames: ['茅庐', '木屋', '砖石屋', '大石屋', '宅邸', '华厦'],
    levelCosts: [
      { wood: 12, stone: 0, iron: 0, gold: 0 },
      { wood: 20, stone: 0, iron: 0, gold: 0 },
      { wood: 8, stone: 16, iron: 0, gold: 0 },
      { wood: 6, stone: 24, iron: 0, gold: 0 },
      { wood: 0, stone: 34, iron: 0, gold: 10 },
      { wood: 0, stone: 44, iron: 6, gold: 22 },
    ],
    levelReqTech: [null, 'woodworking', 'masonry', 'architecture', 'urban_planning', 'provincial'],
    levelReqPalace: [1, 1, 2, 2, 3, 3],
    effects: [
      { housing: 3 },
      { housing: 4 },
      { housing: 4, prosperity: 0.5 },
      { housing: 5, prosperity: 0.8 },
      { housing: 6, prosperity: 1.2 },
      { housing: 7, prosperity: 1.8 },
    ],
    desc: '安置居民（3~7人/座，受领土与公共建筑座数上限及科技阶梯约束）',
  },
  {
    id: 'farm', name: '农庄', category: 'food', maxLevel: 3,
    reqStage: 'tribe', reqTech: null, terrain: 'farm', auto: false,
    cost: { wood: 14, stone: 0, iron: 0, gold: 0 }, costGrow: 1.5, months: [2, 3, 4],
    effects: [{ food: 20 }, { food: 36 }, { food: 60 }],
    desc: '开垦田亩，随四季产粮',
  },
  {
    id: 'lumber', name: '伐木场', category: 'raw', maxLevel: 3,
    reqStage: 'tribe', reqTech: null, terrain: 'forest', auto: false,
    cost: { wood: 10, stone: 5, iron: 0, gold: 0 }, costGrow: 1.5, months: [2, 3, 4],
    effects: [{ wood: 20 }, { wood: 34 }, { wood: 54 }],
    desc: '砍伐林木，须临近树林',
  },
  {
    id: 'quarry', name: '采石场', category: 'raw', maxLevel: 3,
    reqStage: 'tribe', reqTech: null, terrain: 'hill', auto: false,
    cost: { wood: 22, stone: 0, iron: 0, gold: 0 }, costGrow: 1.5, months: [2, 3, 4],
    effects: [{ stone: 15 }, { stone: 26 }, { stone: 42 }],
    desc: '开山取石，须临近丘陵或山脉',
  },
  {
    id: 'mine', name: '矿场', category: 'raw', maxLevel: 3,
    reqStage: 'tribe', reqTech: 'metallurgy', terrain: 'hill', auto: false,
    cost: { wood: 20, stone: 12, iron: 0, gold: 0 }, costGrow: 1.55, months: [3, 4, 5],
    effects: [{ iron: 8 }, { iron: 14 }, { iron: 24 }],
    desc: '开采铁矿，须冶金术与临近山丘',
  },
  {
    id: 'granary', name: '粮仓', category: 'food', maxLevel: 2,
    reqStage: 'city', reqTech: null, terrain: 'land', auto: false,
    cost: { wood: 28, stone: 10, iron: 0, gold: 0 }, costGrow: 1.6, months: [3, 4],
    effects: [{ foodStorage: 260, winterLoss: 0.18, maxHouses: 2 }, { foodStorage: 640, winterLoss: 0.32, maxHouses: 3 }],
    desc: '储粮备荒、兴建水井坊市，减少冬季损耗并扩充民居座数上限',
  },
  {
    id: 'market', name: '集市', category: 'trade', maxLevel: 3,
    reqStage: 'city', reqTech: 'trade', terrain: 'land', auto: false,
    cost: { wood: 30, stone: 18, iron: 0, gold: 20 }, costGrow: 1.6, months: [3, 4, 5],
    effects: [
      { gold: 14, tradeRoutes: 1, prosperity: 3, maxHouses: 1 },
      { gold: 26, tradeRoutes: 2, prosperity: 5, maxHouses: 1 },
      { gold: 44, tradeRoutes: 3, prosperity: 8, maxHouses: 2 },
    ],
    desc: '通商惠工，增加商路、税收与民居座数上限',
  },
  {
    id: 'barracks', name: '兵营', category: 'military', maxLevel: 3,
    reqStage: 'city', reqTech: null, terrain: 'land', auto: false,
    cost: { wood: 30, stone: 26, iron: 0, gold: 18 }, costGrow: 1.6, months: [3, 4, 5],
    effects: [{ armyCap: 36, armyQuality: 0.05 }, { armyCap: 70, armyQuality: 0.1 }, { armyCap: 120, armyQuality: 0.16 }],
    desc: '练兵养士，扩充守军与出征兵额',
  },
  {
    id: 'smithy', name: '铁匠铺', category: 'military', maxLevel: 2,
    reqStage: 'tribe', reqTech: 'bronze', terrain: 'land', auto: false,
    cost: { wood: 22, stone: 18, iron: 8, gold: 0 }, costGrow: 1.6, months: [3, 4],
    effects: [{ armyAtk: 0.05 }, { armyAtk: 0.1 }],
    desc: '锻打兵刃，提升军队攻击',
  },
  {
    id: 'watchtower', name: '瞭望塔', category: 'military', maxLevel: 2,
    reqStage: 'city', reqTech: null, terrain: 'land', auto: false,
    cost: { wood: 20, stone: 22, iron: 0, gold: 0 }, costGrow: 1.6, months: [2, 3],
    effects: [{ cityDefense: 0.15, zoneRange: 1 }, { cityDefense: 0.28, zoneRange: 1 }],
    desc: '登高望远，增强守城并拓宽城疆范围',
  },
  {
    id: 'walls', name: '城墙', category: 'military', maxLevel: 2,
    reqStage: 'kingdom', reqTech: 'engineering', terrain: 'land', auto: false,
    cost: { wood: 16, stone: 48, iron: 0, gold: 0 }, costGrow: 1.7, months: [4, 6],
    effects: [{ cityDefense: 0.3 }, { cityDefense: 0.55 }],
    desc: '高墙深壑，守城大益',
  },
  {
    id: 'school', name: '学堂', category: 'civic', maxLevel: 2,
    reqStage: 'city', reqTech: 'writing', terrain: 'land', auto: false,
    cost: { wood: 28, stone: 16, iron: 0, gold: 20 }, costGrow: 1.6, months: [3, 4],
    effects: [{ research: 9, talentRate: 0.02 }, { research: 18, talentRate: 0.05 }],
    desc: '传道授业，加速研究并多出人才',
  },
  {
    id: 'healer', name: '医馆', category: 'civic', maxLevel: 2,
    reqStage: 'city', reqTech: 'medicine', terrain: 'land', auto: false,
    cost: { wood: 24, stone: 14, iron: 0, gold: 12 }, costGrow: 1.6, months: [3, 4],
    effects: [{ deathRate: -0.12, lifespan: 2 }, { deathRate: -0.24, lifespan: 4 }],
    desc: '悬壶济世，减少病亡',
  },
  {
    id: 'temple', name: '神庙', category: 'civic', maxLevel: 2,
    reqStage: 'kingdom', reqTech: 'philosophy', terrain: 'land', auto: false,
    cost: { wood: 34, stone: 30, iron: 0, gold: 24 }, costGrow: 1.6, months: [4, 5],
    effects: [{ morale: 6, prestige: 6, research: 2, maxHouses: 2, zoneRange: 1 }, { morale: 12, prestige: 12, research: 4, maxHouses: 3, zoneRange: 1 }],
    desc: '敬天祀祖，安定民心、拓宽城疆并扩充民居座数上限',
  },
  {
    id: 'dock', name: '码头', category: 'trade', maxLevel: 2,
    reqStage: 'city', reqTech: 'sailing', terrain: 'coast', auto: false,
    cost: { wood: 36, stone: 12, iron: 0, gold: 16 }, costGrow: 1.6, months: [3, 4],
    effects: [{ gold: 8, tradeRange: 1.3, seaTrade: true }, { gold: 16, tradeRange: 1.6, seaTrade: true }],
    desc: '通江达海，沿海城市可走海路贸易',
  },
];

export const BUILDING_BY_ID = Object.fromEntries(BUILDINGS.map((b) => [b.id, b]));

/** 营建面板中可调的建筑（自动建筑如府邸不列入） */
export const POLICY_BUILDINGS = BUILDINGS.filter((b) => !b.auto);
