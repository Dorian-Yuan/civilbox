// 科技树（四大阶段：部落/城邦/王国/帝国 前置；每项科技需逐项研究）
// 设计节奏：40 项科技，理论上最快（鼎盛 8 城帝国、满学堂、高繁荣、研究加成全开）约 2000 年研完。
// effects 字段由 sim/economy.js 的 techsUnlockedEffects 聚合使用
import { clamp } from '../core/util.js';

export const TECH_BRANCHES = {
  agriculture: { name: '农桑', color: '#7A9A3D' },
  civic: { name: '民生', color: '#3E86C4' },
  military: { name: '武备', color: '#D9534F' },
  trade: { name: '商贸', color: '#C9A227' },
  learning: { name: '学术', color: '#8A6BC7' },
};

export const TECHS = [
  // —— 一阶（部落/城邦初期）——
  { id: 'agriculture', name: '农耕术', branch: 'agriculture', tier: 1, cost: 65, req: [], desc: '粮食产出 +15%', effects: { foodMul: 0.15 } },
  { id: 'woodworking', name: '木工', branch: 'civic', tier: 1, cost: 65, req: [], desc: '木材 +20%，解锁民居 Lv.2（木屋）', effects: { woodMul: 0.2, houseTier: 2 } },
  { id: 'masonry', name: '石工', branch: 'civic', tier: 1, cost: 70, req: [], desc: '石料 +20%，解锁民居 Lv.3、府邸 Lv.2，疆域 +1', effects: { stoneMul: 0.2, houseTier: 3, zoneRangeAdd: 1 } },
  { id: 'pottery', name: '制陶', branch: 'civic', tier: 1, cost: 70, req: [], desc: '粮食 +8%，稳定 +4%', effects: { foodMul: 0.08, stability: 0.04 } },
  { id: 'metallurgy', name: '冶金', branch: 'military', tier: 1, cost: 70, req: [], desc: '解锁矿场，铁产出 +15%', effects: { ironMul: 0.15 } },
  { id: 'trade', name: '贸易初兴', branch: 'trade', tier: 1, cost: 70, req: [], desc: '解锁集市与商路', effects: { tradeUnlock: true, goldMul: 0.05 } },
  { id: 'herding', name: '畜牧', branch: 'agriculture', tier: 1, cost: 75, req: ['agriculture'], desc: '粮食 +10%，金币 +3%', effects: { foodMul: 0.1, goldMul: 0.03 } },
  { id: 'writing', name: '文字', branch: 'learning', tier: 1, cost: 75, req: [], desc: '解锁学堂，研究 +15%', effects: { researchMul: 0.15 } },

  // —— 二阶（城邦/王国）——
  { id: 'crop_rotation', name: '轮作制', branch: 'agriculture', tier: 2, cost: 480, req: ['agriculture'], desc: '粮食产出 +20%', effects: { foodMul: 0.2 } },
  { id: 'granary_system', name: '仓储', branch: 'agriculture', tier: 2, cost: 480, req: ['agriculture'], desc: '粮食 +15%，稳定 +3%，每座住房建筑容纳 +1', effects: { foodMul: 0.15, stability: 0.03, housingPerHouse: 1 } },
  { id: 'architecture', name: '建筑学', branch: 'civic', tier: 2, cost: 480, req: ['masonry'], desc: '营造速度 +25%，解锁民居 Lv.4、府邸 Lv.3', effects: { buildSpeedMul: 0.25, houseTier: 4 } },
  { id: 'law_code', name: '律法', branch: 'civic', tier: 2, cost: 490, req: ['writing'], desc: '民心稳定 +8%，疆域 +2，国家城限 +1', effects: { stability: 0.08, zoneRangeAdd: 2, maxCitiesAdd: 1 } },
  { id: 'calendar', name: '历法', branch: 'learning', tier: 2, cost: 500, req: ['writing'], desc: '研究 +20%', effects: { researchMul: 0.2 } },
  { id: 'paper', name: '造纸', branch: 'learning', tier: 2, cost: 500, req: ['writing'], desc: '研究 +12%', effects: { researchMul: 0.12 } },
  { id: 'bronze', name: '青铜器', branch: 'military', tier: 2, cost: 500, req: ['metallurgy'], desc: '解锁铁匠铺，军队攻击 +12%', effects: { armyAtkMul: 0.12 } },
  { id: 'tactics', name: '战术', branch: 'military', tier: 2, cost: 490, req: ['bronze'], desc: '军队防御 +12%，阵型更稳', effects: { armyDefMul: 0.12 } },
  { id: 'logistics', name: '辎重', branch: 'military', tier: 2, cost: 500, req: ['metallurgy'], desc: '围城进度 +10%，军队防御 +5%', effects: { siegeMul: 0.1, armyDefMul: 0.05 } },
  { id: 'medicine', name: '医药', branch: 'civic', tier: 2, cost: 470, req: ['writing'], desc: '解锁医馆，病亡 -15%，寿命 +3', effects: { deathRateMul: -0.15, lifespanAdd: 3 } },
  { id: 'sailing', name: '造船术', branch: 'trade', tier: 2, cost: 500, req: ['trade'], desc: '解锁码头，可渡海与海路贸易', effects: { seaTravel: true } },

  // —— 三阶（王国/帝国初期）——
  { id: 'irrigation', name: '水利', branch: 'agriculture', tier: 3, cost: 3200, req: ['crop_rotation'], desc: '粮食产出 +25%', effects: { foodMul: 0.25 } },
  { id: 'canal', name: '运河', branch: 'agriculture', tier: 3, cost: 3300, req: ['irrigation'], desc: '粮食 +18%，商贸 +8%，每座住房建筑容纳 +1', effects: { foodMul: 0.18, tradeGoldMul: 0.08, housingPerHouse: 1 } },
  { id: 'currency', name: '货币', branch: 'trade', tier: 3, cost: 3300, req: ['trade'], desc: '金币收入 +25%', effects: { goldMul: 0.25 } },
  { id: 'banking', name: '钱庄', branch: 'trade', tier: 3, cost: 3300, req: ['currency'], desc: '金币收入 +18%，贸易金币 +12%', effects: { goldMul: 0.18, tradeGoldMul: 0.12 } },
  { id: 'navigation', name: '航海术', branch: 'trade', tier: 3, cost: 3300, req: ['sailing'], desc: '商路范围 +50%，海运成本 -40%（远洋贸易更易成行），贸易金币 +15%', effects: { tradeRangeMul: 0.5, tradeGoldMul: 0.15, seaCostReduce: 0.4 } },
  { id: 'iron_working', name: '铁器', branch: 'military', tier: 3, cost: 3300, req: ['bronze'], desc: '军队攻击 +15%，铁产出 +15%', effects: { armyAtkMul: 0.15, ironMul: 0.15 } },
  { id: 'engineering', name: '城防工程', branch: 'military', tier: 3, cost: 3300, req: ['architecture'], desc: '解锁城墙，守城 +20%', effects: { cityDefenseMul: 0.2 } },
  { id: 'standing_army', name: '常备军', branch: 'military', tier: 3, cost: 3350, req: ['tactics'], desc: '军队防御 +10%，稳定 +4%', effects: { armyDefMul: 0.1, stability: 0.04 } },
  { id: 'philosophy', name: '哲学', branch: 'learning', tier: 3, cost: 3400, req: ['calendar'], desc: '解锁神庙，研究 +25%', effects: { researchMul: 0.25 } },
  { id: 'academy', name: '书院', branch: 'learning', tier: 3, cost: 3450, req: ['philosophy', 'paper'], desc: '研究 +18%', effects: { researchMul: 0.18 } },
  { id: 'urban_planning', name: '城市营造', branch: 'civic', tier: 3, cost: 3200, req: ['architecture', 'law_code'], desc: '营造速度 +20%，稳定 +5%，解锁民居 Lv.5（宅邸）', effects: { buildSpeedMul: 0.2, stability: 0.05, houseTier: 5 } },

  // —— 四阶（帝国盛世）——
  { id: 'agriculture_book', name: '农书', branch: 'agriculture', tier: 4, cost: 53000, req: ['irrigation'], desc: '粮食 +30%，每座住房建筑容纳 +1', effects: { foodMul: 0.3, housingPerHouse: 1 } },
  { id: 'printing', name: '印刷术', branch: 'learning', tier: 4, cost: 55000, req: ['academy'], desc: '研究 +25%', effects: { researchMul: 0.25 } },
  { id: 'imperial_exam', name: '科举制', branch: 'civic', tier: 4, cost: 54500, req: ['paper', 'philosophy'], desc: '研究 +10%，稳定 +10%，国家城限 +1', effects: { researchMul: 0.1, stability: 0.1, maxCitiesAdd: 1 } },
  { id: 'astronomy', name: '天文', branch: 'learning', tier: 4, cost: 54500, req: ['philosophy'], desc: '研究 +30%', effects: { researchMul: 0.3 } },
  { id: 'provincial', name: '行省制', branch: 'civic', tier: 4, cost: 53000, req: ['currency', 'philosophy'], desc: '金币 +15%，稳定 +10%，解锁民居 Lv.6（华厦），疆域 +2、城限 +1', effects: { goldMul: 0.15, stability: 0.1, houseTier: 6, zoneRangeAdd: 2, maxCitiesAdd: 1 } },
  { id: 'siege_warfare', name: '攻城术', branch: 'military', tier: 4, cost: 54500, req: ['engineering', 'iron_working'], desc: '围城进度 +35%', effects: { siegeMul: 0.35 } },
  { id: 'art_of_war', name: '兵法', branch: 'military', tier: 4, cost: 55000, req: ['tactics', 'iron_working'], desc: '军队攻击与防御各 +15%', effects: { armyAtkMul: 0.15, armyDefMul: 0.15 } },
  { id: 'gunpowder', name: '火器', branch: 'military', tier: 4, cost: 52000, req: ['siege_warfare', 'art_of_war'], desc: '军队攻击 +25%，围城 +10%', effects: { armyAtkMul: 0.25, siegeMul: 0.1 } },
  { id: 'ocean_trade', name: '远洋贸易', branch: 'trade', tier: 4, cost: 53000, req: ['navigation', 'currency'], desc: '贸易金币 +30%，金币 +15%', effects: { tradeGoldMul: 0.3, goldMul: 0.15 } },
  { id: 'maritime_league', name: '海商联盟', branch: 'trade', tier: 4, cost: 53000, req: ['ocean_trade'], desc: '贸易金币 +25%，金币 +10%', effects: { tradeGoldMul: 0.25, goldMul: 0.1 } },
];

export const TECH_BY_ID = Object.fromEntries(TECHS.map((t) => [t.id, t]));

export function techsUnlockedEffects(techIds) {
  const e = {
    foodMul: 0, woodMul: 0, stoneMul: 0, ironMul: 0, goldMul: 0, researchMul: 0,
    buildSpeedMul: 0, armyAtkMul: 0, armyDefMul: 0, siegeMul: 0, cityDefenseMul: 0,
    deathRateMul: 0, lifespanAdd: 0, tradeRangeMul: 0, tradeGoldMul: 0, seaCostReduce: 0, stability: 0,
    tradeUnlock: false, seaTravel: false,
    houseTier: 1, housingPerHouse: 0, zoneRangeAdd: 0, maxCitiesAdd: 0,
  };
  for (const id of techIds) {
    const t = TECH_BY_ID[id];
    if (!t) continue;
    for (const [k, v] of Object.entries(t.effects)) {
      if (k === 'houseTier') e.houseTier = Math.max(e.houseTier, v);
      else if (typeof v === 'boolean') e[k] = e[k] || v;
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

/** 全部科技总研究点（用于节奏校验与说明） */
export function totalTechCost() {
  return TECHS.reduce((s, t) => s + t.cost, 0);
}

