// The numbers behind the pages: what is selected, and the values of that selection. No drawing here.
import { aggregate, playerIn, median } from './telemetry.js';
export const DAY = 864e5;
export const MAPS = [['Eldoria', 'Eldoria Court (sảnh)', 1], ['Forest', 'Fernfall Basin', 1], ['Fernfall4', 'Lanternfen', 8], ['Fernfall3', 'Jade Stag Valley', 18], ['Suncrest2', 'Saffron Oasis', 25], ['Suncrest5', 'Starlens Crater', 29], ['Desert', 'Suncrest Pyramid', 33], ['Suncrest4', 'Suncrest 4', 33], ['Snow2', 'Frostspan Village', 39], ['Snow5', 'Mirrorfrost Lake', 45], ['Snow4', 'Winterglass Bastion', 51], ['Lava', 'Emberfall', 55]];
const mapNames = new Map(MAPS.map(([id, name]) => [id, name]));
export const mapName = (id) => mapNames.get(id) ?? (id === 'Unknown' ? 'Ngoài các map' : id);
export const mapOrder = (id) => { const i = MAPS.findIndex((m) => m[0] === id); return i < 0 ? 99 : i; };
export const DIMS = { Platform: 'Thiết bị', Country: 'Quốc gia', IsNewUser: 'Người mới / cũ', AgeGroupV2: 'Độ tuổi', Gender: 'Giới tính', OperatingSystem: 'Hệ điều hành', UserSegmentationPayerStatus: 'Đã từng chi tiền', FirstPlayAcquisitionSource: 'Nguồn lần chơi đầu' };
const WORDS = { true: 'Người mới', false: 'Người cũ', NewUser: 'Người mới', Phone: 'Điện thoại', Computer: 'Máy tính', Tablet: 'Máy tính bảng', Male: 'Nam', Female: 'Nữ', Unknown: 'Không rõ', Source: 'Vào', Sink: 'Ra' };
const regions = new Intl.DisplayNames('vi', { type: 'region' });
export const word = (text, dim) => { if (dim === 'Country' && /^[A-Z]{2}$/.test(text)) return regions.of(text); return WORDS[text] ?? text; };
const isNew = (s) => /^(true|new)/i.test(s.key);

