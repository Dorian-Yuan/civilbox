# Civilbox v0.13.0 设计与优化记录

> 在 v0.12.0 像素游戏化重构之后，对照 WorldBox 反编译源码（`PlotsLibrary.cs`、`CapturingZonesCalculator.cs`、`MapIconLibrary.cs`）完成的第二轮深度优化。

## 1. 外交谋划闭环（`alliance_join` / `stop_war`）

- **密议入盟（`alliance_join`）**：非部落、无同盟且无战事的国家，若与某未满 4 国的同盟成员国关系良好（`>= 34`），可发起 `createJoinAlliancePlot`；双方都城悬起握手气泡，24 个月后由 `launchJoinAlliancePlot` 并入该同盟。
- **密议息兵（`stop_war`）**：持久战事（`>= 9` 个月）双方国王可发起 12 个月息兵谋划，悬起绿色和鸽气泡（`dove`），期满调用 `makePeace`，亦可在气泡弹窗中由天意「推波助澜」或「悄然瓦解」干预。

## 2. 战区渐进占领与行军战术箭头

- **`capturedTileSlice`**：围城产生 `captureTicks` 后，按距城心由近及远计算已被渗入占领的城域地块比例，并以攻方国家色在地图叠加脉冲高亮。
- **`arrows_army_targets`**：在 `战争` 视角或选中征军时，由军团位置指向目标城池绘制虚线与方向箭头。
- **HUD 遮挡剔除**：`placeBox` 当锚点处于 `safeTop..safeBottom` 之外时不强行夹紧入视口，消除移动端半屏抽屉开启时底部岛屿标签上浮撞车的现象；`locateEntity` 在桌面右侧停靠窗打开时自动补偿偏移，令定位城市居中于左侧可视地图区。

## 3. 像素地貌、新城防饥荒与发布同步

- `terrain.js` 使用整数像素阶梯重写海浪、沙滩湿边、十字碎花、岩石丘陵与雪顶山岳，消除陆地地形上的矢量平滑线与局部风格割裂。
- `tryColonize` → `foundCity(..., { isColony: true })` 附带初始一级农田与更高粮食配给；`SevereFamine` 阈值提高至 `max(28, popEnd * 0.14)` 并排除人口大幅增长的非崩盘盛世君主。
- 版本升级至 **0.13.0**（SW 缓存 `civilbox-v0.13.0-1`），同步发布至 GitHub Pages（`Dorian-Yuan/civilbox` `main` 分支）。
