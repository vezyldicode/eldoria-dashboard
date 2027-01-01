// The numbers behind the pages: what is selected, and the values of that selection. No drawing here.
import { aggregate, playerIn } from './telemetry.js';
export const DAY = 864e5;
export const WEEK = ['Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy', 'Chủ nhật'];
const weekday = (ms) => (new Date(ms).getUTCDay() + 6) % 7;

// Filters Roblox knows (all pages with Roblox numbers) and filters from the records of the game (map, player and economy pages).
export const DIMS = { Platform: 'Thiết bị', Country: 'Quốc gia', AgeGroupV2: 'Độ tuổi', Gender: 'Giới tính', IsNewUser: 'Người mới / cũ', OperatingSystem: 'Hệ điều hành', UserSegmentationPayerStatus: 'Đã từng chi tiền', FirstPlayAcquisitionSource: 'Nguồn lần chơi đầu' };
export const GAME = { map: 'Map', level: 'Cấp', fresh: 'Mới / cũ', pay: 'Chi tiền', alive: 'Còn chơi / đã bỏ' };
export const BANDS = [1, 11, 21, 31, 41, 51].map((l) => [String(l), l === 51 ? 'Cấp 51 trở lên' : `Cấp ${l}–${l + 9}`]);
const bandOf = (l) => String(Math.min(51, Math.floor(((l ?? 1) - 1) / 10) * 10 + 1));
const CHOICES = { level: BANDS, fresh: [['new', 'Người mới trong kỳ'], ['old', 'Đã chơi từ trước']], pay: [['yes', 'Đã từng chi tiền'], ['no', 'Chưa chi tiền']], alive: [['yes', 'Còn chơi'], ['gone', 'Đã bỏ (vắng 14 ngày)']] };

const WORDS = { true: 'Người mới', false: 'Người cũ', NewUser: 'Người mới', ReturningUser: 'Người cũ', Phone: 'Điện thoại', Computer: 'Máy tính', Tablet: 'Máy tính bảng', Male: 'Nam', Female: 'Nữ', Unknown: 'Không rõ', Source: 'Vào', Sink: 'Ra' };
const regions = new Intl.DisplayNames('vi', { type: 'region' });
export const word = (text, dim) => { if (dim === 'Country' && /^[A-Z]{2}$/.test(text)) return regions.of(text); return WORDS[text] ?? text; };
const newKey = (k) => /^(true|new)/i.test(k);
// What the game counts itself as well. Roblox needs a day or two to finish a day; until then these fill in on the Roblox pages.
const OWN = { DailyActiveUsers: (d) => d.players, Visits: (d) => d.sessions, TotalPlayTimeHours: (d) => d.t / 3600 };
const isRate = (metric) => /^Forward|Rate|Fps/.test(metric);

export class Model {
  constructor(data) {
    this.data = data; this.parts = new Set(); this.team = false; this.tz = 'local'; this.memo = new Map(); this.scope = 'roblox'; this.live = false;
    this.seg = Object.fromEntries(Object.keys(DIMS).map((k) => [k, new Set()])); this.game = Object.fromEntries(Object.keys(GAME).map((k) => [k, new Set()])); this.week = new Set();
    this.last = data.lastDay ?? Math.floor(data.generatedAt / DAY) * DAY;
    this.own = Object.entries(data.days ?? {}).map(([d, v]) => [d * DAY, v]).filter(([d, v]) => d > this.last && v.players).sort((a, b) => a[0] - b[0]); this.preset('30');
  }
  changed() { this.memo.clear(); }
  // the same view on newer numbers
  like(old) { for (const k of ['seg', 'game', 'week', 'team', 'tz', 'scope', 'live']) this[k] = old[k]; if (old.range === 'custom') this.custom(old.from, old.to); else this.preset(old.range); }
  // Roblox is a day or two behind, the records of the game are not: its pages end today, the live ones (about players and play time)
  // with the newest day the game has counted, the others with the last day Roblox has finished.
  preset(p) {
    const game = this.scope === 'game', last = game ? Math.floor(this.data.generatedAt / DAY) * DAY : (this.live && this.own.at(-1)?.[0]) || this.last, own = [...(this.data.records ?? []).map((r) => Math.floor((r.f * 1000) / DAY)), ...Object.keys(this.data.days ?? {}).map(Number)], first = game && own.length ? Math.min(...own) * DAY : (this.data.series.DailyActiveUsers ?? [])[0]?.[0] ?? last;
    this.range = p; this.to = last; this.from = p === 'all' ? Math.min(last, first) : last - (Number(p) - 1) * DAY; this.changed();
  }
  show(scope, live = false) { if (this.scope === scope && this.live === live) return; this.scope = scope; this.live = live; if (this.range === 'custom') this.changed(); else this.preset(this.range); }
  custom(from, to) { this.range = 'custom'; this.from = Math.min(from, to); this.to = Math.max(from, to); this.changed(); }
  clear() { for (const s of [...Object.values(this.seg), ...Object.values(this.game), this.week]) s.clear(); this.changed(); }
  keep(key, f) { if (!this.memo.has(key)) this.memo.set(key, f()); return this.memo.get(key); }