export class Model {
  constructor(data) { this.data = data; this.dim = ''; this.value = ''; this.team = false; this.tz = 'local'; this.memo = new Map(); this.last = data.lastDay ?? Math.floor(data.generatedAt / DAY) * DAY; this.preset('30'); }
  preset(p) { this.range = p; this.to = this.last; this.from = p === 'all' ? Math.min(this.last, data0(this)) : this.last - (Number(p) - 1) * DAY; this.memo.clear(); }
  custom(from, to) { this.range = 'custom'; this.from = Math.min(from, to); this.to = Math.max(from, to); this.memo.clear(); }
  get length() { return Math.round((this.to - this.from) / DAY) + 1; }
  get days() { return Array.from({ length: this.length }, (_, i) => this.from + i * DAY); }
  keep(key, f) { if (!this.memo.has(key)) this.memo.set(key, f()); return this.memo.get(key); }
  // Map day -> value; null when Roblox does not split this metric by the chosen filter
  points(metric, dim = this.dim, value = this.value) {
    return this.keep(`p|${metric}|${dim}|${value}`, () => {
      if (!dim || !value) return new Map(this.data.series[metric] ?? []);
      const split = this.data.split[metric]?.[dim];
      return split ? new Map(split.find((s) => s.key === value)?.points ?? []) : null;
    });
  }
  line(metric, days = this.days, gap = null) { const p = this.points(metric); return p && days.map((d) => p.get(d) ?? gap); }
  count(metric, shift = 0) { const p = this.points(metric); if (!p) return null; let n = 0, any = false; for (const d of this.days) { const v = p.get(d - shift); if (v != null) { n += v; any = true; } } return any ? n : null; }
  // the days of the period that Roblox has finished (its first and last day are often still empty)
  filled(shift = 0) { const p = this.points('DailyActiveUsers'); return p ? this.days.filter((d) => p.has(d - shift)).length : 0; }
  mean(metric, shift = 0) { const p = this.points(metric); if (!p) return null; const v = this.days.map((d) => p.get(d - shift)).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; }
  get back() { return this.length * DAY; }
  get comparable() { return this.from - this.back >= Math.floor(this.data.start / DAY) * DAY; }
  fresh(shift = 0) { const s = this.data.split.DailyActiveUsers?.IsNewUser?.find(isNew); if (!s || (this.dim && this.dim !== 'IsNewUser')) return null; const p = this.keep('fresh', () => new Map(s.points)); return this.days.map((d) => p.get(d - shift) ?? 0); }
  // D7 of last week does not exist yet. So retention looks at the newest period of the same length that is already known.
  cohortDays(metric) { const p = this.points(metric), known = p ? [...p.keys()].filter((d) => d <= this.to) : [], end = known.length ? Math.max(...known) : this.to; return this.days.map((d) => d - (this.to - end)); }
  // retention of a period: every day counts as much as it had new players
  retention(metric, shift = 0) {
    const p = this.points(metric); if (!p) return null;
    const s = !this.dim && this.data.split.DailyActiveUsers?.IsNewUser?.find(isNew), w = s && this.keep('fresh', () => new Map(s.points));
    let top = 0, all = 0; for (const day of this.cohortDays(metric)) { const d = day - shift, v = p.get(d); if (v == null) continue; const n = w ? w.get(d) ?? 0 : 1; top += v * n; all += n; }
    return all ? top / all : null;
  }
  number(name, shift = 0) {
    const n = (m) => this.count(m, shift), per = (a, b, k = 1) => (a == null || !b ? null : (a / b) * k);
    switch (name) {
      case 'dau': return this.mean('DailyActiveUsers', shift);
      case 'new': { const f = this.fresh(shift); return f ? f.reduce((a, b) => a + b, 0) : null; }
      case 'session': return per(n('TotalPlayTimeHours'), n('Visits'), 60);
      case 'playtime': return per(n('TotalPlayTimeHours'), n('DailyActiveUsers'), 60);
      case 'sessionsPer': return per(n('Visits'), n('DailyActiveUsers'));
      case 'hours': return n('TotalPlayTimeHours'); case 'visits': return n('Visits');
      case 'revenue': return n('DailyRevenue');
      case 'cvr': return per(n('PayingUsers'), n('DailyActiveUsers'));
      case 'arppu': return per(n('DailyRevenue'), n('PayingUsers'));
      case 'arpdau': return per(n('DailyRevenue'), n('DailyActiveUsers'));
      case 'd1': return this.retention('ForwardD1Retention', shift); case 'd7': return this.retention('ForwardD7Retention', shift); case 'd30': return this.retention('ForwardD30Retention', shift);
      default: return this.mean(name, shift);
    }
  }
  before(name) { return this.comparable ? this.number(name, this.back) : null; }
  unique(metric, part = 'now') { return this.dim ? null : this.data.windows[this.range]?.[part]?.[metric] ?? null; }
  bench(metric) { return this.data.bench[metric] ?? null; }
  split(list) { return (list ?? []).map((s) => { const p = new Map(s.points); return { ...s, map: p, total: this.days.reduce((n, d) => n + (p.get(d) ?? 0), 0) }; }).filter((s) => s.total > 0).sort((a, b) => b.total - a.total); }

  // --- from the records of the game itself
  get records() { return this.data.records?.filter((p) => this.team || !p.ad) ?? null; }
  get telemetry() {
    return this.keep(`t|${this.team}`, () => {
      if (this.records) return { ...aggregate(this.records, this.from / DAY, this.to / DAY, { now: this.data.generatedAt / 1000 }), exact: true };
      const all = this.data.telemetry; if (!all) return null;
      const key = Object.keys(all).map(Number).sort((a, b) => Math.abs(a - this.length) - Math.abs(b - this.length))[0];
      return { ...all[key], exact: key === this.length };
    });
  }
  people() { return this.keep(`people|${this.team}`, () => (this.records ?? []).map((p) => playerIn(p, this.from / DAY, this.to / DAY))); }
  // average players online per weekday (Monday first) and hour, in the chosen time zone
  rhythm() {
    return this.keep(`rhythm|${this.tz}`, () => {
      const total = Array.from({ length: 7 }, () => Array(24).fill(0)), n = Array.from({ length: 7 }, () => Array(24).fill(0));
      const source = this.data.hourly.online ?? [];
      const inside = source.filter(([t]) => t >= this.from && t < this.to + DAY);
      for (const [t, v] of inside) { const d = new Date(t), utc = this.tz === 'utc', w = ((utc ? d.getUTCDay() : d.getDay()) + 6) % 7, h = utc ? d.getUTCHours() : d.getHours(); total[w][h] += v; n[w][h]++; }
      return inside.length ? { values: total.map((r, y) => r.map((v, x) => (n[y][x] ? v / n[y][x] : null))), days: Math.round(inside.length / 24) } : null;
    });
  }
}
const data0 = (m) => Math.min(...['DailyActiveUsers'].flatMap((k) => (m.data.series[k] ?? []).slice(0, 1).map((p) => p[0])), m.last);
export { median };
