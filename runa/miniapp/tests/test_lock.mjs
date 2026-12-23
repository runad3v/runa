// Тест сейфа с паролем, прямо из app.html: хранилище под ключом данных (ChaCha20-Poly1305), замок v2
// (PBKDF2 600k → scrypt → запертый ключ данных), пароль-обманка, переход старого замка v1 на новую схему.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const mod = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const s = mod.indexOf('const KDF_ITER = 600000;');
const e = mod.indexOf('\n', mod.indexOf('const saveContacts = '));
if (s < 0 || e < s) throw new Error('не выделил блок сейфа');
const code = mod.slice(s, e);

// настоящие примитивы из собранной библиотеки (те же, что в браузере)
const tmp = path.join(os.tmpdir(), `runa-lock-${process.pid}.mjs`);
fs.copyFileSync(path.join(here, '..', 'runa-crypto.js'), tmp);
const { chacha20poly1305, hkdf, hmac, sha256, scryptAsync } = await import(pathToFileURL(tmp).href);
fs.rmSync(tmp, { force: true });
const { makePbkdf2, makeScrypt, makeLockKdf, SCRYPT_LOG_N, SCRYPT_LOG_N_LOW, LOCK_ITER } = await import(new URL('../js/kdf.js', import.meta.url).href);

const te = new TextEncoder(), td = new TextDecoder();
const randomBytes = n => new Uint8Array(crypto.randomBytes(n));
const b64 = u => Buffer.from(u).toString('base64');
const unb64 = s => new Uint8Array(Buffer.from(s, 'base64'));
const NONCE = 12;
// простейший localStorage
const store = new Map();
const quota = { max: Infinity, failOn: null };               // предел памяти и «сбой записи» на заданном имени
const localStorage = { getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    let n = k.length + String(v).length; for (const [a, b] of store) if (a !== k) n += a.length + b.length;
    if (n > quota.max || quota.failOn === k) throw new DOMException('нет места', 'QuotaExceededError');
    store.set(k, String(v));
  }, removeItem: k => store.delete(k), clear: () => store.clear(), key: i => [...store.keys()][i], get length() { return store.size; } };
const loadJSON = (k, def) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch { return def; } };
const saveJSON = (k, o) => { try { localStorage.setItem(k, JSON.stringify(o)); return true; } catch { return false; } };   // как в app.html
const LS = { id: 'id', contacts: 'c', sessions: 's', lock: 'lock' };
let identity = { xPriv: randomBytes(32), xPub: randomBytes(32), kemEk: randomBytes(1184), kemDk: randomBytes(64) };
let contacts = [{ name: 'боря', bundle: b64(randomBytes(1216)), verified: true }];
let sessions = { a: { x: 1 } };

const pbkdf2 = makePbkdf2({});   // в node есть crypto.subtle: тот же путь, что в браузере на https
// scrypt в тесте маленький (2^12), чтобы не ждать: настоящий размер и векторы RFC 7914 проверяет test_kdf.mjs.
// calls считает вызовы, failAt — «не хватило памяти» на заданном размере.
const N_TEST = 12, N_TEST_LOW = 10;
let calls = 0, failAt = null;
const realScrypt = makeScrypt(scryptAsync);
const scrypt = async (p, salt, logN, bytes) => { calls++; if (failAt === logN || failAt === 'all') throw new RangeError('Array buffer allocation failed'); return realScrypt(p, salt, logN, bytes); };
const lockKdf = makeLockKdf({ pbkdf2, scrypt, hkdf, sha256 });
const hex = u => Buffer.from(u).toString('hex');
const cat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const makeV = id => new Function('te', 'td', 'randomBytes', 'b64', 'unb64', 'NONCE', 'chacha20poly1305', 'crypto', 'loadJSON', 'saveJSON', 'LS', 'identity', 'contacts', 'sessions', 'localStorage', 'pbkdf2', 'lockKdf', 'SCRYPT_LOG_N', 'SCRYPT_LOG_N_LOW', 'hkdf', 'hmac', 'sha256', 'hex', 'cat', 'LOCKX', 'location', 'env',
  'let talk = env.talk, storeFrozen = false;\n' + code + '\nreturn { deriveVaultKey, secSave, secLoad, swapVault, staleLock, frozen: () => storeFrozen, isLocked, newLock, unlockWith, upgradeLock, lockKeys, unwrapKey, sameBytes, padTo, histName, physKey, migrateHistNames, vaultExtraKeys, sealBlob, openBlob, mediaKey, setKey: k => { vaultKey = k; }, getKey: () => vaultKey };')
  (te, td, randomBytes, b64, unb64, NONCE, chacha20poly1305, crypto.webcrypto, loadJSON, saveJSON, LS, id, contacts, sessions, localStorage, pbkdf2, lockKdf, N_TEST, N_TEST_LOW, hkdf, hmac, sha256, hex, cat, 'runa_lockx_v1', { reload: () => { env.reloads++; } }, env);
