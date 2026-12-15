// 通用小工具
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (t) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
export const dist = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);
export const round1 = (n) => Math.round(n * 10) / 10;

export function formatInt(n) {
  const v = Math.round(n);
  return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatPop(n) {
  if (n >= 10000) return (n / 10000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + '万';
  return formatInt(n);
}

/** 整数转中文数字（用于年号纪年，遵循命名 mod 的写法） */
export function numberToChinese(number) {
  const n = Math.floor(number);
  if (n <= 0) return '零';
  if (n === 1) return '一';
  const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  if (n < 10) return digits[n];
  if (n === 10) return '十';
  if (n < 20) return '十' + digits[n % 10];
  if (n < 100) {
    const tens = Math.floor(n / 10);
    const rem = n % 10;
    return digits[tens] + '十' + (rem > 0 ? digits[rem] : '');
  }
  if (n < 1000) {
    const hundreds = Math.floor(n / 100);
    const rem = n % 100;
    let res = digits[hundreds] + '百';
    if (rem > 0) {
      if (rem < 10) res += '零' + digits[rem];
      else if (rem < 20) res += '一十' + (rem % 10 > 0 ? digits[rem % 10] : '');
      else res += numberToChinese(rem);
    }
    return res;
  }
  if (n < 10000) {
    const thousands = Math.floor(n / 1000);
    const rem = n % 1000;
    let res = digits[thousands] + '千';
    if (rem > 0) {
      if (rem < 100) res += '零' + numberToChinese(rem);
      else res += numberToChinese(rem);
    }
    return res;
  }
  return String(n);
}

export function eraYearString(year) {
  if (year <= 1) return '元';
  return numberToChinese(year);
}

export function eraText(baseEra, year) {
  return `${baseEra}${eraYearString(year)}年`;
}

export function pairKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function capitalize(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export function deepClone(obj) {
  return typeof structuredClone === 'function' ? structuredClone(obj) : JSON.parse(JSON.stringify(obj));
}

export function pickWeighted(rng, items, weightOf) {
  let total = 0;
  for (const it of items) total += Math.max(0, weightOf(it));
  if (total <= 0) return rng.pick(items);
  let r = rng.next() * total;
  for (const it of items) {
    r -= Math.max(0, weightOf(it));
    if (r <= 0) return it;
  }
  return items[items.length - 1];
}

/** 中位数 */
export function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
