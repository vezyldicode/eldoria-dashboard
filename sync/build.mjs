// Collects the numbers of every game in games.json and hands them to the server of the dashboard (server/worker.js).
// What is stored there already is read first and only added to, so nothing that Roblox forgets is lost.
import { readFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import * as cfg from './config.mjs';
import { analytics, stores, publicInfo, names, sleep } from './roblox.mjs';
import { dayTotals } from '../site/telemetry.js';
import { cut, join } from '../site/parts.js';
import { PARTS } from '../site/access.js';

const { DAY } = cfg;
const utcDay = (t) => Math.floor(t / DAY) * DAY;
const flat = (series) => series[0]?.points ?? [];
const total = (s) => s.points.reduce((n, p) => n + p[1], 0);

// new points replace old ones of the same moment; the rest stays
export const lay = (old, fresh, from = 0) => { const m = new Map((old ?? []).filter((p) => p[0] >= from)); for (const p of fresh ?? []) m.set(p[0], p[1]); return [...m].sort((a, b) => a[0] - b[0]); };
export function layRows(old, fresh, from = 0) {
  const rows = new Map((old ?? []).map((s) => [s.key, s]));
  for (const s of fresh ?? []) rows.set(s.key, { key: s.key, label: s.label, points: lay(rows.get(s.key)?.points, s.points, from) });
  return [...rows.values()].map((s) => ({ ...s, points: s.points.filter((p) => p[0] >= from) })).filter((s) => s.points.length).sort((a, b) => total(b) - total(a));
}
const pack = (series, dim, most = 20) => series.map((s) => ({ key: String(s.by[dim] ?? '?'), label: String(s.label[dim] ?? s.by[dim] ?? '?'), points: s.points.filter((p) => p[1]) })).filter((s) => s.points.length).sort((a, b) => total(b) - total(a)).slice(0, most);

// Every number stands alone: one that fails is reported on the page "Nguồn dữ liệu" and the rest still arrives.
const asker = (status) => async (name, what, empty) => {
  try {
    const result = await what();
    const last = Array.isArray(result) ? Math.max(0, ...result.flatMap((s) => s.points?.map((p) => p[0]) ?? [])) || null : null;
    status.push({ name, ok: true, points: Array.isArray(result) ? result.reduce((n, s) => n + (s.points?.length ?? 1), 0) : null, last });
    return result;
  } catch (e) {
    status.push({ name, ok: false, error: `${e.status ? `HTTP ${e.status} ` : ''}${e.message}` });
    return empty;
  }
};

export async function collect({ game, key, includePlayers = false, old = null, ids = null, now = Date.now(), api = analytics(key, game.universe), store = stores(key, game.universe), pub = publicInfo, nameOf = names, log = console.log }) {
  const status = [], ask = asker(status);
  const info = (await pub(game.universe)) || old?.public || null;
  const end = utcDay(now) + DAY, born = Math.max(end - cfg.ROBLOX_DAYS * DAY, utcDay(Date.parse(game.since ?? info?.created ?? 0))); // a private game does not tell its birthday, so games.json may
  const known = (m) => old?.series?.[m]?.length;
  // where to begin: the whole past for a number that is not stored yet, else only the days Roblox may still correct
  const since = (stored) => (stored ? Math.max(born, end - cfg.RECENT_DAYS * DAY) : born);
  const spread = async (metric, from, options = {}, size = cfg.PART_DAYS, step = 'OneDay') => {
    const rows = new Map();
    for (let to = end; to > from; to -= size * DAY) for (const s of await api.query(metric, step, Math.max(from, to - size * DAY), to, options)) { const id = JSON.stringify(s.by); if (rows.has(id)) rows.get(id).points.push(...s.points); else rows.set(id, { ...s, points: [...s.points] }); }
    for (const s of rows.values()) s.points.sort((a, b) => a[0] - b[0]);
    return [...rows.values()];
  };
  const keep4 = end - cfg.SPLIT_DAYS * DAY;
  const data = { v: 2, id: game.id, game: game.name, universe: game.universe, generatedAt: now, start: Math.min(old?.start ?? Infinity, born), public: info, includePlayers, status,
    series: { ...old?.series }, split: structuredClone(old?.split ?? {}), windows: {}, bench: {}, hourly: { ...old?.hourly }, cohorts: { ...old?.cohorts }, economy: structuredClone(old?.economy ?? {}), funnels: [], cube: old?.cube,
    revenueSource: old?.revenueSource, products: old?.products, acquisition: old?.acquisition, firstSession: old?.firstSession, thumbs: old?.thumbs };
  const jobs = [], run = (...args) => { const p = ask(...args); jobs.push(p); return p; };

  // A test game: nobody asks Roblox about it, only what its own script has written. Without the right to read that, it is left out.
  if (game.gameOnly) {
    data.gameOnly = true; await players(data, { game, store, old, ids, nameOf, ask });
    const refused = status.find((s) => !s.ok); if (refused) throw Object.assign(new Error(refused.error), { quiet: true });
    log(`${game.name}: read`); return data;
  }
  // the first question also tells whether the key works at all
  const people = await ask('DailyActiveUsers', () => spread('DailyActiveUsers', since(known('DailyActiveUsers'))), []);
  const first = status.at(-1);
  if (!first.ok && /401|403/.test(first.error)) throw new Error(`Roblox refused the key for ${game.name} (${first.error}). It needs universe.analytics:read for universe ${game.universe}, and its owner needs the group permission to view analytics.`);
  data.series.DailyActiveUsers = lay(old?.series?.DailyActiveUsers, flat(people));

  const perfStart = Math.max(born, end - cfg.PERF_DAYS * DAY);
  for (const m of [...cfg.BASE.slice(1), ...cfg.RETENTION, ...cfg.PLAIN]) run(m, () => spread(m, since(known(m))), []).then((r) => { data.series[m] = lay(old?.series?.[m], flat(r)); });
  for (const m of cfg.PERF) run(m, () => api.query(m, 'OneDay', perfStart, end), []).then((r) => { data.series[m] = lay(old?.series?.[m], flat(r)); });
  await Promise.all(jobs);
  // A number without any value has no parts either: a young game would spend most of the 30 questions a minute on nothing.
  const has = (m) => data.series[m]?.some((p) => p[1]);
  const split = (m, dim, from, most) => run(`${m} / ${dim}`, () => spread(m, from, { breakdown: [dim] }, 180), []).then((r) => { const row = (data.split[m] ??= {}); row[dim] = layRows(row[dim], pack(r, dim, most), keep4); });
  for (const m of ['ClientCrashRate15m', 'ClientFpsAvg'].filter(has)) split(m, 'Platform', perfStart);
  for (const m of [...cfg.BASE, ...cfg.RETENTION].filter(has)) for (const dim of cfg.DIMENSIONS) {
    if (cfg.NO_ACQUISITION.has(m) && /Acquisition|IsNewUser/.test(dim)) continue;
    if (/^Forward/.test(m) && dim === 'IsNewUser') continue; // retention is about new players only
    split(m, dim, since(old?.split?.[m]?.[dim]?.length), dim === 'Country' ? 80 : 20);
  }
  if (has('DailyActiveUsers')) run('Combined filters', () => combined(api, born, end, has), null).then((r) => { if (r) data.cube = r; });
  const listed = (name, field, metric, dim, most) => run(name, () => spread(metric, since(old?.[field]?.length), { breakdown: [dim] }, 180), []).then((r) => { data[field] = layRows(old?.[field], pack(r, dim, most), keep4); });
  listed('DailyRevenue / RevenueSource', 'revenueSource', 'DailyRevenue', 'RevenueSource');
  listed('Robux by product', 'products', 'ItemMonetizationRevenue', 'ProductKey', 80);
  listed('DailyActiveUsers / AcquisitionSource', 'acquisition', 'DailyActiveUsers', 'AcquisitionSource');
  listed('First session length', 'firstSession', 'TotalSessionsEndedInBucket', 'SessionTimeBucket', 40);
  run('Players online per hour', () => api.query('PeakConcurrentPlayers', 'OneHour', perfStart, end), []).then((r) => { data.hourly.online = lay(old?.hourly?.online, flat(r)); });
  run('Robux per hour', () => spread('ItemMonetizationRevenue', Math.max(born, end - (old ? 8 : 90) * DAY), {}, 30, 'OneHour'), []).then((r) => { data.hourly.robux = lay(old?.hourly?.robux, flat(r)); });
  // Roblox answers at most 10 days (or 70 days for weeks) of cohorts at once
  run('Daily cohorts', () => spread('DailyCohortRetention', Math.max(born, end - 40 * DAY), { breakdown: ['CohortDay'] }, 10), []).then((r) => { data.cohorts.daily = layCohorts(old?.cohorts?.daily, cohorts(r, 'CohortDay')); });
  run('Weekly cohorts', () => spread('WeeklyCohortRetention', Math.max(born, end - 140 * DAY), { breakdown: ['CohortWeek'] }, 70, 'OneWeek'), []).then((r) => { data.cohorts.weekly = layCohorts(old?.cohorts?.weekly, cohorts(r, 'CohortWeek')); });
  run('Thumbnails: impressions', () => api.query('ThumbnailImpressions', 'None', Math.max(born, end - 30 * DAY), end, { breakdown: ['ThumbnailAsset'] }), []).then((r) => { data.thumbs = { ...data.thumbs, shown: sums(r, 'ThumbnailAsset') }; });
  run('Thumbnails: play rate', () => api.query('ThumbnailQualifiedPTR', 'None', Math.max(born, end - 30 * DAY), end, { breakdown: ['ThumbnailAsset'] }), []).then((r) => { data.thumbs = { ...data.thumbs, rate: sums(r, 'ThumbnailAsset') }; });

  // exact numbers of different people for the quick ranges; they end with the last day Roblox has finished
  const lastDay = data.series.DailyActiveUsers.at(-1)?.[0];
  if (lastDay) {
    data.lastDay = lastDay;
    for (const days of cfg.WINDOWS) for (const [part, shift] of [['now', 0], ['before', days]]) for (const m of ['DailyActiveUsers', 'PayingUsers'].filter(has)) {
      const to = lastDay + DAY - shift * DAY, from = to - days * DAY;
      if (to <= born) continue;
      run(`${m}, ${days} days (${part})`, () => api.query(m, 'None', Math.max(from, born), to), []).then((r) => { ((data.windows[days] ??= {})[part] ??= {})[m] = flat(r)[0]?.[1] ?? 0; });
    }
  }
  for (const m of cfg.BENCH) run(`Benchmark ${m}`, () => api.benchmark(m, end - 30 * DAY, end - DAY), null).then((r) => { const b = benchmark(r); if (b) data.bench[m] = b; });

  if (game.telemetry) {
    for (const c of game.currencies ?? cfg.CURRENCIES) {
      const filter = { CurrencyType: c }, e = (data.economy[c] ??= {});
      run(`${c}: in and out`, () => spread('EconomyTransactionAmount', since(e.flow?.length), { breakdown: ['FlowType'], filter }, 180), []).then((r) => { e.flow = layRows(e.flow, pack(r, 'FlowType'), keep4); });
      run(`${c}: by map`, () => spread('EconomyTransactionAmount', since(e.map?.length), { breakdown: ['FlowType', 'ItemSku'], filter }, 180), []).then((r) => { e.map = layRows(e.map?.map((s) => ({ ...s, key: `${s.flow}|${s.key}` })), r.map((s) => ({ key: `${s.by.FlowType}|${s.by.ItemSku}`, points: s.points })), keep4).map((s) => ({ flow: s.key.split('|')[0], key: s.key.slice(s.key.indexOf('|') + 1), points: s.points })); });
      run(`${c}: average wallet`, () => spread('EconomyAverageWalletBalance', since(e.wallet?.length), { filter }), []).then((r) => { e.wallet = lay(e.wallet, flat(r)); });
    }
    run('Funnels', async () => {
      for (const name of await api.dimensionValues('FunnelUserTotalCount', 'FunnelName', Math.max(born, end - 90 * DAY), end)) {
        const steps = {};
        for (const days of cfg.WINDOWS.slice(1)) for (const s of await api.query('FunnelUserTotalCount', 'None', Math.max(born, end - days * DAY), end, { breakdown: ['FunnelStep'], filter: { FunnelName: name } })) (steps[s.by.FunnelStep] ??= { step: +s.by.FunnelStep, name: s.label.FunnelStep, users: {} }).users[days] = s.points[0]?.[1] ?? 0;
        data.funnels.push({ name, steps: Object.values(steps).sort((a, b) => a.step - b.step) });
      }
      return [];
    }, []);
  }
  await Promise.all(jobs);
  if (game.telemetry) await players(data, { game, store, old, ids, nameOf, ask });
  status.sort((a, b) => a.ok - b.ok);
  log(`${game.name}: ${status.filter((s) => s.ok).length} of ${status.length} queries answered`);
  return data;
}

const sums = (series, dim) => series.map((s) => ({ key: String(s.by[dim]), value: s.points[0]?.[1] ?? 0 }));
function cohorts(series, dim) {
  const rows = {};
  for (const s of series) { const n = Number(String(s.by[dim]).replace(/\D/g, '')); for (const [t, v] of s.points) (rows[t] ??= [])[n] = v; }
  return Object.entries(rows).map(([t, values]) => ({ t: +t, values: Array.from(values, (v) => v ?? null) }));
}
const layCohorts = (old, fresh) => [...new Map([...(old ?? []), ...fresh].map((r) => [r.t, r])).values()].sort((a, b) => a.t - b.t);
function benchmark(r) {
  const out = { objective: /MINIMIZE/.test(r?.objective ?? '') ? 'min' : 'max' };
  for (const s of r?.result?.values ?? []) {
    const p = s.breakdownValue?.find((b) => b.dimension === 'Percentile')?.value, last = s.dataPoints?.at(-1);
    if (p && last) { out[`p${p}`] = s.dataPoints.reduce((n, d) => n + d.value, 0) / s.dataPoints.length; out.type = last.metadata?.benchmarkType; out.genre = last.metadata?.genre; }
  }
  return out.type || out.p50 !== undefined ? out : null;
}

// Every combination of the filters: { from, dims: {metric: [..]}, rows: {metric: [[[values], points]]} }
export async function combined(api, start, end, has = () => true) {
  const from = Math.max(start, end - cfg.CUBE_DAYS * DAY), out = { from, dims: {}, rows: {} };
  const ask = async (m, dims) => { const rows = new Map(); for (let to = end; to > from; to -= 30 * DAY) for (const s of await api.query(m, 'OneDay', Math.max(from, to - 30 * DAY), to, { breakdown: dims })) { const k = dims.map((d) => String(s.by[d] ?? '?')), id = k.join('|'); if (!rows.has(id)) rows.set(id, [k, []]); rows.get(id)[1].push(...s.points.filter((p) => p[1])); } out.dims[m] = dims; out.rows[m] = [...rows.values()].filter((r) => r[1].length); };
  let dims = null, why;
  for (const list of cfg.CUBE) try { await ask('DailyActiveUsers', list); dims = list; break; } catch (e) { if (e.status === 401 || e.status === 403) throw e; why = e; }
  if (!dims) throw why;
  const rest = dims.filter((d) => d !== 'IsNewUser');
  for (const m of [...cfg.BASE.slice(1), ...cfg.RETENTION].filter(has)) try { await ask(m, cfg.NO_ACQUISITION.has(m) || /^Forward/.test(m) ? rest : dims); } catch { delete out.dims[m]; delete out.rows[m]; }
  return out;
}

async function players(data, { game, store, old, ids, nameOf, ask }) {
  // The maps: what the game itself has written wins, removed maps keep their name.
  const found = await ask('Map catalogue', () => store.catalog(), null);
  data.catalog = { maps: { ...game.maps, ...old?.catalog?.maps, ...found?.maps }, bosses: { ...old?.catalog?.bosses, ...found?.bosses }, live: found?.at ?? old?.catalog?.live ?? null };
  data.days = old?.days ?? {};
  const list = await ask('Player records: list', () => store.seen(cfg.MAX_PLAYERS), null);
  if (!list) { data.records = old?.records; data.ids = ids; return; }
  const before = new Map((old?.records ?? []).map((p, i) => [ids?.[i], p]));
  const records = []; let reads = 0, waiting = 0;
  await ask('Player records: read', async () => {
    for (const { id, seen } of list) {
      const known = before.get(id);
      // Only somebody still in Roblox's list gets in: a player Roblox has erased disappears here with the next run as well.
      if (known && known.l === seen) { records.push({ ...known, id }); continue; }
      if (reads >= cfg.MAX_PLAYER_READS) { waiting++; if (known) records.push({ ...known, id }); continue; }
      reads++;
      const r = await store.record(id);
      if (r?.d) records.push({ ...r, id, name: known?.name });
    }
    return [];
  }, []);
  data.playerSync = { known: list.length, loaded: records.length, waiting, team: records.filter((p) => p.ad).length, newest: list[0]?.seen ?? null };
  const missing = data.includePlayers ? records.filter((p) => !p.name || /^Người chơi \d+$/.test(p.name)).map((p) => p.id) : [], named = missing.length ? await nameOf(missing) : {};
  for (const p of records) p.name = named[p.id] ?? p.name;
  data.records = records; data.ids = records.map((p) => p.id);
  // For ever, and without anybody's name: the totals of each day. A day only grows, so an erased or left out player does not lower it.
  for (const [day, d] of Object.entries(dayTotals(records.filter((p) => !p.ad)))) if (d.t >= (data.days[day]?.t ?? 0)) data.days[day] = d;
}

// Everything that is wrong with the settings, at once.
export async function problems({ key, games, make = (g) => analytics(key, g.universe) }) {
  if (!key) return ['no-key'];
  const found = [];
  for (const g of games.filter((y) => !y.gameOnly)) try { await make(g).query('DailyActiveUsers', 'OneDay', utcDay(Date.now()) - 7 * DAY, utcDay(Date.now())); } catch (e) {
    if (e.status === 401) return ['bad-key']; if (e.status === 403) found.push(`key-not-allowed:${g.id}`); else console.log(`::notice::key check: HTTP ${e.status} ${e.message}`);
  }
  return found;
}

// --- the server of the dashboard
export function server(url, token) {
  const call = async (method, path, body) => {
    for (let n = 1; ; n++) {
      const r = await fetch(`${url.replace(/\/$/, '')}/api/sync/${path}`, { method, headers: { authorization: `Bearer ${token}` }, body, signal: AbortSignal.timeout(120_000) }).catch((e) => ({ status: 0, statusText: e.name }));
      if (r.ok || r.status === 404) return r;
      if (n >= 4 || r.status === 401) throw new Error(`the dashboard server answered ${r.status} ${r.statusText} to ${method} ${path}`);
      await sleep(2000 * n);
    }
  };
  return {
    // null only when the server says "never stored". Any other trouble stops the run: writing over a history that could not be read would lose it.
    async read(game, part) { const r = await call('GET', `${game}/${part}`); return r.status === 404 ? null : JSON.parse(gunzipSync(Buffer.from(await r.arrayBuffer())).toString('utf8')); },
    write: (game, part, value) => call('PUT', `${game}/${part}`, gzipSync(JSON.stringify(value))),
    done: (game, body) => call('POST', `${game}/done`, JSON.stringify(body)),
  };
}
export async function syncGame({ game, key, place, includePlayers, ...rest }) {
  const parts = await Promise.all(PARTS.map((p) => place.read(game.id, p))), ids = await place.read(game.id, 'ids');
  const data = await collect({ game, key, includePlayers, old: parts.some(Boolean) ? join(parts) : null, ids, ...rest });
  const { ids: now, ...open } = data, out = cut(open);
  for (const p of PARTS) await place.write(game.id, p, out[p] ?? { part: p });
  await place.write(game.id, 'ids', now ?? []);
  await place.done(game.id, { name: game.name, at: data.generatedAt });
  return data;
}
// Somebody has reloaded the page: only what the game itself writes, in seconds. Roblox's own numbers change once a day and would take minutes
// (30 questions a minute), so they stay as they are. Only parts that changed are written: the free store takes 1000 writes a day.
export async function quickGame({ game, key, place, includePlayers = false, now = Date.now(), store = stores(key, game.universe), nameOf = names, log = console.log }) {
  const parts = await Promise.all(PARTS.map((p) => place.read(game.id, p))), ids = await place.read(game.id, 'ids');
  if (!parts.some(Boolean)) { log(`${game.name}: nothing stored yet, the full sync comes first`); return null; }
  const old = join(parts), { named, priced, ...kept } = old, fresh = [];
  const data = { ...kept, generatedAt: now, includePlayers, status: fresh };
  await players(data, { game, store, old, ids, nameOf, ask: asker(fresh) });
  const again = new Set(fresh.map((s) => s.name)); data.status = [...fresh, ...(old.status ?? []).filter((s) => !again.has(s.name))].sort((a, b) => a.ok - b.ok);
  const { ids: list, ...open } = data, out = cut(open), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const [i, p] of PARTS.entries()) if (!same(out[p] ?? { part: p }, parts[i])) await place.write(game.id, p, out[p] ?? { part: p });
  if (!same(list ?? [], ids)) await place.write(game.id, 'ids', list ?? []);
  await place.done(game.id, { name: game.name, at: now });
  log(`${game.name}: quick, ${data.playerSync?.loaded ?? 0} players`); return data;
}