const env = { reloads: 0, stops: 0, talk: { stop: () => { env.stops++; } } };
const V = makeV(identity);
// личность и контакты под текущим ключом (или открыто)
const rewriteVault = () => {
  V.secSave(LS.id, { xPriv: b64(identity.xPriv), xPub: b64(identity.xPub), kemEk: b64(identity.kemEk), kemDk: b64(identity.kemDk) });
  V.secSave(LS.contacts, contacts);
};
const readVaultExtras = () => V.vaultExtraKeys().map(k => [k, V.secLoad(k, null)]);
const writeVaultExtras = list => { for (const [k, v] of list) if (v != null) V.secSave(k, v); };

let fails = 0;
const ok = (n, c, x = '') => { console.log((c ? '  ok   ' : '  FAIL ') + n + (x ? ' — ' + x : '')); if (!c) fails++; };
const eq = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);
const opens = key => { V.setKey(key); const good = V.secLoad(LS.id, null) != null; V.setKey(null); return good; };

console.log('=== 1. без пароля — обычное хранение ===');
V.secSave(LS.id, { a: 1 });
ok('пишется открыто', JSON.parse(localStorage.getItem(LS.id)).a === 1);
ok('читается', V.secLoad(LS.id, null).a === 1);
ok('замок не стоит', V.isLocked() === false);

console.log('\n=== 2. ставим пароль (замок v1, как до выпуска 28) ===');
const salt = b64(randomBytes(16));
const t0 = Date.now();
const key = await V.deriveVaultKey('очень секретный пароль', salt);
const dt = Date.now() - t0;
V.setKey(key); saveJSON(LS.lock, { v: 1, salt });
rewriteVault();
ok('ключ выведен (600k итераций)', key.length === 32, dt + ' мс');
ok('замок стоит', V.isLocked() === true);
const rawId = JSON.parse(localStorage.getItem(LS.id));
ok('личность в хранилище зашифрована', rawId.e === 1 && !!rawId.c);
ok('приватный ключ не виден в открытую', !localStorage.getItem(LS.id).includes(b64(identity.xPriv)));
ok('контакты зашифрованы', JSON.parse(localStorage.getItem(LS.contacts)).e === 1);

console.log('\n=== 3. читаем правильным ключом ===');
const back = V.secLoad(LS.id, null);
ok('личность расшифрована верно', back && back.xPriv === b64(identity.xPriv));
ok('контакты расшифрованы', V.secLoad(LS.contacts, null)[0].name === 'боря');

console.log('\n=== 4. неверный пароль ===');
const wrong = await V.deriveVaultKey('не тот пароль', salt);
V.setKey(wrong);
ok('неверным паролем ничего не достать', V.secLoad(LS.id, null) === null);
V.setKey(null);
ok('без ключа ничего не достать', V.secLoad(LS.id, null) === null);

