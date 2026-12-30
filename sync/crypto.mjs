// AES-256-GCM with a key from the passphrase (PBKDF2-SHA256). The browser does the same in site/crypto.js.
import { webcrypto as c } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

export const ITERATIONS = 600_000;
// A salt only has to differ between projects. Fixed, so a browser may keep its (non-extractable) key from one refresh to the next.
const salt = (universe) => c.subtle.digest('SHA-256', new TextEncoder().encode(`eldoria-dashboard|${universe}`));

// A pasted space or line break, and the two ways to store a Vietnamese accent, must not decide about right or wrong (same in site/crypto.js).
export const tidy = (text) => (text ?? '').normalize('NFC').trim();

export function checkPassphrase(text) {
  if (tidy(text).length < 16) throw new Error('DASH_PASSPHRASE must have at least 16 characters: the encrypted file is public, so a short one could be guessed.');
}
async function key(pass, universe) {
  const raw = await c.subtle.importKey('raw', new TextEncoder().encode(tidy(pass)), 'PBKDF2', false, ['deriveKey']);
  return c.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: await salt(universe), iterations: ITERATIONS }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function encrypt(data, pass, universe) {
  checkPassphrase(pass);
  const iv = c.getRandomValues(new Uint8Array(12));
  const body = await c.subtle.encrypt({ name: 'AES-GCM', iv }, await key(pass, universe), gzipSync(JSON.stringify(data)));
  return Buffer.concat([iv, Buffer.from(body)]);
}
export async function decrypt(file, pass, universe) {
  const body = await c.subtle.decrypt({ name: 'AES-GCM', iv: file.subarray(0, 12) }, await key(pass, universe), file.subarray(12));
  return JSON.parse(gunzipSync(Buffer.from(body)).toString('utf8'));
}
