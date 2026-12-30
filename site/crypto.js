// Opens data.enc in the browser. The passphrase never leaves this page.
const ITERATIONS = 600_000, DB = 'eldoria-dashboard';
const bytes = (t) => new TextEncoder().encode(t);

export const tidy = (text) => text.normalize('NFC').trim(); // as in sync/crypto.mjs
export async function deriveKey(pass, universe) {
  const raw = await crypto.subtle.importKey('raw', bytes(tidy(pass)), 'PBKDF2', false, ['deriveKey']);
  const salt = await crypto.subtle.digest('SHA-256', bytes(`eldoria-dashboard|${universe}`));
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, raw, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}
export async function open(buffer, key) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buffer.slice(0, 12) }, key, buffer.slice(12));
  return JSON.parse(await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}
// "Remember this device" keeps the key itself, marked as not exportable, never the passphrase.
const db = () => new Promise((ok, no) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('keys'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const act = async (mode, f) => { const d = await db(); return new Promise((ok, no) => { const r = f(d.transaction('keys', mode).objectStore('keys')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); };
export const remember = (key) => act('readwrite', (s) => s.put(key, 'key'));
export const recall = () => act('readonly', (s) => s.get('key')).catch(() => null);
export const forget = () => act('readwrite', (s) => s.delete('key')).catch(() => null);
