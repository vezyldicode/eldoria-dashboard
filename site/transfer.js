// A game as an Excel file, and back. The file is the common format for every game of the studio: whoever fills the same sheets and
// columns can open it here. Only `Game` and one of `Daily` / `GameDays` are needed; every other sheet adds what it can.
import { writeXlsx, readXlsx, fromSerial } from './xlsx.js';
export const FORMAT = 'studio-dashboard', VERSION = 1;
const DAY = 864e5;
// short column names of sheet Daily; any other Roblox metric keeps its own name
const METRIC = { players: 'DailyActiveUsers', sessions: 'Visits', hours: 'TotalPlayTimeHours', robux: 'DailyRevenue', payers: 'PayingUsers', d1: 'ForwardD1Retention', d7: 'ForwardD7Retention', d30: 'ForwardD30Retention', monthly_players: 'MonthlyActiveUsers', stickiness: 'DauMauStickiness', online_peak: 'PeakConcurrentPlayers', impressions: 'UniqueUsersWithImpressions', page_visits: 'UniqueUsersWithClicks', first_plays: 'UniqueUsersWithPlaySessions', crash_rate: 'ClientCrashRate15m', fps: 'ClientFpsAvg', server_fps: 'ServerFrameRateAvg', abuse_reports: 'TotalAbuseReports' };
const SHORT = Object.fromEntries(Object.entries(METRIC).map(([a, b]) => [b, a]));
const short = (m) => SHORT[m] ?? m, long = (m, known) => METRIC[m] ?? known.get(m) ?? m;
const LISTS = { revenue_source: 'revenueSource', products: 'products', acquisition: 'acquisition', first_session: 'firstSession' };
const D = { title: 'date', type: 'date' }, h = (...t) => t.map((x) => (x === 'date' ? D : ['time', 'first', 'last', 'start'].includes(x) ? { title: x, type: 'time', width: 18 } : { title: x }));

// How a player grows (see progress.js) as plain rows: kind, key, field, amount. boss_first = the first victory.
const flat = (kind, key, o) => Object.entries(o ?? {}).filter(([, v]) => typeof v === 'number').map(([f, v]) => [kind, key, f, v]);
const growthRows = (p) => [...flat('watched', null, p.a), ...(p.rt ?? []).flatMap((r, i) => flat('rebirth', i + 1, r)), ...Object.entries(p.hg ?? {}).map(([h, g]) => ['gold_hour', +h, null, g]), ...['l1', 'l2'].flatMap((k) => Object.entries(p[k] ?? {}).flatMap(([l, o]) => flat(k === 'l1' ? 'level' : 'level_later', +l, o))), ...Object.entries(p.bo ?? {}).flatMap(([id, b]) => [...flat('boss', id, b), ...flat('boss_first', id, b.w)])];
function growthRead(p, kind, key, field, v) {
  if (key in Object.prototype) return; // a file from anywhere: no key may reach into the language itself
  const set = (o, k) => { (o[k] ??= {})[field] = v; };
  if (kind === 'watched') set(p, 'a'); else if (kind === 'rebirth') set((p.rt ??= []), key - 1); else if (kind === 'gold_hour') (p.hg ??= {})[key] = v; else if (kind === 'level') set((p.l1 ??= {}), key); else if (kind === 'level_later') set((p.l2 ??= {}), key); else if (kind === 'boss') set((p.bo ??= {}), key); else if (kind === 'boss_first') set(((p.bo ??= {})[key] ??= {}), 'w');
}