console.log('\n=== 5. снимаем пароль ===');
V.setKey(key);
ok('снова читается верным ключом', V.secLoad(LS.id, null).xPriv === b64(identity.xPriv));
V.setKey(null); localStorage.removeItem(LS.lock); rewriteVault();
ok('замок снят', V.isLocked() === false);
ok('данные снова в открытом виде и целы', JSON.parse(localStorage.getItem(LS.id)).xPriv === b64(identity.xPriv));

console.log('\n=== 6. чаты и история тоже под паролем ===');
V.setKey(null);
V.secSave('runa_chats_v1', { inbox: { r: 'СЕКРЕТНЫЙТОКЕН' } }); V.secSave('runa_hist_v1:abc', [{ x: 'тайный текст' }]);
let extra = readVaultExtras();
V.setKey(key); saveJSON(LS.lock, { v: 1, salt }); rewriteVault(); writeVaultExtras(extra);
ok('чаты зашифрованы', JSON.parse(localStorage.getItem('runa_chats_v1')).e === 1 && !localStorage.getItem('runa_chats_v1').includes('СЕКРЕТНЫЙТОКЕН'));
ok('история зашифрована', JSON.parse(localStorage.getItem('runa_hist_v1:abc')).e === 1 && !localStorage.getItem('runa_hist_v1:abc').includes('тайный'));
ok('с паролем читается', V.secLoad('runa_hist_v1:abc', null)[0].x === 'тайный текст');
extra = readVaultExtras();
V.setKey(null); localStorage.removeItem(LS.lock); rewriteVault(); writeVaultExtras(extra);
ok('при снятии пароля данные целы', V.secLoad('runa_chats_v1', null).inbox.r === 'СЕКРЕТНЫЙТОКЕН');

