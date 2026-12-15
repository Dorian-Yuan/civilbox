# v0.6.1 屏幕常亮（Wake Lock）与 GitHub Pages 部署

## 1. 屏幕常亮

- 顶部 HUD 右下新增像素太阳图标按钮 `.wake-btn`（36×36，与速度组同高对齐），点击切换：
  - 使用 Screen Wake Lock API（`navigator.wakeLock.request('screen')`，iOS 16.4+ Safari / PWA 支持）；
  - 开启后按钮高亮金色并提示「屏幕常亮已开启」，关闭后释放并提示；
  - 偏好写入 `localStorage.civilbox_wake`；切回前台且处于游戏界面时自动重新申请，进入起始页时释放；
  - 浏览器不支持或申请失败（如非 HTTPS）时提示「不支持/不可用」并回退关闭状态。
- 说明：仅保持屏幕常亮，使游戏在前台持续演化；切到其他 App / 锁屏后仍受 iOS 后台挂起限制。

## 2. GitHub Pages 部署

- 新增仓库根 `.nojekyll`（避免 Jekyll 处理）。
- 部署内容仅包含运行所需静态文件：`index.html`、`manifest.webmanifest`、`sw.js`、`.nojekyll`、`assets/`、`styles/`、`src/`；
  不包含 README、CHANGELOG、AGENTS、docs、tests、scripts、package.json 等开发/代理相关文件。
- 所有资源均为相对路径，Service Worker 与 manifest 使用相对作用域，可直接运行在 `https://<用户>.github.io/civilbox/` 子路径下。