export const GUIDE = [
  ['Game', 'Bắt buộc. key | value: format, version, name', 'Giữ nguyên format và version; name là tên game'],
  ['Daily', 'Mỗi ngày một dòng (giờ UTC)', 'players = người chơi trong ngày; sessions = số phiên; hours = tổng giờ chơi; robux; payers = người chi tiền; d1, d7, d30 từ 0 đến 1'],
  ['Segments', 'Số mỗi ngày tách theo nhóm', 'metric dùng tên cột của Daily; dimension: Platform, Country (mã 2 chữ), AgeGroupV2, Gender, IsNewUser (true/false), OperatingSystem'],
  ['Hourly', 'Người chơi cùng lúc và Robux theo giờ', 'time là giờ UTC'],
  ['Cohorts', 'Tỉ lệ quay lại của từng nhóm người mới', 'kind: day hoặc week; n = số ngày/tuần sau; share từ 0 đến 1'],
  ['Lists', 'Tách theo món', `list: ${Object.keys(LISTS).join(', ')}`],
  ['Economy', 'Tiền trong game', 'flow: in, out hoặc wallet (ví trung bình); map để trống nếu không tách'],
  ['Funnel', 'Người mới đi tới đâu', 'users_7, users_30, users_90 = số người trong 7, 30, 90 ngày'],
  ['Maps', 'Danh sách map', 'level = cấp mở map; order theo level'],
  ['GameDays', 'Tổng mỗi ngày do game ghi', 'thời gian tính bằng giây; active = lúc thật sự chơi'],
  ['MapDays', 'Từng map mỗi ngày', 'players = số người đã vào map trong ngày'],
  ['Killers, Events, Currencies, GameHours', 'Chi tiết thêm do game ghi', ''],
  ['Bosses', 'Danh sách boss', 'map = id của map có boss'],
  ['Players, PlayerDays, PlayerMaps, PlayerBuys, PlayerProgress, PlayerGrowth, PlayerSessions', 'Từng người chơi, không bắt buộc', 'player là mã nối các sheet với nhau. Dữ liệu cá nhân: chỉ dùng trong đội'],
];

