// 谥号评议（参照史记 mod 的 22 级多维度优先级规则精简适配到 Civilbox 的统计口径）
import { RNG, hashSeed } from '../core/rng.js';
import { TITLE_INFO, ANCESTOR_TITLES } from '../data/titles.js';

const CONQ_WU = 10;
const CONQ_XIANG = 5;
const CONQ_XUAN = 4;
const CONQ_WEI = 3;

/**
 * record: {
 *   kingId, name, startYear, endYear, ageAtDeath, cause, diedInBattle,
 *   citiesStart, citiesEnd, popStart, popEnd, warCount, battlesWon, battlesLost,
 *   citiesGained, citiesLost, capitalLost, capitalRecovered, famineDeaths,
 *   rebellions, suppressedRebellions, peakPrestige, reachedEmpire, talents,
 *   isFounder, isLast, kingdomEnded, avgStability, eraBase
 * }
 * kingdom: 王国对象（用于判断是否帝国）
 */
export function evaluatePosthumous(world, kingdom, record) {
  const ctx = buildContext(kingdom, record);
  const rng = new RNG(hashSeed(`posthumous|${kingdom.id}|${record.name}|${record.startYear}|${record.endYear}`));
  const rank = ctx.Empire ? '帝' : '王';

  // 开国第一任：无严重结局时，默认在太祖/高祖/武王/文王中四选一
  if (ctx.IsFounder && !ctx.Severe) {
    let base;
    if (ctx.PopBoom && !ctx.BigExp && ctx.W <= 2 && ctx.Conq === 0) {
      base = ctx.Empire ? '高祖' : '文王';
    } else if (ctx.BigExp || ctx.Exp || ctx.W >= 3 || ctx.Conq >= 1) {
      base = ctx.Empire ? '太祖' : '武王';
    } else {
      base = ctx.Empire ? '高祖' : '文王';
    }
    return finish(base, rank, ctx, true);
  }

  // 第二任：满足太宗条件直接授予
  if (ctx.IsSecond && !ctx.IsLast && ctx.Empire && ctx.R >= 6 && !ctx.BigLoss && !ctx.PopCrash && !ctx.Evil && !ctx.Mad && !ctx.Stupid
    && (ctx.BigExp || ctx.Exp || ctx.Conq >= 1 || ctx.Suppressed || ctx.PeakPrestige >= 70)) {
    return finish('太宗', rank, ctx, true);
  }

  const candidates = [];
  const add = (base, tier, order = 50) => {
    if (!candidates.some((c) => c.base === base)) candidates.push({ base, tier, order });
  };

  // —— 灾难覆盖层 ——
  if (ctx.IntenseWar && ctx.PopCrash) add('炀', 1, 20);
  if (ctx.Evil && ctx.RegularWar && ctx.PopCrash) add('厉', 1, 25);
  if (ctx.Stupid && (ctx.BigLoss || ctx.PopCrash || ctx.Broken)) add('惑', 1, 30);
  if (ctx.CapitalLost && !ctx.CapitalRecovered) add('幽', 1, 32);
  if (ctx.SevereFamine && (ctx.PopCrash || ctx.FamineRatio >= 0.16 || ctx.BigLoss) && !(ctx.PopBoom && !ctx.BigLoss)) add('荒', 1, 35);
  if (ctx.IsLast && ctx.KingdomEnded && (ctx.BigLoss || ctx.CapitalLost)) add('愍', 1, 40);
  if (ctx.ChildKing && ctx.R <= 6) add('冲', 1, 45);

  // —— 明显功业层 ——
  if (ctx.W >= 2 && (ctx.BigExp || ctx.Conq >= CONQ_WU) && ctx.W >= 3) add('武', 2, 10);
  if ((ctx.BigExp || ctx.Exp || ctx.Conq >= CONQ_XIANG) && ctx.W >= 3 && !ctx.BigLoss) add('襄', 2, 12);
  if (ctx.PopBoom && !ctx.BigLoss && !ctx.LostBorder) add('文', 2, 15);
  if (ctx.Suppressed) add('定', 2, 18);
  if (ctx.PeakPrestige >= 85 && !ctx.BigLoss && !ctx.LostBorder && ctx.W >= 2) add('桓', 2, 19);
  if (ctx.IntenseWar && ctx.Hold && !ctx.BigLoss) add('壮', 2, 22);
  else if (ctx.RegularWar && ctx.Hold && !ctx.BigLoss && !ctx.LostBorder) add('壮', 2, 24);
  if (ctx.HighStability && ctx.W >= 3 && ctx.Hold && !ctx.BigLoss) add('毅', 2, 26);
  if ((ctx.BattlesWon >= 6 || ctx.Conq >= CONQ_WEI) && ctx.W >= 2 && !ctx.BigLoss && !ctx.PopCrash) add('威', 2, 28);
  if ((ctx.Exp || ctx.Conq >= CONQ_XUAN) && ctx.W >= 3 && !ctx.BigLoss) add('宣', 2, 30);
  if (ctx.RecoveredLoss) add('宣', 2, 31);
  if (ctx.RecoveredLoss) add('景', 2, 32);
  if (ctx.GloryStarted && !ctx.BigLoss && !ctx.LostBorder) add('昭', 2, 34);
  if (ctx.R >= 10 && ctx.PeacefulWar && (ctx.Colonized >= 1 || ctx.DP > 40)) add('成', 2, 36);
  if (ctx.R >= 6 && ctx.PeacefulWar && ctx.DP > 30) add('景', 2, 38);
  if (ctx.Peaceful && ctx.R >= 6) add('惠', 2, 40);
  if (ctx.HighStability && ctx.R >= 6 && ctx.PeacefulWar) add('靖', 2, 41);
  if ((ctx.LongReign || ctx.VeryLong) && ctx.PeacefulWar) add('宁', 2, 42);
  if (ctx.HighStability && ctx.R >= 6) add('顺', 2, 43);
  if (ctx.IsRen) add('仁', 2, 44);
  if (ctx.PopSteady && ctx.HighStability && ctx.Peaceful && !ctx.BigLoss) add('懿', 2, 45);

  // —— 中等/守成层 ——
  if (ctx.Wise || ctx.Peaceful) add('献', 3, 10);
  if (ctx.DiedInBattle) {
    add('烈', 2, 46);
    add('悼', 3, 30);
    add('殇', 3, 40);
  }
  if (ctx.Hold && ctx.PeacefulWar && ctx.R >= 6) add('平', 3, 12);
  if (ctx.Hold && ctx.PeacefulWar) add('僖', 3, 14);
  if (ctx.VeryShort || ctx.ShortReign) {
    if (ctx.Wise || ctx.Peaceful) add('怀', 3, 20);
    add('哀', 3, 30);
  }
  if (ctx.DiedInBattle) add('烈', 3, 35);

  // —— 失德/衰败层（仅无显著功业时兜底） ——
  if (ctx.Evil) add('厉', 4, 10);
  if (ctx.Broken || ctx.LowStability) add('灵', 4, 15);
  if (ctx.SevereFamine) add('荒', 4, 20);
  if (ctx.UnrecoveredLoss > 0 || ctx.BigLoss) add('闵', 4, 25);
  if (ctx.Stupid) add('幽', 4, 30);
  add('质', 9, 99);

  // 无显著功业/失德时，守成者优先给温和的守成谥号
  if (!candidates.some((c) => c.tier <= 3)) {
    if (ctx.R >= 6 && ctx.PeacefulWar) add('平', 3, 5);
    else if (ctx.ChildKing) add('冲', 3, 6);
    else add('质', 3, 90);
  }

  candidates.sort((a, b) => a.tier - b.tier || a.order - b.order);
  const topTier = candidates[0].tier;
  const pool = candidates.filter((c) => c.tier === topTier);
  const pick = rng.weighted(pool, (c) => 1 / (c.order + 1));
  return finish(pick.base, rank, ctx, false);
}

