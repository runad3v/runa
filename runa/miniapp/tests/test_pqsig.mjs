// Постквантовые подписи ML-DSA (FIPS 204): бандл руны, загрузчик (sw-pq.js) и Python cryptography понимают друг друга.
// Нужны сборка (runa-crypto.js, sw-pq.js) и Python с cryptography 46+: переменная RUNA_PY или python3.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-pq-'));
fs.copyFileSync(path.join(root, 'runa-crypto.js'), path.join(tmp, 'c.mjs'));
const { ml_dsa44, ml_dsa65, randomBytes } = await import(pathToFileURL(path.join(tmp, 'c.mjs')).href);
const PY = process.env.RUNA_PY || 'python3';

let bad = 0;
const ok = (n, c) => { console.log((c ? '  ok   ' : '  FAIL ') + n); if (!c) bad++; };
const b64 = u => Buffer.from(u).toString('base64'), unb64 = s => new Uint8Array(Buffer.from(s, 'base64'));

const py = `
import sys, json, base64
from cryptography.hazmat.primitives.asymmetric import mldsa
from cryptography.hazmat.primitives import serialization as s
d = json.loads(sys.stdin.read()); out = {}
K = {'44': (mldsa.MLDSA44PrivateKey, mldsa.MLDSA44PublicKey), '65': (mldsa.MLDSA65PrivateKey, mldsa.MLDSA65PublicKey)}
for n, (Priv, Pub) in K.items():
    k = Priv.from_seed_bytes(base64.b64decode(d['seed']))
    msg = base64.b64decode(d['msg'])
    out[n] = {'pk': base64.b64encode(k.public_key().public_bytes(s.Encoding.Raw, s.PublicFormat.Raw)).decode(), 'sig': base64.b64encode(k.sign(msg)).decode()}
    js = d['js'][n]
    try: Pub.from_public_bytes(base64.b64decode(js['pk'])).verify(base64.b64decode(js['sig']), msg); out[n]['js_ok'] = True
    except Exception: out[n]['js_ok'] = False
    try: Pub.from_public_bytes(base64.b64decode(js['pk'])).verify(base64.b64decode(js['sig']), msg + b'x'); out[n]['js_bad'] = True
    except Exception: out[n]['js_bad'] = False
print(json.dumps(out))
`;
const seed = randomBytes(32), msg = randomBytes(200), js = {};
for (const [n, d] of [['44', ml_dsa44], ['65', ml_dsa65]]) { const kp = d.keygen(seed); js[n] = { pk: b64(kp.publicKey), sig: b64(d.sign(kp.secretKey, msg)) }; }
const res = JSON.parse(execFileSync(PY, ['-c', py], { input: JSON.stringify({ seed: b64(seed), msg: b64(msg), js }) }).toString());

for (const [n, d] of [['44', ml_dsa44], ['65', ml_dsa65]]) {
  ok('ML-DSA-' + n + ': ключ из одного зерна одинаковый в JS и Python', res[n].pk === js[n].pk);
  ok('ML-DSA-' + n + ': подпись Python проходит в JS', d.verify(unb64(res[n].pk), msg, unb64(res[n].sig)));
  ok('ML-DSA-' + n + ': подпись JS проходит в Python', res[n].js_ok === true);
  ok('ML-DSA-' + n + ': Python отвергает подпись JS под другим сообщением', res[n].js_bad === false);
  const m2 = msg.slice(); m2[0] ^= 1;
  ok('ML-DSA-' + n + ': JS отвергает подпись Python под другим сообщением', !d.verify(unb64(res[n].pk), m2, unb64(res[n].sig)));
  ok('ML-DSA-' + n + ': испорченная подпись не роняет проверку', d.verify(unb64(res[n].pk), msg, new Uint8Array(10)) === false);
}

const ctx = { self: {} }; ctx.self = ctx;
vm.runInNewContext(fs.readFileSync(path.join(root, 'sw-pq.js'), 'utf8'), ctx);
ok('sw-pq.js даёт загрузчику RunaPQ.verify', ctx.RunaPQ && typeof ctx.RunaPQ.verify === 'function' && Object.isFrozen(ctx.RunaPQ));
ok('sw-pq.js: подпись выпуска из Python (ML-DSA-65) проходит', ctx.RunaPQ.verify(unb64(res['65'].pk), msg, unb64(res['65'].sig)));
ok('sw-pq.js: подпись под другим текстом не проходит', !ctx.RunaPQ.verify(unb64(res['65'].pk), msg.slice(1), unb64(res['65'].sig)));
ok('sw-pq.js: подпись ML-DSA-44 вместо 65 не проходит', !ctx.RunaPQ.verify(unb64(res['44'].pk), msg, unb64(res['44'].sig)));

fs.rmSync(tmp, { recursive: true, force: true });
console.log(bad ? '\nПРОБЛЕМЫ: ' + bad : '\nВСЁ ЗЕЛЁНОЕ');
process.exit(bad ? 1 : 0);
