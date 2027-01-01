// The shell: who is here, which game, which page, which period and filters.
import { Model, DIMS, GAME, WEEK } from './model.js';
import { PAGES, RIGHTS, PARTS } from './access.js';
import { cut } from './parts.js';
import { exportGame, importGame, template, slug } from './transfer.js';
import { hideTip } from './charts.js';
import { pagesOf } from './pages.js';
import { door, members, passwordForm } from './account.js';
import * as api from './api.js';
import { el, icon, F, DAY, btn, lamp, pop, closePop, item, toast, save, date, FULL, stamp, ago, empty } from './ui.js';

const app = document.getElementById('app'), GROUPS = [['Người chơi', ['tong-quan', 'giu-chan', 'hung-thu', 'nguoi-choi']], ['Trong game', ['map', 'kinh-te', 'su-kien']], ['Tiền và tiếp cận', ['doanh-thu', 'nguon-nguoi-choi']], ['Hệ thống', ['ky-thuat', 'nguon', 'thanh-vien']]];
const ICONS = { 'tong-quan': 'gauge', 'giu-chan': 'stay', 'hung-thu': 'clock', 'nguoi-choi': 'user', map: 'map', 'kinh-te': 'coins', 'su-kien': 'event', 'doanh-thu': 'money', 'nguon-nguoi-choi': 'source', 'ky-thuat': 'tech', nguon: 'data', 'thanh-vien': 'users' };
const GAME_PAGES = { map: ['map', 'level', 'fresh', 'pay', 'alive'], 'su-kien': ['map', 'level', 'fresh', 'pay', 'alive'], 'nguoi-choi': ['map', 'level', 'fresh', 'pay', 'alive'], 'kinh-te': ['level', 'fresh', 'pay', 'alive'] };
const LIVE = new Set(['tong-quan', 'hung-thu']); // Roblox pages whose newest days the game fills in itself
const PLAIN = new Set(['nguon', 'thanh-vien']);
const ui = { people: 'list', sums: { y: true, s: true, g: true, h: true }, person: null, event: null, currency: null, sort: ['seconds', -1], find: '', idle: false, least: { hours: '', robux: '' }, shown: 50 };
let me = null, games = [], game = null, m = null, P = {}, page = 'tong-quan', content, bar, notes = [];
const local = new Map(); // games opened from a file, only on this computer

const OWN = ['map', 'su-kien', 'kinh-te', 'nguoi-choi', 'nguon']; // a test game has only what its own script writes
const can = (p) => (p === 'thanh-vien' ? !!me?.admin : (!m?.data.gameOnly || OWN.includes(p)) && (!me?.rights || me.rights.includes(p) || (game?.source === 'file' && p in PAGES)) && (!m || PAGES[p]?.needs.some((n) => n !== 'core' && m.has(n)) || PAGES[p]?.needs.length === 1 || p === 'tong-quan'));
const x = { ui, can, go: (p) => { location.hash = p; }, open: (id) => { ui.person = id; if (page === 'nguoi-choi') { redraw(); scrollTo(0, 0); } else location.hash = 'nguoi-choi'; }, redraw: () => redraw(), get m() { return m; } };
const allowed = () => GROUPS.flatMap(([, l]) => l).filter(can);

// ---------------------------------------------------------------- games
async function choose(g) {
  closePop(); if (g) { game = g; try { localStorage.game = g.id; } catch { /* private window */ } }
  m = null; ui.person = ui.event = ui.currency = null; frame(el('p', { class: 'wait' }, 'Đang tải số liệu'));
  if (!game) return frame(welcome());
  let got = local.get(game.id); if (!got) try { got = await api.loadGame(game.id, me.rights); } catch (e) { if (e.status === 401) return location.reload(); return frame(el('div', { class: 'blank' }, el('h2', {}, 'Không tải được số liệu'), empty('Kiểm tra mạng rồi thử lại.'), btn('Thử lại', () => choose(game)))); }
  if (!got) return frame(el('div', { class: 'blank' }, el('h2', {}, `${game.name} chưa có số liệu cho bạn`), empty(me.admin ? 'Lượt đồng bộ đầu tiên chưa chạy xong.' : 'Quản trị viên chưa mở phần nào của game này cho bạn.')));
  use(got);
}
function use(got) { m = new Model(got.data); m.parts = new Set(got.parts); P = pagesOf(x); if (!can(page)) page = allowed()[0] ?? 'nguon'; render(); }
const welcome = () => el('div', { class: 'blank' }, el('h2', {}, 'Chưa có game nào'), empty(me.admin ? 'Game đầu tiên hiện ở đây sau lượt đồng bộ, hoặc khi bạn mở một file Excel.' : 'Quản trị viên chưa mở game nào cho bạn. Bạn vẫn mở được file Excel của dashboard.'), el('div', { class: 'acts' }, btn('Mở file Excel', openFile, { i: 'upload', kind: 'main' }), btn('Tải file mẫu', getTemplate, { i: 'download' })));