export async function exportGame(data, { from = -Infinity, to = Infinity, players = true } = {}) {
  const inside = (t) => t >= from && t < to + DAY, day = (k) => +k * DAY, sheets = [], put = (name, head, rows) => { if (rows.length) sheets.push({ name, head: h(...head), rows }); };
  const order = Object.values(METRIC), rank = (m) => (order.indexOf(m) + 1 || 99), series = Object.entries(data.series).filter(([, p]) => p?.length).sort((a, b) => rank(a[0]) - rank(b[0])), dates = [...new Set(series.flatMap(([, p]) => p.map((x) => x[0]).filter(inside)))].sort((a, b) => a - b), maps = series.map(([, p]) => new Map(p));
  put('Game', ['key', 'value'], [['format', FORMAT], ['version', VERSION], ['name', data.game], ['id', data.id], ['universe', data.universe], ['exported', new Date().toISOString()], ['last_day', data.lastDay && new Date(data.lastDay).toISOString().slice(0, 10)]].filter((r) => r[1] != null));
  put('Daily', ['date', ...series.map(([m]) => short(m))], dates.map((t) => [t, ...maps.map((m) => m.get(t))]));
  put('Segments', ['date', 'metric', 'dimension', 'value', 'amount'], Object.entries(data.split).flatMap(([m, dims]) => Object.entries(dims).flatMap(([d, list]) => list.flatMap((s) => s.points.filter((p) => inside(p[0])).map(([t, v]) => [t, short(m), d, s.key, v])))));
  const hours = new Map(); for (const k of ['online', 'robux']) for (const [t, v] of data.hourly[k] ?? []) if (inside(t)) (hours.get(t) ?? hours.set(t, {}).get(t))[k] = v;
  put('Hourly', ['time', 'online', 'robux'], [...hours].sort((a, b) => a[0] - b[0]).map(([t, v]) => [t, v.online, v.robux]));
  put('Cohorts', ['kind', 'start', 'n', 'share'], [['day', data.cohorts.daily], ['week', data.cohorts.weekly]].flatMap(([k, rows]) => (rows ?? []).filter((r) => inside(r.t)).flatMap((r) => r.values.flatMap((v, n) => (v == null ? [] : [[k, r.t, n, v]])))));
  put('Lists', ['list', 'date', 'item', 'amount'], Object.entries(LISTS).flatMap(([k, f]) => (data[f] ?? []).flatMap((s) => s.points.filter((p) => inside(p[0])).map(([t, v]) => [k, t, s.label ?? s.key, v]))));
  const flow = (f) => (f === 'Source' ? 'in' : f === 'Sink' ? 'out' : f);
  put('Economy', ['date', 'currency', 'flow', 'map', 'amount'], Object.entries(data.economy ?? {}).flatMap(([c, e]) => [...(e.flow ?? []).flatMap((s) => s.points.map(([t, v]) => [t, c, flow(s.key), null, v])), ...(e.map ?? []).flatMap((s) => s.points.map(([t, v]) => [t, c, flow(s.flow), s.key, v])), ...(e.wallet ?? []).map(([t, v]) => [t, c, 'wallet', null, v])]).filter((r) => inside(r[0])));
  put('Funnel', ['funnel', 'step', 'name', 'users_7', 'users_30', 'users_90'], (data.funnels ?? []).flatMap((f) => f.steps.map((s) => [f.name, s.step, s.name, s.users[7], s.users[30], s.users[90]])));
  put('Benchmarks', ['metric', 'p10', 'p50', 'p90', 'better'], Object.entries(data.bench ?? {}).map(([m, b]) => [short(m), b.p10, b.p50, b.p90, b.objective === 'min' ? 'low' : 'high']));
  put('Unique', ['days', 'period', 'metric', 'people'], Object.entries(data.windows ?? {}).flatMap(([d, w]) => Object.entries(w).flatMap(([p, list]) => Object.entries(list).map(([m, v]) => [+d, p, short(m), v]))));
  put('Maps', ['id', 'name', 'level'], Object.entries(data.catalog?.maps ?? {}).map(([id, m]) => [id, m.n, m.l]));
  put('Bosses', ['id', 'name', 'map'], Object.entries(data.catalog?.bosses ?? {}).map(([id, b]) => [id, b.n, b.m]));
  const days = Object.entries(data.days ?? {}).filter(([k]) => inside(day(k))).sort((a, b) => a[0] - b[0]), sub = (f) => days.flatMap(([k, d]) => f(d).map((r) => [day(k), ...r]));
  put('GameDays', ['date', 'players', 'sessions', 'seconds', 'active', 'deaths', 'quits_after_death', 'gold_in', 'gold_out', 'gems_in', 'gems_out', 'robux'], days.map(([k, d]) => [day(k), d.players, d.sessions, d.t, d.a, d.x, d.qd, d.gi, d.go, d.mi, d.mo, d.robux]));
  put('MapDays', ['date', 'map', 'seconds', 'active', 'deaths', 'quits', 'players'], sub((d) => Object.entries(d.m ?? {}).map(([id, m]) => [id, m.t, m.a, m.d, m.q, m.p])));
  put('GameHours', ['date', 'hour', 'seconds'], sub((d) => Object.entries(d.h ?? {}).map(([x, s]) => [+x, s])));
  put('Killers', ['date', 'killer', 'deaths'], sub((d) => Object.entries(d.k ?? {})));
  put('Events', ['date', 'event', 'label', 'count'], sub((d) => Object.entries(d.e ?? {}).flatMap(([e, l]) => Object.entries(l).map(([x, n]) => [e, x, n]))));
  put('Currencies', ['date', 'currency', 'in', 'out'], sub((d) => Object.entries(d.c ?? {}).map(([c, x]) => [c, x.i, x.o])));
  if (players && data.named && data.records) {
    const R = data.records, ms = (s) => s && s * 1000;
    put('Players', ['player', 'name', 'level', 'rebirths', 'first', 'last', 'gold', 'gems', 'team'], R.map((p) => [p.id, p.name, p.lv, p.rb, ms(p.f), ms(p.l), p.g, p.gm, p.ad ? 1 : null]));
    const each = (f) => R.flatMap((p) => Object.entries(p.d ?? {}).filter(([k]) => inside(day(k))).flatMap(([k, d]) => f(d).map((r) => [p.id, day(k), ...r])));
    put('PlayerDays', ['player', 'date', 'sessions', 'seconds', 'active', 'deaths', 'gold_in', 'gold_out'], each((d) => [[d.n, d.t, d.a, d.x, d.gi, d.go]]));
    put('PlayerMaps', ['player', 'date', 'map', 'seconds', 'active', 'deaths', 'quits'], each((d) => Object.entries(d.m ?? {}).map(([id, m]) => [id, m.t, m.a, m.d, m.q])));
    if (data.priced) put('PlayerBuys', ['player', 'time', 'robux', 'item'], R.flatMap((p) => (p.b ?? []).filter((b) => inside(ms(b.t))).map((b) => [p.id, ms(b.t), b.r, b.n ?? b.k])));
    put('PlayerProgress', ['player', 'kind', 'key', 'seconds'], R.flatMap((p) => [...Object.entries(p.up ?? {}).map(([l, s]) => [p.id, 'level', +l, s]), ...Object.entries(p.mp ?? {}).map(([m, s]) => [p.id, 'map', m, s])]));
    put('PlayerGrowth', ['player', 'kind', 'key', 'field', 'amount'], R.flatMap((p) => growthRows(p).map((r) => [p.id, ...r])));
    put('PlayerSessions', ['player', 'start', 'seconds', 'active', 'map', 'level_from', 'level_to', 'deaths', 'end'], R.flatMap((p) => (p.s ?? []).filter((s) => inside(ms(s.t))).map((s) => [p.id, ms(s.t), s.e, s.a, s.m, s.l0, s.l1, s.d, s.x])));
  }
  sheets.push({ name: 'HuongDan', head: [{ title: 'sheet', width: 34 }, { title: 'nội dung', width: 46 }, { title: 'cách điền', width: 90 }], rows: GUIDE });
  return writeXlsx(sheets);
}
// an empty file with every sheet and column, for a game that is not connected
export const template = () => writeXlsx([
  ['Game', ['key', 'value'], [['format', FORMAT], ['version', VERSION], ['name', 'Tên game']]], ['Daily', ['date', 'players', 'sessions', 'hours', 'robux', 'payers', 'd1', 'd7', 'd30', 'online_peak']], ['Segments', ['date', 'metric', 'dimension', 'value', 'amount']], ['Hourly', ['time', 'online', 'robux']], ['Cohorts', ['kind', 'start', 'n', 'share']], ['Lists', ['list', 'date', 'item', 'amount']], ['Economy', ['date', 'currency', 'flow', 'map', 'amount']], ['Funnel', ['funnel', 'step', 'name', 'users_7', 'users_30', 'users_90']], ['Maps', ['id', 'name', 'level']],
  ['GameDays', ['date', 'players', 'sessions', 'seconds', 'active', 'deaths', 'quits_after_death', 'gold_in', 'gold_out', 'gems_in', 'gems_out', 'robux']], ['MapDays', ['date', 'map', 'seconds', 'active', 'deaths', 'quits', 'players']], ['Events', ['date', 'event', 'label', 'count']],
].map(([name, head, rows = []]) => ({ name, head: h(...head), rows })).concat({ name: 'HuongDan', head: [{ title: 'sheet', width: 34 }, { title: 'nội dung', width: 46 }, { title: 'cách điền', width: 90 }], rows: GUIDE }));

