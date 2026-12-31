// The server of the dashboard (Cloudflare Worker). It knows the accounts and hands out exactly those parts of the data a person may see.
//   env.DB (D1): accounts, sessions, log     env.DATA (KV): the numbers, one gzipped entry per game and part     env.ASSETS: the page
//   secrets: PEPPER (makes stored password hashes useless without it), SYNC_TOKEN (the GitHub sync), SETUP_CODE (first admin, lost admin device),
//            GH_TOKEN (optional: may start the sync workflow of env.REPO, so that a reload brings new numbers)
//
// The password never arrives here: the browser stretches it (PBKDF2, 600 000 rounds) and sends the result. A login needs that AND a signature
// of the device key, which the browser made at registration and cannot give away (non-extractable). A web page cannot read real hardware
// serial numbers; this key is the strongest thing it has. It is lost when the browser data is cleared, then the admin resets the device.
import { clean, partsFor, PRESETS, PARTS, NAME, GAME_ID } from '../site/access.js';

const HOUR = 3600e3, SESSION = 7 * 24 * HOUR, NONCE = 3 * 60e3, MOST_PENDING = 50, BACKUPS = 400 * 86400;
const text = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const bytes = (h) => new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16)));
const sha = async (t) => hex(await crypto.subtle.digest('SHA-256', text.encode(t)));
const mac = async (secret, t) => hex(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', text.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), text.encode(t)));
const random = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));
const same = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

class Stop extends Error { constructor(status, code) { super(code); this.status = status; } }
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });
const cookie = (value, seconds) => ({ 'set-cookie': `__Host-session=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${seconds}` });

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try { return await api(req, env, url, ctx); } catch (e) {
      if (e instanceof Stop) return json({ error: e.message }, e.status);
      console.error(e.stack ?? e); return json({ error: 'server' }, 500);
    }
  },
};

const one = (env, sql, ...v) => env.DB.prepare(sql).bind(...v).first();
const all = async (env, sql, ...v) => (await env.DB.prepare(sql).bind(...v).all()).results;
const run = (env, sql, ...v) => env.DB.prepare(sql).bind(...v).run();
const note = (env, who, what) => run(env, 'INSERT INTO log (at, who, what) VALUES (?, ?, ?)', Date.now(), who, what);

async function api(req, env, url, ctx) {
  const path = url.pathname.slice(5).split('/').map(decodeURIComponent), [head] = path, post = req.method === 'POST';
  if (head === 'sync') return sync(req, env, path);
  // a form on another site must not act in somebody's name (the cookie is SameSite=Strict as well)
  if (req.method !== 'GET' && req.headers.get('origin') !== url.origin) throw new Stop(403, 'origin');
  const body = post && head !== 'import' ? await req.json().catch(() => { throw new Stop(400, 'body'); }) : null;
  if (head === 'nonce' && post) return json({ nonce: await makeNonce(env) });
  if (head === 'setup' && post) return setup(env, body, req);
  if (head === 'register' && post) return register(env, body, req);
  if (head === 'login' && post) return login(env, body, req);
  const me = await who(req, env);
  if (head === 'me' && !post) return json(me ? await view(env, me) : { state: (await one(env, 'SELECT 1 AS x FROM users WHERE admin = 1')) ? 'guest' : 'setup' });
  if (!me) throw new Stop(401, 'login');
  if (head === 'logout' && post) { await run(env, 'DELETE FROM sessions WHERE hash = ?', me.session); return json({ ok: true }, 200, cookie('', 0)); }
  if (head === 'password' && post) return password(env, me, body);
  if (head === 'refresh' && post) return refresh(env, me, body?.game);
  if (head === 'data' && !post) return data(env, me, path[1], path[2]);
  if (!me.admin) throw new Stop(403, 'admin');
  if (head === 'users' && !post) return json({ users: (await all(env, 'SELECT id, name, admin, status, preset, rights, games, note, machine, device IS NOT NULL AS bound, device_at, created, seen FROM users ORDER BY admin DESC, status = \'pending\' DESC, name')).map((u) => ({ ...u, rights: JSON.parse(u.rights), games: JSON.parse(u.games), machine: JSON.parse(u.machine) })), log: await all(env, 'SELECT at, who, what FROM log ORDER BY id DESC LIMIT 60') });
  if (head === 'user' && post) return change(env, me, body);
  if (head === 'game' && post) return game(env, me, body);
  if (head === 'import' && req.method === 'PUT') return take(req, env, me, path[1], path[2]);
  throw new Stop(404, 'unknown');
}

