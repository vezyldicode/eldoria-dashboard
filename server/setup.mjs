// One command for the owner: npm run setup
// It signs in to Cloudflare and GitHub (both ask in the browser), creates the database and the store, makes the secret keys, puts the page
// online, tells GitHub where it is, and starts the first sync. Safe to run again: what exists is used, secrets are only made once.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const REPO = 'vezyldicode/eldoria-dashboard', FILE = new URL('../wrangler.jsonc', import.meta.url), root = new URL('..', import.meta.url);
const windows = process.platform === 'win32';
function run(cmd, args, { input, show = false, may = false } = {}) {
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', input, shell: windows && cmd === 'npx', stdio: show ? 'inherit' : [input === undefined ? 'inherit' : 'pipe', 'pipe', 'pipe'] });
  if (r.status !== 0 && !may) { console.error(`\nDừng lại ở: ${cmd} ${args.slice(0, 4).join(' ')}\n${r.stdout ?? ''}${r.stderr ?? ''}`); process.exit(1); }
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}
const wrangler = (...a) => run('npx', ['wrangler', ...a]), step = (t) => console.log(`\n• ${t}`);

step('Kiểm tra đăng nhập Cloudflare');
if (/not authenticated/i.test(run('npx', ['wrangler', 'whoami'], { may: true }).out)) { console.log('  Trình duyệt sẽ mở ra. Đăng nhập (hoặc tạo tài khoản miễn phí) rồi bấm Allow.'); run('npx', ['wrangler', 'login'], { show: true }); }
step('Kiểm tra đăng nhập GitHub'); if (!run('gh', ['auth', 'status'], { may: true }).ok) run('gh', ['auth', 'login'], { show: true });

let config = readFileSync(FILE, 'utf8');
if (/"database_id": "pending"/.test(config)) { step('Tạo cơ sở dữ liệu tài khoản'); const made = run('npx', ['wrangler', 'd1', 'create', 'studio-dashboard', '--update-config=false'], { may: true }); const id = /[0-9a-f]{8}-[0-9a-f-]{27}/.exec(made.ok ? made.out : wrangler('d1', 'info', 'studio-dashboard').out)?.[0]; if (!id) { console.error(made.out); process.exit(1); } config = config.replace('"database_id": "pending"', `"database_id": "${id}"`); writeFileSync(FILE, config); }
if (/"binding": "DATA", "id": "pending"/.test(config)) { step('Tạo kho số liệu'); const made = run('npx', ['wrangler', 'kv', 'namespace', 'create', 'studio-dashboard-data', '--update-config=false'], { may: true }); let id = made.ok && /[0-9a-f]{32}/.exec(made.out)?.[0]; if (!id) { const list = wrangler('kv', 'namespace', 'list').out; id = JSON.parse(list.slice(list.indexOf('['), list.lastIndexOf(']') + 1)).find((n) => n.title.endsWith('studio-dashboard-data'))?.id; } if (!id) { console.error(made.out); process.exit(1); } config = config.replace('"binding": "DATA", "id": "pending"', `"binding": "DATA", "id": "${id}"`); writeFileSync(FILE, config); }
step('Tạo các bảng'); wrangler('d1', 'execute', 'studio-dashboard', '--remote', '--yes', '--file', 'server/schema.sql');

step('Đưa trang lên mạng (lần đầu có thể hỏi bạn chọn tên miền *.workers.dev)'); run('npx', ['wrangler', 'deploy'], { show: true });
const url = /https:\/\/[^\s]+\.workers\.dev/.exec(run('npx', ['wrangler', 'deploy']).out)?.[0]; if (!url) { console.error('Không đọc được địa chỉ trang. Chạy lại npm run setup.'); process.exit(1); }

const has = wrangler('secret', 'list').out; let code = null;
if (!has.includes('SYNC_TOKEN')) {
  step('Tạo khóa bí mật'); const token = randomBytes(32).toString('hex'); code = randomBytes(9).toString('base64url');
  run('npx', ['wrangler', 'secret', 'bulk'], { input: JSON.stringify({ PEPPER: randomBytes(32).toString('hex'), SYNC_TOKEN: token, SETUP_CODE: code }) });
  run('gh', ['secret', 'set', 'SYNC_TOKEN', '-R', REPO], { input: token });
}
step('Báo địa chỉ mới cho GitHub và chạy đồng bộ lần đầu'); run('gh', ['variable', 'set', 'DASH_URL', '-R', REPO, '--body', url]); run('gh', ['workflow', 'run', 'deploy.yml', '-R', REPO, '--ref', 'main'], { may: true });

console.log(`\nXong. Mở trang này ngay để tạo tài khoản quản trị:\n\n  ${url}\n`);
console.log(code ? `  Mã thiết lập: ${code}\n\n  Cất mã này cùng chỗ với mật khẩu. Nó cần cho lần thiết lập đầu tiên, và khi bạn đổi sang máy khác.\n  Ai có mã này trước khi bạn tạo tài khoản thì chiếm được quyền quản trị, nên đừng gửi cho ai.\n` : '  Mã thiết lập cũ vẫn dùng được. Quên mã: npx wrangler secret put SETUP_CODE\n');
