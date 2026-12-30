import { el, lines, columns, bars, heat, table, SERIES, hideTip } from './charts.js';
import { playerIn } from './telemetry.js';
import { deriveKey, open, remember, recall, forget } from './crypto.js';
import { Model, DAY, DIMS, GAME, WEEK, MAPS, mapName, mapOrder, word } from './model.js';

const UNIVERSE = 10793965798, REPO = 'https://github.com/vezyldicode/eldoria-dashboard';
const app = document.getElementById('app');
let m, page = 'tong-quan', person = null, sort = ['seconds', -1], find = '', idle = false, least = { hours: '', robux: '' }, shown = 50;

// ------------------------------------------------------------------ words and numbers
const nf = (digits) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: digits });
const n0 = nf(0), n1 = nf(1), n2 = nf(2), big = { format: (v) => { const [k, u] = Math.abs(v) >= 1e9 ? [1e9, ' tỉ'] : Math.abs(v) >= 1e6 ? [1e6, ' tr'] : [1e3, 'k']; return v ? n1.format(v / k) + u : '0'; } };
const tickOf = (format) => (v, top) => (top >= 1e4 ? big.format(v) : format(v)); // one style for a whole axis
const F = {
  int: (v) => (Math.abs(v) >= 1e6 ? big.format(v) : n0.format(v)), one: (v) => n1.format(v), two: (v) => n2.format(v),
  pct: (v) => `${(Math.abs(v) < .1 ? n1 : n0).format(v * 100)}%`, pct2: (v) => `${n2.format(v * 100)}%`,
  min: (v) => `${(v < 10 ? n1 : n0).format(v)} phút`, robux: (v) => `${F.int(v)} R$`, hours: (v) => `${F.int(v)} giờ`,
  sec: (s) => (s < 60 ? `${n0.format(s)} giây` : s < 5400 ? `${n0.format(s / 60)} phút` : `${n1.format(s / 3600)} giờ`),
};
const date = (t, o = { day: '2-digit', month: '2-digit' }) => new Intl.DateTimeFormat('vi-VN', { ...o, timeZone: 'UTC' }).format(t);
const longDate = (t) => date(t, { weekday: 'long', day: 'numeric', month: 'numeric', year: 'numeric' });
const stamp = (t) => new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(t);
const show = (v, f) => (v == null || !Number.isFinite(v) ? '–' : f(v));
const ms = (s) => s * 1000;

// ------------------------------------------------------------------ building blocks
function card({ title, sub, w = 6, body, alt }) {
  const holder = el('div', {}, body); let other = false;
  const swap = alt && el('button', { class: 'swap', onclick: () => { other = !other; holder.replaceChildren(other ? alt() : body); swap.textContent = other ? 'Xem biểu đồ' : 'Xem bảng'; } }, 'Xem bảng');
  return el('section', { class: `card w${w}` }, el('header', {}, el('div', {}, el('h2', {}, title), sub && el('p', { class: 'sub' }, sub)), swap), holder);
}
const empty = (text) => el('p', { class: 'empty' }, text);
const NO_ROBLOX = 'Roblox chưa có số nào cho khoảng thời gian này. Số theo ngày thường tới sau khoảng một ngày.';
const NO_GAME = 'Chưa có dữ liệu. Phần này do script Telemetry trong game ghi lại, và chỉ bắt đầu từ lúc script được đưa vào game chính.';
const together = () => (m.data.cube?.dims.DailyActiveUsers ?? []).map((d) => DIMS[d].toLowerCase()).join(', ');
const noSplit = () => ({ split: `Roblox không tách số này theo bộ lọc đang chọn (${m.text}). Bỏ bộ lọc để xem.`, 'no-cube': 'Chưa có số cho nhiều bộ lọc cùng lúc. Bạn vẫn chọn được nhiều mục trong một bộ lọc.', 'not-together': `Chỉ kết hợp được với nhau: ${together()}. Bỏ bớt bộ lọc khác để xem.` })[m.why];

// one chart over the days of the period
function daily({ title, sub, w, series, format = F.int, refs = [], kind = 'line', days = m.days }) {
  if (series.some((s) => !s.values)) return card({ title, sub, w, body: empty(noSplit()) });
  if (!series.some((s) => s.values.some((v) => v))) return card({ title, sub, w, body: empty(NO_ROBLOX) });
  const labels = days.map((d) => date(d)), full = days.map(longDate);
  series = series.map((s, i) => ({ color: SERIES[i], ...s }));
  const draw = kind === 'line' ? lines : columns;
  return card({ title, sub, w, body: draw({ series, labels, full, refs, format, tick: tickOf(format) }),
    alt: () => table([{ name: 'Ngày' }, ...series.map((s) => ({ name: s.name, num: true }))], days.map((d, i) => [date(d, { day: '2-digit', month: '2-digit', year: 'numeric' }), ...series.map((s) => show(s.values[i], format))]).reverse()) });
}
function barCard({ title, sub, w = 6, rows, format = F.int, note = NO_ROBLOX, head = 'Tên', value = 'Giá trị' }) {
  return card({ title, sub, w, body: rows.length ? bars({ rows, format }) : empty(note), alt: rows.length ? () => table([{ name: head }, { name: value, num: true }], rows.map((r) => [r.name, format(r.value)])) : null });
}
function delta(now, old, { lowGood = false, points = false } = {}) {
  if (now == null || !old) return null;
  const d = points ? (now - old) * 100 : ((now - old) / old) * 100;
  if (Math.abs(d) < (points ? .05 : .5)) return el('span', { class: 'flat' }, 'Không đổi so với kỳ trước');
  const good = d > 0 !== lowGood;
  return el('span', {}, el('span', { class: good ? 'up' : 'down' }, `${d > 0 ? '▲' : '▼'} ${n1.format(Math.abs(d))}${points ? ' điểm' : '%'}`), ' so với kỳ trước');
}
function kpi(name, value, format, notes = []) { return el('div', { class: 'kpi' }, el('div', { class: 'name' }, name), el('div', { class: 'value' }, show(value, format)), ...notes.filter(Boolean).map((n) => el('div', { class: 'note' }, n))); }
function metric(name, key, format, { bench, ...o } = {}) {
  const v = m.number(key), b = bench && !m.filtered && m.bench(bench), c = /^d(1|7|30)$/.test(key) && v != null && m.cohortDays(bench);
  return kpi(name, v, format, [c && c.at(-1) !== m.to && `Người bắt đầu ${date(c[0])} – ${date(c.at(-1))}`, delta(v, m.before(key), o), b?.p50 != null && `Game cùng loại: ${format(b.p50)}`]);
}
const kpis = (...items) => el('div', { class: 'kpis' }, items);
const lead = (title, text) => el('div', { class: 'lead' }, el('h1', {}, title), text && el('p', {}, text));
const refs = (metric) => { const b = !m.filtered && m.bench(metric); return b ? [b.p50 != null && { value: b.p50, name: 'Trung vị cùng loại' }, b.p90 != null && { value: b.p90, name: 'Nhóm 10% đầu' }].filter(Boolean) : []; };
// cards whose numbers cannot follow the filter say so themselves
const everyone = (sub) => (m.filtered ? `${sub ? `${sub}. ` : ''}Đang tính trên mọi người chơi, không theo bộ lọc.` : sub);