// ---------------------------------------------------------------- who is it
async function who(req, env) {
  const token = /(?:^|;\s*)__Host-session=([0-9a-f]{64})/.exec(req.headers.get('cookie') ?? '')?.[1]; if (!token) return null;
  const session = await sha(token), u = await one(env, 'SELECT u.*, s.expires FROM sessions s JOIN users u ON u.id = s.user WHERE s.hash = ?', session);
  if (!u || u.expires < Date.now() || u.status !== 'active') return null;
  if (Date.now() - (u.seen ?? 0) > HOUR) await run(env, 'UPDATE users SET seen = ? WHERE id = ?', Date.now(), u.id);
  return { ...u, session, rights: JSON.parse(u.rights), games: JSON.parse(u.games) };
}
const mayOpen = (me, id) => me.admin || me.games.includes('*') || me.games.includes(id);
async function view(env, me) {
  const games = (await all(env, 'SELECT * FROM games ORDER BY source = \'sync\' DESC, name')).filter((g) => mayOpen(me, g.id));
  return { state: 'in', name: me.name, admin: !!me.admin, rights: me.admin ? null : clean(me.rights), games, ...(me.admin && { waiting: (await one(env, 'SELECT COUNT(*) AS n FROM users WHERE status = \'pending\'')).n }) };
}

// A login question that needs no storage: time + random + our own signature.
async function makeNonce(env) { const t = `${Date.now().toString(36)}.${random(12)}`; return `${t}.${await mac(env.PEPPER, `nonce|${t}`)}`; }
async function goodNonce(env, nonce) { const [t, r, m] = String(nonce).split('.'); return same(m, await mac(env.PEPPER, `nonce|${t}.${r}`)) && Math.abs(Date.now() - parseInt(t, 36)) < NONCE; }

// Ten wrong tries in a quarter of an hour, then a pause; per name and per address.
async function brake(env, keys, most = 10) { for (const k of keys) { const r = await one(env, 'SELECT n, until FROM tries WHERE key = ?', k); if (r && r.until > Date.now() && r.n >= most) throw new Stop(429, 'slow'); } }
async function wrong(env, keys, minutes = 15) { for (const k of keys) await run(env, 'INSERT INTO tries (key, n, until) VALUES (?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET n = CASE WHEN until < ?3 THEN 1 ELSE n + 1 END, until = ?2', k, Date.now() + minutes * 60e3, Date.now()); }
const address = async (req, env) => `ip:${(await mac(env.PEPPER, req.headers.get('cf-connecting-ip') ?? '-')).slice(0, 24)}`; // never the address itself