console.log('\n=== 7. новый замок (v2): PBKDF2 → scrypt → запертый случайный ключ данных ===');
{
  calls = 0;
  const { key: dk, meta } = await V.newLock('пароль из нескольких слов');
  ok('замок второй версии со всеми полями', meta.v === 2 && unb64(meta.s).length === 16 && unb64(meta.t).length === 16 && meta.n === N_TEST && !!meta.w.c && unb64(meta.d.h).length === 32 && meta.salt === undefined);
  ok('ключ данных случайный, 32 байта, в замке его в открытом виде нет', dk.length === 32 && !JSON.stringify(meta).includes(b64(dk)));
  ok('на новый замок — один проход scrypt', calls === 1, String(calls));
  saveJSON(LS.lock, meta);
  ok('замок стоит', V.isLocked() === true);
  calls = 0;
  const r = await V.unlockWith('пароль из нескольких слов', meta, opens);
  ok('верный пароль отдаёт тот же ключ данных', r && eq(r.key, dk) && !r.duress && !r.upgrade);
  ok('вход — один проход scrypt', calls === 1, String(calls));
  ok('неверный пароль — ничего', await V.unlockWith('пароль из нескольких слоф', meta, opens) === null);
  ok('пустой пароль — ничего', await V.unlockWith('', meta, opens) === null);
  const k2 = await V.lockKeys('пароль из нескольких слов', Object.assign({}, meta, { t: b64(randomBytes(16)) }));
  ok('другая соль scrypt — другой ключ: замок не открыть', V.unwrapKey(k2.kek, meta.w) === null);
  const k3 = await V.lockKeys('пароль из нескольких слов', Object.assign({}, meta, { n: N_TEST - 1 }));
  ok('другой размер памяти — другой ключ', V.unwrapKey(k3.kek, meta.w) === null);
  const bent = JSON.parse(JSON.stringify(meta)); const c = unb64(bent.w.c); c[5] ^= 1; bent.w.c = b64(c);
  ok('испорченный замок не открывается и верным паролем', await V.unlockWith('пароль из нескольких слов', bent, opens) === null);
  // обе ступени обязательны: ключ не получить ни одним PBKDF2, ни одним scrypt от пароля
  const p = await pbkdf2(te.encode('пароль из нескольких слов'), unb64(meta.s), LOCK_ITER, 32);
  const viaP = hkdf(sha256, p, undefined, te.encode('runa-vault-v2'), 32);
  const m1 = await realScrypt(te.encode('пароль из нескольких слов'), unb64(meta.t), N_TEST, 32);
  ok('одной ступени мало', V.unwrapKey(viaP, meta.w) === null && V.unwrapKey(hkdf(sha256, m1, undefined, te.encode('runa-vault-v2'), 32), meta.w) === null);
  const m2 = await realScrypt(p, unb64(meta.t), N_TEST, 32);
  ok('две ступени подряд дают ключ замка (схема записана верно)', eq(V.unwrapKey(hkdf(sha256, m2, undefined, te.encode('runa-vault-v2'), 32), meta.w), dk));

  console.log('\n=== 8. пароль-обманка на новом замке ===');
  const dz = await V.lockKeys('обманка-123', meta);
  ok('обманка не совпадает с настоящим паролем', V.unwrapKey(dz.kek, meta.w) === null);
  const withD = Object.assign({}, meta, { d: { h: b64(dz.tag) } });
  ok('запись с обманкой и без неё одного вида', JSON.stringify(Object.keys(withD)) === JSON.stringify(Object.keys(meta)) && JSON.stringify(Object.keys(withD.d)) === JSON.stringify(Object.keys(meta.d)) && withD.d.h.length === meta.d.h.length);
  calls = 0;
  const rd = await V.unlockWith('обманка-123', withD, opens);
  ok('обманка узнаётся', !!rd && rd.duress === true);
  ok('на обманку та же работа, что на настоящий пароль (один scrypt)', calls === 1, String(calls));
  ok('новая пустая руна: другой ключ данных, те же соли, обманки в ней уже нет', !eq(rd.key, dk) && rd.meta.s === meta.s && rd.meta.t === meta.t && rd.meta.d.h !== withD.d.h && rd.meta.v === 2);
  const again = await V.unlockWith('обманка-123', rd.meta, opens);
  ok('пустая руна открывается тем же паролем-обманкой', again && eq(again.key, rd.key) && !again.duress);
  ok('настоящий пароль пустую руну не открывает', await V.unlockWith('пароль из нескольких слов', rd.meta, opens) === null);
  const still = await V.unlockWith('пароль из нескольких слов', withD, opens);
  ok('настоящий пароль при заданной обманке работает как обычно', still && eq(still.key, dk));
}

