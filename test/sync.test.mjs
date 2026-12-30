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
  m.seg.Platform.add('Phone'); m.changed(); assert.equal(m.number('playtime'), 30); assert.equal(m.number('revenue'), null); assert.equal(m.why, 'split');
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

const t0 = 1000 * DAY; // a Sunday or not does not matter, weekdays are worked out below
const small = () => new Model({ generatedAt: t0 + 2 * DAY, lastDay: t0 + DAY, start: t0 - 10 * DAY, windows: { 30: { now: { DailyActiveUsers: 9 } } }, bench: {}, hourly: {},
  series: { DailyActiveUsers: [[t0, 100], [t0 + DAY, 100]], ForwardD1Retention: [[t0, .2]], Visits: [], PeakConcurrentPlayers: [[t0, 5]] },
  split: { DailyActiveUsers: { Country: [{ key: 'VN', label: 'VN', points: [[t0, 30], [t0 + DAY, 10]] }, { key: 'US', label: 'US', points: [[t0, 50], [t0 + DAY, 20]] }, { key: 'DE', label: 'DE', points: [[t0, 5]] }], IsNewUser: [{ key: 'true', label: 'true', points: [[t0, 40]] }] },
    ForwardD1Retention: { Country: [{ key: 'VN', points: [[t0, .5]] }, { key: 'US', points: [[t0, .1]] }] } },
  cube: { from: t0, dims: { DailyActiveUsers: ['Platform', 'Country', 'IsNewUser'], ForwardD1Retention: ['Platform', 'Country'] },
    rows: { DailyActiveUsers: [[['Phone', 'VN', 'true'], [[t0, 10]]], [['Phone', 'VN', 'false'], [[t0, 6]]], [['Phone', 'US', 'true'], [[t0, 30]]], [['Computer', 'VN', 'true'], [[t0, 2]]]], ForwardD1Retention: [[['Phone', 'VN'], [[t0, .5]]], [['Phone', 'US'], [[t0, .1]]], [['Computer', 'VN'], [[t0, .9]]]] } } });
const pick = (m, o) => { for (const [d, v] of Object.entries(o)) for (const x of v) (m.seg[d] ?? m.game[d]).add(x); m.changed(); return m; };

test('several values of one filter add up, rates by their number of players', () => {
  const m = small(); m.custom(t0, t0 + DAY); pick(m, { Country: ['VN', 'US'] });
  assert.equal(m.count('DailyActiveUsers'), 110); assert.ok(Math.abs(m.points('ForwardD1Retention').get(t0) - (.5 * 30 + .1 * 50) / 80) < 1e-9);
  assert.equal(m.unique('DailyActiveUsers'), null); assert.equal(m.count('PeakConcurrentPlayers'), null); assert.equal(m.points('Visits').size, 0);
});
test('several filters at once must all fit', () => {
  const m = small(); m.custom(t0, t0); pick(m, { Platform: ['Phone'], Country: ['VN', 'US'] });
  assert.equal(m.count('DailyActiveUsers'), 46); assert.equal(m.number('new'), 40); assert.ok(Math.abs(m.number('d1') - (.5 * 10 + .1 * 30) / 40) < 1e-9);
  assert.equal(m.comparable, false); pick(m, { IsNewUser: ['false'] }); assert.equal(m.count('DailyActiveUsers'), 6); assert.equal(m.number('new'), 0);
  pick(m, { Gender: ['Male'] }); assert.equal(m.count('DailyActiveUsers'), null); assert.equal(m.why, 'not-together');
});
test('weekdays filter both periods; clear removes everything', () => {
  const m = small(); m.custom(t0, t0 + DAY); const all = m.count('DailyActiveUsers'); m.week.add((new Date(t0).getUTCDay() + 6) % 7); m.changed();
  assert.equal(m.days.length, 1); assert.equal(m.count('DailyActiveUsers'), 100); assert.equal(all, 200); assert.equal(m.unique('DailyActiveUsers'), null); m.clear(); assert.equal(m.count('DailyActiveUsers'), 200);
});
test('filters of the game: map, level, new, paid; only on the pages that show them', () => {
  const m = new Model({ generatedAt: at(D + 2) * 1000, lastDay: (D + 1) * DAY, start: 0, windows: {}, bench: {}, hourly: {}, series: {}, split: {}, records: people }); m.custom(D * DAY, (D + 1) * DAY);
  pick(m, { map: ['Eldoria'] }); assert.equal(m.telemetry.players, 2); m.scope = 'game'; m.changed();
  assert.deepEqual([m.telemetry.players, m.telemetry.seconds, m.telemetry.deaths, m.telemetry.maps.length], [1, 600, 0, 1]);
  m.clear(); pick(m, { map: ['Forest'], pay: ['yes'] }); assert.equal(m.telemetry.seconds, 3600); m.clear(); pick(m, { pay: ['no'], level: ['1'] }); assert.deepEqual(m.people().map((p) => p.id), [2]);
  m.clear(); pick(m, { fresh: ['old'] }); assert.equal(m.telemetry.players, 0);
});
test('pages with records of the game reach today, Roblox pages end with its last finished day', () => {
  const m = new Model({ generatedAt: at(D + 2, 9) * 1000, lastDay: (D + 1) * DAY, start: 0, windows: {}, bench: {}, hourly: {}, series: {}, split: {}, records: people });
  assert.equal(m.to, (D + 1) * DAY); m.show('game'); assert.equal(m.to, (D + 2) * DAY); assert.equal(m.length, 30); m.preset('all'); assert.equal(m.from, D * DAY); m.show('roblox'); assert.equal(m.to, (D + 1) * DAY);
});
test('fewer dimensions are asked when Roblox refuses the big question', async () => {
  const data = await collect(setup()); assert.deepEqual(data.cube.dims.DailyActiveUsers, ['Platform', 'Country', 'AgeGroupV2', 'IsNewUser']); assert.deepEqual(data.cube.dims.DailyRevenue, ['Platform', 'Country', 'AgeGroupV2']);
  assert.ok(data.status.find((s) => s.name === 'Combined filters').ok);
});
