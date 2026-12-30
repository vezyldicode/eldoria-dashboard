// The door (sign in, ask for an account, first setup) and the admin's page about the members.
import { PAGES, EXTRA, PRESETS, RIGHTS, NAME } from './access.js';
import * as api from './api.js';
import { el, icon, btn, lamp, item, pop, closePop, toast, empty, ago, stamp } from './ui.js';

const SAY = {
  wrong: 'Tên hoặc mật khẩu không đúng.', pending: 'Tài khoản đang chờ quản trị viên duyệt.', blocked: 'Tài khoản đã bị khóa.', slow: 'Thử sai quá nhiều lần. Đợi 15 phút rồi thử lại.', taken: 'Tên này đã có người dùng.', name: 'Tên dùng 3–24 ký tự: chữ thường không dấu, số, dấu chấm, gạch.',
  'other-device': 'Tài khoản này gắn với một máy khác. Nhờ quản trị viên cho đổi máy rồi đăng nhập lại.', 'other-device-admin': 'Đây không phải máy của quản trị viên. Nhập mã thiết lập để chuyển sang máy này.', code: 'Mã thiết lập không đúng.', full: 'Đang có quá nhiều yêu cầu chờ duyệt.', offline: 'Không tới được máy chủ. Kiểm tra mạng.', nonce: 'Trang mở quá lâu. Thử lại.', device: 'Trình duyệt này không tạo được khóa thiết bị. Tắt chế độ ẩn danh rồi thử lại.',
};
const say = (e) => SAY[e.message] ?? 'Máy chủ gặp lỗi. Thử lại sau ít phút.';
const field = (label, input, hint) => el('label', { class: 'line' }, label, input, hint && el('small', {}, hint));
const secret = (name, fresh) => el('input', { type: 'password', name, required: true, minlength: fresh ? 10 : 1, maxlength: 200, autocomplete: fresh ? 'new-password' : 'current-password' });

