// Everything that talks to the server, and the key of this device.
import { join } from './parts.js';
import { partsFor, PARTS } from './access.js';
const text = new TextEncoder(), hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

export async function call(path, { method = 'GET', body, raw } = {}) {
  let r; try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', cache: 'no-store', ...(raw ? { body: raw } : body && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) }); } catch { throw Object.assign(new Error('offline'), { status: 0 }); }
  if (r.headers.get('content-type')?.includes('json')) { const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status }); return j; }
  if (!r.ok) throw Object.assign(new Error('none'), { status: r.status }); return r.arrayBuffer();
}
const post = (path, body) => call(path, { method: 'POST', body });

// The password stays in this function. What leaves is its stretched form, useless for any other site.
export async function stretch(name, password) {
  const salt = await crypto.subtle.digest('SHA-256', text.encode(`studio-dashboard|${name}`)), raw = await crypto.subtle.importKey('raw', text.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 }, raw, 256));
}
const db = () => new Promise((ok, no) => { const r = indexedDB.open('studio-dashboard', 1); r.onupgradeneeded = () => r.result.createObjectStore('keys'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const act = async (mode, f) => { const d = await db(); return new Promise((ok, no) => { const r = f(d.transaction('keys', mode).objectStore('keys')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); };
// This machine: a key pair whose private half the browser never gives out. Made once, then used to sign every login.
async function device() {
  let k = await act('readonly', (s) => s.get('device'));
  if (!k) { k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']); await act('readwrite', (s) => s.put(k, 'device')); navigator.storage?.persist?.(); }
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', k.publicKey); return { key: k.privateKey, device: { kty, crv, x, y } };
}
export function machine() {
  const ua = navigator.userAgent, os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Khác', b = /(Edg|OPR|Firefox|Chrome|Version)\/(\d+)/.exec(ua);
  let gpu = ''; try { const gl = document.createElement('canvas').getContext('webgl'), i = gl.getExtension('WEBGL_debug_renderer_info'); gpu = i ? gl.getParameter(i.UNMASKED_RENDERER_WEBGL) : ''; } catch { /* not available */ }
  return { os, browser: b ? `${{ Edg: 'Edge', OPR: 'Opera', Version: 'Safari' }[b[1]] ?? b[1]} ${b[2]}` : 'Khác', screen: `${screen.width}×${screen.height}`, cores: String(navigator.hardwareConcurrency ?? ''), gpu: gpu.replace(/^ANGLE \((.*)\)$/, '$1').split(',').slice(1, 2).join(',').replace(/\(0x.*|Direct3D.*/i, '').trim(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}
export const me = () => call('me');
export const refresh = (game) => post('refresh', { game });
export const logout = () => post('logout', {});
export async function register(name, password, note) { const d = await device(); return post('register', { name, proof: await stretch(name, password), note, device: d.device, machine: machine() }); }
export async function setup(name, password, code) { const d = await device(); return post('setup', { name, proof: await stretch(name, password), code, device: d.device, machine: machine() }); }
export async function login(name, password, code) {
  const d = await device(), proof = await stretch(name, password), { nonce } = await post('nonce', {}), sig = hex(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, d.key, text.encode(`${nonce}|${name}`)));
  return post('login', { name, proof, nonce, sig, device: d.device, machine: machine(), code });
}
export async function changePassword(name, old, fresh) { return post('password', { old: await stretch(name, old), proof: await stretch(name, fresh) }); }

const unzip = async (b) => JSON.parse(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
const zip = async (x) => new Response(new Blob([JSON.stringify(x)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
export async function loadGame(id, rights) {
  const wanted = rights ? partsFor(rights) : PARTS, got = await Promise.all(wanted.map(async (p) => { try { return await unzip(await call(`data/${id}/${p}`)); } catch (e) { if (e.status === 404 || e.status === 403) return null; throw e; } }));
  if (!got.some(Boolean)) return null;
  return { data: join(got.filter(Boolean)), parts: wanted.filter((_, i) => got[i]) };
}
export async function saveGame(id, name, parts) { for (const [p, value] of Object.entries(parts)) await call(`import/${id}/${p}`, { method: 'PUT', raw: await zip(value) }); await post('game', { action: 'save', id, name }); }
export const removeGame = (id) => post('game', { action: 'delete', id });
export const users = () => call('users');
export const changeUser = (id, action, more) => post('user', { id, action, ...more });
