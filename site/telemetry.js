// Turns the per-player records (game/Telemetry.server.luau) into the numbers of a period. Used by the sync AND by the browser,
// so both always count the same way. A record: d[day] = {n sessions, t/a seconds played/active, x deaths, qd quits after a death,
// h[hour] seconds, m[map] = {t, a, d, q}, k[killer], gi/go gold in/out, mi/mo gems in/out, c[currency] = {i, o}, e[event][label]};
// a, rt, hg, l1, l2, bo = how the player grows, see progress.js;
// o = sums of days too old to keep one by one; b purchases; s sessions; up/mp play time at the first time a level / map was reached.
export const DAY = 86400;
export const dayOf = (seconds) => Math.floor(seconds / DAY);
const sum = (list, f) => list.reduce((n, x) => n + (f(x) || 0), 0);
const every = () => true;
export function quantile(values, q) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b), i = (s.length - 1) * q, lo = Math.floor(i);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
}
export const median = (values) => quantile(values, 0.5);

// the time and deaths of one day, whole or in some maps only; null = not there that day
function inside(d, maps) {
  if (!maps) return { t: d.t ?? 0, a: d.a ?? 0, x: d.x ?? 0 };
  const r = { t: 0, a: 0, x: 0 };
  for (const [id, m] of Object.entries(d.m ?? {})) if (maps.has(id)) { r.t += m.t ?? 0; r.a += m.a ?? 0; r.x += m.d ?? 0; }
  return r.t ? r : null;
}

// One player inside a period. from / to = day numbers (UTC), both included. keep(day) = which of those days count (weekdays);
// maps = a Set: only the time and the deaths there count.
export function playerIn(p, from, to, { keep = every, maps = null } = {}) {
  const r = { id: p.id, name: p.name, team: !!p.ad, level: p.lv ?? 1, rebirths: p.rb ?? 0, first: p.f, last: p.l, days: 0, sessions: 0, seconds: 0, active: 0, deaths: 0, robux: 0, buys: 0, goldIn: 0, goldOut: 0, maps: {} };
  for (const [key, d] of Object.entries(p.d ?? {})) {
    if (+key < from || +key > to || !keep(+key)) continue;
    const part = inside(d, maps); if (!part) continue;
    r.days++; r.sessions += d.n ?? 0; r.seconds += part.t; r.active += part.a; r.deaths += part.x; r.goldIn += d.gi ?? 0; r.goldOut += d.go ?? 0;
    for (const [map, m] of Object.entries(d.m ?? {})) if (!maps || maps.has(map)) r.maps[map] = (r.maps[map] ?? 0) + (m.t ?? 0);
  }
  for (const b of p.b ?? []) if (dayOf(b.t) >= from && dayOf(b.t) <= to && keep(dayOf(b.t))) { r.robux += b.r; r.buys++; }
  r.favourite = Object.entries(r.maps).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return r;
}

const SUMS = ['qd', 'gi', 'go', 'mi', 'mo'];
const bump = (o, k, v) => { if (v) o[k] = (o[k] ?? 0) + v; };
// Everything about a day that names nobody. This is what is kept for ever.
export function dayTotals(players, { from = -Infinity, to = Infinity, keep = every, maps: only = null } = {}) {
  const days = {};
  for (const p of players) {
    for (const [key, d] of Object.entries(p.d ?? {})) {
      if (+key < from || +key > to || !keep(+key)) continue;
      const part = inside(d, only); if (!part) continue;
      const day = (days[key] ??= { players: 0, sessions: 0, t: 0, a: 0, x: 0, robux: 0, h: {}, m: {}, k: {}, c: {}, e: {} });
      day.players++; day.sessions += d.n ?? 0; day.t += part.t; day.a += part.a; day.x += part.x;
      for (const k of SUMS) bump(day, k, d[k]);
      for (const [h, s] of Object.entries(d.h ?? {})) bump(day.h, h, s);
      for (const [name, n] of Object.entries(d.k ?? {})) bump(day.k, name, n);
      for (const [name, c] of Object.entries(d.c ?? {})) { const row = (day.c[name] ??= {}); bump(row, 'i', c.i); bump(row, 'o', c.o); }
      for (const [name, list] of Object.entries(d.e ?? {})) { const row = (day.e[name] ??= {}); for (const [label, n] of Object.entries(list)) bump(row, label, n); }
      for (const [id, m] of Object.entries(d.m ?? {})) if (!only || only.has(id)) { const row = (day.m[id] ??= { t: 0, a: 0, d: 0, q: 0, p: 0 }); row.p++; for (const k of ['t', 'a', 'd', 'q']) row[k] += m[k] ?? 0; }
    }
    for (const b of p.b ?? []) if (days[dayOf(b.t)]) days[dayOf(b.t)].robux += b.r;
  }
  return days;
}