if (import.meta.filename === process.argv[1]) {
  const games = JSON.parse(readFileSync(new URL('../games.json', import.meta.url))), { DASH_URL, SYNC_TOKEN, INCLUDE_PLAYERS } = process.env;
  const key = process.env.ROBLOX_API_KEY?.trim();
  if (!DASH_URL || !SYNC_TOKEN) { console.log('::warning::DASH_URL or SYNC_TOKEN is not set yet: run "npm run setup" once.'); process.exit(0); }
  const includePlayers = /^\s*true\s*$/i.test(INCLUDE_PLAYERS ?? ''), quick = process.env.QUICK?.trim();
  if (quick) { const game = games.find((g) => g.id === quick && g.telemetry); if (game && key) await quickGame({ game, key, place: server(DASH_URL, SYNC_TOKEN), includePlayers }); else console.log('::notice::quick: no such game'); process.exit(0); }
  const wrong = await problems({ key, games });
  for (const w of wrong) console.log(`::error::${w}`);
  let failed = wrong.length > 0;
  if (!wrong.some((w) => !w.includes(':'))) for (const game of games.filter((g) => !wrong.includes(`key-not-allowed:${g.id}`))) {
    try { const d = await syncGame({ game, key, place: server(DASH_URL, SYNC_TOKEN), includePlayers }); for (const s of d.status.filter((x) => !x.ok)) console.log(`::notice::${game.id}: ${s.name}: ${s.error}`); } catch (e) { if (e.quiet) { console.log(`::notice::${game.id} is left out: ${e.message}`); continue; } failed = true; console.log(`::error::${game.id}: ${e.message}`); }
  }
  process.exit(failed ? 1 : 0);
}
