// Сквозной тест рэтчета и кадров сессии.
// Настоящие: X25519, ChaCha20-Poly1305, HKDF, HMAC, SHA-256 (из Node).
// Заглушка: ML-KEM-768 — тех же размеров и согласованная, чтобы проверить ПРОТОКОЛ и РАЗМЕРЫ кадров.
import fs from 'node:fs';
import crypto from 'node:crypto';

const html = fs.readFileSync(new URL('../session.html', import.meta.url), 'utf8');
const mod = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const sR = mod.indexOf('const RT = (() => {');
const eR = mod.indexOf('const { Session } = RT;') + 'const { Session } = RT;'.length;
const sC = mod.indexOf('const CELL = 2048');
const eC = mod.indexOf('\n}', mod.indexOf('function unpackPayload(')) + 2;
if (sR < 0 || sC < 0) throw new Error('не выделил блоки');
const code = mod.slice(sR, eR) + '\n' + mod.slice(sC, eC);

const te = new TextEncoder(), td = new TextDecoder();
const u8 = b => new Uint8Array(b.buffer ? b.buffer : b, b.byteOffset || 0, b.byteLength || b.length);
const cat = (...a) => { let n = a.reduce((s, x) => s + x.length, 0), o = new Uint8Array(n), p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const randomBytes = n => new Uint8Array(crypto.randomBytes(n));
const sha256 = m => new Uint8Array(crypto.createHash('sha256').update(Buffer.from(m)).digest());
const hmac = (_h, k, m) => new Uint8Array(crypto.createHmac('sha256', Buffer.from(k)).update(Buffer.from(m)).digest());
const hkdf = (_h, ikm, salt, info, len) =>
  new Uint8Array(crypto.hkdfSync('sha256', Buffer.from(ikm), Buffer.from(salt || new Uint8Array(0)), Buffer.from(info || new Uint8Array(0)), len));
const chacha20poly1305 = (key, nonce, aad) => ({
  encrypt(pt) {
    const c = crypto.createCipheriv('chacha20-poly1305', Buffer.from(key), Buffer.from(nonce), { authTagLength: 16 });
    if (aad && aad.length) c.setAAD(Buffer.from(aad), { plaintextLength: pt.length });
    return new Uint8Array(Buffer.concat([c.update(Buffer.from(pt)), c.final(), c.getAuthTag()]));
  },
  decrypt(ct) {
    const body = Buffer.from(ct.subarray(0, ct.length - 16)), tag = Buffer.from(ct.subarray(ct.length - 16));
    const d = crypto.createDecipheriv('chacha20-poly1305', Buffer.from(key), Buffer.from(nonce), { authTagLength: 16 });
    if (aad && aad.length) d.setAAD(Buffer.from(aad), { plaintextLength: body.length });
    d.setAuthTag(tag);
    return new Uint8Array(Buffer.concat([d.update(body), d.final()]));
  },
});
const SPKI = Buffer.from('302a300506032b656e032100', 'hex'), PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const pubFromRaw = r => crypto.createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(r)]), format: 'der', type: 'spki' });
const privFromRaw = r => crypto.createPrivateKey({ key: Buffer.concat([PKCS8, Buffer.from(r)]), format: 'der', type: 'pkcs8' });
const x25519 = {
  utils: { randomPrivateKey: () => randomBytes(32) },
  getPublicKey: p => new Uint8Array(crypto.createPublicKey(privFromRaw(p)).export({ format: 'der', type: 'spki' })).slice(12),
  getSharedSecret: (p, q) => new Uint8Array(crypto.diffieHellman({ privateKey: privFromRaw(p), publicKey: pubFromRaw(q) })),
};
// ЗАГЛУШКА ML-KEM-768: размеры настоящие (ek 1184, ct 1088, ss 32), согласованность — через seed
const ml_kem768 = {
  keygen() { const seed = randomBytes(32); return { publicKey: cat(seed, randomBytes(1184 - 32)), secretKey: cat(seed, randomBytes(32)) }; },
  encapsulate(ek) { const m = randomBytes(32); return { cipherText: cat(m, randomBytes(1088 - 32)), sharedSecret: sha256(cat(ek.slice(0, 32), m)) }; },
  decapsulate(ct, dk) { return sha256(cat(dk.slice(0, 32), ct.slice(0, 32))); },
};

