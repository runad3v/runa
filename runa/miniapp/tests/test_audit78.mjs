// Проверки по итогам аудита (выпуск 78). Каждая воспроизводит найденную дыру: на выпуске 77 она красная.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { prims, core, Session, hsTag, scrypt, te, cat, ok, section, startServer, client, run, hist, texts, pair, add, until, clock, finish, here, tmpdir } from './lib_chat.mjs';
const { b64, unb64, parseInvite } = core, { sha256, hmac, ed25519, chacha20poly1305, randomBytes } = prims;
const base = await startServer();

// изменённый клиент: то же ядро, но с доступом к внутренней отправке
const evilDir = path.join(tmpdir, 'evil'); fs.mkdirSync(evilDir);
const src = f => fs.readFileSync(path.join(here, '..', 'js', f), 'utf8');
fs.writeFileSync(path.join(evilDir, 'package.json'), '{"type":"module"}');
fs.writeFileSync(path.join(evilDir, 'chat-core.js'), src('chat-core.js'));
fs.copyFileSync(new URL('../js/media.js', import.meta.url), path.join(evilDir, 'media.js'));
fs.writeFileSync(path.join(evilDir, 'feed-files.js'), src('feed-files.js'));
fs.writeFileSync(path.join(evilDir, 'feeds.js'), src('feeds.js').replace('return { wipePackets,', `return {
  _post: (id, body) => postBody(F()[id], body),
  _raw: (w, note, x, k) => { const s = S(); s.post = (s.post || []).concat({ w, wire: b64(cat(Uint8Array.of(9), seal(JOIN_INFO, unb64(x), unb64(k), te.encode(JSON.stringify(note)), 4096 - 1 - 1132 - 16))) }); },
  wipePackets,`));
const evilCore = await import(pathToFileURL(path.join(evilDir, 'chat-core.js')).href);
function evil(name) {
  const c = client(name, base), disk = new Map(), store = { load: (k, d) => disk.has(k) ? JSON.parse(disk.get(k)) : d, save: (k, v) => { disk.set(k, JSON.stringify(v)); return true; }, remove: k => disk.delete(k) };
  c.chat = evilCore.createChat({ prims, Session, hsTag, identity: () => c.id, store, net: c.net, contacts: c.contacts, invLogN: 10, scrypt, coverP: 0, pollBatch: 0, blobs: c.files, receiptP: 1, emit: () => {} });
  return c;
}
const F = c => c.chat.feeds;
const go = async (cs, n = 12) => { for (let i = 0; i < n; i++) for (const c of cs) { try { await c.chat.tick(); } catch (e) { c.err = (c.err || 0) + 1; c.last = e.message; } } };
const posts = (c, id) => c.chat.history(id).filter(x => !x.sys).map(x => x.x);
async function group(owner, ms) {
  const id = await F(owner).create('g', { name: 'группа' });
  for (const m of ms) { await F(m).join(F(owner).invite(id, m.name), m.name); await go([m, owner], 16); }
  await go([owner, ...ms], 16); return id;
}
// письмо внутри настоящего рэтчета, но с любым содержимым; длинное режется на части, как делает сама руна
async function raw(from, to, m) {
  const c = from.chat.state.ch[to.b], js = te.encode(typeof m === 'string' ? m : JSON.stringify(m)), n = Math.ceil(js.length / 2400), id = randomBytes(8).reduce((a, x) => a + x.toString(16).padStart(2, '0'), '');
  const one = x => { const s = Session.fromJSON(c.s), bl = s.encrypt(JSON.stringify(x)); c.s = s.toJSON(); return from.net.send(c.tx.w, from.chat.wrap(unb64(c.tx.k), bl)); };
  if (n === 1) return one(JSON.parse(new TextDecoder().decode(js)));
  for (let i = 0; i < n; i++) await one({ t: 'f', id, i, n, d: b64(js.slice(i * 2400, (i + 1) * 2400)) });
}
const alive = async (name, V, D) => {                          // письма от друга доходят и после атаки, и после перезапуска
  V.err = 0; await D.chat.sendText(V.b, 'после: ' + name); await D.chat.flushAll(true); await go([V], 8);
  ok(name + ': письма друга приходят', texts(V, D).includes('после: ' + name), V.err ? 'упавших тактов ' + V.err + ': ' + V.last : '');
  V.restart(); V.err = 0; await D.chat.sendText(V.b, 'перезапуск: ' + name); await D.chat.flushAll(true); await go([V], 8);
  ok(name + ': и после перезапуска, такты не падают', texts(V, D).includes('перезапуск: ' + name) && !V.err, V.err ? V.last : '');
};
const zero = b64(new Uint8Array(32)), badKem = b64(new Uint8Array(1184).fill(255));

