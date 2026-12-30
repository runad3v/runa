// Медленные функции руны: PBKDF2 (первая ступень пароля на вход) и scrypt (вторая ступень и одноразовые коды).
// PBKDF2 без crypto.subtle (адрес .onion по http, Onion Browser) должен давать ровно то же, что WebCrypto и RFC 7914.
// scrypt сверен с RFC 7914, а вся цепочка замка и код приглашения — с независимой реализацией (Python hashlib / OpenSSL).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = path.join(os.tmpdir(), `runa-kdf-${process.pid}.mjs`);
fs.copyFileSync(path.join(here, '..', 'runa-crypto.js'), tmp);
const { hmac, sha256, hkdf, scryptAsync } = await import(pathToFileURL(tmp).href);
fs.rmSync(tmp, { force: true });
const { makePbkdf2, makeScrypt, makeWorkerScrypt, makeLockKdf, SCRYPT_LOG_N, LOCK_ITER } = await import(pathToFileURL(path.join(here, '..', 'js', 'kdf.js')).href);
const { inviteKeys, INVITE_LOG_N } = await import(pathToFileURL(path.join(here, '..', 'js', 'chat-core.js')).href);

let fails = 0;
const ok = (n, c, x = '') => { console.log((c ? '  ok   ' : '  FAIL ') + n + (x ? ' — ' + x : '')); if (!c) fails++; };
const te = new TextEncoder(), hex = u => Buffer.from(u).toString('hex');
const js = makePbkdf2({ hmac, sha256 }, { subtle: false }), web = makePbkdf2({ hmac, sha256 });

console.log('=== RFC 7914, PBKDF2-HMAC-SHA256 ===');
ok('c=1', hex(await js(te.encode('password'), te.encode('salt'), 1, 32)) === '120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b');
ok('c=2', hex(await js(te.encode('password'), te.encode('salt'), 2, 32)) === 'ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43');
ok('c=4096', hex(await js(te.encode('password'), te.encode('salt'), 4096, 32)) === 'c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a');
ok('длинный ключ (64 байта, два блока)', hex(await js(te.encode('passwordPASSWORDpassword'), te.encode('saltSALTsaltSALTsaltSALTsaltSALTsalt'), 4096, 40)) === '348c89dbcbd32b2f32d814b8116e84cf2b17347ebc1800181c4e2a1fb8dd53e1c635518c7dac47e9');

console.log('\n=== то же, что WebCrypto: первая ступень пароля на вход ===');
for (const [p, s, n, b] of [['runa-inv-v1:1957065019', 'runa-invite-v1', 2000, 64], ['мой пароль на вход', 'соль-16-байт....', 3000, 32]]) {
  const a = await js(te.encode(p), te.encode(s), n, b), w = await web(te.encode(p), te.encode(s), n, b);
  ok(`«${p.slice(0, 14)}…», ${b} байт`, hex(a) === hex(w));
}
const t0 = Date.now(); await js(te.encode('x'), te.encode('y'), 600000, 32);
const ms = Date.now() - t0;
ok('600 000 шагов без WebCrypto — за разумное время', ms < 15000, ms + ' мс на этом компьютере');

console.log('\n=== RFC 7914, scrypt ===');
ok('N=1024, r=8, p=16', hex(await scryptAsync(te.encode('password'), te.encode('NaCl'), { N: 1024, r: 8, p: 16, dkLen: 64 })) ===
  'fdbabe1c9d3472007856e7190d01e9fe7c6ad7cbc8237830e77376634b3731622eaf30d92e22a3886ff109279d9830dac727afb94a83ee6d8360cbdfa2cc0640');
ok('N=16384, r=8, p=1', hex(await scryptAsync(te.encode('pleaseletmein'), te.encode('SodiumChloride'), { N: 16384, r: 8, p: 1, dkLen: 64 })) ===
  '7023bdcb3afd7348461c06cd81fd38ebfda8fbba904f8e3ea9b543f6545da1f2d5432955613f0fcf62d49705242a9af9e61e85dc0d651e40dfcf017b45575887');

