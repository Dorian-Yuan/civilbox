import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestWorld } from './helpers.mjs';
import { updateTrade, isCapitalRoute } from '../src/sim/trade.js';

test('都城与每座下属城市之间都有专属商路权，且不占用普通商路容量', () => {
  const w = makeTestWorld({ seed: 1, width: 128, height: 192, bands: 4, years: 20 });
  const k = w.kingdoms.find((x) => x.alive && x.cities.length >= 4) || w.kingdoms.find((x) => x.alive && x.cities.length >= 2);
  assert.ok(k, '应有至少两座城市的国家');
  const cities = k.cities.map((id) => w.getCity(id)).filter((c) => c && c.alive);
  assert.ok(cities.length >= 2);
  const cap = w.getCity(k.capitalCityId);
  assert.ok(cap && cap.alive);
  // 只保留贸易科技并变成城邦阶段（普通商路基础容量 1，且移除集市额外容量）
  k.stage = 'city';
  k.techs = ['trade'];
  for (const c of cities) {
    c.buildings = (c.buildings || []).filter((b) => b.type !== 'market');
    if (!c.local) c.local = {};
  }
  w.routes = [];
  w.routeById = new Map();
  updateTrade(w);

  const subs = cities.filter((c) => c.id !== cap.id);
  for (const city of subs) {
    const route = w.routes.find((r) => r.active
      && ((r.a === cap.id && r.b === city.id) || (r.a === city.id && r.b === cap.id)));
    assert.ok(route, `${cap.name} 与下属 ${city.name} 之间应有都城商路`);
    assert.equal(route.capitalRoute, true);
    assert.equal(isCapitalRoute(w, route), true);
    assert.equal(isCapitalRoute(w, route, city), true);
  }
  const incident = w.routes.filter((r) => r.active && (r.a === cap.id || r.b === cap.id));
  const exempt = incident.filter((r) => isCapitalRoute(w, r));
  assert.ok(exempt.length >= subs.length, '每座下属城市都应有一条都城专属商路');
  const normal = incident.filter((r) => !isCapitalRoute(w, r));
  // 城邦阶段无集市时普通商路容量 = 1；都城商路不占这 1 条额度
  assert.ok(normal.length <= 1, `普通商路数（${normal.length}）不得超过基础容量 1`);
  assert.ok(incident.length > 1, '都城商路权不计入普通容量约束');
});
