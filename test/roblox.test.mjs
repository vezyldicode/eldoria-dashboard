import test from 'node:test';
import assert from 'node:assert/strict';
import { analytics, stores } from '../sync/roblox.mjs';

const real = globalThis.fetch;
function answers(list) { const calls = []; globalThis.fetch = async (url, init) => { calls.push({ url: String(url), method: init?.method, body: init?.body && JSON.parse(init.body), key: init?.headers?.['x-api-key'] }); const [status, body, headers] = list.shift(); return new Response(JSON.stringify(body), { status, headers }); }; return calls; }
test.afterEach(() => { globalThis.fetch = real; });

test('waits for slow answers, retries when Roblox is busy, and reads breakdowns', async () => {
  const calls = answers([
    [429, { errors: [{ code: 0, message: 'busy' }] }, { 'retry-after': '0.01' }],
    [202, { done: false, path: 'v1/universes/1/operations/metrics/x' }],
    [200, { done: true, response: { values: [{ breakdowns: [{ dimension: 'Platform', value: 'Phone', displayValue: 'Mobile phone' }], dataPoints: [{ time: '2026-12-01T00:00:00Z', value: 5 }, { time: '2026-12-02T00:00:00Z', value: 9, status: 'NotStatisticallySignificant' }] }] } }],
  ]);
  const r = await analytics('KEY', 1).query('DailyRevenue', 'OneDay', Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 3), { breakdown: ['Platform'], filter: { Country: 'VN' } });
  assert.deepEqual(r, [{ by: { Platform: 'Phone' }, label: { Platform: 'Mobile phone' }, points: [[Date.UTC(2026, 11, 1), 5]] }]);
  assert.deepEqual(calls[1].body, { metric: 'DailyRevenue', granularity: 'OneDay', startTime: '2026-12-01T00:00:00.000Z', endTime: '2026-12-03T00:00:00.000Z', breakdown: ['Platform'], filter: [{ dimension: 'Country', values: ['VN'], operation: 'In' }] });
  assert.equal(calls[2].method, 'GET'); assert.match(calls[2].url, /analytics-query-api\/v1\/universes\/1\/operations\/metrics\/x$/); assert.equal(calls[0].key, 'KEY');
});
test('a refused key fails at once and the message does not contain it', async () => {
  const calls = answers([[403, { done: true, error: { code: 2000, message: 'User does not have permission to view the metrics.' } }]]);
  await assert.rejects(analytics('SECRETKEY', 1).query('Visits', 'OneDay', 0, 1), (e) => e.status === 403 && !/SECRETKEY/.test(e.message)); assert.equal(calls.length, 1);
});
test('reads the player list page by page and skips foreign keys and missing records', async () => {
  const calls = answers([[200, { orderedDataStoreEntries: [{ id: 'User_7', value: 50 }, { id: 'other', value: 1 }], nextPageToken: 'n' }], [200, { orderedDataStoreEntries: [{ id: 'User_8', value: 40 }] }], [200, { value: { v: 1, d: {} } }], [404, { code: 'NOT_FOUND', message: 'no' }]]);
  const s = stores('KEY', 1); assert.deepEqual(await s.seen(100), [{ id: 7, seen: 50 }, { id: 8, seen: 40 }]);
  assert.deepEqual(await s.record(7), { v: 1, d: {} }); assert.equal(await s.record(8), null); assert.match(calls[1].url, /pageToken=n/); assert.match(calls[0].url, /orderBy=value%20desc/);
});
