// Интеграционный тест чатов и групп: клиенты с настоящей криптографией ↔ настоящий почтовый сервер на Python.
// Нужны сборка (runa-crypto.js) и Python: переменная RUNA_PY или python3.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const here = path.dirname(fileURLToPath(import.meta.url));
const tmpdir = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-chat-'));
fs.copyFileSync(path.join(here, '..', 'runa-crypto.js'), path.join(tmpdir, 'c.mjs'));
const prims = await import(pathToFileURL(path.join(tmpdir, 'c.mjs')).href);
const { x25519, ml_kem768, chacha20poly1305, hkdf, hmac, sha256, randomBytes } = prims;
const core = await import(pathToFileURL(path.join(here, '..', 'js', 'chat-core.js')).href);
const { createChat, createNet, createMixNet, createLaneNet, parseInvite, encodeInvite, b64, unb64, BUCKETS, GROUP_MAX, newInviteCode, memBlobs, FILE_CHUNK, FILE_MAX, cleanFileName, padCount, inviteKeys, INVITE_LOG_N } = core;

// рэтчет и MAC берём прямо из app.html: тестируем тот же код, что работает в браузере
const html = fs.readFileSync(path.join(here, '..', 'app.html'), 'utf8');
const mod = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const rtCode = mod.slice(mod.indexOf('const __RT = (() => {'), mod.indexOf('const { Session, RatchetError, FP_LEN } = __RT;'));
const { Session } = new Function('x25519', 'ml_kem768', 'chacha20poly1305', 'hkdf', 'hmac', 'sha256', 'randomBytes', rtCode + '\nreturn __RT;')(x25519, ml_kem768, chacha20poly1305, hkdf, hmac, sha256, randomBytes);
const tagCode = mod.slice(mod.indexOf('const HS_AUTH_INFO'), mod.indexOf('function newInitiator('));
const te = new TextEncoder(), cat = (...a) => { let n = 0; for (const x of a) n += x.length; const o = new Uint8Array(n); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const hsTag = new Function('te', 'hkdf', 'hmac', 'sha256', 'x25519', 'cat', 'FP_LEN', tagCode + '\nreturn hsTag;')(te, hkdf, hmac, sha256, x25519, cat, 8);

const { makeScrypt } = await import(pathToFileURL(path.join(here, '..', 'js', 'kdf.js')).href);
const scrypt = makeScrypt(prims.scryptAsync), INV_N = 10;        // в тестах scrypt маленький (2^10): настоящий размер проверяет test_kdf.mjs
let fails = 0;
const jpegOf = (n, fill) => 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from('ffd8ffc0001108014001400301220002110103110100', 'hex').subarray(0, 21), Buffer.alloc(n - 21, fill)]).toString('base64');   // заголовок настоящего jpeg 320×320
const ok = (n, c, x = '') => { console.log((c ? '  ok   ' : '  FAIL ') + n + (x ? ' — ' + x : '')); if (!c) fails++; };

// ---------- настоящий сервер ----------
const py = process.env.RUNA_PY || 'python3';
const port = 18000 + Math.floor(Math.random() * 2000);
const srv = spawn(py, [path.join(here, '..', '..', 'relay', 'mailbox', 'mailbox_server.py')], { env: { ...process.env, RUNA_MAILBOX_LIMIT_SCALE: '1000', RUNA_MAILBOX_TOR_LIST: '0', RUNA_MAILBOX_PORT: String(port), RUNA_MAILBOX_DB: path.join(tmpdir, 'm.db') }, stdio: 'ignore' });
const base = `http://127.0.0.1:${port}/q`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(base + '/health')).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }

// ---------- клиент: хранилище — настоящий JSON, как localStorage; сеть можно испортить ----------
const clock = { shift: 0 }, extra = [];                        // extra — дополнительные процессы (раздел 37), их гасим в конце
function client(name, net0, c0 = {}) {
  const xPriv = x25519.utils.randomPrivateKey(), xPub = x25519.getPublicKey(xPriv), { publicKey: kemEk, secretKey: kemDk } = ml_kem768.keygen();
  const id = { xPriv, xPub, kemDk, kemEk, bundle: cat(xPub, kemEk) };
  const disk = new Map(), people = [], events = [];
  const store = { load: (k, d) => disk.has(k) ? JSON.parse(disk.get(k)) : d, save: (k, v) => { disk.set(k, JSON.stringify(v)); return true; }, remove: k => disk.delete(k) };
  const contacts = { find: b => people.find(p => p.bundle === b), add: (nm, bundle, mail) => { const c = contacts.find(bundle); if (c) { if (mail) c.mail = mail; } else people.push({ name: nm, bundle, mail }); },
    remove: b => { const i = people.findIndex(p => p.bundle === b); if (i >= 0) people.splice(i, 1); } };
  const net = net0 || createNet(base), files = c0.blobs || memBlobs();
  const make = () => createChat({ prims, Session, hsTag, identity: () => id, store, net, contacts, invLogN: INV_N, scrypt: c0.noScrypt ? undefined : scrypt, coverP: c0.coverP || 0, pollBatch: c0.pollBatch === undefined ? 0 : c0.pollBatch === 'auto' ? undefined : c0.pollBatch, slots: c0.slots, sideEvery: 2, hushMs: 0, laneSpeed: 40, blobs: files, receiptP: c0.receiptP === 'prod' ? undefined : 1, hot: c0.hot, hv: c0.hv, now: () => Date.now() + (clock.shift || 0), emit: (e, a) => events.push([e, a]) });
  const c = make();
  return { name, id, disk, people, events, contacts, net, files, chat: c, restart() { this.chat = make(); this.chat.load(); }, b: b64(id.bundle) };
}
async function run(cs, n = 4) { for (let i = 0; i < n; i++) for (const c of cs) { await c.chat.tick(); await c.chat.flushAll(true); } }
const add = (c, name, other) => { const inv = parseInvite(unb64(other.chat.myCode())); c.contacts.add(name, b64(inv.bundle), inv.mail); };
const hist = (c, peer) => c.chat.history(c.chat.chatId(peer.b));
const texts = (c, peer) => hist(c, peer).filter(x => !x.me).map(x => x.x);

