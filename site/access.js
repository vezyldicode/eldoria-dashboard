// Who may see what. Used by the server (server/worker.js), which sends only the allowed parts, and by the page, which draws the menu.
// Data is cut into PARTS by what it tells. A page needs some of them; without the right to a page its parts never leave the server.
export const PAGES = {
  'tong-quan': { name: 'Tổng quan', needs: ['core'] },
  'giu-chan': { name: 'Giữ chân', needs: ['core', 'stay', 'play'] },
  'hung-thu': { name: 'Giờ chơi', needs: ['core'] },
  map: { name: 'Map và cân bằng', needs: ['core', 'play'] },
  'su-kien': { name: 'Sự kiện trong game', needs: ['core', 'play'] },
  'doanh-thu': { name: 'Doanh thu', needs: ['core', 'money', 'play', 'buys'] },
  'kinh-te': { name: 'Kinh tế trong game', needs: ['core', 'economy', 'play'] },
  'nguon-nguoi-choi': { name: 'Nguồn người chơi', needs: ['core', 'source'] },
  'nguoi-choi': { name: 'Người chơi', needs: ['core', 'play', 'people'] },
  'ky-thuat': { name: 'Kỹ thuật', needs: ['core', 'tech'] },
  nguon: { name: 'Nguồn dữ liệu', needs: ['core'] },
};
export const EXTRA = { xuat: 'Xuất Excel' };
export const RIGHTS = [...Object.keys(PAGES), ...Object.keys(EXTRA)];
export const PARTS = ['core', 'stay', 'money', 'economy', 'source', 'tech', 'play', 'buys', 'people'];

export const PRESETS = {
  'kinh-te': { name: 'Quản lý kinh tế', rights: ['tong-quan', 'doanh-thu', 'kinh-te', 'nguon', 'xuat'] },
  'can-bang': { name: 'Quản lý cân bằng game', rights: ['tong-quan', 'giu-chan', 'hung-thu', 'map', 'su-kien', 'nguon', 'xuat'] },
  'phat-trien': { name: 'Marketing', rights: ['tong-quan', 'giu-chan', 'hung-thu', 'nguon-nguoi-choi', 'nguon'] },
  'ky-thuat': { name: 'Kỹ thuật', rights: ['tong-quan', 'su-kien', 'ky-thuat', 'nguon'] },
  'cong-dong': { name: 'Chăm sóc người chơi', rights: ['tong-quan', 'hung-thu', 'nguoi-choi'] },
  xem: { name: 'Chỉ xem tổng quan', rights: ['tong-quan'] },
  'tat-ca': { name: 'Xem tất cả', rights: RIGHTS },
};
export const clean = (rights) => RIGHTS.filter((r) => rights?.includes(r));
export const partsFor = (rights) => PARTS.filter((p) => rights.some((r) => PAGES[r]?.needs.includes(p)));
export const NAME = /^[a-z0-9_.-]{3,24}$/;
export const GAME_ID = /^[a-z0-9-]{2,40}$/;
