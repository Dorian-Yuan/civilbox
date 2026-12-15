# v0.11.0 谋划系统与国王气泡图标（宣战 / 独立 / 结盟）

## 参考原版机制

- WorldBox `Plot.cs` / `PlotsLibrary.cs`：`rebellion / new_war / alliance_create` 等 Plot 的
  `time_needed_months` 默认 24 个月，期满才执行；`PlotManager.hasPlotsFor` 限制同一人物同时只谋一事；
  谋划在 `MapIconLibrary.drawPlots / drawPlotIcon` 中以 speech bubble 绘制在每个支持者头顶，
  `transition_animation` 产生呼吸式缩放动画，完成/中止后 `on_removal_plots` 保留数秒淡出。
- 本作将 30 日/月 × 24 月 = **720 日** 作为谋划期，并把国王谋划气泡锚定在其当前都城；
  自立谋划沿用原版由城主发起，气泡锚定在起事城（领主所在城）。

## 谋划类型与生命周期

### 公共（`src/sim/plot_shared.js`）

- `PLAN_PLOT_MONTHS = 24`、`PLAN_PLOT_DAYS = 720`；`plotPower`（武力+智谋的一半）。
- `registerPlot / removePlot / ensurePlots`：写入 `world.plots` 与 `world.plotById`（随存档持久化）。
- `personHasActivePlot`：国王/城主作为发起者或支持者已身处谋划时不可再谋新事。
- `plotAnchorCityIds`：自立 → 支持者/起事城主所在城；宣战/结盟 → 谋划国王当前都城。
- `plotIconName / plotAccentColor`：war = 刀剑 / 朱红；alliance = 握手 / 松绿；rebellion = 火种 / 赭橙。
- `plotProgress / plotMonthsLeft`：面板与呼吸节奏共用。

### 宣战谋划 `war`（`diplomacy.createWarPlot`）

- 月度 AI 满足宣战条件后不再立刻 `declareWar`，而是由国王发起整军备战（24 个月）；
- 谋划期间校验：国王在世且仍为该国君主、双方国家存续且仍有城、尚未交战、无休战；
- 期满 `plots.launchPlot` 执行 `declareWar(world, 发起国, 目标国, warType)`；中断则移除且不记议和/宣战。

### 结盟谋划 `alliance`（`diplomacy.createAlliancePlot`）

- 双方均非部落、关系 ≥32、无同盟、未交战，且两位国王均无进行中的谋划；
- 双方国王同为谋划支持者，两只握手气泡分别悬在两国都城；
- 谋划期间校验：两位国王均在世且仍为各自君主、两国均无同盟、未交战、关系 ≥12；
- 期满执行 `formAlliance`（关系 ≥72 则为神圣同盟）；任一方另结同盟/国王身故/同盟关系变化则中止。

### 自立谋划 `rebellion`（`plots.createRebellionPlot`）

- 既有规则保持不变：城主需 500 影响力、国龄 >15 年、非都城人心思变、守军 ≥10 且压过都城守军、
  小国超过城数上限；谋划 24 个月期满举旗独立并爆发起义战事；
- 统一接入谋划周期、气泡与 `plotEnded` 事件。

### 结束事件

- `plotStarted`：谋划开始；`plotFinished`：期满执行成功；`plotCancelled`：条件失效中止；
- `plotEnded`（新增）：统一携带 `{ plot, state:'finished'|'cancelled', cityIds }`，供渲染器生成对勾/叉号残影；
- 史记记录：谋划开始 `整军备战 / 密议结盟 / 密谋自立`（importance 1，不弹横幅）；
  期满仍由 `宣战 / 缔结同盟 / 密谋败露 / 举旗独立` 记载（importance 2，弹卷轴横幅）。

## 像素气泡（`src/render/plot_bubbles.js` + `renderer.js`）

- 尺寸随缩放：`plotBubbleMetrics(scale)` 在 `scale ≥ 6` 时用 2px 图标，其余 1px；外层深木描边、
  羊皮纸底、顶部亮边与 1px 鎏金内框，底部像素尾尖指向城市；
- **呼吸动态**：`phase = (sin(2π·t/period + seed)+1)/2`，`grow = round(phase × 2·ip)` 使气泡框以整数像素
  周期性扩张/回缩，尾尖固定故气泡向上“吸气”；外圈金色光晕厚度与透明度同步脉冲；谋划进度越接近期满，
  周期由 1150ms 缩短至约 770ms；
- 完成/中止残影：替换为绿色 `check` 或红色 `close` 图标，上浮约 15px 并在 2.2s 内淡出；
- 标签避让：在国名/城名 `placeBox` 之前把气泡包络框推入 `occupied`，保证都城标签与气泡不重叠；
- 点击命中：气泡矩形加入 `labelHits`，宣战/结盟点开谋划国，自立点开起事城。

## 面板

- 国家概览「谋划」栏：列出本国发起或他国针对本国的谋划（`整军备战 / 敌国备战 / 密议结盟 / 密谋自立`），
  显示剩余月数与进度百分比，位于国策加成与治下城市之间；
- 城市面板：若城市为谋划锚点（都城或起事城），在概览顶部以提示条显示谋划类型、进度与剩余月数。

## 验证

- `tests/kingdom_plots.test.mjs`：宣战谋划 24 月期满宣战与中止、结盟谋划双都城气泡/期满缔结与中止、样式与锚点映射；
- `tests/plot_bubbles.test.mjs`：呼吸扩张像素差、描边/羊皮纸/鎏金/主题色、完成对勾与中止叉号残影；
- `npm test` 共 58 项通过；浏览器 390×844 实测政治视图全局与缩放视图：三类气泡清晰可辨、呼吸动画运行、标签避让、点击打开面板及期满后对勾残影均正常。