try {
  section('1. испорченное первое сообщение не останавливает приём');
  {
    const V = client('жертва', base), D = client('друг', base), M = client('злой', base);
    await pair(V, D); await M.chat.enable();
    const inv = parseInvite(unb64(V.chat.myCode())), q = await M.net.newQueue();
    for (const [what, b] of [['нулевая точка', cat(new Uint8Array(32), M.id.kemEk)], ['негодный ключ ml-kem', cat(M.id.xPub, unb64(badKem))]]) {
      const s = Session.initiator(inv.bundle, new Uint8Array(8));
      await M.net.send(inv.mail, M.chat.seal(inv.bundle.slice(0, 32), s.encrypt(JSON.stringify({ t: 'hello', b: b64(b), w: q.w, k: b64(randomBytes(32)), i: q.w }))));
      await alive(what, V, D);
    }
  }
  section('2. испорченное приглашение в группу');
  {
    const V = client('жертва', base), D = client('друг', base), M = client('злой', base);
    await pair(V, D); await pair(V, M);
    await V.chat.sendText(D.b, 'старое письмо'); await run([V, D], 2);
    const gid = i => 'g' + String(i).padStart(32, '0'), nest = '['.repeat(9000) + ']'.repeat(9000);
    await raw(M, V, `{"t":"gi","g":"${gid(1)}","rev":1,"name":{"toString":1,"valueOf":1},"m":{}}`); await alive('имя-объект', V, D);
    await raw(M, V, `{"t":"gi","g":"${gid(2)}","rev":1,"name":"x","m":{"${M.b}":{"i":null,"z":${nest}}}}`); await alive('мусор в составе', V, D);
    ok('история других чатов цела', hist(V, D).some(x => x.x === 'старое письмо'));
    ok('в приглашении нет лишнего', !JSON.stringify(V.chat.state.invites).includes('[[['));
    for (let i = 10; i < 60; i++) await raw(M, V, { t: 'gi', g: gid(i), rev: 1, name: 'спам', m: { [M.b]: { i: null } } });
    await go([V], 4); ok('приглашениями память не забить', Object.keys(V.chat.state.invites).length <= 20, String(Object.keys(V.chat.state.invites).length));
  }
  section('3. чужое «ты админ» не заменит твою группу');
  {
    const O = client('владелец', base), A = client('алиса', base), M = evil('злой'), D = client('друг', base);
    await pair(O, M); await pair(A, M); await pair(O, D);
    const id = await group(O, [A]); F(O).send(id, { x: 'настоящее' }); await go([O, A], 40);
    const mine = await F(M).create('c', { name: 'мой', pub: true }), d = F(M).grantAdmin(mine, ['post']), os = O.chat.state.feeds[id].o;
    for (const [kind, w] of [['g', 'я'.repeat(43)], ['c', 'A'.repeat(43)]]) for (const to of [O, A]) await raw(M, to, { t: 'fa', d: Object.assign({}, d, { f: id.slice(1), kind, pub: true, w }) });
    await raw(M, O, { t: 'fa', d: Object.assign({}, d, { f: [id.slice(1)] }) });
    O.err = A.err = 0; await go([O, A], 20);
    ok('владелец остался владельцем', O.chat.state.feeds[id].o === os && F(O).info(id).owner);
    ok('у участника группа та же', A.chat.state.feeds[id].owner === O.chat.state.feeds[id].owner);
    F(O).send(id, { x: 'второе' }); await go([O, A], 40);
    ok('группа работает дальше', posts(A, id).includes('второе') && !O.err && !A.err, O.last || A.last || '');
    await alive('после подмены', O, D);
    // подписчик канала: злой подписчик не подменит владельца и адрес записи, а настоящее назначение проходит
    await pair(O, A);
    const ch = await F(O).create('c', { name: 'канал', pub: true, tag: 'kanal_audit' }); await go([O], 6);
    const card = await F(A).byTag('kanal_audit'); F(A).subscribe(card); F(M).subscribe(card);
    await raw(M, A, { t: 'fa', d: Object.assign({}, d, { f: ch.slice(1) }) }); await go([A], 6);
    ok('канал остался настоящим', A.chat.state.feeds[ch].owner === O.chat.state.feeds[ch].owner && !A.chat.state.feeds[ch].w);
    O.chat.grantChannelAdmin ? await O.chat.grantChannelAdmin(ch, A.b, ['post']) : await raw(O, A, { t: 'fa', d: F(O).grantAdmin(ch, ['post']) });
    await run([O, A], 6); await go([O, A], 40);
    F(A).send(ch, { x: 'пишет админ' }); await go([A, O], 60);
    ok('настоящее назначение работает', posts(O, ch).includes('пишет админ'));
  }
  section('4. админ с правом «приглашать» не подменит ящик заявок');
  {
    const O = client('владелец', base), M = evil('злой админ'), D = client('друг', base), N = client('новичок', base);
    await pair(O, D); await M.chat.enable(); await N.chat.enable();
    const id = await group(O, [M]); F(O).setRole(id, F(M).info(id).me, 'admin', ['inv']); await go([O, M], 40);
    const f = M.chat.state.feeds[id], z = o => { const n = randomBytes(12); return b64(cat(n, chacha20poly1305(unb64(f.ak), n, te.encode('runa-feed-v1')).encrypt(te.encode(JSON.stringify(o))))); };
    const jb = O.chat.state.feeds[id].jb.r;
    F(M)._post(id, { t: 'as', z: z({ jb: { r: 'x' } }) }); await go([M, O], 40);
    ok('ящик прежний', O.chat.state.feeds[id].jb.r === jb);
    await alive('после подмены ящика', O, D);
    await F(N).join(F(M).invite(id, 'новичок'), 'новичок'); await go([M, O, N], 60);
    ok('приглашения этого админа работают', !!F(O).info(id).roster.find(x => x.nm === 'новичок'));
  }
  section('5. испорченный ключ участника не останавливает смену ключа группы');
  for (const mode of ['вступаю: точка', 'вступаю: ml-kem', 'новый ключ']) {
    const O = client('владелец', base), A = client('алиса', base), B = client('удаляемый', base), M = evil('злой');
    for (const c of [O, A, B, M]) await c.chat.enable();
    const id = await group(O, mode === 'новый ключ' ? [A, B, M] : [A, B]);
    if (mode === 'новый ключ') {
      const f = M.chat.state.feeds[id], k = f.me.k, ts = Date.now() + 1000, text = src('feeds.js'), L = n => te.encode(new RegExp(n + " = te\\.encode\\('([^']+)'\\)").exec(text)[1]);
      const d = sha256(cat(L('RK_SIG'), te.encode(f.f), unb64(zero), unb64(k), te.encode(String(ts))));
      F(M)._raw(f.box.w, { t: 'rk', pk: f.me.pk, x: zero, k, ts, s: b64(ed25519.sign(d, unb64(f.me.sk))), m: b64(hmac(sha256, unb64(f.me.rs), cat(L('RK_MAC'), d))) }, f.box.x, f.box.k);
    } else {
      const v = F(M).readInvite(F(O).invite(id, 'злой')), good = prims.x25519.getPublicKey(prims.x25519.utils.randomPrivateKey());
      F(M)._raw(v.jw, { t: 'join', s: v.s, nm: 'х', pk: b64(randomBytes(32)), x: mode.endsWith('точка') ? zero : b64(good), k: mode.endsWith('точка') ? b64(prims.ml_kem768.keygen().publicKey) : badKem, q: b64(randomBytes(32)), rs: b64(randomBytes(32)) }, v.jx, v.jk);
    }
    await go([M], 6); O.err = 0; await go([O], 12);
    let bad = ''; try { await F(O).removeMember(id, B.chat.state.feeds[id].me.pk); } catch (e) { bad = e.message; }
    await go([O, A, B], 20);
    try { F(O).send(id, { x: 'секрет после удаления' }); } catch (e) { bad = bad || e.message; }
    await go([O, A, B], 50);
    ok(mode + ': удаление проходит, такты живы', !bad && !O.err, bad || O.last || '');
    ok(mode + ': удалённый дальше не читает', !posts(B, id).includes('секрет после удаления'));
    ok(mode + ': остальные читают', posts(A, id).includes('секрет после удаления'));
  }
  section('6. сбой сети на одном письме не теряет его и не держит остальные');
  {
    const V = client('жертва', base), D = client('друг', base), E = client('второй', base);
    await pair(V, D); await pair(V, E);
    const real = V.net.newQueue; let down = true;
    V.net.newQueue = async () => { if (down) throw new core.NetError('нет связи'); return real(); };
    const s = Session.initiator(parseInvite(unb64(V.chat.myCode())).bundle, new Uint8Array(8)); void s;
    delete E.chat.state.ch[V.b]; await E.chat.startChat(V.b); const inv = V.chat.state.ch[E.b]; void inv;
    delete V.chat.state.ch[E.b]; await E.chat.flushAll(true);
    await D.chat.sendText(V.b, 'мимо сбоя'); await D.chat.flushAll(true); await go([V], 6);
    ok('письмо друга дошло, хотя соседнее ждёт сеть', texts(V, D).includes('мимо сбоя'));
    down = false; await go([V, E, V, E], 4); await E.chat.sendText(V.b, 'я вернулся'); await run([E, V], 4);
    ok('а ждавшее обработано, когда сеть вернулась', texts(V, E).includes('я вернулся'));
  }
  section('7. вложенный мусор не стирает чужие переписки');
  {
    const V = client('жертва', base), D = client('друг', base), M = client('злой', base);
    // запись как в приложении: настоящая secSave из app.html
    const line = /function secSave\(.*/.exec(fs.readFileSync(path.join(here, '..', 'app.html'), 'utf8'))[0];
    const secSave = new Function('localStorage', 'sealText', 'vaultKey', line + '\nreturn secSave;')({ setItem: (k, v) => V.disk.set(k, v) }, (k, o) => JSON.stringify(o), null);
    const store = { load: (k, d) => V.disk.has(k) ? JSON.parse(V.disk.get(k)) : d, save: secSave, remove: k => V.disk.delete(k) };
    const make = () => core.createChat({ prims, Session, hsTag, identity: () => V.id, store, net: V.net, contacts: V.contacts, invLogN: 10, scrypt, coverP: 0, pollBatch: 0, blobs: V.files, receiptP: 1, emit: () => {} });
    V.chat = make(); V.restart = () => { V.chat = make(); V.chat.load(); };
    await pair(V, D); await pair(V, M);
    const id = V.chat.chatId(D.b); for (let i = 0; i < 120; i++) V.chat.history(id).push({ id: 'h' + i, me: false, x: 'письмо ' + i, ts: Date.now() });
    const was = V.chat.history(id).length, nest = '['.repeat(30000) + ']'.repeat(30000);
    await raw(M, V, `{"t":"gi","g":"g${'d'.repeat(32)}","name":"н","rev":1,"m":{"${M.b}":{"i":null,"z":${nest}}}}`); await go([V], 8);
    ok('письма друга на месте', V.chat.history(id).length === was, V.chat.history(id).length + ' из ' + was);
    await alive('вложенный мусор', V, D);
  }
  section('8. по служебным ответам не видно, что человек в сети');
  for (const mode of ['осторожно', 'заблокирован']) {
    const V = client('жертва', base), M = client('злой', base); await pair(V, M); await run([V, M], 6);
    if (mode === 'осторожно') V.contacts.find(M.b).careful = true; else V.chat.setBlocked(M.b, true);
    const got = async () => { await V.chat.flushAll(true); await go([M], 4); return M.chat.state.ch[V.b].rxSeen.length; }, before = await got();
    await raw(M, V, { t: 'qbr' }); await raw(M, V, { t: 'ps', k: b64(randomBytes(32)) }); await raw(M, V, { t: 'fr', f: 'a'.repeat(32), r: [[0, 1]] });
    await go([V], 10); const after = await got();
    ok(mode + ': руна молчит в ответ на служебное', after === before, 'ушло ' + (after - before));
    if (mode === 'осторожно') { await V.chat.sendText(M.b, 'сам написал'); await go([V], 4); const n = await got(); ok('осторожно: отложенное уходит вместе со своим сообщением', n > after + 1, 'ушло ' + (n - after)); }
  }
  section('9. один ключ — одна запись, приглашение друга не подменить');
  {
    const V = client('жертва', base), Z = client('назойливый', base); await V.chat.enable(); await Z.chat.enable();
    const inv = parseInvite(unb64(V.chat.myCode()));
    const hello = async b => { const s = Session.initiator(inv.bundle, new Uint8Array(8)), q = await Z.net.newQueue(); s._senderFp = hsTag(Z.id.xPriv, inv.bundle.slice(0, 32), Z.id.bundle, inv.bundle, s._handshake); await Z.net.send(inv.mail, Z.chat.seal(inv.bundle.slice(0, 32), s.encrypt(JSON.stringify({ t: 'hello', b, w: q.w, k: b64(randomBytes(32)), i: q.w })))); await go([V], 6); };
    await hello(Z.b); ok('обычная заявка видна', Object.keys(V.chat.state.req).length === 1);
    V.chat.declineRequest(Z.b); await hello(Z.b.slice(0, 4) + ' ' + Z.b.slice(4));
    ok('тот же ключ с пробелом не проходит', Object.keys(V.chat.state.req).length === 0);
    const D = client('друг', base), M = client('злой', base); await pair(V, D); await pair(V, M);
    const g = 'g' + 'e'.repeat(32), gi = c => ({ t: 'gi', g, name: 'поход', rev: 1, m: { [c.b]: { i: c.chat.state.inbox.w } } });
    await raw(D, V, gi(D)); await go([V], 4); await raw(M, V, gi(M)); await go([V], 4);
    ok('приглашение осталось от друга', (V.chat.state.invites[g] || {}).from === D.b);
  }
  section('10. кривой ответ сервера и кривая карточка канала не сохраняются');
  {
    const V = client('жертва', base), D = client('друг', base); await pair(V, D);
    const real = V.net.newQueue; V.net.newQueue = async () => ({}); V.chat.state.ch[D.b].rotWant = true; V.chat.state.rotLast = 0; await go([V], 3); V.net.newQueue = real;
    ok('пустой ответ на «новая очередь» отвергнут', !!V.chat.state.ch[D.b].rx.r); await alive('кривая очередь', V, D);
    const O = client('владелец', base); await O.chat.enable(); await F(O).create('c', { name: 'канал', pub: true, tag: 'cards_audit' }); await go([O], 6);
    const good = await F(V).byTag('cards_audit'); ok('хорошая карточка читается', !!good && good.n === 'канал');
    const dir = V.net.dir, nest = '['.repeat(3000) + ']'.repeat(3000), bad = [JSON.stringify({ ...good, f: [good.f] }), JSON.stringify({ ...good, op: {} }), JSON.stringify({ ...good, k: 7 }), JSON.stringify(good).replace(/"k":"[^"]*"/, '"k":' + nest), JSON.stringify({ ...good, ep: 'x' })];
    for (const [i, x] of bad.entries()) { V.net.dir = async op => ({ status: 200, d: { c: op === 'find' ? [x] : x } }); ok('кривая карточка ' + (i + 1) + ' отброшена', (await F(V).byTag('cards_audit')) === null && (await F(V).find('кан')).length === 0); }
    V.net.dir = async () => ({ status: 200, d: { c: { a: 1 } } }); let fell = ''; try { await F(V).find('кан'); } catch (e) { fell = e.message; } ok('не список вместо списка', !fell, fell); V.net.dir = dir;
  }
  section('11. имя из контактов владельца не видно участникам группы');
  {
    const O = client('владелец', base), A = client('алиса', base), B = client('боря', base); await pair(O, A); await pair(O, B);
    O.contacts.find(A.b).name = 'Дима Иванов'; const id = await F(O).create('g', { name: 'клуб', nm: 'хозяин' });
    O.chat.inviteToFeed(id, [A.b, B.b]); await run([O, A, B], 4);
    for (const [c, nm] of [[A, 'лис_77'], [B, 'боря']]) { const v = Object.values(c.chat.state.finv || {})[0]; await F(c).join(v.c, nm); await go([c, O], 16); }
    await go([O, A, B], 40);
    ok('участник виден под псевдонимом', F(B).info(id).roster.some(r => r.nm === 'лис_77'));
    ok('имени из контактов у других нет нигде', !JSON.stringify(B.chat.state).includes('Дима Иванов') && !JSON.stringify(A.chat.state.feeds).includes('Дима Иванов'));
    ok('владелец свою пометку видит', F(O).info(id).roster.some(r => r.label === 'Дима Иванов'));
  }
  section('12. смена адреса чата на дорожках не теряет письма');
  {
    const net = core.createLaneNet(Array.from({ length: 8 }, (_, i) => ({ base, lane: i })), async (u, o) => { await new Promise(r => setTimeout(r, 20 + Math.random() * 40)); return fetch(u, o); });
    const A = client('аня', base, net), B = client('боб', base); await A.chat.enable(); await B.chat.enable(); add(A, 'боб', B); add(B, 'аня', A); await A.chat.startChat(B.b);
    const ready = () => A.chat.state.ch[B.b]?.st === 'ready' && B.chat.state.ch[A.b]?.st === 'ready', both = async () => { for (const c of [A, B]) { await c.chat.tick(); await c.chat.flushAll(true); } };
    for (let i = 0; i < 300 && !ready(); i++) await both();
    let moved = 0; const N = 60;
    for (let i = 0; i < N; i++) {
      await B.chat.sendText(A.b, 'п' + i); await B.chat.flushAll(true); const c = A.chat.state.ch[B.b], was = c.rx.r;
      if (i % 4 === 3) { c.rotWant = true; A.chat.state.rotLast = 0; }
      await A.chat.tick(); if (A.chat.state.ch[B.b].rx.r !== was) { moved++; await A.chat.flushAll(true); await B.chat.tick(); }
    }
    const lost = () => { const got = new Set(texts(A, B)); return Array.from({ length: N }, (_, i) => 'п' + i).filter(x => !got.has(x)); };
    for (let i = 0; i < 80 && lost().length; i++) await both();
    ok('все письма дошли', moved > 3 && !lost().length, `смен адреса ${moved}, пропало ${lost().length} из ${N}`); A.chat.halt();
  }
  section('13. срок приглашения от админа — только число');
  {
    const O = client('владелец', base), M = evil('злой админ'), D = client('друг', base); await pair(O, D); await M.chat.enable();
    const id = await group(O, [M]); F(O).setRole(id, F(M).info(id).me, 'admin', ['inv']); await go([O, M], 40);
    const f = M.chat.state.feeds[id], n = randomBytes(12), exp = '['.repeat(2600) + (Date.now() + 864e5) + ']'.repeat(2600);
    F(M)._post(id, { t: 'iv', z: b64(cat(n, chacha20poly1305(unb64(f.ak), n, te.encode('runa-feed-v1')).encrypt(te.encode(`{"h":"${'a'.repeat(32)}","exp":${exp}}`)))) });
    await go([M], 30); await go([O], 30); await alive('вложенный срок', O, D);
  }
  section('14. «ты админ» не добавляет каналы без предела');
  {
    const V = client('жертва', base), M = client('злой', base); await pair(V, M);
    const mine = await F(M).create('c', { name: 'мой', pub: true }), d = F(M).grantAdmin(mine, ['post']);
    for (let i = 0; i < 12; i++) { await raw(M, V, { t: 'fa', d: { ...d, name: 'спам ' + i, f: Buffer.from(randomBytes(16)).toString('base64url') } }); await go([V], 4); }
    await go([V], 20); const got = Object.keys(V.chat.state.feeds || {}).length; ok('от одного контакта не больше пяти', got > 0 && got <= 5, 'каналов ' + got);
  }
  section('15. «осторожному» и заблокированному не видно, что ты в сети');
  for (const mode of ['осторожно', 'заблокирован']) {
    const net = core.createLaneNet(Array.from({ length: 32 }, (_, i) => ({ base, lane: i })));
    const V = client('жертва', base, net, { deps: { coverP: 1 } }), X = client('злой', base); await V.chat.enable(); await X.chat.enable(); add(V, 'х', X); add(X, 'ж', V); await X.chat.startChat(V.b);
    const both = async n => { for (let i = 0; i < n; i++) for (const c of [X, V]) { await c.chat.tick(); await c.chat.flushAll(true); } };
    await both(80); await X.chat.sendText(V.b, 'раз'); await both(20);
    if (mode === 'осторожно') V.contacts.find(X.b).careful = true; else V.chat.setBlocked(X.b, true);
    await both(20); const drops = () => X.events.filter(e => e[0] === 'dropped').length, look = async () => { const d = drops(); for (let i = 0; i < 10; i++) await X.chat.tick(); return drops() - d; };
    await look(); const t = Date.now(); while (Date.now() - t < 5000) await V.chat.tick(); const seen = await look(); V.chat.halt();
    ok(mode + ': шум дорожек в его очередь не идёт', texts(V, X).includes('раз') && seen === 0, 'записей ' + seen);
  }
  for (const mode of ['осторожно', 'заблокирован']) {
    const V = client('жертва', base), X = client('злой', base); await pair(V, X); await run([V, X], 6); if (mode === 'осторожно') V.contacts.find(X.b).careful = true; else V.chat.setBlocked(X.b, true);
    const inv = parseInvite(unb64(V.chat.myCode())), s = Session.initiator(inv.bundle, new Uint8Array(8)), q = await X.net.newQueue(); s._senderFp = hsTag(X.id.xPriv, inv.bundle.slice(0, 32), X.id.bundle, inv.bundle, s._handshake);
    const info = te.encode(/PS_INFO = te\.encode\('([^']+)'\)/.exec(src('chat-core.js'))[1]), pq = b64(hmac(sha256, prims.hkdf(sha256, unb64(X.chat.state.ps[V.b].k), undefined, info, 32), cat(X.id.bundle, inv.bundle, s._handshake)));
    await X.net.send(inv.mail, X.chat.seal(inv.bundle.slice(0, 32), s.encrypt(JSON.stringify({ t: 'hello', b: X.b, w: q.w, k: b64(randomBytes(32)), i: X.chat.state.inbox.w, reset: true, pq }))));
    await run([V], 6); const n = (await X.net.poll([q.r], [], 5)).m.length;
    ok(mode + ': на сброс чата руна не отвечает сама', n === 0, 'ответов ' + n);
    if (mode === 'осторожно') { ok('а человек видит запрос', !!V.chat.state.req[X.b]); await V.chat.acceptRequest(X.b, 'х'); await run([V], 4); ok('и после «принять» ответ уходит', (await X.net.poll([q.r], [], 5)).m.length > 0); }
  }
  section('16. невидимые знаки в имени');
  {
    const V = client('жертва', base), D = client('друг', base); await pair(V, D); let left = '', prof = {}; V.contacts.profile = (b, p) => { prof = p; };
    for (const cp of [0x34f, 0xfe0f, 0x180b, 0xe0100, 0x2060, 0x3164]) { D.chat.setName('ан' + String.fromCodePoint(cp) + 'на' + cp); await D.chat.sendText(V.b, 'x' + cp); await run([D, V], 3); const nm = prof.nm; if (nm !== 'анна' + cp) left += ' U+' + cp.toString(16) + ':' + nm; }
    ok('вырезаны', !left, left);
  }
  section('17. заявка «осторожного»: не ломает чат, не вытесняется, не обходится группой');
  {
    const less = (a, b) => Buffer.compare(Buffer.from(a.b, 'base64'), Buffer.from(b.b, 'base64')) < 0, info = te.encode(/PS_INFO = te\.encode\('([^']+)'\)/.exec(src('chat-core.js'))[1]);
    const duo = async first => { let V, X; do { V = client('жертва', base); X = client('х', base); } while (less(V, X) !== first); await pair(V, X); await run([V, X], 6); V.contacts.find(X.b).careful = true; return [V, X]; };
    const hello = async (V, X, extra) => {
      const inv = parseInvite(unb64(V.chat.myCode())), s = Session.initiator(inv.bundle, new Uint8Array(8)), q = await X.net.newQueue(); s._senderFp = hsTag(X.id.xPriv, inv.bundle.slice(0, 32), X.id.bundle, inv.bundle, s._handshake);
      const ps = X.chat.state.ps && X.chat.state.ps[V.b], pq = ps ? { pq: b64(hmac(sha256, prims.hkdf(sha256, unb64(ps.k), undefined, info, 32), cat(X.id.bundle, inv.bundle, s._handshake))) } : {};
      await X.net.send(inv.mail, X.chat.seal(inv.bundle.slice(0, 32), s.encrypt(JSON.stringify(Object.assign({ t: 'hello', b: X.b, w: q.w, k: b64(randomBytes(32)), i: X.chat.state.inbox.w }, pq, extra))))); return q; };
    let healed = 0, broken = 0;
    for (let k = 0; k < 24 && healed < 2; k++) {
      const [V, X] = await duo(k % 2 === 0); await X.chat.resetAll(); await X.chat.flushAll(true); await run([V], 3); let n = 0;
      while (n < 14 && !texts(X, V).length) { await V.chat.sendText(X.b, 'сам' + n++); await run([V, X], 1); }
      if (!texts(X, V).length) continue; healed++;
      if (V.chat.state.req[X.b]) await V.chat.acceptRequest(X.b, 'х');
      await run([V, X], 4); await V.chat.sendText(X.b, 'туда'); await X.chat.sendText(V.b, 'обратно'); await run([V, X], 12); if (!texts(X, V).includes('туда') || !texts(V, X).includes('обратно')) broken++;
    }
    ok('чат, который починился сам, «принять» не ломает', !broken, `починились ${healed}, сломано ${broken}`);
    { const [V, X] = await duo(true); await hello(V, X, { reset: true }); await run([V], 3); const was = !!V.chat.state.req[X.b]; for (let i = 0; i < 21; i++) { const Z = client('z' + i, base); await Z.chat.enable(); await hello(V, Z, {}); } await run([V], 6); ok('21 чужая заявка её не вытесняет', was && !!V.chat.state.req[X.b], 'заявок ' + Object.keys(V.chat.state.req).length); }
    { const [V, X] = await duo(true), g = await V.chat.createGroup('старая', [X.b]); await run([V, X], 6); await X.chat.acceptInvite(g); await run([X, V], 6); const q = await hello(V, X, { reset: true, g }); await run([V], 6); const n = (await X.net.poll([q.r], [], 5)).m.length; ok('с номером общей группы руна тоже не отвечает сама', n === 0, 'ответов ' + n); }
  }
  section('18. свои ленты на дорожках продлеваются не разом');
  {
    const log = [], net = core.createLaneNet(Array.from({ length: 32 }, (_, i) => ({ base, lane: i })), async (u, o) => { if (u.endsWith('/feed/keep')) log.push([clock.shift, o.headers['X-Runa-Lane']]); return fetch(u, o); });
    const O = client('владелец', base, net); await O.chat.enable(); const ids = []; for (let i = 0; i < 4; i++) ids.push(await F(O).create('g', { name: 'г' + i }));
    for (const id of ids) { const f = O.chat.state.feeds[id]; f.keep = f.rot = Date.now() - 2 * 864e5; }
    const was = clock.shift; for (let i = 0; i < 45; i++) { clock.shift += 30e3; await O.chat.tick(); await new Promise(r => setTimeout(r, 120)); } clock.shift = was; O.chat.halt();
    ok('каждая в своё время, ни одна не забыта', new Set(log.map(x => x[1])).size === 4 && new Set(log.map(x => x[0])).size >= 3, JSON.stringify(log.map(x => x[0] / 60e3)));
  }
  section('19. дверь тега не оставляет дыру в обычных опросах');
  for (const tag of [true, false]) {
    const V = client('с тегом', base, null, { deps: { sideEvery: 0 } }); await V.chat.enable(); if (tag) await V.chat.setTag('hozyain', 7);
    const log = [], poll = V.net.poll; V.net.poll = async (r, ...a) => { log.push(r); return poll.call(V.net, r, ...a); }; const N = 70, me = V.chat.state.inbox.r, door = tag && V.chat.state.tag.door.r;
    for (let i = 0; i < N; i++) { await V.chat.tick(); await new Promise(r => setTimeout(r, 25)); } V.net.poll = poll;
    const plain = log.filter(r => r.includes(me)), side = log.filter(r => !r.includes(me));
    ok((tag ? 'с тегом' : 'без тега') + ': обычный опрос в каждом такте', plain.length === N, plain.length + ' из ' + N);
    ok((tag ? 'дверь опрошена отдельно' : 'и без тега отдельный запрос уходит'), side.length > 3 && side.every(r => r.length === 1 && (!tag || r[0] === door)) && !plain.some(r => r.includes(door)), side.length + '');
  }
  section('20. по заполненному ящику не видно, что ты в сети');
  {
    const own = core.createNet(base), junk = () => randomBytes(4096);
    const answers = async w => { const out = new Set(); for (let i = 0; i < 2200; i += 16) for (const r of await own.sendBatch(Array.from({ length: 16 }, () => [w, junk()]))) out.add(r); return [...out].join(); };
    const V = client('хозяин', base), X = client('х', base), Y = client('друг', base); await pair(V, X); await pair(V, Y); await V.chat.setTag('molchun', 7); const gid = await F(V).create('g', { name: 'группа' });
    const vx = () => V.chat.state.ch[X.b], xv = X.chat.state.ch[V.b], yv = Y.chat.state.ch[V.b]; await run([V, X, Y], 6); V.contacts.find(X.b).careful = true; await run([V, X, Y], 12);
    const { state } = V.chat, at = [['открытый ящик', state.inbox.w], ['дверь тега', state.tag.door.w], ['ящик «вступаю»', state.feeds[gid].jb.w], ['личный ящик «осторожного»', xv.tx.w], ['грузовой ящик «осторожного»', xv.txb.w]];
    for (const [name, w] of at) { const a = await answers(w); ok(name + ': отказа «полон» нет', a === 'ok', a); }
    ok('у обычного друга «полон» остаётся: письма не теряются', (await answers(yv.tx.w)).includes('full'));
    V.contacts.find(X.b).careful = false; await run([V, X], 12); ok('«осторожно» снято — и ящик снова обычный', (await answers(vx().rx.w || xv.tx.w)).includes('full'));
    const Z = client('з', base); await Z.chat.enable(); await Z.chat.rotateInbox(); ok('новый открытый ящик молчит сразу', await answers(Z.chat.state.inbox.w) === 'ok');
  }
  {
    const V = client('в', base), X = client('х', base); let asked = 0; V.net.quiet = async () => { asked++; throw new Error('сервер: 404'); };
    await pair(V, X); await run([V, X], 30); await V.chat.sendText(X.b, 'привет'); await run([V, X], 6);
    ok('почта старая и пометок не знает: переписка идёт, запросами не засыпаем', texts(X, V).includes('привет') && asked > 0 && asked <= 3, 'попыток ' + asked);
  }
  section('21. «осторожному» новый адрес уходит только с твоим сообщением');
  {
    const V = client('жертва', base), X = client('х', base); await pair(V, X); await run([V, X], 8); V.contacts.find(X.b).careful = true; const ch = V.chat.state.ch[X.b], tx = X.chat.state.ch[V.b].tx.w; await run([V, X], 4);
    await V.net.del([ch.rx.r, ch.rxb.r]); await run([V], 8); const n = X.chat.state.ch[V.b]; await run([X], 6);
    ok('почта забыла ящик: сам адрес не уходит', n.tx.w === tx);
    await V.chat.sendText(X.b, 'я тут'); await run([V, X], 8); await X.chat.sendText(V.b, 'вижу'); await run([X, V], 8);
    ok('с сообщением ушёл, переписка живёт', n.tx.w !== tx && texts(X, V).includes('я тут') && texts(V, X).includes('вижу'));
  }
  section('22. на сайте по запросам не видно, есть ли группы и сколько чатов');
  {
    const shape = async (V, n = 24) => { const log = [], keep = { poll: V.net.poll, feedRead: V.net.feedRead }; V.net.poll = (r, ...a) => { if (r.length > 1) log.push('p'); return keep.poll.call(V.net, r, ...a); };
      V.net.feedRead = s => { log.push('f' + s.length); return keep.feedRead.call(V.net, s); }; for (let i = 0; i < n; i++) await V.chat.tick(); Object.assign(V.net, keep); return log.sort().join(''); };
    const A = client('без групп', base), B = client('с группами', base), C = client('много чатов', base); for (const c of [A, B, C]) await c.chat.enable();
    for (let i = 0; i < 5; i++) await F(B).create('g', { name: 'г' + i });
    const pals = []; for (let i = 0; i < 45; i++) { const P = client('п' + i, base); await pair(P, C); pals.push(P); }
    const a = await shape(A), b = await shape(B); await run([C], 4); const c = await shape(C);
    ok('без групп уходит столько же запросов, сколько с группами', a.includes('f') && a === b, a.length + ' и ' + b.length); ok('и с 45 чатами столько же', a === c, a.length + ' и ' + c.length);
    for (const P of pals) { await P.chat.sendText(C.b, 'от ' + P.name); await P.chat.flushAll(true); } await run([C], 40);
    ok('все 45 писем дошли', pals.every(P => texts(C, P).includes('от ' + P.name)), pals.filter(P => texts(C, P).length).length + ' из 45');
  }
  section('23. программу убили в миг отправки: ключ сообщения не повторяется');
  {
    const seen = new Map(), fresh = [], enc = Session.prototype.encrypt; let twice = 0, lost = 0;
    Session.prototype.encrypt = function (t) { const b = enc.call(this, t), o = b[1] & 1 ? 1130 : 2; fresh.push([b64(b.slice(o, o + 32)) + b64(b.slice(o + 36, o + 40)), String(t)]); return b; };
    const gone = () => { for (const [k, t] of fresh.splice(0)) { if (seen.has(k) && seen.get(k) !== t) twice++; seen.set(k, t); } };   // считаем только ушедшее в сеть
    for (let n = 1; n <= 12; n++) {
      const V = client('в', base), X = client('д', base); await pair(V, X); if (n % 2) await run([V, X], 4); await X.chat.sendText(V.b, 'раз'); await X.chat.flushAll(true); await V.chat.sendText(X.b, 'до сбоя'); await V.chat.sendFile(X.b, { bytes: randomBytes(9000), kd: 'file', nm: 'ф.bin' });
      let left = Math.ceil(n / 2), snap = null; const cut = (f, name) => async function (...a) { if (snap) throw new core.NetError('убита'); const r = await f.apply(this, a); if (name !== 'poll') gone(); if (!--left) { snap = new Map(V.disk); fresh.length = 0; } return r; }, keep = { send: V.net.send, sendBatch: V.net.sendBatch, poll: V.net.poll };
      for (const k in keep) V.net[k] = cut(keep[k], k); for (let i = 0; i < 9 && !snap; i++) { try { await V.chat.tick(); await V.chat.flushAll(true); } catch {} } V.chat.halt(); fresh.length = 0;
      Object.assign(V.net, keep); V.disk.clear(); for (const [k, v] of snap) V.disk.set(k, v); V.restart(); await V.chat.sendText(X.b, 'после сбоя'); await run([V, X], 10); gone();
      if (!texts(X, V).includes('после сбоя') || !texts(X, V).includes('до сбоя') || texts(V, X).filter(x => x === 'раз').length !== 1) lost++;
    }
    Session.prototype.encrypt = enc; ok('ключ не повторился', !twice, 'повторов ' + twice); ok('ни одно письмо не пропало и не задвоилось', !lost, 'сбоев ' + lost);
  }
  section('24. после переноса чаты на дорожках заводятся заново не разом');
  {
    const log = [], net = core.createLaneNet(Array.from({ length: 32 }, (_, i) => ({ base, lane: i })), async (u, o) => { if (u.endsWith('/q/new')) log.push(Date.now()); return fetch(u, o); });
    const V = client('перенёс', base, net), pals = []; await V.chat.enable(); for (let i = 0; i < 4; i++) { const P = client('д' + i, base); await P.chat.enable(); add(V, P.name, P); add(P, V.name, V); await P.chat.startChat(V.b); await until([V, P], () => V.chat.state.ch[P.b] && V.chat.state.ch[P.b].st === 'ready' && P.chat.state.ch[V.b].st === 'ready'); pals.push(P); }
    log.length = 0; const left = () => Object.values(V.chat.state.ch).filter(c => c.needReset).length; await V.chat.resetAll(); for (let i = 0; i < 6; i++) await V.chat.tick();
    ok('сразу заведён один чат, остальные ждут своего времени', left() >= 2, 'ждут ' + left());
    const late = pals.find(P => V.chat.state.ch[P.b].needReset); await late.chat.sendText(V.b, 'пока ждал'); await until([V, late], () => texts(V, late).length > 0, 8000); const heard = texts(V, late).includes('пока ждал');
    const mine = pals.find(P => V.chat.state.ch[P.b].needReset); if (mine) { await V.chat.sendText(mine.b, 'пишу сам'); ok('написал сам — чат заводится, не дожидаясь', await until([V, mine], () => texts(mine, V).includes('пишу сам'), 12000)); }
    ok('письмо, пришедшее в ожидании, не пропало', heard); ok('в итоге заведены все', await until([V, ...pals], () => !left(), 40000), 'осталось ' + left());
    for (const P of pals) await V.chat.sendText(P.b, 'всем'); ok('и все работают', await until([V, ...pals], () => pals.every(P => texts(P, V).includes('всем')), 20000)); V.chat.halt();
  }
  {
  // дальше — проверки после третьей перепроверки: «осторожный» и заблокированный не должны узнать, в сети ли ты
  const less = (a, b) => Buffer.compare(Buffer.from(a.b, 'base64'), Buffer.from(b.b, 'base64')) < 0, alone = async (V, n = 4) => { for (let i = 0; i < n; i++) { await V.chat.tick(); await V.chat.flushAll(true); } };
  const duo2 = async first => { let V, X; do { V = client('жертва', base); X = client('злой', base); } while (first !== undefined && less(V, X) !== first); await pair(V, X); await run([V, X], 8); return [V, X]; };
  const raw = async (X, V, m) => { const ch = X.chat.state.ch[V.b], s = Session.fromJSON(ch.s), b = s.encrypt(JSON.stringify(m)); ch.s = JSON.parse(JSON.stringify(s)); return X.net.send(ch.tx.w, X.chat.wrap(unb64(ch.tx.k), b)); };
  const lies = async (X, V) => { const ch = X.chat.state.ch[V.b]; return (await X.net.poll([ch.rx.r, ...(ch.rxb ? [ch.rxb.r] : [])], [], 60)).m.length; };
  const mark = (V, X, how) => { if (how === 'осторожно') V.contacts.find(X.b).careful = true; else V.chat.setBlocked(X.b, true); };
  section('25. «осторожному» и заблокированному руна сама не отвечает ни на что');
  for (const how of ['осторожно', 'заблокирован']) {
    const was = clock.shift, seen = {}, watch = async (name, V, X, go) => { await alone(V, 6); const n = await lies(X, V); for (let i = 1; i <= 3; i++) { await go(i); await alone(V, 3); } seen[name] = await lies(X, V) - n; clock.shift = was; };
    { const [V, X] = await duo2(true); mark(V, X, how); await watch('секрет пары', V, X, i => { clock.shift = was + i * 864e5 + 6e4; V.chat.state.ps[X.b].st = 'sent'; }); }
    { const [V, X] = await duo2(); await raw(X, V, { t: 'mf', id: 'q1', ts: 1, f: { i: '00112233445566aa', k: b64(randomBytes(32)), s: 50000, hs: b64(randomBytes(32)), kd: 'file' } }); await alone(V, 2); mark(V, X, how); await watch('дозапрос файла', V, X, i => { clock.shift = was + i * 11 * 6e4; return raw(X, V, { t: 'i' }); }); }
    { const [V, X] = await duo2(), g = await V.chat.createGroup('старая', [X.b]); await run([V, X], 6); await X.chat.acceptInvite(g); await run([X, V], 8); mark(V, X, how); await watch('старая группа', V, X, () => raw(X, V, { t: 'gj', g })); }
    { const [V, X] = await duo2(false); mark(V, X, how); await X.net.del([X.chat.state.ch[V.b].rxb.r]); X.chat.state.ch[V.b].rxb = null; await V.chat.sendFile(X.b, { bytes: randomBytes(9000), kd: 'file', nm: 'a' }); await alone(V, 6); await watch('зависший файл', V, X, () => raw(X, V, { t: 'ps', k: b64(randomBytes(32)) })); }
    ok(how + ': новых пакетов нет', Object.values(seen).every(n => n === 0), JSON.stringify(seen));
    for (const m of [{ t: 'bye' }, { t: 'x', c: 1 }]) { const [V, X] = await duo2(); mark(V, X, how); await alone(V, 6); const w = X.chat.state.ch[V.b].tx.w; await raw(X, V, m); await alone(V, 3); ok(how + ': после «' + m.t + '» ящик не исчезает', !V.chat.state.ch[X.b] && await X.net.send(w, randomBytes(4096)) === 'ok'); }
  }
  section('26. пометка действует сразу, даже если руну тут же закрыли');
  for (const how of ['осторожно', 'заблокирован']) { let bad = 0; for (let k = 0; k < 6; k++) { const V = client('в', base, null, { deps: { hushMs: undefined } }), X = client('х', base); await pair(V, X); await run([V, X], 4); mark(V, X, how); await V.chat.tick(); const c = V.chat.state.ch[X.b]; await new Promise(r => setTimeout(r, 150)); if (![c.rx.r, c.rxb.r].every(r => V.chat.state.hush[r])) bad++; } ok(how + ': все ящики чата помечены за один такт', !bad, 'не помечены у ' + bad + ' из 6'); }
  { const V = client('в', base, null, { deps: { hushMs: undefined } }), X = client('х', base); await pair(V, X); await run([V, X], 4); V.net.quiet = () => new Promise(() => {}); V.contacts.find(X.b).careful = true; const t = Date.now(); await X.chat.sendText(V.b, 'дойди'); await X.chat.flushAll(true); await V.chat.tick(); ok('пометка зависла — приём писем идёт', texts(V, X).includes('дойди') && Date.now() - t < 5000); V.chat.halt(); }
  section('27. открытый ящик забили мусором: первое письмо и заявка по тегу всё равно дойдут');
  {
    const was = clock.shift, own = core.createNet(base), fill = async w => { for (let i = 0; i < 2064; i += 16) await own.sendBatch(Array.from({ length: 16 }, () => [w, randomBytes(4096)])); };
    const V = client('хозяин', base), D = client('друг', base), Z = client('незнакомец', base); for (const c of [V, D, Z]) await c.chat.enable(); await V.chat.setTag('zabityi', 7);
    await fill(V.chat.state.inbox.w); await fill(V.chat.state.tag.door.w); add(D, 'в', V); await D.chat.startChat(V.b); await Z.chat.knock('zabityi', 'привет'); await alone(D, 3); await alone(Z, 3);
    await alone(V, 80); ok('с первого раза пропали', !V.chat.state.req[D.b] && !(V.chat.state.knocks || {})[Z.b]);
    clock.shift = was + 13 * 3600e3; await run([D, Z, V], 8); ok('повторились сами и дошли', !!V.chat.state.req[D.b] && !!(V.chat.state.knocks || {})[Z.b], `чат ${!!V.chat.state.req[D.b]}, заявка ${!!(V.chat.state.knocks || {})[Z.b]}`);
    V.chat.declineKnock(Z.b); clock.shift = was + 40 * 3600e3; await run([Z, V], 6); ok('отклонённая заявка повтором не возвращается', !(V.chat.state.knocks || {})[Z.b]);
    await V.chat.acceptRequest(D.b, 'д'); await run([V, D], 6); await D.chat.sendText(V.b, 'ура'); await run([D, V], 4); ok('чат открылся, повторять больше нечего', texts(V, D).includes('ура') && !D.chat.state.ch[V.b].hello); clock.shift = was;
  }
  section('28. суточные дела групп наступают и при коротких заходах, но не разом');
  {
    const log = [], was = clock.shift, wait = ms => new Promise(r => setTimeout(r, ms)), mk = () => core.createLaneNet(Array.from({ length: 32 }, (_, i) => ({ base, lane: i })), async (u, o) => { if (u.endsWith('/feed/keep')) log.push([clock.shift, +o.headers['X-Runa-Lane']]); return fetch(u, o); });
    const O = client('владелец', base, mk()), ids = []; await O.chat.enable(); for (let i = 0; i < 4; i++) ids.push(await F(O).create('g', { name: 'г' + i }));
    const visit = async (at, min) => { clock.shift = at; O.chat.halt(); O.restart(); for (let i = 0; i < min * 12; i++) { clock.shift += 5e3; await O.chat.tick(); await wait(40); } };
    for (const id of ids) { const f = O.chat.state.feeds[id]; f.keep = f.rot = Date.now() + was; } O.chat.tick(); await wait(100);
    for (let d = 1; d <= 4; d++) await visit(was + d * 864e5 + 36e5, 3); ok('заходы по 3 минуты в сутки: продлены все', new Set(log.map(x => x[1])).size === 4, 'продлено ' + new Set(log.map(x => x[1])).size + ' из 4');
    log.length = 0; await visit(was + 70 * 864e5, 4); await visit(was + 71 * 864e5, 4); const lanes = new Set(log.map(x => x[1])).size, most = Math.max(...log.map(x => log.filter(y => y[0] === x[0]).length)); ok('вернулся через два месяца: продлены все, но не в один миг', lanes === 4 && most <= 2, `лент ${lanes}, разом не больше ${most}`); O.chat.halt(); clock.shift = was;
  }
  }
} catch (e) { console.error(e); ok('без исключений', false, e.message); }
await finish();
