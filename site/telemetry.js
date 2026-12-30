// Turns the per-player records (game/Telemetry.server.luau) into the numbers of a period. Used by the sync AND by the browser,
// so both always count the same way. A record: d[day] = {n sessions, t/a seconds played/active, x deaths, qd quits after a death,
// h[hour] seconds, m[map] = {t, a, d, q}, k[killer], gi/go gold in/out, mi/mo gems in/out}; b purchases; s sessions; up/mp first times.
export const DAY = 86400;
export const dayOf = (seconds) => Math.floor(seconds / DAY);
const sum = (list, f) => list.reduce((n, x) => n + (f(x) || 0), 0);
export function quantile(values, q) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b), i = (s.length - 1) * q, lo = Math.floor(i);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
}
export const median = (values) => quantile(values, 0.5);

// One player inside a period. from / to = day numbers (UTC), both included. keep(day) = which of those days count (weekdays);
// maps = a Set: only the time and the deaths there count.
const every = () => true;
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

// the time and deaths of one day, whole or in some maps only; null = not there that day
function inside(d, maps) {
  if (!maps) return { t: d.t ?? 0, a: d.a ?? 0, x: d.x ?? 0 };
  const r = { t: 0, a: 0, x: 0 };
  for (const [id, m] of Object.entries(d.m ?? {})) if (maps.has(id)) { r.t += m.t ?? 0; r.a += m.a ?? 0; r.x += m.d ?? 0; }
  return r.t ? r : null;
}

export function aggregate(players, from, to, { now = Date.now() / 1000, gone = 14, keep = every, maps: only = null } = {}) {
  const maps = {}, killers = {}, hours = {}, days = {};
  const people = [];
  for (const p of players) {
    let here = false;
    for (const [key, d] of Object.entries(p.d ?? {})) {
      const day = +key;
      if (day < from || day > to || !keep(day)) continue;
      const part = inside(d, only); if (!part) continue;
      here = true;
      const total = (days[day] ??= { players: 0, sessions: 0, t: 0, a: 0, x: 0, gi: 0, go: 0, mi: 0, mo: 0, robux: 0, m: {} });
      total.players++; total.sessions += d.n ?? 0;
      total.t += part.t; total.a += part.a; total.x += part.x;
      for (const k of ['gi', 'go', 'mi', 'mo']) total[k] += d[k] ?? 0;
      for (const [hour, s] of Object.entries(d.h ?? {})) { const at = day * 24 + +hour; hours[at] = (hours[at] ?? 0) + s; }
      for (const [name, n] of Object.entries(d.k ?? {})) killers[name] = (killers[name] ?? 0) + n;
      for (const [id, m] of Object.entries(d.m ?? {})) {
        if (only && !only.has(id)) continue;
        const map = (maps[id] ??= { id, t: 0, a: 0, d: 0, q: 0, who: new Set() });
        map.t += m.t ?? 0; map.a += m.a ?? 0; map.d += m.d ?? 0; map.q += m.q ?? 0; map.who.add(p.id);
        total.m[id] = (total.m[id] ?? 0) + (m.t ?? 0);
      }
    }
    if (here) people.push(playerIn(p, from, to, { keep, maps: only }));
  }
  for (const p of players) for (const b of p.b ?? []) { const d = dayOf(b.t); if (days[d]) days[d].robux += b.r; }
  const payers = people.filter((p) => p.robux > 0).sort((a, b) => b.robux - a.robux);
  const spent = sum(payers, (p) => p.robux);
  const top = (share) => spent ? sum(payers.slice(0, Math.max(1, Math.round(people.length * share))), (p) => p.robux) / spent : null;
  return {
    from, to, players: people.length, sessions: sum(people, (p) => p.sessions), seconds: sum(people, (p) => p.seconds), active: sum(people, (p) => p.active), deaths: sum(people, (p) => p.deaths),
    maps: Object.values(maps).map(({ who, ...m }) => ({ ...m, p: who.size })).sort((a, b) => b.t - a.t),
    killers: Object.entries(killers).sort((a, b) => b[1] - a[1]).slice(0, 15), hours, days,
    pay: { payers: payers.length, robux: spent, median: median(payers.map((p) => p.robux)), top1: top(0.01), top10: top(0.1) },
    life: life(players, now, gone),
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