// ------------------------------------------------------------------ what deserves a look
function findings() {
  const out = [], add = (level, text, why, to) => out.push({ level, text, why, to });
  const against = (key, metricName, name, f, to, lowGood) => {
    const v = m.number(key), b = m.bench(metricName); if (m.filtered || v == null || b?.p50 == null) return;
    const share = v / b.p50; if (lowGood ? share > 1.2 : share < .85) add('bad', `${name} ${f(v)}, kém game cùng loại (${f(b.p50)})`, 'So với trung vị các game cùng thể loại, 30 ngày gần nhất.', to);
    else if (lowGood ? share < .8 : share > 1.15) add('ok', `${name} ${f(v)}, tốt hơn game cùng loại (${f(b.p50)})`, '', to);
  };
  against('d1', 'ForwardD1Retention', 'Giữ chân ngày 1:', F.pct, 'giu-chan'); against('d7', 'ForwardD7Retention', 'Giữ chân ngày 7:', F.pct, 'giu-chan');
  against('session', 'AverageSessionLengthMinutes', 'Thời gian mỗi phiên:', F.min, 'hung-thu'); against('cvr', 'PayingUsersCVR', 'Tỉ lệ người chi tiền:', F.pct2, 'doanh-thu');
  against('ClientCrashRate15m', 'ClientCrashRate15m', 'Tỉ lệ văng game:', F.pct2, 'ky-thuat', true);
  for (const [key, name, f] of [['dau', 'Người chơi mỗi ngày', F.int], ['revenue', 'Doanh thu', F.robux], ['playtime', 'Thời gian chơi mỗi người', F.min]]) {
    const v = m.number(key), old = m.before(key); if (v == null || !old || m.number('dau') < 50) continue;
    const d = v / old - 1; if (d < -.15) add('bad', `${name} giảm ${F.pct(-d)} so với kỳ trước`, `${f(old)} → ${f(v)}`, key === 'revenue' ? 'doanh-thu' : 'hung-thu');
  }
  if (m.filtered) return out; // everything below is about all players
  const t = m.telemetry;
  if (t?.players >= 20) {
    const real = t.maps.filter((x) => x.id !== 'Eldoria' && x.t > 3600 && x.p >= 10), rate = (x, k) => x[k] / (x.t / 3600), mid = (k) => real.map((x) => rate(x, k)).sort((a, b) => a - b)[Math.floor(real.length / 2)] ?? 0;
    const worst = (k) => [...real].sort((a, b) => rate(b, k) - rate(a, k))[0];
    const q = worst('q'), d = worst('d');
    if (q && rate(q, 'q') > 1.5 * mid('q')) add('bad', `${mapName(q.id)}: người chơi thoát game nhiều bất thường`, `${F.one(rate(q, 'q'))} lần thoát mỗi giờ chơi, map điển hình ${F.one(mid('q'))}`, 'map');
    if (d && rate(d, 'd') > 1.8 * mid('d')) add('bad', `${mapName(d.id)}: chết nhiều hơn hẳn các map khác`, `${F.one(rate(d, 'd'))} lần chết mỗi giờ chơi, map điển hình ${F.one(mid('d'))}`, 'map');
    const gold = Object.values(t.days).reduce((a, x) => [a[0] + x.gi, a[1] + x.go], [0, 0]);
    if (gold[1] && gold[0] / gold[1] > 1.25) add('mid', `Gold vào nhiều gấp ${F.one(gold[0] / gold[1])} lần Gold ra`, 'Nếu kéo dài, Gold mất giá và phần thưởng bằng Gold hết hấp dẫn.', 'kinh-te');
    if (t.pay.payers >= 10 && t.pay.top10 > .8) add('mid', `10% người chơi chi nhiều nhất mang về ${F.pct(t.pay.top10)} Robux`, 'Doanh thu phụ thuộc vào ít người.', 'doanh-thu');
  }
  const f = m.data.funnels[0], u = f && steps(f);
  if (u?.length > 1 && u[0].n >= 50) { const drop = u.slice(1).map((s, i) => ({ s, before: u[i], lost: 1 - s.n / u[i].n })).sort((a, b) => b.lost * b.before.n - a.lost * a.before.n)[0]; if (drop.lost > .2) add('mid', `Người mới rơi nhiều nhất ở bước “${drop.s.name}”`, `${F.pct(drop.lost)} người tới bước “${drop.before.name}” không tới được bước này`, 'giu-chan'); }
  const broken = m.data.status.filter((s) => !s.ok && !/not available for Universe/.test(s.error)).length; if (broken) add('mid', `${broken} số liệu không lấy được ở lần đồng bộ gần nhất`, 'Các số còn lại vẫn đúng.', 'nguon');
  return out.sort((a, b) => ['bad', 'mid', 'ok'].indexOf(a.level) - ['bad', 'mid', 'ok'].indexOf(b.level));
}
const steps = (f) => { const w = [7, 30, 90].sort((a, b) => Math.abs(a - m.length) - Math.abs(b - m.length))[0]; return f.steps.map((s) => ({ name: s.name, n: s.users[w] ?? 0, w })).filter((s, i) => i === 0 || s.n); };

