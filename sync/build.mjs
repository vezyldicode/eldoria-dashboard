// Collects everything and writes site/data.enc (encrypted). Without ROBLOX_API_KEY it writes nothing and says so.
import { writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import * as cfg from './config.mjs';
import { analytics, stores, publicInfo, names } from './roblox.mjs';
import { encrypt, decrypt, checkPassphrase } from './crypto.mjs';
import { aggregate } from '../site/telemetry.js';

const DAY = 864e5;
const utcDay = (t) => Math.floor(t / DAY) * DAY;

export async function collect({ key, includePlayers = false, old = null, now = Date.now(), api = analytics(key), store = stores(key), pub = publicInfo, nameOf = names, log = console.log }) {
  const status = [];
  // Every number stands alone: one that fails is reported on the page "Nguồn dữ liệu" and the rest still arrives.
  const ask = async (name, what, empty) => {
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

  const info = await pub();
  const end = utcDay(now) + DAY;
  const start = Math.max(end - cfg.HISTORY_DAYS * DAY, info?.created ? utcDay(Date.parse(info.created)) : 0);
  const data = { v: 1, universe: cfg.UNIVERSE, game: cfg.GAME, generatedAt: now, start, public: info || null, series: {}, split: {}, windows: {}, bench: {}, hourly: {}, cohorts: {}, economy: {}, custom: {}, funnels: [], includePlayers, status };
  const flat = (series) => series[0]?.points ?? [];
  const jobs = [];
  const run = (...args) => { const p = ask(...args); jobs.push(p); return p; };

  // the first question also tells whether the key works at all
  data.series.DailyActiveUsers = flat(await ask('DailyActiveUsers', () => api.query('DailyActiveUsers', 'OneDay', start, end), []));
  const first = status.at(-1);
  if (!first.ok && /401|403/.test(first.error)) throw new Error(`Roblox refused the key (${first.error}). It needs universe.analytics:read for universe ${cfg.UNIVERSE}, and its owner needs the group permission to view analytics.`);

  const perfStart = Math.max(start, end - cfg.PERF_DAYS * DAY);
  for (const m of [...cfg.BASE.slice(1), ...cfg.RETENTION, ...cfg.PLAIN]) run(m, () => api.query(m, 'OneDay', start, end), []).then((r) => { data.series[m] = flat(r); });
  for (const m of cfg.PERF) run(m, () => api.query(m, 'OneDay', perfStart, end), []).then((r) => { data.series[m] = flat(r); });
  await Promise.all(jobs);
  // A number without any value has no parts either: a young game would spend most of the 30 questions a minute on nothing.
  const has = (m) => data.series[m]?.some((p) => p[1]);
  for (const m of ['ClientCrashRate15m', 'ClientFpsAvg'].filter(has)) run(`${m} / Platform`, () => api.query(m, 'OneDay', perfStart, end, { breakdown: ['Platform'] }), []).then((r) => { data.split[m] = { Platform: pack(r, 'Platform') }; });
  for (const m of [...cfg.BASE, ...cfg.RETENTION].filter(has)) for (const dim of cfg.DIMENSIONS) {
    if (cfg.NO_ACQUISITION.has(m) && /Acquisition|IsNewUser/.test(dim)) continue;
    if (/^Forward/.test(m) && dim === 'IsNewUser') continue; // retention is about new players only
    run(`${m} / ${dim}`, () => api.query(m, 'OneDay', start, end, { breakdown: [dim] }), []).then((r) => { (data.split[m] ??= {})[dim] = pack(r, dim, dim === 'Country' ? 80 : 20); });
  }
  if (has('DailyActiveUsers')) run('Combined filters', () => combined(api, start, end, has), null).then((r) => { if (r) data.cube = r; });
  run('DailyRevenue / RevenueSource', () => api.query('DailyRevenue', 'OneDay', start, end, { breakdown: ['RevenueSource'] }), []).then((r) => { data.revenueSource = pack(r, 'RevenueSource'); });
  run('Robux by product', () => api.query('ItemMonetizationRevenue', 'OneDay', start, end, { breakdown: ['ProductKey'] }), []).then((r) => { data.products = pack(r, 'ProductKey', 40); });
  run('DailyActiveUsers / AcquisitionSource', () => api.query('DailyActiveUsers', 'OneDay', start, end, { breakdown: ['AcquisitionSource'] }), []).then((r) => { data.acquisition = pack(r, 'AcquisitionSource'); });
  run('First session length', () => api.query('TotalSessionsEndedInBucket', 'OneDay', start, end, { breakdown: ['SessionTimeBucket'] }), []).then((r) => { data.firstSession = pack(r, 'SessionTimeBucket', 40); });
  run('Players online per hour', () => api.query('PeakConcurrentPlayers', 'OneHour', perfStart, end), []).then((r) => { data.hourly.online = flat(r); });
  run('Robux per hour', () => api.query('ItemMonetizationRevenue', 'OneHour', Math.max(start, end - 90 * DAY), end), []).then((r) => { data.hourly.robux = flat(r); });
  // Roblox answers at most 10 days (or 70 days for weeks) of cohorts at once
  const inParts = async (m, step, from, size, dim) => { const all = []; for (let to = end; to > from; to -= size * DAY) all.push(...await api.query(m, step, Math.max(from, to - size * DAY), to, { breakdown: [dim] })); return all; };
  run('Daily cohorts', () => inParts('DailyCohortRetention', 'OneDay', Math.max(start, end - 40 * DAY), 10, 'CohortDay'), []).then((r) => { data.cohorts.daily = cohorts(r, 'CohortDay'); });
  run('Weekly cohorts', () => inParts('WeeklyCohortRetention', 'OneWeek', Math.max(start, end - 140 * DAY), 70, 'CohortWeek'), []).then((r) => { data.cohorts.weekly = cohorts(r, 'CohortWeek'); });
  run('Thumbnails: impressions', () => api.query('ThumbnailImpressions', 'None', Math.max(start, end - 30 * DAY), end, { breakdown: ['ThumbnailAsset'] }), []).then((r) => { (data.thumbs ??= {}).shown = totals(r, 'ThumbnailAsset'); });
  run('Thumbnails: play rate', () => api.query('ThumbnailQualifiedPTR', 'None', Math.max(start, end - 30 * DAY), end, { breakdown: ['ThumbnailAsset'] }), []).then((r) => { (data.thumbs ??= {}).rate = totals(r, 'ThumbnailAsset'); });

  // exact numbers of different people for the quick ranges; they end with the last day Roblox has finished
  const lastDay = data.series.DailyActiveUsers.at(-1)?.[0];
  if (lastDay) {
    data.lastDay = lastDay;
    for (const days of cfg.WINDOWS) for (const [part, shift] of [['now', 0], ['before', days]]) for (const m of ['DailyActiveUsers', 'PayingUsers']) {
      const to = lastDay + DAY - shift * DAY, from = to - days * DAY;
      if (to <= start) continue;
      run(`${m}, ${days} days (${part})`, () => api.query(m, 'None', Math.max(from, start), to), []).then((r) => { ((data.windows[days] ??= {})[part] ??= {})[m] = flat(r)[0]?.[1] ?? 0; });
    }
  }
  for (const m of cfg.BENCH) run(`Benchmark ${m}`, () => api.benchmark(m, end - 30 * DAY, end - DAY), null).then((r) => { const b = benchmark(r); if (b) data.bench[m] = b; });

  // what the game itself sends to Roblox analytics (game/Telemetry.server.luau); empty until that script is live
  for (const c of cfg.CURRENCIES) {
    const filter = { CurrencyType: c }, e = (data.economy[c] = {});
    run(`${c}: in and out`, () => api.query('EconomyTransactionAmount', 'OneDay', start, end, { breakdown: ['FlowType'], filter }), []).then((r) => { e.flow = pack(r, 'FlowType'); });
    run(`${c}: by map`, () => api.query('EconomyTransactionAmount', 'OneDay', start, end, { breakdown: ['FlowType', 'ItemSku'], filter }), []).then((r) => { e.map = r.map((s) => ({ flow: s.by.FlowType, key: s.by.ItemSku, points: s.points })); });
    run(`${c}: average wallet`, () => api.query('EconomyAverageWalletBalance', 'OneDay', start, end, { filter }), []).then((r) => { e.wallet = flat(r); });
  }
  for (const [event, metric, field] of [['MapTime', 'CustomEventSumValue', 1], ['MapTime', 'CustomEventCountUser', 1], ['Death', 'CustomEventCount', 1], ['Death', 'CustomEventCount', 2], ['Quit', 'CustomEventCount', 1], ['LevelPace', 'CustomEventAvgValue', 1]]) {
    const dim = `CustomField${field}`;
    run(`${event}: ${metric} / ${dim}`, () => api.query(metric, 'OneDay', start, end, { breakdown: [dim], filter: { CustomEventName: event } }), []).then((r) => { (data.custom[event] ??= {})[`${metric}/${field}`] = pack(r, dim, 60).map((s) => ({ ...s, key: s.key.replace(/^(Map|Killer|Level) - /, '') })); });
  }
  run('Funnels', async () => {
    for (const name of await api.dimensionValues('FunnelUserTotalCount', 'FunnelName', Math.max(start, end - 90 * DAY), end)) {
      const steps = {};
      for (const days of cfg.WINDOWS.slice(1)) {
        const r = await api.query('FunnelUserTotalCount', 'None', Math.max(start, end - days * DAY), end, { breakdown: ['FunnelStep'], filter: { FunnelName: name } });
        for (const s of r) (steps[s.by.FunnelStep] ??= { step: +s.by.FunnelStep, name: s.label.FunnelStep, users: {} }).users[days] = s.points[0]?.[1] ?? 0;
      }
      data.funnels.push({ name, steps: Object.values(steps).sort((a, b) => a.step - b.step) });
    }
    return [];
  }, []);
  await Promise.all(jobs);

  // Roblox forgets the hourly numbers after 28 days; the last file still has the older ones
  for (const k of ['online']) data.hourly[k] = join(old?.hourly?.[k], data.hourly[k], end - cfg.HISTORY_DAYS * DAY);
  for (const m of cfg.PERF) data.series[m] = join(old?.series?.[m], data.series[m], start);

  await players(data, { store, old, nameOf, ask, now, includePlayers });
  status.sort((a, b) => a.ok - b.ok);
  log(`${status.filter((s) => s.ok).length} of ${status.length} queries answered`);
  return data;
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

const pack = (series, dim, most = 12) => series.map((s) => ({ key: String(s.by[dim] ?? '?'), label: String(s.label[dim] ?? s.by[dim] ?? '?'), points: s.points.filter((p) => p[1]) }))
  .filter((s) => s.points.length).sort((a, b) => b.points.reduce((n, p) => n + p[1], 0) - a.points.reduce((n, p) => n + p[1], 0)).slice(0, most);
const totals = (series, dim) => series.map((s) => ({ key: String(s.by[dim]), value: s.points[0]?.[1] ?? 0 }));
function cohorts(series, dim) {
  const rows = {};
  for (const s of series) { const n = Number(String(s.by[dim]).replace(/\D/g, '')); for (const [t, v] of s.points) (rows[t] ??= [])[n] = v; }
  return Object.entries(rows).map(([t, values]) => ({ t: +t, values: Array.from(values, (v) => v ?? null) })).sort((a, b) => a.t - b.t);
}
function benchmark(r) {
  const out = { objective: /MINIMIZE/.test(r?.objective ?? '') ? 'min' : 'max' };
  for (const s of r?.result?.values ?? []) {
    const p = s.breakdownValue?.find((b) => b.dimension === 'Percentile')?.value, last = s.dataPoints?.at(-1);
    if (p && last) { out[`p${p}`] = s.dataPoints.reduce((n, d) => n + d.value, 0) / s.dataPoints.length; out.type = last.metadata?.benchmarkType; out.genre = last.metadata?.genre; }
  }
  return out.type || out.p50 !== undefined ? out : null;
}
const join = (old, fresh, from) => { const m = new Map((old ?? []).filter((p) => p[0] >= from)); for (const p of fresh ?? []) m.set(p[0], p[1]); return [...m].sort((a, b) => a[0] - b[0]); };

async function players(data, { store, old, nameOf, ask, now, includePlayers }) {
  const list = await ask('Player records: list', () => store.seen(cfg.MAX_PLAYERS), null);
  if (!list) return;
  const before = new Map((old?.records ?? []).map((p) => [p.id, p]));
  const records = []; let reads = 0, waiting = 0;
  await ask('Player records: read', async () => {
    for (const { id, seen } of list) {
      const known = before.get(id);
      // Only somebody still in Roblox's list gets in: a player Roblox has erased disappears here with the next run as well.
      if (known && known.l === seen) { records.push(known); continue; }
      if (reads >= cfg.MAX_PLAYER_READS) { waiting++; if (known) records.push(known); continue; }
      reads++;
      const r = await store.record(id);
      if (r?.d) records.push({ ...r, id });
    }
    return [];
  }, []);
  data.playerSync = { known: list.length, loaded: records.length, waiting, team: records.filter((p) => p.ad).length, newest: list[0]?.seen ?? null }; // not logged: the logs of a public repository are public
  if (includePlayers) {
    const missing = records.filter((p) => !p.name).map((p) => p.id);
    const known = await nameOf(missing);
    for (const p of records) p.name ??= known[p.id] ?? before.get(p.id)?.name;
    data.records = records;
  }
  // Without INCLUDE_PLAYERS only sums leave this function: no ids, no names.
  if (!includePlayers && records.length) {
    const today = Math.floor(now / DAY), real = records.filter((p) => !p.ad);
    data.telemetry = Object.fromEntries([...cfg.WINDOWS, cfg.HISTORY_DAYS].map((n) => [n, aggregate(real, today - n + 1, today, { now: now / 1000 })]));
  }
}

async function previous(url, pass) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    return r.ok ? await decrypt(Buffer.from(await r.arrayBuffer()), pass, cfg.UNIVERSE) : null;
  } catch { return null; } // first run, or the passphrase was changed
}

// Everything that is wrong with the settings, at once. The page shows these codes in words (site/app.js, PROBLEMS).
export async function problems({ key, pass, api = key && analytics(key) }) {
  const found = [];
  if (!key) found.push('no-key');
  if (!pass) found.push('no-passphrase'); else try { checkPassphrase(pass); } catch { found.push('short-passphrase'); }
  if (key) try { await api.query('DailyActiveUsers', 'OneDay', utcDay(Date.now()) - 7 * DAY, utcDay(Date.now())); } catch (e) {
    if (e.status === 401) found.push('bad-key'); else if (e.status === 403) found.push('key-not-allowed'); else console.log(`::notice::key check: HTTP ${e.status} ${e.message}`);
  }
  return found;
}

if (import.meta.filename === process.argv[1]) {
  const { ROBLOX_API_KEY, DASH_PASSPHRASE: pass, SITE_URL, INCLUDE_PLAYERS } = process.env;
  const key = ROBLOX_API_KEY?.trim(), file = new URL('../site/data.enc', import.meta.url), online = SITE_URL && `${SITE_URL.replace(/\/?$/, '/')}data.enc?${Date.now()}`;
  const wrong = await problems({ key, pass });
  if (wrong.length) {
    if (existsSync(file)) rmSync(file);
    console.log(`::error::Not synchronised: ${wrong.join(', ')}`);
    // data that is already online stays online; otherwise the page itself says what is missing
    const there = online && (await fetch(online, { method: 'HEAD' }).catch(() => null))?.ok;
    if (there) process.exit(1);
    writeFileSync(new URL('../site/status.json', import.meta.url), JSON.stringify({ at: Date.now(), problems: wrong }));
  } else {
    const old = existsSync(file) ? await decrypt(readFileSync(file), pass, cfg.UNIVERSE).catch(() => null) : online ? await previous(online, pass) : null;
    const data = await collect({ key, includePlayers: /^\s*true\s*$/i.test(INCLUDE_PLAYERS ?? ''), old: old?.universe === cfg.UNIVERSE ? old : null });
    writeFileSync(file, await encrypt(data, pass, cfg.UNIVERSE));
    for (const s of data.status.filter((s) => !s.ok)) console.log(`::notice::${s.name}: ${s.error}`);
  }
}