// players may be null (a file with totals only). kept = the day totals of the archive; they fill what the records no longer tell.
export function aggregate(players, from, to, { now = Date.now() / 1000, gone = 14, keep = every, maps: only = null, kept = null } = {}) {
  const days = players ? dayTotals(players, { from, to, keep, maps: only }) : {};
  let whole = true; // is every day covered by records? Only then different people can be counted
  for (const [key, d] of Object.entries(kept ?? {})) if (+key >= from && +key <= to && keep(+key) && d.t > (days[key]?.t ?? 0) + 1) {
    if (only) { const m = Object.fromEntries(Object.entries(d.m ?? {}).filter(([id]) => only.has(id))), rows = Object.values(m); if (!rows.length) continue; days[key] = { ...d, m, t: sum(rows, (r) => r.t), a: sum(rows, (r) => r.a), x: sum(rows, (r) => r.d) }; } else days[key] = d;
    whole = false;
  }
  const list = Object.values(days), maps = {}, killers = {}, events = {}, hours = {};
  for (const [key, d] of Object.entries(days)) {
    for (const [h, s] of Object.entries(d.h ?? {})) hours[key * 24 + +h] = s;
    for (const [name, n] of Object.entries(d.k ?? {})) bump(killers, name, n);
    for (const [name, labels] of Object.entries(d.e ?? {})) { const row = (events[name] ??= {}); for (const [label, n] of Object.entries(labels)) bump(row, label, n); }
    for (const [id, m] of Object.entries(d.m ?? {})) { const map = (maps[id] ??= { id, t: 0, a: 0, d: 0, q: 0, pd: 0 }); for (const k of ['t', 'a', 'd', 'q']) map[k] += m[k] ?? 0; map.pd += m.p ?? 0; }
  }
  const people = (players ?? []).map((p) => playerIn(p, from, to, { keep, maps: only })).filter((p) => p.days);
  if (players && whole) for (const m of Object.values(maps)) m.p = people.filter((p) => m.id in p.maps).length;
  const payers = people.filter((p) => p.robux > 0).sort((a, b) => b.robux - a.robux), spent = sum(payers, (p) => p.robux);
  const top = (share) => (spent ? sum(payers.slice(0, Math.max(1, Math.round(people.length * share))), (p) => p.robux) / spent : null);
  return {
    from, to, days, hours, events, players: players && whole ? people.length : null, playerDays: sum(list, (d) => d.players),
    sessions: sum(list, (d) => d.sessions), seconds: sum(list, (d) => d.t), active: sum(list, (d) => d.a), deaths: sum(list, (d) => d.x),
    maps: Object.values(maps).sort((a, b) => b.t - a.t), killers: Object.entries(killers).sort((a, b) => b[1] - a[1]).slice(0, 15),
    pay: { payers: payers.length, robux: spent, median: median(payers.map((p) => p.robux)), top1: top(0.01), top10: top(0.1) },
    life: life(players ?? [], now, gone),
  };
}

// Not about a period but about the whole life of the accounts: pace, how far they come, where the ones who left stopped.
export function life(players, now, gone) {
  const pace = {}, reach = {}, stopped = {}, stoppedMap = {}, levels = {}, firstBuy = [];
  let left = 0;
  for (const p of players) {
    for (const [level, s] of Object.entries(p.up ?? {})) (pace[level] ??= []).push(s);
    for (const [map, s] of Object.entries(p.mp ?? {})) (reach[map] ??= []).push(s);
    const band = Math.floor(((p.lv ?? 1) - 1) / 5) * 5 + 1;
    levels[band] = (levels[band] ?? 0) + 1;
    if (now - (p.l ?? now) > gone * DAY) {
      left++;
      stopped[band] = (stopped[band] ?? 0) + 1;
      const map = p.s?.at(-1)?.m; if (map) stoppedMap[map] = (stoppedMap[map] ?? 0) + 1;
    }
    if (p.b?.length) firstBuy.push((Math.min(...p.b.map((b) => b.t)) - p.f) / DAY);
  }
  return {
    players: players.length, left, gone, levels, stopped, stoppedMap, firstBuyDays: median(firstBuy),
    pace: Object.entries(pace).map(([level, s]) => ({ level: +level, n: s.length, median: median(s), fast: quantile(s, .25), slow: quantile(s, .75) })).sort((a, b) => a.level - b.level),
    reach: Object.entries(reach).map(([map, s]) => ({ map, n: s.length, median: median(s) })),
  };
}
