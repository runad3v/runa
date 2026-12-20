'use strict';
// Проверка выпуска — те же правила, что у загрузчика сайта (sw.js): ECDSA P-256 и ML-DSA-65 ключами,
// зашитыми во встроенный sw.js; годится пара подписей сверху или в поле n; выпуск обязан быть в журнале.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SPKI_P256 = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex');

function keys(webDir) {
  const sw = fs.readFileSync(path.join(webDir, 'sw.js'), 'utf8');
  const pub = /const PUB = '([A-Za-z0-9+/=]+)'/.exec(sw), pq = /const PQPUB = '([A-Za-z0-9+/=]+)'/.exec(sw);
  if (!pub || !pq) throw new Error('во встроенном sw.js нет ключей выпусков');
  const box = { self: {} };
  vm.runInNewContext(fs.readFileSync(path.join(webDir, 'sw-pq.js'), 'utf8'), box, { timeout: 5000 });
  if (!box.self.RunaPQ) throw new Error('нет проверки ML-DSA (sw-pq.js)');
  const point = Buffer.from(pub[1], 'base64');
  return { ec: crypto.createPublicKey({ key: Buffer.concat([SPKI_P256, point]), format: 'der', type: 'spki' }), pq: Buffer.from(pq[1], 'base64'), mldsa: box.self.RunaPQ };
}

function pair(k, x, m) {
  if (!x || typeof x.s !== 'string' || typeof x.q !== 'string') return false;
  const data = Buffer.from(m, 'utf8');
  try { if (!crypto.verify('sha256', data, { key: k.ec, dsaEncoding: 'ieee-p1363' }, Buffer.from(x.s, 'base64'))) return false; } catch { return false; }
  try { return !!k.mldsa.verify(new Uint8Array(k.pq), new Uint8Array(data), new Uint8Array(Buffer.from(x.q, 'base64'))); } catch { return false; }
}

function release(k, text) {
  let rel;
  try { rel = JSON.parse(text); } catch { throw new Error('release.json не читается'); }
  if (!rel || typeof rel.m !== 'string') throw new Error('release.json: формат');
  if (!pair(k, rel, rel.m) && !pair(k, rel.n, rel.m)) throw new Error('подпись выпуска не сошлась');
  const m = JSON.parse(rel.m);
  if (!Number.isInteger(m.v) || !m.files || typeof m.files !== 'object' || !m.files['app.html']) throw new Error('выпуск: состав');
  return { v: m.v, files: m.files, h: m.h || {}, j: typeof m.j === 'string' && m.j.startsWith('https://') ? m.j : '', mh: crypto.createHash('sha256').update(rel.m).digest('hex'), raw: text };
}

function signed(k, text) {
  let d;
  try { d = JSON.parse(text); } catch { throw new Error('описание не читается'); }
  if (!d || typeof d.m !== 'string' || (!pair(k, d, d.m) && !pair(k, d.n, d.m))) throw new Error('подпись не сошлась');
  return JSON.parse(d.m);
}

function listed(journal, rel) {
  const seen = new Map();
  for (const line of String(journal).split('\n')) {
    const [v, h] = line.trim().split(/\s+/);
    if (!/^\d+$/.test(v || '') || !/^[0-9a-f]{64}$/.test(h || '')) continue;
    if (seen.has(v) && seen.get(v) !== h) throw new Error('журнал выпусков раздвоен');
    seen.set(v, h);
  }
  if (seen.get(String(rel.v)) !== rel.mh) throw new Error('выпуска нет в журнале');
}

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

module.exports = { keys, release, signed, listed, sha256 };
