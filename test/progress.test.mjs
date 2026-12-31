import test from 'node:test';
import assert from 'node:assert/strict';
import * as grow from '../site/progress.js';
import { collect } from '../sync/build.mjs';
import { demo } from '../sync/demo.mjs';
import { cut, join } from '../site/parts.js';
import { exportGame, importGame } from '../site/transfer.js';

const H = 3600, near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ${b}`);
const one = (o) => ({ lv: 1, rb: 0, up: {}, a: { l: 1, r: 0, t: 0 }, d: { 1: { t: (o.hours ?? 1) * H } }, ...o });

test('the dashed line is the mean of the best 30%, chosen over the whole chart', () => {
  // ten players, player i has i + x; the best three are 7, 8, 9
  const rows = Array.from({ length: 10 }, (_, i) => new Map([[1, i + 1], [2, i + 2]])), up = grow.line(rows), low = grow.line(rows, { low: true });
  assert.deepEqual(up.map((p) => [p.x, p.n, p.mean, p.good]), [[1, 10, 5.5, 9], [2, 10, 6.5, 10]]); assert.equal(low[0].good, 2);
  // one lucky point does not make somebody the best: the steady good one is chosen at x = 1
  const steady = new Map([[1, 9], [2, 9], [3, 9], [4, 9]]), rest = [1, 2].map((v) => new Map([[1, v], [2, v], [3, v], [4, v]])); assert.equal(grow.line([new Map([[1, 10]]), steady, ...rest])[0].good, (10 + 9) / 2);
  assert.equal(grow.line([steady, ...rest, new Map([[1, 10]])].slice(0, 3))[0].good, 9);
});
test('too few players make no point, and nobody makes no chart', () => { assert.deepEqual(grow.line([new Map([[1, 1]]), new Map([[1, 2]])]), []); assert.deepEqual(grow.levelByHour([]), []); assert.deepEqual(grow.goldByHour([], true), []); });
test('level by play time counts only who has played that long, and only who is known from level 1', () => {
  const p = (hours, up) => one({ hours, up }), list = [p(2, { 2: H * .5, 3: H * 1.5 }), p(1, { 2: H }), p(1, { 2: H * 2 }), p(1, {}), { ...p(9, { 41: 60 }), a: { l: 40, r: 0, t: 0 } }], r = grow.levelByHour(list), at = (h) => r.find((x) => x.x === h);
  assert.deepEqual([at(0).mean, at(.5).mean, at(.5).n, at(1).mean], [1, 1.25, 4, 1.5]); assert.equal(at(1.5), undefined);
});
test('minutes per level: the first life only, also for somebody met later, never the unseen part before', () => {
  const list = [one({ up: { 2: 60, 3: 240 } }), one({ up: { 2: 120, 3: 240, 4: 9000 }, rt: [{ s: 300, l: 3 }], rb: 1 }), one({ up: { 2: 180, 3: 360 } }), one({ up: { 3: 50, 4: 110 }, a: { l: 2, r: 0, t: 0 } }), one({ up: { 2: 1, 3: 2 }, a: { l: 1, r: 2, t: 0 } })], r = grow.minutesPerLevel(list);
  assert.deepEqual(r.map((p) => [p.x, p.n]), [[2, 3], [3, 3]]); near(r[0].mean, 2); near(r[1].mean, (3 + 2 + 3) / 3); assert.ok(r[0].good <= 2);
});
test('rebirths by play time', () => { const list = [one({ hours: 3, rt: [{ s: H, l: 40 }, { s: 2.5 * H, l: 41 }] }), one({ hours: 3 }), one({ hours: 3, rt: [{ s: 2 * H, l: 40 }] })], r = grow.rebirthsByHour(list); near(r.find((p) => p.x === 1).mean, 1 / 3); near(r.find((p) => p.x === 3).mean, 1); assert.equal(r.find((p) => p.x === 3).good, 2); });
test('gold and gear by level: the sum up to a level, or what came at it; the unfinished level is left out', () => {
  const p = (g, lv, y) => one({ lv, l1: { 1: { g }, 2: { g: g * 2, y } } }), list = [p(10, 3, 1), p(20, 3), p(30, 3), p(40, 2)], sum = grow.byLevel(list, 'g', true), each = grow.byLevel(list, 'g', false);
  assert.deepEqual(sum.map((x) => [x.x, x.n, x.mean]), [[1, 4, 0], [2, 4, 25], [3, 3, 60]]); assert.deepEqual(each.map((x) => [x.x, x.n, x.mean]), [[1, 4, 25], [2, 3, 40]]); near(grow.byLevel(list, 'y', true).at(-1).mean, 1 / 3); assert.deepEqual(grow.byLevel(list, 's', true).map((x) => x.mean), [0, 0, 0]);
});
test('gold by hour: finished hours only', () => { const list = [1, 2, 3].map((k) => one({ hours: 2.5, hg: { 0: 10 * k, 1: 20 * k, 2: 999 } })); assert.deepEqual(grow.goldByHour(list, true).map((p) => [p.x, p.mean]), [[0, 0], [1, 20], [2, 60]]); assert.deepEqual(grow.goldByHour(list, false).map((p) => [p.x, p.mean]), [[1, 20], [2, 40]]); });
test('deaths before a boss: outgrown players apart, those who beat it unseen left out, the ones still trying told', () => {
  const cat = { maps: { D: { l: 33 } }, bosses: { K: { n: 'King', m: 'D' } } }, w = (l, x) => one({ bo: { K: { x: 0, n: 1, w: { l, x, s: 1 } } } });
  const [k] = grow.bosses([w(35, 4), w(40, 2), w(43, 0), w(44, 1), w(60, 1), w(50, 4), one({ bo: { K: { x: 3, n: 0, l: 34 } } }), one({ bo: { K: { x: 9, n: 1, o: 1 } } }), { ...w(35, 50), a: { l: 34, r: 0, t: 0 } }], cat);
  assert.deepEqual([k.fair.n, k.fair.mean, k.fair.good, k.over.n, k.over.mean, k.over.good, k.open, k.openDeaths], [3, 2, 0, 3, 2, 1, 1, 3]);
});
test('the whole way: from the record through the parts and Excel, without a name in the shared part', async () => {
  const { ids, ...d } = await collect(demo({ length: 60, count: 120 })), parts = cut(d), a = join(Object.values(parts)), { data: b, notes } = await importGame(await exportGame(a)); assert.deepEqual(notes, []); assert.ok(parts.play.records.some((p) => p.hg)); assert.equal(parts.core.catalog.bosses.DesertKing.m, 'Desert');
  const all = (x) => [grow.levelByHour(x.records), grow.minutesPerLevel(x.records), grow.rebirthsByHour(x.records), grow.byLevel(x.records, 'g', true), grow.byLevel(x.records, 'y', false), grow.goldByHour(x.records, true), grow.bosses(x.records, x.catalog)]; assert.ok(all(a).every((l) => l.length > 2)); assert.deepEqual(all(b), all(a));
});