function openFile() {
  closePop(); const input = el('input', { type: 'file', accept: '.xlsx' });
  input.addEventListener('change', async () => {
    const f = input.files[0]; if (!f) return; if (f.size > 80e6) return toast('File lớn hơn 80 MB.', true);
    try { const { data, notes: n } = await importGame(await f.arrayBuffer()); let id = data.id; while (games.some((g) => g.id === id)) id = `${id.slice(0, 32)}-excel`; data.id = id; const g = { id, name: data.game, source: 'file', file: f.name }; local.set(id, { data, parts: PARTS }); games = [...games.filter((y) => y.id !== id), g]; notes = n; page = 'tong-quan'; await choose(g); } catch (e) { toast(e.message, true); }
  });
  input.click();
}
async function getTemplate() { closePop(); save(await template(), 'dashboard-mau.xlsx'); }
async function getExport(range) { closePop(); toast('Đang tạo file'); await new Promise((r) => setTimeout(r, 30)); const o = range ? { from: m.from, to: m.to } : {}; save(await exportGame(m.data, o), `${slug(m.data.game)}-${range ? `${date(m.from, { year: 'numeric', month: '2-digit', day: '2-digit' }).split(/\D/).reverse().join('')}-` : ''}${new Date().toISOString().slice(0, 10)}.xlsx`); toast('Đã tạo file Excel'); }
async function keep() {
  const { named, priced, ...data } = m.data; data.includePlayers = !!named; try { await api.saveGame(game.id, game.name, cut(data)); local.delete(game.id); me = await api.me(); games = [...me.games, ...games.filter((g) => local.has(g.id))]; game = games.find((g) => g.id === game.id) ?? game; toast(`Đã lưu ${game.name} cho cả đội`); render(); } catch (e) { toast(`Chưa lưu được: ${e.message}`, true); }
}
function removal(g) { let armed = false; const b = item(`Xóa ${g.name}`, () => { if (armed) { closePop(); return drop(g); } armed = true; b.querySelector('.grow').textContent = `Bấm lần nữa để xóa ${g.name}`; }, { i: 'trash', danger: true }); return b; }
async function drop(g) { if (g.source === 'file') local.delete(g.id); else await api.removeGame(g.id); games = games.filter((y) => y.id !== g.id); await choose(games[0] ?? null); }

// ---------------------------------------------------------------- a reload brings new numbers
// The server starts a short sync (only what the game itself writes). Meanwhile the old numbers stay; the new ones slip in with the same
// period and filters. A full sync that already runs is waited for as well.
let busy = null; // the game that is being synchronised
const showSync = () => { const s = document.querySelector('.side .game small'); if (s && game) s.replaceChildren(lamp(fresh(game), freshText(game)), freshText(game)); };
async function renew(g) {
  if (g?.source !== 'sync') return; const pause = (s) => new Promise((r) => setTimeout(r, s * 1000)), before = g.at;
  let state; try { ({ state } = await api.refresh(g.id)); } catch { return; } if (state !== 'started' && state !== 'running') return;
  busy = g.id; showSync();
  try {
    for (let n = 0; n < 72 && game?.id === g.id; n++) { // twelve minutes at most
      await pause(10); let now; try { now = (await api.me()).games?.find((y) => y.id === g.id); } catch { continue; } if (!now || now.at <= before) continue;
      // the store may answer with the old file for up to a minute
      for (let k = 0; k < 8 && game?.id === g.id; k++) { const got = await api.loadGame(g.id, me.rights).catch(() => null); if (got?.data.generatedAt >= now.at) { while (document.querySelector('.pop, dialog[open]')) await pause(1); if (game?.id !== g.id) return; game.at = now.at; const old = m; busy = null; m = new Model(got.data); m.parts = new Set(got.parts); if (old) m.like(old); P = pagesOf(x); if (page === 'thanh-vien') showSync(); else redraw(); return; } await pause(12); }
      return;
    }
  } finally { busy = null; showSync(); }
}