const hexu = u => [...u].map(x => x.toString(16).padStart(2, '0')).join('');
const X_PUB = 32, KEM_EK = 1184, KEM_CT = 1088, FP_LEN = 8;
const API = new Function('te', 'td', 'cat', 'randomBytes', 'sha256', 'hmac', 'hkdf', 'chacha20poly1305', 'x25519', 'ml_kem768', 'hexu', 'X_PUB', 'KEM_EK', 'KEM_CT', 'FP_LEN',
  code + '\nreturn { Session, realCells, randCell, CELL, CELL_HEAD, T_REAL, T_COVER, T_BYE, packText, packFile, packSticker, unpackPayload };')
  (te, td, cat, randomBytes, sha256, hmac, hkdf, chacha20poly1305, x25519, ml_kem768, hexu, X_PUB, KEM_EK, KEM_CT, FP_LEN);
const { Session, realCells, randCell, CELL, CELL_HEAD, T_REAL, T_COVER, T_BYE, packText, packFile, packSticker, unpackPayload } = API;

let fails = 0;
const ok = (n, c, e = '') => { console.log((c ? '  ok   ' : '  FAIL ') + n + (e ? ' — ' + e : '')); if (!c) fails++; };
const eqB = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// --- установка сессии ---
const bPriv = x25519.utils.randomPrivateKey(), bPub = x25519.getPublicKey(bPriv);
const bKem = ml_kem768.keygen();
const bundle = cat(bPub, bKem.publicKey);
const A = Session.initiator(bundle, randomBytes(8));
const B = Session.responder(bPriv, bKem.secretKey);