// ------------------------------------------------------------------ pages
const pages = {
  'tong-quan': ['Tổng quan', () => {
    const list = findings(), p = m.data.public, u = m.unique('DailyActiveUsers');
    return [
      kpis(metric('Người chơi mỗi ngày', 'dau', F.int), u != null && kpi('Người khác nhau trong kỳ', u, F.int, [delta(u, m.unique('DailyActiveUsers', 'before'))]), metric('Người mới trong kỳ', 'new', F.int),
        metric('Quay lại hôm sau (D1)', 'd1', F.pct, { bench: 'ForwardD1Retention', points: true }), metric('Mỗi phiên chơi', 'session', F.min, { bench: 'AverageSessionLengthMinutes' }),
        metric('Doanh thu', 'revenue', F.robux), metric('Tỉ lệ người chi tiền', 'cvr', F.pct2, { bench: 'PayingUsersCVR', points: true })),
      el('div', { class: 'grid2' },
        card({ title: 'Việc nên xem', sub: m.filtered ? 'Đang lọc: chỉ so với kỳ trước. Bỏ bộ lọc để xem đủ.' : 'Tự tính từ số liệu của kỳ đang chọn', w: 12, body: list.length ? el('ul', { class: 'todo' }, list.slice(0, 7).map((f) => el('li', {}, el('span', { class: `tag ${f.level}` }, { bad: 'Cần sửa', mid: 'Theo dõi', ok: 'Đang tốt' }[f.level]), el('div', {}, f.text, f.why && el('p', {}, f.why)), f.to && el('a', { href: `#${f.to}` }, 'Xem chi tiết')))) : empty('Chưa đủ dữ liệu để kết luận, hoặc không có gì bất thường.') }),
        daily({ title: 'Người chơi mỗi ngày', w: 8, series: [{ name: 'Người chơi', values: m.line('DailyActiveUsers') }, ...(m.fresh() ? [{ name: 'Trong đó người mới', values: m.fresh().map((v, i) => (m.points('DailyActiveUsers')?.has(m.days[i]) ? v : null)) }] : [])] }),
        card({ title: 'Trang game trên Roblox', sub: p ? 'Số công khai, lúc đồng bộ' : null, w: 4, body: p ? table([{ name: '' }, { name: '', num: true }], [['Đang chơi', F.int(p.playing)], ['Tổng lượt vào', F.int(p.visits)], ['Yêu thích', F.int(p.favorites)], ['Lượt thích', p.up + p.down ? `${F.int(p.up)} (${F.pct(p.up / (p.up + p.down))})` : '0'], ['Lượt không thích', F.int(p.down)], ['Cập nhật game', stamp(Date.parse(p.updated))]]) : empty('Roblox không cho xem trang game lúc đồng bộ, thường vì game đang để riêng tư.') }),
        daily({ title: 'Doanh thu mỗi ngày', sub: 'Robux', w: 6, kind: 'column', series: [{ name: 'Doanh thu', values: m.line('DailyRevenue') }], format: F.robux }),
        daily({ title: 'Thời gian chơi mỗi người mỗi ngày', w: 6, series: [{ name: 'Thời gian chơi', values: ratio('TotalPlayTimeHours', 'DailyActiveUsers', 60) }], format: F.min, refs: refs('AveragePlayTimeMinutesPerDAU') })),
    ];
  }],
  'giu-chan': ['Giữ chân', () => {
    const d1 = m.number('d1'), d7 = m.number('d7'), d30 = m.number('d30'), t = m.telemetry?.life, f = m.data.funnels[0], u = f ? steps(f) : [];
    const bucket = m.filtered ? [] : m.split(m.data.firstSession).sort((a, b) => parseInt(a.label.replace(/^\D+/, '')) - parseInt(b.label.replace(/^\D+/, ''))), all = bucket.reduce((n, b) => n + b.total, 0);
    const back = (v, text) => el('div', {}, el('b', {}, show(v, (x) => n1.format(x * 100))), el('i', { style: { width: `${Math.max(1, (v ?? 0) * 100)}%` } }), el('span', {}, text));
    return [
      kpis(metric('Ngày 1 (D1)', 'd1', F.pct, { bench: 'ForwardD1Retention', points: true }), metric('Ngày 7 (D7)', 'd7', F.pct, { bench: 'ForwardD7Retention', points: true }), metric('Ngày 30 (D30)', 'd30', F.pct, { bench: 'ForwardD30Retention', points: true }), metric('Độ gắn bó (DAU/MAU)', 'DauMauStickiness', F.pct, { bench: 'DauMauStickiness', points: true }),
        t && kpi(`Đã bỏ game (vắng ${t.gone} ngày)`, t.players ? t.left / t.players : null, F.pct, [everyone(`${F.int(t.left)} trong ${F.int(t.players)} người đã ghi nhận`)])),
      el('div', { class: 'grid2' },
        card({ title: 'Trong 100 người mới, bao nhiêu người ở lại', w: 12, body: d1 == null ? empty(m.points('ForwardD1Retention') ? NO_ROBLOX : noSplit()) : el('div', { class: 'stay' }, back(1, 'chơi lần đầu'), back(d1, 'quay lại hôm sau'), back(d7, 'quay lại sau 7 ngày'), back(d30, 'quay lại sau 30 ngày')) }),
        ...[['D1', 'ForwardD1Retention', 'Ngày 20/6 nghĩa là: những người chơi lần đầu ngày 20/6'], ['D7', 'ForwardD7Retention', 'Dừng cách đây 7 ngày, vì người mới hơn chưa đủ 7 ngày'], ['D30', 'ForwardD30Retention', 'Dừng cách đây 30 ngày, vì người mới hơn chưa đủ 30 ngày']].map(([name, k, sub]) => { const days = m.cohortDays(k); return daily({ title: `${name} theo ngày bắt đầu chơi`, sub, w: 4, days, series: [{ name, values: m.line(k, days) }], format: F.pct, refs: refs(k) }); }),
        barCard({ title: 'Người mới đi tới đâu', sub: u.length ? everyone(`${u[0].w} ngày gần nhất, tính trên người vào game lần đầu`) : null, rows: u.map((s, i) => ({ name: s.name, value: s.n, note: 'người', tip: [{ value: F.pct(s.n / u[0].n), name: 'so với lúc vào' }, i && { value: F.pct(1 - s.n / u[i - 1].n), name: 'rơi ở bước này' }].filter(Boolean) })), note: NO_GAME }),
        barCard({ title: 'Phiên đầu tiên kéo dài bao lâu', sub: 'Rơi nhiều trong vài phút đầu nghĩa là phần mở đầu có vấn đề', rows: bucket.map((b) => ({ name: b.label, value: b.total / all, note: `${F.int(b.total)} phiên` })), format: F.pct, note: m.filtered ? noSplit() : NO_ROBLOX }),
        cohort('Từng nhóm người mới theo ngày', 'Mỗi hàng là một ngày bắt đầu, mỗi cột là số ngày sau đó', m.data.cohorts.daily, 14, 'Ngày'),
        cohort('Từng nhóm người mới theo tuần', 'Dùng để so trước và sau một bản cập nhật', m.data.cohorts.weekly, 12, 'Tuần'),
        barCard({ title: 'Người bỏ game dừng ở cấp nào', sub: everyone('Vắng ít nhất 14 ngày'), rows: Object.entries(t?.stopped ?? {}).sort((a, b) => a[0] - b[0]).map(([l, n]) => ({ name: `Cấp ${l}–${+l + 4}`, value: n, note: 'người' })), note: NO_GAME }),
        barCard({ title: 'Người bỏ game dừng ở map nào', sub: everyone('Map của phiên chơi cuối cùng'), rows: Object.entries(t?.stoppedMap ?? {}).sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ name: mapName(id), value: n, note: 'người' })), note: NO_GAME })),
    ];
  }],
  'hung-thu': ['Hứng thú và giờ chơi', () => {
    const r = m.rhythm(), dau = m.points('DailyActiveUsers'), week = WEEK.map((name, i) => { const v = m.days.filter((d) => (new Date(d).getUTCDay() + 6) % 7 === i && dau?.has(d)).map((d) => dau.get(d)); return { name, value: v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0 }; });
    const best = [...week].sort((a, b) => b.value - a.value)[0], hours = r && Array.from({ length: 24 }, (_, h) => { const v = r.values.map((d) => d[h]).filter((x) => x != null); return v.reduce((a, b) => a + b, 0) / (v.length || 1); }), top = hours?.indexOf(Math.max(...hours));
    const peak = dau && [...dau].filter(([d]) => m.inside(d)).sort((a, b) => b[1] - a[1])[0], zone = m.tz === 'utc' ? 'giờ UTC' : 'giờ máy của bạn';
    return [
      kpis(metric('Mỗi phiên chơi', 'session', F.min, { bench: 'AverageSessionLengthMinutes' }), metric('Mỗi người mỗi ngày', 'playtime', F.min, { bench: 'AveragePlayTimeMinutesPerDAU' }), metric('Số phiên mỗi người mỗi ngày', 'sessionsPer', F.two), metric('Tổng giờ chơi', 'hours', F.hours),
        kpi('Đông nhất trong tuần', best?.value ? 1 : null, () => best.name, [best?.value && `${F.int(best.value)} người chơi trung bình`]), kpi('Đông nhất trong ngày', top != null && top >= 0 ? 1 : null, () => `${top}–${top + 1} giờ`, [everyone(zone)]), kpi('Ngày kỷ lục', peak ? 1 : null, () => date(peak[0], { day: 'numeric', month: 'numeric', year: 'numeric' }), [peak && `${F.int(peak[1])} người chơi`])),
      el('div', { class: 'grid2' },
        card({ title: 'Người chơi cùng lúc theo giờ và thứ', sub: r ? everyone(`Mức đông nhất mỗi giờ, trung bình ${r.days} ngày, ${zone}. Roblox chỉ giữ số theo giờ 28 ngày; trang này lưu thêm từ ngày đầu đồng bộ`) : null, w: 12, body: r ? heat({ rows: innerWidth < 760 ? ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] : WEEK, cols: Array.from({ length: 24 }, (_, h) => `${h}h`), every: innerWidth < 760 ? 6 : 1, values: r.values, format: F.one, name: (y, x) => `${WEEK[y]}, ${x}–${x + 1} giờ` }) : empty(NO_ROBLOX), alt: r && (() => table([{ name: 'Thứ' }, ...Array.from({ length: 24 }, (_, h) => ({ name: `${h}h`, num: true }))], r.values.map((v, y) => [WEEK[y], ...v.map((x) => show(x, F.one))]))) }),
        barCard({ title: 'Người chơi trung bình theo thứ', sub: 'Ngày tính theo UTC', rows: best?.value ? week.map((x) => ({ ...x, note: 'người chơi' })) : [] }),
        daily({ title: 'Thời gian mỗi phiên', series: [{ name: 'Mỗi phiên', values: ratio('TotalPlayTimeHours', 'Visits', 60) }], format: F.min, refs: refs('AverageSessionLengthMinutes') }),
        daily({ title: 'Đông nhất cùng lúc mỗi ngày', series: [{ name: 'Cùng lúc', values: m.filtered ? null : m.line('PeakConcurrentPlayers') }] }),
        daily({ title: 'Người mới thoát trong 3 phút đầu', sub: 'Lần chơi đầu, số Roblox dùng để quyết định giới thiệu game', series: [{ name: 'Dưới 1 phút', values: m.filtered ? null : m.line('RFYDuration0To60') }, { name: '1 đến 3 phút', values: m.filtered ? null : m.line('RFYDuration61To180') }], format: F.pct })),
    ];
  }],
  map: ['Map và cân bằng', () => {
    const t = m.telemetry; if (!t?.players) return [setup()];
    const hour = (x, k) => (x.t > 600 ? x[k] / (x.t / 3600) : null), rows = [...t.maps].sort((a, b) => mapOrder(a.id) - mapOrder(b.id)), reach = new Map(t.life.reach.map((r) => [r.map, r])), quits = rows.reduce((n, x) => n + x.q, 0);
    const pace = t.life.pace.filter((p) => p.n >= 3);
    return [kpis(kpi('Người chơi trong kỳ', t.players, F.int), kpi('Mỗi người đã chơi', t.seconds / t.players, F.sec), kpi('Phần thời gian thật sự chơi', t.active / t.seconds, F.pct, ['Còn lại: đứng yên trên 2 phút']), kpi('Số lần chết mỗi giờ', t.deaths / (t.seconds / 3600), F.one), kpi('Thoát ngay sau khi chết', Object.keys(t.days).length && quits ? quitsAfterDeath(t) : null, F.pct, ['Trong 90 giây sau khi chết'])),
      el('div', { class: 'grid2' },
        card({ title: 'Từng map', sub: `${t.exact ? 'Kỳ đang chọn' : `${t.to - t.from + 1} ngày gần nhất (kỳ gần nhất có số tổng hợp)`}. Thoát và chết tính trên một giờ chơi để so các map với nhau.`, w: 12, body: table([{ name: 'Map' }, { name: 'Mở ở cấp', num: true }, { name: 'Người chơi', num: true }, { name: 'Trung bình mỗi người', num: true }, { name: 'Phần thời gian', num: true }, { name: 'Thật sự chơi', num: true }, { name: 'Chết / giờ', num: true }, { name: 'Thoát / giờ', num: true }, { name: 'Phần lượt thoát', num: true }, { name: 'Tới map sau', num: true, help: 'Thời gian chơi (trung vị) khi vào map lần đầu' }],
          rows.map((x) => [mapName(x.id), MAPS.find((k) => k[0] === x.id)?.[2] ?? '–', F.int(x.p), F.sec(x.t / x.p), F.pct(x.t / t.seconds), F.pct(x.a / x.t), show(hour(x, 'd'), F.one), show(hour(x, 'q'), F.one), quits ? F.pct(x.q / quits) : '–', show(reach.get(x.id)?.median, F.sec)])) }),
        barCard({ title: 'Trung bình mỗi người ở một map', sub: 'Tổng thời gian chia cho số người đã vào map đó', rows: rows.map((x) => ({ name: mapName(x.id), value: x.t / x.p, note: `${F.int(x.p)} người` })), format: F.sec }),
        barCard({ title: 'Chết mỗi giờ chơi', sub: 'Cao hơn hẳn map trước nghĩa là độ khó nhảy quá nhanh', rows: rows.filter((x) => hour(x, 'd') != null && x.id !== 'Eldoria').map((x) => ({ name: mapName(x.id), value: hour(x, 'd'), note: `${F.int(x.d)} lần chết` })), format: F.one }),
        card({ title: 'Mất bao lâu để lên từng cấp', sub: 'Tổng thời gian chơi khi đạt cấp đó. Nhanh: 25% người nhanh nhất.', body: pace.length > 1 ? lines({ labels: pace.map((p) => String(p.level)), full: pace.map((p) => `Cấp ${p.level} (${p.n} người)`), series: [{ name: 'Trung vị', color: SERIES[0], values: pace.map((p) => p.median / 3600) }, { name: 'Nhanh', color: SERIES[1], values: pace.map((p) => p.fast / 3600) }, { name: 'Chậm', color: SERIES[2], values: pace.map((p) => p.slow / 3600) }], format: (v) => `${n1.format(v)} giờ` }) : empty('Cần ít nhất 3 người đạt cùng một cấp.'), alt: pace.length > 1 ? () => table([{ name: 'Cấp' }, { name: 'Số người', num: true }, { name: 'Nhanh', num: true }, { name: 'Trung vị', num: true }, { name: 'Chậm', num: true }], pace.map((p) => [p.level, p.n, F.sec(p.fast), F.sec(p.median), F.sec(p.slow)])) : null }),
        barCard({ title: 'Thứ giết người chơi nhiều nhất', sub: m.only.maps ? 'Trên mọi map: số này không lọc được theo map' : null, rows: t.killers.map(([name, n]) => ({ name: name === 'Reset / unknown' ? 'Tự reset / không rõ' : name, value: n, note: 'lần' })), note: 'Chưa ai chết trong kỳ này.' }),
        barCard({ title: 'Người chơi đang ở cấp nào', sub: 'Tất cả người đã ghi nhận, không theo kỳ', rows: Object.entries(t.life.levels).sort((a, b) => a[0] - b[0]).map(([l, n]) => ({ name: `Cấp ${l}–${+l + 4}`, value: n, note: 'người' })) }),
        barCard({ title: 'Bao nhiêu người tới được từng map', sub: 'Tất cả người đã ghi nhận, không theo kỳ', rows: [...t.life.reach].sort((a, b) => mapOrder(a.map) - mapOrder(b.map)).map((r) => ({ name: mapName(r.map), value: r.n / t.life.players, note: `${F.int(r.n)} người` })), format: F.pct }))];
  }],
  'doanh-thu': ['Doanh thu', () => {
    const t = m.telemetry, source = m.filtered ? [] : m.split(m.data.revenueSource), products = m.filtered ? [] : m.split(m.data.products), hours = Array(24).fill(0), u = m.unique('PayingUsers');
    for (const [at, v] of m.data.hourly.robux ?? []) if (m.inside(at)) hours[m.tz === 'utc' ? new Date(at).getUTCHours() : new Date(at).getHours()] += v;
    const big_ = m.records ? [...m.people()].filter((p) => p.robux).sort((a, b) => b.robux - a.robux).slice(0, 10) : [];
    return [
      kpis(metric('Doanh thu', 'revenue', F.robux), metric('Tỉ lệ người chi tiền', 'cvr', F.pct2, { bench: 'PayingUsersCVR', points: true }), metric('Mỗi người chi tiền (ARPPU)', 'arppu', F.robux, { bench: 'AverageRevenuePerPayingUser' }), metric('Mỗi người chơi (ARPDAU)', 'arpdau', (v) => `${n2.format(v)} R$`, { bench: 'AverageRevenuePerUser' }), u != null && kpi('Người chi tiền khác nhau', u, F.int, [delta(u, m.unique('PayingUsers', 'before'))]), t?.life.firstBuyDays != null && kpi('Lần mua đầu tiên', t.life.firstBuyDays, (v) => (v < 1 ? 'Trong ngày đầu' : `Sau ${n0.format(v)} ngày`), ['Trung vị, từ lúc vào game'])),
      el('div', { class: 'grid2' },
        daily({ title: 'Doanh thu mỗi ngày', sub: 'Robux game nhận được', w: 12, kind: 'column', series: [{ name: 'Doanh thu', values: m.line('DailyRevenue') }], format: F.robux }),
        daily({ title: 'Tỉ lệ người chơi chi tiền', sub: 'Mỗi ngày', series: [{ name: 'Chi tiền', values: ratio('PayingUsers', 'DailyActiveUsers') }], format: F.pct2, refs: refs('PayingUsersCVR') }),
        daily({ title: 'Mỗi người chi tiền chi bao nhiêu', sub: 'ARPPU mỗi ngày', series: [{ name: 'ARPPU', values: ratio('DailyRevenue', 'PayingUsers') }], format: F.robux, refs: refs('AverageRevenuePerPayingUser') }),
        barCard({ title: 'Bán chạy nhất', rows: products.slice(0, 12).map((p) => ({ name: p.label, value: p.total, note: F.pct(p.total / products.reduce((n, x) => n + x.total, 0)) })), format: F.robux, note: m.filtered ? noSplit() : NO_ROBLOX }),
        barCard({ title: 'Tiền đến từ đâu', rows: source.map((p) => ({ name: p.label, value: p.total, note: F.pct(p.total / source.reduce((n, x) => n + x.total, 0)) })), format: F.robux, note: m.filtered ? noSplit() : NO_ROBLOX }),
        card({ title: 'Mua hàng vào giờ nào', sub: `Robux theo giờ, ${m.tz === 'utc' ? 'UTC' : 'giờ máy của bạn'}, tối đa 90 ngày`, body: !m.filtered && hours.some(Boolean) ? columns({ labels: hours.map((_, h) => `${h}h`), series: [{ name: 'Robux', color: SERIES[0], values: hours }], format: F.robux, tick: tickOf(F.int), mark: hours.indexOf(Math.max(...hours)) }) : empty(m.filtered ? noSplit() : NO_ROBLOX) }),
        card({ title: 'Doanh thu tập trung vào ai', sub: everyone('Theo số ghi trong game'), body: t?.pay.payers ? table([{ name: '' }, { name: '', num: true }], [['Người đã mua trong kỳ', F.int(t.pay.payers)], ['Một nửa số người mua chi dưới', F.robux(t.pay.median)], ['1% người chơi chi nhiều nhất mang về', F.pct(t.pay.top1)], ['10% người chơi chi nhiều nhất mang về', F.pct(t.pay.top10)], ['Robux ghi trong game / doanh thu Roblox báo', m.number('revenue') && !m.filtered ? F.pct(t.pay.robux / m.number('revenue')) : '–']]) : empty(t ? 'Chưa ai mua trong kỳ này.' : NO_GAME) }),
        m.records && card({ title: 'Chi nhiều nhất trong kỳ', sub: everyone(), w: 12, body: big_.length ? table([{ name: 'Người chơi' }, { name: 'Đã chi', num: true }, { name: 'Số lần mua', num: true }, { name: 'Đã chơi', num: true }, { name: 'Cấp', num: true }], big_.map((p) => ({ cells: [p.name ?? p.id, F.robux(p.robux), p.buys, F.sec(p.seconds), p.level], onclick: () => openPerson(p.id) }))) : empty('Chưa ai mua trong kỳ này.') })),
    ];
  }],
  'kinh-te': ['Kinh tế trong game', () => {
    const t = m.telemetry, day = (k) => m.days.map((d) => t?.days[d / DAY]?.[k] ?? null), sum = (k) => Object.entries(t?.days ?? {}).reduce((n, [, x]) => n + x[k], 0);
    const official = (c, flow) => m.split(m.data.economy[c]?.flow).find((s) => s.key === flow), parts = [];
    for (const [c, a, b] of [['Gold', 'gi', 'go'], ['Gems', 'mi', 'mo']]) {
      const own = m.gameActive.length > 0, src = own ? null : official(c, 'Source'), snk = own ? null : official(c, 'Sink'), line = (s, k) => (s ? m.days.map((d) => s.map.get(d) ?? null) : day(k)), into = src?.total ?? sum(a), out = snk?.total ?? sum(b), maps = {};
      for (const s of m.data.economy[c]?.map ?? []) { const row = (maps[s.key] ??= { Source: 0, Sink: 0 }); for (const [d, v] of s.points) if (m.inside(d)) row[s.flow] = (row[s.flow] ?? 0) + v; }
      const wallet = new Map(m.data.economy[c]?.wallet ?? []), whole = (sub) => (own ? `${sub ? `${sub}. ` : ''}Đang tính trên mọi người chơi, không theo bộ lọc.` : sub);
      parts.push(el('h2', { style: { margin: '20px 0 8px' } }, c), kpis(kpi(`${c} người chơi nhận`, into || null, F.int), kpi(`${c} người chơi tiêu`, out || null, F.int), kpi('Nhận / tiêu', out ? into / out : null, F.two, ['Trên 1: tiền trong game đang tăng'])), el('div', { class: 'grid2' },
        daily({ title: `${c} vào và ra mỗi ngày`, series: [{ name: 'Nhận', values: line(src, a) }, { name: 'Tiêu', values: line(snk, b) }] }),
        daily({ title: `Ví trung bình của một người (${c})`, sub: whole('Tăng mãi nghĩa là người chơi không có gì đáng để tiêu'), series: [{ name: 'Ví trung bình', values: m.days.map((d) => wallet.get(d) ?? null) }] }),
        barCard({ title: `Kiếm ${c} ở map nào`, sub: whole(), rows: Object.entries(maps).filter((x) => x[1].Source).sort((x, y) => y[1].Source - x[1].Source).map(([id, x]) => ({ name: mapName(id), value: x.Source })), note: NO_GAME }),
        barCard({ title: `Tiêu ${c} ở map nào`, sub: whole(), rows: Object.entries(maps).filter((x) => x[1].Sink).sort((x, y) => y[1].Sink - x[1].Sink).map(([id, x]) => ({ name: mapName(id), value: x.Sink })), note: NO_GAME })));
    }
    return parts;
  }],
  'nguon-nguoi-choi': ['Nguồn người chơi', () => {
    const src = m.filtered ? [] : m.split(m.data.acquisition), sum = (k) => (m.filtered ? null : m.count(k)), chain = [['Nhìn thấy game', 'UniqueUsersWithImpressions'], ['Mở trang game', 'UniqueUsersWithClicks'], ['Bấm chơi', 'UniqueUsersWithPlaySessions'], ['Chơi thật sự', 'QualifiedUniqueUsersWithPlaySessions']].map(([name, k]) => ({ name, value: sum(k) ?? 0, note: 'người, cộng các ngày' })).filter((x) => x.value);
    const by = (dim) => { const s = m.split(m.data.split.DailyActiveUsers?.[dim]), all = s.reduce((n, x) => n + x.total, 0), hours = m.data.split.TotalPlayTimeHours?.[dim] ?? [], d1 = m.data.split.ForwardD1Retention?.[dim] ?? []; return s.map((x) => { const h = m.split(hours).find((y) => y.key === x.key), r = d1.find((y) => y.key === x.key)?.points.filter(([d]) => m.inside(d)); return { name: word(x.label, dim), value: x.total / all, note: 'người chơi mỗi ngày', tip: [h && { value: F.min((h.total / x.total) * 60), name: 'chơi mỗi ngày' }, r?.length && { value: F.pct(r.reduce((n, p) => n + p[1], 0) / r.length), name: 'quay lại hôm sau' }].filter(Boolean) }; }); };
    const thumbs = m.data.thumbs?.shown?.map((x) => ({ ...x, rate: m.data.thumbs.rate?.find((r) => r.key === x.key)?.value })) ?? [];
    return [
      kpis(metric('Người mới trong kỳ', 'new', F.int), metric('Thấy game rồi bấm vào', 'ImpressionCVR', F.pct, { points: true }), metric('Mở trang rồi bấm chơi', 'ClickCVR', F.pct, { points: true }), metric('Thấy game rồi chơi thật sự', 'QualifiedEndToEndCVR', F.pct2, { points: true })),
      el('div', { class: 'grid2' },
        barCard({ title: 'Từ lúc thấy game tới lúc chơi', rows: chain, note: m.filtered ? noSplit() : NO_ROBLOX }), barCard({ title: 'Người chơi đến từ đâu', rows: src.map((s) => ({ name: s.label, value: s.total / src.reduce((n, x) => n + x.total, 0), note: 'lượt người chơi mỗi ngày' })), format: F.pct, note: m.filtered ? noSplit() : NO_ROBLOX }),
        ...['Country', 'Platform', 'AgeGroupV2', 'Gender', 'OperatingSystem', 'FirstPlayAcquisitionSource'].map((d) => barCard({ title: DIMS[d], sub: 'Rê chuột để xem thời gian chơi và tỉ lệ quay lại', rows: by(d).slice(0, 12), format: F.pct })),
        card({ title: 'Ảnh bìa', sub: '30 ngày gần nhất, theo mã ảnh', w: 12, body: thumbs.length ? table([{ name: 'Mã ảnh' }, { name: 'Lượt hiện', num: true }, { name: 'Tỉ lệ thấy rồi chơi thật sự', num: true }], thumbs.map((x) => [x.key, F.int(x.value), show(x.rate, F.pct2)])) : empty(NO_ROBLOX) })),
    ];
  }],
  'nguoi-choi': ['Người chơi', () => {
    if (!m.records) return [card({ title: 'Từng người chơi', w: 12, body: el('div', {}, empty('Phần này đang tắt. Khi bật, tên và lịch sử chơi của từng người được đưa vào file dữ liệu đã mã hóa của trang này. Roblox cấm để lộ dữ liệu của một người chơi cho người khác, nên chỉ bật khi mật khẩu chỉ có người trong đội biết.'), el('p', {}, el('a', { href: `${REPO}#6-bật-phần-từng-người-chơi` }, 'Cách bật'))) })];
    if (person) return personPage();
    if (!m.data.records.length) return [setup()];
    const cols = [['name', 'Người chơi', (p) => p.name ?? p.id], ['seconds', 'Đã chơi', (p) => F.sec(p.seconds)], ['active', 'Thật sự chơi', (p) => (p.seconds ? F.pct(p.active / p.seconds) : '–')], ['days', 'Số ngày vào', (p) => p.days], ['sessions', 'Số phiên', (p) => p.sessions], ['robux', 'Đã chi', (p) => (p.robux ? F.robux(p.robux) : '–')], ['level', 'Cấp', (p) => p.level], ['deaths', 'Số lần chết', (p) => p.deaths], ['favourite', 'Ở nhiều nhất', (p) => (p.favourite ? mapName(p.favourite) : '–')], ['first', 'Vào lần đầu', (p) => date(ms(p.first), { day: '2-digit', month: '2-digit', year: '2-digit' })], ['last', 'Lần cuối', (p) => date(ms(p.last), { day: '2-digit', month: '2-digit', year: '2-digit' })]];
    const body = el('div');
    const value = (p) => (sort[0] === 'active' ? p.active / (p.seconds || 1) : sort[0] === 'name' ? String(p.name ?? p.id).toLowerCase() : p[sort[0]] ?? '');
    const list = () => {
      const q = find.trim().toLowerCase(), rows = m.people().filter((p) => (q ? String(p.name ?? '').toLowerCase().includes(q) || String(p.id) === q : (idle || p.seconds || p.robux) && p.seconds >= (+least.hours || 0) * 3600 && p.robux >= (+least.robux || 0) && (!m.game.map.size || p.seconds))).sort((a, b) => (value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0) * sort[1]);
      body.replaceChildren(el('p', { class: 'empty', style: { padding: '0 0 8px' } }, `${F.int(rows.length)} người${q ? ' khớp với tìm kiếm' : ''}`), table(cols.map(([k, name], i) => ({ name, num: i > 0 && k !== 'favourite', sort: sort[0] === k ? (sort[1] < 0 ? 'descending' : 'ascending') : null, onclick: () => { sort = [k, sort[0] === k ? -sort[1] : k === 'name' ? 1 : -1]; list(); } })), rows.slice(0, shown).map((p) => ({ cells: cols.map((c, i) => (i ? c[2](p) : el('a', { href: '#nguoi-choi', onclick: (e) => { e.preventDefault(); e.stopPropagation(); openPerson(p.id); } }, c[2](p)))), onclick: () => openPerson(p.id) }))), rows.length > shown ? el('button', { class: 'btn more', onclick: () => { shown += 100; list(); } }, `Xem thêm ${Math.min(100, rows.length - shown)} người`) : '');
    };
    list();
    const quick = (name, k) => el('button', { class: 'btn', onclick: () => { sort = [k, -1]; find = ''; shown = 50; render(); } }, name);
    return [card({ title: 'Từng người chơi', sub: m.game.map.size ? 'Đang lọc theo map: thời gian và số lần chết chỉ tính ở các map đã chọn. Bấm vào một người để xem chi tiết.' : 'Số trong bảng tính cho kỳ đang chọn; bấm vào một người để xem chi tiết. Chỉ dùng nội bộ.', w: 12, body: el('div', {}, el('div', { class: 'tools' },
      el('input', { type: 'search', placeholder: 'Tên hoặc ID người chơi', 'aria-label': 'Tìm người chơi', value: find, oninput: (e) => { find = e.target.value; shown = 50; list(); } }),
      ...[['hours', 'Chơi ít nhất (giờ)'], ['robux', 'Chi ít nhất (R$)']].map(([k, name]) => el('label', { class: 'check' }, name, el('input', { type: 'number', min: 0, step: 'any', value: least[k], style: { width: '84px' }, oninput: (e) => { least[k] = e.target.value; shown = 50; list(); } }))),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: idle, onchange: (e) => { idle = e.target.checked; list(); } }), 'Cả người không chơi trong kỳ'),
      quick('Chơi nhiều nhất', 'seconds'), quick('Chi nhiều nhất', 'robux'), quick('Chết nhiều nhất', 'deaths')), body) })];
  }],
  'ky-thuat': ['Kỹ thuật', () => {
    const split = (k, f) => m.split(m.data.split[k]?.Platform).map((s) => { const v = m.days.map((d) => s.map.get(d)).filter((x) => x != null); return { name: word(s.label), value: v.reduce((a, b) => a + b, 0) / v.length, note: 'trung bình trong kỳ' }; });
    const off = (k) => (m.filtered ? null : m.line(k));
    return [kpis(metric('Tỉ lệ văng game', 'ClientCrashRate15m', F.pct2, { bench: 'ClientCrashRate15m', lowGood: true }), metric('Khung hình máy người chơi', 'ClientFpsAvg', (v) => `${n0.format(v)} fps`, { bench: 'ClientFpsAvg' }), metric('Bộ nhớ máy đã dùng', 'ClientMemoryUsagePercentageAvg', (v) => F.pct(v > 1.5 ? v / 100 : v), { lowGood: true }), metric('Khung hình server', 'ServerFrameRateAvg', (v) => `${n1.format(v)} fps`), kpi('Server sập trong kỳ', m.filtered ? null : m.count('ServerCrashCount'), F.int), kpi('Báo cáo vi phạm', m.filtered ? null : m.count('TotalAbuseReports'), F.int)),
      el('div', { class: 'grid2' },
        daily({ title: 'Tỉ lệ văng game', sub: 'Roblox chỉ giữ 28 ngày; trang này lưu thêm từ ngày đầu đồng bộ', series: [{ name: 'Văng game', values: off('ClientCrashRate15m') }], format: F.pct2, refs: refs('ClientCrashRate15m') }), daily({ title: 'Khung hình máy người chơi', series: [{ name: 'fps', values: off('ClientFpsAvg') }], format: F.one, refs: refs('ClientFpsAvg') }),
        barCard({ title: 'Văng game theo thiết bị', rows: split('ClientCrashRate15m'), format: F.pct2 }), barCard({ title: 'Khung hình theo thiết bị', rows: split('ClientFpsAvg'), format: F.one }),
        daily({ title: 'Khung hình server', sub: '60 là đủ; dưới 50 người chơi sẽ thấy giật', series: [{ name: 'Server', values: off('ServerFrameRateAvg') }], format: F.one }), daily({ title: 'Bộ nhớ máy đã dùng', series: [{ name: 'Bộ nhớ', values: off('ClientMemoryUsagePercentageAvg')?.map((v) => (v > 1.5 ? v / 100 : v)) }], format: F.pct }))];
  }],
  nguon: ['Nguồn dữ liệu', () => {
    const s = m.data.status, p = m.data.playerSync;
    return [el('div', { class: 'grid2' },
      card({ title: 'Lần đồng bộ gần nhất', w: 6, body: table([{ name: '' }, { name: '', num: true }], [['Lúc', stamp(m.data.generatedAt)], ['Ngày mới nhất Roblox đã tính xong', m.data.lastDay ? date(m.data.lastDay, { day: '2-digit', month: '2-digit', year: 'numeric' }) : 'chưa có'], ['Số liệu lấy được', `${s.filter((x) => x.ok).length} / ${s.length}`], ['Hồ sơ người chơi', p ? `${F.int(p.loaded)} / ${F.int(p.known)}` : 'chưa có'], ['Hồ sơ đọc tiếp ở lần sau', p ? F.int(p.waiting) : '–']]) }),
      card({ title: 'Đọc số cho đúng', w: 6, body: el('dl', { class: 'words' }, [['Ngày', 'Roblox tính ngày theo giờ UTC, nên một ngày bắt đầu lúc 7 giờ sáng ở Việt Nam. Ngày hôm nay chưa có vì Roblox tính xong sau khoảng một ngày.'], ['Kỳ trước', 'Cùng số ngày, ngay trước kỳ đang chọn. Không hiện nếu lúc đó game chưa có.'], ['Người khác nhau', 'Roblox đếm mỗi người một lần. Chỉ có cho 1, 7, 30 và 90 ngày; không thể cộng từ số mỗi ngày.'], ['Game cùng loại', 'Trung vị và nhóm 10% đầu do Roblox tính trong 30 ngày.'], ['Nhiều bộ lọc', 'Trong một bộ lọc, chọn nhiều mục là cộng các mục đó lại. Giữa hai bộ lọc là cùng thỏa cả hai. Một người chơi trên hai thiết bị trong cùng một ngày được tính ở cả hai, nên tổng có thể nhỉnh hơn số thật.'], ['Số ít người', 'Dưới khoảng 100 người mới, tỉ lệ giữ chân nhảy rất mạnh. Đừng kết luận từ một vài ngày.'], ['Robux từng người', 'Ghi theo giá niêm yết, trừ khi script được nối thẳng vào biên nhận. Doanh thu chính thức luôn là số của Roblox.']].flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)])) }),
      card({ title: 'Từng số liệu', sub: 'Lỗi ở trên cùng', w: 12, body: table([{ name: 'Số liệu' }, { name: 'Trạng thái' }, { name: 'Số điểm', num: true }, { name: 'Mới nhất', num: true }], s.map((x) => [x.name, x.ok ? (x.points ? 'Tốt' : 'Trống') : /not available for Universe/.test(x.error) ? 'Roblox chưa mở số này cho game' : `Lỗi: ${x.error}`, x.points ?? '–', x.last ? date(x.last, { day: '2-digit', month: '2-digit' }) : '–'])) }))];
  }],
};
const INTRO = { 'tong-quan': 'Game đang ở đâu', 'giu-chan': 'Bao nhiêu người ở lại, bao nhiêu người bỏ', 'hung-thu': 'Người chơi chơi bao lâu, vào lúc nào', map: 'Người chơi mắc lại ở đâu, map nào quá khó', 'doanh-thu': 'Ai trả tiền, trả cho cái gì', 'kinh-te': 'Gold và Gems vào ra', 'nguon-nguoi-choi': 'Người chơi đến từ đâu', 'nguoi-choi': 'Tìm và xem từng người', 'ky-thuat': 'Game chạy có mượt không', nguon: 'Số liệu lấy từ đâu, có đáng tin không' };
function ratio(a, b, k = 1) { const x = m.points(a), y = m.points(b); return x && y && m.days.map((d) => (y.get(d) ? ((x.get(d) ?? 0) / y.get(d)) * k : null)); }
function quitsAfterDeath(t) { if (!m.records) return null; let q = 0, all = 0; for (const p of m.records) for (const s of p.s ?? []) if (m.inside(ms(s.t)) && s.x !== 'server' && (!m.only.maps || m.only.maps.has(s.m))) { all++; if (s.x === 'death') q++; } return all ? q / all : null; }
function cohort(title, sub, rows, most, unit) {
  rows = m.filtered ? [] : (rows ?? []).filter((r) => r.t >= m.from - 7 * DAY && r.t <= m.to && (unit !== 'Ngày' || m.counts(r.t)) && r.values.some((v, i) => i && v != null)).slice(-most).reverse(); const width = Math.max(0, ...rows.map((r) => r.values.length)), first = rows.some((r) => r.values[0] >= .99) ? 1 : 0;
  const cols = Array.from({ length: Math.max(0, width - first) }, (_, i) => `${unit} ${i + first}`), values = rows.map((r) => cols.map((_, i) => r.values[i + first] ?? null));
  return card({ title, sub, w: 12, body: rows.length && cols.length ? heat({ rows: rows.map((r) => date(r.t, { day: '2-digit', month: '2-digit' })), cols, values, format: F.pct, showText: true, name: (y, x) => `Bắt đầu ${date(rows[y].t)}, ${cols[x].toLowerCase()}` }) : empty(m.filtered ? noSplit() : NO_ROBLOX) });
}
function openPerson(id) { person = id; location.hash = 'nguoi-choi'; page = 'nguoi-choi'; render(); scrollTo(0, 0); }
function personPage() {
  const p = m.data.records.find((x) => x.id === person), r = p && playerIn(p, m.from / DAY, m.to / DAY, { keep: (d) => m.counts(d * DAY) }); if (!p) { person = null; return pages['nguoi-choi'][1](); }
  const day = (f) => m.days.map((d) => { const x = p.d[d / DAY]; return x ? f(x) : null; }), pace = new Map((m.telemetry?.life.pace ?? []).map((x) => [x.level, x.median])), up = Object.entries(p.up ?? {}).map(([l, s]) => [+l, s]).sort((a, b) => a[0] - b[0]), maps = Object.entries(r.maps).sort((a, b) => b[1] - a[1]);
  const total = Object.values(p.d).reduce((n, d) => n + (d.t ?? 0), 0), spent = (p.b ?? []).reduce((n, b) => n + b.r, 0);
  return [el('div', { class: 'tools' }, el('button', { class: 'btn', onclick: () => { person = null; render(); } }, '← Tất cả người chơi'), el('a', { href: `https://www.roblox.com/users/${p.id}/profile`, target: '_blank', rel: 'noopener noreferrer' }, 'Hồ sơ Roblox')), el('h2', { style: { 'font-size': '20px', margin: '4px 0 12px' } }, `${p.name ?? p.id}${p.ad ? ' (đội phát triển)' : ''}`),
    kpis(kpi('Đã chơi trong kỳ', r.seconds, F.sec, [`Từ đầu: ${F.sec(total)}`]), kpi('Số ngày vào / số phiên', r.days, F.int, [`${r.sessions} phiên`]), kpi('Đã chi trong kỳ', r.robux, F.robux, [`Từ đầu: ${F.robux(spent)}`]), kpi('Cấp', p.lv ?? 1, F.int, [`Tái sinh ${p.rb ?? 0} lần`]), kpi('Gold / Gems', p.g ?? 0, F.int, [`${F.int(p.gm ?? 0)} Gems`]), kpi('Số lần chết', r.deaths, F.int, [r.seconds > 600 && `${F.one(r.deaths / (r.seconds / 3600))} mỗi giờ`]), kpi('Lần cuối', p.l, (v) => date(ms(v), { day: '2-digit', month: '2-digit', year: '2-digit' }), [`Vào lần đầu ${stamp(ms(p.f))}`])),
    el('div', { class: 'grid2' },
      card({ title: 'Thời gian chơi mỗi ngày', w: 12, body: r.seconds ? columns({ labels: m.days.map((d) => date(d)), full: m.days.map(longDate), series: [{ name: 'Phút chơi', color: SERIES[0], values: day((x) => x.t / 60) }], format: (v) => n0.format(v) }) : empty('Không chơi trong kỳ này.') }),
      barCard({ title: 'Thời gian ở từng map', rows: maps.map(([id, s]) => ({ name: mapName(id), value: s, note: F.pct(s / r.seconds) })), format: F.sec, note: 'Không chơi trong kỳ này.' }),
      card({ title: 'Lên cấp nhanh hay chậm', sub: 'So với trung vị của mọi người', body: up.length > 1 ? lines({ labels: up.map((x) => String(x[0])), full: up.map((x) => `Cấp ${x[0]}`), series: [{ name: 'Người này', color: SERIES[0], values: up.map((x) => x[1] / 3600) }, { name: 'Trung vị', color: SERIES[1], values: up.map((x) => (pace.has(x[0]) ? pace.get(x[0]) / 3600 : null)) }], format: (v) => `${n1.format(v)} giờ` }) : empty('Chưa lên cấp nào kể từ khi bắt đầu ghi.') }),
      card({ title: 'Đã mua', body: p.b?.length ? table([{ name: 'Lúc' }, { name: 'Món' }, { name: 'Giá', num: true }], [...p.b].reverse().map((b) => [stamp(ms(b.t)), b.n ?? b.k, F.robux(b.r)])) : empty('Chưa mua gì.') }),
      card({ title: 'Các phiên gần nhất', sub: 'Tối đa 40 phiên', body: p.s?.length ? table([{ name: 'Bắt đầu' }, { name: 'Dài', num: true }, { name: 'Cấp', num: true }, { name: 'Thoát ở' }, { name: 'Chết', num: true }], [...p.s].reverse().map((s) => [stamp(ms(s.t)), F.sec(s.e), s.l0 === s.l1 ? s.l1 : `${s.l0} → ${s.l1}`, `${mapName(s.m)}${s.x === 'death' ? ', ngay sau khi chết' : ''}`, s.d])) : empty('Chưa có phiên nào.') }))];
}