  // --- the maps: whatever the game itself has reported (catalogue), plus any map that only appears in the numbers
  map(id) { return this.data.catalog?.maps?.[id]; }
  mapName(id) { return id === 'Unknown' ? 'Ngoài các map' : this.map(id)?.n ?? id; }
  mapSort(a, b) { return (this.map(a)?.l ?? 1e6) - (this.map(b)?.l ?? 1e6) || Object.keys(this.data.catalog?.maps ?? {}).indexOf(a) - Object.keys(this.data.catalog?.maps ?? {}).indexOf(b); }
  has(part) { return this.parts.has(part); }

  // --- which days
  get length() { return Math.round((this.to - this.from) / DAY) + 1; } // calendar days, whatever weekdays are chosen
  counts(ms) { return !this.week.size || this.week.has(weekday(ms)); }
  inside(ms) { return ms >= this.from && ms < this.to + DAY && this.counts(ms); }
  daysOf(shift = 0) { return this.keep(`days|${shift}`, () => Array.from({ length: this.length }, (_, i) => this.from + i * DAY - shift).filter((d) => this.counts(d))); }
  get days() { return this.daysOf(); }
  // the days of this period that only the game itself has counted so far
  get tail() { return this.live ? this.own.filter(([d]) => this.inside(d)).map(([d]) => d) : []; }
  get back() { return this.length * DAY; }
  get comparable() { const first = this.active.length > 1 ? this.data.cube?.from ?? Infinity : this.data.start; return this.from - this.back >= Math.floor(first / DAY) * DAY; }

