// Words, numbers and the pieces every page is made of.
import { el, lines, columns, bars, table, SERIES } from './charts.js';
import { icon } from './icons.js';
import { DAY } from './model.js';
export { el, icon, table, SERIES };

const nf = (d) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: d }), n0 = nf(0), n1 = nf(1), n2 = nf(2);
const big = (v) => { const [k, u] = Math.abs(v) >= 1e9 ? [1e9, ' tỉ'] : Math.abs(v) >= 1e6 ? [1e6, ' tr'] : [1e3, 'k']; return v ? n1.format(v / k) + u : '0'; };
export const F = {
  int: (v) => (Math.abs(v) >= 1e6 ? big(v) : n0.format(v)), one: (v) => n1.format(v), two: (v) => n2.format(v),
  pct: (v) => `${(Math.abs(v) < .1 ? n1 : n0).format(v * 100)}%`, pct2: (v) => `${n2.format(v * 100)}%`,
  min: (v) => `${(v < 10 ? n1 : n0).format(v)} phút`, robux: (v) => `${F.int(v)} R$`, robux2: (v) => `${n2.format(v)} R$`, hours: (v) => `${F.int(v)} giờ`, fps: (v) => `${n0.format(v)} fps`,
  sec: (s) => (s < 60 ? `${n0.format(s)} giây` : s < 5400 ? `${n0.format(s / 60)} phút` : `${n1.format(s / 3600)} giờ`),
};
export const tickOf = (format) => (v, top) => (top >= 1e4 ? big(v) : format(v)); // one style for a whole axis
export const show = (v, f) => (v == null || !Number.isFinite(v) ? '–' : f(v));
export const date = (t, o = { day: '2-digit', month: '2-digit' }) => new Intl.DateTimeFormat('vi-VN', { ...o, timeZone: 'UTC' }).format(t);
export const FULL = { day: 'numeric', month: 'numeric', year: 'numeric' };
export const longDate = (t) => date(t, { weekday: 'long', ...FULL });
export const stamp = (t) => new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(t);
export function ago(t) { if (!t) return 'chưa vào'; const m = (Date.now() - t) / 60e3; return m < 2 ? 'vừa xong' : m < 60 ? `${n0.format(m)} phút trước` : m < 1440 ? `${n0.format(m / 60)} giờ trước` : `${n0.format(m / 1440)} ngày trước`; }

export const btn = (label, onclick, { i, kind = '', ...rest } = {}) => el('button', { class: `btn ${kind}`, type: 'button', onclick, ...rest }, i && icon(i), label);
export const lamp = (state, label) => el('span', { class: `lamp ${state}`, role: 'img', 'aria-label': label }); // the one small sign of this desk: is it live?
export const empty = (text) => el('p', { class: 'empty' }, text);
export const NO_ROBLOX = 'Roblox chưa có số nào cho khoảng thời gian này. Số theo ngày thường tới sau khoảng một ngày.';
export const NO_GAME = 'Chưa có dữ liệu. Phần này do script Telemetry trong game ghi lại.';

export function card({ title, sub, w = 6, body, alt, cls = '', side }) {
  const holder = el('div', { class: 'card-body' }, body); let other = false;
  const swap = alt && el('button', { class: 'icon-btn', type: 'button', title: 'Xem bảng số', 'aria-label': `Xem bảng số: ${title}`, 'aria-pressed': 'false', onclick: () => { other = !other; holder.replaceChildren(other ? alt() : body); swap.setAttribute('aria-pressed', String(other)); } }, icon('table'));
  return el('section', { class: `card w${w} ${cls}` }, el('header', {}, el('div', {}, el('h2', {}, title), sub && el('p', { class: 'sub' }, sub)), side, swap), holder);
}
// values per day. series[0] is the one that matters.
export function daily(m, { title, sub, w, series, format = F.int, refs = [], kind = 'line', days = m.days, height, cls, missing }) {
  if (series.some((s) => !s.values)) return card({ title, sub, w, cls, body: empty(missing()) });
  if (!series.some((s) => s.values.some((v) => v))) return card({ title, sub, w, cls, body: empty(NO_ROBLOX) });
  series = series.map((s, i) => ({ color: SERIES[i], ...s }));
  return card({ title, sub, w, cls, body: (kind === 'line' ? lines : columns)({ series, height, labels: days.map((d) => date(d)), full: days.map(longDate), refs, format, tick: tickOf(format) }),
    alt: () => table([{ name: 'Ngày' }, ...series.map((s) => ({ name: s.name, num: true }))], days.map((d, i) => [date(d, { day: '2-digit', month: '2-digit', year: 'numeric' }), ...series.map((s) => show(s.values[i], format))]).reverse()) });
}
export const ranking = ({ title, sub, w = 6, rows, format = F.int, note = NO_ROBLOX, cls, lead }) => card({ title, sub, w, cls, body: rows.length ? bars({ rows, format, lead }) : empty(note) });