function fresh(g) { return busy === g.id ? 'late' : g.source !== 'sync' ? 'still' : Date.now() - g.at < 3 * 36e5 ? 'live' : 'late'; }
const freshText = (g) => (busy === g.id ? 'Đang lấy số mới' : g.source === 'file' ? 'Từ file, chỉ trên máy này' : g.source === 'excel' ? `Từ Excel, lưu ${ago(g.at)}` : `Đồng bộ ${ago(g.at)}`);
function switcher() {
  const b = el('button', { type: 'button', class: 'game' }, el('span', { class: 'grow' }, el('b', {}, game?.name ?? 'Chọn game'), game && el('small', {}, lamp(fresh(game), freshText(game)), freshText(game))), icon('chevron'));
  return pop(b, () => el('div', { class: 'list' }, games.map((g) => item(g.name, () => choose(g), { on: g.id === game?.id, note: freshText(g) })), el('hr'), item('Mở file Excel', openFile, { i: 'upload', note: 'Bất kỳ game nào, đúng cấu trúc' }), item('Tải file mẫu', getTemplate, { i: 'download' }), me.admin && game && game.source !== 'sync' && removal(game)));
}
function account() {
  const b = el('button', { type: 'button', class: 'me' }, el('span', { class: 'face', 'aria-hidden': 'true' }, me.name[0].toUpperCase()), el('span', { class: 'grow' }, me.name, el('small', {}, me.admin ? 'Quản trị' : 'Thành viên')), icon('chevron'));
  return pop(b, () => el('div', { class: 'list' }, item('Đổi mật khẩu', () => { closePop(); passwordForm(me.name); }, { i: 'key' }), item('Đổi sáng hoặc tối', theme, { i: 'sun' }), item('Đăng xuất', async () => { await api.logout(); location.reload(); }, { i: 'logout' })), { cls: 'up' });
}
function theme() { const dark = getComputedStyle(document.documentElement).colorScheme === 'dark'; document.documentElement.dataset.theme = dark ? 'light' : 'dark'; try { localStorage.theme = document.documentElement.dataset.theme; } catch { /* private window */ } }

