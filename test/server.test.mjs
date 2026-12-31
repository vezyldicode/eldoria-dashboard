import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync, gunzipSync } from 'node:zlib';
import worker from '../server/worker.js';
import { environment } from '../sync/serve.mjs';

const URL_ = 'https://dash.test', gz = (x) => gzipSync(JSON.stringify(x));
const hex = (b) => Buffer.from(b).toString('hex');
async function machine(os = 'Windows') { const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']); return { key: k.privateKey, device: await crypto.subtle.exportKey('jwk', k.publicKey), machine: { os, browser: 'Chrome' } }; }
function site() {
  const env = environment();
  const call = async (path, { method = 'GET', body, cookie, headers = {}, raw } = {}) => {
    const r = await worker.fetch(new Request(URL_ + path, { method, headers: { ...(method !== 'GET' && { origin: URL_ }), ...(cookie && { cookie }), 'cf-connecting-ip': '1.2.3.4', ...headers }, ...(raw ? { body: raw } : body && { body: JSON.stringify(body) }) }), env, {});
    const type = r.headers.get('content-type'); return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], flags: r.headers.get('set-cookie'), body: type?.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };
  const post = (path, body, cookie, headers) => call(path, { method: 'POST', body, cookie, headers });
  const login = async (name, proof, m, more = {}) => { const { nonce } = (await post('/api/nonce', {})).body; const sig = hex(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, m.key, new TextEncoder().encode(`${nonce}|${name}`))); return post('/api/login', { name, proof, nonce, sig, device: m.device, machine: m.machine, ...more }); };
  return { env, call, post, login };
}
const A = 'a'.repeat(64), B = 'b'.repeat(64);
async function ready() {
  const s = site(), boss = await machine(), first = await s.post('/api/setup', { code: 'local', name: 'boss', proof: A, ...boss });
  const put = (part, x) => s.call(`/api/sync/eldoria/${part}`, { method: 'PUT', raw: gz(x), headers: { authorization: 'Bearer local-sync' } });
  for (const part of ['core', 'money', 'people', 'play']) await put(part, { part });
  await s.post('/api/sync/eldoria/done', { name: 'Eldoria', at: 5 }, null, { authorization: 'Bearer local-sync' });
  return { ...s, boss, admin: first.cookie, put };
}