// Four figures lead a page, the rest follows in one quiet line.
export const stat = (name, value, format, change, note) => ({ name, value, format, change, note });
export function stats(list) {
  list = list.filter(Boolean); const cell = (s) => el('div', { class: 'stat' }, el('div', { class: 'name' }, s.name), el('div', { class: 'value' }, show(s.value, s.format)), el('div', { class: 'note' }, s.change, s.change && s.note && el('br'), s.note));
  return el('div', {}, el('div', { class: 'stats' }, list.slice(0, 4).map(cell)), list.length > 4 && el('dl', { class: 'more' }, list.slice(4).map((s) => el('div', {}, el('dt', {}, s.name), el('dd', {}, show(s.value, s.format)), (s.change || s.note) && el('dd', { class: 'note' }, s.change ?? s.note)))));
}
export function change(now, old, { lowGood = false, points = false } = {}) {
  if (now == null || !old) return null;
  const d = points ? (now - old) * 100 : ((now - old) / old) * 100; if (Math.abs(d) < (points ? .05 : .5)) return el('span', {}, 'Bằng kỳ trước');
  return el('span', {}, el('b', { class: d > 0 !== lowGood ? 'up' : 'down' }, `${d > 0 ? '+' : '−'}${n1.format(Math.abs(d))}${points ? ' điểm' : '%'}`), ' so với kỳ trước');
}

// One popover at a time; closes on Escape, on a click outside, and when its owner is redrawn.
let shut = null; addEventListener('pointerdown', (e) => { if (shut && !e.target.closest?.('.pop, .has-pop')) shut(); }); addEventListener('keydown', (e) => { if (e.key === 'Escape') shut?.(true); });
export const closePop = () => shut?.();
export function pop(button, build, { end = false, cls = '' } = {}) {
  const box = el('div', { class: 'has-pop' }, button); button.setAttribute('aria-haspopup', 'true'); button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', () => {
    if (box.querySelector('.pop')) return shut?.(); shut?.();
    const p = el('div', { class: `pop ${end ? 'end' : ''} ${cls}` }, build()); box.append(p); button.setAttribute('aria-expanded', 'true');
    const r = p.getBoundingClientRect(); if (r.right > innerWidth - 12) p.style.translate = `${innerWidth - 12 - r.right}px 0`; else if (r.left < 12) p.style.translate = `${12 - r.left}px 0`;
    shut = (focus) => { p.remove(); button.setAttribute('aria-expanded', 'false'); shut = null; if (focus) button.focus(); };
  });
  return box;
}
export const item = (label, onclick, { i, on, note, danger } = {}) => el('button', { type: 'button', class: `item${on ? ' on' : ''}${danger ? ' danger' : ''}`, onclick }, i && icon(i), el('span', { class: 'grow' }, label, note && el('small', {}, note)), on && icon('check'));
export function toast(text, bad) { document.querySelector('.toast')?.remove(); const t = el('div', { class: `toast${bad ? ' bad' : ''}`, role: 'status' }, text); document.body.append(t); setTimeout(() => t.remove(), 5000); }
export const save = (bytes, name) => { const a = el('a', { href: URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3); };
export { DAY };
