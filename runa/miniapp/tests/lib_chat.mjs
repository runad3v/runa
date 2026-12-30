// Общий стенд для проверок ядра: клиенты с настоящей криптографией ↔ настоящий почтовый сервер на Python.
// Нужны сборка (runa-crypto.js) и Python: переменная RUNA_PY или python3.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) globalThis.crypto = webcrypto;

export const here = path.dirname(fileURLToPath(import.meta.url));
export const tmpdir = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-lib-'));
fs.copyFileSync(path.join(here, '..', 'runa-crypto.js'), path.join(tmpdir, 'c.mjs'));
export const prims = await import(pathToFileURL(path.join(tmpdir, 'c.mjs')).href);
const { x25519, ml_kem768, chacha20poly1305, hkdf, hmac, sha256, randomBytes } = prims;
export const core = await import(pathToFileURL(path.join(here, '..', 'js', 'chat-core.js')).href);
const { createChat, createNet, parseInvite, b64, unb64, memBlobs } = core;

// рэтчет и MAC — прямо из app.html: проверяется тот же код, что работает в браузере
export const html = fs.readFileSync(path.join(here, '..', 'app.html'), 'utf8');
export const mod = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const rtCode = mod.slice(mod.indexOf('const __RT = (() => {'), mod.indexOf('const { Session, RatchetError, FP_LEN } = __RT;'));
export const { Session } = new Function('x25519', 'ml_kem768', 'chacha20poly1305', 'hkdf', 'hmac', 'sha256', 'randomBytes', rtCode + '\nreturn __RT;')(x25519, ml_kem768, chacha20poly1305, hkdf, hmac, sha256, randomBytes);
const tagCode = mod.slice(mod.indexOf('const HS_AUTH_INFO'), mod.indexOf('function newInitiator('));
export const te = new TextEncoder(), td = new TextDecoder();
export const cat = (...a) => { let n = 0; for (const x of a) n += x.length; const o = new Uint8Array(n); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
export const hsTag = new Function('te', 'hkdf', 'hmac', 'sha256', 'x25519', 'cat', 'FP_LEN', tagCode + '\nreturn hsTag;')(te, hkdf, hmac, sha256, x25519, cat, 8);
const { makeScrypt } = await import(pathToFileURL(path.join(here, '..', 'js', 'kdf.js')).href);
export const scrypt = makeScrypt(prims.scryptAsync);

export const state = { fails: 0 };
export const ok = (n, c, x = '') => { console.log((c ? '  ok   ' : '  FAIL ') + n + (x ? ' — ' + x : '')); if (!c) state.fails++; };
export const section = t => console.log('\n=== ' + t + ' ===');

const py = process.env.RUNA_PY || 'python3', procs = [];
export async function startServer(env = {}) {
  const port = 20000 + Math.floor(Math.random() * 9000);
  const p = spawn(py, [path.join(here, '..', '..', 'relay', 'mailbox', 'mailbox_server.py')], { env: { ...process.env, RUNA_MAILBOX_LIMIT_SCALE: '1000', RUNA_MAILBOX_TOR_LIST: '0', RUNA_MAILBOX_PORT: String(port), RUNA_MAILBOX_DB: path.join(tmpdir, port + '.db'), ...env }, stdio: 'ignore' });
  procs.push(p);
  const base = `http://127.0.0.1:${port}/q`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(base + '/health')).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
  return base;
}
// клиент: хранилище — настоящий JSON, как localStorage
export const clock = { shift: 0 };
export function client(name, base, net0, c0 = {}) {
  const xPriv = x25519.utils.randomPrivateKey(), xPub = x25519.getPublicKey(xPriv), { publicKey: kemEk, secretKey: kemDk } = ml_kem768.keygen();
  const id = { xPriv, xPub, kemDk, kemEk, bundle: cat(xPub, kemEk) };
  const disk = new Map(), people = [], events = [];
  const store = c0.store || { load: (k, d) => disk.has(k) ? JSON.parse(disk.get(k)) : d, save: (k, v) => { disk.set(k, JSON.stringify(v)); return true; }, remove: k => disk.delete(k) };
  const contacts = { find: b => people.find(p => p.bundle === b), add: (nm, bundle, mail) => { const c = contacts.find(bundle); if (c) { if (mail) c.mail = mail; } else people.push({ name: nm, bundle, mail }); },
    remove: b => { const i = people.findIndex(p => p.bundle === b); if (i >= 0) people.splice(i, 1); } };
  const net = net0 || createNet(base), files = memBlobs();
  const make = () => createChat(Object.assign({ prims, Session, hsTag, identity: () => id, store, net, contacts, invLogN: 10, scrypt, coverP: 0, pollBatch: 0, sideEvery: 2, hushMs: 0, laneSpeed: 40, blobs: files, receiptP: 1, now: () => Date.now() + (clock.shift || 0), emit: (e, a) => events.push([e, a]) }, c0.deps || {}));
  return { name, id, disk, people, events, contacts, net, files, chat: make(), restart() { this.chat = make(); this.chat.load(); }, b: b64(id.bundle) };
}
export async function run(cs, n = 4) { for (let i = 0; i < n; i++) for (const c of cs) { await c.chat.tick(); await c.chat.flushAll(true); } }
// дорожки Tor живут по своим часам, а не по тактам: ждём события, но не дольше предела
export async function until(cs, f, ms = 15000) { const end = Date.now() + ms; while (!f() && Date.now() < end) await run(cs, 1); return !!f(); }
export const add = (c, name, other) => { const inv = parseInvite(unb64(other.chat.myCode())); c.contacts.add(name, b64(inv.bundle), inv.mail); };
export const hist = (c, peer) => c.chat.history(c.chat.chatId(peer.b));
export const texts = (c, peer) => hist(c, peer).filter(x => !x.me).map(x => x.x);
export async function pair(a, b) {                            // готовый чат a ↔ b
  if (!a.chat.state.enabled) await a.chat.enable(); if (!b.chat.state.enabled) await b.chat.enable();
  add(a, b.name, b); add(b, a.name, a);
  await a.chat.startChat(b.b); await run([a, b, a, b], 2);
}
export async function finish() {
  for (const p of procs) p.kill();
  await new Promise(r => setTimeout(r, 150));
  try { fs.rmSync(tmpdir, { recursive: true, force: true }); } catch {}
  console.log('\n' + (state.fails ? 'ЕСТЬ ПРОБЛЕМЫ ✗ (' + state.fails + ')' : 'ВСЁ ВЕРНО ✓'));
  process.exit(state.fails ? 1 : 0);
}
