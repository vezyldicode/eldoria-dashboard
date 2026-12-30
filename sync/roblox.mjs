// Talks to Roblox Open Cloud. Errors never contain the key.
import { STORE, SEEN, CATALOG, STORE_READS_PER_MIN, QUERIES_PER_MIN } from './config.mjs';

const HOST = 'https://apis.roblox.com';
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

async function request(key, method, path, body, tries = 5) {
  for (let n = 1; ; n++) {
    let res;
    try {
      res = await fetch(HOST + path, { method, headers: { 'x-api-key': key, 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    } catch (e) {
      if (n >= tries) throw new ApiError(0, 0, `network: ${e.name}`);
      await sleep(1000 * 2 ** n); continue;
    }
    const json = await res.json().catch(() => null);
    if (res.ok && !json?.error) return json;
    const code = json?.error?.code ?? json?.errors?.[0]?.code ?? json?.code ?? 0;
    const message = json?.error?.message ?? json?.errors?.[0]?.message ?? json?.message ?? res.statusText;
    // 3000 = the question was too big; asking again does not help
    const again = (res.status === 429 && code !== 3000) || res.status >= 500;
    if (!again || n >= tries) throw new ApiError(res.status, code, String(message).slice(0, 200));
    await sleep((Number(res.headers.get('retry-after')) || (res.status === 429 && Number(res.headers.get('x-ratelimit-reset')) + n) || 2 ** n) * 1000);
  }
}

// Evenly spread, never in bursts.
function pacer(perMinute) {
  let next = 0;
  return async () => { const at = Math.max(Date.now(), next); next = at + 60_000 / perMinute; await sleep(at - Date.now()); };
}

const turns = new Map(); // the limit belongs to the key, not to the game
export function analytics(key, universe) {
  if (!turns.has(key)) turns.set(key, pacer(QUERIES_PER_MIN));
  const turn = turns.get(key);
  let running = 0; const queue = [];
  const slot = async () => { if (running >= 3) await new Promise((go) => queue.push(go)); running++; };
  const free = () => { running--; queue.shift()?.(); };

  async function operation(path, body) {
    await slot();
    try {
      await turn();
      let answer = await request(key, 'POST', path, body);
      for (let n = 0; answer && !answer.done; n++) {
        if (n > 40) throw new ApiError(504, 0, 'the query did not finish');
        await sleep(Math.min(1000 * 1.4 ** n, 8000));
        answer = await request(key, 'GET', `/analytics-query-api/${answer.path}`);
      }
      return answer?.response?.values ?? [];
    } finally { free(); }
  }
  const iso = (d) => new Date(d).toISOString();
  return {
    // -> [{ by: {Platform: 'Phone'}, label: {...}, points: [[ms, value]] }]
    async query(metric, granularity, start, end, { breakdown, filter, limit } = {}) {
      const values = await operation(`/analytics-query-api/v1/universes/${universe}/metrics`, {
        metric, granularity, startTime: iso(start), endTime: iso(end), ...(breakdown && { breakdown }), ...(limit && { limit }),
        ...(filter && { filter: Object.entries(filter).map(([dimension, v]) => ({ dimension, values: [].concat(v), operation: 'In' })) }),
      });
      return values.map((s) => ({
        by: Object.fromEntries((s.breakdowns ?? []).map((b) => [b.dimension, b.value])),
        label: Object.fromEntries((s.breakdowns ?? []).map((b) => [b.dimension, b.displayValue ?? b.value])),
        points: (s.dataPoints ?? []).filter((p) => p.status !== 'NotStatisticallySignificant' && Number.isFinite(p.value)).map((p) => [Date.parse(p.time), p.value]),
      }));
    },
    async dimensionValues(metric, dimension, start, end) {
      const values = await operation(`/analytics-query-api/v1/universes/${universe}/dimension-values`, { metric, dimensions: [dimension], startTime: iso(start), endTime: iso(end) });
      return (values.find((v) => v.dimension === dimension)?.values ?? []).map((v) => v.value);
    },
    async benchmark(metric, start, end) {
      const day = (t) => iso(Math.floor(t / 864e5) * 864e5);
      return request(key, 'POST', `/analytics-benchmark/v1/universes/${universe}/benchmarks`, { metric, startTime: day(start), endTime: day(end) });
    },
  };
}

export function stores(key, universe) {
  const pace = pacer(STORE_READS_PER_MIN); // the game needs the same limit for its saves
  const base = `/cloud/v2/universes/${universe}`;
  const entry = async (name) => { await pace(); try { return (await request(key, 'GET', `${base}/data-stores/${STORE}/entries/${name}`)).value; } catch (e) { if (e.status === 404) return null; throw e; } };
  return {
    // everybody, last seen first: [{ id, seen }]
    async seen(most) {
      const list = []; let token = '';
      do {
        await pace();
        const page = await request(key, 'GET', `${base}/ordered-data-stores/${SEEN}/scopes/global/entries?maxPageSize=100&orderBy=${encodeURIComponent('value desc')}${token && `&pageToken=${encodeURIComponent(token)}`}`);
        for (const e of page.orderedDataStoreEntries ?? []) {
          const id = /^User_(\d+)$/.exec(e.id)?.[1];
          if (id) list.push({ id: Number(id), seen: Number(e.value) });
        }
        token = page.nextPageToken || '';
      } while (token && list.length < most);
      return list.slice(0, most);
    },
    record: (id) => entry(`User_${id}`),
    catalog: () => entry(CATALOG),
  };
}

// Public numbers, no key needed.
export async function publicInfo(universe) {
  const get = async (url) => { try { const r = await fetch(url, { signal: AbortSignal.timeout(20_000) }); return r.ok ? await r.json() : null; } catch { return null; } };
  const [game, votes] = await Promise.all([get(`https://games.roblox.com/v1/games?universeIds=${universe}`), get(`https://games.roblox.com/v1/games/votes?universeIds=${universe}`)]);
  const g = game?.data?.[0], v = votes?.data?.[0];
  // while a game is private Roblox may answer with an empty shell (year 1, no title): that is no number to show
  return g && Date.parse(g.created) > 0 && { name: g.name, visits: g.visits, favorites: g.favoritedCount, playing: g.playing, updated: g.updated, created: g.created, up: v?.upVotes ?? 0, down: v?.downVotes ?? 0, genre: g.genre_l2 || g.genre_l1 };
}
export async function names(ids) {
  const found = {};
  for (let i = 0; i < ids.length; i += 100) {
    try {
      const r = await fetch('https://users.roblox.com/v1/users', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userIds: ids.slice(i, i + 100), excludeBannedUsers: false }), signal: AbortSignal.timeout(20_000) });
      if (r.ok) for (const u of (await r.json()).data) found[u.id] = u.name;
    } catch { /* the ID is shown instead */ }
    await sleep(300);
  }
  return found;
}
