import test from 'node:test';
import assert from 'node:assert/strict';
import { collect, problems, syncGame, quickGame, lay, layRows } from '../sync/build.mjs';
import { demo } from '../sync/demo.mjs';
import { aggregate, playerIn, dayTotals } from '../site/telemetry.js';
import { cut, join } from '../site/parts.js';
import { Model } from '../site/model.js';
import { MAX_PLAYER_READS } from '../sync/config.mjs';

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
  assert.equal(r.life.left, 2); assert.equal(r.life.pace[0].median, 200); assert.equal(r.hours[D * 24 + 5], 3600); assert.equal(r.playerDays, 3);
});
test('days outside the period do not count', () => {
  const p = playerIn(people[0], D + 1, D + 1);
  assert.deepEqual([p.days, p.sessions, p.seconds, p.robux, p.favourite], [1, 2, 600, 0, 'Forest']);
});

const setup = () => demo({ length: 60, count: 80 });
test('one failing number does not stop the others, a refused key stops everything', async () => {
  const s = setup(), api = (hit, status) => ({ ...s.api, query: async (m, ...a) => { if (m === hit) throw Object.assign(new Error('no'), { status }); return s.api.query(m, ...a); } });
  const data = await collect({ ...s, api: api('DailyRevenue', 500) });
  assert.ok(data.status.some((x) => !x.ok && x.name === 'DailyRevenue')); assert.ok(data.series.Visits.length);
  await assert.rejects(collect({ ...s, api: api('DailyActiveUsers', 403) }), /refused the key/);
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
test('cohorts are asked in parts Roblox accepts, and empty numbers are not split', async () => {
  const s = setup(), asked = []; const api = { ...s.api, query: async (m, step, from, to, o) => { asked.push([m, (to - from) / DAY, o?.breakdown?.[0]]); return m === 'DailyRevenue' ? [] : s.api.query(m, step, from, to, o); } };
  const data = await collect({ ...s, api });
  assert.ok(asked.filter((a) => a[0] === 'DailyCohortRetention').every((a) => a[1] <= 10)); assert.ok(asked.filter((a) => a[0] === 'WeeklyCohortRetention').every((a) => a[1] <= 70));
  assert.ok(data.cohorts.daily.length > 30); assert.ok(!asked.some((a) => a[0] === 'DailyRevenue' && a[2] === 'Platform')); assert.ok(asked.some((a) => a[0] === 'Visits' && a[2] === 'Platform'));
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

test('days Roblox has not finished come from the game itself, and never enter a comparison', () => {
  const day = (players, sessions, t) => ({ players, sessions, t, a: t, x: 0 }), make = (days) => new Model({ generatedAt: t0 + 3 * DAY + 9, lastDay: t0 + DAY, start: t0 - 10 * DAY, windows: {}, bench: {}, hourly: {}, days,
    series: { DailyActiveUsers: [[t0 - DAY, 5], [t0, 10], [t0 + DAY, 20]], Visits: [[t0, 10], [t0 + DAY, 20]], TotalPlayTimeHours: [[t0, 5], [t0 + DAY, 10]], DailyRevenue: [[t0 + DAY, 60]], PayingUsers: [[t0 + DAY, 3]] },
    split: { DailyActiveUsers: { IsNewUser: [{ key: 'true', points: [[t0, 4]] }], Country: [{ key: 'VN', label: 'VN', points: [[t0, 7]] }] } }, records: [{ f: t0 / 1000 + 2 * 86400, d: {} }, { f: t0 / 1000 + 2 * 86400, d: {}, ad: 1 }] });
  const k = t0 / DAY, m = make({ [k]: day(99, 99, 99), [k + 2]: day(3, 4, 7200), [k + 3]: day(16, 60, 36000) });
  assert.equal(m.to, t0 + DAY); m.show('roblox', true); assert.equal(m.to, t0 + 3 * DAY); assert.deepEqual(m.tail, [t0 + 2 * DAY, t0 + 3 * DAY]);
  m.custom(t0, t0 + 3 * DAY); assert.deepEqual(m.line('DailyActiveUsers'), [10, 20, 3, 16]); assert.equal(m.number('hours'), 27); assert.equal(m.number('visits'), 94); assert.equal(m.number('new'), 5);
  assert.equal(m.number('cvr'), .1); assert.equal(m.number('arpdau'), 2); // money of finished days over players of the same days
  m.custom(t0 + DAY, t0 + 2 * DAY); assert.deepEqual(m.compare('dau'), [20, 5]); m.preset('1'); assert.equal(m.number('dau'), 16); assert.deepEqual(m.compare('dau'), [null, null]);
  m.custom(t0, t0 + 3 * DAY); pick(m, { Country: ['VN'] }); assert.deepEqual(m.line('DailyActiveUsers'), [7, null, null, null]); m.clear();
  m.preset('7'); m.show('roblox'); assert.equal(m.to, t0 + DAY); assert.equal(m.points('DailyActiveUsers').has(t0 + 2 * DAY), false);
  const none = make({}); none.show('roblox', true); assert.equal(none.to, t0 + DAY); assert.equal(none.tail.length, 0);
});

test('names, ids and purchases are only in their own parts', async () => {
  const { ids, ...data } = await collect(setup()), parts = cut(data), text = (p) => JSON.stringify(parts[p]);
  for (const p of ['core', 'stay', 'money', 'economy', 'source', 'tech', 'play']) assert.doesNotMatch(text(p), /Mau_\d|9000000\d\d/, p);
  assert.match(text('people'), /Mau_\d/); assert.doesNotMatch(text('play'), /"b":|robux/); assert.deepEqual(Object.keys(parts.core.series).filter((k) => /Reven|Pay/.test(k)), []); assert.deepEqual(join(Object.values(parts)).days, data.days); assert.equal(ids.length, data.records.length);
  const anon = join([parts.core, parts.play]); assert.equal(anon.records[0].name, 'Người chơi 1'); assert.equal(anon.named, false); assert.deepEqual(anon.records[0].b, []);
  assert.equal(cut({ ...data, includePlayers: false }).people, undefined);
  const back = join(Object.values(parts)); assert.equal(back.records.length, data.records.length); assert.equal(back.records[5].id, data.records[5].id); assert.deepEqual(back.series, data.series);
});
// a store in memory instead of the server
const shelf = () => { const box = new Map(); return { box, read: async (g, p) => (box.has(p) ? structuredClone(box.get(p)) : null), write: async (g, p, v) => { box.set(p, JSON.parse(JSON.stringify(v))); }, done: async () => {} }; };
test('the second run adds to the first: fewer days asked, only changed players read, an erased one gone, old days kept', async () => {
  const s = setup(), place = shelf(); await syncGame({ ...s, place }); const first = structuredClone(place.box);
  // what Roblox has forgotten meanwhile is only in the store
  const old = first.get('core').start - 500 * DAY; place.box.get('core').series.DailyActiveUsers.unshift([old, 77]); place.box.get('core').hourly.online.unshift([old, 5]); place.box.get('play').days['100'] = { players: 3, sessions: 3, t: 900, a: 900, x: 0, m: { OldMap: { t: 900, a: 900, d: 0, q: 0, p: 3 } } };
  const all = await s.store.seen(), gone = all[0].id, moved = all[1]; let reads = 0, longest = 0;
  const store = { ...s.store, seen: async () => all.filter((p) => p.id !== gone).map((p) => (p === moved ? { ...p, seen: p.seen + 60 } : p)), record: async (id) => { reads++; return s.store.record(id); } };
  const api = { ...s.api, query: async (m, g, a, b, o) => { if (m === 'Visits' && !o?.breakdown) longest = Math.max(longest, (b - a) / DAY); return s.api.query(m, g, a, b, o); } };
  await syncGame({ ...s, store, api, place }); const core = place.box.get('core'), play = place.box.get('play');
  assert.equal(reads, 1); assert.ok(longest <= 62); assert.deepEqual(core.series.DailyActiveUsers[0], [old, 77]); assert.deepEqual(core.hourly.online[0], [old, 5]); assert.equal(play.days['100'].t, 900);
  assert.equal(play.records.length, first.get('play').records.length - 1); assert.ok(!JSON.stringify([...place.box.values()]).includes(String(gone))); assert.ok(MAX_PLAYER_READS <= 2000);
  const m = new Model(join([...place.box.values()].filter((p) => !Array.isArray(p)))); m.show('game'); m.preset('all'); assert.equal(m.telemetry.maps.find((x) => x.id === 'OldMap').t, 900); assert.equal(m.telemetry.players, null); assert.ok(m.telemetry.playerDays > 3);
});
test('a history that cannot be read is never written over', async () => {
  const s = setup(), place = shelf(); let writes = 0; await assert.rejects(syncGame({ ...s, place: { ...place, read: async () => { throw new Error('500'); }, write: async () => { writes++; } } })); assert.equal(writes, 0);
});
test('new points win, old ones stay, a removed map keeps its numbers', () => {
  assert.deepEqual(lay([[1, 1], [2, 2]], [[2, 9], [3, 3]]), [[1, 1], [2, 9], [3, 3]]); assert.deepEqual(layRows([{ key: 'a', points: [[1, 1]] }], [{ key: 'b', points: [[2, 5]] }]).map((r) => r.key), ['b', 'a']);
  const days = dayTotals([{ d: { 5: { n: 1, t: 60, a: 60, m: { X: { t: 60, a: 60 } }, e: { Boss: { King: 2 } }, c: { Tokens: { i: 5 } } } }, b: [] }]); assert.deepEqual([days[5].m.X.p, days[5].e.Boss.King, days[5].c.Tokens.i], [1, 2, 5]);
});
test('maps come from the game itself: a new one appears, names follow, order is the door level', async () => {
  const s = setup(), store = { ...s.store, catalog: async () => ({ at: 9, maps: { Forest: { n: 'Rừng mới', l: 1 }, Lava9: { n: 'Đảo lửa', l: 60 } } }) }, game = { ...s.game, maps: { Forest: { n: 'cũ', l: 1 }, Gone: { n: 'Map cũ', l: 3 } } };
  const m = new Model(join(Object.values(cut(await collect({ ...s, store, game }))))); assert.deepEqual([m.mapName('Forest'), m.mapName('Lava9'), m.mapName('Gone'), m.mapName('Unknown'), m.mapName('Other')], ['Rừng mới', 'Đảo lửa', 'Map cũ', 'Ngoài các map', 'Other']);
  assert.ok(m.choices('map').findIndex(([k]) => k === 'Lava9') > m.choices('map').findIndex(([k]) => k === 'Forest'));
});
test('fewer dimensions are asked when Roblox refuses the big question', async () => {
  const data = await collect(setup()); assert.deepEqual(data.cube.dims.DailyActiveUsers, ['Platform', 'Country', 'AgeGroupV2', 'IsNewUser']); assert.deepEqual(data.cube.dims.DailyRevenue, ['Platform', 'Country', 'AgeGroupV2']);
});
test('settings are checked for every game', async () => {
  const make = (codes) => (g) => ({ query: async () => { if (codes[g.id]) throw Object.assign(new Error('x'), { status: codes[g.id] }); return []; } }), games = [{ id: 'a' }, { id: 'b' }];
  assert.deepEqual(await problems({ games }), ['no-key']); assert.deepEqual(await problems({ key: 'k', games, make: make({ a: 401 }) }), ['bad-key']); assert.deepEqual(await problems({ key: 'k', games, make: make({ b: 403 }) }), ['key-not-allowed:b']); assert.deepEqual(await problems({ key: 'k', games, make: make({}) }), []);
});
test('a test game asks Roblox nothing, and is left out quietly without the right to read it', async () => {
  const s = setup(), place = shelf(), game = { ...s.game, gameOnly: true }; let asked = 0; const api = { query: async () => { asked++; return []; } };
  await syncGame({ ...s, api, game, place }); assert.equal(asked, 0); const m = new Model(join([...place.box.values()].filter((p) => !Array.isArray(p)))); m.show('game'); assert.ok(m.telemetry.maps.length > 3); assert.equal(m.data.gameOnly, true);
  const closed = shelf(); await assert.rejects(syncGame({ ...s, api, game, place: closed, store: { ...s.store, seen: async () => { throw Object.assign(new Error('no'), { status: 403 }); } } }), (e) => e.quiet === true); assert.equal(closed.box.size, 0);
});
test('a private game without a public birthday is not asked about years before it existed', async () => {
  const s = setup(); let earliest = Infinity, n = 0; const api = { ...s.api, query: async (m, g, a, b, o) => { earliest = Math.min(earliest, a); n++; return s.api.query(m, g, a, b, o); } }, since = new Date(s.now - 5 * DAY).toISOString().slice(0, 10);
  await collect({ ...s, api, pub: async () => null, game: { ...s.game, since } }); assert.equal(earliest, Date.parse(since)); assert.ok(n < 170, String(n));
});
test('a quick sync brings new players and leaves the numbers of Roblox alone', async () => {
  const s = setup(), place = shelf(), wrote = []; const watched = { ...place, write: async (g, p, v) => { wrote.push(p); return place.write(g, p, v); } };
  assert.equal(await quickGame({ ...s, place: watched }), null); assert.equal(wrote.length, 0); // nothing there yet: the full sync comes first
  await syncGame({ ...s, place }); const first = structuredClone(place.box), all = await s.store.seen(), moved = all[1]; let reads = 0;
  const store = { ...s.store, seen: async () => all.map((p) => (p === moved ? { ...p, seen: p.seen + 60 } : p)), record: async (id) => { reads++; return { ...(await s.store.record(id)), lv: 77, l: moved.seen + 60 }; } };
  await quickGame({ ...s, now: s.now + 6e4, store, place: watched }); const back = join([...place.box.values()].filter((p) => !Array.isArray(p))), before = join([...first.values()].filter((p) => !Array.isArray(p)));
  assert.equal(reads, 1); assert.ok(back.records.some((r) => r.lv === 77)); assert.equal(back.generatedAt, s.now + 6e4); assert.equal(back.records.length, before.records.length); assert.equal(back.named, true);
  for (const k of ['series', 'split', 'economy', 'cohorts', 'funnels', 'windows', 'cube', 'products', 'days', 'lastDay']) assert.deepEqual(back[k], before[k], k);
  assert.equal(back.status.length, before.status.length); assert.ok(!wrote.some((p) => ['stay', 'money', 'source', 'tech', 'economy'].includes(p)), wrote.join()); assert.ok(!('named' in place.box.get('core')));
});
test('newer numbers keep the chosen period and filters', () => { const a = small(), b = small(); a.custom(t0, t0); a.seg.Country.add('VN'); b.like(a); assert.deepEqual([b.from, b.to, b.range, b.count('DailyActiveUsers')], [t0, t0, 'custom', 30]); });
