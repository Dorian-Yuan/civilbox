# Civilbox 技术架构 v0.1.0

## 技术栈

- 纯前端：原生 ES Modules + Canvas 2D + 原生 DOM/CSS；零第三方运行时依赖、零构建步骤。
- 字体：本地内嵌 Fusion Pixel 12px Proportional Simplified Chinese（OFL-1.1），78 个 unicode-range woff2 分片。
- 测试：Node 内置 `node:test`（25 项）；开发期用 Playwright 移动视口（390×844）验收。
- PWA：`manifest.webmanifest` + `sw.js`（HTML/CSS/JS 网络优先，静态资源缓存优先，离线回退）。

## 模块地图

```
core/     rng（可序列化 mulberry32）· perlin（种子柏林噪声）· util · constants（地形/阶段/角色/季节）
data/     naming_data（提取自 ChineseName mod）· naming（生成规则）· talents · buildings · techs ·
          stages · map_templates · colors · titles
world/    world（持久状态 + 运行时索引/事件总线/序列化）· mapgen（WorldBox 高度图移植）·
          map_ops（邻接/地形判定/岛屿连通）· pathfinding（A*，陆/海）
entities/ person（个体/属性/天赋/战斗基础）· clan · city（建城/领地块/建筑占位/移交）· kingdom（国力/关系/加冕）
sim/      simulation（日/月/年编排）· economy · demography · building_ai · city_ai · research · stages ·
          trade · diplomacy · armies · battle · formation · war · plots · succession · lifecycle · events
history/  posthumous（谥号评议）· shiji（编年/榜单/统计/人物/家族查询）
controls/ creation（撒人→队伍→落地建国）· godbox（神盒宏观能力）
render/   camera · terrain（程序化地形烘焙）· sprites（建筑像素插画）· renderer（主渲染/标记/命中测试）
save/     codec（typed array base64）· persistence（IndexedDB / 内存回退 / 导入导出 / 自动存档）
ui/       app（控制器：状态/事件/输入/主循环/工具与选择器）· views（全部 HTML 渲染）· icons（12×12 像素图标）
```

## 数据模型摘要

- `World`：持久键 `PERSIST_KEYS` 序列化；运行时 Map 索引（kingdomById/cityById/personById/...）由 `rebuildIndexes()` 重建。
- 地图：`heights/main/top/trees/snow` 为 Uint8Array，`owner/building` 为 Int32Array，`road` Uint8Array；
  `owner[i] = cityId`（-1 无主），`building[i] = buildingId`（-1 无，-2 施工预留）。
- 人：`people[]` 为在世个体（swap-remove + `__idx` 索引）；显赫者死亡归档到 `history.persons` 与 `archiveById`。
- 城市：`tiles[]` 与 `map.owner` 保持同步；`pop` 与在世居民一一对应（月度人口系统校核）；
  `resources{}`、`production{}` 缓存给 UI；`buildProject` 单工程推进；`policy{}` 营建令。
- 王国：`cities[]`、`treasury`、`techs[]`、`research`、`prestige/stability`、`reign`（当前君主治世统计）、
  `history.kings[]`（含谥号评议结果）、`eraBase/eraYear`。
- 战争：`wars[]` 含 active/score/battles(战报对象)/casualties/occupied/result；
  `armies[]`（field/garrison，units 持 pid/isLeader/hp/atk/def/morale）；`world.battles[]` 为进行中战役（持久化）。
- 交易：`routes[]`（a/b、aGives/bGives、path、sea、active）；`tradeAgreements[]` 存储 `a|b` 键。
- 外交关系：`relations{key:value}`（-100..100）、`truces{}`、`vassals{}`、`marriages[]`、`alliances[]`。

## 模拟编排

- 日步：`runDay(world, {skipBattles?})` → 日期推进 → `stepBands`（流民倒计时落地）→ `stepArmiesDaily`
  （行军/围城/接战触发）→ `updateBattles(dt)`（无头测试默认 0.2s/日；浏览器由帧循环实时推进）。
- 月步（`runMonthly`）：经济 → 王国经济 → 人口 → 营建 → 领土扩张 → 殖民 → 研究 → 贸易 →
  王国维护 → 外交 → 叛乱 → 军务 AI → 战争推进 → 阶段检查 → 年号刷新。
