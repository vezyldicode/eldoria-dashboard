// How players grow: level, Gold, gear, rebirths and bosses against play time and level (page "Người chơi", tab "Biểu đồ tiến độ").
// Fields of a record written by game/Telemetry.server.luau: up[level] and rt[].s = play seconds; a = where watching began; hg[hour] = Gold
// of that hour of play; l1[level] = {g, y, s} Gold, Mythic, Secret at that level in the first life; bo[boss], see there.
// A chart counts only whom it knows from the start: somebody met at level 40 would seem to have reached it in a minute.
export const TOP = 0.3;    // the dashed line: the best 30% of the players of a chart
export const LEAST = 3;    // fewer players than this make no point
export const OVER = 10;    // more than this many levels above the door of the boss's map = a player who has outgrown it
const HOUR = 3600;
const mean = (list) => list.reduce((n, v) => n + v, 0) / list.length;

export const played = (p) => Object.values(p.d ?? {}).reduce((n, d) => n + (d.t ?? 0), p.o?.t ?? 0);
const born = (p) => !!p.a && p.a.l <= 1 && !p.a.r;               // every number known since level 1
const climbed = (p) => born(p) || p.up?.[2] != null;             // the levels are known since level 1 (records older than `a` have only these)
const fresh = (p) => !(p.a ? p.a.r : p.rb);                      // no rebirth before we began to watch
const lastOfFirstLife = (p) => p.rt?.[0]?.l ?? p.lv ?? 1;

// rows: one Map per player, x -> value. Returns the points {x, n, mean, good}, x rising.
// good = the mean of the best 30% of those who are there at x. Who is best is decided over the whole chart, not at each point: a player's
// score is the average place (0..1) among the others at every x. `+ LEAST` keeps somebody with one lucky point from leading.
export function line(rows, { low = false, least = LEAST } = {}) {
  const at = new Map(), score = rows.map(() => ({ sum: 0, n: 0 }));
  rows.forEach((row, i) => { for (const [x, v] of row) { if (!at.has(x)) at.set(x, []); at.get(x).push([i, v]); } });
  const points = [...at].filter(([, list]) => list.length >= least).sort((a, b) => a[0] - b[0]);
  for (const [, list] of points) {
    list.sort((a, b) => (low ? b[1] - a[1] : a[1] - b[1])); // worst first
    for (let from = 0; from < list.length;) {
      let to = from; while (to < list.length && list[to][1] === list[from][1]) to++;
      const place = (from + to) / 2 / list.length - 0.5; // the same value, the same place
      for (; from < to; from++) { const s = score[list[from][0]]; s.sum += place; s.n++; }
    }
  }
  const final = score.map((s) => s.sum / (s.n + LEAST));
  return points.map(([x, list]) => {
    const best = [...list].sort((a, b) => final[b[0]] - final[a[0]] || a[0] - b[0]).slice(0, Math.ceil(list.length * TOP - 1e-9));
    return { x, n: list.length, mean: mean(list.map((v) => v[1])), good: mean(best.map((v) => v[1])) };
  });
}

// Half hours while the game is young, bigger steps later, never more than about 50 points. The end is where fewer than LEAST players are left.
export function hourStep(players, whole = false) {
  const longest = players.map((p) => played(p) / HOUR).sort((a, b) => b - a)[LEAST - 1] ?? 0;
  return [0.5, 1, 2, 5, 10, 20, 50, 100].find((s) => (!whole || s >= 1) && longest / s <= 50) ?? 200;
}
function byHour(players, value, whole) {
  const step = hourStep(players, whole);
  return players.map((p) => { const row = new Map(), end = played(p) / HOUR, f = value(p, step); for (let h = 0; h <= end; h += step) { const v = f(h); if (v != null) row.set(h, v); } return row; });
}

// highest level reached after so many hours; a rebirth does not take it away
export function levelByHour(players) {
  return line(byHour(players.filter(climbed), (p) => { const up = Object.entries(p.up ?? {}).map(([l, s]) => [+l, s]).sort((a, b) => a[0] - b[0]); return (h) => { let level = 1; for (const [l, s] of up) if (s <= h * HOUR) level = l; return level; }; }));
}
// minutes from level x - 1 to level x, first life only: later the same levels are climbed again before a new one comes
export function minutesPerLevel(players) {
  return line(players.filter(fresh).map((p) => {
    const row = new Map(), end = p.rt?.[0]?.s ?? Infinity;
    for (const [key, s] of Object.entries(p.up ?? {})) { const l = +key, before = l === 2 ? (climbed(p) ? 0 : null) : p.up[l - 1]; if (before != null && s <= end && s >= before) row.set(l, (s - before) / 60); }
    return row;
  }), { low: true });
}
export function rebirthsByHour(players) {
  return line(byHour(players.filter((p) => fresh(p) && p.a && climbed(p)), (p) => (h) => (p.rt ?? []).filter((r) => r.s <= h * HOUR).length));
}
// key: g Gold, y Mythic, s Secret. sum = everything until the level is reached; else what came while standing on it (finished levels only)
export function byLevel(players, key, sum) {
  return line(players.filter(born).map((p) => { const row = new Map(), end = lastOfFirstLife(p); let all = 0; for (let l = 1; l <= end; l++) { const v = p.l1?.[l]?.[key] ?? 0; if (sum) row.set(l, all); else if (l < end) row.set(l, v); all += v; } return row; }));
}
// sum = everything received in the first x hours; else per hour of play, the average of the step that ends at x
export function goldByHour(players, sum) {
  return line(byHour(players.filter(born), (p, step) => { const until = [0], end = Math.floor(played(p) / HOUR); for (let h = 0; h < end; h++) until.push(until[h] + (p.hg?.[h] ?? 0)); return (h) => (sum ? until[h] : h ? (until[h] - until[h - step]) / step : null) ?? null; }, true));
}

// Deaths before the first victory, boss by boss, for players of the right level and apart for those who have outgrown the boss.
export function bosses(players, catalog) {
  const list = Object.entries(catalog?.bosses ?? {}).map(([id, b]) => ({ id, name: b.n, door: catalog.maps?.[b.m]?.l ?? 1 })).sort((a, b) => a.door - b.door);
  // whoever could already have tried before we watched may have died there unseen
  const known = (p, b) => p.bo?.[b.id] && !p.bo[b.id].o && p.a && !p.a.r && (p.a.l <= 1 || p.a.l < b.door);
  const group = (test) => new Map(line(players.map((p) => new Map(list.flatMap((b, i) => (known(p, b) && p.bo[b.id].w && test(p.bo[b.id].w.l > b.door + OVER) ? [[i, p.bo[b.id].w.x]] : [])))), { low: true }).map((v) => [v.x, v]));
  const fair = group((over) => !over), over = group((v) => v);
  return list.map((b, i) => { const open = players.filter((p) => known(p, b) && !p.bo[b.id].w && p.bo[b.id].x > 0); return { ...b, fair: fair.get(i) ?? null, over: over.get(i) ?? null, open: open.length, openDeaths: open.length ? mean(open.map((p) => p.bo[b.id].x)) : null }; });
}
// how many players the charts can use, to say why they are empty
export const coverage = (players) => ({ all: players.length, levels: players.filter(climbed).length, everything: players.filter(born).length });