// ------------------------------------------------------------------ is the script in the game writing?
function setup() {
  const s = m.data.playerSync, list = m.data.status.find((x) => x.name === 'Player records: list'), known = s?.known ?? 0, team = s?.team ?? 0;
  const line = (ok, title, text, action) => el('li', {}, el('span', { class: `tag ${ok ? 'ok' : 'bad'}` }, ok ? 'Xong' : 'Còn thiếu'), el('div', {}, title, text && el('p', {}, text)), action);
  const only = known > 0 && team >= (s?.loaded ?? 0);
  if (known && !only) return card({ title: 'Không có ai khớp', w: 12, body: empty('Đã có dữ liệu của người chơi, nhưng không ai khớp với thời gian và bộ lọc đang chọn. Chọn khoảng dài hơn hoặc xóa bớt bộ lọc.') });
  return card({ title: 'Vì sao chưa có số ở đây', sub: 'Roblox không cung cấp thời gian theo map. Số này do script Telemetry trong game tự ghi.', w: 12, body: el('ul', { class: 'todo' },
    line(!!list?.ok, 'Khóa API đọc được dữ liệu của game', list?.ok ? null : `Roblox trả lời: ${list?.error ?? 'chưa hỏi'}. Khóa cần quyền đọc data store và ordered data store của game chính.`),
    line(known > 0, 'Script Telemetry đã ghi được người chơi', known ? `${F.int(known)} người, lần cuối ${stamp(ms(s.newest))}.` : 'Dán script vào ServerScriptService của game chính (không phải Dev Server) và publish. Sau đó vào game chính bằng Roblox, không phải Studio, chơi vài phút rồi thoát. Số hiện ra ở lượt đồng bộ kế tiếp.', !known && el('a', { href: `${REPO}#4-đưa-script-vào-game-chính` }, 'Cách làm')),
    line(known > team, 'Có người chơi ngoài đội phát triển', known > team ? null : only ? 'Hiện mới chỉ có đội phát triển chơi, và họ được ẩn để không làm lệch số.' : 'Game chưa phát hành nên chưa có ai là bình thường.', only && el('button', { class: 'btn', onclick: () => { m.team = true; m.preset(m.range === 'custom' ? '30' : m.range); render(); } }, 'Xem số của đội'))) });
}

