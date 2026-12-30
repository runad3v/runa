// runa: PBKDF2-HMAC-SHA256 для пароля на вход и одноразовых кодов.
// Встроенная криптография браузера (crypto.subtle) есть только в «безопасном контексте» (https). Через адрес .onion
// по http её нет — например, в Onion Browser на iPhone. Тогда считаем сами на той же проверенной библиотеке (noble):
// результат тот же байт в байт (сверено с RFC 7914 и с WebCrypto, см. tests/test_kdf.mjs), поэтому человек через Tor
// и человек с обычного адреса понимают друг друга. Считаем частями и отдаём управление странице, чтобы экран не замирал.
const yieldNow = () => new Promise(r => { const ch = new MessageChannel(); ch.port1.onmessage = () => { ch.port1.close(); r(); }; ch.port2.postMessage(0); });

export function makePbkdf2({ hmac, sha256 }, opts = {}) {
  const useSubtle = opts.subtle !== false;
  return async function pbkdf2(pass, salt, iterations, bytes) {   // pass и salt — Uint8Array; результат — Uint8Array длиной bytes
    const subtle = useSubtle && globalThis.crypto && globalThis.crypto.subtle;
    if (subtle) {
      const km = await subtle.importKey('raw', pass, 'PBKDF2', false, ['deriveBits']);
      return new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, km, bytes * 8));
    }
    // как в noble-hashes/pbkdf2: состояние HMAC с ключом считается один раз и клонируется на каждом шаге
    const PRF = hmac.create(sha256, pass), PRFSalt = PRF._cloneInto().update(salt);
    const DK = new Uint8Array(bytes), arr = new Uint8Array(4), view = new DataView(arr.buffer), u = new Uint8Array(32);
    let prfW;
    for (let ti = 1, pos = 0; pos < bytes; ti++, pos += 32) {
      const Ti = DK.subarray(pos, pos + 32);
      view.setInt32(0, ti, false);
      (prfW = PRFSalt._cloneInto(prfW)).update(arr).digestInto(u);
      Ti.set(u.subarray(0, Ti.length));
      for (let ui = 1; ui < iterations; ui++) {
        PRF._cloneInto(prfW).update(u).digestInto(u);
        for (let i = 0; i < Ti.length; i++) Ti[i] ^= u[i];
        if (ui % 16384 === 0) await yieldNow();
      }
    }
    PRF.destroy(); PRFSalt.destroy(); if (prfW) prfW.destroy(); u.fill(0);
    return DK;
  };
}

// ---------- scrypt: вторая ступень для пароля на вход и одноразовых кодов (с выпуска 28) ----------
// PBKDF2 считается быстро на видеокартах и специальных чипах: перебор упирается только в их число. scrypt на каждую
// попытку требует много памяти (2^17 × 8 × 128 байт = 128 МБ), а память на видеокарте и в чипе — самое дорогое.
// Результат сверен с RFC 7914 (tests/test_kdf.mjs). Считается на noble везде одинаково, WebCrypto его не умеет.
export const LOCK_ITER = 600000, SCRYPT_LOG_N = 17, SCRYPT_LOG_N_LOW = 15;
export function makeScrypt(scryptAsync) {   // (pass, salt, logN, bytes) → Uint8Array; экран не замирает: считает частями
  return (pass, salt, logN, bytes) => scryptAsync(pass, salt, { N: 2 ** logN, r: 8, p: 1, dkLen: bytes, asyncTick: 25 });
}
// Тот же scrypt в отдельном потоке: на телефоне 128 МБ считаются секунды, и интерфейс не должен замирать.
// Поток не поднялся или упал — считаем по-старому (fallback), результат тот же.
export function makeWorkerScrypt(url, fallback, Make = typeof Worker === 'function' ? Worker : null) {
  let w = null, broken = !Make, seq = 0;
  const wait = new Map();
  const fail = () => { broken = true; if (w) try { w.terminate(); } catch {} w = null; for (const p of wait.values()) p.fb(); wait.clear(); };
  const start = () => {
    try { w = new Make(url, { type: 'module' }); } catch { fail(); return; }
    w.onmessage = e => {
      const d = e.data || {}, p = wait.get(d.id);
      if (!p) return;
      wait.delete(d.id);
      if (d.err || !d.out) p.fb(); else p.ok(new Uint8Array(d.out));
    };
    w.onerror = fail;
    w.onmessageerror = fail;
  };
  return (pass, salt, logN, bytes) => {
    if (!broken && !w) start();
    if (broken) return fallback(pass, salt, logN, bytes);
    return new Promise((ok, no) => {
      const id = ++seq;
      wait.set(id, { ok, fb: () => fallback(pass, salt, logN, bytes).then(ok, no) });
      try { w.postMessage({ id, pass, salt, logN, bytes }); } catch { fail(); }
    });
  };
}
// Замок второй версии (runa_lock_v1 с v: 2). Из пароля две ступени:
//   p = PBKDF2-SHA256(пароль, s, 600 000)            — та же первая ступень, что была до выпуска 28
//   m = scrypt(p, t, N = 2^n, r = 8, p = 1)           — вторая: память
//   kek = HKDF(m, 'runa-vault-v2')                    — им заперт случайный ключ данных (поле w замка)
//   tag = HKDF(m, 'runa-duress-v2')                   — метка пароля-обманки (поле d.h; у кого обманки нет, там случайные байты)
// Первая ступень оставлена нарочно: у старого замка метка обманки — это PBKDF2 от второго пароля. Сам пароль-обманку
// руна не знает, но вторую ступень может досчитать поверх метки. Так старый замок переходит на новую схему целиком,
// и по записи не видно, была ли обманка.
export function makeLockKdf({ pbkdf2, scrypt, hkdf, sha256 }) {
  const te = new TextEncoder();
  const first = (pass, s) => pbkdf2(pass, s, LOCK_ITER, 32);
  async function harden(p, t, logN) {
    const m = await scrypt(p, t, logN, 32);
    const out = { kek: hkdf(sha256, m, undefined, te.encode('runa-vault-v2'), 32), tag: hkdf(sha256, m, undefined, te.encode('runa-duress-v2'), 32) };
    m.fill(0);
    return out;
  }
  return { first, harden, keys: async (pass, s, t, logN) => harden(await first(pass, s), t, logN) };
}
