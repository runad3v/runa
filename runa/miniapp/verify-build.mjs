// Проверка собранного runa-crypto.js: что все примитивы на месте и реально работают.
// Запускается автоматически из build.sh. Если тут ошибка — выкладывать нельзя.
import { copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
// Бандл — ES-модуль с расширением .js: браузеру этого достаточно, а node (без package.json) принимает его за CommonJS.
// Поэтому для проверки грузим временную копию с расширением .mjs.
import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) globalThis.crypto = webcrypto;   // node 18: нет глобального crypto, а бандл берёт его при загрузке
const tmp = join(tmpdir(), 'runa-crypto-verify-' + process.pid + '.mjs');
copyFileSync(new URL('./runa-crypto.js', import.meta.url), tmp);
const { x25519, ml_kem768, ml_dsa44, ml_dsa65, chacha20poly1305, hkdf, hmac, sha256, randomBytes, scryptAsync, QRCode, jsQR } = await import(pathToFileURL(tmp).href);
rmSync(tmp, { force: true });

let bad = 0;
const ok = (n, c, x = '') => { console.log((c ? '    ok   ' : '    FAIL ') + n + (x ? ' — ' + x : '')); if (!c) bad++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const te = new TextEncoder();

// 1. X25519: общий секрет совпадает с двух сторон
{
  const aP = x25519.utils.randomPrivateKey(), aQ = x25519.getPublicKey(aP);
  const bP = x25519.utils.randomPrivateKey(), bQ = x25519.getPublicKey(bP);
  ok('X25519: размеры ключей', aQ.length === 32);
  ok('X25519: секрет сходится', eq(x25519.getSharedSecret(aP, bQ), x25519.getSharedSecret(bP, aQ)));
}
// 2. ML-KEM-768: инкапсуляция/декапсуляция
{
  const { publicKey: ek, secretKey: dk } = ml_kem768.keygen();
  ok('ML-KEM: размер открытого ключа 1184', ek.length === 1184, ek.length + '');
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(ek);
  ok('ML-KEM: размер шифртекста 1088', cipherText.length === 1088, cipherText.length + '');
  ok('ML-KEM: секрет сходится', eq(ml_kem768.decapsulate(cipherText, dk), sharedSecret));
}
// 2б. ML-DSA (FIPS 204): ключ из того же зерна, что у OpenSSL/Python cryptography, подпись сходится и подделка не проходит
{
  const seed = Uint8Array.from({ length: 32 }, (_, i) => i), hx = u => [...u].map(x => x.toString(16).padStart(2, '0')).join('');
  for (const [d, n, want, sl] of [[ml_dsa44, 1312, '9f107644c1084526af3bc8098680b05499a2325a644e388fb4f970e058d19d46', 2420], [ml_dsa65, 1952, 'd666806e11cee19a7c989f7445f90dd419cf4d2d51db8c0fdb4c0f0a542238c9', 3309]]) {
    const kp = d.keygen(seed), m = te.encode('runa'), sig = d.sign(kp.secretKey, m);
    ok('ML-DSA: ключ из зерна совпадает с эталоном (' + n + ')', kp.publicKey.length === n && hx(sha256(kp.publicKey)) === want);
    ok('ML-DSA: подпись ' + sl + ' байт проходит', sig.length === sl && d.verify(kp.publicKey, m, sig));
    ok('ML-DSA: чужое сообщение не проходит', !d.verify(kp.publicKey, te.encode('runb'), sig));
  }
}
// 3. ChaCha20-Poly1305 + AAD
{
  const key = randomBytes(32), nonce = randomBytes(12), aad = te.encode('aad'), pt = te.encode('привет');
  const ct = chacha20poly1305(key, nonce, aad).encrypt(pt);
  ok('ChaCha20-Poly1305: круг-трип', eq(chacha20poly1305(key, nonce, aad).decrypt(ct), pt));
  let caught = false;
  try { const badCt = Uint8Array.from(ct); badCt[0] ^= 1; chacha20poly1305(key, nonce, aad).decrypt(badCt); } catch { caught = true; }
  ok('ChaCha20-Poly1305: подделка отвергается', caught);
}
// 4. HKDF / HMAC / SHA-256 — сверка с известными значениями
{
  const h = sha256(te.encode('abc'));
  ok('SHA-256 на "abc" совпадает с эталоном',
     [...h].map(x => x.toString(16).padStart(2, '0')).join('') === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  ok('HMAC даёт 32 байта', hmac(sha256, randomBytes(32), te.encode('x')).length === 32);
  ok('HKDF даёт нужную длину', hkdf(sha256, randomBytes(32), undefined, te.encode('info'), 64).length === 64);
}
// 4б. scrypt (пароль на вход и одноразовые коды) — вектор из RFC 7914
{
  const out = typeof scryptAsync === 'function' ? await scryptAsync(te.encode('pleaseletmein'), te.encode('SodiumChloride'), { N: 16384, r: 8, p: 1, dkLen: 64 }) : new Uint8Array(0);
  ok('scrypt совпадает с RFC 7914', [...out.subarray(0, 16)].map(x => x.toString(16).padStart(2, '0')).join('') === '7023bdcb3afd7348461c06cd81fd38eb');
}
// 5. QR (в node нет canvas, поэтому проверяем саму матрицу; рисование на canvas проверяется в браузере)
{
  const qr = QRCode.create('проверка qr runa', { errorCorrectionLevel: 'L' });
  ok('QR: матрица строится', qr && qr.modules && qr.modules.size >= 21, qr && qr.modules ? 'размер ' + qr.modules.size : '');
}
// 6. чтение QR (сканер): рисуем матрицу в пиксели и читаем обратно
{
  const text = 'https://lowvisibility.net/#i=4821390755', m = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules, k = 6, q = 4, n = (m.size + q * 2) * k;
  const px = new Uint8ClampedArray(n * n * 4).fill(255);
  for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.get(y, x)) for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) { const i = (((y + q) * k + dy) * n + (x + q) * k + dx) * 4; px[i] = px[i + 1] = px[i + 2] = 0; }
  const r = typeof jsQR === 'function' ? jsQR(px, n, n) : null;
  ok('QR: сканер читает нарисованный код', !!r && r.data === text, r ? r.data : 'не прочитал');
}

console.log(bad ? '\n  СБОРКА НЕ ПРОШЛА ПРОВЕРКУ ✗' : '\n  сборка проверена ✓');
process.exit(bad ? 1 : 0);