// ------------------------------------------------------------------ frame
const GAME_PAGES = { map: ['map', 'level', 'fresh', 'pay', 'alive'], 'nguoi-choi': ['map', 'level', 'fresh', 'pay', 'alive'], 'kinh-te': ['level', 'fresh', 'pay', 'alive'] };
let content, chips, buttons = [], closeMenu = null;
addEventListener('pointerdown', (e) => { if (closeMenu && !e.target.closest?.('.menu')) closeMenu(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu?.(); });

// a button with a list of boxes to tick; stays open while several are chosen
function menu(name, set, options, nothing = 'Chưa có dữ liệu để lọc.') {
  const label = () => { const on = options().filter(([k]) => set.has(k)); return on.length === 0 ? name : on.length === 1 ? `${name}: ${on[0][1]}` : `${name}: ${on.length} mục`; };
  const button = el('button', { class: 'pick', 'aria-haspopup': 'true', 'aria-expanded': 'false' }), box = el('div', { class: 'menu' }, button);
  const sync = () => { button.textContent = label(); button.classList.toggle('on', set.size > 0); };
  const changed = () => { m.changed(); refresh(); };
  button.addEventListener('click', () => {
    if (box.querySelector('.panel')) return closeMenu();
    closeMenu?.(); let find = '';
    const rows = el('div', { class: 'rows' }), all = options();
    const draw = () => rows.replaceChildren(...all.filter(([, t]) => t.toLowerCase().includes(find)).map(([k, t]) => el('label', {}, el('input', { type: 'checkbox', checked: set.has(k), onchange: (e) => { if (e.target.checked) set.add(k); else set.delete(k); changed(); } }), t)));
    draw();
    box.append(el('div', { class: 'panel', role: 'group', 'aria-label': name }, all.length > 8 && el('input', { type: 'search', placeholder: 'Tìm', 'aria-label': `Tìm trong ${name}`, oninput: (e) => { find = e.target.value.toLowerCase(); draw(); } }), all.length ? rows : el('p', { class: 'empty' }, nothing),
      all.length > 0 && el('div', { class: 'ends' }, el('button', { class: 'text', onclick: () => { for (const [k, t] of all) if (t.toLowerCase().includes(find)) set.add(k); draw(); changed(); } }, 'Chọn hết'), el('button', { class: 'text', onclick: () => { set.clear(); draw(); changed(); } }, 'Bỏ chọn'))));
    const panel = box.lastChild, over = panel.getBoundingClientRect().right - innerWidth + 12; if (over > 0) panel.style.left = `${-over}px`;
    button.setAttribute('aria-expanded', 'true');
    closeMenu = () => { panel.remove(); button.setAttribute('aria-expanded', 'false'); closeMenu = null; };
  });
  sync(); buttons.push(sync);
  return box;
}
const chosen = () => { // every set that works on this page: [name, set, options]
  const fields = GAME_PAGES[page], week = ['Ngày trong tuần', m.week, () => WEEK.map((t, i) => [i, t])];
  if (!fields) return [week, ...Object.entries(DIMS).map(([d, name]) => [name, m.seg[d], () => m.options(d)])];
  return [week, ...(m.data.records ? fields.map((f) => [GAME[f], m.game[f], () => m.choices(f)]) : [])];
};
function drawChips() {
  const on = chosen().flatMap(([name, set, options]) => [...set].map((k) => [set, k, `${name}: ${options().find(([x]) => x === k)?.[1] ?? k}`]));
  const hint = m.active.length > 1 ? (m.why === 'split' ? m.from < m.data.cube.from && `Nhiều bộ lọc cùng lúc chỉ có số từ ${date(m.data.cube.from, { day: 'numeric', month: 'numeric', year: 'numeric' })}.` : noSplit()) : null;
  chips.replaceChildren(...on.map(([set, k, text]) => el('button', { class: 'chip', 'aria-label': `Bỏ ${text}`, onclick: () => { set.delete(k); m.changed(); refresh(); } }, text, el('span', { 'aria-hidden': 'true' }, '×'))), ...(on.length ? [el('button', { class: 'text', onclick: () => { m.clear(); refresh(); } }, 'Xóa hết bộ lọc')] : []), ...(hint ? [el('p', {}, hint)] : []));
}
function filters() {
  buttons = []; closeMenu = null;
  const set = (f) => () => { f(); render(); }, iso = (t) => new Date(t).toISOString().slice(0, 10);
  const custom = () => { const a = from.valueAsNumber, b = to.valueAsNumber; if (a && b) { m.custom(a, b); render(); } }, from = el('input', { type: 'date', 'aria-label': 'Từ ngày', value: iso(m.from), onchange: custom }), to = el('input', { type: 'date', 'aria-label': 'Đến ngày', value: iso(m.to), onchange: custom });
  chips = el('div', { class: 'chips' });
  const [week, ...rest] = chosen();
  return el('div', { class: 'filters' },
    el('div', { class: 'row' }, el('div', { class: 'seg', role: 'group', 'aria-label': 'Khoảng thời gian' }, [['1', '1 ngày'], ['7', '7 ngày'], ['30', '30 ngày'], ['90', '90 ngày'], ['all', 'Tất cả']].map(([k, name]) => el('button', { 'aria-pressed': String(m.range === k), onclick: set(() => m.preset(k)) }, name))), from, to, menu(...week),
      el('select', { 'aria-label': 'Múi giờ', onchange: (e) => { m.tz = e.target.value; render(); } }, [['local', 'Giờ máy này'], ['utc', 'Giờ UTC']].map(([k, name]) => el('option', { value: k, selected: m.tz === k }, name)))),
    el('div', { class: 'row' }, rest.map((x) => menu(...x)), m.data.records?.some((p) => p.ad) && el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: m.team, onchange: (e) => { m.team = e.target.checked; m.changed(); refresh(); } }), 'Tính cả đội phát triển')), chips);
}
function refresh() { hideTip(); content.replaceChildren(...pages[page][1]().filter(Boolean)); if (page !== 'nguon') { buttons.forEach((f) => f()); drawChips(); } }
function render() {
  const title = pages[page][0], y = scrollY, scope = GAME_PAGES[page] ? 'game' : 'roblox';
  m.show(scope);
  content = el('div');
  app.replaceChildren(el('div', { class: 'frame' },
    el('nav', { class: 'side', 'aria-label': 'Các trang' }, el('div', { class: 'brand' }, 'Eldoria RPG', el('small', {}, 'Số liệu game')), Object.entries(pages).map(([k, [name]]) => el('a', { href: `#${k}`, 'aria-current': k === page ? 'page' : null }, name)), el('div', { class: 'foot' }, `Đồng bộ ${stamp(m.data.generatedAt)}`, el('button', { onclick: theme }, 'Đổi sáng / tối'), el('button', { onclick: async () => { await forget(); location.reload(); } }, m.data.demo ? 'Thoát xem thử' : 'Khóa lại'))),
    el('main', {}, m.data.demo && el('div', { class: 'demo' }, el('span', {}, el('b', {}, 'Dữ liệu mẫu. '), 'Mọi con số và tên người chơi ở đây đều được bịa ra để xem thử giao diện, không phải số của game.'), el('button', { class: 'btn', onclick: () => location.reload() }, 'Thoát xem thử')), lead(title, INTRO[page]), page !== 'nguon' && filters(), content)));
  refresh(); document.title = `${title} · Eldoria`; scrollTo(0, y);
}
function theme() { const dark = getComputedStyle(document.documentElement).colorScheme === 'dark'; document.documentElement.dataset.theme = dark ? 'light' : 'dark'; try { localStorage.theme = document.documentElement.dataset.theme; } catch { /* private window */ } }
addEventListener('hashchange', () => { if (!m) return; const k = location.hash.slice(1); if (pages[k]) { if (k !== page || k !== 'nguoi-choi') person = null; page = k; render(); scrollTo(0, 0); } });
function start(data) { m = new Model(data); const k = location.hash.slice(1); if (pages[k]) page = k; render(); }