  // --- which players (Roblox): inside one filter any of the chosen values, between filters all of them
  get active() { return this.scope === 'roblox' ? Object.entries(this.seg).filter(([, s]) => s.size) : []; }
  get filtered() { return this.active.length > 0; }
  get text() { return this.active.map(([d, s]) => `${DIMS[d]}: ${[...s].map((v) => word(v, d)).join(', ')}`).join('; '); }
  options(dim) { const list = this.data.split.DailyActiveUsers?.[dim] ?? []; return list.map((s) => [s.key, word(s.label, dim)]); }
  // why a number is missing under the chosen filters
  get why() {
    const dims = this.active.map(([d]) => d), can = this.data.cube?.dims.DailyActiveUsers;
    if (dims.length < 2) return 'split';
    if (!can) return 'no-cube';
    return dims.some((d) => !can.includes(d)) ? 'not-together' : 'split';
  }
  cubeRows(metric, active) {
    const dims = this.data.cube?.dims[metric]; if (!dims || active.some(([d]) => !dims.includes(d))) return null;
    const test = active.map(([d, s]) => [dims.indexOf(d), s]);
    return this.data.cube.rows[metric].filter(([k]) => test.every(([i, s]) => s.has(k[i])));
  }
  // Map day -> value; null when Roblox does not split this metric by the chosen filters
  points(metric) { return this.keep(`p|${metric}`, () => this.pointsFor(metric, this.active)); }
  pointsFor(metric, active) {
    if (!active.length) return new Map([...(this.data.series[metric] ?? []), ...(this.live && OWN[metric] ? this.own.map(([d, v]) => [d, OWN[metric](v)]) : [])]);
    let parts; // [[weight key, points]]
    if (active.length === 1) {
      const [dim, set] = active[0], split = this.data.split[metric]?.[dim]; if (!split) return this.data.series[metric]?.some((p) => p[1]) || !(metric in this.data.series) ? null : new Map();
      const people = new Map((this.data.split.DailyActiveUsers?.[dim] ?? []).map((s) => [s.key, new Map(s.points)]));
      parts = split.filter((s) => set.has(s.key)).map((s) => [people.get(s.key), s.points]);
    } else {
      const rows = this.cubeRows(metric, active); if (!rows) return metric in this.data.series && !this.data.series[metric].some((p) => p[1]) ? new Map() : null;
      const dims = this.data.cube.dims[metric], all = isRate(metric) ? this.data.cube.dims.DailyActiveUsers : null, at = all && dims.map((d) => all.indexOf(d)), fresh = all?.indexOf('IsNewUser') ?? -1, people = new Map();
      if (all) for (const [k, p] of this.data.cube.rows.DailyActiveUsers) { if (fresh >= 0 && !newKey(k[fresh])) continue; const id = at.map((i) => k[i]).join('|'), sum = people.get(id) ?? people.set(id, new Map()).get(id); for (const [t, v] of p) sum.set(t, (sum.get(t) ?? 0) + v); }
      parts = rows.map(([k, p]) => [people.get(k.join('|')), p]);
    }
    const top = new Map(), all = new Map();
    for (const [people, points] of parts) for (const [t, v] of points) { const w = isRate(metric) && parts.length > 1 ? people?.get(t) ?? 0 : 1; top.set(t, (top.get(t) ?? 0) + v * w); all.set(t, (all.get(t) ?? 0) + w); }
    return isRate(metric) ? new Map([...top].filter(([t]) => all.get(t)).map(([t, v]) => [t, v / all.get(t)])) : top;
  }
  line(metric, days = this.days) { const p = this.points(metric); return p && days.map((d) => p.get(d) ?? null); }
  // until = the last day that counts (of the chosen period, also when looking at the one before it)
  values(metric, shift = 0, until = Infinity) { const p = this.points(metric); return p && this.daysOf(shift).filter((d) => d + shift <= until).map((d) => p.get(d)).filter((v) => v != null); }
  count(metric, shift = 0, until) { const v = this.values(metric, shift, until); return v?.length ? v.reduce((a, b) => a + b, 0) : null; }
  mean(metric, shift = 0, until) { const v = this.values(metric, shift, until); return v?.length ? v.reduce((a, b) => a + b, 0) / v.length : null; }
  // new players under the same filters
  get newPoints() {
    return this.keep('new', () => {
      const chosen = this.seg.IsNewUser, active = this.active.filter(([d]) => d !== 'IsNewUser'), keys = this.options('IsNewUser').map(([k]) => k).filter(newKey);
      if (!keys.length || (this.scope === 'roblox' && chosen.size && !keys.some((k) => chosen.has(k)))) return keys.length ? new Map() : null;
      const p = this.pointsFor('DailyActiveUsers', [...active, ['IsNewUser', new Set(keys)]]);
      if (p && this.live && !this.active.length && this.data.records) for (const [d] of this.own) p.set(d, this.data.records.filter((r) => !r.ad && Math.floor((r.f * 1000) / DAY) * DAY === d).length);
      return p;
    });
  }
  fresh(shift = 0, until = Infinity) { const p = this.newPoints; return p && this.daysOf(shift).filter((d) => d + shift <= until).map((d) => p.get(d) ?? 0); }
  // D7 of last week does not exist yet. So retention looks at the newest period of the same length that is already known.
  cohortDays(metric) { const p = this.points(metric), known = p ? [...p.keys()].filter((d) => d <= this.to) : [], end = known.length ? Math.max(...known) : this.to; return Array.from({ length: this.length }, (_, i) => this.from + i * DAY - (this.to - end)).filter((d) => this.counts(d)); }
  // retention of a period: every day counts as much as it had new players
  retention(metric, shift = 0) {
    const p = this.points(metric); if (!p) return null;
    const w = this.newPoints; let top = 0, all = 0;
    for (const day of this.cohortDays(metric)) { const d = day - shift, v = p.get(d); if (v == null) continue; const n = w?.size ? w.get(d) ?? 0 : 1; top += v * n; all += n; }
    return all ? top / all : null;
  }
  number(name, shift = 0, until = Infinity) {
    // money comes from Roblox alone: its rates must not be divided by players of days without money numbers
    const n = (m) => this.count(m, shift, /^(cvr|arp)/.test(name) ? Math.min(until, this.last) : until), per = (a, b, k = 1) => (a == null || !b ? null : (a / b) * k);
    switch (name) {
      case 'dau': return this.mean('DailyActiveUsers', shift, until);
      case 'new': { const f = this.fresh(shift, until); return f?.length ? f.reduce((a, b) => a + b, 0) : null; }
      case 'session': return per(n('TotalPlayTimeHours'), n('Visits'), 60);
      case 'playtime': return per(n('TotalPlayTimeHours'), n('DailyActiveUsers'), 60);
      case 'sessionsPer': return per(n('Visits'), n('DailyActiveUsers'));
      case 'hours': return n('TotalPlayTimeHours'); case 'visits': return n('Visits');
      case 'revenue': return n('DailyRevenue');
      case 'cvr': return per(n('PayingUsers'), n('DailyActiveUsers'));
      case 'arppu': return per(n('DailyRevenue'), n('PayingUsers'));
      case 'arpdau': return per(n('DailyRevenue'), n('DailyActiveUsers'));
      case 'd1': return this.retention('ForwardD1Retention', shift); case 'd7': return this.retention('ForwardD7Retention', shift); case 'd30': return this.retention('ForwardD30Retention', shift);
      default: return this.mean(name, shift, until);
    }
  }
  // [now, before]: both only over days Roblox has finished. Today is not over, and the game counts a little differently (without the team).
  compare(name) { return this.comparable ? [this.number(name, 0, this.last), this.number(name, this.back, this.last)] : [null, null]; }
  before(name) { return this.compare(name)[1]; }
  unique(metric, part = 'now') { return this.filtered || this.week.size ? null : this.data.windows[this.range]?.[part]?.[metric] ?? null; }
  bench(metric) { return this.data.bench[metric] ?? null; }
  split(list) { return (list ?? []).map((s) => { const p = new Map(s.points); return { ...s, map: p, total: this.days.reduce((n, d) => n + (p.get(d) ?? 0), 0) }; }).filter((s) => s.total > 0).sort((a, b) => b.total - a.total); }

