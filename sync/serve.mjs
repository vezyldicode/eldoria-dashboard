// Local preview of site/ (the page needs http, not file://).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname } from 'node:path';
const root = join(import.meta.dirname, '..', 'site'), types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
createServer(async (q, r) => {
  const path = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)).replace(/^[\\/]+/, '') || 'index.html';
  try { if (path.includes('..')) throw 0; const body = await readFile(join(root, path)); r.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body); } catch { r.writeHead(404).end('not found'); }
}).listen(process.env.PORT || 4173, '127.0.0.1');