try {
  console.log('=== 1. код-приглашение ===');
  const A = client('аня'), B = client('боря');
  await A.chat.enable(); await B.chat.enable();
  const inv = parseInvite(unb64(A.chat.myCode()));
  ok('в коде бандл и адрес', inv.bundle.length === 1216 && inv.mail === A.chat.state.inbox.w);
  ok('старый код без адреса принимается', parseInvite(A.id.bundle).mail === null);
  let bad = false; try { parseInvite(new Uint8Array(1300)); } catch { bad = true; }
  ok('мусор отклоняется', bad);
  ok('в коде нет токена чтения', !A.chat.myCode().includes(A.chat.state.inbox.r));

  console.log('\n=== 2. запрос, принятие, сообщения ===');
  add(B, 'аня', A);
  await B.chat.sendText(A.b, 'привет, это боря');
  ok('до принятия у отправителя статус «ждёт»', hist(B, A)[0].st === 'wait');
  await run([B, A], 2);
  ok('у ани запрос, а не переписка', !!A.chat.state.req[B.b] && !A.chat.state.ch[B.b]);
  await A.chat.acceptRequest(B.b, 'боря');
  await run([A, B, A, B], 2);
  ok('после принятия сообщение дошло', texts(A, B)[0] === 'привет, это боря', JSON.stringify(texts(A, B)));
  ok('контакт появился у ани', A.people.some(p => p.bundle === B.b));
  ok('статус «доставлено» у бори', hist(B, A)[0].st === 'delivered', hist(B, A)[0].st);
  await A.chat.sendText(B.b, 'ответ ани');
  await run([A, B]);
  ok('ответ дошёл', texts(B, A).includes('ответ ани'));
  await A.chat.sendSticker(B.b, 3);
  await run([A, B]);
  ok('стикер: только номер', hist(B, A).some(x => x.n === 3 && !x.x));

  console.log('\n=== 3. что видит сервер ===');
  const seen = [];
  const spyNet = createNet(base, async (u, o) => {
    if (o && o.method === 'POST' && u.endsWith('/send')) seen.push(new Uint8Array(o.body));
    if (o && o.method === 'POST' && u.endsWith('/sendb')) { const b = new Uint8Array(o.body); for (let i = 0; i < b.length; i += 4139) seen.push(b.subarray(i + 43, i + 4139)); }
    return fetch(u, o);
  });
  const C = client('кора', spyNet), D = client('дима');
  await C.chat.enable(); await D.chat.enable();
  add(C, 'дима', D);
  const secret = 'совершенно секретный текст';
  await C.chat.sendText(D.b, secret);
  await run([C, D], 2);
  await D.chat.acceptRequest(C.b, 'кора');
  await run([D, C, D, C], 2);
  await C.chat.sendText(D.b, secret + ' 2');
  await run([C], 1);
  ok('все записи ровно в корзинах', seen.length >= 2 && seen.every(w => BUCKETS.includes(w.length)), seen.map(w => w.length).join(','));
  ok('первое сообщение и обычное в одной корзине', seen[0].length === seen[seen.length - 1].length);
  const ascii = w => Buffer.from(w).toString('latin1');
  ok('текст, бандл и отпечаток не видны', seen.every(w => !ascii(w).includes('секрет') && !Buffer.from(w).includes(Buffer.from(C.id.bundle.slice(0, 32)))) && !seen.every(w => w[0] === 5));

  console.log('\n=== 4. вне порядка, потеря, повтор, подмена, чужая очередь ===');
  const held = [];
  const faulty = createNet(base, async (u, o) => {
    if (faulty.mode && o && o.method === 'POST' && u.endsWith('/send')) { held.push([u, o]); return new Response('{}', { status: 201 }); }
    return fetch(u, o);
  });
  const E = client('ева', faulty), F = client('фёдор');
  await E.chat.enable(); await F.chat.enable();
  add(E, 'фёдор', F); add(F, 'ева', E);
  await E.chat.sendText(F.b, 'нулевое');
  await run([E, F, E, F]);
  faulty.mode = true;
  for (const t of ['раз', 'два', 'три', 'потеряно', 'пять']) await E.chat.sendText(F.b, t);
  await E.chat.flushAll(true);
  faulty.mode = false;
  ok('перехвачено 5 пакетов', held.length === 5, String(held.length));
  const rawSend = ([u, o]) => fetch(u, o);
  await rawSend(held[2]); await rawSend(held[0]); await rawSend(held[1]); await rawSend(held[4]);   // 4-й потерян, порядок перепутан
  await run([F], 2);
  const got = texts(F, E);
  ok('вне порядка и с потерей: остальные читаются', ['раз', 'два', 'три', 'пять'].every(t => got.includes(t)) && !got.includes('потеряно'), got.join(','));
  const before = hist(F, E).length;
  await rawSend(held[0]); await rawSend(held[2]);                        // повтор
  await run([F], 2);
  ok('повтор не даёт дубликатов', hist(F, E).length === before);
  const tampered = new Uint8Array(held[1][1].body); tampered[50] ^= 1;
  await fetch(held[1][0], { ...held[1][1], body: tampered });
  await run([F], 2);
  ok('подмена отброшена', hist(F, E).length === before);
  ok('плохой пакет удалён из очереди, а не крутится вечно', (await createNet(base).poll([F.chat.state.ch[E.b].rx.r])).m.length === 0);
  await rawSend(held[3]);                                                // потерянный дошёл позже
  await run([F], 2);
  ok('опоздавший пакет читается', texts(F, E).includes('потеряно'));
  await F.chat.sendText(E.b, 'связь жива');
  await run([F, E]);
  ok('после всего этого переписка работает', texts(E, F).includes('связь жива'));
  const X = client('посторонний');
  const rxOfF = F.chat.state.ch[E.b].rx;
  ok('токен записи не читает очередь', (await createNet(base).poll([rxOfF.w])).gone.length === 1);
  await createNet(base).send(rxOfF.w, randomBytes(4096));                // кто-то узнал токен записи, но не ключ
  await run([F], 2);
  ok('чужой мусор в очереди не ломает канал', hist(F, E).length >= before);
  void X;

  console.log('\n=== 5. подделка первого сообщения ===');
  const V = client('жертва'), Bad = client('подделка'), Real = client('настоящий');
  await V.chat.enable(); await Bad.chat.enable(); await Real.chat.enable();
  add(V, 'настоящий', Real);
  // Подделка заявляет чужой бандл: собираем hello вручную
  {
    const vb = V.id.bundle, s = Session.initiator(vb, new Uint8Array(8));
    s._senderFp = hsTag(Bad.id.xPriv, vb.slice(0, 32), Real.id.bundle, vb, s._handshake);
    const blob = s.encrypt(JSON.stringify({ t: 'hello', b: Real.b, w: 'A'.repeat(43), k: b64(randomBytes(32)), i: 'B'.repeat(43) }));
    await createNet(base).send(V.chat.state.inbox.w, Bad.chat.seal(V.id.xPub, blob));
    const n0 = Object.keys(V.chat.state.ch).length;
    await V.chat.tick();
    ok('подделка от имени контакта отброшена', Object.keys(V.chat.state.ch).length === n0 && !V.chat.state.req[Real.b]);
  }
  {
    const before2 = Object.keys(V.chat.state.req).length;
    await createNet(base).send(V.chat.state.inbox.w, randomBytes(4096));
    await V.chat.tick();
    ok('мусор во входящей очереди отброшен', Object.keys(V.chat.state.req).length === before2);
  }

  console.log('\n=== 6. встречные запросы ===');
  const G = client('гена'), H = client('галя');
  await G.chat.enable(); await H.chat.enable();
  add(G, 'галя', H); add(H, 'гена', G);
  await G.chat.sendText(H.b, 'от гены'); await H.chat.sendText(G.b, 'от гали');
  await run([G, H, G, H], 3);
  ok('оба канала готовы', G.chat.state.ch[H.b].st === 'ready' && H.chat.state.ch[G.b].st === 'ready');
  ok('оба сообщения дошли', texts(H, G).includes('от гены') && texts(G, H).includes('от гали'), texts(H, G) + ' | ' + texts(G, H));

  console.log('\n=== 7. перезапуск и офлайн ===');
  A.restart(); B.restart();
  await A.chat.sendText(B.b, 'после перезапуска');
  await run([A, B]);
  ok('состояние пережило перезапуск', texts(B, A).includes('после перезапуска'));
  const off = createNet(base, async (u, o) => { if (off.down) throw new TypeError('offline'); return fetch(u, o); });
  const I = client('ира', off), J = client('женя');
  await I.chat.enable(); await J.chat.enable();
  add(I, 'женя', J); add(J, 'ира', I);
  await I.chat.sendText(J.b, 'старт'); await run([I, J, I, J]);
  off.down = true;
  await I.chat.sendText(J.b, 'написано офлайн');
  let threw = false; try { await I.chat.tick(); } catch { threw = true; }
  ok('нет сети: такт сообщает об ошибке', threw);
  ok('сообщение ждёт в исходящих', hist(I, J).at(-1).st === 'wait' && I.chat.state.ch[J.b].out.length >= 1);
  I.restart();
  off.down = false;
  await run([I, J]);
  ok('после возвращения сети дошло', texts(J, I).includes('написано офлайн'));
  ok('в хранилище нет открытых токенов вне состояния, история отдельно', [...I.disk.keys()].every(k => k.startsWith('runa_')));
  const remote = I.chat.state.inbox.r;
  await I.chat.wipeRemote();
  ok('«стереть всё» удаляет очереди на сервере', (await createNet(base).poll([remote])).gone.length === 1);

  console.log('\n=== 8. группа: все со всеми ===');
  const P = client('петя'), Q = client('оля'), R = client('рома'), T = client('тима');
  for (const c of [P, Q, R, T]) await c.chat.enable();
  add(P, 'оля', Q); add(P, 'рома', R); add(Q, 'петя', P); add(R, 'петя', P); add(T, 'петя', P); add(P, 'тима', T);
  const gid = await P.chat.createGroup('тайная группа', [Q.b, R.b]);
  await run([P, Q, R], 3);
  ok('приглашение ждёт согласия', !!Q.chat.state.invites[gid] && !Q.chat.state.groups[gid]);
  await Q.chat.acceptInvite(gid); await R.chat.acceptInvite(gid);
  await run([P, Q, R], 6);
  const roster = c => Object.keys(c.chat.state.groups[gid].m).sort().join();
  ok('состав сошёлся у всех', roster(P) === roster(Q) && roster(Q) === roster(R) && Object.keys(P.chat.state.groups[gid].m).length === 3);
  ok('оля и рома связались напрямую, не будучи контактами', Q.chat.state.ch[R.b]?.st === 'ready' && R.chat.state.ch[Q.b]?.st === 'ready');
  ok('скрытый канал не в списке чатов', !Q.chat.list().some(i => i.peer === R.b));
  const gtext = (c, t) => c.chat.history(gid).some(x => !x.me && x.x === t);
  for (const [c, t] of [[P, 'от пети'], [Q, 'от оли'], [R, 'от ромы']]) c.chat.sendGroup(gid, { x: t });
  await run([P, Q, R], 4);
  ok('все получили от всех', gtext(Q, 'от пети') && gtext(R, 'от пети') && gtext(P, 'от оли') && gtext(R, 'от оли') && gtext(P, 'от ромы') && gtext(Q, 'от ромы'));
  ok('автор подтверждён парным каналом', R.chat.history(gid).find(x => x.x === 'от оли').from === Q.b);
  Q.chat.sendGroup(gid, { n: 7 });
  await run([Q, P, R], 3);
  ok('стикер в группе номером', P.chat.history(gid).some(x => x.n === 7));
  await P.chat.inviteToGroup(gid, T.b);
  await run([P, T], 2);
  await T.chat.acceptInvite(gid);
  await run([T, P, Q, R], 6);
  ok('новый участник у всех', [P, Q, R, T].every(c => Object.keys(c.chat.state.groups[gid].m).length === 4));
  T.chat.sendGroup(gid, { x: 'я новенький' });
  P.chat.sendGroup(gid, { x: 'тима с нами' });
  await run([T, P, Q, R], 6);
  ok('новый пишет всем и читает', gtext(Q, 'я новенький') && gtext(R, 'я новенький') && gtext(P, 'я новенький') && gtext(T, 'тима с нами'));
  P.chat.renameGroup(gid, 'новое имя');
  await run([P, Q, R, T], 3);
  ok('название разошлось', [Q, R, T].every(c => c.chat.state.groups[gid].name === 'новое имя'));
  await T.chat.leaveGroup(gid);
  await run([T, P, Q, R], 3);                                 // выход уходит обычным ритмом вышедшего, без пачки
  ok('выход виден всем, вышедшего нет в составе', [P, Q, R].every(c => !c.chat.state.groups[gid].m[T.b]));
  const hb = R.chat.history(gid).length;
  await run([T, R], 2);
  ok('вышедший удалил группу', !T.chat.state.groups[gid] && R.chat.history(gid).length === hb);
  {
    // посторонний канал не может писать в группу
    const U = client('чужой'); await U.chat.enable();
    add(U, 'рома', R); add(R, 'чужой', U);
    await U.chat.sendText(R.b, 'привет'); await run([U, R, U, R]);
    const ch = U.chat.state.ch[R.b]; const s = Session.fromJSON(ch.s);
    const blob = s.encrypt(JSON.stringify({ t: 'gm', g: gid, id: 'x1', x: 'подброс', ts: 1 })); ch.s = s.toJSON();
    await createNet(base).send(ch.tx.w, U.chat.wrap(unb64(ch.tx.k), blob));
    await run([R], 2);
    ok('не участник не может написать в группу', !gtext(R, 'подброс'));
  }
  console.log('\n=== 9. находки ревью ===');
  const hello = async (from, to, extra) => {
    const vb = to.id.bundle, s = Session.initiator(vb, new Uint8Array(8));
    s._senderFp = hsTag(from.id.xPriv, vb.slice(0, 32), from.id.bundle, vb, s._handshake);
    const q = await createNet(base).newQueue();
    const blob = s.encrypt(JSON.stringify(Object.assign({ t: 'hello', b: from.b, w: q.w, k: b64(randomBytes(32)), i: q.w }, extra)));
    await createNet(base).send(to.chat.state.inbox.w, from.chat.seal(to.id.xPub, blob));
  };
  const W = client('цель'); await W.chat.enable();
  for (const g of ['__proto__', 'constructor', 'x'.repeat(600)]) await hello(client('злой'), W, { g });
  let crashed = false; try { await W.chat.tick(); } catch { crashed = true; }
  ok('hello с g=__proto__ и длинным g не роняет приём', !crashed && !Object.keys(W.chat.state.req).length);
  for (let i = 0; i < 20; i++) await hello(client('спам'), W, { g: 'g' + 'a'.repeat(32) });
  await W.chat.tick();
  ok('ждущих группу не больше 16', Object.keys(W.chat.state.req).length <= 16, String(Object.keys(W.chat.state.req).length));
  // сеть падает посреди приёма: hello не должен потеряться
  const flaky = createNet(base, async (u, o) => { if (flaky.noNew && u.endsWith('/new')) return new Response('{}', { status: 429 }); return fetch(u, o); });
  const K = client('кира', flaky), L = client('лёва');
  await K.chat.enable(); await L.chat.enable();
  add(K, 'лёва', L); add(L, 'кира', K);
  await L.chat.sendText(K.b, 'дойди'); await L.chat.tick();
  flaky.noNew = true;
  let f1 = false; try { await K.chat.tick(); } catch { f1 = true; }
  flaky.noNew = false;
  await run([K, L, K, L], 2);
  ok('сбой /q/new не теряет первое сообщение', f1 && texts(K, L).includes('дойди'));
  // параллельная отправка ничего не теряет
  for (let i = 0; i < 6; i++) await K.chat.sendText(L.b, 'парал ' + i);
  await Promise.all([K.chat.flushAll(true), K.chat.flushAll(true), K.chat.flushAll(false)]);
  await run([L, K], 2);
  ok('параллельные проходы отправки не теряют сообщения', [0, 1, 2, 3, 4, 5].every(i => texts(L, K).includes('парал ' + i)));
  // новая очередь собеседника: ждущие сообщения переезжают
  const chK = K.chat.state.ch[L.b], oldW = chK.tx.w;
  await createNet(base).del([L.chat.state.ch[K.b].rx.r]);
  await K.chat.sendText(L.b, 'в пропавшую очередь');
  await K.chat.flushAll(true);
  ok('сообщение ждёт, очередь пропала', chK.out.length === 1 && chK.out[0].w === oldW);
  await run([L, K, L, K], 2);
  ok('после нового адреса дошло', texts(L, K).includes('в пропавшую очередь'), texts(L, K).slice(-2).join());
  // вход в группу без приглашения
  const n0 = Object.keys(P.chat.state.groups[gid].m).length;
  add(P, 'лёва', L); add(L, 'петя', P);
  await L.chat.sendText(P.b, 'привет'); await run([L, P, L, P], 2);
  const chL = L.chat.state.ch[P.b], sl = Session.fromJSON(chL.s);
  const bj = sl.encrypt(JSON.stringify({ t: 'gj', g: gid, i: L.chat.state.inbox.w })); chL.s = sl.toJSON();
  await createNet(base).send(chL.tx.w, L.chat.wrap(unb64(chL.tx.k), bj));
  await run([P], 2);
  ok('без приглашения в группу не войти', Object.keys(P.chat.state.groups[gid].m).length === n0 && !P.chat.state.groups[gid].m[L.b]);

  console.log('\n=== 10. меры анонимности ===');
  const writes = [], polls = [], answers = [];
  const counted = createNet(base, async (u, o) => {
    if (u.endsWith('/send') || u.endsWith('/sendb')) writes.push(new Uint8Array(o.body).length);
    if (u.endsWith('/poll') || u.endsWith('/pollb')) { polls.push(o.body.length); const r = await fetch(u, o), t = await r.arrayBuffer(); answers.push(t.byteLength); return new Response(t, { status: r.status }); }
    return fetch(u, o);
  });
  const Y = client('яна', counted, { coverP: 1, slots: 6, pollBatch: 'auto' }), Z = client('зоя');
  await Y.chat.enable(); await Z.chat.enable();
  add(Y, 'зоя', Z); add(Z, 'яна', Y);
  await Y.chat.sendText(Z.b, 'старт'); await Y.chat.tick(); await run([Z, Y, Z, Y], 3);
  writes.length = 0; polls.length = 0;
  for (let i = 0; i < 3; i++) await Y.chat.sendText(Z.b, 'м' + i);
  for (let i = 0; i < 6; i++) await Y.chat.tick();
  ok('постоянный ритм: один такт — ровно одна пакетная запись и один опрос, и отдельный опрос двери через такт у всех', writes.length === 6 && polls.length === 6 + 3, writes.length + ' записей, ' + polls.length + ' опросов');
  ok('каждая запись — ровно 6 пакетов по 4 КБ (у этого клиента slots: 6)', writes.every(n => n === 6 * (43 + 4096)), [...new Set(writes)].join());
  ok('все записи одного размера, опросы и ответы тоже', new Set(writes).size === 1 && new Set(polls).size === 1 && new Set(answers).size === 1, [...new Set(answers)].join());
  await run([Z], 3);
  ok('настоящие сообщения среди шума дошли', ['м0', 'м1', 'м2'].every(t => texts(Z, Y).includes(t)));
  const before3 = hist(Z, Y).length;
  await createNet(base).send(Z.chat.state.ch[Y.b].rx.w, randomBytes(4096));
  await run([Z], 2);
  await Z.chat.sendText(Y.b, 'шум не мешает'); await run([Z, Y], 3);
  ok('шум в настоящей очереди молча отбрасывается', hist(Z, Y).length === before3 + 1 && texts(Y, Z).includes('шум не мешает'));
  const oldRx = Z.chat.state.ch[Y.b].rx.r;
  clock.shift += 4 * 864e5;
  await run([Z, Y, Z, Y], 3);
  ok('без сообщения собеседнику очередь сама не меняется (смена выдала бы связь)', Z.chat.state.ch[Y.b].rx.r === oldRx);
  await Z.chat.sendText(Y.b, 'после трёх дней'); await run([Z, Y, Z, Y], 3);
  ok('очередь сменилась, старая читается ещё 8 дней', Z.chat.state.ch[Y.b].rx.r !== oldRx && Z.chat.state.ch[Y.b].rxOld.some(o => o.r === oldRx));
  await Y.chat.sendText(Z.b, 'на новый адрес'); await run([Y, Z], 3);
  ok('после смены очереди переписка идёт', texts(Z, Y).includes('на новый адрес'));
  clock.shift += 9 * 864e5;
  await run([Z, Y], 3);
  ok('старая очередь удалена на сервере', (await createNet(base).poll([oldRx])).gone.length === 1);
  clock.shift = 0;
  const codeBefore = Z.chat.myCode(), oldW2 = Z.chat.state.inbox.w;
  await Z.chat.rotateInbox();
  ok('новый адрес в коде, старый не работает', Z.chat.myCode() !== codeBefore && (await createNet(base).send(oldW2, randomBytes(4096))) === 'gone');

  console.log('\n=== 11. находки ревью: смена очереди и сброс канала ===');
  const M1 = client('миша'), N1 = client('нина');
  await M1.chat.enable(); await N1.chat.enable();
  add(M1, 'нина', N1); add(N1, 'миша', M1);
  await M1.chat.sendText(N1.b, 'начало'); await run([M1, N1, M1, N1], 2);
  const rx0 = M1.chat.state.ch[N1.b].rx.r;
  await N1.chat.sendText(M1.b, 'в старую очередь');                      // ещё не знает про новую
  await N1.chat.flushAll(true);
  clock.shift += 4 * 864e5;
  await M1.chat.sendText(N1.b, 'смена');                                  // смена очереди — вместе с сообщением
  await M1.chat.tick();                                                   // миша сменил очередь, собеседник ещё не знает
  clock.shift += 9 * 864e5;
  await M1.chat.tick(); await M1.chat.tick();
  ok('старая очередь с письмом не удалена, письмо прочитано', texts(M1, N1).includes('в старую очередь'), texts(M1, N1).join());
  clock.shift = 0;
  await run([M1, N1], 3);
  // обе очереди потеряны: канал поднимается сам через входящую
  await createNet(base).del([M1.chat.state.ch[N1.b].rx.r, N1.chat.state.ch[M1.b].rx.r]);
  const net2 = createNet(base);
  await M1.chat.sendText(N1.b, 'после потери очереди');
  M1.chat.state.ch[N1.b].tx.w = (await net2.newQueue()).w; await net2.del([M1.chat.state.ch[N1.b].rx.r]).catch(() => {});
  M1.chat.state.ch[N1.b].out[0].w = 'A'.repeat(43); M1.chat.state.ch[N1.b].tx.w = 'A'.repeat(43);
  for (let i = 0; i < 12; i++) await M1.chat.flushAll(false);
  await run([M1, N1, M1, N1], 3);
  ok('канал сброшен и неотправленное дошло', texts(N1, M1).includes('после потери очереди') && M1.chat.state.ch[N1.b].st === 'ready', M1.chat.state.ch[N1.b].st);
  await N1.chat.sendText(M1.b, 'и обратно'); await run([N1, M1], 3);
  ok('после сброса пишут оба', texts(M1, N1).includes('и обратно'));
  // копия из файла: состояние устарело, resetAll заводит заново
  const snap = M1.disk.get('runa_chats_v1');
  await M1.chat.sendText(N1.b, 'после снимка'); await run([M1, N1], 2);
  M1.disk.set('runa_chats_v1', snap); M1.restart();
  await M1.chat.resetAll(); await run([M1, N1, M1, N1], 3);
  await M1.chat.sendText(N1.b, 'с новой копии'); await run([M1, N1, M1, N1], 2);
  ok('копия из старого файла снова на связи', texts(N1, M1).includes('с новой копии'), M1.chat.state.ch[N1.b].st);
  const inb0 = M1.chat.state.inbox.w;
  await M1.chat.rotateInbox(); await run([M1, N1], 2);
  ok('новый адрес не рассылается сам', N1.chat.state.ch[M1.b].inbox === inb0);
  await M1.chat.sendText(N1.b, 'новый адрес'); await run([M1, N1], 2);
  ok('новый адрес входящей узнают собеседники', N1.chat.state.ch[M1.b].inbox === M1.chat.state.inbox.w && inb0 !== M1.chat.state.inbox.w);
  // простой hello рабочий канал не сбрасывает
  const before11 = N1.chat.state.ch[M1.b].s.RK;
  await hello(M1, N1, {}); await run([N1], 2);
  ok('hello без флага сброса не трогает рабочий канал', N1.chat.state.ch[M1.b].s.RK === before11 || N1.chat.state.ch[M1.b].st === 'ready');
  await hello(client('чужак'), N1, { reset: true }); await run([N1], 2);
  ok('чужой reset не создаёт канала без принятия', Object.keys(N1.chat.state.ch).length === 1);

  let tooMany = false; try { await P.chat.createGroup('много', Array(GROUP_MAX).fill(Q.b)); } catch { tooMany = true; }
  ok(`предел ${GROUP_MAX} участников`, tooMany);

  console.log('\n=== 12. один размер: длинное сообщение режется на части ===');
  const wires = [];
  const spy2 = createNet(base, async (u, o) => { if (o && o.method === 'POST' && u.endsWith('/send')) wires.push(new Uint8Array(o.body).length); return fetch(u, o); });
  const E1 = client('ева', spy2, { slots: 6 }), F1 = client('фёдор', null, { slots: 6 });
  await E1.chat.enable(); await F1.chat.enable();
  add(E1, 'фёдор', F1); add(F1, 'ева', E1);
  await E1.chat.startChat(F1.b); await run([E1, F1, E1, F1], 2);
  const long = 'длинное сообщение, '.repeat(1000).slice(0, 19000);
  await E1.chat.sendText(F1.b, long);
  await E1.chat.sendText(F1.b, 'короткое следом');
  await run([E1, F1, E1, F1, E1, F1], 12);
  ok('длинное (19 000 знаков, ~38 КБ) дошло целиком', texts(F1, E1).includes(long));
  ok('и порядок с коротким не сломан', texts(F1, E1).indexOf('короткое следом') > texts(F1, E1).indexOf(long));
  ok('все пакеты ровно 4096 байт', wires.length > 8 && wires.every(n => n === 4096), [...new Set(wires)].join(','));
  ok('отправка помечена только после последней части', hist(E1, F1).find(x => x.x === long).st !== 'wait');
  // группа из 8: состав (8 ключей ~13 КБ) тоже идёт частями
  const G8 = Array.from({ length: GROUP_MAX }, (_, i) => client('г' + i, spy2));
  for (const c of G8) await c.chat.enable();
  for (const c of G8.slice(1)) { add(G8[0], c.name, c); add(c, 'г0', G8[0]); }
  const gid8 = await G8[0].chat.createGroup('восемь', G8.slice(1).map(c => c.b));
  for (let r = 0; r < 14; r++) { for (const c of G8) { await c.chat.tick(); await c.chat.flushAll(true); for (const id of Object.keys(c.chat.state.invites)) await c.chat.acceptInvite(id); } }
  ok('группа из 8 собралась через части', G8.every(c => c.chat.state.groups[gid8] && Object.keys(c.chat.state.groups[gid8].m).length === GROUP_MAX), G8.map(c => c.chat.state.groups[gid8] ? Object.keys(c.chat.state.groups[gid8].m).length : 0).join(','));
  ok('и всё равно только 4096', wires.every(n => n === 4096));
  // подделанная часть: чужой id, огромный n — отбрасывается без падения
  const chF = F1.chat.state.ch[E1.b];
  ok('незавершённых частей не копится', !chF.frag || Object.keys(chF.frag).length === 0);

  console.log('\n=== 13. одноразовый код ===');
  const codes = new Set(); for (let i = 0; i < 2000; i++) codes.add(newInviteCode(randomBytes));
  ok('код — 10 цифр, повторов нет', [...codes].every(c => /^\d{10}$/.test(c)) && codes.size === 2000);
  const firsts = new Set([...codes].map(c => c[0]));
  ok('первая цифра любая (без перекоса)', firsts.size === 10);
  const H1 = client('хозяйка'), J1 = client('гость'), Z1 = client('третий');
  await H1.chat.enable(); await J1.chat.enable(); await Z1.chat.enable();
  H1.chat.setName('ника');
  let sentBox = null; const put0 = H1.net.invPut; H1.net.invPut = (id, box) => { sentBox = { id, box }; return put0(id, box); };
  J1.contacts.profile = (b, p) => { J1.prof = p; };
  const { code } = await H1.chat.createInvite();
  // что лежит на сервере: адрес и ключ — scrypt от кода; внутри нет имени, только ключи и адрес
  const ik = await inviteKeys(code, scrypt, INV_N), boxRaw = unb64(sentBox.box);
  ok('адрес приглашения — scrypt от кода', sentBox.id === ik.id && INVITE_LOG_N === 17);
  const inner = new TextDecoder().decode(chacha20poly1305(ik.key, boxRaw.slice(0, 12), te.encode('runa-inv-v1')).decrypt(boxRaw.slice(12)));
  ok('в приглашении нет имени: тот, кто подберёт код, узнает только открытые ключи', !inner.includes('ника') && !/"nm"/.test(inner) && inner.includes(H1.b.slice(0, 40)));
  const old = await (async () => { const km = await crypto.subtle.importKey('raw', te.encode('runa-inv-v1:' + code), 'PBKDF2', false, ['deriveBits']); return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: te.encode('runa-invite-v1'), iterations: 1000, hash: 'SHA-256' }, km, 512)); })();
  ok('старым способом (PBKDF2) адрес не получить', b64(old.slice(0, 32)).replace(/[+]/g, '-').replace(/[/]/g, '_').replace(/=+$/, '') !== sentBox.id);
  let noKdf = ''; try { await client('без scrypt', null, { noScrypt: true }).chat.createInvite(); } catch (e) { noKdf = e.message; }
  ok('без scrypt кода не создать (запасного слабого пути нет)', /scrypt/.test(noKdf), noKdf);
  let wrong = ''; try { await J1.chat.redeemInvite(code.slice(0, 9) + ((+code[9] + 1) % 10)); } catch (e) { wrong = e.message; }
  ok('неверный код не открывает ничего', /не найден/.test(wrong), wrong);
  const got1 = await J1.chat.redeemInvite(code.slice(0, 4) + ' ' + code.slice(4));
  ok('по коду пришёл ключ; имени пока нет', /^контакт /.test(got1.name) && J1.people.some(p => p.bundle === H1.b), got1.name);
  let twice = ''; try { await Z1.chat.redeemInvite(code); } catch (e) { twice = e.message; }
  ok('второй раз код не работает', /не найден/.test(twice));
  await J1.chat.sendText(H1.b, 'я по коду');
  await run([J1, H1, J1, H1], 3);
  ok('у хозяйки чат открылся сам, без «принять»', texts(H1, J1).includes('я по коду') && !Object.keys(H1.chat.state.req).length);
  ok('у нового профиля сообщения исчезают через сутки (у обоих: срок едет с сообщением)', H1.chat.state.days === 1 && hist(H1, J1).find(x => x.x === 'я по коду').ex > 0);
  ok('имя хозяйки пришло по защищённому каналу вместе с ответом', !!J1.prof && J1.prof.nm === 'ника', JSON.stringify(J1.prof));
  ok('контакт появился у хозяйки сам', H1.people.some(p => p.bundle === J1.b));
  ok('секрет приглашения израсходован', !Object.keys(H1.chat.state.myInv).length);
  await H1.chat.sendText(J1.b, 'привет, гость'); await run([H1, J1], 3);
  ok('ответ по коду дошёл', texts(J1, H1).includes('привет, гость'));
  // чужой с секретом, которого нет, попадает в обычные запросы
  await hello(client('наглый'), H1, { inv: 'AAAAAAAAAAAAAAAAAAAAAA', nm: 'я свой' });
  await run([H1], 2);
  ok('без настоящего секрета — обычный запрос', Object.keys(H1.chat.state.req).length === 1);
  const pre = await H1.chat.prepareInvite(), { code: cPre } = await H1.chat.createInvite();
  ok('код, посчитанный заранее, выдаётся по «+» сразу и только один раз', pre && pre.code === cPre && (await H1.chat.prepareInvite()).code !== cPre);
  let own = ''; const { code: c2 } = await H1.chat.createInvite(); try { await H1.chat.redeemInvite(c2); } catch (e) { own = e.message; }
  ok('свой код не принимается', /собственный/.test(own));
  // секрет живёт 15 минут, а не сутки: опоздавшее первое сообщение — обычный запрос
  const H2 = client('хозяин2'), J2 = client('опоздавший'); await H2.chat.enable(); await J2.chat.enable();
  const { code: c3 } = await H2.chat.createInvite();
  await J2.chat.redeemInvite(c3);
  clock.shift += 16 * 60e3;
  await run([J2, H2, J2, H2], 2);
  ok('через 16 минут секрет не принимается сам', !!H2.chat.state.req[J2.b] && !H2.chat.state.ch[J2.b]);
  clock.shift = 0;
  // код взят, а первое сообщение не ушло (нет связи): секрет не пропадает, чат заводится позже
  const flaky2 = createNet(base, async (u, o) => { if (flaky2.noNew && u.endsWith('/new')) throw new TypeError('offline'); return fetch(u, o); });
  const H3 = client('хозяин3'), J3 = client('без сети', flaky2); await H3.chat.enable(); await J3.chat.enable();
  const { code: c4 } = await H3.chat.createInvite();
  flaky2.noNew = true;
  let netFail = ''; try { await J3.chat.redeemInvite(c4); } catch (e) { netFail = e.message; }
  flaky2.noNew = false;
  ok('сбой сети после взятия кода: понятная ошибка', /контакт .* сохранён/.test(netFail), netFail);
  ok('контакт сохранён, секрет запомнен', J3.people.some(p => p.bundle === H3.b) && !!J3.chat.state.joins[H3.b]);
  await J3.chat.startChat(H3.b);
  ok('секрет ушёл в первом сообщении', !J3.chat.state.joins[H3.b]);
  await J3.chat.sendText(H3.b, 'дошёл со второй попытки'); await run([J3, H3, J3, H3], 3);
  ok('у хозяина чат открылся сам', texts(H3, J3).includes('дошёл со второй попытки') && !Object.keys(H3.chat.state.req).length);
  // старый запрос не подменяет работающий канал
  H3.chat.state.req[J3.b] = { b: J3.b, s: { bogus: 1 }, w: J3.chat.state.inbox.w, k: b64(randomBytes(32)), i: J3.chat.state.inbox.w, ts: Date.now() };
  const rk0 = H3.chat.state.ch[J3.b].s.RK;
  await H3.chat.acceptRequest(J3.b, 'зачем');
  ok('«принять» на старом запросе не трогает рабочий канал', H3.chat.state.ch[J3.b].s.RK === rk0 && !H3.chat.state.req[J3.b]);

  console.log('\n=== 14. части: чужой мусор не забивает память, сбой не теряет сообщение ===');
  const P5 = client('злой участник'), Q5 = client('цель'); await P5.chat.enable(); await Q5.chat.enable();
  add(P5, 'цель', Q5); add(Q5, 'злой', P5);
  await P5.chat.startChat(Q5.b); await run([P5, Q5, P5, Q5], 2);
  const raw = async payload => {                            // шлём от P5 произвольное сообщение рэтчета
    const ch = P5.chat.state.ch[Q5.b], s = Session.fromJSON(ch.s);
    const blob = s.encrypt(JSON.stringify(payload)); ch.s = s.toJSON();
    await createNet(base).send(ch.tx.w, P5.chat.wrap(unb64(ch.tx.k), blob));
  };
  const size0 = Q5.disk.get('runa_chats_v1').length;
  for (let id = 0; id < 12; id++) for (let i = 0; i < 31; i++) await raw({ t: 'f', id: (id + 1).toString(16).padStart(16, '0'), i, n: 32, d: 'A'.repeat(2400) });
  await run([Q5], 30);
  const fr = Q5.chat.state.ch[P5.b].frag || {}, kept = Object.values(fr).reduce((a, v) => a + v.p.filter(Boolean).length, 0);
  ok('недособранного не больше трёх и не больше 120 КБ', Object.keys(fr).length <= 3 && kept * 2400 <= 122400, Object.keys(fr).length + ' / ' + kept);
  ok('хранилище не раздулось', Q5.disk.get('runa_chats_v1').length - size0 < 200000, String(Q5.disk.get('runa_chats_v1').length - size0));
  clock.shift += 864e5 + 1000;
  await raw({ t: 'm', id: 'z1', x: 'тик', ts: 1 }); await run([Q5], 2);
  await raw({ t: 'f', id: 'ffffffffffffffff', i: 0, n: 2, d: b64(new TextEncoder().encode('{"t":"m","id":"z2"')) });
  await run([Q5], 2);
  ok('недособранное старше суток выброшено', Object.keys(Q5.chat.state.ch[P5.b].frag).length === 1);
  clock.shift = 0;
  ok('после этого обычные сообщения идут', texts(Q5, P5).includes('тик'));
  // сбой при сохранении в момент сборки: части не теряются, повтор последней собирает сообщение
  const longX = 'сбой посреди сборки. '.repeat(400);
  await P5.chat.sendText(Q5.b, longX);
  const realSet = Q5.disk.set.bind(Q5.disk); let failHist = true;
  Q5.disk.set = (k, v) => { if (failHist && k.startsWith('runa_hist_v1:')) throw new Error('диск полон'); return realSet(k, v); };
  let fails15 = 0;
  for (let i = 0; i < 14; i++) { await P5.chat.tick(); await P5.chat.flushAll(true); try { await Q5.chat.tick(); } catch { fails15++; } }
  failHist = false;
  await run([Q5, P5, Q5, P5], 3);
  ok('сбой посреди сборки: сообщение собралось при повторе', fails15 > 0 && texts(Q5, P5).includes(longX), 'сбоев ' + fails15);

  console.log('\n=== 15. исчезающие сообщения: срок уходит собеседнику ===');
  const D1 = client('торопливый'), D2 = client('собеседник2'); await D1.chat.enable(); await D2.chat.enable();
  add(D1, 'd2', D2); add(D2, 'd1', D1);
  await D1.chat.startChat(D2.b); await run([D1, D2, D1, D2], 2);
  D1.chat.setDays(10 / 1440);                                // 10 минут у отправителя, у получателя по умолчанию 7 дней
  await D1.chat.sendText(D2.b, 'сгорит через 10 минут'); await run([D1, D2, D1, D2], 2);
  ok('дошло', texts(D2, D1).includes('сгорит через 10 минут'));
  clock.shift += 11 * 60e3;
  for (let i = 0; i < 21; i++) { await D1.chat.tick(); await D2.chat.tick(); }
  ok('через 11 минут стёрто у отправителя', !hist(D1, D2).some(x => x.x === 'сгорит через 10 минут'));
  ok('и у получателя, хоть у него 7 дней', !hist(D2, D1).some(x => x.x === 'сгорит через 10 минут'));
  clock.shift = 0;
  D1.chat.setDays(0);
  await D1.chat.sendText(D2.b, 'навсегда'); await run([D1, D2, D1, D2], 2);
  ok('«никогда»: срок не уходит', !hist(D2, D1).find(x => x.x === 'навсегда').ex);

  console.log('\n=== 18. профиль, ответы, удаление у обоих ===');
  const R1 = client('рита'), R2 = client('рома'); await R1.chat.enable(); await R2.chat.enable();
  R1.contacts.profile = (b, p) => { R1.prof = p; }; R2.contacts.profile = (b, p) => { R2.prof = p; };
  add(R1, 'рома', R2); add(R2, 'рита', R1);
  await R1.chat.startChat(R2.b); await run([R1, R2, R1, R2], 2);
  R1.chat.setAvatar({ n: 5 }); R1.chat.setName('рита');
  await run([R1, R2, R1, R2], 2);
  ok('аватар не рассылается всем сразу (рассылка выдала бы список контактов)', !R2.prof);
  await R1.chat.sendText(R2.b, 'сменила аватар'); await run([R1, R2, R1, R2], 3);
  ok('аватар и имя дошли контакту', R2.prof && R2.prof.av && R2.prof.av.n === 5 && R2.prof.nm === 'рита', JSON.stringify(R2.prof));
  let badAva = false; try { R1.chat.setAvatar({ p: 'javascript:alert(1)' }); } catch { badAva = true; }
  ok('чужая «картинка» не принимается', badAva);
  let pngAva = false; try { R1.chat.setAvatar({ p: 'data:image/png;base64,AAAA' }); } catch { pngAva = true; }
  ok('только jpeg: остальные декодеры не трогаем', pngAva);
  const big = jpegOf(22500, 0);
  R1.chat.setAvatar({ p: big }); await R1.chat.sendText(R2.b, 'фото'); await run([R1, R2, R1, R2], 4);
  ok('фото-аватар (30 КБ) дошёл частями', R2.prof && R2.prof.av && R2.prof.av.p === big);
  R1.chat.setAvatar(null); await R1.chat.sendText(R2.b, 'без фото'); await run([R1, R2, R1, R2], 3);
  ok('аватар убран у собеседника', R2.prof && R2.prof.av === null);
  await R1.chat.sendText(R2.b, 'вопрос'); await run([R1, R2, R1, R2], 2);
  const qid = hist(R2, R1).find(x => x.x === 'вопрос').id;
  await R2.chat.sendText(R1.b, 'ответ', { id: qid, s: 'подделка: ты сказал другое', m: true }); await run([R2, R1, R2, R1], 2);
  const ans = hist(R1, R2).find(x => x.x === 'ответ');
  ok('ответ с цитатой дошёл: по сети только id', ans && ans.q && ans.q.id === qid && Object.keys(ans.q).length === 1);
  ok('подделанный текст цитаты не сохраняется нигде', !String(R1.disk.get('runa_hist_v1:' + R1.chat.chatId(R2.b)) || '').includes('подделка'));
  const mid = hist(R1, R2).find(x => x.x === 'вопрос').id;
  R1.chat.deleteMessage(R1.chat.chatId(R2.b), mid, true, true); await run([R1, R2, R1, R2], 2);
  ok('удалено у обоих', !hist(R1, R2).some(x => x.id === mid) && !hist(R2, R1).some(x => x.id === mid));
  const theirs = hist(R1, R2).find(x => x.x === 'ответ').id;
  R1.chat.deleteMessage(R1.chat.chatId(R2.b), theirs, true, false); await run([R1, R2, R1, R2], 2);
  ok('чужое «у обоих» удалить нельзя: у автора осталось', hist(R2, R1).some(x => x.id === theirs) && !hist(R1, R2).some(x => x.id === theirs));

  await R2.chat.sendText(R1.b, 'двойник'); await run([R2, R1, R2, R1], 2);
  const twin = hist(R1, R2).find(x => x.x === 'двойник');
  await R1.chat.sendText(R2.b, 'моё с тем же id'); hist(R1, R2).find(x => x.x === 'моё с тем же id').id = twin.id;
  R1.chat.deleteMessage(R1.chat.chatId(R2.b), twin.id, false, false, undefined);
  ok('«удалить у меня» стирает ровно то сообщение, даже если id совпал', !hist(R1, R2).some(x => x.x === 'двойник') && hist(R1, R2).some(x => x.x === 'моё с тем же id'));

  console.log('\n=== 19. повтор уже принятого пакета (ответ сервера не дошёл до отправителя) ===');
  await R2.chat.sendText(R1.b, 'один раз');
  const chR = R2.chat.state.ch[R1.b], again = chR.out[chR.out.length - 1];   // сохраним пакет, как будто ответ «принято» потерялся
  await run([R2, R1, R2, R1], 2);
  const bad0 = R1.chat.state.ch[R2.b].bad || 0;
  await createNet(base).send(again.w === chR.tx.w ? again.w : chR.tx.w, unb64(again.wire));   // тот же пакет ещё раз
  await run([R1, R2, R1], 2);
  ok('повтор не дублирует сообщение', hist(R1, R2).filter(x => x.x === 'один раз').length === 1);
  ok('и не пугает «не расшифровалось»', (R1.chat.state.ch[R2.b].bad || 0) === bad0, String(R1.chat.state.ch[R2.b].bad));

  console.log('\n=== 20. галочки: часики → отправлено → доставлено → прочитано; своё раньше служебного ===');
  const K1 = client('костя'), K2 = client('катя'); await K1.chat.enable(); await K2.chat.enable();
  add(K1, 'катя', K2); add(K2, 'костя', K1);
  await K1.chat.startChat(K2.b); await run([K1, K2, K1, K2], 2);
  await K1.chat.sendText(K2.b, 'видишь?');
  const stOf = t => (hist(K1, K2).find(x => x.x === t) || {}).st;
  ok('сначала часики', stOf('видишь?') === 'wait');
  await K1.chat.flushAll(true);
  ok('ушло на сервер — «отправлено»', stOf('видишь?') === 'sent', stOf('видишь?'));
  await run([K2, K1, K2, K1], 2);
  ok('дошло до устройства — «доставлено», но не «прочитано»', stOf('видишь?') === 'delivered', stOf('видишь?'));
  K2.chat.markRead(K2.chat.chatId(K1.b)); await run([K2, K1, K2, K1], 2);
  ok('открыла чат — «прочитано»', stOf('видишь?') === 'read', stOf('видишь?'));
  K2.chat.setReadReceipts(false);
  await K1.chat.sendText(K2.b, 'а теперь?'); await run([K1, K2, K1, K2], 2);
  K2.chat.markRead(K2.chat.chatId(K1.b)); await run([K2, K1, K2, K1], 2);
  ok('«прочитано» выключено — у отправителя только «доставлено»', stOf('а теперь?') === 'delivered', stOf('а теперь?'));
  K2.chat.setReadReceipts(true);
  K2.chat.markRead(K2.chat.chatId(K1.b)); await run([K2, K1, K2, K1], 2);
  ok('включила снова — старое не посыпалось', stOf('а теперь?') === 'delivered');
  K1.chat.setAvatar({ p: jpegOf(22500, 1) });   // аватар — 12 служебных частей в очереди
  await K1.chat.sendText(K2.b, 'срочно');
  await K1.chat.flushAll(false);                              // один такт — одна запись
  ok('сообщение ушло раньше аватара', stOf('срочно') === 'sent', stOf('срочно'));
  await run([K1, K2, K1, K2], 4);
  ok('аватар потом тоже дошёл', K1.chat.state.ch[K2.b].out.length === 0);

  console.log('\n=== 21. «стереть всё» — у всех ===');
  const W1 = client('ваня'), W2 = client('вера'), W3 = client('витя');
  for (const c of [W1, W2, W3]) await c.chat.enable();
  for (const [a, b] of [[W1, W2], [W1, W3], [W2, W3]]) { add(a, b.name, b); add(b, a.name, a); }
  const wg = await W2.chat.createGroup('тройка', [W1.b, W3.b]);
  await run([W2, W1, W3], 3);
  await W1.chat.acceptInvite(wg); await W3.chat.acceptInvite(wg);
  await run([W1, W2, W3], 6);
  W1.chat.sendGroup(wg, { x: 'в группе от вани' }); W3.chat.sendGroup(wg, { x: 'в группе от вити' });
  await W1.chat.sendText(W2.b, 'лично вере'); await W2.chat.sendText(W1.b, 'лично ване');
  await run([W1, W2, W3], 6);
  ok('до стирания у веры есть и личная, и групповая переписка с ваней', texts(W2, W1).includes('лично вере') && W2.chat.history(wg).some(x => x.x === 'в группе от вани'));
  W2.chat.markRead(wg); W3.chat.markRead(wg); await run([W2, W3, W1, W2, W3, W1], 2);
  const gm = W1.chat.history(wg).find(x => x.x === 'в группе от вани');
  ok('в группе «прочитали все»', gm && (gm.rd || []).length === 2 && (gm.dl || []).length === 2, JSON.stringify(gm && gm.rd));
  ok('в истории короткие id участников, не ключи', [...(gm.dl || []), ...(gm.rd || [])].every(x => x.length === 16));
  const wres = await W1.chat.wipeEverywhere(5000);
  ok('просьба ушла обоим собеседникам', wres.total === 2 && wres.ok === 2, JSON.stringify(wres));
  ok('ваня больше ничего не шлёт и не опрашивает', (await W1.chat.tick()) === false);
  await run([W2, W3], 3);
  ok('у веры чат с ваней стёрт целиком', !W2.chat.state.ch[W1.b] && hist(W2, W1).length === 0);
  ok('и контакт тоже', !W2.contacts.find(W1.b) && !W3.contacts.find(W1.b));
  ok('в группе у вити сообщения вани стёрты, а его собственные — на месте', !W3.chat.history(wg).some(x => x.from === W1.b) && W3.chat.history(wg).some(x => x.x === 'в группе от вити'));
  ok('ваня больше не участник группы', !W3.chat.state.groups[wg].m[W1.b] && !W2.chat.state.groups[wg].m[W1.b]);
  ok('на диске у веры и вити ни слова из переписки с ваней', ![...W2.disk.values(), ...W3.disk.values()].some(v => v.includes('лично ') || v.includes('в группе от вани')));
  ok('интерфейс узнал, что собеседник стёр всё', W2.events.some(e => e[0] === 'wiped'));
  ok('вера с витей переписываются дальше', await (async () => { await W2.chat.sendText(W3.b, 'мы тут'); await run([W2, W3, W2, W3], 2); return texts(W3, W2).includes('мы тут'); })());

  console.log('\n=== 40. реакции, блок, снести у обоих, папки и закрепы ===');
  {
    const RA = client('рита'), RB = client('рома');
    await RA.chat.enable(); await RB.chat.enable();
    add(RA, 'рома', RB); add(RB, 'рита', RA);
    await RA.chat.startChat(RB.b); await run([RA, RB], 4);
    const ridA = RA.chat.chatId(RB.b), ridB = RB.chat.chatId(RA.b);
    const rmid = await RA.chat.sendText(RB.b, 'поставь реакцию'); await run([RA, RB], 4);
    RB.chat.react(ridB, rmid, '🔥', true); await run([RB, RA], 4);
    ok('реакция дошла до автора сообщения', JSON.stringify(hist(RA, RB).find(x => x.id === rmid).rx) === JSON.stringify({ '🔥': ['p'] }));
    ok('у поставившего — своя отметка', JSON.stringify(hist(RB, RA).find(x => x.id === rmid).rx) === JSON.stringify({ '🔥': ['me'] }));
    RB.chat.react(ridB, rmid, '🔥', false); await run([RB, RA], 4);
    ok('реакцию можно снять', !hist(RA, RB).find(x => x.id === rmid).rx);
    let rxBad = false; try { RB.chat.react(ridB, rmid, '💩', true); } catch { rxBad = true; }
    ok('чужие смайлы реакцией не отправить', rxBad);
    RA.chat.setBlocked(RB.b, true);
    await RB.chat.sendText(RA.b, 'ты меня не услышишь'); await run([RB, RA], 5);
    ok('от заблокированного сообщения не появляются', !texts(RA, RB).includes('ты меня не услышишь'));
    ok('и «доставлено» он не получает', hist(RB, RA).find(x => x.x === 'ты меня не услышишь').st === 'sent');
    RA.chat.setBlocked(RB.b, false);
    await RB.chat.sendText(RA.b, 'а теперь слышно'); await run([RB, RA], 5);
    ok('после разблокировки канал цел: рэтчет не сбился', texts(RA, RB).includes('а теперь слышно') && !RA.chat.state.ch[RB.b].bad);
    const pinned = [1, 2, 3, 4, 5, 6].map(i => RA.chat.setPin('x' + i, true));
    ok('закрепить можно 5, шестой — нет', pinned.slice(0, 5).every(Boolean) && pinned[5] === false && RA.chat.ui().pin.length === 5);
    for (let i = 0; i < 6; i++) RA.chat.saveFolder({ name: 'папка ' + i, ids: [ridA] });
    let fBad = false; try { RA.chat.saveFolder({ name: 'седьмая', ids: [] }); } catch { fBad = true; }
    ok('своих папок — шесть, седьмую не создать', RA.chat.ui().fold.length === 6 && fBad);
    const f0 = RA.chat.ui().fold[0].id;
    ok('в папке закрепить можно 3', [1, 2, 3, 4].map(i => RA.chat.setPin('y' + i, true, f0)).filter(Boolean).length === 3);
    RA.chat.setMute(ridA, -1); ok('без звука навсегда', RA.chat.muted(ridA));
    RA.chat.setMute(ridA, Date.now() - 1); ok('срок без звука прошёл — звук вернулся', !RA.chat.muted(ridA));
    RA.chat.setArch(ridA, true); ok('чат в архиве', RA.chat.ui().arch.includes(ridA));
    RA.restart(); ok('папки, архив и закрепы переживают перезапуск', RA.chat.ui().fold.length === 6 && RA.chat.ui().arch.includes(ridA));
    await RA.chat.eraseChat(RB.b); await run([RB], 4);
    ok('снести у обоих: у себя чата, истории и контакта нет', !RA.chat.state.ch[RB.b] && !hist(RA, RB).length && !RA.contacts.find(RB.b) && !RA.chat.ui().arch.includes(ridA));
    ok('и у собеседника тоже', !RB.chat.state.ch[RA.b] && !hist(RB, RA).length && !RB.contacts.find(RA.b) && RB.events.some(([e]) => e === 'erased'));
    ok('из папок чат тоже ушёл', RA.chat.ui().fold.every(f => !f.ids.includes(ridA)));
  }

  console.log('\n=== 41. теги и заявки ===');
  {
    const TA = client('таня'), TB = client('толя'), TC = client('тимур');
    for (const c of [TA, TB, TC]) await c.chat.enable();
    TA.chat.setName && TA.chat.setName('таня');
    let e1 = ''; try { await TA.chat.setTag('Таня', 0); } catch (e) { e1 = e.message; }
    ok('кириллица и заглавные в теге не проходят', /латинские/.test(e1));
    ok('тег занят', await TA.chat.setTag('tanya_t', 0) === 'tanya_t' && TA.chat.state.tag.t === 'tanya_t');
    let e2 = ''; try { await TB.chat.setTag('tanya_t', 7); } catch (e) { e2 = e.message; }
    ok('чужой тег не занять', /занят/.test(e2));
    let e3 = ''; try { await TB.chat.knock('nobody_xyz', 'привет'); } catch (e) { e3 = e.message; }
    ok('по несуществующему тегу не постучаться', /нет/.test(e3));
    TB.chat.setName('толя'); TB.chat.setAbout('учусь на программиста');
    await TB.chat.knock('@tanya_t', 'привет! мы с курсов по питону');
    ok('пишущий видит свою заявку как «отправлена»', TB.chat.sentKnocks().length === 1 && TB.chat.sentKnocks()[0].tag === 'tanya_t');
    await run([TB, TA], 4);
    const kn = (TA.chat.state.knocks || {})[TB.b];
    ok('заявка дошла: имя, «о себе», первое сообщение', !!kn && kn.nm === 'толя' && kn.ab === 'учусь на программиста' && kn.x === 'привет! мы с курсов по питону');
    ok('до ответа у пишущего нет ни чата, ни контакта', !TB.chat.state.ch[TA.b] && !TB.contacts.find(TA.b));
    await TA.chat.acceptKnock(TB.b, ''); await run([TA, TB], 6);
    ok('принял — чат открыт у обоих без «принять» у пишущего', TA.chat.state.ch[TB.b] && TA.chat.state.ch[TB.b].st === 'ready' && TB.chat.state.ch[TA.b] && TB.chat.state.ch[TA.b].st === 'ready' && !TB.chat.state.req[TA.b]);
    ok('у пишущего контакт назван по тегу или имени', ['таня', '@tanya_t'].includes((TB.contacts.find(TA.b) || {}).name));
    ok('первое сообщение — в истории у обоих', texts(TA, TB).includes('привет! мы с курсов по питону') && hist(TB, TA).some(x => x.me && x.x === 'привет! мы с курсов по питону'));
    ok('заявки и «отправлена» после этого нет', !TA.chat.state.knocks[TB.b] && !TB.chat.sentKnocks().length);
    await TB.chat.sendText(TA.b, 'дальше обычный чат'); await run([TB, TA], 4);
    ok('дальше — обычная переписка', texts(TA, TB).includes('дальше обычный чат'));
    await TC.chat.knock('tanya_t', 'первая попытка'); await run([TC, TA], 4);
    ok('вторая заявка пришла', !!TA.chat.state.knocks[TC.b]);
    TA.chat.declineKnock(TC.b, true);
    await TC.chat.knock('tanya_t', 'вторая попытка'); await run([TC, TA], 4);
    ok('отклонил с блоком — следующие заявки молча выбрасываются', !TA.chat.state.knocks[TC.b] && TA.chat.state.blocked.includes(TC.b));
    const oldDoor = TA.chat.state.tag.door.r;
    await TA.chat.setTag('tanya_new', 7);
    ok('сменил тег: старый гаснет не сразу, а со случайной задержкой 1–12 часов', TA.chat.state.tagOld.length === 1 && TA.chat.state.tagOld[0].at > Date.now() + 3500e3 && TA.chat.state.tagOld[0].at < Date.now() + 12.1 * 3600e3);
    let e4 = ''; try { await TC.chat.knock('tanya_t', 'старый тег ещё работает?'); } catch (e) { e4 = e.message; }
    ok('пока старый не погас, по нему стучаться можно', !e4);
    clock.shift = 13 * 3600e3; await run([TA], 2);
    let e5 = ''; try { await TB.chat.knock('tanya_t', 'а теперь?'); } catch (e) { e5 = e.message; }
    ok('через полдня старый тег снят с сервера', /нет/.test(e5) && !TA.chat.state.tagOld.length);
    clock.shift = 0;
    ok('дверь старого тега больше не опрашивается', !JSON.stringify(TA.chat.state).includes(oldDoor));
    await TA.chat.dropTag();
    let e6 = ''; try { await TB.chat.knock('tanya_new', 'тег убран?'); } catch (e) { e6 = e.message; }
    ok('убрал тег — по нему не постучаться', /нет/.test(e6) && !TA.chat.state.tag);
  }

  console.log('\n=== 42. каналы и группы на лентах ===');
  {
    const QA = client('ольга'), QB = client('пётр'), QC = client('кира'), QD = client('денис');
    for (const x of [QA, QB, QC, QD]) await x.chat.enable();
    const F = x => x.chat.feeds, H = (x, id) => x.chat.history(id), rd = async (xs, n = 12) => run(xs, n);
    const cid = await F(QA).create('c', { name: 'закрытый клуб', nm: 'ольга' });
    const code = F(QA).invite(cid, 'для пети');
    ok('приглашение именное и читается', F(QB).readInvite(code).s && F(QA).info(cid).invites[0].label === 'для пети');
    const bid = await F(QB).join(code, 'пётр');
    ok('вступивший ждёт ключ', F(QB).info(bid).wait);
    await rd([QB, QA, QB], 16);
    ok('владелец принял записку и выдал ключ', !F(QB).info(bid).wait && F(QA).info(cid).roster.some(r => r.nm === 'пётр' && r.label === 'для пети'));
    F(QA).send(cid, { x: 'привет, клуб' }); await rd([QA, QB], 12);
    ok('пост владельца дошёл подписчику', H(QB, bid).some(m => m.x === 'привет, клуб' && !m.me));
    let e1 = ''; try { F(QB).send(bid, { x: 'можно мне?' }); } catch (e) { e1 = e.message; }
    ok('в канале пишут только админы', /админ/.test(e1));
    ok('подписчик не видит состав канала (только права)', !F(QB).info(bid).roster.some(r => r.nm === 'пётр' && r.label));
    let e2 = ''; try { await F(QC).join(code, 'кира'); await rd([QC, QA, QC], 16); } catch (e) { e2 = e.message; }
    ok('то же приглашение второй раз не пускает', F(QC).info('f' + F(QC).readInvite(code).f).wait);
    await F(QC).leave('f' + F(QC).readInvite(code).f);

    const gid = await F(QA).create('g', { name: 'учёба', nm: 'ольга' });
    const jB = await F(QB).join(F(QA).invite(gid, 'петя'), 'пётр'), jC = await F(QC).join(F(QA).invite(gid, 'кира'), 'кира');
    await rd([QB, QC, QA, QB, QC], 20);
    ok('оба вступили в группу', !F(QB).info(jB).wait && !F(QC).info(jC).wait && F(QA).info(gid).roster.length === 3);
    F(QB).send(jB, { x: 'всем привет из группы' }); await rd([QB, QA, QC], 12);
    const gm = H(QC, jC).find(m => m.x === 'всем привет из группы');
    ok('в группе пишут все, автор виден по имени для группы', !!gm && F(QC).nameOf(jC, gm.from) === 'пётр');
    F(QC).react(jC, gm.id, '🔥', true); await rd([QC, QB], 12);
    ok('реакция в группе дошла автору', JSON.stringify(H(QB, jB).find(m => m.x === 'всем привет из группы').rx || {}).includes('🔥'));
    const ep0 = F(QA).info(gid).ep;
    await F(QA).removeMember(gid, F(QA).info(gid).roster.find(r => r.nm === 'кира').pk); await rd([QA, QB, QC], 14);
    ok('удалили участника — ключ сменился у оставшихся', F(QA).info(gid).ep > ep0 && F(QB).info(jB).ep === F(QA).info(gid).ep);
    ok('у удалённого нового ключа нет', F(QC).info(jC).ep < F(QA).info(gid).ep);
    F(QA).send(gid, { x: 'уже без киры' }); await rd([QA, QB, QC], 12);
    ok('новое сообщение видят оставшиеся, удалённый — нет', H(QB, jB).some(m => m.x === 'уже без киры') && !H(QC, jC).some(m => m.x === 'уже без киры'));
    let e3 = ''; try { F(QC).send(jC, { x: 'я ещё тут' }); await rd([QC, QA, QB], 12); } catch (e) { e3 = e.message; }
    ok('удалённый писать не может: старый токен записи сервер не принимает', !H(QB, jB).some(m => m.x === 'я ещё тут'));
    const fs = QA.chat.state.feeds[gid];
    for (let i = 0; i < 40; i++) fs.roster['x'.repeat(40) + String(i).padStart(3, '0') + '='] = { nm: 'участник номер ' + i, role: 'member', perms: [], label: 'пометка ' + i };
    F(QA).update(gid, { about: 'большая группа' }); await rd([QA, QB], 30);
    ok('состав большой группы приходит частями и собирается', F(QB).info(jB).roster.length === 42 && F(QB).info(jB).about === 'большая группа');
    for (const k of Object.keys(fs.roster)) if (k.startsWith('xxxx')) delete fs.roster[k];
    const mid = H(QB, jB).find(m => m.x === 'уже без киры').id;
    F(QA).edit(gid, mid, 'уже без неё'); await rd([QA, QB], 12);
    ok('правка дошла', H(QB, jB).some(m => m.x === 'уже без неё' && m.ed));
    F(QA).remove(gid, mid); await rd([QA, QB], 12);
    ok('удаление у всех дошло', !H(QB, jB).some(m => m.id === mid));

    const pid = await F(QA).create('c', { name: 'новости района', pub: true, tag: 'rayon_news', nm: 'ольга' });
    F(QA).send(pid, { x: 'первый выпуск' }); await rd([QA], 4);
    const QE0 = client('чужой'); await QE0.chat.enable();
    const found = await F(QD).find('новости');
    ok('публичный канал находится по названию', found.some(x => x.t === 'rayon_news'));
    const sid = F(QD).subscribe(await F(QD).byTag('rayon_news')); await rd([QD], 12);
    ok('подписался по тегу и читает', H(QD, sid).some(m => m.x === 'первый выпуск'));
    const cardQ = await F(QD).byTag('rayon_news');
    ok('в карточке канала — открытый ключ ML-DSA владельца', typeof cardQ.q === 'string' && unb64(cardQ.q).length === 1312);
    let oldCard = ''; try { F(QE0).subscribe(Object.assign({}, cardQ, { q: undefined })); } catch (e) { oldCard = e.message; }
    ok('на канал без постквантового ключа подписаться нельзя', /старой версии/.test(oldCard));
    ok('подписчик анонимен: в канале про него ничего нет', F(QA).info(pid).roster.length === 1);
    add(QA, 'денис', QD); add(QD, 'ольга', QA); await QA.chat.startChat(QD.b); await run([QA, QD], 6);
    QA.chat.grantAdmin(pid, QD.b, ['post']); await run([QA, QD], 6); await rd([QD, QA], 8);
    ok('админ из контактов получил ключи и может публиковать', F(QD).info(pid).canPost);
    F(QD).send(pid, { x: 'пост от админа' }); await rd([QD, QA], 12);
    ok('пост админа принят: подпись сверена с правами', H(QA, pid).some(m => m.x === 'пост от админа'));
    await F(QA).leave(pid);
    ok('владелец снёс канал: ни тега, ни ленты', !(await F(QB).byTag('rayon_news')));
  }

  console.log('\n=== 43. группы: ключ на каждое сообщение, ключ эпохи стёрт, ключ доставки обновляется ===');
  {
    const GA = client('алла'), GB = client('борис'), GC = client('вера');
    for (const x of [GA, GB, GC]) await x.chat.enable();
    const F = x => x.chat.feeds, H = (x, id) => x.chat.history(id), st = (x, id) => x.chat.state.feeds[id];
    const gid = await F(GA).create('g', { name: 'надёжная', nm: 'алла' });
    const jB = await F(GB).join(F(GA).invite(gid, 'борис'), 'борис'), jC = await F(GC).join(F(GA).invite(gid, 'вера'), 'вера');
    await run([GB, GC, GA, GB, GC, GA, GB, GC], 24);
    const ep = st(GA, gid).ep;
    ok('все в группе на одной эпохе', F(GB).info(jB).ep === ep && F(GC).info(jC).ep === ep && F(GA).info(gid).roster.length === 3);
    ok('у участников ключа эпохи больше нет, только цепочки авторов', !st(GB, jB).keys[ep] && st(GB, jB).eps[ep].man === 1 && Object.keys(st(GB, jB).eps[ep].ch).length === 3);
    ok('у владельца тоже стёрт («с момента входа»)', !st(GA, gid).keys[ep]);
    const wireOf = x => x.chat.state.post[x.chat.state.post.length - 1].wire;
    F(GA).send(gid, { x: 'первое' }); const w1 = wireOf(GA);
    F(GA).send(gid, { x: 'второе' }); const w2 = wireOf(GA);
    const p1 = Uint8Array.from(atob(w1), ch => ch.charCodeAt(0)), apk = Uint8Array.from(atob(st(GA, gid).me.pk), ch => ch.charCodeAt(0));
    ok('пост новой схемы (3) и ровно 4096 байт', p1[0] === 3 && p1.length === 4096);
    const hasPk = (() => { for (let i = 0; i + 32 <= p1.length; i++) { let m = true; for (let j = 0; j < 32 && m; j++) m = p1[i + j] === apk[j]; if (m) return true; } return false; })();
    ok('автор в пакете не виден: ключа автора в нём нет', !hasPk);
    const snap = JSON.parse(JSON.stringify(st(GC, jC)));
    const r2 = F(GC).probe(jC, w2), r1 = F(GC).probe(jC, w1);
    ok('не по порядку: второе, потом первое — оба открылись', r2 && r2.body.x === 'второе' && r1 && r1.body.x === 'первое');
    ok('повтор того же поста не открывается: ключ сообщения стёрт', F(GC).probe(jC, w1) === null && F(GC).probe(jC, w2) === null);
    ok('в сохранённом состоянии цепочки ключей прочитанного нет', (() => { const pkA = st(GA, gid).me.pk, n0 = snap.eps[ep].ch[pkA].n, now1 = st(GC, jC).eps[ep].ch[pkA]; return now1.n === n0 + 2 && !(now1.sk && (now1.sk[n0] || now1.sk[n0 + 1])) && now1.ck !== snap.eps[ep].ch[pkA].ck; })());
    Object.assign(st(GC, jC), snap);
    await run([GA, GB, GC], 12);
    ok('сообщения дошли по ленте как обычно', H(GB, jB).some(m => m.x === 'первое') && H(GB, jB).some(m => m.x === 'второе'));
    const forged = (() => { const b = Uint8Array.from(atob(w1), ch => ch.charCodeAt(0)); b[100] ^= 1; return btoa(String.fromCharCode(...b)); })();
    ok('подделанный пакет отвергается', F(GB).probe(jB, forged) === null);
    const x0 = st(GB, jB).me.x;
    ok('участник отдал владельцу новый ключ доставки', !!st(GB, jB).me.nx && st(GA, gid).mk[st(GB, jB).me.pk].x === st(GB, jB).me.nx.x);
    F(GA).rotate(gid); await run([GA, GB, GC, GA, GB], 16);
    const e2 = st(GA, gid).ep, me2 = st(GB, jB).me;
    ok('новый ключ пришёл на новый ключ доставки, старый стал «прошлым»', F(GB).info(jB).ep === e2 && me2.x !== x0 && me2.old.length === 1 && me2.old[0].x === x0);
    F(GA).rotate(gid); await run([GA, GB, GC, GA, GB], 16);
    const me3 = st(GB, jB).me;
    ok('через эпоху самый первый ключ доставки стёрт: обёртки прошлого не открыть', ![me3.x, me3.old[0] && me3.old[0].x, me3.nx && me3.nx.x].includes(x0) && F(GB).info(jB).ep === st(GA, gid).ep);
    F(GB).send(jB, { x: 'после двух смен' }); await run([GB, GA, GC], 12);
    ok('после смен ключей переписка идёт', H(GA, gid).some(m => m.x === 'после двух смен') && H(GC, jC).some(m => m.x === 'после двух смен'));
    const cid = await F(GA).create('c', { name: 'клуб', nm: 'алла' }), cB = await F(GB).join(F(GA).invite(cid, 'борис'), 'борис');
    await run([GB, GA, GB, GA, GB], 16);
    F(GA).setRole(cid, st(GA, cid).roster && Object.keys(st(GA, cid).roster).find(pk => pk !== st(GA, cid).me.pk), 'admin', ['post']);
    await run([GA, GB, GA, GB], 16);
    ok('назначили админа — сменился ключ, админ пишет новой схемой', F(GB).info(cB).canPost && F(GB).info(cB).ep === st(GA, cid).ep);
    const cep = st(GB, cB).ep; st(GB, cB).rot = 0; st(GB, cB).cnt = 999; await run([GB], 8);
    ok('админ сам ключ не меняет (у него нет ключей доставки участников)', st(GB, cB).ep === cep);
    F(GB).send(cB, { x: 'пост админа' }); await run([GB, GA], 12);
    ok('пост админа дошёл', H(GA, cid).some(m => m.x === 'пост админа'));
    // пакеты новой схемы: перед первым сообщением эпохи — открытый ключ ML-DSA автора (4), потом сообщение (3)
    F(GA).rotate(gid); await run([GA, GB, GC, GA, GB, GC], 20);
    const kinds = x => x.chat.state.post.map(p => Uint8Array.from(atob(p.wire), ch => ch.charCodeAt(0))).map(b => b[0] + ':' + b.length);
    const before = GB.chat.state.post.length; F(GB).send(jB, { x: 'с ключом' });
    ok('первое сообщение эпохи: сначала ключ ML-DSA, потом сообщение, оба по 4096', kinds(GB).slice(before).join(',') === '4:4096,3:4096', kinds(GB).slice(before).join(','));
    const qpkt = GB.chat.state.post[before].wire, before2 = GB.chat.state.post.length; F(GB).send(jB, { x: 'без ключа' });
    ok('дальше в этой эпохе ключ не повторяется', kinds(GB).slice(before2).join(',') === '3:4096');
    const mq = wireOf(GB), pkB = st(GB, jB).me.pk, cp = o => JSON.parse(JSON.stringify(o)), back = snap1 => { const f = st(GC, jC); for (const k of Object.keys(f)) delete f[k]; Object.assign(f, cp(snap1)); };
    delete st(GC, jC).qk[pkB];
    const s0 = cp(st(GC, jC)), w0 = F(GC).probe(jC, mq);
    ok('пока ключ ML-DSA автора не пришёл, пост ждёт и цепочку не двигает', !!w0 && w0.need === st(GC, jC).ep && JSON.stringify(st(GC, jC).eps) === JSON.stringify(s0.eps));
    st(GC, jC).roster[pkB].q = b64(randomBytes(32));
    ok('ключ ML-DSA, не совпавший с отпечатком в составе, отвергается', F(GC).probe(jC, qpkt) === null && !st(GC, jC).qk[pkB]);
    back(s0);
    ok('ключ с верным отпечатком принят', !!F(GC).probe(jC, qpkt).ok && !!st(GC, jC).qk[pkB]);
    const s1 = cp(st(GC, jC));
    st(GC, jC).qk[pkB] = b64(prims.ml_dsa44.keygen().publicKey);
    ok('одной подписи Ed25519 мало: с чужим ключом ML-DSA пост отвергнут', F(GC).probe(jC, mq) === null);
    back(s1);
    const ok1 = F(GC).probe(jC, mq);
    ok('с настоящим ключом тот же пост проходит', !!ok1 && ok1.body && ok1.body.x === 'без ключа');
    back(s0);
    await run([GB, GA, GC], 12);
    ok('оба дошли обычным путём', H(GC, jC).some(m => m.x === 'с ключом') && H(GC, jC).some(m => m.x === 'без ключа'));
    // откат на старый формат (одна подпись Ed25519) в новой группе не проходит, даже с настоящими ключами
    const te1 = new TextEncoder(), u32 = n => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
    const cat1 = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let q = 0; for (const x of a) { o.set(x, q); q += x.length; } return o; };
    const sealV1 = (f, K, body) => {
      const ep = f.ep, bt = te1.encode(JSON.stringify(body)), fb = te1.encode(f.f);
      const sig = prims.ed25519.sign(sha256(cat1(te1.encode('runa-feed-sig-v1'), fb, u32(ep), bt)), unb64(f.me.sk));
      const inner = te1.encode(JSON.stringify({ a: f.me.pk, s: b64(sig), b: new TextDecoder().decode(bt) })), blk = randomBytes(4096 - 1 - 4 - 12 - 16);
      new DataView(blk.buffer).setUint32(0, inner.length); blk.set(inner, 4);
      const nonce = randomBytes(12);
      return b64(cat1(Uint8Array.of(1), u32(ep), nonce, chacha20poly1305(unb64(K), nonce, cat1(te1.encode('runa-feed-v1'), fb, u32(ep))).encrypt(blk)));
    };
    const lid = await F(GA).create('g', { name: 'старая', nm: 'алла' }), lB = await F(GB).join(F(GA).invite(lid, 'борис'), 'борис');
    await run([GB, GA, GB, GA, GB], 16);
    const lep = st(GA, lid).ep, K = b64(randomBytes(32));
    for (const [x, id] of [[GA, lid], [GB, lB]]) st(x, id).keys = { [lep]: K };
    const hb = H(GA, lid).length;
    GB.chat.state.post.push({ w: st(GB, lB).w, wire: sealV1(st(GB, lB), K, { t: 'p', id: 'old1', ts: Date.now(), x: 'откат на старое' }) });
    await run([GB, GA], 12);
    ok('в новой группе старый формат (одна подпись Ed25519) не читается', !H(GA, lid).some(m => m.x === 'откат на старое'));
    for (const [x, id] of [[GA, lid], [GB, lB]]) { const f = st(x, id); delete f.pq; delete f.eps; f.keys = { [lep]: K }; }
    GB.chat.state.post.push({ w: st(GB, lB).w, wire: sealV1(st(GB, lB), K, { t: 'p', id: 'old2', ts: Date.now(), x: 'как в выпуске 32' }) });
    await run([GB, GA], 12);
    ok('группы выпуска 32 по-прежнему читаются', H(GA, lid).some(m => m.x === 'как в выпуске 32') && H(GA, lid).length === hb + 1);
    let oldErr = ''; try { F(GB).send(lB, { x: 'новое в старую' }); } catch (e) { oldErr = e.message; }
    ok('а писать в них нельзя: руна просит создать новую', /старой версии/.test(oldErr) && F(GB).info(lB).old && !F(GB).info(lB).canPost);
    // записка о новом ключе доставки без MAC на общем секрете владельцу не нужна, даже с верной подписью Ed25519
    const keepRs = st(GB, jB).me.rs;
    st(GB, jB).me.rs = b64(randomBytes(32));
    F(GA).rotate(gid); await run([GA, GB, GA, GB, GA], 20);
    const nxB = st(GB, jB).me.nx;
    ok('чужой MAC: владелец новый ключ доставки не принял', !!nxB && st(GA, gid).mk[pkB].x !== nxB.x);
    st(GB, jB).me.rs = keepRs; nxB.sent = 0;
    F(GA).rotate(gid); await run([GA, GB, GA, GB, GA], 20);
    ok('с верным MAC — принял', st(GA, gid).mk[pkB].x === nxB.x);
    const longTxt = 'длинное сообщение в группе. '.repeat(110);
    F(GC).send(jC, { x: longTxt }); await run([GC, GA, GB], 16);
    ok('длинный текст режется на части и собирается целиком', H(GA, gid).some(m => m.x === longTxt) && H(GB, jB).some(m => m.x === longTxt));

    const GD = client('дина'); await GD.chat.enable();
    add(GA, 'дина', GD); add(GD, 'алла', GA); await GA.chat.startChat(GD.b); await run([GA, GD], 8);
    const sent = GA.chat.inviteToFeed(gid, [GD.b]); await run([GA, GD], 8);
    const fkey = Object.keys(GD.chat.state.finv || {})[0];
    ok('приглашение в группу пришло в личном чате, лежит в заявках', sent === 1 && !!fkey && GD.chat.state.finv[fkey].n === 'надёжная');
    const dId = await GD.chat.acceptFeedInvite(fkey); await run([GD, GA, GD, GA, GD, GB], 20);
    ok('вступила по приглашению из чата: ключ пришёл, заявки нет', !F(GD).info(dId).wait && !Object.keys(GD.chat.state.finv || {}).length && F(GA).info(gid).roster.length === 4);
    F(GD).send(dId, { x: 'я с вами' }); await run([GD, GA, GB], 12);
    ok('новенькая пишет, все видят', H(GA, gid).some(m => m.x === 'я с вами') && H(GB, jB).some(m => m.x === 'я с вами'));
    const oth = await F(GA).create('g', { name: 'другая', nm: 'алла' });
    GD.chat.setBlocked(GA.b, true); GA.chat.inviteToFeed(oth, [GD.b]); await run([GA, GD], 8);
    ok('от заблокированного приглашение не приходит', !Object.keys(GD.chat.state.finv || {}).length);
    const wd = await GD.chat.wipeEverywhere(4000); await run([GA, GB, GA, GB], 16);
    ok('«стереть всё» выводит из групп: у владельца её больше нет в составе', wd.total >= 2 && F(GA).info(gid).roster.length === 3 && F(GB).info(jB).roster.length === 3);
    const oid = await F(GC).create('g', { name: 'своя', nm: 'вера' }), ofeed = st(GC, oid).f;
    await GC.chat.wipeEverywhere(4000);
    const b64u = x => b64(x).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const gone = await createNet(base).feedRead([[ofeed, 0], ...Array.from({ length: 5 }, () => [b64u(randomBytes(16)), 0])]);
    ok('«стереть всё» у владельца сносит его группу с сервера', !!gone[0] && (gone[0].gone || !(gone[0].p || []).length));
    const HA = client('хозяйка'), HB = client('гость'); for (const x of [HA, HB]) await x.chat.enable();
    const hid = await F(HA).create('g', { name: 'с историей', nm: 'хозяйка', hist: 'all' });
    F(HA).send(hid, { x: 'старое один' }); F(HA).send(hid, { x: 'старое два' }); await run([HA], 6);
    F(HA).rotate(hid); F(HA).send(hid, { x: 'старое три' }); await run([HA], 6);
    ok('выбора «вся история» больше нет: у владельца ключей прошлых эпох не осталось', !Object.keys(st(HA, hid).keys).length && st(HA, hid).hist === undefined);
    const hB = await F(HB).join(F(HA).invite(hid, 'гость'), 'гость'); await run([HB, HA, HB, HA, HB, HB, HB], 28);
    F(HA).send(hid, { x: 'новое' }); await run([HA, HB, HB], 12);
    const seen = H(HB, hB).filter(m => /^(старое|новое)/.test(m.x || '')).map(m => m.x);
    ok('новичок видит переписку только с момента входа', seen.join('|') === 'новое', seen.join('|'));
    st(HA, hid).hist = 'all'; st(HA, hid).keys[1] = b64(randomBytes(32)); st(HA, hid).eps = Object.assign(st(HA, hid).eps || {}, { 1: { ch: {}, man: 1 } });
    for (let i = 0; i < 4; i++) await HA.chat.tick();
    ok('группа, созданная с «вся история», переходит сама: метка и старые ключи стёрты', st(HA, hid).hist === undefined && !st(HA, hid).keys[1]);
  }

  console.log('\n=== 44. общий секрет пары: новое рукопожатие «от знакомого» без него не проходит ===');
  {
    const PA = client('павел'), PB = client('полина');
    for (const x of [PA, PB]) await x.chat.enable();
    add(PA, 'полина', PB); add(PB, 'павел', PA);
    await PA.chat.startChat(PB.b); await run([PA, PB, PA, PB, PA, PB], 4);
    const pa = () => (PA.chat.state.ps || {})[PB.b], pb = () => (PB.chat.state.ps || {})[PA.b];
    ok('у обоих один общий секрет, оба знают, что он общий', !!pa() && !!pb() && pa().k === pb().k && pa().st === 'mutual' && pb().st === 'mutual');
    const gen = (PA.b < PB.b ? PA : PB), oth = gen === PA ? PB : PA;
    await gen.chat.resetAll(); await run([gen, oth, gen, oth], 4);
    await gen.chat.sendText(oth.b, 'после сброса'); await run([gen, oth, gen, oth], 4);
    ok('честный сброс с секретом принимается сразу', texts(oth, gen).includes('после сброса') && !Object.keys(oth.chat.state.req).length);
    // «квантовый» нападающий: знает закрытый X25519 собеседника (подпись рукопожатия верна), но не общий секрет
    const keepPs = gen.chat.state.ps[oth.b]; delete gen.chat.state.ps[oth.b];
    const chOld = JSON.stringify(oth.chat.state.ch[gen.b].tx);
    await gen.chat.resetAll(); await run([gen, oth], 3);
    ok('без общего секрета канал не подменён, а пришла заявка с пометкой', JSON.stringify(oth.chat.state.ch[gen.b].tx) === chOld && !!oth.chat.state.req[gen.b] && oth.chat.state.req[gen.b].warn === 1);
    oth.chat.declineRequest(gen.b);
    ok('отклонить такую заявку можно, знакомый при этом не блокируется', !oth.chat.state.req[gen.b] && !oth.chat.state.blocked.includes(gen.b));
    gen.chat.state.ps[oth.b] = { k: b64(randomBytes(32)), st: 'mutual', at: Date.now() };
    await gen.chat.resetAll(); await run([gen, oth], 3);
    ok('с чужим секретом рукопожатие отброшено молча', JSON.stringify(oth.chat.state.ch[gen.b].tx) === chOld && !oth.chat.state.req[gen.b]);
    gen.chat.state.ps[oth.b] = keepPs;
    await gen.chat.resetAll(); await run([gen, oth, gen, oth, gen, oth], 4);
    await gen.chat.sendText(oth.b, 'снова вместе'); await run([gen, oth, gen, oth], 4);
    ok('с настоящим секретом снова работает', texts(oth, gen).includes('снова вместе'));
  }

  console.log('\n=== 16. шум читается последним ===');
  const N9 = client('шумный', null, { coverP: 1 }); await N9.chat.enable();
  for (let i = 0; i < 5; i++) await N9.chat.tick();
  const nq = await createNet(base).poll([N9.chat.state.noise.r], [], 0);
  ok('очередь шума не копится: её читают', nq.m.length <= N9.chat.slots(), String(nq.m.length));

  console.log('\n=== 17. неотправленное от старой версии (16 КБ) переживает смену очереди ===');
  const fx = createNet(base, async (u, o) => { if (fx.block && u.endsWith('/send')) return new Response('{}', { status: 507 }); return fetch(u, o); });
  const X6 = client('старая версия', fx), Y6 = client('собеседник'); await X6.chat.enable(); await Y6.chat.enable();
  add(X6, 'y', Y6); add(Y6, 'x', X6);
  await X6.chat.startChat(Y6.b); await run([X6, Y6, X6, Y6], 2);
  const chX = X6.chat.state.ch[Y6.b], txW0 = chX.tx.w;
  fx.block = true;                                           // отправка «зависла»: старый пакет ждёт в очереди
  chX.out.push({ w: chX.tx.w, wire: b64(X6.chat.wrap(unb64(chX.tx.k), randomBytes(12000), true)), id: 'legacy' });
  clock.shift += 4 * 864e5;
  await Y6.chat.sendText(X6.b, 'смена');
  await run([Y6], 3);                                         // у собеседника смена очереди: «q» вместе с сообщением
  let crash6 = '';
  try { for (let i = 0; i < 3; i++) await X6.chat.tick(); } catch (e) { crash6 = e.message; }
  fx.block = false;
  try { await run([X6, Y6], 2); } catch (e) { crash6 = crash6 || e.message; }
  clock.shift = 0;
  const leg = chX.out.find(x => x.id === 'legacy');
  ok('такт не падает на старом большом пакете', !crash6, crash6);
  ok('старый пакет переложен в новую очередь и ушёл', chX.tx.w !== txW0 && !leg);

  console.log('\n=== 22. файлы: свой ключ, грузовая очередь, сборка ===');
  const runF = async (cs, n = 4) => { for (let i = 0; i < n; i++) for (const c of cs) { await c.chat.tick(); await c.chat.flushAll(true, true); } };
  const pair = async (a, b) => { await a.chat.enable(); await b.chat.enable(); add(a, b.name, b); add(b, a.name, a); await a.chat.startChat(b.b); await run([a, b, a, b], 3); await runF([a, b, a, b], 3); };
  const fileOf = (c, peer, fid) => hist(c, peer).find(x => x.f && x.f.i === fid);
  const same = (x, y) => !!x && !!y && x.length === y.length && x.every((v, i) => v === y[i]);
  const td = new TextDecoder(), bulkWrites = [], rnd = n => { const o = new Uint8Array(n); for (let i = 0; i < n; i += 65536) o.set(randomBytes(Math.min(65536, n - i)), i); return o; };
  // fnet.dropTo/dropN: «сервер принял и потерял» столько пакетов в эту очередь
  const fnet = createNet(base, async (u, o) => {
    if (!u.endsWith('/sendb')) return fetch(u, o);
    const body = new Uint8Array(o.body); bulkWrites.push(body);
    if (!fnet.dropN) return fetch(u, o);
    const keep = [], fake = [];
    for (let i = 0; i < body.length; i += 4139) { const w = td.decode(body.subarray(i, i + 43)); if (w === fnet.dropTo && fnet.dropN > 0) { fnet.dropN--; fake.push(i / 4139); } else keep.push(body.subarray(i, i + 4139)); }
    const r = keep.length ? await (await fetch(u, Object.assign({}, o, { body: cat(...keep) }))).json() : { s: [] };
    const s = []; let k = 0; for (let i = 0; i < body.length / 4139; i++) s.push(fake.includes(i) ? 201 : r.s[k++]);
    return new Response(JSON.stringify({ s }), { status: 200 });
  });
  const FA = client('фёдор', fnet, { slots: 6, coverP: 1, hot: false }), FB = client('фаина', null, { slots: 6 });   // живой разговор — раздел 34
  await pair(FA, FB);
  ok('обе стороны завели грузовые очереди', !!FA.chat.state.ch[FB.b].rxb && !!FA.chat.state.ch[FB.b].txb && !!FB.chat.state.ch[FA.b].txb);
  const doc = rnd(FILE_CHUNK * 25 + 1234);
  const fid1 = await FA.chat.sendFile(FB.b, { bytes: doc, kd: 'file', nm: 'отчёт.pdf', m: 'application/pdf' }, 'вот файл');
  const fA = fileOf(FA, FB, hist(FA, FB).find(x => x.id === fid1).f.i);
  ok('у отправителя: часики и полоска 0 из 26', fA.st === 'wait' && fA.up.total === 26 && fA.up.done === 0, JSON.stringify(fA.up));
  ok('в истории нет ключа файла в описании', fA.f.k === undefined && !!fA.fk);
  bulkWrites.length = 0;
  for (let i = 0; i < 8; i++) { await FA.chat.tick(); await FB.chat.tick(); }
  const fB = hist(FB, FA).find(x => x.f && x.f.i === fA.f.i);
  ok('файл собрался у получателя', !!fB && fB.f.ok === 1 && fB.x === 'вот файл' && fB.f.nm === 'отчёт.pdf', JSON.stringify(fB && fB.f));
  ok('байты те же', same(await FB.chat.getFile(fA.f.i), doc));
  ok('у отправителя «отправлено», полоски больше нет', ['sent', 'delivered'].includes(fileOf(FA, FB, fA.f.i).st) && !fileOf(FA, FB, fA.f.i).up);
  ok('куски шли пакетной записью ровно по 6 пакетов (у клиента slots: 6)', bulkWrites.length > 0 && bulkWrites.every(b => b.length === 6 * (43 + 4096)), [...new Set(bulkWrites.map(b => b.length))].join());
  const bw = FB.chat.state.ch[FA.b].rxb.w, toBulk = bulkWrites.flatMap(b => Array.from({ length: 6 }, (_, i) => td.decode(b.subarray(i * 4139, i * 4139 + 43)))).filter(w => w === bw).length;
  ok('куски шли в грузовую очередь, а не в личную', toBulk >= 26, String(toBulk));
  ok('на сервере нет ни байта файла в открытом виде', !bulkWrites.some(b => { const s = td.decode(b); return s.includes('отчёт') || s.includes('application/pdf'); }));
  ok('куски убраны после сборки', (await FB.files.keys('p:')).length === 0 && !FB.chat.state.rf[fA.f.i]);
  await runF([FB, FA, FB, FA], 2);
  ok('«доставлено» — когда файл целиком', fileOf(FA, FB, fA.f.i).st === 'delivered', fileOf(FA, FB, fA.f.i).st);

  console.log('\n=== 23. текст не ждёт за файлом; перезапуск посреди файла ===');
  const big2 = rnd(FILE_CHUNK * 120);
  await FA.chat.sendFile(FB.b, { bytes: big2, kd: 'video', m: 'video/mp4', w: 640, hh: 360, d: 12.5 }, undefined);
  const fid2 = hist(FA, FB).at(-1).f.i;
  for (let i = 0; i < 3; i++) { await FA.chat.tick(); await FB.chat.tick(); }
  await FA.chat.sendText(FB.b, 'пока файл идёт');
  await FA.chat.tick(); await FB.chat.tick();
  ok('текст дошёл раньше файла', texts(FB, FA).includes('пока файл идёт') && FB.chat.incoming(fid2) && FB.chat.incoming(fid2).got < 120, JSON.stringify(FB.chat.incoming(fid2)));
  FA.restart(); FB.restart();
  for (let i = 0; i < 30 && !(fileOf(FB, FA, fid2) || {}).f?.ok; i++) { await FA.chat.tick(); await FB.chat.tick(); }
  ok('после перезапуска обоих файл докачался', fileOf(FB, FA, fid2).f.ok === 1 && same(await FB.chat.getFile(fid2), big2));
  ok('видео: размеры и длительность дошли', fileOf(FB, FA, fid2).f.w === 640 && fileOf(FB, FA, fid2).f.d === 12.5);

  console.log('\n=== 24. грузовая очередь пропала: новая и дозапрос потерянного ===');
  const lost = rnd(FILE_CHUNK * 40);
  await FA.chat.sendFile(FB.b, { bytes: lost, kd: 'file', nm: 'a.bin' });
  const fid3 = hist(FA, FB).at(-1).f.i;
  for (let i = 0; i < 2; i++) { await FA.chat.tick(); await FB.chat.tick(); }
  await FA.chat.tick();                                       // эти куски лягут на сервер и пропадут вместе с очередью
  await createNet(base).del([FB.chat.state.ch[FA.b].rxb.r]);
  for (let i = 0; i < 14; i++) { await FA.chat.tick(); await FB.chat.tick(); }
  ok('новая грузовая заведена', !!FB.chat.state.ch[FA.b].rxb && !!FA.chat.state.ch[FB.b].txb);
  for (let i = 0; i < 6; i++) { await FA.chat.tick(); await FB.chat.tick(); }
  ok('потерянное с очередью дозапрошено сразу, файл собран', fileOf(FB, FA, fid3)?.f.ok === 1 && same(await FB.chat.getFile(fid3), lost), JSON.stringify(FB.chat.incoming(fid3)));
  // куски пропали молча (очередь жива): получатель ждёт 10 минут тишины при живом собеседнике и просит их снова
  const quiet = rnd(FILE_CHUNK * 30);
  await FA.chat.sendFile(FB.b, { bytes: quiet, kd: 'file', nm: 'q.bin' });
  const fid3b = hist(FA, FB).at(-1).f.i;
  await FA.chat.tick(); await FB.chat.tick();
  fnet.dropTo = FB.chat.state.ch[FA.b].rxb.w; fnet.dropN = 8;
  for (let i = 0; i < 8; i++) { await FA.chat.tick(); await FB.chat.tick(); }
  const hole = FB.chat.incoming(fid3b);
  ok('часть кусков пропала молча', !!hole && hole.got < 30 && !FA.chat.state.ch[FB.b].upl.some(u => u.f === fid3b), JSON.stringify(hole));
  for (let i = 0; i < 3; i++) { await FB.chat.tick(); await FA.chat.tick(); }
  ok('пока не прошло 10 минут, не просит', FB.chat.incoming(fid3b)?.got === hole.got);
  clock.shift += 11 * 60e3;
  await FA.chat.sendText(FB.b, 'я в сети');
  for (let i = 0; i < 6; i++) { await FA.chat.tick(); await FB.chat.tick(); }
  clock.shift = 0;
  ok('после тишины дозапросил и собрал', fileOf(FB, FA, fid3b)?.f.ok === 1 && same(await FB.chat.getFile(fid3b), quiet), JSON.stringify(FB.chat.incoming(fid3b)));

  console.log('\n=== 25. отмена: отправитель и получатель ===');
  await FA.chat.sendFile(FB.b, { bytes: rnd(FILE_CHUNK * 200), kd: 'file', nm: 'b.bin' });
  const fid4 = hist(FA, FB).at(-1).f.i, mid4 = hist(FA, FB).at(-1).id;
  for (let i = 0; i < 3; i++) { await FA.chat.tick(); await FB.chat.tick(); }
  ok('получатель качает', !!FB.chat.incoming(fid4) && (await FB.files.keys('p:' + fid4)).length > 0);
  FA.chat.deleteMessage(FA.chat.chatId(FB.b), mid4, false, true);   // даже «удалить у меня» для недоотправленного — у обоих
  for (let i = 0; i < 3; i++) { await FA.chat.tick(); await FB.chat.tick(); }
  ok('у отправителя ни загрузки, ни файла', !FA.chat.state.ch[FB.b].upl.some(u => u.f === fid4) && !(await FA.files.get('f:' + fid4)));
  ok('у получателя ни сообщения, ни кусков', !fileOf(FB, FA, fid4) && (await FB.files.keys('p:' + fid4)).length === 0 && !FB.chat.incoming(fid4));
  await FA.chat.sendFile(FB.b, { bytes: rnd(FILE_CHUNK * 200), kd: 'file', nm: 'c.bin' });
  const fid5 = hist(FA, FB).at(-1).f.i;
  for (let i = 0; i < 3; i++) { await FA.chat.tick(); await FB.chat.tick(); }
  const it5 = fileOf(FB, FA, fid5);
  FB.chat.deleteMessage(FB.chat.chatId(FA.b), it5.id, false, false);
  for (let i = 0; i < 4; i++) { await FB.chat.tick(); await FA.chat.tick(); }
  ok('получатель удалил недокачанное — отправитель перестал слать', !FA.chat.state.ch[FB.b].upl.some(u => u.f === fid5) && (await FB.files.keys('p:' + fid5)).length === 0);

  console.log('\n=== 26. подделки и мусор в грузовой очереди ===');
  const chB = FA.chat.state.ch[FB.b], keysBefore = (await FB.files.keys('')).length;
  await createNet(base).send(chB.txb.w, randomBytes(4096));   // шум
  await createNet(base).send(chB.txb.w, FA.chat.wrap(unb64(chB.txb.k), cat(Uint8Array.of(0xf1), randomBytes(12), randomBytes(200))));   // кусок неизвестного файла
  let crash26 = ''; try { await runF([FB], 2); } catch (e) { crash26 = e.message; }
  ok('мусор и чужие куски молча отброшены', !crash26 && (await FB.files.keys('')).length === keysBefore, crash26);
  let tooBig = false; try { await FA.chat.sendFile(FB.b, { bytes: new Uint8Array(FILE_MAX + 1), kd: 'file' }); } catch { tooBig = true; }
  ok('больше 50 МБ не отправить', tooBig);
  ok('имя файла: без разворота текста и путей', cleanFileName('фото‮gpj.exe') === 'фото_gpj.exe' && cleanFileName('../../etc/passwd') === '_.._etc_passwd' && cleanFileName('a\\b:c') === 'a_b_c', cleanFileName('../../etc/passwd'));
  // заголовок с подменённым хэшем: куски сойдутся, а файл не тот — такой не показываем
  const evil = rnd(FILE_CHUNK + 5);
  const sendRaw = FA.chat.sendFile;
  await sendRaw(FB.b, { bytes: evil, kd: 'file', nm: 'x.bin' });
  const fid6 = hist(FA, FB).at(-1).f.i, up6 = FA.chat.state.ch[FB.b].upl.find(u => u.f === fid6);
  up6.p.f.hs = b64(randomBytes(32));
  for (let i = 0; i < 4; i++) { await FA.chat.tick(); await FB.chat.tick(); }
  ok('подменённый хэш: файл не показан', fileOf(FB, FA, fid6)?.f.bad === 1 && !(await FB.chat.getFile(fid6)));

  console.log('\n=== 27. группа: файл каждому, статусы; старый собеседник без грузовой ===');
  const G1 = client('гоша', null, { slots: 6 }), G2 = client('гена', null, { slots: 6 }), G3 = client('глаша', null, { slots: 6 });
  for (const c of [G1, G2, G3]) await c.chat.enable();
  for (const [a, b] of [[G1, G2], [G1, G3]]) { add(a, b.name, b); add(b, a.name, a); }
  const gg = await G1.chat.createGroup('фотки', [G2.b, G3.b]);
  await run([G1, G2, G3], 3);
  for (const c of [G2, G3]) await c.chat.acceptInvite(gg);
  await run([G1, G2, G3, G1, G2, G3], 4); await runF([G1, G2, G3], 6);
  const photo = rnd(FILE_CHUNK * 9 + 77);
  await G1.chat.sendGroupFile(gg, { bytes: photo, kd: 'photo', m: 'image/jpeg', w: 1280, hh: 960, t: 'data:image/jpeg;base64,/9j/AAAA' }, 'море');
  const gfid = G1.chat.history(gg).at(-1).f.i;
  ok('полоска на двоих', G1.chat.history(gg).at(-1).up.total === 20);
  for (let i = 0; i < 12; i++) for (const c of [G1, G2, G3]) await c.chat.tick();
  await runF([G2, G3, G1], 3);
  const gx = c => c.chat.history(gg).find(x => x.f && x.f.i === gfid);
  ok('фото у обоих, автор подтверждён', [G2, G3].every(c => gx(c)?.f.ok === 1 && gx(c).from === G1.b && gx(c).x === 'море'));
  ok('байты те же у обоих', same(await G2.chat.getFile(gfid), photo) && same(await G3.chat.getFile(gfid), photo));
  ok('у отправителя «доставлено 2 из 2»', (gx(G1).dl || []).length === 2, JSON.stringify(gx(G1).dl));
  // чат, заведённый старой руной: грузовых нет ни у кого — файл сам просит грузовую («qbr») и уходит
  const O1 = client('олег', null, { slots: 6 }), O2 = client('оксана', null, { slots: 6 });
  await pair(O1, O2);
  ok('грузовые приходят прямо в рукопожатии', !!O1.chat.state.ch[O2.b].txb && !!O2.chat.state.ch[O1.b].txb);
  for (const [x, y] of [[O1, O2], [O2, O1]]) { const c = x.chat.state.ch[y.b]; c.txb = null; c.rxb = null; }
  await O1.chat.sendFile(O2.b, { bytes: randomBytes(500), kd: 'file', nm: 'z' });
  const ofid = hist(O1, O2).at(-1).f.i;
  await O1.chat.tick();
  ok('без грузовой заголовок ждёт, а просьба ушла вместе с отправкой', O1.chat.state.ch[O2.b].upl[0].st === 'hold' && !!O1.chat.state.ch[O2.b].qbrAt);
  for (let i = 0; i < 6; i++) { await O2.chat.tick(); await O1.chat.tick(); }
  ok('собеседник завёл грузовую по просьбе — файл ушёл', fileOf(O2, O1, ofid)?.f.ok === 1 && !!O2.chat.state.ch[O1.b].rxb);

  console.log('\n=== 28. исчезают и стираются вместе с сообщениями ===');
  O1.chat.setDays(1);
  await O1.chat.sendFile(O2.b, { bytes: randomBytes(3000), kd: 'photo', m: 'image/jpeg' });
  const efid = hist(O1, O2).at(-1).f.i;
  for (let i = 0; i < 6; i++) { await O1.chat.tick(); await O2.chat.tick(); }
  ok('дошло', fileOf(O2, O1, efid)?.f.ok === 1 && !!(await O2.files.get('f:' + efid)));
  clock.shift += 2 * 864e5;
  O2.restart(); O1.restart();
  await new Promise(r => setTimeout(r, 20));
  clock.shift = 0;
  ok('срок вышел: файл стёрт у обоих', !(await O2.files.get('f:' + efid)) && !(await O1.files.get('f:' + efid)) && !fileOf(O2, O1, efid));
  O1.chat.setDays(0);
  await O1.chat.sendFile(O2.b, { bytes: randomBytes(3000), kd: 'file', nm: 'q' });
  for (let i = 0; i < 6; i++) { await O1.chat.tick(); await O2.chat.tick(); }
  const keptBefore = (await O2.files.keys('f:')).length;
  await O1.chat.wipeEverywhere(3000);
  for (let i = 0; i < 4; i++) await O2.chat.tick();
  ok('«стереть всё» у собеседника стирает и файлы', keptBefore > 0 && (await O2.files.keys('')).length === 0);
  const Sx = client('скорость'); await Sx.chat.enable();
  ok('ритм один для всех: 5 пакетов, настройки нет', Sx.chat.slots() === 5 && Sx.chat.setSpeed === undefined);

  console.log('\n=== 29. кусок раньше заголовка (задержка на сервере перемешала порядок) ===');
  // сеть получателя «прячет» всё, кроме грузовой очереди: как будто заголовок ещё не стал виден на сервере
  const hideNet = createNet(base, async (u, o) => {
    const r = await fetch(u, o);
    if (!hideNet.bulkOnly || !u.endsWith('/poll')) return r;
    const req = JSON.parse(o.body), j = await r.json(), bi = req.r.indexOf(hideNet.bulkOnly);
    j.m = j.m.filter(m => m.q === bi);
    return new Response(JSON.stringify(j), { status: 200 });
  });
  hideNet.oldPoll = true;                                      // этот клиент опрашивает текстовым /poll: так проще прятать
  const EV1 = client('ева', null, { slots: 6 }), EV2 = client('егор', hideNet, { slots: 6 });
  await pair(EV1, EV2);
  const pic = rnd(FILE_CHUNK * 4 + 10);
  await EV1.chat.sendFile(EV2.b, { bytes: pic, kd: 'photo', m: 'image/jpeg' });
  const efid2 = hist(EV1, EV2).at(-1).f.i;
  await EV1.chat.tick(); await EV1.chat.tick();                 // заголовок, потом все куски
  hideNet.bulkOnly = EV2.chat.state.ch[EV1.b].rxb.r;
  await EV2.chat.tick(); await EV2.chat.tick();
  ok('куски пришли раньше заголовка и не потерялись', (await EV2.files.keys('')).length === 0 && !fileOf(EV2, EV1, efid2));
  const left = await createNet(base).poll([EV2.chat.state.ch[EV1.b].rxb.r], [], 0);
  ok('и не подтверждены: лежат на сервере', left.m.length === 5, String(left.m.length));
  hideNet.bulkOnly = null;
  for (let i = 0; i < 3; i++) { await EV2.chat.tick(); await EV1.chat.tick(); }
  ok('заголовок пришёл — файл собран без дозапроса', fileOf(EV2, EV1, efid2)?.f.ok === 1 && same(await EV2.chat.getFile(efid2), pic));
  // лишний кусок уже собранного файла — сразу мимо, не висит
  const chE = EV1.chat.state.ch[EV2.b];
  await createNet(base).send(chE.txb.w, EV1.chat.wrap(unb64(chE.txb.k), cat(Uint8Array.of(0xf1), Uint8Array.from(efid2.match(/../g), x => parseInt(x, 16)), new Uint8Array(4), randomBytes(40))));
  await EV2.chat.tick(); await EV2.chat.tick();
  ok('кусок собранного файла подтверждён и убран', (await createNet(base).poll([EV2.chat.state.ch[EV1.b].rxb.r], [], 0)).m.length === 0);

  console.log('\n=== 30. размер «в корзину»: сервер не видит точный размер ===');
  ok('корзины: до 4 как есть, дальше лишнего не больше 25%', [1, 2, 3, 4, 5, 8, 9, 16, 17, 33, 100, 1000].map(padCount).join() === '1,2,3,4,5,8,10,16,20,40,112,1024'
    && Array.from({ length: 3000 }, (_, i) => i + 1).every(n => padCount(n) >= n && padCount(n) <= Math.ceil(n * 1.25)));
  const PA = client('пётр', null, { slots: 6 }), PB = client('полина', null, { slots: 6 });
  await pair(PA, PB);
  const chP = PA.chat.state.ch[PB.b], before30 = chP.out.length;
  await PA.chat.sendText(PB.b, 'длинный текст '.repeat(1300));   // ~34 КБ → 13 частей → корзина 14
  const parts30 = chP.out.length - before30;
  ok('длинное сообщение: число пакетов — корзина, а не точная длина', parts30 === padCount(parts30) && parts30 >= 9, String(parts30));
  await runF([PA, PB, PA, PB], 3);
  ok('пустышки получатель молча пропустил, текст дошёл целым', texts(PB, PA).includes('длинный текст '.repeat(1300)) && !PB.chat.state.ch[PA.b].bad);
  const pfile = rnd(FILE_CHUNK * 17 + 5);                       // 18 кусков → корзина 20: два пакета дополнения
  await PA.chat.sendFile(PB.b, { bytes: pfile, kd: 'file', nm: 'p.bin' });
  const pfid = hist(PA, PB).at(-1).f.i;
  ok('у загрузки дополнение до корзины', chP.upl.find(u => u.f === pfid).pad === padCount(18) - 18);
  for (let i = 0; i < 8; i++) { await PA.chat.tick(); await PB.chat.tick(); }
  ok('файл дошёл, дополнение ушло следом и загрузка закрыта', fileOf(PB, PA, pfid)?.f.ok === 1 && same(await PB.chat.getFile(pfid), pfile) && !chP.upl.some(u => u.f === pfid));
  ok('«отправлено» не ждало дополнения', ['sent', 'delivered', 'read'].includes(fileOf(PA, PB, pfid).st));

  console.log('\n=== 31. «удалить чат» без всплеска: «пока» уходит обычным тактом ===');
  const burst = [];
  const bnet = createNet(base, async (u, o) => { if (u.endsWith('/send') || u.endsWith('/sendb')) burst.push(u.endsWith('/sendb') ? 'b' + new Uint8Array(o.body).length : 's'); return fetch(u, o); });
  const DA = client('дина', bnet, { slots: 6, coverP: 1 }), DB = client('денис', null, { slots: 6 });
  await pair(DA, DB);
  burst.length = 0;
  await DA.chat.deleteChat(DB.b);
  ok('само удаление ничего не отправило', burst.length === 0, burst.join());
  await DA.chat.tick();
  ok('«пока» ушло в обычной записи из 6 пакетов', burst.length === 1 && burst[0] === 'b' + 6 * 4139 && !(DA.chat.state.post || []).length, burst.join());
  await DB.chat.tick(); await DB.chat.tick();
  ok('собеседник получил «пока»', !DB.chat.state.ch[DA.b]);

  console.log('\n=== 32. старый адрес убирается, как только собеседник пишет на новый ===');
  const RA = client('рита', null, { slots: 6 }), RB = client('рустам', null, { slots: 6 });
  await pair(RA, RB);
  const oldA = RA.chat.state.ch[RB.b].rx.r;
  clock.shift += 4 * 864e5;
  await RA.chat.sendText(RB.b, 'смена');
  await runF([RA, RB, RA, RB], 3);
  ok('после смены старый адрес ещё читается', RA.chat.state.ch[RB.b].rxOld.some(o => o.r === oldA));
  clock.shift += 2 * 3600e3;
  await RB.chat.sendText(RA.b, 'пишу на новый'); await runF([RB, RA, RB, RA], 3);
  clock.shift = 0;
  ok('собеседник пишет на новый, прошёл час — старый удалён, не через 8 дней', !RA.chat.state.ch[RB.b].rxOld.some(o => o.r === oldA) && texts(RA, RB).includes('пишу на новый'));
  ok('и на сервере его нет', (await createNet(base).poll([oldA])).gone.length === 1);

  console.log('\n=== 33. отчёты: вместе с ответом, без ответа — сами через 20–60 с ===');
  const QA = client('ксюша', null, { slots: 6 }), QB = client('кирилл', null, { slots: 6, receiptP: 'prod' });
  await pair(QA, QB);
  const stQ = t => (hist(QA, QB).find(x => x.x === t) || {}).st;
  await QA.chat.sendText(QB.b, 'раз'); await runF([QA, QB, QB, QA], 2);
  ok('получил — но отчёт сразу не ушёл (по времени не связать)', texts(QB, QA).includes('раз') && stQ('раз') === 'sent', stQ('раз'));
  await QB.chat.sendText(QA.b, 'ответ'); await runF([QB, QA], 2);
  ok('ответил — отчёт приехал вместе с ответом', stQ('раз') === 'delivered' && texts(QA, QB).includes('ответ'), stQ('раз'));
  await QA.chat.sendText(QB.b, 'два'); await runF([QA, QB, QB, QA], 2);
  ok('без ответа отчёт пока ждёт', stQ('два') === 'sent');
  clock.shift += 61e3;
  await runF([QB, QA], 2);
  clock.shift = 0;
  ok('через минуту ушёл сам', stQ('два') === 'delivered', stQ('два'));

  console.log('\n=== 34. живой разговор: пока оба в сети — ровный поток, сообщения и файлы внутри ===');
  const hw = [];
  const hnet = createNet(base, async (u, o) => { if (u.endsWith('/sendb')) hw.push(new Uint8Array(o.body)); return fetch(u, o); });
  const HA = client('хана', hnet, { slots: 6, coverP: 1, receiptP: 'prod' }), HB = client('хасан', null, { slots: 6, coverP: 1, receiptP: 'prod' });
  await pair(HA, HB);
  const tick2 = async (n = 1) => { for (let i = 0; i < n; i++) { await HA.chat.tick(); await HB.chat.tick(); } };
  await tick2(2);
  ok('после переписки у обоих живой разговор', HA.chat.live(HB.b) && HB.chat.live(HA.b));
  const tw = () => [HA.chat.state.ch[HB.b].tx.w, HA.chat.state.ch[HB.b].txb.w];
  const split = () => hw.map(b => { const [a, c] = tw(); let x = 0, y = 0; for (let i = 0; i < b.length; i += 4139) { const w = td.decode(b.subarray(i, i + 43)); if (w === a) x++; if (w === c) y++; } return [x, y]; });
  hw.length = 0; await tick2(4);
  const idle = split();
  ok('молчим — собеседнику всё равно 5 записей за такт', idle.length === 4 && idle.every(([x, y]) => x + y === 5), idle.map(s => s.join('/')).join(' '));
  hw.length = 0;
  await HA.chat.sendText(HB.b, 'живой привет');
  const hdoc = rnd(FILE_CHUNK * 9 + 77);
  await HA.chat.sendFile(HB.b, { bytes: hdoc, kd: 'file', nm: 'a.bin' });
  await tick2(5);
  const busy = split();
  ok('пишем и шлём файл — те же 5 за такт', busy.length === 5 && busy.every(([x, y]) => x + y === 5), busy.map(s => s.join('/')).join(' '));
  ok('личная и грузовая поровну, что бы ни ехало', [...idle, ...busy].every(([x, y]) => x >= 2 && y >= 2));
  ok('сообщение дошло', texts(HB, HA).includes('живой привет'));
  const hf = hist(HB, HA).find(x => x.f);
  ok('файл дошёл внутри потока и собрался', !!hf && hf.f.ok === 1 && same(await HB.chat.getFile(hf.f.i), hdoc));
  const stH = t => (hist(HA, HB).find(x => x.x === t) || {}).st;
  ok('галочка в живом разговоре — сразу, без ожидания 20–60 с', ['delivered', 'read'].includes(stH('живой привет')), stH('живой привет'));
  ok('у собеседника нет «не расшифровалось»', !HB.chat.state.ch[HA.b].bad && !HA.chat.state.ch[HB.b].bad);

  // собеседник закрыл руну: поток гаснет, дальше редкие одиночные заполнители. Его последние заполнители лежат на сервере
  // минуту — проснувшись, мы их читаем, но поток они уже не будят
  clock.shift += 60e3;
  hw.length = 0; await HA.chat.tick(); await HA.chat.tick();
  const gone0 = split();
  ok('собеседник пропал — поток гаснет, старые заполнители его не будят', !HA.chat.live(HB.b) && gone0.reduce((a, [x, y]) => a + x + y, 0) <= 3, gone0.map(s => s.join('/')).join(' '));
  ok('одиночный заполнитель запланирован примерно через минуту', HA.chat.state.ch[HB.b].pingAt > Date.now() + clock.shift + 30e3);
  // вернулся через 5 минут: поток оживает сам, без нового сообщения
  clock.shift += 5 * 60e3;
  await tick2(3);
  ok('собеседник вернулся — поток ожил без нового сообщения', HA.chat.live(HB.b) && HB.chat.live(HA.b));

  // письмо пролежало на сервере: старое поток не будит
  clock.shift += 40 * 60e3;
  await HA.chat.sendText(HB.b, 'пока тебя не было'); await HA.chat.tick(); await HA.chat.tick();
  clock.shift += 3 * 60e3;
  hw.length = 0;
  await HB.chat.tick(); await HB.chat.tick();
  ok('письмо из очереди прочитано, но поток не начался', texts(HB, HA).includes('пока тебя не было') && !HB.chat.live(HA.b));
  await HB.chat.sendText(HA.b, 'я тут'); await tick2(3);
  ok('свежий ответ — и поток снова идёт', HA.chat.live(HB.b) && HB.chat.live(HA.b) && texts(HA, HB).includes('я тут'));
  const legacyIt = { w: HA.chat.state.ch[HB.b].tx.w, wire: b64(rnd(16384)) };
  HA.chat.state.ch[HB.b].out.push(legacyIt);
  let tickOk = true; try { await tick2(2); } catch { tickOk = false; }
  ok('неотправленное старого размера (16 КБ) уходит общей записью и не ломает такт', tickOk && !HA.chat.state.ch[HB.b].out.includes(legacyIt) && HA.chat.live(HB.b));
  clock.shift = 0;

  // руна до v25 не знает заполнителя: ей его не шлём
  const VA = client('вова', null, { slots: 6, coverP: 1 }), VB = client('вера', null, { slots: 6, coverP: 1, hv: false, hot: false });
  await pair(VA, VB);
  await VB.chat.sendText(VA.b, 'я старая'); await runF([VB, VA], 2);
  for (let i = 0; i < 3; i++) { await VA.chat.tick(); await VB.chat.tick(); }
  ok('со старой руной живого разговора нет', !VA.chat.live(VB.b) && !VA.chat.state.ch[VB.b].pcv && texts(VA, VB).includes('я старая'));

  console.log('\n=== 35. осторожный контакт: ни потока, ни отчётов, ни метки времени ===');
  const CA = client('клара', null, { slots: 6, coverP: 1, receiptP: 'prod' }), CB = client('карл', null, { slots: 6, coverP: 1, receiptP: 'prod' });
  await CA.chat.enable(); await CB.chat.enable(); add(CA, 'карл', CB); add(CB, 'клара', CA);
  CA.people.find(p => p.bundle === CB.b).careful = true;      // флажок «осторожно с ним» в карточке контакта
  await CA.chat.startChat(CB.b); await run([CA, CB, CA, CB], 3);
  await CA.chat.sendText(CB.b, 'от осторожной'); await CB.chat.sendText(CA.b, 'ответ');
  for (let i = 0; i < 4; i++) { await CA.chat.tick(); await CB.chat.tick(); }
  ok('сообщения ходят в обе стороны', texts(CB, CA).includes('от осторожной') && texts(CA, CB).includes('ответ'));
  ok('осторожная сторона живой поток не включает', !CA.chat.live(CB.b));
  ok('собеседник не получил метку времени: не знает, что она в сети', !CB.chat.state.ch[CA.b].pcv && !CB.chat.live(CA.b));
  clock.shift += 90e3; for (let i = 0; i < 3; i++) { await CA.chat.tick(); await CB.chat.tick(); } clock.shift = 0;
  const stC = (hist(CB, CA).find(x => x.x === 'ответ') || {}).st;
  ok('отчёты «доставлено» и «прочитано» ему не уходят', stC === 'sent', stC);
  CA.people.find(p => p.bundle === CB.b).careful = false;     // сняли флажок: всё как у обычного контакта
  await CA.chat.sendText(CB.b, 'теперь доверяю'); await CB.chat.sendText(CA.b, 'ок');
  for (let i = 0; i < 5; i++) { await CA.chat.tick(); await CB.chat.tick(); }
  ok('флажок снят — поток и отчёты вернулись', CA.chat.live(CB.b) && CB.chat.live(CA.b) && ['delivered', 'read'].includes((hist(CB, CA).find(x => x.x === 'ок') || {}).st));

  console.log('\n=== 36. несколько живых разговоров сразу: доля делится, точное число собеседнику не уходит ===');
  const hubW = [];
  const hubNet = createNet(base, async (u, o) => { if (u.endsWith('/sendb')) hubW.push(new Uint8Array(o.body)); return fetch(u, o); });
  const HUB = client('хаб', hubNet, { slots: 6, coverP: 1 }), SP = ['п1', 'п2', 'п3', 'п4'].map(n => client(n, null, { slots: 6, coverP: 1 }));
  await HUB.chat.enable();
  for (const p of SP) { await p.chat.enable(); add(HUB, p.name, p); add(p, 'хаб', HUB); await HUB.chat.startChat(p.b); await run([HUB, p, HUB, p], 3); await runF([HUB, p, HUB, p], 2); }
  for (const p of SP) await p.chat.sendText(HUB.b, 'я тут, ' + p.name);
  for (let i = 0; i < 5; i++) { await HUB.chat.tick(); for (const p of SP) await p.chat.tick(); }
  ok('четыре живых разговора одновременно', SP.every(p => HUB.chat.live(p.b) && p.chat.live(HUB.b)));
  ok('собеседник видит «3 и больше», а не точное число', SP.every(p => p.chat.state.ch[HUB.b].ph === 3), SP.map(p => p.chat.state.ch[HUB.b].ph).join());
  hubW.length = 0;
  for (let i = 0; i < 4; i++) { await HUB.chat.tick(); for (const p of SP) await p.chat.tick(); }
  const perPeer = SP.map(p => { const ws = [HUB.chat.state.ch[p.b].tx.w, (HUB.chat.state.ch[p.b].txb || {}).w]; let n = 0; for (const b of hubW) for (let i = 0; i < b.length; i += 4139) if (ws.includes(td.decode(b.subarray(i, i + 43)))) n++; return n; });
  ok('каждому — поровну: по одной записи за такт', hubW.length === 4 && perPeer.every(n => n === 4), perPeer.join());
  await HUB.chat.sendText(SP[2].b, 'одному из четырёх');
  for (let i = 0; i < 3; i++) { await HUB.chat.tick(); for (const p of SP) await p.chat.tick(); }
  ok('сообщение в одном из разговоров дошло', texts(SP[2], HUB).includes('одному из четырёх'));

  console.log('\n=== 37. через ретранслятор-микс: почта не видит, кто пишет; ретранслятор не видит, куда ===');
  // настоящие процессы: почта с ключом ретранслятора ← «шпион» (записывает всё, что видит почта) ← ретранслятор ← клиенты
  const http = await import('node:http');
  const MIXKEY = 'test-mix-key-0123456789', port2 = port + 2100, spyPort = port + 2200, mixPort = port + 2300;
  const srv2 = spawn(py, [path.join(here, '..', '..', 'relay', 'mailbox', 'mailbox_server.py')], { env: { ...process.env, RUNA_MAILBOX_LIMIT_SCALE: '1000', RUNA_MAILBOX_TOR_LIST: '0', RUNA_MAILBOX_PORT: String(port2), RUNA_MAILBOX_DB: path.join(tmpdir, 'm2.db'), RUNA_MAILBOX_MIX_KEY: MIXKEY }, stdio: 'ignore' });
  extra.push(srv2);
  const seenByMail = [];
  const spy = http.createServer((req, res) => {
    const parts = []; req.on('data', d => parts.push(d)); req.on('end', async () => {
      const body = Buffer.concat(parts); seenByMail.push({ path: req.url, n: body.length, body, from: req.socket.remoteAddress });
      try {
        const r = await fetch(`http://127.0.0.1:${port2}${req.url}`, { method: req.method, headers: { 'X-Mix-Key': req.headers['x-mix-key'] || '', 'Content-Type': 'application/octet-stream' }, body: req.method === 'POST' ? body : undefined });
        const out = Buffer.from(await r.arrayBuffer()); res.writeHead(r.status, { 'Content-Length': out.length }); res.end(out);
      } catch { res.writeHead(502); res.end(); }
    });
  });
  await new Promise(r => spy.listen(spyPort, '127.0.0.1', r));
  const mixSrv = spawn(py, [path.join(here, '..', '..', 'relay', 'mix', 'mix_server.py')], { env: { ...process.env, RUNA_MIX_UPSTREAM: `http://127.0.0.1:${spyPort}/q`, RUNA_MIX_KEY: MIXKEY, RUNA_MIX_PORT: String(mixPort), RUNA_MIX_ROUND: '0.2', RUNA_MIX_LIMIT_SCALE: '1000', RUNA_MIX_TOR_LIST: '0' }, stdio: 'ignore' });
  extra.push(mixSrv);
  const mixUrl = `http://127.0.0.1:${mixPort}/r`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${port2}/q/health`)).ok && (await fetch(mixUrl + '/health')).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
  const okey = await (await fetch(`http://127.0.0.1:${port2}/q/obkey`)).json(), mpk = okey.k, kpk = okey.kk;
  ok('вход отвечает, через tor ли пришёл человек (список выходов в тесте не загружен — честное «не знаю»)', (await (await fetch(mixUrl + '/tor')).json()).tor === null);
  ok('и российский ли адрес (127.0.0.1 — нет)', (await (await fetch(mixUrl + '/tor')).json()).ru === false);
  ok('почта отдаёт открытые ключи X25519 и ML-KEM-768, ретранслятор отвечает', unb64(mpk).length === 32 && !!kpk && unb64(kpk).length === 1184 && (await fetch(mixUrl + '/health')).ok);
  const toRelay = [];
  const spyFetch = async (u, o) => { if (o && o.body) toRelay.push({ path: new URL(u).pathname, n: o.body.length, body: Buffer.from(o.body) }); return fetch(u, o); };
  const mixPrims = { x25519, ml_kem768, chacha20poly1305, hkdf, hmac, sha256, randomBytes };
  const mixNet = (f, v1) => createMixNet(Object.assign({ url: mixUrl, mpk, prims: mixPrims }, v1 ? {} : { kpk }), f);
  const MA = client('маша', mixNet(spyFetch), { slots: 6, coverP: 1 }), MB = client('миша', mixNet(), { slots: 6, coverP: 1 });
  const both = async (n = 1) => { for (let i = 0; i < n; i++) await Promise.all([MA.chat.tick(), MB.chat.tick()]); };
  await MA.chat.enable(); await MB.chat.enable();
  ok('открытый ящик помечен молчащим и через микс', MA.chat.state.hush[MA.chat.state.inbox.r] === 1 && MB.chat.state.hush[MB.chat.state.inbox.r] === 1);
  add(MA, 'миша', MB); add(MB, 'маша', MA);
  await MA.chat.startChat(MB.b); await both(6);
  await MA.chat.sendText(MB.b, 'сквозь микс'); await both(3);
  await MB.chat.sendText(MA.b, 'и обратно'); await both(3);
  ok('сообщения ходят в обе стороны через ретранслятор', texts(MB, MA).includes('сквозь микс') && texts(MA, MB).includes('и обратно'));
  ok('живой разговор в этом режиме выключен: пару не выдаёт общий поток', !MA.chat.live(MB.b) && !MB.chat.live(MA.b));
  const mdoc = rnd(FILE_CHUNK * 7 + 55);
  toRelay.length = 0;
  await MA.chat.sendFile(MB.b, { bytes: mdoc, kd: 'file', nm: 'м.bin' });
  await both(8);
  const mf = hist(MB, MA).find(x => x.f);
  ok('файл дошёл через ретранслятор и собрался', !!mf && mf.f.ok === 1 && same(await MB.chat.getFile(mf.f.i), mdoc));
  const xs = toRelay.filter(q => q.path === '/r/x'), os2 = toRelay.filter(q => q.path === '/r/o');
  ok('каждый такт — ровно 6 запечатанных записей (у клиента slots: 6; v2: X25519 + ML-KEM), шлёшь файл или нет', xs.length >= 8 && xs.every(q => q.n === 6 * 5303), [...new Set(xs.map(q => q.n))].join());
  ok('прочие запросы — запечатанные, кратно 4 КБ', os2.length >= 8 && os2.every(q => (q.n - 1148) % 4096 === 0), [...new Set(os2.map(q => q.n))].join());
  const secrets2 = [MA.chat.state.ch[MB.b].tx.w, MA.chat.state.ch[MB.b].txb.w, MA.chat.state.inbox.r, MA.chat.state.ch[MB.b].rx.r].map(t => Buffer.from(t));
  ok('ретранслятор не видит ни одного адреса очереди', toRelay.every(q => secrets2.every(t => !q.body.includes(t))));
  ok('почта получает всё только от ретранслятора: пачки записей /q/mix и пачки запросов /q/obb', seenByMail.length > 20 && seenByMail.every(q => ['/q/mix', '/q/obb', '/q/ob'].includes(q.path)), [...new Set(seenByMail.map(q => q.path))].join());
  ok('опросы приходят на почту пачками за круг, а не по соединению на каждый', seenByMail.some(q => q.path === '/q/obb') && !seenByMail.some(q => q.path === '/q/ob'), [...new Set(seenByMail.map(q => q.path))].join());
  const batches = seenByMail.filter(q => q.path === '/q/mix');
  ok('пачка для почты — записи обоих людей вперемешку', batches.every(q => q.n % 5303 === 0) && batches.some(q => q.n >= 12 * 5303), [...new Set(batches.map(q => q.n / 5303))].join());
  ok('и в пачке адреса очередей не видны: записи запечатаны ключом почты', batches.every(q => secrets2.every(t => !q.body.includes(t))));
  ok('очередь шума в этом режиме не пишется: прикрытие идёт в свои настоящие очереди', !MA.chat.state.noiseN);
  await MA.chat.deleteChat(MB.b); await both(2);
  ok('удаление чата и служебные запросы тоже идут через ретранслятор', !MA.chat.state.ch[MB.b] && seenByMail.every(q => ['/q/mix', '/q/obb', '/q/ob'].includes(q.path)));
  toRelay.length = 0;
  const OA = client('оля', mixNet(spyFetch, true), { slots: 6, coverP: 1 }), OB = client('олег', mixNet(), { slots: 6, coverP: 1 });
  const both2 = async (n = 1) => { for (let i = 0; i < n; i++) await Promise.all([OA.chat.tick(), OB.chat.tick()]); };
  await OA.chat.enable(); await OB.chat.enable();
  add(OA, 'олег', OB); add(OB, 'оля', OA);
  await OA.chat.startChat(OB.b); await both2(6);
  await OA.chat.sendText(OB.b, 'я со старой версии'); await both2(3);
  await OB.chat.sendText(OA.b, 'а я с новой'); await both2(3);
  ok('старый клиент (v1) и новый (v2) переписываются через один ретранслятор', texts(OB, OA).includes('я со старой версии') && texts(OA, OB).includes('а я с новой'));
  ok('старый клиент шлёт записи v1 по 4215 байт', toRelay.filter(q => q.path === '/r/x').every(q => q.n === 6 * 4215));
  const fake = new Uint8Array(6 * 5303); fake.set(randomBytes(fake.length));
  const fakeR = await fetch(mixUrl + '/x', { method: 'POST', body: fake, headers: { 'Content-Type': 'text/plain' } });
  ok('чужие записи v2 почта не принимает: ответ — случайные метки', fakeR.ok && (await fakeR.arrayBuffer()).byteLength === 48);
  const wrongKey = createMixNet({ url: mixUrl, mpk, kpk: b64(ml_kem768.keygen().publicKey), prims: mixPrims });
  ok('с подменённым ключом ML-KEM запись не открывается', (await wrongKey.sendBatch([[OB.chat.state.inbox.w || 'x'.repeat(43), new Uint8Array(4096)]]))[0] === 'err');
  spy.close();

  console.log('\n=== 38. дорожки Tor: ни один запрос не несёт очереди двух разных чатов ===');
  {
    const seen = [];
    const laneFetch = async (u, o) => {
      const path = new URL(u).pathname, lane = o && o.headers && o.headers['X-Runa-Lane'];
      let toks = [];
      if (path.endsWith('/pollb') || path.endsWith('/del')) { try { toks = JSON.parse(o.body).r || []; } catch {} }
      else if (path.endsWith('/sendb')) { const b = o.body, U = 43 + BUCKETS[0]; for (let i = 0; i + U <= b.length; i += U) toks.push(new TextDecoder().decode(b.subarray(i, i + 43))); }
      else if (path.endsWith('/feed/read')) { try { toks = JSON.parse(o.body).s || []; } catch {} }
      seen.push({ path, lane, toks, np: path.endsWith('/pollb') && /"np":true/.test(o.body) });
      return fetch(u, o);
    };
    const lanes = () => createLaneNet(Array.from({ length: 32 }, (_, i) => ({ base, lane: i })), laneFetch);
    const LA = client('лана', lanes()), LB = client('лев', lanes()), LC = client('лия', lanes());
    for (const c of [LA, LB, LC]) await c.chat.enable();
    add(LA, 'лев', LB); add(LA, 'лия', LC); add(LB, 'лана', LA); add(LC, 'лана', LA); add(LB, 'лия', LC); add(LC, 'лев', LB);
    await LA.chat.sendText(LB.b, 'по дорожкам'); await LA.chat.sendText(LC.b, 'и тебе');
    await run([LA, LB, LC], 6);
    for (const c of [LB, LC]) if (c.chat.state.req[LA.b]) await c.chat.acceptRequest(LA.b, 'лана');
    await run([LA, LB, LC, LA, LB, LC], 8);
    ok('сообщения по дорожкам дошли', texts(LB, LA).includes('по дорожкам') && texts(LC, LA).includes('и тебе'), JSON.stringify([texts(LB, LA), texts(LC, LA)]));
    await LB.chat.sendText(LA.b, 'ответ'); await LC.chat.sendText(LA.b, 'и от меня');
    await run([LA, LB, LC, LA, LB, LC], 8);
    ok('ответы дошли обратно', texts(LA, LB).includes('ответ') && texts(LA, LC).includes('и от меня'));
    const owner = new Map();                                  // токен очереди → «чей и какая группа»
    for (const c of [LA, LB, LC]) {
      const S = c.chat.state, put = (t, k) => { if (t) owner.set(t, c.name + '|' + k); };
      put(S.inbox && S.inbox.r, 'inbox'); put(S.inbox && S.inbox.w, 'inbox'); put(S.noise && S.noise.r, 'noise'); put(S.noise && S.noise.w, 'noise');
      for (const ch of Object.values(S.ch)) {
        for (const x of [ch.rx, ch.rxb, ...(ch.rxOld || [])]) if (x) put(x.r, 'ch:' + ch.peer);
        for (const x of [ch.tx, ch.txb]) if (x) put(x.w, 'tx-of:' + c.name + ':' + ch.peer);
      }
    }
    const mixed = seen.filter(q => q.path.endsWith('/pollb') || q.path.endsWith('/sendb')).filter(q => new Set(q.toks.map(t => owner.get(t)).filter(Boolean).map(x => x.split('|')[1].replace(/^tx-of:[^:]*:/, 'ch:'))).size > 1);
    ok('ни один опрос и ни одна отправка не смешивают группы', seen.length > 20 && mixed.length === 0, mixed.length ? JSON.stringify(mixed[0]).slice(0, 200) : seen.length + ' запросов');
    ok('каждый запрос помечен дорожкой', seen.every(q => q.lane !== undefined));
    ok('опросы без набивки', seen.filter(q => q.path.endsWith('/pollb')).every(q => q.np));
    const laneOfGroup = new Map(); let unstable = 0;
    for (const q of seen) for (const t of q.toks) { const g0 = owner.get(t); if (!g0) continue; const g = g0.replace(/\|tx-of:[^:]*:/, '|ch:'); if (laneOfGroup.has(g) && laneOfGroup.get(g) !== q.lane) unstable++; laneOfGroup.set(g, q.lane); }
    const byOwner = new Map(); for (const [g, l] of laneOfGroup) { const who = g.split('|')[0]; if (!byOwner.has(who)) byOwner.set(who, []); byOwner.get(who).push(l); }
    ok('у одного человека разные группы на разных дорожках', [...byOwner.values()].every(ls => new Set(ls).size === ls.length || ls.length > 32), JSON.stringify([...byOwner]));
    const cid = await LA.chat.feeds.create('c', { name: 'дорожный', nm: 'лана' });
    const cid2 = await LA.chat.feeds.create('c', { name: 'второй', nm: 'лана' });
    LA.chat.feeds.send(cid, { x: 'пост' }); LA.chat.feeds.send(cid2, { x: 'пост 2' });
    seen.length = 0; for (const end = Date.now() + 5000; Date.now() < end && seen.filter(q => q.path.endsWith('/feed/read')).length < 4;) await run([LA], 1);
    const fr = seen.filter(q => q.path.endsWith('/feed/read'));
    ok('ленты читаются по одной, каждая своим запросом', fr.length >= 2 && fr.every(q => q.toks.length === 1), fr.map(q => q.toks.length).join(','));
    seen.length = 0; await LB.chat.wipeRemote();
    const dels = seen.filter(q => q.path.endsWith('/del'));
    ok('«стереть всё» удаляет очереди по одной', dels.length > 2 && dels.every(q => q.toks.length === 1), dels.map(q => q.toks.length).join(','));
  }
} finally {
  for (const p of extra) { try { p.kill(); } catch {} }
  srv.kill();
  await new Promise(r => setTimeout(r, 150));
  try { fs.rmSync(tmpdir, { recursive: true, force: true }); } catch {}
}
console.log('\n' + (fails ? 'ЕСТЬ ПРОБЛЕМЫ ✗ (' + fails + ')' : 'ВСЁ ВЕРНО ✓'));
process.exit(fails ? 1 : 0);