  // --- which players (records of the game itself)
  get gameActive() { return this.scope === 'game' ? Object.entries(this.game).filter(([, s]) => s.size) : []; }
  choices(field) { return field === 'map' ? [...new Set([...Object.keys(this.data.catalog?.maps ?? {}), ...Object.values(this.data.days ?? {}).flatMap((d) => Object.keys(d.m ?? {}))])].sort((a, b) => this.mapSort(a, b)).map((id) => [id, this.mapName(id)]) : CHOICES[field]; }
  get records() {
    if (!this.data.records) return null;
    return this.keep('records', () => {
      const f = Object.fromEntries(this.gameActive), now = this.data.generatedAt;
      return this.data.records.filter((p) => (this.team || !p.ad) && (!f.level || f.level.has(bandOf(p.lv))) && (!f.fresh || f.fresh.has(p.f * 1000 >= this.from && p.f * 1000 < this.to + DAY ? 'new' : 'old')) && (!f.pay || f.pay.has(p.paid || p.b?.length ? 'yes' : 'no')) && (!f.alive || f.alive.has(now - p.l * 1000 > 14 * DAY ? 'gone' : 'yes')));
    });
  }
  get only() { return { keep: (day) => this.counts(day * DAY), maps: this.scope === 'game' && this.game.map.size ? this.game.map : null }; }
  get telemetry() {
    return this.keep('telemetry', () => {
      // the archive counts everybody but the team, so it can only fill in when nobody is filtered out
      const plain = !this.team && this.gameActive.every(([f]) => f === 'map'), kept = plain ? this.data.days : null;
      if (!this.records && !Object.keys(kept ?? {}).length) return null;
      return aggregate(this.records, this.from / DAY, this.to / DAY, { now: this.data.generatedAt / 1000, kept, ...this.only });
    });
  }
  people() { return this.keep('people', () => (this.records ?? []).map((p) => playerIn(p, this.from / DAY, this.to / DAY, this.only))); }
  // average players online per weekday (Monday first) and hour, in the chosen time zone
  rhythm() {
    return this.keep(`rhythm|${this.tz}`, () => {
      const total = Array.from({ length: 7 }, () => Array(24).fill(0)), n = Array.from({ length: 7 }, () => Array(24).fill(0)), utc = this.tz === 'utc';
      const inside = (this.data.hourly.online ?? []).filter(([t]) => this.inside(t));
      for (const [t, v] of inside) { const d = new Date(t), w = ((utc ? d.getUTCDay() : d.getDay()) + 6) % 7, h = utc ? d.getUTCHours() : d.getHours(); total[w][h] += v; n[w][h]++; }
      return inside.length ? { values: total.map((r, y) => r.map((v, x) => (n[y][x] ? v / n[y][x] : null))), days: Math.round(inside.length / 24) } : null;
    });
  }
}
