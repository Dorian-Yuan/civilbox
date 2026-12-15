# v0.7.0 城市占领与叛乱密谋：复刻 WorldBox 原版算法

对照只读反编译源码（`City.cs` / `SimObjectsZones.cs` / `PlotsLibrary.cs` / `Plot.cs` / `PlotManager.cs` /
`ClanManager.cs` / `DiplomacyHelpers.cs` / `SimGlobalAsset.cs`）在 civilbox 聚合模拟中复刻两套机制。

## 1. 城市占领（`src/sim/capture.js`）

原版算法要点 → 本作对应：

| 原版 | 本作 |
| --- | --- |
| 每 1 秒 `SimObjectsZones.recalc()` 统计城域内可战单位（warrior / king / leader），每单位 1 点 | 每日统计城域内战兵：守军（garrison）、进入城市领土/城下/攻城目标的征军（每名在世单位 1 点） |
| 箭塔 `building.asset.tower` 为己方 `+10` 点 | 瞭望塔按等级 `+10` 点/级（`cityTowerPoints`） |
| 仅本国与敌国单位提供控制点，盟军不计 | 仅 `army.kingdomId === city.kingdomId` 或与城主持交战国计入 |
| `_capturing_units` 中取点数最高的王国为 `top` | `stepCityCapture` 取最大控制点王国（并列取先入者） |
| 城主持有守军（`getArmy()>0`）且城域有己方控制点时 `flag=true`；`flag` 时若 `top` 为敌且 `_capture_ticks < 5` 不推进 | 同：`flag = 己方控制点 > 0 && 己方城域地面兵力 > 0`，`captureTicks < 5` 时阻止起步 |
| `top` 为己方或（`flag && 仅己方`）时 `-1/0.1s` 衰减 | `-1.4/日` 衰减（约 `-1/1.1` 与推进速率之比） |
| 无任何控制点 `-0.5/0.1s` 衰减 | `-0.7/日` 衰减（`-0.5/1.1` 比例） |
| 攻方 `top` 时 `+1+1*elapsed`/0.1s ≈ `+11/秒`，100 满 | `+1.5/日`，100 满（约 67 日） |
| 第三国势力最大且与 `being_captured_by` 敌对：`-0.5/0.1s` | `-0.7/日` |
| 第三国与 `being_captured_by` 非敌对：仍为 `being_captured_by` 推进 | 同 |
| `finishCapture`：清空状态、结束守军（`removeSoldiers`）、城归攻方；非主战盟国攻取时按 `findKingdomToJoinAfterCapture` 判归主战领袖或攻取者（邻接判定） | `finishCityCapture`：结束城下战役（攻方胜）、`findKingdomToJoinAfterCapture` 选受城国、`captureCity` 完成移交/解散守军/战争记录 |
| 城破后新主 `capturedFrom(old)`，旧主失城 | `captureCity` 写入 `war.occupied`、分数（主攻方视角 ±22）、`reign.citiesGained/citiesLost/suppressedRebellions` |

城下战役期间攻守双方单位按各自兵力计入控制点（与原版战斗中仍在计点一致）；城破后由 `finishCityCapture`
以攻取方为胜方结算该城战役；守军每月补员后若超过攻方，战局会重新转入对守方有利的衰减。

`captureInfo`（每城快照）供地图与面板显示：控制点列表、最高王国、己方地面兵力、箭塔点、当前占领值。

## 2. 叛乱密谋（`src/sim/plots.js`）

- **影响力**：对应 `ClanManager.updatePointsGain`，仅家族成员积累：`1 + 魅力/4`，国王 `+4`，城主 `+2`，上限 10000。本作按月结算一次（约 13~20/月，约 2~3 年积满 500）。
- **发起**：对应 `tryPlotRebellion` / `basePlotChecks`：城主非国王、年龄 > 18、不在任何密谋中、影响力 ≥ 500（扣除 500），且满足原版 `check_launch`：
  1. 都城存在；
  2. 立国年数 > 15（`rebellions_min_age`）；
  3. 起事城非都城且人心思变（忠诚度 < 48，对应 `!isHappy()`）；
  4. 城守军 ≥ 10（`rebellions_min_warriors`）；
  5. 城守军 ≥ 都城守军 × (1 − 不满城数 × 0.1)（`rebellions_unhappy_mod`）；
  6. 本国不是进行中起义战事的主守方；
  7. 若本国城数 ≤ 6，须城数 > 本国城数上限（`maxCitiesFor`）；
  8. 同国同时只容一起自立密谋。
- **谋划期**：`PlotAsset.time_needed_months = 24` → 720 日。密谋对象写入 `world.plots`（持久化），进度按世界时间自然流逝；`stepPlotsDaily` 每日校验存续（`PlotManager.checkIsRunning`）：首领在世、城市与旧国存续、首领仍在旧国且未称王、支持者同国在世；不满足即「密谋败露」取消。
- **期满举旗**（`Plot.updateProgress` → `DiplomacyHelpers.startRebellion`）：
  - 由密谋首领（支持者中 `(武力+智谋)/2` 最高者）接掌城市并称王，新建国家继承约七成科技（`splitInheritTechs`）；
  - 若旧国已有以自己为主攻的起义战事则新国加入守方，否则旧国为主攻、新国为守方开战（`declareWar`，`mainAttackerId`/`mainDefenderId` 记录主战方）；
  - 支持者城市归附新国；随后从新国相邻的旧国城池（不含旧国都城）逐座拉拢，至多 `min(新国剩余城数容量, floor(旧国余城数/3))` 座。
- **神盒「挑唆叛乱」**：仍走密谋流程（24 个月后举旗），可越过起事条件与影响力门槛；同一国已有密谋、都城或仅一城时不可用。

## 3. 战争与行军配套修正

- `threatensCity`：敌方征军仅在围攻本城、以本城为进攻目标逼近、进入我方/中立地界逼近或正在城下交战时才算威胁；修复两军各自驻守邻近城市时互相回防、长期对峙不出战的问题。
- 战役行军速度提升至平地 0.45 格/日（沙地 0.34、丘陵 0.24、航海 0.72、非航海涉水 0.28；本国领土 ×1.25、航海 ×1.15），使征军能在 8~42 个月战事周期内抵达并参与攻城。
- 战争分数改为按主攻方视角：守方攻取城市 `-22`，攻方 `+22`；`war.js` 记录 `mainAttackerId`/`mainDefenderId`；`makePeace` 归还失地时按该城在本战中的战前归属处理，避免数度易手时被末次记录误导。

## 4. 界面

- 地图：被围攻/占领中城市显示虚线圈与进度条「占领 N%」（填色为攻方国色）；密谋中的非都城在城头显示火种标记；都城标签状态字优先「围城中」→「密谋中」→「人心思变」；城市名旁色块同步。
- 城市面板：敌军占领中（百分比）、兵临城下、城主密谋自立（进度、约 N 月后举事）提示，替代旧「围城进度」。
- 国家面板：新增「密谋」栏（密谋城市 · 城主 · 约 N 月后举事 · 进度%）。
- 军队面板：目标城被本方占领时显示「占领进度」。

## 5. 测试与版本

- 新增 `tests/capture_plots.test.mjs` 8 项：控制点/箭塔权重/占满归攻方、无兵衰减、盟军归主、和谈按战前归属归还、原版起事条件、500 影响力与 720 日谋划期满、首领身故中止、神盒挑唆进入密谋期。
- `npm test`：41 项全通过。
- 版本 `0.7.0`，SW 缓存 `civilbox-v0.7.0-1`；同步更新 CHANGELOG/README。
