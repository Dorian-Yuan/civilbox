// 抽屉面板无闪烁同步与折叠卡状态保持工具（防止游戏运行中刷新吞掉点击或自动折起 <details>）

export const SHEET_INTERACT_GRACE_MS = 550;
export const SHEET_REFRESH_MS = 900;
export const SHEET_BATTLE_REFRESH_MS = 750;

export function accordionKey(el, index = 0) {
  if (!el) return `acc-${index}`;
  const explicit = el.dataset?.acc || el.getAttribute?.('data-acc');
  if (explicit) return explicit;
  const summary = el.querySelector?.('summary');
  const txt = summary?.textContent?.trim();
  return txt ? `sum:${txt.slice(0, 48)}` : `acc-${index}`;
}

export function captureOpenAccordions(container) {
  const open = new Set();
  if (!container?.querySelectorAll) return open;
  const list = container.querySelectorAll('details.accordion');
  list.forEach((el, idx) => {
    if (el.open || el.hasAttribute?.('open')) open.add(accordionKey(el, idx));
  });
  return open;
}

export function applyOpenAccordions(container, openSet) {
  if (!container?.querySelectorAll || !openSet || openSet.size === 0) return;
  const list = container.querySelectorAll('details.accordion');
  list.forEach((el, idx) => {
    if (openSet.has(accordionKey(el, idx))) {
      el.open = true;
      el.setAttribute?.('open', '');
    }
  });
}

export function isStaticSheet(sheet, ui) {
  if (!sheet) return true;
  if (sheet.kind === 'godbox' || sheet.kind === 'saves' || sheet.kind === 'battle' || sheet.kind === 'picker') return true;
  if (sheet.kind === 'shiji' && ui?.shijiTab === 'titles') return true;
  return false;
}

export function shouldDeferSheetRefresh({
  sheet,
  ui,
  modal = null,
  activeTag = '',
  tool = null,
  sheetDirty = false,
  pointerDown = false,
  lastInteract = 0,
  lastRefresh = 0,
  now = 0,
  hasActiveBattle = false,
}) {
  if (!sheet || isStaticSheet(sheet, ui)) return true;
  if (modal || tool) return true;
  if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return true;
  if (!sheetDirty) return true;
  // 用户正在按住卡片、刚完成点击/展开或正在滚动时，延后后台刷新，防止 DOM 重建吞掉点击
  if (pointerDown) return true;
  if (now - lastInteract < SHEET_INTERACT_GRACE_MS) return true;
  const minInterval = hasActiveBattle ? SHEET_BATTLE_REFRESH_MS : SHEET_REFRESH_MS;
  if (now - lastRefresh < minInterval) return true;
  return false;
}

/**
 * 原地增量同步 .sheet 容器的头部与正文：
 * - 先把当前展开的 <details.accordion> 映射到新 DOM 上再比对；
 * - HTML 完全一致时跳过替换，零 DOM 销毁、不吞点击、不自动折叠。
 */
export function patchSheetElement(existing, nextEl, { openSet = null, savedScroll = 0 } = {}) {
  let headChanged = false;
  let bodyChanged = false;
  if (existing.dataset?.size !== nextEl.dataset?.size) {
    existing.dataset.size = nextEl.dataset?.size || 'normal';
  }
  const oldHead = existing.querySelector('.sheet-head');
  const newHead = nextEl.querySelector('.sheet-head');
  if (oldHead && newHead && oldHead.innerHTML !== newHead.innerHTML) {
    oldHead.innerHTML = newHead.innerHTML;
    headChanged = true;
  }
  const oldBody = existing.querySelector('.sheet-body');
  const newBody = nextEl.querySelector('.sheet-body');
  if (oldBody && newBody) {
    if (openSet && openSet.size > 0) applyOpenAccordions(newBody, openSet);
    if (oldBody.innerHTML !== newBody.innerHTML) {
      oldBody.innerHTML = newBody.innerHTML;
      if (openSet && openSet.size > 0) applyOpenAccordions(oldBody, openSet);
      oldBody.scrollTop = savedScroll;
      bodyChanged = true;
    }
  }
  return { headChanged, bodyChanged };
}
