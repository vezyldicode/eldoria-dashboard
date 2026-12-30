import test from 'node:test';
import assert from 'node:assert/strict';
import { collect, problems } from '../sync/build.mjs';
import { demo } from '../sync/demo.mjs';
import { encrypt, decrypt } from '../sync/crypto.mjs';
import { deriveKey, open } from '../site/crypto.js';
import { aggregate, playerIn } from '../site/telemetry.js';
import { Model } from '../site/model.js';
import { UNIVERSE, MAX_PLAYER_READS } from '../sync/config.mjs';

const DAY = 864e5, D = 20000, at = (day, h = 0) => day * 86400 + h * 3600;
const people = [
  { id: 1, name: 'a', f: at(D), l: at(D + 1), lv: 9, b: [{ t: at(D, 5), r: 100 }, { t: at(D + 9), r: 999 }], up: { 2: 100 }, mp: { Forest: 0 }, s: [{ m: 'Forest' }],
    d: { [D]: { n: 1, t: 3600, a: 1800, x: 2, h: { 5: 3600 }, gi: 10, go: 4, k: { Goblin: 2 }, m: { Forest: { t: 3000, a: 1500, d: 2, q: 1 }, Eldoria: { t: 600, a: 300 } } }, [D + 1]: { n: 2, t: 600, a: 600, h: { 6: 600 }, m: { Forest: { t: 600, a: 600, q: 2 } } } } },
  { id: 2, name: 'b', f: at(D + 1), l: at(D + 1), lv: 1, b: [], up: { 2: 300 }, mp: { Forest: 50 }, d: { [D + 1]: { n: 1, t: 1200, a: 1200, m: { Forest: { t: 1200, a: 1200 } } } } },
];

test('a period counts people once and adds their time per map', () => {
  const r = aggregate(people, D, D + 1, { now: at(D + 30) }), forest = r.maps.find((m) => m.id === 'Forest');
  assert.deepEqual([r.players, r.sessions, r.seconds, r.active, r.deaths], [2, 4, 5400, 3600, 2]);
  assert.deepEqual([forest.t, forest.p, forest.d, forest.q], [4800, 2, 2, 3]);
  assert.equal(forest.t / forest.p, 2400);
  assert.equal(r.pay.robux, 100); // the purchase nine days later is outside
  assert.equal(r.life.left, 2); assert.equal(r.life.pace[0].median, 200); assert.equal(r.hours[D * 24 + 5], 3600);
});
test('days outside the period do not count', () => {
  const p = playerIn(people[0], D + 1, D + 1);
  assert.deepEqual([p.days, p.sessions, p.seconds, p.robux, p.favourite], [1, 2, 600, 0, 'Forest']);
});
test('what the sync locks, the browser opens, and only with the right passphrase', async () => {
  const file = await encrypt({ hello: 'chào' }, 'a long enough passphrase', UNIVERSE), buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.length);
  assert.deepEqual(await open(buffer, await deriveKey('a long enough passphrase', UNIVERSE)), { hello: 'chào' });
  assert.deepEqual(await decrypt(file, 'a long enough passphrase', UNIVERSE), { hello: 'chào' });
  await assert.rejects(async () => open(buffer, await deriveKey('another long passphrase', UNIVERSE)));
  await assert.rejects(encrypt({}, 'short', UNIVERSE), /16 characters/);
});

