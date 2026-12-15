# v0.6.2 PWA 像素图标

## 问题

此前 `manifest.webmanifest` 只有 `assets/icon.svg` 一项，iOS Safari 的「添加到主屏幕」不使用 SVG 图标，
也没有 `apple-touch-icon` 链接，导致 PWA 安装后缺少规范图标。

## 新增图标（`assets/icons/`）

以 64×64 像素画原生绘制后整数倍放大，风格与游戏内一致（深木 + 鎏金边框、像素王冠、绿岛与海洋）：

- `icon-512.png`（512×512，8× 整数放大，带深木/金边）
- `icon-192.png`（192×192，3× 整数放大）
- `maskable-512.png`（512×512，满幅无边框，适配 Android maskable 裁切）
- `apple-touch-icon.png`（180×180，由无边框版缩放，iOS 自动圆角裁切）
- `icon-32.png`（32×32 favicon）

## 接入

- `manifest.webmanifest`：icons 增加 192/512（any）、512（maskable），保留 SVG 后备。
- `index.html`：`apple-touch-icon` 180×180、PNG favicon 32/192。
- `sw.js`：CORE 预缓存全部图标，缓存版本 `civilbox-v0.6.2-1`。
- 已重新部署 GitHub Pages。