// ------------------------------------------------------------------ door
const PROBLEMS = {
  'no-key': 'Chưa có ROBLOX_API_KEY trong Secrets của kho.', 'no-passphrase': 'Chưa có DASH_PASSPHRASE trong Secrets của kho.',
  'short-passphrase': 'DASH_PASSPHRASE ngắn hơn 16 ký tự. Đặt lại mật khẩu dài hơn.',
  'bad-key': 'Roblox không nhận khóa ROBLOX_API_KEY. Khóa bị chép thiếu, đã tắt hoặc hết hạn.',
  'key-not-allowed': 'Khóa đúng nhưng không được xem số liệu của game này. Cần quyền universe.analytics:read cho game chính, và tài khoản tạo khóa phải có quyền xem số liệu trong nhóm.',
};
async function boot() {
  try { if (localStorage.theme) document.documentElement.dataset.theme = localStorage.theme; } catch { /* private window */ }
  let file = null, made = null; try { const r = await fetch('data.enc', { cache: 'no-cache' }); if (r.ok) { file = await r.arrayBuffer(); made = Date.parse(r.headers.get('last-modified')) || null; } } catch { /* offline */ }
  const demo = el('button', { class: 'btn', onclick: async (e) => { e.target.disabled = true; try { start(await (await fetch('demo.json')).json()); } catch { e.target.disabled = false; error.textContent = 'Không tải được dữ liệu mẫu.'; } } }, 'Xem thử với dữ liệu mẫu');
  const error = el('p', { class: 'error', role: 'alert' });
  if (!file) {
    const state = await fetch('status.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null), list = (state?.problems ?? []).map((k) => PROBLEMS[k]).filter(Boolean);
    return app.replaceChildren(el('div', { class: 'lock' }, el('h1', {}, 'Chưa nối dữ liệu của game'), list.length ? el('div', {}, el('p', {}, `Lần đồng bộ lúc ${stamp(state.at)} dừng lại vì:`), el('ul', {}, list.map((t) => el('li', {}, t)))) : el('p', {}, 'Trang đã chạy, nhưng chưa có lần đồng bộ nào xong.'), el('p', {}, el('a', { href: `${REPO}#cài-đặt` }, 'Các bước nối dữ liệu')), demo, error));
  }
  const known = await recall(); if (known) try { return start(await open(file, known)); } catch { await forget(); }
  const pass = el('input', { type: 'password', autocomplete: 'current-password', required: true, 'aria-label': 'Mật khẩu' }), keep = el('input', { type: 'checkbox' }), go = el('button', { class: 'btn main' }, 'Mở');
  app.replaceChildren(el('div', { class: 'lock' }, el('h1', {}, 'Số liệu Eldoria RPG'), el('p', {}, 'Dữ liệu được mã hóa. Nhập mật khẩu của đội để mở.'), made && el('p', {}, `Bản dữ liệu này được đăng lúc ${stamp(made)}.`), el('form', { onsubmit: async (e) => { e.preventDefault(); go.disabled = true; go.textContent = 'Đang mở…'; error.textContent = ''; try { const key = await deriveKey(pass.value, UNIVERSE), data = await open(file, key); if (keep.checked) await remember(key).catch(() => null); start(data); } catch { error.textContent = `Mật khẩu này không mở được bản dữ liệu${made ? ` đăng lúc ${stamp(made)}` : ''}. Nếu bạn vừa đổi DASH_PASSPHRASE, hãy đợi lượt đồng bộ kế tiếp xong rồi tải lại trang, hoặc thử mật khẩu trước đó.`; go.disabled = false; go.textContent = 'Mở'; pass.select(); } } }, pass, el('label', { class: 'check' }, el('input', { type: 'checkbox', onchange: (e) => { pass.type = e.target.checked ? 'text' : 'password'; } }), 'Hiện mật khẩu'), el('label', { class: 'check' }, keep, 'Nhớ trên máy này'), go, error), el('hr'), demo));
  pass.focus();
}
boot();