console.log('\n=== замок v2 целиком: PBKDF2 → scrypt → HKDF, сверка с Python (hashlib.pbkdf2_hmac, hashlib.scrypt) ===');
const scrypt = makeScrypt(scryptAsync), lock = makeLockKdf({ pbkdf2: web, scrypt, hkdf, sha256 }), lockJs = makeLockKdf({ pbkdf2: js, scrypt, hkdf, sha256 });
const pw = te.encode('пароль на вход 28'), s = Uint8Array.from({ length: 16 }, (_, i) => i), t = Uint8Array.from({ length: 16 }, (_, i) => 100 + i);
const small = await lock.keys(pw, s, t, 12);
ok('малый размер (2^12): ключ замка', hex(small.kek) === '9415642276a3b6cc79e0cfb0bf70dc6276fd735bda8c5d1cecc483f575561882');
ok('малый размер (2^12): метка обманки', hex(small.tag) === 'c53efa6521e32f51a5079654ffe9dc831589f83bcc01752b2ac9f2c5194a0743');
const t1 = Date.now(), real = await lock.keys(pw, s, t, SCRYPT_LOG_N), ms1 = Date.now() - t1;
ok('настоящий размер (2^17, 128 МБ): ключ замка', SCRYPT_LOG_N === 17 && LOCK_ITER === 600000 && hex(real.kek) === 'afd58d9ed6466e1520c3161fc948f353c18048d3a592eab914f6fe723523048d', ms1 + ' мс на этом компьютере');
ok('настоящий размер (2^17): метка обманки', hex(real.tag) === 'd9588ed79a36d69992e562631126af51baeae34e649538a5f4784867e86cedd3');
const viaJs = await lockJs.keys(pw, s, t, 12);
ok('без WebCrypto (адрес .onion) — тот же ключ', hex(viaJs.kek) === hex(small.kek) && hex(viaJs.tag) === hex(small.tag));
const first = await lock.first(pw, s), again = await lock.harden(first, t, 12);
ok('ступени по отдельности дают то же (так переходит старый замок)', hex(again.kek) === hex(small.kek));

console.log('\n=== код приглашения: scrypt от кода, сверка с Python ===');
const inv = await inviteKeys('1957065019', scrypt, 10);
ok('малый размер (2^10): адрес и ключ', inv.id === 'mnUh7xS_i_z8fCsyodRsgI2FOZIJKsuMCf-GbnTCDiA' && hex(inv.key) === 'e66443ce0f6ab2e13885075cecfffd9b6c1cb7348590abc30a9231480e61cfec');
const t2 = Date.now(), invReal = await inviteKeys('1957065019', scrypt), ms2 = Date.now() - t2;
ok('настоящий размер (2^17): адрес и ключ', INVITE_LOG_N === 17 && invReal.id === 'fABh-OztFgvDYH2uF99Ze-ArSKtltC6xJJ-OeIAU35Y' && hex(invReal.key) === 'f4a7c78b5532ee5efca1efa630471371239bab0dac2048424cbdcfb61dc868a0', ms2 + ' мс на этом компьютере');
ok('другой код — другой адрес', (await inviteKeys('1957065018', scrypt, 10)).id !== inv.id);
let threw = false; try { await inviteKeys('1957065019', undefined); } catch { threw = true; }
ok('без scrypt коды не работают (слабого запасного пути нет)', threw);

console.log('\n=== scrypt в отдельном потоке ===');
{
  const base = makeScrypt(scryptAsync), pass = te.encode('runa-inv-v2:1957065019'), salt = te.encode('runa-invite-v2');
  const want = hex(await base(pass, salt, 10, 64));
  class Good { constructor(u, o) { this.type = o && o.type; } postMessage(d) { scryptAsync(d.pass, d.salt, { N: 2 ** d.logN, r: 8, p: 1, dkLen: d.bytes }).then(out => setTimeout(() => this.onmessage({ data: { id: d.id, out } }), 1)); } terminate() {} }
  let made = 0; class Count extends Good { constructor(u, o) { super(u, o); made++; } }
  const ws = makeWorkerScrypt('w.js', base, Count);
  const [a, b] = await Promise.all([ws(pass, salt, 10, 64), ws(te.encode('другое'), salt, 10, 64)]);
  ok('поток даёт ровно тот же результат, что и обычный scrypt', hex(a) === want && hex(b) !== want);
  ok('поток один на все расчёты', made === 1);
  class Broken { postMessage() { setTimeout(() => this.onerror(new Error('нет модулей в потоках')), 1); } terminate() {} }
  ok('поток упал — посчитано по-старому, результат тот же', hex(await makeWorkerScrypt('w.js', base, Broken)(pass, salt, 10, 64)) === want);
  class Throws { constructor() { throw new Error('Worker запрещён'); } }
  ok('поток не создаётся — посчитано по-старому', hex(await makeWorkerScrypt('w.js', base, Throws)(pass, salt, 10, 64)) === want);
  ok('потоков нет вовсе — посчитано по-старому', hex(await makeWorkerScrypt('w.js', base, null)(pass, salt, 10, 64)) === want);
  class Err { postMessage(d) { setTimeout(() => this.onmessage({ data: { id: d.id, err: 'память' } }), 1); } terminate() {} }
  ok('поток ответил ошибкой — посчитано по-старому', hex(await makeWorkerScrypt('w.js', base, Err)(pass, salt, 10, 64)) === want);
  const src = fs.readFileSync(path.join(here, '..', 'js', 'kdf-worker.js'), 'utf8');
  ok('поток считает той же библиотекой и с теми же r, p', /from '\.\.\/runa-crypto\.js'/.test(src) && /N: 2 \*\* logN, r: 8, p: 1, dkLen: bytes/.test(src));
}

console.log('\n' + (fails ? 'ЕСТЬ ПРОБЛЕМЫ ✗ (' + fails + ')' : 'ВСЁ ВЕРНО ✓'));
process.exit(fails ? 1 : 0);