// -> { data, notes: [text] }. Throws an Error with a message for the person who chose the file.
export async function importGame(bytes) {
  let book; try { book = await readXlsx(bytes); } catch (e) { throw new Error(e.message === 'too-big' ? 'File quá lớn để mở trong trình duyệt.' : 'Đây không phải file Excel .xlsx.'); }
  const find = new Map([...book].map(([n, r]) => [n.trim().toLowerCase(), r])), rows = (n) => find.get(n.toLowerCase()) ?? [], notes = [], info = Object.fromEntries(rows('Game').map((r) => [String(r.key).trim(), r.value]));
  if (info.format !== FORMAT) throw new Error(`File thiếu sheet Game với dòng format = ${FORMAT}. Tải file mẫu để xem cấu trúc.`);
  if (Number(info.version) > VERSION) throw new Error('File được tạo bằng bản dashboard mới hơn.');
  let bad = 0; const num = (v) => { const n = typeof v === 'string' ? Number(v.trim().replace(/\s/g, '').replace(',', '.')) : v; return Number.isFinite(n) ? n : null; };
  const when = (v) => { let t = null; if (typeof v === 'number' && v > 20000 && v < 80000) t = fromSerial(book.early ? v + 1462 : v); else if (typeof v === 'string') { const a = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(v.trim()), b = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})/.exec(v.trim()); t = a ? Date.UTC(a[1], a[2] - 1, a[3], a[4] ?? 0, a[5] ?? 0) : b ? Date.UTC(b[3], b[2] - 1, b[1]) : null; } if (!Number.isFinite(t) || t == null) { bad++; return null; } return t; };
  const date = (v) => { const t = when(v); return t == null ? null : Math.floor(t / DAY) * DAY; }, each = (n, f) => { for (const r of rows(n)) f(r); };
  const add = (list, key, t, v, extra) => { if (t == null || v == null) return; let s = list.find((x) => x.key === key && (!extra || x.flow === extra.flow)); if (!s) list.push((s = { key, label: key, ...extra, points: [] })); s.points.push([t, v]); };
  const data = { v: 2, id: slug(info.id ?? info.name), game: String(info.name ?? 'Game'), universe: info.universe, generatedAt: Date.parse(info.exported) || Date.now(), includePlayers: true, status: [], series: {}, split: {}, windows: {}, bench: {}, hourly: { online: [], robux: [] }, cohorts: { daily: [], weekly: [] }, economy: {}, funnels: [], days: {}, catalog: { maps: {} } };
  // headers are read in lower case; give a Roblox metric its real spelling back
  const known = new Map([...Object.values(METRIC), 'AverageSessionLengthMinutes', 'AveragePlayTimeMinutesPerDAU', 'AverageRevenuePerPayingUser', 'AverageRevenuePerUser', 'PayingUsersCVR', 'QualifiedUniqueUsersWithPlaySessions', 'ImpressionCVR', 'ClickCVR', 'QualifiedEndToEndCVR', 'RFYDuration0To60', 'RFYDuration61To180', 'ClientMemoryUsagePercentageAvg', 'ServerCrashCount'].map((m) => [m.toLowerCase(), m]));
  each('Daily', (r) => { const t = date(r.date); if (t == null) return; for (const [k, v] of Object.entries(r)) if (k !== 'date' && num(v) != null) (data.series[long(k, known)] ??= []).push([t, num(v)]); });
  each('Segments', (r) => add(((data.split[long(String(r.metric), known)] ??= {})[String(r.dimension)] ??= []), String(r.value).replace(/^(1|TRUE)$/, r.dimension === 'IsNewUser' ? 'true' : '$1').replace(/^(0|FALSE)$/, r.dimension === 'IsNewUser' ? 'false' : '$1'), date(r.date), num(r.amount)));
  each('Hourly', (r) => { const t = when(r.time); if (t == null) return; for (const k of ['online', 'robux']) if (num(r[k]) != null) data.hourly[k].push([Math.round(t / 36e5) * 36e5, num(r[k])]); });
  each('Cohorts', (r) => { const t = date(r.start), list = data.cohorts[r.kind === 'week' ? 'weekly' : 'daily'], n = num(r.n); if (t == null || !(n >= 0 && n < 400)) return; let row = list.find((x) => x.t === t); if (!row) list.push((row = { t, values: [] })); while (row.values.length <= n) row.values.push(null); row.values[n] = num(r.share); });
  each('Lists', (r) => { const f = LISTS[r.list]; if (f) add((data[f] ??= []), String(r.item), date(r.date), num(r.amount)); });
  each('Economy', (r) => { const e = (data.economy[String(r.currency)] ??= { flow: [], map: [], wallet: [] }), t = date(r.date), v = num(r.amount), f = r.flow === 'in' ? 'Source' : r.flow === 'out' ? 'Sink' : null; if (r.flow === 'wallet') { if (t != null && v != null) e.wallet.push([t, v]); } else if (f) { if (r.map == null) add(e.flow, f, t, v); else add(e.map, String(r.map), t, v, { flow: f }); } });
  each('Funnel', (r) => { let f = data.funnels.find((x) => x.name === r.funnel); if (!f) data.funnels.push((f = { name: r.funnel, steps: [] })); f.steps.push({ step: num(r.step), name: String(r.name ?? r.step), users: { 7: num(r.users_7) ?? 0, 30: num(r.users_30) ?? 0, 90: num(r.users_90) ?? 0 } }); });
  each('Benchmarks', (r) => { data.bench[long(String(r.metric), known)] = { objective: r.better === 'low' ? 'min' : 'max', ...Object.fromEntries(['p10', 'p50', 'p90'].flatMap((p) => (num(r[p]) == null ? [] : [[p, num(r[p])]]))) }; });
  each('Unique', (r) => { if (num(r.people) != null) ((data.windows[r.days] ??= {})[r.period] ??= {})[long(String(r.metric), known)] = num(r.people); });
  each('Bosses', (r) => { if (r.id != null) (data.catalog.bosses ??= {})[String(r.id)] = { n: String(r.name ?? r.id), m: String(r.map ?? '') }; });
  each('Maps', (r) => { if (r.id != null) data.catalog.maps[String(r.id)] = { n: String(r.name ?? r.id), l: num(r.level) ?? 1 }; });
  const dayRow = (v) => { const t = date(v); return t == null ? null : (data.days[t / DAY] ??= { players: 0, sessions: 0, t: 0, a: 0, x: 0, robux: 0, h: {}, m: {}, k: {}, c: {}, e: {} }); }, z = (v) => num(v) ?? 0;
  each('GameDays', (r) => { const d = dayRow(r.date); if (d) Object.assign(d, { players: z(r.players), sessions: z(r.sessions), t: z(r.seconds), a: z(r.active), x: z(r.deaths), qd: z(r.quits_after_death), gi: z(r.gold_in), go: z(r.gold_out), mi: z(r.gems_in), mo: z(r.gems_out), robux: z(r.robux) }); });
  const whole = rows('GameDays').length > 0;
  each('MapDays', (r) => { const d = dayRow(r.date); if (!d || r.map == null) return; d.m[String(r.map)] = { t: z(r.seconds), a: z(r.active), d: z(r.deaths), q: z(r.quits), p: z(r.players) }; data.catalog.maps[String(r.map)] ??= { n: String(r.map), l: 1 }; if (!whole) { d.t += z(r.seconds); d.a += z(r.active); d.x += z(r.deaths); d.players = Math.max(d.players, z(r.players)); } });
  each('GameHours', (r) => { const d = dayRow(r.date); if (d) d.h[z(r.hour)] = z(r.seconds); }); each('Killers', (r) => { const d = dayRow(r.date); if (d) d.k[String(r.killer)] = z(r.deaths); });
  each('Events', (r) => { const d = dayRow(r.date); if (d) (d.e[String(r.event)] ??= {})[String(r.label ?? '-')] = z(r.count); }); each('Currencies', (r) => { const d = dayRow(r.date); if (d) d.c[String(r.currency)] = { i: z(r.in), o: z(r.out) }; });
  if (rows('Players').length) {
    const by = new Map(), sec = (v) => { const t = when(v); return t == null ? undefined : t / 1000; };
    each('Players', (r) => by.set(String(r.player), { id: num(r.player) ?? String(r.player), name: r.name == null ? undefined : String(r.name), lv: num(r.level) ?? 1, rb: z(r.rebirths), f: r.first == null ? undefined : sec(r.first), l: r.last == null ? undefined : sec(r.last), g: num(r.gold) ?? undefined, gm: num(r.gems) ?? undefined, ...(num(r.team) && { ad: 1 }), d: {}, b: [], s: [], up: {}, mp: {} }));
    const on = (r) => { const p = by.get(String(r.player)), t = date(r.date); return p && t != null ? (p.d[t / DAY] ??= { n: 0, t: 0, a: 0, x: 0, h: {}, m: {} }) : null; };
    each('PlayerDays', (r) => { const d = on(r); if (d) Object.assign(d, { n: z(r.sessions), t: z(r.seconds), a: z(r.active), x: z(r.deaths), gi: z(r.gold_in), go: z(r.gold_out) }); });
    each('PlayerMaps', (r) => { const d = on(r); if (d) d.m[String(r.map)] = { t: z(r.seconds), a: z(r.active), d: z(r.deaths), q: z(r.quits) }; });
    each('PlayerBuys', (r) => { const t = when(r.time); if (t != null) by.get(String(r.player))?.b.push({ t: t / 1000, r: z(r.robux), k: String(r.item ?? '?'), n: String(r.item ?? '?') }); });
    each('PlayerProgress', (r) => { const p = by.get(String(r.player)); if (p) p[r.kind === 'map' ? 'mp' : 'up'][String(r.key)] = z(r.seconds); });
    each('PlayerGrowth', (r) => { const p = by.get(String(r.player)); if (p) growthRead(p, String(r.kind), String(r.key ?? ''), String(r.field ?? ''), z(r.amount)); });
    each('PlayerSessions', (r) => { const t = when(r.start); if (t != null) by.get(String(r.player))?.s.push({ t: t / 1000, e: z(r.seconds), a: z(r.active), m: r.map == null ? 'Unknown' : String(r.map), l0: num(r.level_from), l1: num(r.level_to), d: z(r.deaths), ...(r.end && { x: r.end }) }); });
    for (const p of by.values()) { const k = Object.keys(p.d).map(Number); p.f ??= Math.min(...k, data.generatedAt / DAY) * 86400; p.l ??= Math.max(...k, p.f / 86400) * 86400; p.s.sort((a, b) => a.t - b.t); }
    data.records = [...by.values()]; data.named = data.priced = true; data.playerSync = { known: by.size, loaded: by.size, waiting: 0, team: data.records.filter((p) => p.ad).length, newest: Math.max(...data.records.map((p) => p.l)) };
  }
  for (const p of Object.values(data.series)) p.sort((a, b) => a[0] - b[0]);
  const last = Math.max(-Infinity, ...(data.series.DailyActiveUsers ?? []).slice(-1).map((p) => p[0]), ...Object.keys(data.days).map((d) => d * DAY)); if (!Number.isFinite(last)) throw new Error('File chưa có ngày nào: điền ít nhất sheet Daily hoặc GameDays.');
  data.lastDay = (data.series.DailyActiveUsers ?? []).at(-1)?.[0] ?? last; data.start = Math.min(...Object.values(data.series).map((p) => p[0]?.[0] ?? Infinity), ...Object.keys(data.days).map((d) => d * DAY));
  if (bad) notes.push(`${bad} ô ngày giờ không đọc được, các dòng đó bị bỏ qua.`);
  const sheets = new Set(GUIDE.flatMap((g) => g[0].split(', ')).concat('HuongDan', 'Benchmarks', 'Unique').map((x) => x.toLowerCase())), odd = [...book.keys()].filter((n) => !sheets.has(n.trim().toLowerCase())); if (odd.length) notes.push(`Không dùng sheet: ${odd.join(', ')}.`);
  for (const n of ['Daily', 'Segments', 'MapDays', 'Players']) data.status.push({ name: `Excel: ${n}`, ok: true, points: rows(n).length, last: null });
  return { data, notes };
}
export const slug = (t) => String(t ?? 'game').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).padEnd(2, 'x');