console.log('=== 1. рэтчет: сообщения ходят в обе стороны ===');
{
  const A2 = Session.initiator(bundle, randomBytes(8));
  const B2 = Session.responder(bPriv, bKem.secretKey);
  const frames = [];
  const send = (S, text, mid) => { const cell = realCells(packText(text), mid)[0]; const f = S.encryptBytes(cell); frames.push(f.length); return f; };
  const recv = (S, f) => { const cell = S.decryptBytes(f); return unpackPayload(cell.slice(CELL_HEAD, CELL_HEAD + new DataView(cell.buffer, cell.byteOffset, cell.length).getUint16(3))); };

  const f1 = send(A2, 'привет от A', 1);
  ok('B читает первое сообщение A', recv(B2, f1).text === 'привет от A');
  const f2 = send(B2, 'привет от B', 2);
  ok('A читает ответ B', recv(A2, f2).text === 'привет от B');
  const f3 = send(A2, 'второе от A', 3);
  ok('B читает второе A (после смены цепочки)', recv(B2, f3).text === 'второе от A');

  console.log('\n=== 2. ВСЕ кадры одного размера (утечка handshake закрыта) ===');
  const uniq = [...new Set(frames)];
  ok('размеры кадров совпадают', uniq.length === 1, 'размеры: ' + uniq.join(', ') + ' Б');
  ok('кадр ровно 3250 Б: на этом держится маскировка', uniq[0] === 3250, uniq[0] + ' Б');

  console.log('\n=== 3. доставка вне порядка ===');
  const A3 = Session.initiator(bundle, randomBytes(8)), B3 = Session.responder(bPriv, bKem.secretKey);
  const m1 = send(A3, 'раз', 1), m2 = send(A3, 'два', 2), m3 = send(A3, 'три', 3);
  const r3 = recv(B3, m3), r1 = recv(B3, m1), r2 = recv(B3, m2);
  ok('сообщения вне порядка читаются', r3.text === 'три' && r1.text === 'раз' && r2.text === 'два');

  console.log('\n=== 4. мусор не принимается, состояние не ломается ===');
  const A4 = Session.initiator(bundle, randomBytes(8)), B4 = Session.responder(bPriv, bKem.secretKey);
  recv(B4, send(A4, 'установили', 1));
  let accepted = 0;
  for (let i = 0; i < 300; i++) {
    const g = send(A4, 'жертва', 2); const bad = new Uint8Array(g); bad[20 + (i % 100)] ^= 1 << (i % 8);
    try { B4.decryptBytes(bad); accepted++; } catch (e) {}
  }
  ok('подделанные кадры отклонены все', accepted === 0, 'принято: ' + accepted);
  ok('после мусора подлинное сообщение проходит', recv(B4, send(A4, 'я живой', 3)).text === 'я живой');

  console.log('\n=== 5. типы кадров: прикрытие и прощание не путаются с текстом ===');
  const cover = randCell(T_COVER), bye = randCell(T_BYE);
  ok('тип прикрытия = 1', cover[0] === T_COVER);
  ok('тип прощания = 2', bye[0] === T_BYE);
  const encCover = A2.encryptBytes(cover);
  ok('кадр прикрытия того же размера', encCover.length === uniq[0], encCover.length + ' Б');
  ok('B распознаёт прикрытие', B2.decryptBytes(encCover)[0] === T_COVER);

  console.log('\n=== 6. файл: сборка из многих ячеек ===');
  const big = randomBytes(60000);
  const cells = realCells(packFile('p.png', 'image/png', big), 7);
  const A5 = Session.initiator(bundle, randomBytes(8)), B5 = Session.responder(bPriv, bKem.secretKey);
  const parts = [];
  let sz = new Set();
  for (const c of cells) { const f = A5.encryptBytes(c); sz.add(f.length); const dec = B5.decryptBytes(f);
    const len = new DataView(dec.buffer, dec.byteOffset, dec.length).getUint16(3);
    parts.push(dec.slice(CELL_HEAD, CELL_HEAD + len)); }
  const asm = unpackPayload(cat(...parts));
  ok('файл собран байт-в-байт', asm.kind === 'file' && asm.name === 'p.png' && eqB(asm.bytes, big), cells.length + ' ячеек');
  ok('все кадры файла одного размера', sz.size === 1, [...sz].join(','));

  console.log('\n=== 7. стикер: номер внутри обычной ячейки, размер кадра не меняется ===');
  const A6 = Session.initiator(bundle, randomBytes(8)), B6 = Session.responder(bPriv, bKem.secretKey);
  const hsFrame = send(A6, 'первый кадр с handshake', 1);
  ok('кадр с handshake тоже 3250 Б', hsFrame.length === 3250, hsFrame.length + ' Б');
  recv(B6, hsFrame);
  const stCells = realCells(packSticker(7), 9);
  ok('стикер занимает ровно одну ячейку', stCells.length === 1);
  ok('ячейка стикера того же размера, что и у текста', stCells[0].length === CELL && CELL === realCells(packText('привет'), 1)[0].length);
  const stFrame = A6.encryptBytes(stCells[0]);
  ok('кадр со стикером ровно 3250 Б', stFrame.length === 3250, stFrame.length + ' Б');
  const textFrame = A6.encryptBytes(realCells(packText('x'.repeat(1500)), 2)[0]);
  const coverFrame = A6.encryptBytes(randCell(T_COVER));
  ok('стикер, текст и прикрытие снаружи неотличимы по размеру', textFrame.length === 3250 && coverFrame.length === 3250);
  const dec = recv(B6, stFrame);
  ok('собеседник получает номер стикера', dec.kind === 'sticker' && dec.id === 7, JSON.stringify(dec));
  ok('в пакете стикера только номер', packSticker(16).length === 2 && packSticker(16)[0] === 2 && packSticker(16)[1] === 16);
  let refused = 0;
  for (const bad of [0, -1, 256, 1.5, NaN, '3', null]) { try { packSticker(bad); } catch { refused++; } }
  ok('неверные номера не упаковываются', refused === 7, refused + ' из 7');
  let truncated = false; try { unpackPayload(Uint8Array.of(2)); } catch { truncated = true; }
  ok('обрезанный пакет стикера отклоняется', truncated);
  let zero = false; try { unpackPayload(Uint8Array.of(2, 0)); } catch { zero = true; }
  ok('стикер с номером 0 отклоняется', zero);
  let unknown = false; try { unpackPayload(Uint8Array.of(9, 1)); } catch { unknown = true; }
  ok('неизвестный тип отклоняется (его молча пропустит старая версия)', unknown);
  ok('текст и файл читаются как раньше', unpackPayload(packText('ё')).text === 'ё' && unpackPayload(packFile('a', 'b/c', Uint8Array.of(1, 2))).bytes.length === 2);
}