function finish(base, rank, ctx, ancestor) {
  let title;
  if (ancestor || base === '太宗' || base === '太祖' || base === '高祖') title = base;
  else title = base + rank;
  const info = TITLE_INFO[base];
  const note = ANCESTOR_TITLES[base] || info?.desc || '';
  const group = info?.group || (base === '太宗' ? '开创' : '中平');
  return { title, base, rank, group, note, ctx };
}

function buildContext(kingdom, r) {
  const R = Math.max(0, (r.endYear ?? r.startYear) - r.startYear);
  const DC = (r.citiesEnd ?? r.citiesStart) - r.citiesStart;
  const DP = (r.popEnd ?? r.popStart) - r.popStart;
  const PopRate = r.popStart > 0 ? DP / r.popStart : 0;
  const W = Math.max(0, r.warCount || 0);
  const age = r.ageAtDeath ?? 35;
  const traits = new Set(r.talents || []);

  const c = {
    R, DC, DP, PopRate, W,
    Conq: r.citiesGained || 0,
    Colonized: r.coloniesFounded || 0,
    BattlesWon: r.battlesWon || 0,
    BattlesLost: r.battlesLost || 0,
    FamineDeaths: r.famineDeaths || 0,
    FamineRatio: r.popEnd > 0 ? (r.famineDeaths || 0) / r.popEnd : 0,
    PeakPrestige: r.peakPrestige || 0,
    AvgStability: r.avgStability ?? 60,
    IsFounder: !!r.isFounder,
    IsSecond: r.index === 1,
    IsLast: !!r.isLast,
    KingdomEnded: !!r.kingdomEnded,
  };
  c.Empire = !!r.reachedEmpire || kingdom?.stage === 'empire';
  const bigExp = DC >= 4;
  const exp = DC >= 2 && DC <= 3;
  const hold = DC >= -1 && DC <= 1;
  const lostBorder = DC >= -3 && DC <= -2;
  const bigLoss = DC <= -4;
  c.BigExp = bigExp;
  c.Exp = exp;
  c.Hold = hold;
  c.LostBorder = lostBorder;
  c.BigLoss = bigLoss;
  c.PeacefulWar = W <= 2;
  c.RegularWar = W >= 3 && W <= 5;
  c.IntenseWar = W >= 6;
  c.VeryShort = R < 2;
  c.ShortReign = R >= 2 && R <= 5;
  c.LongReign = R >= 21 && R <= 35;
  c.VeryLong = R >= 36;
  c.ChildKing = age <= 16 && R <= 6;
  c.PopBoom = DP > 40 && PopRate >= 0.5;
  c.PopSteady = DP > 30 && PopRate >= 0.2 && PopRate < 0.5;
  c.PopStable = Math.abs(DP) <= 40 || (DP > 0 && PopRate < 0.2);
  c.PopCrash = DP < -40 && PopRate <= -0.2;
  c.SevereFamine = (r.famineDeaths || 0) >= Math.max(28, (r.popEnd || 0) * 0.14) || (c.FamineRatio >= 0.14);
  c.CapitalLost = !!r.capitalLost;
  c.CapitalRecovered = !!r.capitalRecovered;
  c.Suppressed = (r.suppressedRebellions || 0) > 0;
  c.HadRebellion = (r.rebellions || 0) > 0;
  c.Broken = c.HadRebellion && !c.Suppressed && (bigLoss || c.PopCrash);
  c.HighStability = c.AvgStability >= 70;
  c.LowStability = c.AvgStability < 35;
  c.Evil = traits.has('cruel');
  c.Wise = traits.has('genius') || traits.has('scholar') || traits.has('sage');
  c.Peaceful = traits.has('benevolent') || traits.has('pious') || traits.has('calm');
  c.Stupid = traits.has('reckless') || traits.has('mediocre');
  c.Mad = traits.has('reckless') && (bigLoss || c.PopCrash);
  c.DiedInBattle = !!r.diedInBattle;
  c.GloryStarted = c.PeakPrestige >= 70;
  c.IsRen = c.Peaceful && PopRate >= 0.05 && !c.PopCrash;
  c.UnrecoveredLoss = (r.citiesLost || 0) - (r.citiesRecovered || 0) > 0 ? (r.citiesLost || 0) - (r.citiesRecovered || 0) : 0;
  c.RecoveredLoss = (r.citiesRecovered || 0) > 0;
  c.Severe = c.IsLast || (c.UnrecoveredLoss > 0) || c.CapitalLost || bigLoss || lostBorder || c.PopCrash || c.SevereFamine || c.Broken || c.Evil || c.Mad || (c.HadRebellion && !c.Suppressed);
  return c;
}