console.log('\n=== 9. старый замок (v1) переходит на новую схему при входе ===');
{
  // хранилище, как у человека с выпуска 27: ключ данных — сам PBKDF2 от пароля, обманка задана
  store.clear();
  const pass = 'старый пароль 27', duress = 'старая обманка', salt1 = b64(randomBytes(16)), ds = b64(randomBytes(16));
  const k1 = await V.deriveVaultKey(pass, salt1);
  const v1 = { v: 1, salt: salt1, d: { s: ds, h: b64(await V.deriveVaultKey(duress, ds)) } };
  saveJSON(LS.lock, v1); V.setKey(k1); rewriteVault(); V.secSave('runa_hist_v1:x', [{ x: 'старое сообщение' }]); V.setKey(null);
  const before = localStorage.getItem(LS.id);
  calls = 0;
  const r = await V.unlockWith(pass, v1, opens);
  ok('верный пароль открывает старый замок', r && eq(r.key, k1));
  ok('и приносит новый замок', !!r.upgrade && r.upgrade.v === 2 && r.upgrade.s === ds && r.upgrade.salt === undefined && r.upgrade.n === N_TEST);
  ok('переход — два прохода scrypt (свой ключ и метка обманки)', calls === 2, String(calls));
  ok('старой соли в новом замке нет: ключ данных из одного PBKDF2 больше не вывести', !JSON.stringify(r.upgrade).includes(salt1));
  saveJSON(LS.lock, r.upgrade);                              // так делает страница: одна запись
  ok('хранилище не перешифровывалось', localStorage.getItem(LS.id) === before);
  const r2 = await V.unlockWith(pass, r.upgrade, opens);
  ok('новый замок открывается тем же паролем и отдаёт прежний ключ данных', r2 && eq(r2.key, k1) && !r2.upgrade);
  V.setKey(r2.key);
  ok('старые данные читаются', V.secLoad('runa_hist_v1:x', null)[0].x === 'старое сообщение' && V.secLoad(LS.id, null).xPriv === b64(identity.xPriv));
  V.setKey(null);
  ok('неверный пароль новый замок не открывает', await V.unlockWith('старый пароль 28', r.upgrade, opens) === null);
  const rd = await V.unlockWith(duress, r.upgrade, opens);
  ok('прежняя обманка работает и после перехода (руна её не знала, досчитала поверх метки)', !!rd && rd.duress === true && rd.meta.v === 2);

  // старый замок без обманки: после перехода запись того же вида, и никакой пароль обманкой не считается
  const v1b = { v: 1, salt: salt1, d: { s: b64(randomBytes(16)), h: b64(randomBytes(32)) } };
  const rb = await V.unlockWith(pass, v1b, opens);
  ok('без обманки запись того же вида, что с ней', JSON.stringify(Object.keys(rb.upgrade)) === JSON.stringify(Object.keys(r.upgrade)) && rb.upgrade.d.h.length === r.upgrade.d.h.length);
  ok('чужой пароль обманкой не считается', await V.unlockWith(duress, rb.upgrade, opens) === null);
  // совсем старый замок, где поля обманки ещё не было
  const rc = await V.unlockWith(pass, { v: 1, salt: salt1 }, opens);
  ok('замок без поля обманки тоже переходит', rc && eq(rc.key, k1) && rc.upgrade && rc.upgrade.v === 2);
  const rc2 = await V.unlockWith(pass, rc.upgrade, opens);
  ok('и потом открывается', rc2 && eq(rc2.key, k1));

  console.log('\n=== 10. обманка на старом замке ===');
  calls = 0;
  const rv = await V.unlockWith(duress, v1, opens);
  ok('обманка на старом замке узнаётся, пустая руна сразу на новой схеме', !!rv && rv.duress === true && rv.meta.v === 2 && rv.meta.s === ds);
  ok('столько же проходов scrypt, сколько при настоящем пароле', calls === 2, String(calls));
  const rv2 = await V.unlockWith(duress, rv.meta, opens);
  ok('пустая руна открывается паролем-обманкой', rv2 && eq(rv2.key, rv.key));
  ok('неверный пароль на старом замке — ничего', await V.unlockWith('совсем не то', v1, opens) === null);

  console.log('\n=== 11. не хватило памяти на scrypt ===');
  failAt = 'all';
  const rm = await V.unlockWith(pass, v1, opens);
  ok('старый замок: вход работает, переход откладывается', rm && eq(rm.key, k1) && rm.upgrade === null);
  const rdm = await V.unlockWith(duress, v1, opens);
  ok('старый замок: обманка работает по-старому', rdm && rdm.duress === true && rdm.meta.v === 1 && rdm.meta.salt === ds);
  let threw = false; try { await V.unlockWith(pass, r.upgrade, opens); } catch { threw = true; }
  ok('новый замок: ошибка памяти — это ошибка, а не «не тот пароль»', threw);
  threw = false; try { await V.newLock('какой-то пароль'); } catch { threw = true; }
  ok('новый пароль при полной нехватке памяти не ставится', threw);
  failAt = N_TEST;
  const low = await V.newLock('какой-то пароль');
  ok('не хватило на большой размер — замок с меньшим, и он записан в замке', low.meta.n === N_TEST_LOW);
  failAt = null;
  const rl = await V.unlockWith('какой-то пароль', low.meta, opens);
  ok('такой замок открывается', rl && eq(rl.key, low.key));
}