test('the first account needs the setup code, and there is only one', async () => {
  const s = site(), m = await machine(); assert.equal((await s.call('/api/me')).body.state, 'setup');
  assert.equal((await s.post('/api/register', { name: 'eve', proof: A, ...m })).status, 409);
  assert.equal((await s.post('/api/setup', { code: 'guess', name: 'boss', proof: A, ...m })).status, 403);
  const r = await s.post('/api/setup', { code: 'local', name: 'boss', proof: A, ...m }); assert.equal(r.status, 200); assert.match(r.flags, /HttpOnly; Secure; SameSite=Strict/);
  const me = (await s.call('/api/me', { cookie: r.cookie })).body; assert.deepEqual([me.state, me.admin], ['in', true]);
  assert.equal((await s.post('/api/setup', { code: 'local', name: 'boss2', proof: A, ...m })).status, 409); assert.equal((await s.call('/api/me')).body.state, 'guest');
});
test('register, wait, approve with a preset, then only the allowed parts', async () => {
  const s = await ready(), m = await machine();
  assert.equal((await s.post('/api/register', { name: 'Linh', proof: B, note: 'kinh tế', ...m })).status, 200);
  assert.deepEqual([(await s.login('linh', B, m)).body.error, (await s.login('linh', A, m)).body.error], ['pending', 'wrong']);
  const user = (await s.call('/api/users', { cookie: s.admin })).body.users.find((u) => u.name === 'linh'); assert.deepEqual([user.status, user.note, user.pass], ['pending', 'kinh tế', undefined]);
  await s.post('/api/user', { id: user.id, action: 'approve', preset: 'can-bang', games: ['eldoria'] }, s.admin);
  const { cookie } = await s.login('linh', B, m), get = (p) => s.call(`/api/data/eldoria/${p}`, { cookie });
  assert.equal(JSON.parse(gunzipSync((await get('core')).body)).part, 'core'); assert.deepEqual([(await get('play')).status, (await get('money')).status, (await get('people')).status, (await get('ids')).status], [200, 403, 403, 403]);
  await s.post('/api/user', { id: user.id, action: 'rights', rights: ['doanh-thu', 'nonsense'] }, s.admin); assert.equal((await get('money')).status, 200); // at once, same session
  assert.deepEqual((await s.call('/api/me', { cookie })).body.rights, ['doanh-thu']);
  await s.post('/api/user', { id: user.id, action: 'games', games: [] }, s.admin); assert.equal((await get('core')).status, 403);
  assert.equal((await s.call('/api/users', { cookie })).status, 403); assert.equal((await s.post('/api/user', { id: 1, action: 'delete' }, cookie)).status, 403);
  await s.post('/api/user', { id: user.id, action: 'block' }, s.admin); assert.equal((await get('core')).status, 401); assert.equal((await s.login('linh', B, m)).body.error, 'blocked');
});
test('another machine is refused until the admin resets the device', async () => {
  const s = await ready(), old = await machine(), fresh = await machine('macOS');
  await s.post('/api/register', { name: 'linh', proof: B, ...old }); await s.post('/api/user', { id: 2, action: 'approve', preset: 'xem', games: ['*'] }, s.admin);
  assert.equal((await s.login('linh', B, fresh)).body.error, 'other-device');
  assert.equal((await s.login('linh', B, { ...fresh, device: old.device })).body.error, 'device'); // the old public key without its private key
  assert.match((await s.call('/api/users', { cookie: s.admin })).body.log[0].what, /máy khác \(macOS/);
  const before = await s.login('linh', B, old); await s.post('/api/user', { id: 2, action: 'device' }, s.admin); assert.equal((await s.call('/api/data/eldoria/core', { cookie: before.cookie })).status, 401);
  assert.equal((await s.login('linh', B, fresh)).status, 200); assert.equal((await s.login('linh', B, old)).body.error, 'other-device');
});
test('the admin gets back in from a new machine only with the setup code, and cannot be removed', async () => {
  const s = await ready(), fresh = await machine(); assert.equal((await s.login('boss', A, fresh)).body.error, 'other-device-admin'); assert.equal((await s.login('boss', A, fresh, { code: 'local' })).status, 200);
  assert.equal((await s.login('boss', A, s.boss)).body.error, 'other-device-admin'); assert.equal((await s.call('/api/me', { cookie: s.admin })).body.state, 'guest');
  const again = (await s.login('boss', A, fresh)).cookie; assert.equal((await s.post('/api/user', { id: 1, action: 'delete' }, again)).status, 403);
});
test('guessing is slowed down, but the person at the known machine still gets in', async () => {
  const s = await ready(), evil = await machine();
  for (let i = 0; i < 10; i++) await s.login('boss', B, evil);
  assert.equal((await s.login('boss', A, evil)).body.error, 'slow'); await s.env.DB.prepare("DELETE FROM tries WHERE key LIKE 'ip:%'").run(); assert.equal((await s.login('boss', A, evil)).body.error, 'slow'); assert.equal((await s.login('boss', A, s.boss)).status, 200);
});
test('other sites, old questions and wrong tokens get nothing', async () => {
  const s = await ready(); assert.equal((await s.post('/api/user', { id: 1 }, s.admin, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await s.post('/api/login', { name: 'boss', proof: A, nonce: 'x.y.z', sig: '00', ...s.boss })).body.error, 'nonce');
  assert.equal((await s.call('/api/data/eldoria/core')).status, 401); assert.equal((await s.call('/api/sync/eldoria/core', { headers: { authorization: 'Bearer no' } })).status, 401);
  assert.equal((await s.call('/api/sync/..%2Fx/core', { headers: { authorization: 'Bearer local-sync' } })).status, 400);
  assert.equal((await s.call('/api/sync/eldoria/core', { method: 'PUT', raw: 'not gzip', headers: { authorization: 'Bearer local-sync' } })).status, 400);
});
test('games from Excel: only the admin, never over a synchronised one; a month keeps its first version', async () => {
  const s = await ready(), send = (id, cookie) => s.call(`/api/import/${id}/core`, { method: 'PUT', raw: gz({ x: 1 }), cookie });
  assert.equal((await send('eldoria', s.admin)).status, 409); assert.equal((await send('other', s.admin)).status, 200); assert.equal((await send('other')).status, 401);
  await s.post('/api/game', { action: 'save', id: 'other', name: 'Other' }, s.admin); assert.deepEqual((await s.call('/api/me', { cookie: s.admin })).body.games.map((g) => g.id), ['eldoria', 'other']);
  assert.equal((await s.post('/api/game', { action: 'delete', id: 'eldoria' }, s.admin)).status, 409); await s.post('/api/game', { action: 'delete', id: 'other' }, s.admin); assert.equal((await s.call('/api/data/other/core', { cookie: s.admin })).status, 404);
  await s.put('core', { part: 'core', v: 2 }); await s.put('core', { part: 'core', v: 3 }); const kept = [...s.env.kv].filter(([k]) => k.startsWith('b:')); assert.equal(kept.length, 1); assert.equal(JSON.parse(gunzipSync(Buffer.from(kept[0][1]))).v, undefined);
});
test('changing the password needs the old one and ends other sessions', async () => {
  const s = await ready(), other = (await s.login('boss', A, s.boss)).cookie; assert.equal((await s.post('/api/password', { old: B, proof: B }, s.admin)).status, 401);
  assert.equal((await s.post('/api/password', { old: A, proof: B }, s.admin)).status, 200); assert.equal((await s.call('/api/me', { cookie: other })).body.state, 'guest'); assert.equal((await s.login('boss', B, s.boss)).status, 200);
});
test('a reload starts one short sync, not two, not beside another one, and only for whoever may open the game', async () => {
  const s = await ready(), real = globalThis.fetch, sent = []; let runs = [], answer = 204;
  globalThis.fetch = async (url, o = {}) => { sent.push([o.method ?? 'GET', url, o.body && JSON.parse(o.body), o.headers.authorization]); return /dispatches/.test(url) ? new Response(null, { status: answer }) : Response.json({ workflow_runs: runs }); };
  try {
    const ask = async (game = 'eldoria', cookie = s.admin) => { const r = await s.post('/api/refresh', { game }, cookie); return r.body.state ?? r.status; }, later = () => s.env.DB.prepare("DELETE FROM tries WHERE key = 'quick:eldoria'").bind().run();
    assert.equal(await ask(), 'off'); Object.assign(s.env, { GH_TOKEN: 'local-token', REPO: 'a/b' }); assert.equal(sent.length, 0);
    assert.equal(await ask('eldoria', ''), 401); assert.equal(await ask('unknown'), 'off');
    assert.equal(await ask(), 'started'); assert.deepEqual(sent.at(-1).slice(0, 3), ['POST', 'https://api.github.com/repos/a/b/actions/workflows/deploy.yml/dispatches', { ref: 'main', inputs: { quick: 'eldoria' } }]);
    const n = sent.length; assert.equal(await ask(), 'running'); assert.equal(sent.length, n); // at once again: nobody is asked
    await later(); runs = [{ status: 'in_progress' }]; assert.equal(await ask(), 'running'); assert.equal(sent.at(-1)[0], 'GET');
    await later(); runs = [{ status: 'completed' }]; answer = 403; assert.equal(await ask(), 'failed'); answer = 204; assert.equal(await ask(), 'started');
    await later(); await s.env.DB.prepare("UPDATE tries SET n = 50 WHERE key LIKE 'quick-day:%'").bind().run(); assert.equal(await ask(), 'limit');
    await s.post('/api/sync/eldoria/done', { name: 'Eldoria', at: Date.now() }, null, { authorization: 'Bearer local-sync' }); assert.equal(await ask(), 'fresh');
    const m = await machine(); await s.post('/api/register', { name: 'linh', proof: B, ...m }); await s.post('/api/user', { id: 2, action: 'approve', preset: 'xem', games: [] }, s.admin); const { cookie } = await s.login('linh', B, m); assert.equal(await ask('eldoria', cookie), 403);
  } finally { globalThis.fetch = real; }
});
