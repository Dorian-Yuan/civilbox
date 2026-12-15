# v0.5.5 布局对齐、版本号移到底部与移除口号

## 1. 起始页「世界尺寸」按钮对齐

- `.start-panel .chip-row` 改为整行等分：`display:flex; width:100%; gap:4px;` 三个尺寸按钮 `flex:1`
  并居中文字，左右边缘与上方模板网格完全一致（实测 390px 视口两者均为 [20.4, 370.0]）。

## 2. 顶部视图切换栏全宽对齐

- `.topbar .map-modes` 宽度 100%、`align-self: stretch; box-sizing: border-box;`，内部 7 个视图按钮
  等宽均分（`flex:1`，约 51px/个），左右边缘与上方时间/速度行完全对齐（实测均为 [8, 382.4]）。

## 3. 版本号移至底部 tab 上方居中（淡色）

- 顶部页签旁的版本号移除；改为 `#game-ui` 中独立的 `.version-tag.version-bottom`：
  `position: fixed; left:0; right:0; bottom: calc(var(--nav-h) + var(--safe-bottom) + 3px); text-align:center;`
  透明度 0.5，指针穿透，位于底部导航栏正上方居中（有底部面板/工具条时会被其覆盖）。
- 起始页右上角版本号保留（v0.5.5）。

## 4. 移除家族 / 同盟 / 文明阶段的口号（格言）系统

- 家族：`foundClan` 不再生成 `motto`；家族面板移除「格言」行与标题下的「口号」副标题。
- 同盟：`formAlliance` 不再生成 `motto`；同盟面板移除「盟约格言」行及副标题中的口号。
- 文明阶段：`STAGE_DEFS` 移除各阶段 `motto` 字段。
- `naming.js` 移除 `genClanMotto` / `genAllianceMotto`；旧存档中已有的 motto 字段不再展示（自然废弃）。
- 说明：`kingdom.motto` 字段实际保存的是年号纪年文本（如「祥庆十二年」），并非口号，保留用于年号显示。