console.log('\n=== 13. длина записи «в корзину» (выпуск 29) ===');
{
  const ns = [1, 100, 256, 257, 300, 1000, 4036, 65537, 1e6, 5e7];
  ok('корзина не меньше длины и больше неё не дальше чем на 12,5% (от 256 байт)', ns.every(n => { const p = V.padTo(n); return p >= n && p >= 256 && (n <= 256 || p <= n * 1.125); }), ns.map(V.padTo).join(' '));
  ok('корзина растёт вместе с длиной', ns.every((n, i) => !i || V.padTo(n) >= V.padTo(ns[i - 1])));
  V.setKey(randomBytes(32));
  V.secSave('k1', { a: 'x' }); V.secSave('k2', { a: 'x'.repeat(150) });
  const c1 = unb64(JSON.parse(localStorage.getItem('k1')).c).length, c2 = unb64(JSON.parse(localStorage.getItem('k2')).c).length;
  ok('короткие записи разной длины — шифр одного размера', c1 === c2 && c1 === 256 + 16, c1 + ' и ' + c2);
  ok('и читаются как были', V.secLoad('k1', null).a === 'x' && V.secLoad('k2', null).a.length === 150);
  const big = Array.from({ length: 3000 }, (_, i) => ({ id: 'm' + i, x: 'сообщение номер ' + i }));
  ok('большая история (больше 65 тысяч байт) пишется частями и читается', V.secSave('k3', big) && V.secLoad('k3', null).length === 3000);
  const n = randomBytes(12);
  localStorage.setItem('k4', JSON.stringify({ e: 1, n: b64(n), c: b64(chacha20poly1305(V.getKey(), n).encrypt(te.encode(JSON.stringify({ old: 1 })))) }));
  ok('запись без дополнения (до выпуска 29) читается', V.secLoad('k4', null).old === 1);
  V.setKey(null);
}

console.log('\n=== 14. имена записей не выдают собеседника ===');
{
  const cid = 'a1b2c3d4e5f60718', gid = 'g' + '0123456789abcdef'.repeat(2), fid = '0011223344556677';
  const hn = V.histName('runa_hist_v1:' + cid);
  ok('имя переписки — новое, 32 знака, без номера переписки', /^runa_hist_v2:[0-9a-f]{32}$/.test(hn) && !hn.includes(cid), hn);
  ok('имя постоянное', V.histName('runa_hist_v1:' + cid) === hn);
  ok('у группы номер тоже скрыт', /^runa_hist_v2:[0-9a-f]{32}$/.test(V.histName('runa_hist_v1:' + gid)) && !V.histName('runa_hist_v1:' + gid).includes(gid.slice(1, 17)));
  ok('остальные записи не переименовываются', V.histName('runa_chats_v1') === 'runa_chats_v1' && V.histName('runa_identity_v4') === 'runa_identity_v4');
  const nk = Buffer.from(crypto.hkdfSync('sha256', identity.xPriv, Buffer.alloc(32), 'runa-store-names-v1', 32));
  ok('имя совпадает с независимым расчётом (node:crypto: HKDF, затем HMAC-SHA256)', hn === 'runa_hist_v2:' + crypto.createHmac('sha256', nk).update(cid).digest('hex').slice(0, 32));
  const other = makeV({ xPriv: randomBytes(32), xPub: randomBytes(32), kemEk: randomBytes(1184), kemDk: randomBytes(64) });
  ok('у другого человека та же переписка лежит под другим именем', other.histName('runa_hist_v1:' + cid) !== hn);
  const pf = V.physKey('f:' + fid), pp = V.physKey('p:' + fid + ':000003'), pr = V.physKey('p:' + fid + ':');
  ok('файл и его куски — под скрытым номером', /^f~[0-9a-f]{32}$/.test(pf) && /^p~[0-9a-f]{32}:000003$/.test(pp) && pr === pp.slice(0, -6) && !pf.includes(fid) && !pp.includes(fid), pf + ' ' + pp);
  ok('у файла и его кусков один скрытый номер', pf.slice(2) === pp.slice(2, 34));
  ok('у собеседника тот же файл лежит под другим именем', other.physKey('f:' + fid) !== pf);
  ok('прочие имена не трогаются', V.physKey('x:1') === 'x:1' && V.physKey('f:zz') === 'f:zz');
}