// ---------------------------------------------------------------- period and filters
const PERIODS = [['1', 'Ngày mới nhất'], ['7', '7 ngày'], ['30', '30 ngày'], ['90', '90 ngày'], ['all', 'Từ đầu']];
function periodButton() {
  const label = `${date(m.from, FULL)} – ${date(m.to, FULL)}`, name = PERIODS.find(([k]) => k === m.range)?.[1] ?? 'Tùy chọn';
  return pop(el('button', { type: 'button', class: 'btn' }, icon('calendar'), el('b', {}, name), el('span', { class: 'mono' }, label), icon('down')), () => {
    const iso = (t) => new Date(t).toISOString().slice(0, 10), from = el('input', { type: 'date', value: iso(m.from) }), to = el('input', { type: 'date', value: iso(m.to) }), set = (f) => { closePop(); f(); redraw(); };
    return el('div', { class: 'list' }, PERIODS.map(([k, t]) => item(t, () => set(() => m.preset(k)), { on: m.range === k })), el('hr'), el('div', { class: 'range' }, el('label', {}, 'Từ', from), el('label', {}, 'Đến', to), btn('Áp dụng', () => { const a = from.valueAsNumber, b = to.valueAsNumber; if (a && b) set(() => m.custom(a, b)); }, { kind: 'main' })), el('hr'), item('Giờ máy này', () => set(() => { m.tz = 'local'; }), { on: m.tz === 'local' }), item('Giờ UTC', () => set(() => { m.tz = 'utc'; }), { on: m.tz === 'utc' }));
  }, { end: true });
}
const sets = () => { const f = GAME_PAGES[page], week = ['Ngày trong tuần', m.week, () => WEEK.map((t, i) => [i, t])]; return f ? [...(m.data.records ? f : f.filter((k) => k === 'map')).map((k) => [GAME[k], m.game[k], () => m.choices(k)]), week] : [...Object.entries(DIMS).map(([d, n]) => [n, m.seg[d], () => m.options(d)]), week]; };
let pane = 0;
function filterButton() {
  const n = sets().reduce((a, [, s]) => a + (s.size ? 1 : 0), 0), team = m.data.records?.some((p) => p.ad), changed = () => { m.changed(); draw(); marks(); const k = sets().reduce((c, [, v]) => c + (v.size ? 1 : 0), 0); button.classList.toggle('set', k > 0); badge.textContent = k || ''; };
  const badge = el('span', { class: 'mono' }, n || ''), button = el('button', { type: 'button', class: `btn${n ? ' set' : ''}` }, icon('filter'), 'Bộ lọc', badge);
  return pop(button, () => {
    const box = el('div', { class: 'filter' }), all = sets(); let find = ''; pane = Math.min(pane, all.length - 1);
    const show = () => {
      const [name, set, options] = all[pane], list = options(), rows = el('div', { class: 'rows' }), fill = () => rows.replaceChildren(...list.filter(([, t]) => t.toLowerCase().includes(find)).map(([k, t]) => el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: set.has(k), onchange: (e) => { if (e.target.checked) set.add(k); else set.delete(k); changed(); left(); } }), t)));
      const nav = el('div', { class: 'dims' }), left = () => nav.replaceChildren(...all.map(([t, s], i) => el('button', { type: 'button', 'aria-pressed': String(i === pane), onclick: () => { pane = i; find = ''; show(); } }, el('span', { class: 'grow' }, t), s.size > 0 && el('span', { class: 'mono' }, s.size))));
      left(); fill();
      box.replaceChildren(nav, el('div', { class: 'vals' }, list.length > 8 && el('label', { class: 'field search' }, icon('search'), el('input', { type: 'search', placeholder: 'Tìm', 'aria-label': `Tìm trong ${name}`, value: find, oninput: (e) => { find = e.target.value.toLowerCase(); fill(); } })), list.length ? rows : empty('Chưa có dữ liệu để lọc'),
        el('div', { class: 'ends' }, list.length > 0 && el('button', { type: 'button', class: 'text', onclick: () => { for (const [k, t] of list) if (t.toLowerCase().includes(find)) set.add(k); fill(); changed(); left(); } }, 'Chọn hết'), el('button', { type: 'button', class: 'text', onclick: () => { set.clear(); fill(); changed(); left(); } }, 'Bỏ chọn'))),
        ...(team ? [el('label', { class: 'check foot' }, el('input', { type: 'checkbox', checked: m.team, onchange: (e) => { m.team = e.target.checked; changed(); } }), 'Tính cả đội phát triển')] : []));
    };
    show(); return box;
  }, { end: true, cls: 'wide' });
}
function marks() {
  const on = sets().flatMap(([name, set, options]) => [...set].map((k) => [set, k, `${name}: ${options().find(([v]) => v === k)?.[1] ?? k}`])), why = m.active.length > 1 && (m.why === 'split' ? m.from < m.data.cube.from && `Nhiều bộ lọc cùng lúc chỉ có số từ ${date(m.data.cube.from, FULL)}` : null), again = () => { m.changed(); redraw(); }, tail = m.tail, late = tail.length > 0 && (m.filtered ? `Lọc theo người chơi chỉ có số đến ${date(m.last, FULL)}, các ngày sau Roblox chưa tính xong.` : `Roblox mới tính xong đến ${date(m.last, FULL)}. Từ ${date(tail[0], FULL)}, người chơi, lượt vào và giờ chơi là số game tự ghi, không gồm đội phát triển; ngày mới nhất có thể chưa trọn.`);
  bar.replaceChildren(...(on.length ? [...on.map(([set, k, t]) => el('button', { type: 'button', class: 'chip', 'aria-label': `Bỏ ${t}`, onclick: () => { set.delete(k); again(); } }, t, icon('x', 16))), el('button', { type: 'button', class: 'text', onclick: () => { m.clear(); redraw(); } }, 'Xóa hết')] : []), ...[why, late].filter(Boolean).map((t) => el('p', {}, t)));
}