console.log('\n=== код безопасности: обязательство не даёт подобрать совпадение ===');
{
  const a0 = mod.indexOf('const sasCommit = '), b0 = mod.indexOf('// ---- маскировка трафика'), hx = u => Buffer.from(u).toString('hex');
  const u32 = n => { const u = new Uint8Array(4); new DataView(u.buffer).setUint32(0, n); return u; };
  const { SasGate, computeSAS, sasCommit } = new Function('te', 'cat', 'sha256', 'u32', 'randomBytes', 'hexu', mod.slice(a0, b0) + '\nreturn { SasGate, computeSAS, sasCommit };')(te, cat, sha256, u32, randomBytes, hx);
  const fr = (k, v) => { const u = randomBytes(3250); u[0] = k; u.set(v, 1); return u; };
  const side = (role, wire) => { const s0 = { out: null, bad: null }; s0.gate = new SasGate(role, u => wire(u), (rA, rB) => { s0.out = [rA, rB]; }, w => { s0.bad = w; }); return s0; };
  const kA = randomBytes(1216), kB = randomBytes(1216), kM = randomBytes(1216), kM2 = randomBytes(1216);
  const wire = [];
  const link2 = () => { let A, B; A = side('A', u => { wire.push(u); B.gate.onFrame(u); }); B = side('B', u => { wire.push(u); A.gate.onFrame(u); }); return [A, B]; };
  const [A, B] = link2(); A.gate.start();
  ok('кадры проверки тоже ровно 3250 Б: по размеру не видно ни начала сессии, ни того, кто её начал', wire.length === 3 && wire.every(u => u.length === 3250), wire.map(u => u.length).join(','));
  const sas = (role, me, peer, o) => computeSAS(role, me, peer, 'aa', 'bb', ...o), sA = sas('A', kA, kB, A.out), sB = computeSAS('B', kB, kA, 'bb', 'aa', ...B.out);
  ok('честный обмен: код одинаковый, 12 цифр', sA === sB && /^\d{4}-\d{4}-\d{4}$/.test(sA), sA);
  ok('каждый раз новый, даже с теми же ключами', (() => { const [C, D] = link2(); C.gate.start(); return !!D.out && sas('A', kA, kB, C.out) !== sA; })());
  // посредник ведёт два обмена: с аней (он «Б») и с борей (он «А»). Своё число ане он обязан отдать до того, как увидит её
  let fromA = []; const vA = side('A', u => fromA.push(u)); vA.gate.start();
  let fromB = []; const vB = side('B', u => fromB.push(u));
  const m1 = randomBytes(32), m2 = randomBytes(32);
  vA.gate.onFrame(fr(0xc2, m1)); vB.gate.onFrame(fr(0xc1, sasCommit(m2)));
  const codeA = sas('A', kA, kM, vA.out);                     // код ани уже решён; теперь посреднику нужно число, от которого у бори будет такой же
  let forged = null; for (let i = 0; i < 2000 && !forged; i++) { const t = randomBytes(32); if (computeSAS('B', kB, kM2, 'bb', 'cc', t, fromB[0].slice(1, 33)).slice(0, 2) === codeA.slice(0, 2)) forged = t; }
  ok('подобрать подходящее число легко (тут — под две цифры)', !!forged);
  vB.gate.onFrame(fr(0xc3, forged));
  ok('но показать его вместо обещанного нельзя: обмен обрывается', vB.bad === 'commit' && vB.out === null);
  const wrong = side('A', () => {}); wrong.gate.start(); wrong.gate.onFrame(fr(0xc3, m1));
  ok('чужой порядок сообщений — отказ', wrong.bad === 'order' && wrong.out === null);
  const cut = side('B', () => {}); cut.gate.onFrame(new Uint8Array(3250));
  ok('кадр старой версии вместо обязательства — отказ', cut.bad === 'order');
  const short = side('B', () => {}); short.gate.onFrame(cat(Uint8Array.of(0xc1), sasCommit(m1)));
  ok('короткий кадр проверки (33 Б) — отказ', short.bad === 'order' && short.out === null);
}

console.log('\n' + (fails ? 'ЕСТЬ ПРОБЛЕМЫ ✗ (' + fails + ')' : 'ВСЁ ВЕРНО ✓'));
process.exit(fails ? 1 : 0);