- 年步（`runYearly`）：年龄更新 → 历史峰值/荣耀/榜单评分 → 年号刷新。
- 浏览器主循环（`ui/app.js`）：`paused/speed` → 累积天数（1x=20 天/秒，最高 8x，每帧最多 16 步）→
  实时推进战役（倍率 1.5–3.2）→ 每 3 年且无战役时自动存档；HUD 日期轻刷新、抽屉 600ms 节流刷新、输入聚焦时暂停重绘。

## 渲染

- 相机：`Camera`（世界↔屏幕、平移/缩放、可见瓦片范围、fitAll 全图适配）。
- 地形：`getTerrainCanvas` 按地图一次性烘焙整张离屏画布（自适应分辨率 ≤~4.6M 像素）：
  逐像素基底色+颗粒、逐瓦片纹理（水波/浪花/沙点/湿边/草叶/小花/丘陵弧线/山脊雪顶）、树木。
- 政治覆盖层：按 `world.__mapVersion` 缓存 1px/瓦片领土淡彩 + 边界线段分组（国界/城市界/外边界）+ 势力标签重心。
- 动态层每帧：贸易路线（贸易模式）、建筑精灵（缩放≥4.2；按 y 排序）、城市标记/标签（像素羊皮纸药丸）、
  王国大字（24px 缩放≥4.5 否则 12px）、流民点、征军阵型站位/兵力徽标/行军虚线、战役个体点/像素短剑战标/战力条、
  选中光圈、工具笔刷圆。
- 命中测试：战役 → 征军 → 流民 → 城市（领土归属→最近中心）。
- 字体：Canvas 亦使用像素字体；地图 UI 文本 12/24px 整倍数。

## 存档

- `world.toJSON()`：仅序列化持久键；地图 typed array 转 base64。
- `save/`：IndexedDB `civilbox_db/saves`（id 主键；`meta` 摘要 + `json` 字符串）；Node/无 IDB 环境自动使用内存 Map 回退。
- 自动存档：`auto_1` 覆盖前先把旧档复制到 `auto_2`；手动存档 id `save_<timestamp>`；导出格式 `civilbox-save`。
- 导入：校验 format → `World.fromJSON` → 重建索引/恢复 RNG 状态 → 可无缝继续演化（测试覆盖）。

## 界面架构

- `ui/app.js`：应用状态 `ui`（tab/sheet/stack/mapMode/speed/paused/tool/selection/...）、事件委托
  （`data-action`）、弹层（confirm/prompt/custom）、工具流（startTool→advanceTool→picker/输入 →applyToolTarget→endTool）、
  画布指针（单指平移/笔刷绘制/点击、双指缩放）、事件卷轴横幅、自动存档、主循环。
- `ui/views.js`：全部视图字符串生成（起始、顶栏、底栏、工具条、抽屉、世界/史记/神盒/名录/存档、
  国家/城市/家族/人物/军队/战争/战役、选择器、弹层）。
- `ui/icons.js`：12×12 像素点阵位图 + 路径合并输出 `<svg shape-rendering="crispEdges">`；Canvas 复用 `drawPixelIcon`。
- 样式：`tokens.css`（像素色盘/字体/字号/间距/边框）→ `base.css` → `components.css` → `app.css` → `pixel.css`（像素主题覆盖）。

## 测试

`npm test`（Node 内置测试）覆盖：
- 命名：命名池规模、姓/名不共用字、国名/城名去重与叠字、家族名格式、战争/联盟模板、年号去重与中文纪年。
- 地图：自然模板集合、全部模板地形合法性与陆地比例、同种子确定性、WorldBox 高度带阈值。
- 模拟：撒人落地建国、45 年阶段/科技/家族/商路/史记/君主谥号、战役发生、同种子确定性、存档往返、
  人物死亡与继承结构。
- 战斗：阵型点位形状、30v30 实际减员、方阵对长蛇杀伤更多、精锐 10 人方阵可击败 30 人长蛇、同种子确定性。
- 神盒：能力白名单、赐福/种族法则、城市分/移交/迁都/改名/改色/边界、家族王位能力、外交战争操作。

## 扩展约定

- 新增模拟系统：优先放在 `sim/`，通过 `simulation.js` 编排；写回 World 持久字段，保持可序列化（不存函数/Map 引用）。
- 新增 UI：颜色/字号/边框/间距必须使用 `tokens.css` 变量；保持像素硬边风格与层级（大数字 24px / 正文 12px）。
- 新脚本/交付工具：文件名带版本号（如 `serve-v0.1.1.mjs`），保留历史版本并同步 CHANGELOG。
