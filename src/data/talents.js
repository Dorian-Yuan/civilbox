// 天赋词条定义（每人 0~多 条，影响属性/寿命/战斗/治理）
// rarity: 1 常见 / 2 少见 / 3 稀有；weight 用于生成概率
// attr: 出生时属性加成；effects: 各类乘区/加区（见 economy / battle / demography 中的读取）

export const TALENTS = [
  // —— 稀有 ——
  { id: 'divine', name: '神眷', kind: 'good', rarity: 3, weight: 1, desc: '生而蒙福，诸艺皆通', attr: { wu: 8, zhi: 8, zheng: 8, mei: 8, ye: 5, jian: 8 }, effects: { lifespan: 8 }, inherit: 0.18 },
  { id: 'genius', name: '天才', kind: 'good', rarity: 3, weight: 2, desc: '思虑通明，学一知十', attr: { zhi: 16, zheng: 5 }, effects: { research: 0.15, battleAtk: 0.04 }, inherit: 0.2 },
  { id: 'longevity', name: '长寿', kind: 'good', rarity: 3, weight: 2, desc: '气血绵长，寿数过人', attr: { jian: 8 }, effects: { lifespan: 16 }, inherit: 0.15 },
  { id: 'wargod', name: '军神', kind: 'good', rarity: 3, weight: 1.5, desc: '临阵如神，万军辟易', attr: { wu: 18, ye: 8 }, effects: { battleAtk: 0.2, battleDef: 0.08, moraleAura: 0.12 }, inherit: 0.1 },
  { id: 'sage', name: '治世之才', kind: 'good', rarity: 3, weight: 2, desc: '长于经略，百姓乐业', attr: { zheng: 16, mei: 6 }, effects: { admin: 0.15, stability: 0.1 }, inherit: 0.12 },

  // —— 少见 ——
  { id: 'strong', name: '强壮', kind: 'good', rarity: 2, weight: 5, desc: '体魄雄健，力能扛鼎', attr: { wu: 10, jian: 8 }, effects: { lifespan: 3 }, inherit: 0.2 },
  { id: 'brave', name: '勇猛', kind: 'good', rarity: 2, weight: 5, desc: '冲锋陷阵，不避刀兵', attr: { wu: 12, ye: 5 }, effects: { battleAtk: 0.14 }, inherit: 0.15 },
  { id: 'calm', name: '沉着', kind: 'good', rarity: 2, weight: 5, desc: '临危不乱，进退有度', attr: { zhi: 6, jian: 5 }, effects: { battleDef: 0.15 }, inherit: 0.15 },
  { id: 'benevolent', name: '仁厚', kind: 'good', rarity: 2, weight: 5, desc: '宽仁爱民，众望所归', attr: { mei: 10, zheng: 5 }, effects: { popularity: 0.12, stability: 0.08 }, inherit: 0.15 },
  { id: 'scholar', name: '学者', kind: 'good', rarity: 2, weight: 5, desc: '博闻强识，潜心学问', attr: { zhi: 10 }, effects: { research: 0.12 }, inherit: 0.15 },
  { id: 'eloquent', name: '辩才', kind: 'good', rarity: 2, weight: 4, desc: '言辞如刃，折冲樽俎', attr: { mei: 12, zhi: 4 }, effects: { diplomacy: 0.15 }, inherit: 0.1 },
  { id: 'ironwall', name: '铁壁', kind: 'good', rarity: 2, weight: 4, desc: '守如磐石，难撼分毫', attr: { jian: 10, wu: 4 }, effects: { battleDef: 0.12 }, inherit: 0.12 },
  { id: 'archer', name: '神射', kind: 'good', rarity: 2, weight: 4, desc: '百步穿杨，箭无虚发', attr: { wu: 8, zhi: 3 }, effects: { battleAtk: 0.12 }, inherit: 0.1 },
  { id: 'sailor', name: '航海家', kind: 'good', rarity: 2, weight: 3, desc: '惯识风涛，舟楫如履平地', attr: { zhi: 4, jian: 4 }, effects: { trade: 0.2, seaTravel: 1 }, inherit: 0.1 },
  { id: 'gardener', name: '善耕', kind: 'good', rarity: 2, weight: 4, desc: '精于农桑，仓廪常实', attr: { zheng: 4 }, effects: { food: 0.15 }, inherit: 0.12 },
  { id: 'artisan', name: '巧匠', kind: 'good', rarity: 2, weight: 4, desc: '巧手营造，物尽其用', attr: { zheng: 4, zhi: 4 }, effects: { production: 0.12 }, inherit: 0.1 },
  { id: 'pious', name: '虔诚', kind: 'good', rarity: 2, weight: 4, desc: '敬天法祖，安定人心', attr: { mei: 5, zheng: 3 }, effects: { morale: 0.08 }, inherit: 0.12 },
  { id: 'fertile', name: '多产', kind: 'good', rarity: 2, weight: 4, desc: '家门兴旺，子嗣繁盛', attr: { jian: 5 }, effects: { fertility: 0.25 }, inherit: 0.2 },
  { id: 'ironblood', name: '铁血', kind: 'good', rarity: 2, weight: 3, desc: '血性刚烈，愈战愈勇', attr: { wu: 8, jian: 5 }, effects: { battleAtk: 0.08, battleDef: 0.05 }, inherit: 0.1 },
  { id: 'beautiful', name: '美姿', kind: 'good', rarity: 2, weight: 4, desc: '仪容出众，见者倾心', attr: { mei: 15 }, effects: { popularity: 0.06 }, inherit: 0.12 },
  { id: 'diligent', name: '勤勉', kind: 'good', rarity: 2, weight: 4, desc: '夙兴夜寐，事必躬亲', attr: { zheng: 6, jian: 4 }, effects: { production: 0.08 }, inherit: 0.12 },

  // —— 缺陷 ——
  { id: 'ambitious', name: '野心家', kind: 'neutral', rarity: 2, weight: 4, desc: '志在九鼎，不安人下', attr: { ye: 20, zheng: 5, mei: 2 }, effects: { ambition: 0.3 }, inherit: 0.15 },
  { id: 'cruel', name: '暴虐', kind: 'bad', rarity: 2, weight: 3, desc: '嗜杀任性，民多畏之', attr: { ye: 15, mei: -10, wu: 5 }, effects: { battleAtk: 0.08, stability: -0.12, popularity: -0.12 }, inherit: 0.1 },
  { id: 'greedy', name: '贪婪', kind: 'bad', rarity: 2, weight: 3, desc: '聚敛无度，见利忘义', attr: { zheng: -4, mei: -5 }, effects: { gold: 0.1, stability: -0.06 }, inherit: 0.12 },
  { id: 'frail', name: '病弱', kind: 'bad', rarity: 1, weight: 6, desc: '体弱多病，寿数难长', attr: { jian: -15, wu: -6 }, effects: { lifespan: -12 }, inherit: 0.15 },
  { id: 'reckless', name: '鲁莽', kind: 'bad', rarity: 1, weight: 5, desc: '轻敌冒进，不计后果', attr: { wu: 8, zhi: -4 }, effects: { battleDef: -0.1, battleAtk: 0.05 }, inherit: 0.1 },
  { id: 'mediocre', name: '平庸', kind: 'bad', rarity: 1, weight: 5, desc: '资质平平，无甚长处', attr: { wu: -5, zhi: -5, zheng: -5, mei: -3 }, effects: {}, inherit: 0.1 },
  { id: 'oneeye', name: '独目', kind: 'neutral', rarity: 1, weight: 3, desc: '一目失明，貌陋而志坚', attr: { wu: 5, mei: -8, jian: 4 }, effects: { battleAtk: 0.04 }, inherit: 0.05 },
  { id: 'shortsight', name: '短寿', kind: 'bad', rarity: 1, weight: 4, desc: '先天不足，恐难永年', attr: { jian: -8 }, effects: { lifespan: -14 }, inherit: 0.1 },
];

export const TALENT_BY_ID = Object.fromEntries(TALENTS.map((t) => [t.id, t]));

export function talentName(id) {
  return TALENT_BY_ID[id]?.name || id;
}
