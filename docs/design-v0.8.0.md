# v0.8.0 原版建城、职官任命与人口算法

对照只读反编译源码（`CityPlaceFinder.cs`、`TileZone.cs`、`CityBehCheckSettleTarget.cs`、
`CityBehCheckCitizenTasks.cs`、`City.cs`、`CityBehCheckLeader.cs`、`KingdomBehCheckKing.cs`、
`BehaviorTaskCityLibrary.cs`、`UnitGroup.cs`、`CityBehCheckArmy.cs`、`CityBehProduceUnit.cs`、
`ActorBase.cs`、`BaseStatsLibrary.cs`）将建城、城主/将军任命、出征统领与人口增减对齐原版，并按本作移动端地图规模做等比适配。

## 1. 建城（`src/sim/city_sites.js` + `src/sim/city_ai.js` + `src/controls/creation.js`）

### 1.1 在哪建城（原版 `CityPlaceFinder` / `TileZone.canStartCityHere`）

| 原版 | 本作 |
| --- | --- |
| 地图 256 格宽、行政区 8×8 地块（64 格）；`canStartCityHere`：`hasCity()==false`、`tilesWithGround>=64`、整区无丘陵 | 地图宽 128 格（原版一半），行政区等比缩为 4×4（`CITY_ZONE_SIZE=4`）；整格 16 块须全部为可居平地（沙地/低地/高地），不得含丘陵、山地、水域；整格无主（`map.owner===-1`） |
| 所在岛屿格数 ≥300 | 所在岛屿陆地格数 ≥300（`CITY_SITE_MIN_ISLAND_TILES=300`） |
| 从所有城市边界区沿陆地连通区扩散 4 层行政区（`num=3` 循环实际标记 4 层）标记 `good_for_new_city=false` | 以现有城市占用的行政区为源，沿有陆地的行政区做 4 邻域 BFS，按地图比例缩放为 1 层（`CITY_SITE_EXCLUDE_RINGS=1`）；圈内格不可建城 |
| 新城市落成时占据该区及 8 邻空区（3×3 区） | 仍沿用本作 `foundCity` 的半径圈地（`radius:2`），但被领土触及的行政区整格视为已占用，后续不可建城 |

### 1.2 何时建城（原版 `CityBehCheckSettleTarget` / `CityBehCheckCitizenTasks` / `City.needSettlers`）

- `needSettlers`：立城不足 5 年，或人口不足 22（且非“屋多无人”的空城）→ 该城需要移民迁入。
- 派移民/殖民者的条件（`canSendSettlers`）：
  1. 国家不在任何战争中（原版 `!kingdom.hasEnemies()`）；
  2. 本城立城 ≥5 年；
  3. 本城人口 >30；
  4. 本城未被围攻/占领中。
- 目标选择顺序（`tryColonize`）：
  1. **同国需要移民的城市优先**（原版 `findCityForMigration`）：可达（同岛或航海可达）且人口 <22 或立城 <5 年的同国城市；每次迁入至多 7 名 16~60 岁成年平民（`settler` 岗位上限 7），母城保留至少 22 人；冷却 2~5 个月。
  2. **新建城市**：须国家城数未达 `maxCitiesFor` 上限；`findColonySiteForCity` 先在同岛可建城格中随机选择（原版 `findZoneForCityOnTheSameIsland2`），同岛无地时若有航海术再取可渡海抵达的最近远岛格（原版 `findZoneForCityOnFarIsland`）；每次至多 7 户，携少量物资（粮15%/木20%/石10%，各有上限）；新邑进入 10~24 个月安定期（对应原版 `settlerTargetTimer` 100~400 世界时 ≈20~80 月的紧凑化）。
- 新邑至少 3 人方立城主（原版 `CityBehCheckLeader` `pCity.units.Count < 3` 不立城主）；城主按皇族优先规则任命。
- 创世迁徙队（`settleBand`）不再在出生点附近随意筑城：须在同岛最近的合法可建城格（`findCitySiteForInitialBand`）落地；同岛无合法格时并入 40 格内最近城市。迁徙队以家庭为单位生成（父母 + 成年子女 + 幼童），开国者优先选择有成年同姓子嗣的家长。

## 2. 职官：君主 / 城主 / 将军（`src/sim/succession.js`、`src/entities/kingdom.js`）

### 2.1 城主任命（原版 `CityBehCheckLeader`）

- 门槛：城至少 3 人、城主空缺、城未被占领。
- `chooseLord`：
  1. **皇族优先**：遍历全国皇族在世成员，排除君主、城主、将军、王储、士兵及在军者，16 岁以上，按年齿从长到幼选任（原版 `sortUnitByAge`）；若皇族成员在他城，由 `assignLord` 迁入本城（原版 `actor.joinCity(pCity)`）。
  2. **无可用皇族**：从本城未入族平民（`role==='citizen'`、非在军、非王储）中按政务/魅力/武力/智谋/年龄择贤；上任时 `foundClan` 开宗立族，成为新的显赫家族（原版 `newClan(leader)`）。
  3. 实在没有未入族平民时才从本城非皇族族人中选；仍无人则城主空缺（待后续补任）。
- `assignLord` 保证互斥：君主不可兼任（返回 false）；若现任将军则先卸去将军职；若在他城任城主则先卸去；写入 `city.lordId` 与城志。

### 2.2 将军制度（用户规则 + 原版选贤逻辑）

