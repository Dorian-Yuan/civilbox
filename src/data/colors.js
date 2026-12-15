// 国家配色盘（清新明亮、相互区分）
export const KINGDOM_COLORS = [
  { name: '朱砂', hex: '#D9534F' },
  { name: '琥珀', hex: '#E08A2E' },
  { name: '藤黄', hex: '#C9A227' },
  { name: '橄榄', hex: '#7A9A3D' },
  { name: '翠绿', hex: '#3F9B6B' },
  { name: '青碧', hex: '#2F9C95' },
  { name: '天青', hex: '#3E86C4' },
  { name: '靛蓝', hex: '#4C63B6' },
  { name: '紫藤', hex: '#8A6BC7' },
  { name: '玫红', hex: '#C95C8E' },
  { name: '赭石', hex: '#A86A4B' },
  { name: '松绿', hex: '#2F7A5C' },
  { name: '湖蓝', hex: '#3A9FB5' },
  { name: '赭黄', hex: '#B8873C' },
  { name: '砖红', hex: '#B5533C' },
  { name: '藕荷', hex: '#A475A8' },
  { name: '苔绿', hex: '#5E8C4A' },
  { name: '群青', hex: '#4169A8' },
  { name: '珊瑚', hex: '#E07A5F' },
  { name: '墨绿', hex: '#3C6E5A' },
  { name: '金褐', hex: '#9C7A3C' },
  { name: '蓝紫', hex: '#6E6DB0' },
  { name: '蔷薇', hex: '#B85C6E' },
  { name: '青铜', hex: '#8C7B4B' },
];

export function nextKingdomColor(usedHexes) {
  const used = new Set(usedHexes || []);
  for (const c of KINGDOM_COLORS) {
    if (!used.has(c.hex)) return c;
  }
  // 配色盘用尽：生成色相偏移的新颜色
  const i = used.size;
  const hue = (i * 47) % 360;
  return { name: '新色', hex: hslToHex(hue, 52, 48) };
}

export function hslToHex(h, s, l) {
  s /= 100;
  l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const toHex = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
}

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return {
    r: parseInt(v.slice(0, 2), 16),
    g: parseInt(v.slice(2, 4), 16),
    b: parseInt(v.slice(4, 6), 16),
  };
}

export function rgba(hex, alpha = 1) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

export function mixHex(hexA, hexB, t) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const m = (x, y) => Math.round(x + (y - x) * t);
  const toHex = (x) => x.toString(16).padStart(2, '0');
  return `#${toHex(m(a.r, b.r))}${toHex(m(a.g, b.g))}${toHex(m(a.b, b.b))}`;
}
