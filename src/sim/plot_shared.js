// 谋划（Plot）共享定义：宣战 / 结盟 / 自立等长期谋划的周期、存取、首领定位与样式映射
// 参考 WorldBox Plot / PlotsLibrary：各方国王或城主在行动前先进入一段谋划期，并在地图上顶着气泡图标

// 原版 PlotAsset.time_needed_months 默认 24 个月；本作 30 日/月，即 720 日
export const PLAN_PLOT_MONTHS = 24;
export const PLAN_PLOT_DAYS = PLAN_PLOT_MONTHS * 30;

/** 原版 plot_power = (warfare + intelligence) * 0.5 */
export function plotPower(person) {
  return Math.round((((person?.attr?.wu ?? 40) + (person?.attr?.zhi ?? 40)) * 0.5));
}

export function ensurePlots(world) {
  if (!world.plots) world.plots = [];
  if (!world.plotById) world.plotById = new Map(world.plots.map((p) => [p.id, p]));
}

export function registerPlot(world, plot) {
  ensurePlots(world);
  world.plots.push(plot);
  world.plotById.set(plot.id, plot);
}

export function removePlot(world, plot) {
  if (!world.plots) return;
  const i = world.plots.indexOf(plot);
  if (i >= 0) world.plots.splice(i, 1);
  if (plot && plot.id != null) world.plotById?.delete(plot.id);
}

/** 某人是否已身处任何进行中的谋划（国王/城主同一时间只谋一事） */
export function personHasActivePlot(world, personId) {
  if (personId == null) return false;
  return (world.plots || []).some((p) => {
    if (!p || p.state !== 'active') return false;
    return p.initiatorPersonId === personId || (p.supporters || []).includes(personId);
  });
}

/**
 * 谋划气泡锚定的城市：
 * - 自立谋划：起事城主所在城市（原版每个支持者头顶各一只气泡）
 * - 宣战 / 结盟：谋划国王当前都城（“在国王那里”）
 */
export function plotAnchorCityIds(world, plot) {
  if (!plot) return [];
  const ids = [];
  const add = (cid) => {
    if (cid != null && !ids.includes(cid)) ids.push(cid);
  };
  const supporterIds = (plot.supporters && plot.supporters.length) ? plot.supporters : [plot.initiatorPersonId];
  if (plot.type === 'rebellion') {
    for (const pid of supporterIds) {
      const p = world.getPerson(pid);
      if (p && p.alive && p.cityId) add(p.cityId);
    }
    if (!ids.length) add(plot.initiatorCityId);
  } else {
    for (const pid of supporterIds) {
      const p = world.getPerson(pid);
      if (!p || !p.alive) continue;
      const k = world.getKingdom(p.kingdomId);
      if (k && k.alive) add(k.capitalCityId);
    }
    if (!ids.length) {
      const k = world.getKingdom(plot.initiatorKingdomId);
      if (k && k.alive) add(k.capitalCityId);
      else add(plot.initiatorCityId);
    }
  }
  return ids;
}

export function plotTitle(type) {
  if (type === 'war') return '整军备战';
  if (type === 'alliance') return '密议结盟';
  if (type === 'alliance_join') return '密议入盟';
  if (type === 'rebellion') return '密谋自立';
  if (type === 'stop_war') return '密议息兵';
  return '谋划';
}

export function plotIconName(type) {
  if (type === 'war') return 'sword';
  if (type === 'alliance' || type === 'alliance_join') return 'handshake';
  if (type === 'rebellion') return 'fire';
  if (type === 'stop_war') return 'dove';
  return 'info';
}

export function plotAccentColor(type) {
  if (type === 'war') return '#9c342c';
  if (type === 'alliance' || type === 'alliance_join') return '#2f6b4f';
  if (type === 'rebellion') return '#a94f24';
  if (type === 'stop_war') return '#4d8c6a';
  return '#8a5a1e';
}

export function plotProgress(world, plot) {
  if (!plot) return 0;
  const elapsed = Math.max(0, (world.dayIndex ?? 0) - (plot.createdDay ?? 0));
  const maxDays = Math.max(1, plot.progressMaxDays || PLAN_PLOT_DAYS);
  return Math.min(1, elapsed / maxDays);
}

export function plotMonthsLeft(world, plot) {
  if (!plot) return 0;
  const elapsed = Math.max(0, (world.dayIndex ?? 0) - (plot.createdDay ?? 0));
  const maxDays = Math.max(1, plot.progressMaxDays || PLAN_PLOT_DAYS);
  return Math.max(0, Math.ceil((maxDays - elapsed) / 30));
}
