// The whole dashboard on this computer: the real server/worker.js with a database in memory. `npm run serve`, then http://localhost:4173
// The setup code is "local". Everything is gone when it stops. Also used by the tests.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, normalize, extname } from 'node:path';
import worker from '../server/worker.js';

const root = join(import.meta.dirname, '..', 'site'), types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
export function environment() {
  const db = new DatabaseSync(':memory:'); db.exec(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8'));
  const kv = new Map();
  const statement = (sql, v = []) => { const args = () => (/\?\d/.test(sql) ? [Object.fromEntries(v.map((x, i) => [`?${i + 1}`, x]))] : v); return { bind: (...x) => statement(sql, x), first: async () => db.prepare(sql).get(...args()) ?? null, all: async () => ({ results: db.prepare(sql).all(...args()) }), run: async () => db.prepare(sql).run(...args()) }; };
  return { PEPPER: 'local-pepper', SYNC_TOKEN: 'local-sync', SETUP_CODE: 'local', DB: { prepare: (sql) => statement(sql) }, kv,
    DATA: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); } },
    ASSETS: { async fetch(req) {
      const path = normalize(decodeURIComponent(new URL(req.url).pathname)).replace(/^[\\/]+/, '') || 'index.html';
      try { if (path.includes('..')) throw 0; return new Response(await readFile(join(root, path)), { headers: { 'content-type': types[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-store' } }); } catch { return new Response('not found', { status: 404 }); }
    } } };
}
if (import.meta.filename === process.argv[1]) {
  const env = environment(), port = process.env.PORT || 4173;
  if (existsSync(join(root, 'demo.json'))) { // the invented game stands in for a synchronised one
    const list = JSON.parse(readFileSync(join(root, 'demo.json'))), names = ['core', 'stay', 'money', 'economy', 'source', 'tech', 'play', 'buys', 'people'];
    for (const part of names) { const value = list.find((p) => p.part === part); if (value) env.kv.set(`g:mau:${part}`, new Uint8Array(gzipSync(JSON.stringify(value))).buffer); }
    await env.DB.prepare("INSERT INTO games (id, name, source, at) VALUES ('mau', 'Game mẫu', 'sync', ?)").bind(Date.now()).run();
  }
  createServer(async (q, r) => {
    const chunks = []; for await (const c of q) chunks.push(c);
    const res = await worker.fetch(new Request(`http://${q.headers.host}${q.url}`, { method: q.method, headers: q.headers, ...(chunks.length && { body: Buffer.concat(chunks) }) }), env, {});
    r.writeHead(res.status, Object.fromEntries(res.headers)); r.end(Buffer.from(await res.arrayBuffer()));
  }).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}  (setup code: local)`));
}