const setup = () => demo({ length: 60, count: 80 });
test('without INCLUDE_PLAYERS no id and no name leaves the sync', async () => {
  const data = await collect({ ...setup(), includePlayers: false }), text = JSON.stringify(data);
  assert.equal(data.records, undefined); assert.ok(data.telemetry[30].players > 0);
  assert.doesNotMatch(text, /Mau_\d|9000000\d\d/);
});
test('only changed records are read again, and an erased player disappears', async () => {
  const s = setup(), first = await collect(s); let reads = 0;
  const all = await s.store.seen(), gone = all[0].id, moved = all[1];
  const store = { seen: async () => all.filter((p) => p.id !== gone).map((p) => (p === moved ? { ...p, seen: p.seen + 60 } : p)), record: async (id) => { reads++; return s.store.record(id); } };
  const second = await collect({ ...s, store, old: first });
  assert.equal(reads, 1); assert.equal(second.records.length, first.records.length - 1); assert.ok(!second.records.some((p) => p.id === gone));
  assert.ok(MAX_PLAYER_READS <= 2000);
});
test('one failing number does not stop the others, a refused key stops everything', async () => {
  const s = setup(), api = (hit, status) => ({ ...s.api, query: async (m, ...a) => { if (m === hit) throw Object.assign(new Error('no'), { status }); return s.api.query(m, ...a); } });
  const data = await collect({ ...s, api: api('DailyRevenue', 500) });
  assert.ok(data.status.some((x) => !x.ok && x.name === 'DailyRevenue')); assert.ok(data.series.Visits.length);
  await assert.rejects(collect({ ...s, api: api('DailyActiveUsers', 403) }), /refused the key/);
});
test('hourly numbers Roblox has already forgotten are kept', async () => {
  const s = setup(), first = await collect(s), old = structuredClone(first); const lost = first.start + 5 * DAY; old.hourly.online = [[lost, 77]];
  const next = await collect({ ...s, old }); assert.deepEqual(next.hourly.online[0], [lost, 77]); assert.ok(next.hourly.online.length > 100);
});
test('rates of a period are weighted, never the average of daily averages', () => {
  const t = 100 * DAY, serie = (a, b) => [[t, a], [t + DAY, b]];
  const m = new Model({ generatedAt: t + 2 * DAY, lastDay: t + DAY, start: t, windows: {}, bench: {}, hourly: {}, series: { DailyActiveUsers: serie(100, 300), TotalPlayTimeHours: serie(100, 100), Visits: serie(100, 300), DailyRevenue: serie(0, 800), PayingUsers: serie(0, 4), ForwardD1Retention: serie(.5, .1) },
    split: { DailyActiveUsers: { IsNewUser: [{ key: 'true', points: serie(10, 90) }], Platform: [{ key: 'Phone', points: serie(50, 50) }] }, TotalPlayTimeHours: { Platform: [{ key: 'Phone', points: serie(25, 25) }] } } });
  m.custom(t, t + DAY);
  assert.equal(m.number('session'), 30); assert.equal(m.number('arppu'), 200); assert.equal(m.number('cvr'), .01); assert.equal(m.number('dau'), 200);
  assert.ok(Math.abs(m.number('d1') - .14) < 1e-9); assert.equal(m.before('dau'), null);
  m.dim = 'Platform'; m.value = 'Phone'; assert.equal(m.number('playtime'), 30); assert.equal(m.number('revenue'), null);
});
test('wrong settings are all named at once', async () => {
  const api = (status) => ({ query: async () => { if (status) throw Object.assign(new Error('x'), { status }); return []; } });
  assert.deepEqual(await problems({ key: 'k', pass: 'short', api: api(401) }), ['short-passphrase', 'bad-key']);
  assert.deepEqual(await problems({ key: 'k', pass: 'long enough passphrase', api: api(403) }), ['key-not-allowed']);
  assert.deepEqual(await problems({ key: 'k', pass: 'long enough passphrase', api: api(0) }), []);
  assert.deepEqual(await problems({}), ['no-key', 'no-passphrase']);
});
test('cohorts are asked in parts Roblox accepts, and empty numbers are not split', async () => {
  const s = setup(), asked = []; const api = { ...s.api, query: async (m, step, from, to, o) => { asked.push([m, (to - from) / DAY, o?.breakdown?.[0]]); return m === 'DailyRevenue' ? [] : s.api.query(m, step, from, to, o); } };
  const data = await collect({ ...s, api });
  assert.ok(asked.filter((a) => a[0] === 'DailyCohortRetention').every((a) => a[1] <= 10)); assert.ok(asked.filter((a) => a[0] === 'WeeklyCohortRetention').every((a) => a[1] <= 70));
  assert.ok(data.cohorts.daily.length > 30); assert.ok(!asked.some((a) => a[0] === 'DailyRevenue' && a[2] === 'Platform')); assert.ok(asked.some((a) => a[0] === 'Visits' && a[2] === 'Platform'));
});
test('spaces around the passphrase and the way accents are typed do not matter', async () => {
  const word = 'mật khẩu rất dài của đội', file = await encrypt({ ok: 1 }, `${word.normalize('NFD')}\n`, UNIVERSE), buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.length);
  assert.deepEqual(await open(buffer, await deriveKey(` ${word.normalize('NFC')}`, UNIVERSE)), { ok: 1 });
  await assert.rejects(encrypt({}, `short${' '.repeat(20)}`, UNIVERSE), /16 characters/);
});
