import test from 'node:test';
import assert from 'node:assert/strict';
import { collect } from '../sync/build.mjs';
import { demo } from '../sync/demo.mjs';
import { cut, join } from '../site/parts.js';
import { exportGame, importGame, template } from '../site/transfer.js';
import { writeXlsx, readXlsx } from '../site/xlsx.js';

const loaded = async () => { const { ids, ...d } = await collect(demo({ length: 50, count: 90 })); return join(Object.values(cut(d))); };
const near = (a, b) => { assert.equal(typeof a, typeof b); if (a && typeof a === 'object') { assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort()); for (const k of Object.keys(a)) near(a[k], b[k]); } else if (typeof a === 'number') assert.ok(Math.abs(a - b) <= Math.abs(a) * 1e-9 + 1e-6, `${a} ${b}`); else assert.equal(a, b); };

test('a game survives the way into Excel and back', async () => {
  const a = await loaded(), { data: b, notes } = await importGame(await exportGame(a)); assert.deepEqual(notes, []); assert.equal(b.game, 'Game mẫu');
  const real = (o) => Object.fromEntries(Object.entries(o).filter(([, p]) => p?.length)); near(real(a.series), real(b.series)); near(a.cohorts, b.cohorts); near(a.economy.Gold.wallet, b.economy.Gold.wallet); near(a.funnels, b.funnels); near(a.hourly, b.hourly); near(a.windows, b.windows); assert.equal(a.lastDay, b.lastDay);
  const pick = (d) => Object.fromEntries(Object.entries(d.split.DailyActiveUsers).map(([k, l]) => [k, Object.fromEntries(l.map((s) => [s.key, s.points]))])); near(pick(a), pick(b));
  for (const k of Object.keys(a.days)) for (const f of ['players', 'sessions', 't', 'a', 'x', 'm', 'k', 'e', 'h', 'robux']) near(a.days[k][f], b.days[k][f]);
  assert.equal(a.records.length, b.records.length); const p = a.records.find((r) => r.b.length) ?? a.records[0], q = b.records.find((r) => r.id === p.id); assert.equal(q.name, p.name); near(p.up, q.up); near(p.b.map((x) => [x.t, x.r]), q.b.map((x) => [x.t, x.r])); near(p.s.map((x) => [x.t, x.e, x.m]), q.s.map((x) => [x.t, x.e, x.m]));
});
test('people only leave with the right to see them, and only the chosen days', async () => {
  const a = await loaded(); a.named = false; const book = await readXlsx(await exportGame(a)); assert.ok(!book.has('Players')); assert.ok(!book.has('PlayerDays'));
  const from = a.lastDay - 6 * 864e5, week = await readXlsx(await exportGame(a, { from, to: a.lastDay })); assert.equal(week.get('Daily').length, 7);
});
test('files made by hand: texts for dates, comma numbers, only a few sheets', async () => {
  const head = (...t) => t.map((title) => ({ title })), { data, notes } = await importGame(await writeXlsx([{ name: 'game', head: head('Key', 'Value'), rows: [['format', 'studio-dashboard'], ['version', 1], ['name', 'Đảo Rồng 2']] }, { name: 'Daily', head: head('date', 'players', 'hours'), rows: [['2026-12-01', 10, '2,5'], ['02/12/2026', 12, 3], ['hôm qua', 1, 1]] }, { name: 'Linh tinh', head: head('a'), rows: [[1]] }]));
  assert.equal(data.id, 'dao-rong-2'); assert.deepEqual(data.series.TotalPlayTimeHours, [[Date.UTC(2026, 11, 1), 2.5], [Date.UTC(2026, 11, 2), 3]]); assert.equal(notes.length, 2);
});
test('wrong files are explained, the empty form is recognised', async () => {
  await assert.rejects(importGame(new TextEncoder().encode('hello')), /không phải file Excel/); await assert.rejects(importGame(await writeXlsx([{ name: 'X', head: [{ title: 'a' }], rows: [] }])), /thiếu sheet Game/); await assert.rejects(importGame(await template()), /chưa có ngày nào/);
});
test('text stays text: no formula, no broken XML', async () => {
  const evil = '=HYPERLINK("x")<&>\u0001"', b = await readXlsx(await writeXlsx([{ name: 'A & B', head: [{ title: 'v' }], rows: [[evil], [' đủ dấu ']] }])); assert.deepEqual(b.get('A & B').map((r) => r.v), ['=HYPERLINK("x")<&>"', ' đủ dấu ']);
});