console.log('\n=== 15. переезд на новые имена при запуске ===');
{
  store.clear();
  V.setKey(randomBytes(32));
  V.secSave('runa_hist_v1:aaaaaaaaaaaaaaaa', [{ x: 'первая' }]);
  V.secSave('runa_hist_v1:bbbbbbbbbbbbbbbb', [{ x: 'вторая' }]);
  const moved = V.migrateHistNames(), keys = [...store.keys()];
  ok('старых имён не осталось', moved === 2 && !keys.some(k => k.startsWith('runa_hist_v1:')), keys.join(' '));
  ok('переписки под новыми именами и читаются', V.secLoad(V.histName('runa_hist_v1:aaaaaaaaaaaaaaaa'), null)[0].x === 'первая' && V.secLoad(V.histName('runa_hist_v1:bbbbbbbbbbbbbbbb'), null)[0].x === 'вторая');
  ok('повторный переезд ничего не делает', V.migrateHistNames() === 0);
  V.secSave(V.histName('runa_hist_v1:cccccccccccccccc'), [{ x: 'новее' }]); V.secSave('runa_hist_v1:cccccccccccccccc', [{ x: 'старее' }]);
  V.migrateHistNames();
  ok('если есть и старое, и новое имя, остаётся новое', V.secLoad(V.histName('runa_hist_v1:cccccccccccccccc'), null)[0].x === 'новее' && localStorage.getItem('runa_hist_v1:cccccccccccccccc') === null);
  ok('новые имена попадают в перешифровку при смене пароля и в перенос', V.vaultExtraKeys().filter(k => k.startsWith('runa_hist_v2:')).length === 3);
  V.setKey(null);
  saveJSON('runa_hist_v1:dddddddddddddddd', [{ x: 'открыто' }]);
  V.migrateHistNames();
  ok('без пароля тоже переезжает', loadJSON(V.histName('runa_hist_v1:dddddddddddddddd'), null)[0].x === 'открыто');
}

console.log('\n=== 16. файлы в базе: дополнение, старые читаются ===');
{
  V.setKey(randomBytes(32));
  const data = randomBytes(5000), sealed = V.sealBlob('f:0011223344556677', data);
  ok('файл дополнен до корзины', sealed.length === 12 + V.padTo(5004) + 16, String(sealed.length));
  ok('и читается как был', Buffer.compare(Buffer.from(V.openBlob('f:0011223344556677', sealed)), Buffer.from(data)) === 0);
  let bad = false; try { V.openBlob('f:0011223344556678', sealed); } catch { bad = true; }
  ok('под чужим именем не открывается', bad);
  const mk = V.mediaKey(), n = randomBytes(12), old = cat(n, chacha20poly1305(mk, n, te.encode('f:0011223344556677')).encrypt(data));
  ok('файл, сохранённый до выпуска 29, читается', Buffer.compare(Buffer.from(V.openBlob('f:0011223344556677', old)), Buffer.from(data)) === 0);
  const empty = V.sealBlob('f:0011223344556677', new Uint8Array(0));
  ok('пустой файл тоже', V.openBlob('f:0011223344556677', empty).length === 0 && empty.length === 12 + 256 + 16);
  V.setKey(null);
}

