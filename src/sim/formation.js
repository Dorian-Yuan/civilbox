// 军阵：把一个军队的个体点阵排成方阵/横阵/长蛇/楔形/圆阵
const SP = 0.62;

export const FORMATIONS = {
  block: { id: 'block', name: '方阵', cohesion: 0.95, morale: 100, desc: '密集方阵，正面厚实、两翼可护' },
  line: { id: 'line', name: '横阵', cohesion: 0.75, morale: 95, desc: '两列横排，接敌面最宽' },
  column: { id: 'column', name: '长蛇', cohesion: 0.9, morale: 78, desc: '两列纵行，行军迅捷但易被各个击破' },
  wedge: { id: 'wedge', name: '楔形', cohesion: 0.75, morale: 92, desc: '前锋尖锥，利于凿穿' },
  circle: { id: 'circle', name: '圆阵', cohesion: 0.8, morale: 96, desc: '环形防御，四面皆可应战' },
};

export const FORMATION_IDS = Object.keys(FORMATIONS);

/** 生成以 (0,0) 为中心的阵型点位（x 横向，y 纵深） */
export function formationOffsets(n, formation = 'block') {
  const out = [];
  if (n <= 0) return out;
  if (formation === 'line') {
    const cols = Math.ceil(n / 2);
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / cols);
      const col = i % cols;
      out.push({ dx: (col - (cols - 1) / 2) * SP, dy: (row - 0.5) * SP });
    }
  } else if (formation === 'column') {
    const rows = Math.ceil(n / 2);
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / 2);
      const col = i % 2;
      out.push({ dx: (col - 0.5) * SP, dy: (row - (rows - 1) / 2) * SP });
    }
  } else if (formation === 'wedge') {
    let placed = 0;
    let row = 0;
    while (placed < n) {
      const width = Math.min(n - placed, row + 1);
      for (let c = 0; c < width; c++) {
        out.push({ dx: (c - (width - 1) / 2) * SP, dy: (row - 0.5) * SP - 0.5 });
      }
      placed += width;
      row++;
    }
    // 以整体中心偏移回中
    const cy = out.reduce((s, o) => s + o.dy, 0) / out.length;
    for (const o of out) o.dy -= cy;
  } else if (formation === 'circle') {
    const radius = Math.max(0.85, (n * SP) / (2 * Math.PI));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = i === 0 ? 0 : radius;
      out.push({ dx: Math.cos(a) * r, dy: Math.sin(a) * r });
    }
  } else {
    // block：从前往后逐排满编，末排不足者置于后方（保证正面宽度）
    const cols = Math.ceil(Math.sqrt(n * 1.15));
    const rows = Math.ceil(n / cols);
    for (let i = 0; i < n; i++) {
      const rowFromFront = Math.floor(i / cols);
      const col = i % cols;
      const row = rows - 1 - rowFromFront;
      const rowCount = Math.min(cols, n - rowFromFront * cols);
      out.push({ dx: (col - (rowCount - 1) / 2) * SP, dy: (row - (rows - 1) / 2) * SP });
    }
  }
  return out;
}

/** 阵列点位旋转到朝向 angle（本地 y 轴为纵深/后方，x 为横向） */
export function placeOffsets(offsets, cx, cy, angle, jitter = 0, rng = null) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return offsets.map((o) => {
    // 横向 (-sin, cos)，纵深 (cos, sin) 且后方为 +dy
    const jx = jitter && rng ? (rng.next() - 0.5) * jitter : 0;
    const jy = jitter && rng ? (rng.next() - 0.5) * jitter : 0;
    return {
      x: cx + o.dx * -sin + o.dy * cos + jx,
      y: cy + o.dx * cos + o.dy * sin + jy,
    };
  });
}
