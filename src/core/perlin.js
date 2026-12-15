// 带种子的 2D 柏林噪声（返回 0..1，接近 Unity Mathf.PerlinNoise 的用法）
import { RNG } from './rng.js';

export class Perlin2D {
  constructor(seed) {
    const rng = new RNG(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = rng.intExclusive(i + 1);
      const t = p[i];
      p[i] = p[j];
      p[j] = t;
    }
    this.perm = new Uint8Array(512);
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
  }

  static fade(t) {
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  static grad(hash, x, y) {
    switch (hash & 7) {
      case 0: return x + y;
      case 1: return x - y;
      case 2: return -x + y;
      case 3: return -x - y;
      case 4: return x;
      case 5: return -x;
      case 6: return y;
      default: return -y;
    }
  }

  /** 原始噪声，约 -1..1 */
  noise(x, y) {
    let xi = Math.floor(x);
    let yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    xi &= 255;
    yi &= 255;
    const u = Perlin2D.fade(xf);
    const v = Perlin2D.fade(yf);
    const perm = this.perm;
    const aa = perm[perm[xi] + yi];
    const ab = perm[perm[xi] + yi + 1];
    const ba = perm[perm[xi + 1] + yi];
    const bb = perm[perm[xi + 1] + yi + 1];
    const x1 = Perlin2D.grad(aa, xf, yf) + u * (Perlin2D.grad(ba, xf - 1, yf) - Perlin2D.grad(aa, xf, yf));
    const x2 = Perlin2D.grad(ab, xf, yf - 1) + u * (Perlin2D.grad(bb, xf - 1, yf - 1) - Perlin2D.grad(ab, xf, yf - 1));
    const val = x1 + v * (x2 - x1);
    return val;
  }

  /** 0..1 */
  unit(x, y) {
    return Math.min(1, Math.max(0, this.noise(x, y) * 0.5 + 0.5));
  }
}
