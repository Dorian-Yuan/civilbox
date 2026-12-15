# v0.10.0 灭国止战结算与海上船队像素图标

## 一、灭国后不再显示「停战议和 / 罢兵言和」

### 问题原因

- `captureCity` 攻下最后一城后调用 `checkKingdomAlive` → `finalizeKingdomEnd`，史记已记「国家灭亡」；
- 但战事对象仍为 `active`，下一次 `updateWars` 发现一方无存活国家时调用 `makePeace(..., { silent: true })`；
- 原 `makePeace` 无论 `silent` 与否都会写入 `type:'peace'`、「停战议和」、`…罢兵言和（战争名）：…`，导致亡国之后又出现罢兵言和。

### 修复

- `src/sim/war.js` 的 `makePeace` 先统计双方阵营存活国家：
  - `aliveAttackers.length === 0 || aliveDefenders.length === 0` 视为**灭国结算**（`annihilation`）；
  - 胜者保有所占城池（`keepOccupied = true`），不返还、不设休战期；
  - 战争结果摘要改为「守方覆灭，城归攻方 / 攻方覆灭，守方得存 / 两败俱伤，战事遂止」，并写入 `war.result.annihilation = true`；
  - 灭国结算不写「停战议和」「割地求和」事件；「国家灭亡」已由城破流程记录；
  - 正常和谈仍写「停战议和」；`silent: true` 的内部调用不再写议和事件。
- `updateWars` 对无存活一方的战事传 `keepOccupied: true, silent: true`，走灭国结算。
- 回归测试见 `tests/capture_plots.test.mjs`：灭国止战、正常议和与 silent 调用。

## 二、海上船队像素图标

### 船型与视觉（`src/render/ships.js`）

- 参考 WorldBox 原版船只分工：`boat_transport`（运送军队、体型更大）与 `boat_trading`（商贸船），
  重绘为 16×13 像素点阵，硬边像素描边、无圆角、无抗锯齿；木质船体固定木色，帆面取所属国家色。
- **军队运输船 `transport`**：方帆满张（国家色帆面 + 明暗边）、帆心金色十字徽记、桅顶金色小旗、两舷排桨。
- **商船 `merchant`**：米色帆面 + 国家色横条、桅顶金色小旗、船舷两侧货箱、圆钝船体。
- 像素尺寸 `boatPixelForScale`：地图缩放 ≥8 取 3px，≥4.2 取 2px，其余取 1px，保证任意缩放级别均为整数像素硬边。
- 两型船均支持水平翻转（朝向）、上下轻微浮动（`bob`）与船尾像素浪花尾迹（`wake`）。

### 渲染接入（`src/render/renderer.js`）

- **军队渡海**：征军所在瓦片为水面（浅海/近海/深海）时，以运输船图标替代陆上军阵点/方块标记；
  按当前行军/目标方向翻转，行军状态绘制尾迹；帆色与国色一致，军旗标签仍沿用。
- **海上商队**：活跃海路（`route.sea`）提取最长连续水路段（WeakMap 缓存，不写入存档），
  商船沿水路按航程定时往返（单程 4.5~22 秒，按 `route.id` 错峰），叠加于贸易视图的蓝色虚线航线上；
  非地形视图均可见商船往来，地形视图保持纯净。
- 未改动陆路商路虚线与陆上军队绘制。

## 三、版本与验证

- 版本 `0.10.0`：`src/core/version.js` / `package.json` / `sw.js`（`civilbox-v0.10.0-1`）。
- 测试新增 `tests/ships.test.mjs` 与 2 项灭国/议和回归断言，共 52 项全部通过。
- 浏览器 390×844 实测：贸易视图、国家视图与近景缩放均可见商船与运输船，外形区分清晰、像素边缘锐利。