function form(b) {
  const name = String(b?.name ?? '').trim().toLowerCase(); if (!NAME.test(name)) throw new Stop(400, 'name');
  if (!/^[0-9a-f]{64}$/.test(b.proof)) throw new Stop(400, 'proof');
  return { name, proof: b.proof };
}
function deviceOf(b) {
  const k = b.device; if (k?.kty !== 'EC' || k.crv !== 'P-256' || typeof k.x !== 'string' || typeof k.y !== 'string' || k.x.length > 50 || k.y.length > 50) throw new Stop(400, 'device');
  const m = Object.fromEntries(['os', 'browser', 'screen', 'cores', 'gpu', 'zone'].map((f) => [f, String(b.machine?.[f] ?? '').slice(0, 120)]));
  return { key: JSON.stringify({ kty: 'EC', crv: 'P-256', x: k.x, y: k.y }), machine: JSON.stringify(m) };
}
const passHash = (env, name, proof) => mac(env.PEPPER, `pass|${name}|${proof}`);
async function signed(key, nonce, name, sig) {
  try { const k = await crypto.subtle.importKey('jwk', JSON.parse(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']); return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, bytes(sig), text.encode(`${nonce}|${name}`)); } catch { return false; }
}
async function enter(env, user) {
  const token = random(); await run(env, 'DELETE FROM sessions WHERE expires < ?', Date.now());
  await run(env, 'INSERT INTO sessions (hash, user, expires) VALUES (?, ?, ?)', await sha(token), user.id, Date.now() + SESSION);
  await run(env, 'UPDATE users SET seen = ? WHERE id = ?', Date.now(), user.id);
  return json({ ok: true }, 200, cookie(token, SESSION / 1000));
}

// The first account. Only with the code that "npm run setup" printed, and only while there is no admin.
async function setup(env, b, req) {
  const ip = await address(req, env); await brake(env, [ip]);
  if (await one(env, 'SELECT 1 AS x FROM users WHERE admin = 1')) throw new Stop(409, 'done');
  if (!same(String(b.code ?? '').trim(), env.SETUP_CODE)) { await wrong(env, [ip]); throw new Stop(403, 'code'); }
  const { name, proof } = form(b), d = deviceOf(b);
  await run(env, "INSERT INTO users (name, pass, admin, status, games, device, machine, device_at, created) VALUES (?, ?, 1, 'active', '[\"*\"]', ?, ?, ?, ?)", name, await passHash(env, name, proof), d.key, d.machine, Date.now(), Date.now());
  await note(env, name, 'Tạo tài khoản quản trị');
  return enter(env, await one(env, 'SELECT id FROM users WHERE name = ?', name));
}
async function register(env, b, req) {
  const ip = await address(req, env), { name, proof } = form(b), d = deviceOf(b); await brake(env, [`reg:${ip}`], 5);
  if (!(await one(env, 'SELECT 1 AS x FROM users WHERE admin = 1'))) throw new Stop(409, 'setup');
  if ((await one(env, "SELECT COUNT(*) AS n FROM users WHERE status = 'pending'")).n >= MOST_PENDING) throw new Stop(429, 'full');
  await wrong(env, [`reg:${ip}`], 24 * 60);
  if (await one(env, 'SELECT 1 AS x FROM users WHERE name = ?', name)) throw new Stop(409, 'taken');
  await run(env, 'INSERT INTO users (name, pass, note, device, machine, device_at, created) VALUES (?, ?, ?, ?, ?, ?, ?)', name, await passHash(env, name, proof), String(b.note ?? '').slice(0, 200), d.key, d.machine, Date.now(), Date.now());
  await note(env, name, 'Đăng ký, chờ duyệt');
  return json({ ok: true });
}
async function login(env, b, req) {
  const { name, proof } = form(b), d = deviceOf(b), ip = await address(req, env), keys = [`name:${name}`, ip]; await brake(env, [ip]);
  if (!(await goodNonce(env, b.nonce))) throw new Stop(400, 'nonce');
  const u = await one(env, 'SELECT * FROM users WHERE name = ?', name), held = await signed(d.key, b.nonce, name, b.sig);
  // too many wrong tries for a name stop strangers, never the person at the known machine
  if (!(held && u?.device === d.key)) await brake(env, keys);
  if (!same(await passHash(env, name, proof), u?.pass ?? '0'.repeat(64))) { await wrong(env, keys); throw new Stop(401, 'wrong'); }
  if (u.status !== 'active') throw new Stop(403, u.status);
  if (!held) throw new Stop(400, 'device');
  if (u.device !== d.key) {
    const lost = u.admin && b.code && same(String(b.code).trim(), env.SETUP_CODE); // the admin has nobody who could reset the device
    if (u.device && !lost) { await wrong(env, keys); await note(env, name, `Bị chặn: đúng mật khẩu nhưng từ máy khác (${JSON.parse(d.machine).os}, ${JSON.parse(d.machine).browser})`); throw new Stop(403, u.admin ? 'other-device-admin' : 'other-device'); }
    await run(env, 'UPDATE users SET device = ?, machine = ?, device_at = ? WHERE id = ?', d.key, d.machine, Date.now(), u.id);
    await run(env, 'DELETE FROM sessions WHERE user = ?', u.id);
    await note(env, name, 'Gắn với một máy mới');
  }
  return enter(env, u);
}
async function password(env, me, b) {
  const old = form({ ...b, name: me.name, proof: b.old }), fresh = form({ ...b, name: me.name, proof: b.proof }), key = [`name:${me.name}`]; await brake(env, key);
  if (!same(await passHash(env, me.name, old.proof), me.pass)) { await wrong(env, key); throw new Stop(401, 'wrong'); }
  await run(env, 'UPDATE users SET pass = ? WHERE id = ?', await passHash(env, me.name, fresh.proof), me.id);
  await run(env, 'DELETE FROM sessions WHERE user = ? AND hash <> ?', me.id, me.session);
  await note(env, me.name, 'Đổi mật khẩu');
  return json({ ok: true });
}

// ---------------------------------------------------------------- the admin
async function change(env, me, b) {
  const u = await one(env, 'SELECT * FROM users WHERE id = ?', Number(b.id) || 0); if (!u) throw new Stop(404, 'user');
  if (u.admin) throw new Stop(403, 'admin'); // one admin; nobody, not even by mistake, blocks or deletes it here
  const set = (sql, ...v) => run(env, `UPDATE users SET ${sql} WHERE id = ?`, ...v, u.id), out = () => run(env, 'DELETE FROM sessions WHERE user = ?', u.id);
  switch (b.action) {
    case 'approve': await set("status = 'active', preset = ?, rights = ?, games = ?", PRESETS[b.preset] ? b.preset : null, JSON.stringify(clean(b.rights ?? PRESETS[b.preset]?.rights)), JSON.stringify(list(b.games))); await note(env, me.name, `Duyệt ${u.name}`); break;
    case 'block': await set("status = 'blocked'"); await out(); await note(env, me.name, `Khóa ${u.name}`); break;
    case 'unblock': await set("status = 'active'"); await note(env, me.name, `Mở khóa ${u.name}`); break;
    case 'device': await set("device = NULL, device_at = NULL"); await out(); await note(env, me.name, `Cho ${u.name} đổi máy`); break;
    case 'rights': await set('preset = ?, rights = ?', PRESETS[b.preset] ? b.preset : null, JSON.stringify(clean(b.rights))); await note(env, me.name, `Đổi quyền của ${u.name}`); break;
    case 'games': await set('games = ?', JSON.stringify(list(b.games))); await note(env, me.name, `Đổi game của ${u.name}`); break;
    case 'delete': await out(); await run(env, 'DELETE FROM users WHERE id = ?', u.id); await note(env, me.name, `Xóa ${u.name}`); break;
    default: throw new Stop(400, 'action');
  }
  return json({ ok: true });
}
const list = (games) => (Array.isArray(games) ? games : []).filter((g) => g === '*' || GAME_ID.test(g)).slice(0, 100);

// Games that come from an Excel file. Games of the sync cannot be overwritten or deleted from the page.
async function game(env, me, b) {
  if (!GAME_ID.test(b.id)) throw new Stop(400, 'game');
  const g = await one(env, 'SELECT * FROM games WHERE id = ?', b.id);
  if (g?.source === 'sync') throw new Stop(409, 'sync-game');
  if (b.action === 'save') { await run(env, "INSERT INTO games (id, name, source, at) VALUES (?1, ?2, 'excel', ?3) ON CONFLICT(id) DO UPDATE SET name = ?2, at = ?3", b.id, String(b.name ?? b.id).slice(0, 80), Date.now()); await note(env, me.name, `Lưu game ${b.name} từ Excel`); }
  else if (b.action === 'delete' && g) { for (const p of PARTS) await env.DATA.delete(`g:${b.id}:${p}`); await run(env, 'DELETE FROM games WHERE id = ?', b.id); await note(env, me.name, `Xóa game ${g.name}`); }
  else throw new Stop(400, 'action');
  return json({ ok: true });
}
async function take(req, env, me, id, part) {
  if (!GAME_ID.test(id) || !PARTS.includes(part)) throw new Stop(400, 'game');
  if ((await one(env, 'SELECT source FROM games WHERE id = ?', id))?.source === 'sync') throw new Stop(409, 'sync-game');
  return store(req, env, id, part);
}

// ---------------------------------------------------------------- a reload asks for new numbers
// At most one quick sync per game in QUIET, QUICKS a day for all games together (the free store takes 1000 writes a day, the hourly sync
// needs up to 720 of them), and none while another sync runs: GitHub keeps only one waiting run and would drop the full one.
const QUIET = 3 * 60e3, QUICKS = 50;
async function refresh(env, me, id) {
  if (!GAME_ID.test(id) || !mayOpen(me, id)) throw new Stop(403, 'game');
  const g = await one(env, "SELECT at FROM games WHERE id = ? AND source = 'sync'", id), now = Date.now(); if (!g || !env.GH_TOKEN || !env.REPO) return json({ state: 'off' });
  if (now - g.at < QUIET) return json({ state: 'fresh' });
  const claim = await run(env, 'INSERT INTO tries (key, n, until) VALUES (?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET until = ?2 WHERE until < ?3', `quick:${id}`, now + QUIET, now);
  if (!(claim.meta?.changes ?? claim.changes)) return json({ state: 'running' });
  const free = () => run(env, 'DELETE FROM tries WHERE key = ?', `quick:${id}`); // nothing was started: the next reload may try again
  const day = `quick-day:${new Date(now).toISOString().slice(0, 10)}`; if (((await one(env, 'SELECT n FROM tries WHERE key = ?', day))?.n ?? 0) >= QUICKS) { await free(); return json({ state: 'limit' }); }
  const github = (path, more) => fetch(`https://api.github.com/repos/${env.REPO}/actions/${path}`, { ...more, headers: { authorization: `Bearer ${env.GH_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'studio-dashboard', 'x-github-api-version': '2022-11-28' } });
  try {
    const runs = await github('workflows/deploy.yml/runs?per_page=10'); if (!runs.ok) throw new Error(`runs ${runs.status}`);
    if ((await runs.json()).workflow_runs.some((r) => r.status !== 'completed')) return json({ state: 'running' });
    const start = await github('workflows/deploy.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { quick: id } }) }); if (!start.ok) throw new Error(`start ${start.status}`);
  } catch (e) { console.error(`quick sync: ${e.message}`); await free(); return json({ state: 'failed' }); }
  await run(env, 'INSERT INTO tries (key, n, until) VALUES (?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET n = n + 1', day, now + 48 * HOUR);
  await run(env, "DELETE FROM tries WHERE key LIKE 'quick-day:%' AND until < ?", now);
  return json({ state: 'started' });
}

// ---------------------------------------------------------------- the numbers
async function data(env, me, id, part) {
  if (!GAME_ID.test(id) || !PARTS.includes(part) || !mayOpen(me, id)) throw new Stop(403, 'game');
  if (!me.admin && !partsFor(clean(me.rights)).includes(part)) throw new Stop(403, 'part');
  return give(env, id, part);
}
async function give(env, id, part) {
  const file = await env.DATA.get(`g:${id}:${part}`, 'arrayBuffer'); if (!file) throw new Stop(404, 'empty');
  return new Response(file, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}
async function store(req, env, id, part) {
  const file = await req.arrayBuffer(), head = new Uint8Array(file, 0, Math.min(2, file.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b || file.byteLength > 24e6) throw new Stop(400, 'file');
  await env.DATA.put(`g:${id}:${part}`, file); return json({ ok: true });
}
async function sync(req, env, [, id, part]) {
  const token = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!env.SYNC_TOKEN || !same(token, env.SYNC_TOKEN)) throw new Stop(401, 'token');
  if (!GAME_ID.test(id ?? '') || ![...PARTS, 'ids', 'done'].includes(part)) throw new Stop(400, 'game');
  if (req.method === 'GET') return give(env, id, part);
  if (req.method === 'PUT') {
    // the first write of a month keeps the version before it, for a good year
    const kept = `b:${new Date().toISOString().slice(0, 7)}:${id}:${part}`;
    if (!(await env.DATA.get(kept, 'arrayBuffer'))) { const before = await env.DATA.get(`g:${id}:${part}`, 'arrayBuffer'); if (before) await env.DATA.put(kept, before, { expirationTtl: BACKUPS }); }
    return store(req, env, id, part);
  }
  const b = await req.json();
  await run(env, "INSERT INTO games (id, name, source, at) VALUES (?1, ?2, 'sync', ?3) ON CONFLICT(id) DO UPDATE SET name = ?2, source = 'sync', at = ?3", id, String(b.name ?? id).slice(0, 80), Number(b.at) || Date.now());
  return json({ ok: true });
}