- 每城人口 ≥100 可设 **1 名**将军（`city.generalId`，每城至多一员，`ensureCityGeneral`）。
- 人选与城主同逻辑（`chooseGeneralForCity`）：
  1. 优先全境皇族在世成员（18~58 岁，非君主/城主/将军/王储/在军），按武力/健康/智谋/野心/年龄择优；
  2. 无可用皇族时，从本城未入族平民中择优，上任自动开宗立族；
  3. 没有合格人选则空缺，待下次补任。
- 互斥：
  - `assignGeneral` 拒绝君主与城主（含其他城城主），自动卸去其旧将军职；转任城主/君主/王储时 `assignLord` / `crownKing` / `designateHeir` 自动卸去将军或城主职并即刻补任原城空缺。
  - 君主、城主、将军三者角色互斥，同一人不会同时占两职。
- 单城之国：开国皇族通常包含君主 + 至少两名成年皇族；城主与将军依次由皇族出任，因此一城之国若皇族人口足够，不会产生其他显赫家族；皇族人口不足时才按上述规则提拔平民立族（例外）。

### 2.3 将军统军出征（用户规则）

- `chooseFieldGeneral`：只能从各城 `city.generalId` 指向的在任、在世、未随军、未在战斗的将军中选（补任满百人城市后再选）。无可用将军则不出兵，**不再生成无将之师**。
- `raiseFieldArmy`：以将军所在城为集结地，将军本人作为主将单位随军出城（`leaderId` = 将军，`army.units[isLeader]`），从本城优先、其余城池补齐至基本编制（每城至少可征 8 人）；人数不足解散时将军归城保留原职。
- 战时补员只补入已在外的征军，不会让同一将军留在城内再派新一波；一位将军同时只能带一支征军（前军在役则 `chooseFieldGeneral` 排除该将军）。
- 主将阵亡：战役结算从幸存者中推举接任者（`endBattle`），若本城将军空缺则接任者补任本城将军并迁入；非战斗死亡时 `handleGeneralDeath` 清缺并即刻 `ensureCityGeneral` 补任。
- 征军解散/归城（`disbandArmy`）：将军若仍是本城在任将军则保留 `general` 身份与 `city.generalId`，归城后可再次统领下一波；否则解职为平民。

## 3. 人口增减（`src/sim/demography.js`，参考 `CityBehProduceUnit` / `ActorBase.calculateFertility`）

- **住房门槛**：住房总量仅由建成的民居提供（`fx.housing`），`housingFree = max(0, housingTotal - pop)`；无民居或 `housingFree==0` 时停止生育（原版 `isCityCanProduceUnits` 要求 `housingFree>0` 且存在民居）。
- **食物门槛**：城市不得处于饥荒（`foodShortage<=0`）且存粮 ≥1；每次成功生育从 `city.resources.food` 消耗 `BIRTH_FOOD_COST=1`（原版每次生育消耗一份城市食物）。
- **尝试上限**：每月尝试次数以 `floor(pop/7)+1` 为参考（原版 `randomInt(1, population/7+1)`），并受住房空位与可支付食物数封顶。
- **父母与冷却**：父母须为 16 岁以上在世男女（男 16~58、女 16~46），且距上次生育已满 `BIRTH_COOLDOWN_MONTHS=8` 个月（原版 `had_child_timeout` 8 个月冷却）；每次成功生育同时更新父母 `lastChildMonth`。
- **子嗣上限衰减**：父亲或母亲已有子女数达到 4（君主 +2，即 6）后生育概率减半（原版 `max_children`）。
- **概率**：基础 85% × 种族法则的生育率/增长率修正（上限 95%）；保留随机性并受种子复现控制。
- **家族归属**：对应原版 `checkGreatClan`：出生时若父母一方为君主，优先入君主之族；否则一方为城主优先入城主之族；其余按既有规则在父母家族间抽签（均受家族人数上限约束）。
- **人口一致**：死亡、饥荒、迁徙、战争、任命调任等都会增减个体；`updateDemography` 每月结束统一按城市在世人数校正 `city.pop`。
- **死亡与饥荒**：沿用年龄/病亡 hazard 与缺粮减员；缺粮时无新生儿。

## 4. 界面

- 城市面板副标题：`城主 X · 将军 Y`（人口满百却无将显示「将军空缺」）。
- 国家面板治下城市行：`城主 X · 将军 Y · N人`。
- 军队面板：征军统军者标为「将军」，守军仍标「主将」；出征提示「以 X 将军为将，自 Y 征发 N 人出征」。
- 建城、上任、出征等日志沿用既有事件类型，不新增小字说明。

## 5. 测试与版本

- 新增 `tests/founding_leadership_pop.test.mjs` 5 项：
  1. 建城选址：完整平地行政格、无丘陵、岛屿 ≥300 格、占用格及邻圈不可再建城；
  2. 建城时机：交战/立城 <5 年/人口 ≤30 不建城，条件满足后建城且殖民队 ≤7 户；
  3. 单城之国君主/城主/将军同出皇族且无其他显赫家族；三者互斥；满 100 人方设将军；
  4. 出征必由在任将军统领并随军出城；无可用将军不出兵；归城仍任将军；
  5. 人口：无民居/无粮不生育，有房有粮生育并消耗食物、父母进入 8 个月冷却、冷却结束后可再生育，人口与在世居民数一致。
- 适配既有测试（叛乱密谋测试世界按新规则扩至 6 城；50 年演化检查外交关系而非强求商路），`npm test` 共 46 项全部通过。
- 版本 `0.8.0`，SW 缓存 `civilbox-v0.8.0-1`；同步更新 CHANGELOG/README。
