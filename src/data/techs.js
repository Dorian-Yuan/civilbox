// 科技树（四大阶段：部落/城邦/王国/帝国 前置；每项科技需逐项研究）
// effects 字段由 sim/tech.js 聚合使用

export const TECH_BRANCHES = {
  agriculture: { name: '农桑', color: '#7A9A3D' },
  civic: { name: '民生', color: '#3E86C4' },
  military: { name: '武备', color: '#D9534F' },
  trade: { name: '商贸', color: '#C9A227' },
  learning: { name: '学术', color: '#8A6BC7' },
};

export const TECHS = [
  // —— 一阶 ——
  { id: 'agriculture', name: '农耕术', branch: 'agriculture', tier: 1, cost: 80, req: [], desc: '粮食产出 +15%', effects: { foodMul: 0.15 } },
  { id: 'woodworking', name: '木工', branch: 'civic', tier: 1, cost: 80, req: [], desc: '木材产出 +20%', effects: { woodMul: 0.2 } },
  { id: 'masonry', name: '石工', branch: 'civic', tier: 1, cost: 85, req: [], desc: '石料产出 +20%', effects: { stoneMul: 0.2 } },
  { id: 'metallurgy', name: '冶金', branch: 'military', tier: 1, cost: 85, req: [], desc: '解锁矿场，铁产出 +15%', effects: { ironMul: 0.15 } },
  { id: 'trade', name: '贸易初兴', branch: 'trade', tier: 1, cost: 85, req: [], desc: '解锁集市与商路', effects: { tradeUnlock: true, goldMul: 0.05 } },
  { id: 'writing', name: '文字', branch: 'learning', tier: 1, cost: 90, req: [], desc: '解锁学堂，研究 +15%', effects: { researchMul: 0.15 } },

  // —— 二阶 ——
  { id: 'crop_rotation', name: '轮作制', branch: 'agriculture', tier: 2, cost: 260, req: ['agriculture'], desc: '粮食产出 +20%', effects: { foodMul: 0.2 } },
  { id: 'architecture', name: '建筑学', branch: 'civic', tier: 2, cost: 260, req: ['masonry'], desc: '营造速度 +25%', effects: { buildSpeedMul: 0.25 } },
  { id: 'calendar', name: '历法', branch: 'learning', tier: 2, cost: 260, req: ['writing'], desc: '研究 +20%', effects: { researchMul: 0.2 } },
  { id: 'bronze', name: '青铜器', branch: 'military', tier: 2, cost: 270, req: ['metallurgy'], desc: '解锁铁匠铺，军队攻击 +12%', effects: { armyAtkMul: 0.12 } },
  { id: 'medicine', name: '医药', branch: 'civic', tier: 2, cost: 250, req: ['writing'], desc: '解锁医馆，病亡 -15%，寿命 +3', effects: { deathRateMul: -0.15, lifespanAdd: 3 } },
  { id: 'sailing', name: '造船术', branch: 'trade', tier: 2, cost: 270, req: ['trade'], desc: '解锁码头，可渡海与海路贸易', effects: { seaTravel: true } },
  { id: 'tactics', name: '战术', branch: 'military', tier: 2, cost: 265, req: ['bronze'], desc: '军队防御 +12%，阵型更稳', effects: { armyDefMul: 0.12 } },

  // —— 三阶 ——
  { id: 'irrigation', name: '水利', branch: 'agriculture', tier: 3, cost: 850, req: ['crop_rotation'], desc: '粮食产出 +25%', effects: { foodMul: 0.25 } },
  { id: 'iron_working', name: '铁器', branch: 'military', tier: 3, cost: 880, req: ['bronze'], desc: '军队攻击 +15%，铁产出 +15%', effects: { armyAtkMul: 0.15, ironMul: 0.15 } },
  { id: 'currency', name: '货币', branch: 'trade', tier: 3, cost: 840, req: ['trade'], desc: '金币收入 +25%', effects: { goldMul: 0.25 } },
  { id: 'engineering', name: '城防工程', branch: 'military', tier: 3, cost: 860, req: ['architecture'], desc: '解锁城墙，守城 +20%', effects: { cityDefenseMul: 0.2 } },
  { id: 'philosophy', name: '哲学', branch: 'learning', tier: 3, cost: 880, req: ['calendar'], desc: '解锁神庙，研究 +25%', effects: { researchMul: 0.25 } },
  { id: 'navigation', name: '航海术', branch: 'trade', tier: 3, cost: 850, req: ['sailing'], desc: '商路范围 +50%，贸易金币 +15%', effects: { tradeRangeMul: 0.5, tradeGoldMul: 0.15 } },

  // —— 四阶 ——
  { id: 'agriculture_book', name: '农书', branch: 'agriculture', tier: 4, cost: 2200, req: ['irrigation'], desc: '粮食产出 +30%', effects: { foodMul: 0.3 } },
  { id: 'siege_warfare', name: '攻城术', branch: 'military', tier: 4, cost: 2300, req: ['engineering', 'iron_working'], desc: '围城进度 +35%', effects: { siegeMul: 0.35 } },
  { id: 'art_of_war', name: '兵法', branch: 'military', tier: 4, cost: 2400, req: ['tactics', 'iron_working'], desc: '军队攻击与防御各 +15%', effects: { armyAtkMul: 0.15, armyDefMul: 0.15 } },
  { id: 'astronomy', name: '天文', branch: 'learning', tier: 4, cost: 2200, req: ['philosophy'], desc: '研究 +30%', effects: { researchMul: 0.3 } },
  { id: 'provincial', name: '行省制', branch: 'civic', tier: 4, cost: 2300, req: ['currency', 'philosophy'], desc: '金币 +15%，民心稳定 +10%', effects: { goldMul: 0.15, stability: 0.1 } },
  { id: 'ocean_trade', name: '远洋贸易', branch: 'trade', tier: 4, cost: 2200, req: ['navigation', 'currency'], desc: '贸易金币 +30%，金币 +15%', effects: { tradeGoldMul: 0.3, goldMul: 0.15 } },
  { id: 'gunpowder', name: '火器', branch: 'military', tier: 4, cost: 2800, req: ['siege_warfare', 'art_of_war'], desc: '军队攻击 +25%，围城 +10%', effects: { armyAtkMul: 0.25, siegeMul: 0.1 } },
];

export const TECH_BY_ID = Object.fromEntries(TECHS.map((t) => [t.id, t]));

export function techsUnlockedEffects(techIds) {
  const e = {
    foodMul: 0, woodMul: 0, stoneMul: 0, ironMul: 0, goldMul: 0, researchMul: 0,
    buildSpeedMul: 0, armyAtkMul: 0, armyDefMul: 0, siegeMul: 0, cityDefenseMul: 0,
    deathRateMul: 0, lifespanAdd: 0, tradeRangeMul: 0, tradeGoldMul: 0, stability: 0,
    tradeUnlock: false, seaTravel: false,
  };
  for (const id of techIds) {
    const t = TECH_BY_ID[id];
    if (!t) continue;
    for (const [k, v] of Object.entries(t.effects)) {
      if (typeof v === 'boolean') e[k] = e[k] || v;
      else e[k] = (e[k] || 0) + v;
    }
  }
  return e;
}

/** 某科技是否可研究 */
export function isTechAvailable(tech, techIds) {
  if (techIds.includes(tech.id)) return false;
  return tech.req.every((r) => techIds.includes(r));
}
