# v0.5.6 家族人数上限（参考 WorldBox 原版）与国家标签方案对照图

## 1. 家族人数上限：对照 WorldBox 反编译实现

参考 `world_box_0229_mod_prj/Doc/decompiled/assembly-csharp-publicized/Clan.cs`、`ClanManager.cs`、
`CityBehProduceUnit.cs`、`CityBehCheckLeader.cs`、`KingdomBehCheckKing.cs`：

- 原版 `Clan.getMaxMembers() = 10 + level_bonus[clan_members]`，家族 1~5 级对应成员上限
  **10 / 12 / 14 / 16 / 20**；`addUnit` 达到上限即拒绝加入。
- 原版家族每 `300 × level` 个时间单位积累 1 级经验（最高 5 级）。
- 原版只有国王与城主会创立家族（`newClan(...).addUnit(...)`），并非随机名人开族（v0.3.0 已对齐）。
- 原版生育时 `checkGreatClan` 仅从国王/城主父母处继承家族（双城主随机抽签），且受成员上限约束。

本版落地：

- `src/entities/clan.js` 新增 `getClanLevel`、`getClanMaxMembers`（10/12/14/16/20）、
  `updateClans`（每月经验 +1，达到 300×等级升级并记「家族兴旺」编年）。
- `addToClan` 加入人数上限检查（`opts.force` 仅用于君主入皇族）；移除旧「按人数算等级」逻辑。
- `foundClan` 收拢子嗣与生育入族（`demography.js`）均受上限约束：父母皆有家族时只从尚有空额的家族中
  50/50 抽签；一方有家族且未满则随该族；两族皆满则不入族（随父姓）。
- 家族面板与名录显示 `在世成员/上限`；神盒「归宗入族」满员时提示「已满（上限 N 人）」。
- 诊断（种子 42 / 128×192 / 5 支人群 / 80 年）：72 个存活家族，平均 9.7 人，最高 12 人（2 级家族），
  0 个超限家族；等级分布 1 级 30、2 级 38、3 级 4。
- 新增测试「家族人数上限参考原版」，测试总数 33 项。

## 2. 国家标签方案对照图

`docs/mockups/` 下生成 4 个方案的单图与 2×2 对照总图（基于 55 年真实世界地图）：

- `tag-option-A.png` 方案 A · 轻量单行铭牌：国名·都城 + 人口/军队图标同行，单行窄牌（约 24px 高），全部国家显示。
- `tag-option-B.png` 方案 B · 无底板国名 + 数据小字：国名大字 + 人口/军队小字，无底板仅羊皮纸色柔边。
- `tag-option-C.png` 方案 C · 国色旗签：整块国色底牌 + 反差文字，约前 8 国完整旗签，余下用无底板国名。
- `tag-option-D.png` 方案 D · 深木金边铭牌：深木底 + 鎏金边 + 国色色带 + 亮化国色标题，重点国家完整铭牌，其余无底板国名。
- `compare-all.png` 四方案 2×2 对照总图。
