import { World } from '../src/world/world.js';
import { spawnBand } from '../src/controls/creation.js';
import { advanceDays } from '../src/sim/simulation.js';
import { landComponents } from '../src/world/map_ops.js';

export function pickLandSpots(w, count = 4, minDist = 14, maxY = null) {
  const comp = landComponents(w.map);
  const big = comp.islands.slice().sort((a, b) => b.size - a.size)[0];
  if (!big) return [];
  const spots = [];
  for (let k = 0; k < 200 && spots.length < count; k++) {
    const t = big.tiles[Math.floor(big.tiles.length * ((k * 0.137) % 1))];
    const x = t % w.width;
    const y = Math.floor(t / w.width);
    if (maxY != null && y > maxY) continue;
    if (w.map.owner[t] !== -1) continue;
    if (spots.every((s) => Math.hypot(s.x - x, s.y - y) > minDist)) spots.push({ x, y, t });
  }
  return spots;
}

export function makeTestWorld({ seed = 42, width = 96, height = 144, templateId = 'continent', bands = 4, years = 0 } = {}) {
  const w = World.create({ templateId, width, height, seed });
  const spots = pickLandSpots(w, bands);
  for (const s of spots) spawnBand(w, s.t, 36, { timer: 6 });
  if (years > 0) advanceDays(w, Math.round(360 * years));
  return w;
}
