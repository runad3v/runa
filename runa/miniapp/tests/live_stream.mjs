// Живая проверка «живого разговора» через НАСТОЯЩИЙ сервер (с его задержкой 0–8 с) в реальном времени: node tests/live_stream.mjs [адрес]
// Два одноразовых клиента, в конце их очереди стираются с сервера.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = (process.argv[2] || 'https://lowvisibility.net') + '/q';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-live-'));
fs.copyFileSync(path.join(app, 'runa-crypto.js'), path.join(tmp, 'c.mjs'));
const prims = await import(pathToFileURL(path.join(tmp, 'c.mjs')).href);
const { x25519, ml_kem768, chacha20poly1305, hkdf, hmac, sha256, randomBytes } = prims;
const core = await import(pathToFileURL(path.join(app, 'js', 'chat-core.js')).href);
const { createChat, createNet, parseInvite, b64, unb64, memBlobs, FILE_CHUNK } = core;
const html = fs.readFileSync(path.join(app, 'app.html'), 'utf8');
const mod = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const rtCode = mod.slice(mod.indexOf('const __RT = (() => {'), mod.indexOf('const { Session, RatchetError, FP_LEN } = __RT;'));
const { Session } = new Function('x25519', 'ml_kem768', 'chacha20poly1305', 'hkdf', 'hmac', 'sha256', 'randomBytes', rtCode + '\nreturn __RT;')(x25519, ml_kem768, chacha20poly1305, hkdf, hmac, sha256, randomBytes);
const tagCode = mod.slice(mod.indexOf('const HS_AUTH_INFO'), mod.indexOf('function newInitiator('));
const te = new TextEncoder(), td = new TextDecoder(), cat = (...a) => { let n = 0; for (const x of a) n += x.length; const o = new Uint8Array(n); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const hsTag = new Function('te', 'hkdf', 'hmac', 'sha256', 'x25519', 'cat', 'FP_LEN', tagCode + '\nreturn hsTag;')(te, hkdf, hmac, sha256, x25519, cat, 8);
let fails = 0;
const ok = (n, c, x = '') => { console.log((c ? '  ok   ' : '  FAIL ') + n + (x ? ' — ' + x : '')); if (!c) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client(name, net) {
  const xPriv = x25519.utils.randomPrivateKey(), xPub = x25519.getPublicKey(xPriv), { publicKey: kemEk, secretKey: kemDk } = ml_kem768.keygen();
  const id = { xPriv, xPub, kemDk, kemEk, bundle: cat(xPub, kemEk) };
  const disk = new Map(), people = [];
  const store = { load: (k, d) => disk.has(k) ? JSON.parse(disk.get(k)) : d, save: (k, v) => { disk.set(k, JSON.stringify(v)); return true; }, remove: k => disk.delete(k) };
  const contacts = { find: b => people.find(p => p.bundle === b), add: (nm, bundle, mail) => { const c = contacts.find(bundle); if (c) { if (mail) c.mail = mail; } else people.push({ name: nm, bundle, mail }); }, remove: () => {} };
  const chat = createChat({ prims, Session, hsTag, identity: () => id, store, net: net || createNet(base), contacts, blobs: memBlobs() });   // как в браузере: шум, живой разговор, отчёты по-боевому
  return { name, chat, contacts, b: b64(id.bundle) };
}
const writes = [];
const wnet = createNet(base, async (u, o) => { if (u.endsWith('/sendb')) writes.push(new Uint8Array(o.body)); return fetch(u, o); });
const A = client('аня', wnet), B = client('боря');
const add = (c, name, other) => { const inv = parseInvite(unb64(other.chat.myCode())); c.contacts.add(name, b64(inv.bundle), inv.mail); };
const beat = async n => { for (let i = 0; i < n; i++) { await Promise.all([A.chat.tick(), B.chat.tick()]); await sleep(3000); } };
const hist = (c, p) => c.chat.history(c.chat.chatId(p.b));
try {
  await A.chat.enable(); await B.chat.enable();
  add(A, 'боря', B); add(B, 'аня', A);
  await A.chat.startChat(B.b);
  await A.chat.sendText(B.b, 'привет с живого сервера');
  for (let i = 0; i < 25 && !(A.chat.live(B.b) && B.chat.live(A.b)); i++) await beat(1);
  ok('живой разговор включился через настоящий сервер', A.chat.live(B.b) && B.chat.live(A.b));
  const tw = () => [A.chat.state.ch[B.b].tx.w, (A.chat.state.ch[B.b].txb || {}).w];
  const perTick = () => writes.map(b => { const ws = tw(); let n = 0; for (let i = 0; i < b.length; i += 4139) if (ws.includes(td.decode(b.subarray(i, i + 43)))) n++; return n; });
  writes.length = 0; await beat(4);
  const idle = perTick();
  writes.length = 0;
  await A.chat.sendText(B.b, 'второе, внутри потока');
  const doc = randomBytes(FILE_CHUNK * 6 + 100);
  await A.chat.sendFile(B.b, { bytes: doc, kd: 'file', nm: 'проба.bin' });
  await beat(8);
  const busy = perTick();
  ok('молчим и пишем — одинаково по 5 записей за такт', [...idle, ...busy].every(n => n === 5), idle.join() + ' | ' + busy.join());
  const got = hist(B, A).filter(x => !x.me);
  ok('оба сообщения дошли', got.some(x => x.x === 'привет с живого сервера') && got.some(x => x.x === 'второе, внутри потока'));
  const f = got.find(x => x.f);
  ok('файл собрался', !!f && f.f.ok === 1);
  const st = (hist(A, B).find(x => x.x === 'второе, внутри потока') || {}).st;
  ok('галочка пришла внутри потока', ['delivered', 'read'].includes(st), st);
  ok('нет «не расшифровалось»', !A.chat.state.ch[B.b].bad && !B.chat.state.ch[A.b].bad);
} finally {
  for (const c of [A, B]) { try { await c.chat.wipeRemote(); } catch (e) { console.log('  очистка: ' + e.message); } }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
console.log(fails ? 'ЕСТЬ ПРОБЛЕМЫ ✗ (' + fails + ')' : 'ВСЁ ВЕРНО ✓');
process.exit(fails ? 1 : 0);