export function door(state, enter) {
  let mode = state === 'setup' ? 'setup' : 'login', askCode = false; const box = el('div', { class: 'door' });
  const draw = (message) => {
    const name = el('input', { name: 'username', required: true, autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', maxlength: 24 }), pass = secret('password', mode !== 'login'), again = secret('again', true), note = el('input', { name: 'note', maxlength: 200 }), code = el('input', { name: 'code', autocomplete: 'off', spellcheck: 'false' }), error = el('p', { class: 'error', role: 'alert' }), text = { login: 'Đăng nhập', register: 'Gửi yêu cầu', setup: 'Tạo tài khoản quản trị' }[mode], go = el('button', { class: 'btn main', type: 'submit' }, text), m = api.machine();
    const form = el('form', { onsubmit: async (e) => {
      e.preventDefault(); const n = name.value.trim().toLowerCase(); error.textContent = '';
      if (!NAME.test(n)) return void (error.textContent = SAY.name); if (mode !== 'login' && pass.value !== again.value) return void (error.textContent = 'Hai lần nhập mật khẩu khác nhau.');
      go.disabled = true; go.textContent = 'Đang kiểm tra';
      try { if (mode === 'login') await api.login(n, pass.value, code.value || undefined); else if (mode === 'setup') await api.setup(n, pass.value, code.value); else { await api.register(n, pass.value, note.value); mode = 'login'; return draw('Đã gửi yêu cầu. Quản trị viên duyệt xong thì bạn đăng nhập được, trên đúng máy này.'); } await enter(); }
      catch (err) { if (err.message === 'other-device-admin' && !askCode) { askCode = true; const keep = [name.value, pass.value]; draw(); const i = box.querySelectorAll('input'); i[0].value = keep[0]; i[1].value = keep[1]; box.querySelector('.error').textContent = say(err); return; } error.textContent = say(err); go.disabled = false; go.textContent = text; }
    } },
      field('Tên đăng nhập', name, mode !== 'login' && 'Chữ thường không dấu, số, dấu chấm hoặc gạch'), field('Mật khẩu', pass, mode !== 'login' && 'Ít nhất 10 ký tự'), mode !== 'login' && field('Nhập lại mật khẩu', again), mode === 'register' && field('Bạn là ai', note, 'Tên và vai trò, để quản trị viên nhận ra bạn'), (mode === 'setup' || askCode) && field('Mã thiết lập', code, 'Mã in ra khi chạy npm run setup'),
      mode !== 'login' && el('p', { class: 'device' }, icon('laptop'), el('span', {}, `Tài khoản sẽ gắn với máy này: ${[m.os, m.browser, m.screen].join(', ')}`)), go, error);
    box.replaceChildren(el('div', { class: 'gate' }, el('p', { class: 'mark-name' }, lamp('live', ''), 'Số liệu studio'), el('h1', {}, { login: 'Đăng nhập', register: 'Xin quyền vào', setup: 'Thiết lập lần đầu' }[mode]), message && el('p', { class: 'good', role: 'status' }, message), form,
      mode !== 'setup' && el('p', { class: 'swap' }, mode === 'login' ? 'Chưa có tài khoản? ' : 'Đã có tài khoản? ', el('button', { type: 'button', class: 'text', onclick: () => { mode = mode === 'login' ? 'register' : 'login'; askCode = false; draw(); } }, mode === 'login' ? 'Xin quyền vào' : 'Đăng nhập'))));
    name.focus();
  };
  draw(); return box;
}

function dialog(title, inside) { const d = el('dialog', { onclose: () => d.remove() }, el('h2', {}, title), inside); document.body.append(d); d.showModal(); return d; }
export function passwordForm(name) {
  const old = secret('old'), fresh = secret('new', true), again = secret('again', true), error = el('p', { class: 'error', role: 'alert' }), d = dialog('Đổi mật khẩu', el('form', { onsubmit: async (e) => { e.preventDefault(); if (fresh.value !== again.value) return void (error.textContent = 'Hai lần nhập mật khẩu khác nhau.'); try { await api.changePassword(name, old.value, fresh.value); d.close(); toast('Đã đổi mật khẩu, các phiên khác bị đăng xuất'); } catch (err) { error.textContent = err.message === 'wrong' ? 'Mật khẩu hiện tại không đúng.' : say(err); } } }, field('Mật khẩu hiện tại', old), field('Mật khẩu mới', fresh, 'Ít nhất 10 ký tự'), field('Nhập lại', again), error, el('div', { class: 'acts' }, el('button', { class: 'btn main', type: 'submit' }, 'Đổi mật khẩu'), btn('Hủy', () => d.close()))));
}

// ---------------------------------------------------------------- members (admin)
const STATE = { active: ['live', 'Đang dùng'], pending: ['late', 'Chờ duyệt'], blocked: ['off', 'Đã khóa'] };
const label = (r) => PAGES[r]?.name ?? EXTRA[r];
export function members({ me, games, onWait }) {
  const box = el('div', { class: 'content' }, el('p', { class: 'wait' }, 'Đang tải')); let open = null;
  const act = async (u, action, more, done) => { try { await api.changeUser(u.id, action, more); if (done) toast(done); await load(); } catch (e) { toast(say(e), true); } };
  const shared = games.filter((g) => g.source !== 'file');

  // the switches of one person; `draft` collects them until "Duyệt", for a member every click counts at once
  function rights(u, draft) {
    const now = draft ?? { preset: u.preset, rights: [...u.rights], games: [...u.games] }, holder = el('div', { class: 'rights' });
    const send = () => { if (!draft) act(u, 'rights', { preset: now.preset, rights: now.rights }); else fill(); }, sendGames = () => { if (!draft) act(u, 'games', { games: now.games }); else fill(); };
    const same = (a, b) => a.length === b.length && a.every((r) => b.includes(r));
    const toggle = (on, text, f) => el('label', { class: 'switch' }, el('input', { type: 'checkbox', role: 'switch', checked: on, onchange: (e) => f(e.target.checked) }), el('span', { class: 'knob' }), text);
    const fill = () => holder.replaceChildren(
      el('div', {}, el('h3', {}, 'Vai trò có sẵn'), el('div', { class: 'tabs wrap', role: 'group', 'aria-label': 'Vai trò có sẵn' }, Object.entries(PRESETS).map(([k, p]) => el('button', { type: 'button', 'aria-pressed': String(now.preset === k && same(now.rights, p.rights)), onclick: () => { now.preset = k; now.rights = [...p.rights]; send(); } }, p.name)))),
      el('div', {}, el('h3', {}, 'Được xem'), el('div', { class: 'switches' }, RIGHTS.map((r) => toggle(now.rights.includes(r), label(r), (on) => { now.rights = on ? [...now.rights, r] : now.rights.filter((y) => y !== r); send(); })))),
      el('div', {}, el('h3', {}, 'Game'), el('div', { class: 'switches' }, toggle(now.games.includes('*'), 'Mọi game, cả sau này', (on) => { now.games = on ? ['*'] : []; sendGames(); }), !now.games.includes('*') && shared.map((g) => toggle(now.games.includes(g.id), g.name, (on) => { now.games = on ? [...now.games, g.id] : now.games.filter((y) => y !== g.id); sendGames(); })))));
    fill(); return holder;
  }
  const where = (u) => [u.machine.os, u.machine.browser, u.machine.screen, u.machine.gpu].filter(Boolean).join(', ') || 'Chưa gắn máy';
  function sure(text, f) { let armed = false; const b = btn(text, () => { if (armed) return f(); armed = true; b.textContent = `Bấm lần nữa để ${text.toLowerCase()}`; setTimeout(() => { armed = false; b.textContent = text; }, 4000); }, { kind: 'danger' }); return b; }

  async function load() {
    let r; try { r = await api.users(); } catch (e) { return box.replaceChildren(empty(say(e))); }
    const waiting = r.users.filter((u) => u.status === 'pending'), rest = r.users.filter((u) => u.status !== 'pending'); onWait(waiting.length);
    box.replaceChildren(
      ...[waiting.length > 0 && el('section', { class: 'card w12 main' }, el('header', {}, el('div', {}, el('h2', {}, `Chờ duyệt (${waiting.length})`), el('p', { class: 'sub' }, 'Chọn vai trò, chỉnh từng phần nếu cần, rồi duyệt'))), waiting.map((u) => { const draft = { preset: 'xem', rights: [...PRESETS.xem.rights], games: shared.map((g) => g.id) }; return el('div', { class: 'member open' }, el('div', { class: 'head' }, lamp('late', 'Chờ duyệt'), el('div', { class: 'grow' }, el('b', {}, u.name), el('small', {}, u.note || 'Không ghi gì thêm'), el('small', {}, `${where(u)}, gửi ${ago(u.created)}`)), btn('Duyệt', () => act(u, 'approve', draft, `Đã duyệt ${u.name}`), { kind: 'main', i: 'check' }), sure('Từ chối', () => act(u, 'delete', {}, `Đã xóa yêu cầu của ${u.name}`))), rights(u, draft)); })),
      el('section', { class: 'card w12' }, el('header', {}, el('div', {}, el('h2', {}, 'Thành viên'), el('p', { class: 'sub' }, 'Thay đổi có tác dụng ngay ở lần bấm tiếp theo của người đó'))), rest.map((u) => { const on = open === u.id; return el('div', { class: `member${on ? ' open' : ''}` },
        el('div', { class: 'head' }, lamp(...STATE[u.status]), el('div', { class: 'grow' }, el('b', {}, u.name), el('small', {}, u.admin ? 'Quản trị, xem và chỉnh mọi thứ' : `${PRESETS[u.preset]?.name ?? 'Quyền riêng'}, ${u.rights.length} phần`), el('small', {}, u.bound ? where(u) : 'Đang chờ gắn máy mới ở lần đăng nhập tới')), el('span', { class: 'mono' }, ago(u.seen)), !u.admin && el('button', { type: 'button', class: 'btn', 'aria-expanded': String(on), onclick: () => { open = on ? null : u.id; load(); } }, on ? 'Đóng' : 'Chỉnh quyền')),
        on && el('div', {}, rights(u), el('div', { class: 'acts' }, sure('Cho đổi máy', () => act(u, 'device', {}, `${u.name} đăng nhập ở máy mới là gắn với máy đó`)), u.status === 'blocked' ? btn('Mở khóa', () => act(u, 'unblock', {}, `Đã mở khóa ${u.name}`)) : sure('Khóa', () => act(u, 'block', {}, `Đã khóa ${u.name}`)), sure('Xóa', () => act(u, 'delete', {}, `Đã xóa ${u.name}`))))); })),
      el('section', { class: 'card w12' }, el('header', {}, el('div', {}, el('h2', {}, 'Nhật ký'), el('p', { class: 'sub' }, '60 việc gần nhất, gồm cả lần thử vào từ máy lạ'))), el('ul', { class: 'log' }, r.log.map((l) => el('li', {}, el('span', { class: 'mono' }, stamp(l.at)), el('span', {}, el('b', {}, l.who), ` ${l.what[0].toLowerCase()}${l.what.slice(1)}`)))))].filter(Boolean));
  }
  load(); return box;
}
