// 地图相机：平移、缩放、视口换算
export class Camera {
  constructor() {
    this.x = 0; // 世界坐标（瓦片单位）中的视图中心
    this.y = 0;
    this.scale = 6; // 每瓦片像素
    this.vw = 1;
    this.vh = 1;
    this.mapW = 1;
    this.mapH = 1;
    this.minScale = 1.2;
    this.maxScale = 30;
  }

  setViewport(w, h) {
    this.vw = Math.max(1, w);
    this.vh = Math.max(1, h);
  }

  setMap(w, h) {
    this.mapW = w;
    this.mapH = h;
  }

  fitAll(padding = 12) {
    const sx = (this.vw - padding * 2) / this.mapW;
    const sy = (this.vh - padding * 2) / this.mapH;
    this.scale = Math.max(0.8, Math.min(sx, sy));
    this.minScale = Math.max(0.8, Math.min(sx, sy) * 0.9);
    this.x = this.mapW / 2;
    this.y = this.mapH / 2;
  }

  clampView() {
    const margin = 4; // 允许少量越界
    const halfW = this.vw / (2 * this.scale);
    const halfH = this.vh / (2 * this.scale);
    if (halfW * 2 >= this.mapW + margin * 2) this.x = this.mapW / 2;
    else this.x = Math.min(this.mapW + margin - halfW, Math.max(-margin + halfW, this.x));
    if (halfH * 2 >= this.mapH + margin * 2) this.y = this.mapH / 2;
    else this.y = Math.min(this.mapH + margin - halfH, Math.max(-margin + halfH, this.y));
  }

  panPixels(dx, dy) {
    this.x -= dx / this.scale;
    this.y -= dy / this.scale;
    this.clampView();
  }

  zoomAt(screenX, screenY, factor) {
    const before = this.screenToWorld(screenX, screenY);
    const next = Math.min(this.maxScale, Math.max(this.minScale, this.scale * factor));
    if (next === this.scale) return;
    this.scale = next;
    const after = this.screenToWorld(screenX, screenY);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
    this.clampView();
  }

  centerOn(wx, wy, scale = null) {
    if (scale != null) this.scale = Math.min(this.maxScale, Math.max(this.minScale, scale));
    this.x = wx;
    this.y = wy;
    this.clampView();
  }

  worldToScreen(wx, wy) {
    return {
      x: (wx - this.x) * this.scale + this.vw / 2,
      y: (wy - this.y) * this.scale + this.vh / 2,
    };
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.vw / 2) / this.scale + this.x,
      y: (sy - this.vh / 2) / this.scale + this.y,
    };
  }

  /** 可见瓦片范围（含边界余量） */
  visibleTiles() {
    const a = this.screenToWorld(0, 0);
    const b = this.screenToWorld(this.vw, this.vh);
    return {
      x0: Math.max(0, Math.floor(a.x) - 1),
      y0: Math.max(0, Math.floor(a.y) - 1),
      x1: Math.min(this.mapW - 1, Math.ceil(b.x) + 1),
      y1: Math.min(this.mapH - 1, Math.ceil(b.y) + 1),
    };
  }
}