console.log('\n=== 12. размеры по умолчанию ===');
ok('scrypt на вход: 2^17 (128 МБ), запасной — 2^15', SCRYPT_LOG_N === 17 && SCRYPT_LOG_N_LOW === 15 && LOCK_ITER === 600000);

console.log('\n=== 17. пароль ставится и снимается целиком или никак ===');
{
  store.clear(); V.setKey(null); quota.max = Infinity; quota.failOn = null;
  rewriteVault(); V.secSave('runa_chats_v1', { тайна: 'чаты' }); for (let i = 0; i < 6; i++) V.secSave('runa_hist_v2:' + i, [{ x: 'письмо ' + i + ' ' + 'ы'.repeat(4000) }]);
  const before = new Map(store), same = m => m.size === store.size && [...m].every(([k, v]) => store.get(k) === v), used = [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const { key, meta } = await V.newLock('пароль из нескольких слов');
  quota.max = used + 4000;                                    // свободно 4 тысячи знаков, а под паролем записи длиннее на десятки тысяч
  let err = null; try { V.swapVault(key, meta); } catch (x) { err = x; }
  ok('места мало — отказ с понятной причиной', !!err && err.full === true);
  ok('и ни одна запись не тронута, замка нет', same(before) && V.getKey() === null && !V.isLocked());
  quota.max = Infinity; quota.failOn = 'runa_hist_v2:4';      // сбой посередине
  err = null; try { V.swapVault(key, meta); } catch (x) { err = x; }
  quota.failOn = null;
  ok('сбой посередине — всё вернулось назад', !!err && same(before) && V.getKey() === null);
  V.swapVault(key, meta);
  ok('пароль встал: открытых записей не осталось', [...store].every(([k, v]) => k === LS.lock || JSON.parse(v).e === 1), [...store.keys()].filter(k => k !== LS.lock && JSON.parse(store.get(k)).e !== 1).join(','));
  ok('под паролем всё читается', V.secLoad('runa_chats_v1', null).тайна === 'чаты' && V.secLoad('runa_hist_v2:5', null)[0].x.startsWith('письмо 5'));
  const r = await V.unlockWith('пароль из нескольких слов', JSON.parse(store.get(LS.lock)), opens); V.setKey(r && r.key);
  ok('и открывается этим паролем', V.secLoad(LS.id, null).xPriv === b64(identity.xPriv));
  store.set('runa_hist_v2:2', JSON.stringify({ e: 1, n: b64(randomBytes(12)), c: b64(randomBytes(300)) }));
  err = null; try { V.swapVault(null, null); } catch (x) { err = x; }
  ok('нечитаемая запись — пароль не снимаем, чтобы её не потерять', !!err && V.isLocked());
  store.delete('runa_hist_v2:2'); V.swapVault(null, null);
  ok('пароль снят, записи открыты и целы', !V.isLocked() && JSON.parse(store.get('runa_chats_v1')).тайна === 'чаты' && !store.has('runa_lockx_v1'));
}

console.log('\n=== 18. замок поставили в другой вкладке ===');
{
  store.clear(); V.setKey(null); env.reloads = env.stops = 0; rewriteVault();
  ok('замок не менялся — пишем как обычно', V.staleLock() === false && env.reloads === 0);
  saveJSON(LS.lock, { v: 2, w: {} });                         // другая вкладка поставила пароль, у этой ключа нет
  ok('вкладка без ключа перестаёт писать и открывается заново', V.staleLock() === true && V.frozen() && env.reloads === 1 && env.stops === 1);
}

console.log('\n' + (fails ? 'ЕСТЬ ПРОБЛЕМЫ ✗ (' + fails + ')' : 'ВСЁ ВЕРНО ✓'));
process.exit(fails ? 1 : 0);
