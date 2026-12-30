// Сторона JS для interop.py: код рэтчета (им шифруются чаты) берётся прямо из app.html. Команды — JSON по строкам в stdin.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const site = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'runa', 'miniapp');
const tmp = path.join(os.tmpdir(), `runa-interop-${process.pid}.mjs`);
fs.copyFileSync(path.join(site, 'runa-crypto.js'), tmp);
const { x25519, ml_kem768, chacha20poly1305, hkdf, hmac, sha256, randomBytes } = await import(pathToFileURL(tmp).href);
fs.rmSync(tmp, { force: true });
const mod = fs.readFileSync(path.join(site, 'app.html'), 'utf8').match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const rt = mod.slice(mod.indexOf('const __RT = (() => {'), mod.indexOf('const { Session, RatchetError, FP_LEN } = __RT;'));
const { Session } = new Function('x25519', 'ml_kem768', 'chacha20poly1305', 'hkdf', 'hmac', 'sha256', 'randomBytes', rt + '\nreturn __RT;')(x25519, ml_kem768, chacha20poly1305, hkdf, hmac, sha256, randomBytes);
const cat = (...a) => { let n = 0; for (const x of a) n += x.length; const o = new Uint8Array(n); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const hex = u => Buffer.from(u).toString('hex'), un = s => new Uint8Array(Buffer.from(s, 'hex'));

const xPriv = x25519.utils.randomPrivateKey(), xPub = x25519.getPublicKey(xPriv), { publicKey: kemEk, secretKey: kemDk } = ml_kem768.keygen();
let sess = null;
const out = o => process.stdout.write(JSON.stringify(o) + '\n');
out({ bundle: hex(cat(xPub, kemEk)) });
for await (const line of readline.createInterface({ input: process.stdin })) {
  const c = JSON.parse(line);
  try {
    if (c.op === 'init') { sess = Session.initiator(un(c.bundle), un(c.fp)); out({ blob: hex(sess.encrypt(c.text)) }); }
    else if (c.op === 'resp') { sess = Session.responder(xPriv, kemDk); out({ text: sess.decrypt(un(c.blob)) }); }
    else if (c.op === 'enc') out({ blob: hex(sess.encrypt(c.text)) });
    else if (c.op === 'dec') out({ text: sess.decrypt(un(c.blob)) });
  } catch (e) { out({ err: String(e.message || e) }); }
}