// ---------------------------------------------------------------- drawing
function frame(inside, actions = []) {
  const name = page === 'thanh-vien' ? 'Thành viên' : PAGES[page]?.name ?? '', open = el('input', { type: 'checkbox', id: 'nav', class: 'nav-switch', 'aria-label': 'Mở danh sách trang' });
  app.replaceChildren(el('div', { class: 'shell' }, open,
    el('aside', { class: 'side' }, switcher(), el('nav', { 'aria-label': 'Các trang' }, GROUPS.map(([g, list]) => [g, list.filter(can)]).filter(([, l]) => l.length).map(([g, list]) => el('div', { class: 'group' }, el('h2', {}, g), list.map((k) => el('a', { href: `#${k}`, 'aria-current': k === page ? 'page' : null }, icon(ICONS[k]), el('span', { class: 'grow' }, k === 'thanh-vien' ? 'Thành viên' : PAGES[k].name), k === 'thanh-vien' && me.waiting > 0 && el('span', { class: 'mono', title: 'Đang chờ duyệt' }, me.waiting)))))), account()),
    el('main', {}, el('header', { class: 'top' }, el('label', { for: 'nav', class: 'icon-btn burger' }, icon('menu')), el('h1', {}, name), el('div', { class: 'acts' }, actions)), inside)));
  document.title = name ? `${name} · ${game?.name ?? 'Studio'}` : 'Studio';
}
function render() {
  hideTip(); closePop(); if (page === 'thanh-vien') { frame(members({ me, games, onWait: (n) => { me.waiting = n; const a = document.querySelector('nav a[href="#thanh-vien"]'); a?.querySelector('.mono')?.remove(); if (n) a?.append(el('span', { class: 'mono' }, n)); } })); return; }
  if (!m) return frame(welcome());
  m.show(GAME_PAGES[page] ? 'game' : 'roblox', LIVE.has(page)); bar = el('div', { class: 'chips' }); content = el('div', { class: 'content' });
  const mine = !me.rights || me.rights.includes('xuat') || game.source === 'file', actions = PLAIN.has(page) ? [] : [periodButton(), filterButton()];
  if (mine) actions.push(pop(el('button', { type: 'button', class: 'btn' }, icon('download'), 'Xuất'), () => el('div', { class: 'list' }, item('Kỳ đang chọn', () => getExport(true), { note: `${date(m.from, FULL)} – ${date(m.to, FULL)}` }), item('Toàn bộ lịch sử', () => getExport(false), { note: 'Mở lại được ở dashboard này' })), { end: true }));
  frame(el('div', {}, game.source === 'file' && el('div', { class: 'strip' }, el('span', { class: 'grow' }, `Đang xem ${game.file}, chỉ trên máy này. ${notes.join(' ')}`), me.admin && btn('Lưu cho cả đội', keep)), bar, content), actions);
  draw(); if (!PLAIN.has(page)) marks();
}
function draw() { hideTip(); content.replaceChildren(...P[page]().filter(Boolean)); }
function redraw() { const y = scrollY; render(); scrollTo(0, y); }
addEventListener('hashchange', () => { if (!me) return; const k = location.hash.slice(1); if (!allowed().includes(k)) return; if (k !== 'nguoi-choi' || page === 'nguoi-choi') ui.person = null; page = k; render(); scrollTo(0, 0); });

// ---------------------------------------------------------------- start
async function start() {
  try { if (localStorage.theme) document.documentElement.dataset.theme = localStorage.theme; } catch { /* private window */ }
  let r; try { r = await api.me(); } catch { return app.replaceChildren(el('div', { class: 'door' }, el('div', { class: 'blank' }, el('h2', {}, 'Không tới được máy chủ'), empty('Kiểm tra mạng rồi tải lại trang.'), btn('Tải lại', () => location.reload())))); }
  if (r.state !== 'in') return app.replaceChildren(door(r.state, start));
  me = r; games = r.games; const k = location.hash.slice(1); if (k in PAGES || k === 'thanh-vien') page = k;
  let last = null; try { last = localStorage.game; } catch { /* private window */ }
  await choose(games.find((g) => g.id === last) ?? games[0] ?? null); renew(game);
}
start();
