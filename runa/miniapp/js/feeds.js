// Каналы и группы на лентах почты (docs/11-tags-channels.md, «как устроено», и docs/13-group-keys.md).
// Лента — список пакетов по 4 КБ на почте. Пишут в неё тем же путём, что в очередь (через микс почта не знает кто),
// читают пачкой одного размера. Ключ эпохи раздаёт только владелец, каждому участнику в его обёртке X25519 + ML-KEM;
// ключ обёртки участник меняет каждую эпоху. Из ключа эпохи у каждого автора выводится своя цепочка: ключ сообщения
// одноразовый и сразу стирается, а сам ключ эпохи стирается, как только по списку авторов выведены цепочки.
// Автор и номер сообщения спрятаны в зашифрованном заголовке. Каждый пост подписан дважды: Ed25519 и ML-DSA-44 (FIPS 204)
// ключами автора для этой ленты. Открытый ключ ML-DSA автор показывает сам в начале эпохи (пакет 4), его отпечаток —
// в составе за подписью владельца, отпечаток владельца — в приглашении. Ленты старого формата (выпуск 32) только читаются.
import { createFeedFiles, LANE_SLOTS } from './feed-files.js?v=82';

const K_POST = 1, K_KEYS = 2, K_MSG = 3, K_Q = 4, K_POST2 = 5;
const MAX_SKIP = 500, SKIP_KEEP = 200, PEND_CAP = 80, Q_EVERY = 50, Q_AGE = 864e5, EP_KEEP = 3 * 864e5, EP_MAX = 16, FRESH = 5 * 60e3;
const ED = 64, PQS = 2420, PQK = 1312, Q_LEN = 32 + PQK + ED + PQS;
const FRAG_OWN = 4, FRAG_ALL = 24, JOIN_WAIT = 20, JOIN_TTL = 7 * 864e5;
const FEED_SLOTS = 3, READ_EVERY = 2, ROT_AGE = 864e5, ROT_MSGS = 100, KEEP_EVERY = 864e5, SPREAD = 20 * 60e3, SOON = 2 * 60e3;
const GROUP_LIMIT = 100, CHANNEL_LIMIT = 500, WRAP = 8 + 32 + 1088 + 12 + 16 + 160, WRAPS_PER = 3;
export const PERMS = ['post', 'edit', 'del', 'pin', 'info', 'inv', 'ban', 'adm'];
export const PERM_LABEL = { post: 'публиковать', edit: 'править чужое', del: 'удалять чужое', pin: 'закреплять', info: 'менять профиль', inv: 'приглашать', ban: 'удалять участников', adm: 'назначать админов' };
const TAG_RE = /^[a-z][a-z0-9_]{2,23}$/;

export function createFeeds(c) {
  const parse = text => { const x = JSON.parse(text); if (!c.shallow(x)) throw new Error('вложенность'); return x; };
  const { x25519, ed25519, ml_kem768, ml_dsa44, chacha20poly1305, hkdf, hmac, sha256, randomBytes } = c.prims;
  const { isTok, isKey, keysWork, b64, unb64, b64u, cat, hex, te, td, now, emit, persist, net, block, unblock, cleanName, textOk, stickerOk, histOf, addHist, saveHist, rid } = c;
  const S = () => c.state();
  const fnet = f => c.laneNet('feed:' + f.f);
  const F = () => (S().feeds = S().feeds || {});
  const AAD = te.encode('runa-feed-v1'), SIG = te.encode('runa-feed-sig-v1'), KSIG = te.encode('runa-feed-key-v1'), WRAP_INFO = te.encode('runa-feed-wrap-v1'), JOIN_INFO = te.encode('runa-feed-join-v1');
  const AAD2 = te.encode('runa-feed-v3'), SIG2 = te.encode('runa-feed-sig-v3'), HDR = te.encode('runa-feed-hdr-v2'), CHAIN = te.encode('runa-feed-chain-v2'), MK_INFO = te.encode('runa-feed-mk-v2'), CK_INFO = te.encode('runa-feed-ck-v2'), RK_SIG = te.encode('runa-feed-rk-v1');
  const PSIG = te.encode('runa-feed-post-v3'), AAD3 = te.encode('runa-feed-post-aad-v3'), QSIG = te.encode('runa-feed-q-v1'), QAAD = te.encode('runa-feed-q-aad-v1'), QH = te.encode('runa-feed-qh-v1'), RK_MAC = te.encode('runa-feed-rk-mac-v1');
  const ROOM2 = 4096 - 1 - 4 - 12 - 52 - 12 - 16, MSG_JSON = ROOM2 - 4 - ED - PQS, POST2_ROOM = 4096 - 17 - 16, POST2_JSON = POST2_ROOM - 4 - 32 - ED - PQS;
  let tickN = 0, choreTurn = false;
  const laneDone = [];
  const u32 = n => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  const rd32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
  const fbytes = f => te.encode(f.f);
  const keyId = xpub => sha256(xpub).slice(0, 8);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const can = (f, pk, perm) => { if (!f.roster) return false; const r = f.roster[pk]; if (!r) return false; if (r.role === 'owner') return true; if (f.kind === 'g' && perm === 'post') return true; return r.role === 'admin' && (r.perms || []).includes(perm); };
  const isAdmin = f => !!f.w && (f.kind === 'g' ? !!f.o || can(f, f.me.pk, 'ban') : true);

  // ---------- постквантовая подпись: ML-DSA-44 рядом с Ed25519, пост принимается, только если сошлись обе ----------
  const qCache = new Map();
  const qKeys = me => { let k = qCache.get(me.qd); if (!k) { k = ml_dsa44.keygen(unb64(me.qd)); qCache.set(me.qd, k); } return k; };
  const qHash = q => b64(sha256(cat(QH, q)));
  const qWant = (f, pk) => (pk === f.owner && f.oq) || (f.roster && f.roster[pk] && f.roster[pk].q) || null;
  const isQh = x => { try { return typeof x === 'string' && unb64(x).length === 32; } catch { return false; } };
  const signBoth = (me, d) => cat(ed25519.sign(d, unb64(me.sk)), ml_dsa44.sign(qKeys(me).secretKey, d));
  function verifyBoth(f, pk, d, sigs) {
    const q = f.qk && f.qk[pk]; if (!q) return 'q';
    let ok = false; try { ok = ed25519.verify(sigs.slice(0, ED), d, unb64(pk)) && ml_dsa44.verify(unb64(q), d, sigs.slice(ED, ED + PQS)); } catch {}
    return ok;
  }

  function newWrap() {
    const xk = x25519.utils.randomPrivateKey(), kem = ml_kem768.keygen();
    return { xk: b64(xk), x: b64(x25519.getPublicKey(xk)), kk: b64(kem.secretKey), k: b64(kem.publicKey) };
  }
  function newMe() {
    const sk = ed25519.utils.randomPrivateKey();
    return Object.assign({ sk: b64(sk), pk: b64(ed25519.getPublicKey(sk)), qd: b64(randomBytes(32)) }, newWrap());
  }

  // ---------- гибридная запечатка: обёртки ключей и записки «вступаю» ----------
  function seal(info, xpub, kpub, plain, room) {
    const e = x25519.utils.randomPrivateKey(), ep = x25519.getPublicKey(e), { cipherText: kc, sharedSecret: ks } = ml_kem768.encapsulate(kpub), nonce = randomBytes(12);
    const k = hkdf(sha256, cat(x25519.getSharedSecret(e, xpub), ks), undefined, cat(info, ep, kc, xpub), 32);
    return cat(ep, kc, nonce, chacha20poly1305(k, nonce, info).encrypt(room ? block(plain, room) : plain));
  }
  function open(info, xk, kk, wire, padded) {
    try {
      const ep = wire.slice(0, 32), kc = wire.slice(32, 1120), nonce = wire.slice(1120, 1132), xpub = x25519.getPublicKey(xk);
      const k = hkdf(sha256, cat(x25519.getSharedSecret(xk, ep), ml_kem768.decapsulate(kc, kk)), undefined, cat(info, ep, kc, xpub), 32);
      const p = chacha20poly1305(k, nonce, info).decrypt(wire.slice(1132));
      return padded ? unblock(p) : p;
    } catch { return null; }
  }

  // ---------- пакеты ленты ----------
  // старый формат (выпуск 32): только чтение, подпись одна — Ed25519
  function openPost(f, pkt) {
    const ep = rd32(pkt, 1), kb = f.keys[ep]; if (!kb) return { need: ep };
    let inner; try { inner = parse(td.decode(unblock(chacha20poly1305(unb64(kb), pkt.slice(5, 17), cat(AAD, fbytes(f), u32(ep))).decrypt(pkt.slice(17))))); } catch { return null; }
    if (!inner || typeof inner.a !== 'string' || typeof inner.s !== 'string' || typeof inner.b !== 'string') return null;
    let ok = false; try { ok = ed25519.verify(unb64(inner.s), sha256(cat(SIG, fbytes(f), u32(ep), te.encode(inner.b))), unb64(inner.a)); } catch {}
    if (!ok) return null;
    let body; try { body = parse(inner.b); } catch { return null; }
    return body && typeof body.t === 'string' ? { a: inner.a, body, ep } : null;
  }
  // пост под ключом эпохи (список авторов): [5][эпоха 4][nonce 12][AEAD(K): автор 32 | Ed25519 64 | ML-DSA 2420 | json]
  function sealPost2(f, ep, body) {
    const bt = te.encode(JSON.stringify(body));
    if (bt.length > POST2_JSON) throw new Error('запись не помещается');
    const pk = unb64(f.me.pk), sigs = signBoth(f.me, sha256(cat(PSIG, fbytes(f), u32(ep), pk, bt))), nonce = randomBytes(12);
    return cat(Uint8Array.of(K_POST2), u32(ep), nonce, chacha20poly1305(unb64(f.keys[ep]), nonce, cat(AAD3, fbytes(f), u32(ep))).encrypt(block(cat(pk, sigs, bt), POST2_ROOM)));
  }
  function openPost2(f, pkt) {
    const ep = rd32(pkt, 1), kb = f.keys[ep]; if (!kb) return { need: ep };
    let inner; try { inner = unblock(chacha20poly1305(unb64(kb), pkt.slice(5, 17), cat(AAD3, fbytes(f), u32(ep))).decrypt(pkt.slice(17))); } catch { return null; }
    if (inner.length < 32 + ED + PQS + 2) return null;
    const pk = b64(inner.slice(0, 32)), bt = inner.slice(32 + ED + PQS);
    const ok = verifyBoth(f, pk, sha256(cat(PSIG, fbytes(f), u32(ep), inner.slice(0, 32), bt)), inner.slice(32, 32 + ED + PQS));
    if (ok === 'q') return { need: ep };
    if (!ok) return null;
    let body; try { body = parse(td.decode(bt)); } catch { return null; }
    return body && typeof body.t === 'string' ? { a: pk, body, ep } : null;
  }
  // открытый ключ ML-DSA автора на эпоху: [4][эпоха 4][nonce 12][AEAD(ключ заголовков): автор 32 | ключ 1312 | Ed25519 64 | ML-DSA 2420]
  // остаток пакета — случайный. Ключ принимается, только если его отпечаток совпал с составом (у владельца — с приглашением)
  function sealQ(f, ep) {
    const pk = unb64(f.me.pk), q = qKeys(f.me).publicKey, sigs = signBoth(f.me, sha256(cat(QSIG, fbytes(f), u32(ep), pk, q))), nonce = randomBytes(12);
    const pkt = randomBytes(4096);
    pkt.set(cat(Uint8Array.of(K_Q), u32(ep), nonce, chacha20poly1305(hkOf(f, ep), nonce, cat(QAAD, fbytes(f), u32(ep))).encrypt(cat(pk, q, sigs))));
    return pkt;
  }
  function openQ(f, pkt) {
    const ep = rd32(pkt, 1), hk = hkOf(f, ep); if (!hk) return { need: ep };
    let p; try { p = chacha20poly1305(hk, pkt.slice(5, 17), cat(QAAD, fbytes(f), u32(ep))).decrypt(pkt.slice(17, 17 + Q_LEN + 16)); } catch { return null; }
    const pkb = p.slice(0, 32), q = p.slice(32, 32 + PQK), sigs = p.slice(32 + PQK), pk = b64(pkb);
    const want = qWant(f, pk);
    if (!want) return f.oq || pk !== f.owner ? { need: ep } : null;
    if (qHash(q) !== want) return null;
    const d = sha256(cat(QSIG, fbytes(f), u32(ep), pkb, q));
    let ok = false; try { ok = ed25519.verify(sigs.slice(0, ED), d, pkb) && ml_dsa44.verify(q, d, sigs.slice(ED)); } catch {}
    if (!ok) return null;
    f.qk = f.qk || {};
    if (f.qk[pk] !== b64(q)) { f.qk[pk] = b64(q); f.again = 1; }
    return { ok: 1 };
  }

  // ---------- цепочки авторов внутри эпохи ----------
  // ключ эпохи K → заголовочный ключ (кто и какой номер) и для каждого автора своя цепочка: ck → (ключ сообщения, следующий ck)
  const kdf = (k, salt, info) => hkdf(sha256, k, salt, info, 32);
  const step = ck => [kdf(ck, undefined, MK_INFO), kdf(ck, undefined, CK_INFO)];
  const keepK = f => !!f.pub;
  const epochOf = (f, ep) => { f.eps = f.eps || {}; return f.eps[ep] || (f.eps[ep] = { ch: {}, man: 0, ts: now() }); };
  function hkOf(f, ep) {
    const e = f.eps && f.eps[ep]; if (e && e.hk) return unb64(e.hk);
    if (!f.keys[ep]) return null;
    const hk = kdf(unb64(f.keys[ep]), undefined, cat(HDR, fbytes(f), u32(ep))); epochOf(f, ep).hk = b64(hk); return hk;
  }
  function chainOf(f, ep, pk) {
    const e = f.eps && f.eps[ep]; if (e && e.ch[pk]) return e.ch[pk];
    if (!f.keys[ep]) return null;
    const ch = { n: 0, ck: b64(kdf(unb64(f.keys[ep]), unb64(pk), cat(CHAIN, fbytes(f), u32(ep)))) };
    epochOf(f, ep).ch[pk] = ch; return ch;
  }
  // список авторов эпохи пришёл: выводим их цепочки и стираем ключ эпохи — дальше им не открыть уже прочитанное
  function settle(f, ep, list) {
    if (!f.keys[ep]) return;
    hkOf(f, ep); for (const pk of list) chainOf(f, ep, pk);
    const e = epochOf(f, ep); e.man = 1;
    if (!keepK(f)) delete f.keys[ep];
    f.again = 1;
  }
  const senders = f => Object.entries(f.roster || {}).filter(([, r]) => f.kind === 'g' || r.role !== 'member').map(([pk]) => pk);
  function sendEp(f) {
    for (const ep of [f.ep, f.ep - 1]) {
      const e = f.eps && f.eps[ep];
      if (e && e.man && e.ch[f.me.pk]) return ep;
      if (ep === f.ep && keepK(f) && f.keys[ep]) { chainOf(f, ep, f.me.pk); return ep; }
    }
    return 0;
  }
  // сообщение: [3][эпоха 4][nonce 12][заголовок 52: автор 32 | номер 4][nonce 12][AEAD(ключ сообщения): Ed25519 64 | ML-DSA 2420 | json]
  function sealMsg(f, ep, body) {
    const ch = f.eps[ep].ch[f.me.pk], n = ch.n, [mk, next] = step(unb64(ch.ck)), bt = te.encode(JSON.stringify(body)), pk = unb64(f.me.pk);
    if (bt.length > MSG_JSON) throw new Error('запись не помещается');
    const inner = cat(signBoth(f.me, sha256(cat(SIG2, fbytes(f), u32(ep), u32(n), pk, bt))), bt);
    const hn = randomBytes(12), hdr = chacha20poly1305(hkOf(f, ep), hn, cat(HDR, fbytes(f), u32(ep))).encrypt(cat(pk, u32(n)));
    const nb = randomBytes(12), ct = chacha20poly1305(mk, nb, cat(AAD2, fbytes(f), u32(ep), u32(n), pk)).encrypt(block(inner, ROOM2));
    ch.n = n + 1; ch.ck = b64(next);
    return cat(Uint8Array.of(K_MSG), u32(ep), hn, hdr, nb, ct);
  }
  // ключ сообщения n: из пропущенных или шагами вперёд. Состояние цепочки меняем, только когда пост проверен
  function takeKey(ch, n) {
    if (n < ch.n) { const k = ch.sk && ch.sk[n]; return k ? { k: unb64(k), commit: () => { delete ch.sk[n]; } } : null; }
    if (n - ch.n > MAX_SKIP) return null;
    let ck = unb64(ch.ck); const skipped = {};
    for (let i = ch.n; i < n; i++) { const [m, nx] = step(ck); skipped[i] = b64(m); ck = nx; }
    const [m, nx] = step(ck);
    return { k: m, commit: () => {
      ch.sk = Object.assign(ch.sk || {}, skipped); ch.n = n + 1; ch.ck = b64(nx);
      const idx = Object.keys(ch.sk).map(Number).sort((x, y) => x - y);
      for (const i of idx.slice(0, Math.max(0, idx.length - SKIP_KEEP))) delete ch.sk[i];
    } };
  }
  function openMsg(f, pkt) {
    const ep = rd32(pkt, 1), hk = hkOf(f, ep); if (!hk) return { need: ep };
    let h; try { h = chacha20poly1305(hk, pkt.slice(5, 17), cat(HDR, fbytes(f), u32(ep))).decrypt(pkt.slice(17, 69)); } catch { return null; }
    const pk = b64(h.slice(0, 32)), n = rd32(h, 32);
    if (pk === f.me.pk) return { own: 1 };
    const ch = chainOf(f, ep, pk); if (!ch) return f.eps && f.eps[ep] && f.eps[ep].man ? null : { need: ep };
    if (!(f.qk && f.qk[pk])) return { need: ep };
    const key = takeKey(ch, n); if (!key) return null;
    let inner; try { inner = unblock(chacha20poly1305(key.k, pkt.slice(69, 81), cat(AAD2, fbytes(f), u32(ep), u32(n), unb64(pk))).decrypt(pkt.slice(81))); } catch { return null; }
    if (inner.length < ED + PQS + 2) return null;
    const bt = inner.slice(ED + PQS);
    if (verifyBoth(f, pk, sha256(cat(SIG2, fbytes(f), u32(ep), u32(n), unb64(pk), bt)), inner) !== true) return null;
    let body; try { body = parse(td.decode(bt)); } catch { return null; }
    if (!body || typeof body.t !== 'string') return null;
    key.commit();
    return { a: pk, body, ep };
  }
  // цепочки прошлых эпох живут до трёх суток: так дойдёт и то, что участник успел зашифровать до того, как узнал о новом ключе
  function prune(f) {
    const eps = new Set([...Object.keys(f.keys || {}), ...Object.keys(f.eps || {})].map(Number)), all = [...eps].sort((x, y) => y - x);
    const keep = all.filter((e, i) => i < 2 || (i < EP_MAX && f.eps && f.eps[e] && now() - (f.eps[e].ts || 0) < EP_KEEP));
    for (const e of eps) if (!keep.includes(e)) { if (f.eps) delete f.eps[e]; if (!keepK(f)) delete f.keys[e]; }
  }
  // пост пришёл раньше своего ключа или списка авторов — ждёт, пока они появятся
  // ждать имеет смысл только соседним эпохам: выдуманные номера не вытеснят настоящий список авторов
  function pend(f, d, ep) {
    if (f.ep && (ep > f.ep + 1 || (ep < f.ep - 1 && !(f.eps && f.eps[ep])))) return;
    f.pend = f.pend || []; if (!f.pend.includes(d)) f.pend.push(d); if (f.pend.length > PEND_CAP) f.pend.splice(0, f.pend.length - PEND_CAP);
  }
  function flushPend(f) {
    for (let round = 0; round < 4 && f.again && f.pend && f.pend.length; round++) {
      f.again = 0; const list = f.pend; f.pend = [];
      for (const d of list) { try { onPacket(f, unb64(d), d); } catch {} }
    }
    f.again = 0;
  }

  // раздача ключа: [2][эпоха 4][сколько 1][кто подписал 32][подпись 64][обёртки по WRAP]
  // обёртка внутри: [флаги 1][ключ эпохи 32][токен записи 43, если флаг 1][ключ админов 32, если флаг 2]
  // подпись тут одна (Ed25519), но подделать раздачу нельзя и квантовым компьютером: обёртка открывается только ключом
  // участника, а его открытые ключи обёрток никогда не публикуются — они уходят владельцу внутри постквантовой запечатки
  function wrapPayload(key, ex) {
    const fl = (ex.w ? 1 : 0) | (ex.ak ? 2 : 0);
    return cat(Uint8Array.of(fl), unb64(key), ex.w ? te.encode(ex.w) : new Uint8Array(0), ex.ak ? unb64(ex.ak) : new Uint8Array(0));
  }
  function readPayload(p) {
    if (p.length < 33) return null;
    const fl = p[0], out = { k: b64(p.slice(1, 33)) }; let o = 33;
    if (fl & 1) { const w = td.decode(p.slice(o, o + 43)); if (isTok(w)) out.w = w; o += 43; }
    if (fl & 2) { out.ak = b64(p.slice(o, o + 32)); o += 32; }
    return o <= p.length ? out : null;
  }
  function keyPackets(f, ep, members, extra) {
    const out = [], list = [];
    // испорченный ключ одного участника не мешает раздать новый ключ остальным: иначе удалённый читал бы дальше
    for (const m of Object.values(members)) { try { list.push(cat(keyId(unb64(m.x)), seal(WRAP_INFO, unb64(m.x), unb64(m.k), wrapPayload(f.keys[ep], extra(m) || {}), 160))); } catch {} }
    for (let i = 0; i < list.length; i += WRAPS_PER) {
      const wraps = list.slice(i, i + WRAPS_PER);
      const body = cat(...wraps), sig = ed25519.sign(sha256(cat(KSIG, fbytes(f), u32(ep), body)), unb64(f.me.sk));
      const pkt = new Uint8Array(4096); pkt.set(cat(Uint8Array.of(K_KEYS), u32(ep), Uint8Array.of(wraps.length), unb64(f.me.pk), sig, body)); pkt.set(randomBytes(4096 - 102 - body.length), 102 + body.length);
      out.push(pkt);
    }
    return out;
  }
  function openKeys(f, pkt) {
    const ep = rd32(pkt, 1), n = pkt[5], signer = b64(pkt.slice(6, 38)), sig = pkt.slice(38, 102), body = pkt.slice(102, 102 + n * WRAP);
    if (!n || n > WRAPS_PER) return null;
    let ok = false; try { ok = ed25519.verify(sig, sha256(cat(KSIG, fbytes(f), u32(ep), body)), unb64(signer)); } catch {}
    if (!ok) return null;
    const mineKeys = [{ k: f.me, cur: 1 }].concat(f.me.nx ? [{ k: f.me.nx, nx: 1 }] : [], (f.me.old || []).map(k => ({ k })));
    for (let i = 0; i < n; i++) {
      const w = body.slice(i * WRAP, (i + 1) * WRAP), m = mineKeys.find(x => hex(keyId(unb64(x.k.x))) === hex(w.slice(0, 8)));
      if (!m) continue;
      const p = open(WRAP_INFO, unb64(m.k.xk), unb64(m.k.kk), w.slice(8), true); if (!p) return null;
      return { ep, signer, d: readPayload(p), nx: !!m.nx };
    }
    return { ep, signer, d: null };
  }

  // ---------- отправка: пакеты уходят в общем ритме, как письма (S.post) ----------
  function enqueue(f, pkts) {
    if (!isTok(f.w)) return;
    const s = S(); s.post = (s.post || []).concat(pkts.map(p => ({ w: f.w, wire: b64(p) })));
  }
  // длинное (текст, состав большой группы) режется на части, каждая подписана отдельно; собираются только от одного автора
  const PART = 1056;                                         // байт в части: с подписями обе формы помещаются в 4 КБ
  const OLD = 'это группа старой версии: в ней можно только читать. создай новую — в ней постквантовые подписи';
  // свой открытый ключ ML-DSA — перед первым сообщением эпохи, потом раз в сутки и каждые Q_EVERY сообщений
  function qFirst(f, ep) {
    const q = f.qs || {};
    if (q.ep === ep && now() - (q.ts || 0) < Q_AGE && (q.n || 0) < Q_EVERY) { q.n = (q.n || 0) + 1; return []; }
    f.qs = { ep, ts: now(), n: 1 };
    return [sealQ(f, ep)];
  }
  // пишем цепочкой (ключ на сообщение); под ключом эпохи — только список авторов
  function packets(f, body, byEpochKey) {
    if (!f.pq) throw new Error(OLD);
    const ep = byEpochKey ? f.ep : sendEp(f);
    if (!ep || (byEpochKey && !f.keys[ep])) throw new Error('ключ ещё не пришёл: подожди немного');
    const seal1 = b => (byEpochKey ? sealPost2(f, ep, b) : sealMsg(f, ep, b));
    const out = qFirst(f, ep), raw = te.encode(JSON.stringify(body));
    if (raw.length <= PART) return out.concat(seal1(body));
    const g = rid(), n = Math.ceil(raw.length / PART);
    if (n > 64) throw new Error('слишком большая запись');
    for (let i = 0; i < n; i++) out.push(seal1({ t: 'fp', g, i, n, d: b64(raw.slice(i * PART, (i + 1) * PART)) }));
    return out;
  }
  // давно не читали ленту — сначала догоняем её (могла смениться эпоха), шифруем потом
  function postBody(f, body, byEpochKey) {
    if (!f.w) throw new Error('писать сюда могут только админы');
    if (!f.pq) throw new Error(OLD);
    if (te.encode(JSON.stringify(body)).length > 64 * PART) throw new Error('слишком большая запись');
    if (!byEpochKey && !f.o && now() - (f.fresh || 0) > FRESH) { (f.outq = f.outq || []).push(body); return; }
    enqueue(f, packets(f, body, byEpochKey));
    if (!byEpochKey) f.cnt = (f.cnt || 0) + 1;
  }
  function flushOut(f) {
    const q = f.outq || [], keep = []; delete f.outq;
    for (const body of q) { try { enqueue(f, packets(f, body)); f.cnt = (f.cnt || 0) + 1; } catch { keep.push(body); } }   // ключа ещё нет — подождёт
    if (keep.length) f.outq = keep.slice(-50);
  }
  function onPart(f, a, b) {
    if (typeof b.g !== 'string' || b.g.length > 32 || !Number.isInteger(b.i) || !Number.isInteger(b.n) || b.n < 2 || b.n > 64 || b.i < 0 || b.i >= b.n || typeof b.d !== 'string') return null;
    if (b.d.length > 2 * PART) return null;
    f.frag = f.frag || {}; const k = a + ':' + b.g;
    for (const [kk, v] of Object.entries(f.frag)) if (now() - v.ts > 864e5) delete f.frag[kk];
    // Недособранное лежит в памяти сутки. Чтобы один участник не забил её обрывками, у автора их не больше FRAG_OWN, у ленты —
    // не больше FRAG_ALL: лишние уходят, начиная со старых.
    if (!f.frag[k]) {
      const old = pre => Object.keys(f.frag).filter(x => x.startsWith(pre)).sort((x, y) => f.frag[x].ts - f.frag[y].ts);
      for (const x of old(a + ':').slice(0, Math.max(0, old(a + ':').length - FRAG_OWN + 1))) delete f.frag[x];
      for (const x of old('').slice(0, Math.max(0, old('').length - FRAG_ALL + 1))) delete f.frag[x];
    }
    const cur = f.frag[k] || (f.frag[k] = { n: b.n, p: {}, ts: now() });
    if (cur.n !== b.n) return null;
    cur.p[b.i] = b.d;
    if (Object.keys(cur.p).length < cur.n) return null;
    delete f.frag[k];
    try { const body = parse(td.decode(cat(...Array.from({ length: cur.n }, (_, i) => unb64(cur.p[i]))))); return body && typeof body.t === 'string' && body.t !== 'fp' ? body : null; } catch { return null; }
  }

  // ---------- создание ----------
  async function create(kind, o) {
    const name = cleanName(o.name); if (!name) throw new Error('нужно название');
    if (kind === 'c' && o.tag && !TAG_RE.test(o.tag)) throw new Error('тег канала: 3–24 знака, латиница, цифры и «_», с буквы');
    if (!S().enabled) await c.enable();
    const r = await net.feedNew(), me = newMe(), ep = 1, key = b64(randomBytes(32)), q = qKeys(me).publicKey;
    const f = { id: 'f' + r.f, f: r.f, kind, pub: kind === 'c' && !!o.pub, name, about: String(o.about || '').slice(0, 300), tag: '', listed: o.listed !== false, pq: 1,
      me, owner: me.pk, oq: qHash(q), qk: { [me.pk]: b64(q) }, o: r.o, w: r.w, ep, keys: { [ep]: key }, rot: now(), cnt: 0, after: 0, unread: 0, keep: now(),
      roster: { [me.pk]: { nm: cleanName(o.nm) || 'владелец', role: 'owner', perms: PERMS.slice(), ts: now(), q: qHash(q) } }, mk: { [me.pk]: { x: me.x, k: me.k, q: qHash(q) } }, invites: {} };
    f.ak = b64(randomBytes(32));
    if (kind !== 'c' || !f.pub) f.jb = await newBox();
    F()[f.id] = f; persist();
    announce(f, f.ep);
    publishRoster(f); publishBox(f);
    if (kind === 'c' && o.tag) await setTag(f, o.tag);
    emit('change');
    return f.id;
  }
  async function newBox() {
    const q = await c.newBoxQueue();
    return { r: q.r, w: q.w, xs: b64(x25519.utils.randomPrivateKey()), ks: b64(randomBytes(64)) };
  }
  const boxKeys = jb => { const kem = ml_kem768.keygen(unb64(jb.ks)), xk = unb64(jb.xs); return { xk, x: x25519.getPublicKey(xk), kk: kem.secretKey, k: kem.publicKey }; };
  const sealAk = (f, obj) => { const n = randomBytes(12); return b64(cat(n, chacha20poly1305(unb64(f.ak), n, AAD).encrypt(te.encode(JSON.stringify(obj))))); };
  const openAk = (f, z) => { try { const b = unb64(z); return parse(td.decode(chacha20poly1305(unb64(f.ak), b.slice(0, 12), AAD).decrypt(b.slice(12)))); } catch { return null; } };
  function publishBox(f) { if (f.jb && f.ak) postBody(f, { t: 'as', z: sealAk(f, { jb: f.jb }) }); }
  // карточка публичного канала: всё, чтобы читать (ключ эпохи открыт — канал публичный), и оба ключа владельца для подписей
  const AVA_P = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;
  const avaOk = a => !!a && typeof a === 'object' && ((Number.isInteger(a.n) && a.n >= 1 && a.n <= 255 && a.p === undefined) || (typeof a.p === 'string' && a.p.length <= 40000 && AVA_P.test(a.p) && c.smallPic(a.p) && a.n === undefined));
  const normAva = a => avaOk(a) ? (a.n !== undefined ? { n: a.n } : { p: a.p }) : null;
  const card = f => JSON.stringify({ v: 1, f: f.f, n: f.name, a: f.about, t: f.tag, op: f.owner, q: f.qk[f.owner], ep: f.ep, k: f.keys[f.ep] });
  async function setTag(f, tag) {
    if (f.kind !== 'c' || !f.pub || !f.o) throw new Error('тег бывает только у публичного канала');
    if (!TAG_RE.test(tag)) throw new Error('тег канала: 3–24 знака, латиница, цифры и «_», с буквы');
    const r = await fnet(f).dir('put', { t: tag, o: f.o, f: f.f, name: f.name, card: card(Object.assign({}, f, { tag })), listed: f.listed });
    if (r.status === 409) throw new Error('этот тег уже занят');
    if (r.status === 423) throw new Error('этот тег служебный');
    if (r.status !== 201 && r.status !== 202) throw new c.NetError('сервер: ' + r.status);
    f.tag = tag; f.review = r.status === 202; persist(); emit('change');
    return f.review;
  }

  // ---------- состав и права (подписаны владельцем; в канале их видят только админы, в группе — все) ----------
  // «права» (кто владелец, кто админ и что может) видят все: по ним проверяют подписи постов. Полный состав (имена, ключи
  // участников, пометки приглашений) в группе видят все участники, в канале — только админы (под ключом админов).
  function publishRoster(f) {
    if (!f.o && !can(f, f.me.pk, 'adm') && !can(f, f.me.pk, 'ban') && !can(f, f.me.pk, 'inv') && !can(f, f.me.pk, 'info')) return;
    const adm = {}, rost = {};
    for (const [pk, r] of Object.entries(f.roster)) {
      if (r.role !== 'member') adm[pk] = { role: r.role, perms: r.perms || [], q: r.q || '' };
      rost[pk] = { nm: r.nm, role: r.role, perms: r.perms || [], q: r.q || '' };                                         // пометку «для кого» не рассылаем: в ней имя из контактов владельца
    }
    const body = { t: 'm', rev: (f.rev = (f.rev || 0) + 1), adm, name: f.name, about: f.about, ava: f.ava || null };
    if (f.kind === 'g') body.m = rost; else if (f.ak && !f.pub) body.z = sealAk(f, rost);
    postBody(f, body);
  }
  function applyRoster(f, a, body) {
    if (a === f.me.pk) return;                                  // своё эхо: у нас состав уже свежий
    if (a !== f.owner && !can(f, a, 'ban') && !can(f, a, 'info')) return;
    const before = f.roster ? Object.keys(f.roster) : [];
    if ((body.rev | 0) <= (f.rev || 0) && a !== f.owner) return;
    if (a === f.owner || can(f, a, 'info')) {
      if (typeof body.name === 'string' && cleanName(body.name)) f.name = cleanName(body.name);
      if (typeof body.about === 'string') f.about = body.about.slice(0, 300);
      if (body.ava === null) delete f.ava; else if (body.ava !== undefined && avaOk(body.ava)) f.ava = normAva(body.ava);
    }
    // номер состава от админа растёт не больше чем на один: иначе он поставил бы огромный, и правки других админов не принимались бы
    f.rev = Math.max(f.rev || 0, a === f.owner ? body.rev | 0 : Math.min(body.rev | 0, (f.rev || 0) + 1));
    const full = body.m && typeof body.m === 'object' ? body.m : body.z && f.ak ? openAk(f, body.z) : null, adm = body.adm && typeof body.adm === 'object' ? body.adm : {};
    let next = {};
    if (a !== f.owner) {
      // Состав от админа. Права проверяет каждый, кто его читает, а не клиент админа: из него берётся только то, на что у него есть
      // право, — кого он убрал («удалять участников»). Людей добавляет, роли и отпечатки ключей раздаёт только владелец. Раньше
      // любого права («приглашать», «менять профиль») хватало, чтобы изменённый клиент выкинул кого угодно и переименовал группу.
      next = Object.assign({}, f.roster);
      if (can(f, a, 'ban')) for (const [pk, r] of Object.entries(f.roster)) {
        if (pk === f.owner || pk === a) continue;
        if (full ? !own(full, pk) : r.role === 'admin' && !own(adm, pk)) delete next[pk];
      }
    } else {
      const qOf = x => (isQh(x) ? x : '');
      for (const [pk, r] of Object.entries(full || {})) {
        if (!r || typeof r !== 'object') continue;
        next[pk] = { nm: cleanName(r.nm) || 'участник', role: 'member', perms: [], q: qOf(r.q) };
      }
      for (const [pk, r] of Object.entries(adm)) {
        const role = pk === f.owner ? 'owner' : r && r.role === 'admin' ? 'admin' : null;
        if (!role) continue;
        next[pk] = Object.assign(next[pk] || { nm: role === 'owner' ? 'владелец' : 'админ' }, { role, perms: role === 'owner' ? PERMS.slice() : (Array.isArray(r.perms) ? r.perms.filter(p => PERMS.includes(p)) : []) });
        const qq = qOf(r.q); if (qq) next[pk].q = qq;
      }
      if (!full && f.roster) for (const [pk, r] of Object.entries(f.roster)) if (!next[pk] && r.role === 'member') next[pk] = r;
    }
    if (!next[f.owner]) return;                                 // без владельца состав не принимаем
    if (f.oq) next[f.owner].q = f.oq;                           // отпечаток владельца — только из приглашения
    for (const pk of Object.keys(f.qk || {})) if (!next[pk] || !next[pk].q || (f.qk[pk] && qHash(unb64(f.qk[pk])) !== next[pk].q)) delete f.qk[pk];
    f.roster = next; f.again = 1;
    // админ с правом удалять убрал участника — ключ меняет клиент владельца: только у него ключи участников
    if (f.o && before.some(pk => !next[pk])) { for (const pk of before) if (!next[pk] && f.mk) delete f.mk[pk]; reKey(f); }
  }
  async function reKey(f) {
    if (f.kind === 'g') { try { const w2 = b64u(randomBytes(32)); await fnet(f).feedKeep({ f: f.f, o: f.o, w2 }); f.w = w2; } catch {} }
    rotate(f); publishRoster(f); persist(); emit('change');
  }

  // ---------- эпохи: смена ключа ----------
  function members(f) { return Object.fromEntries(Object.entries(f.mk || {}).filter(([pk]) => pk !== f.me.pk && f.roster && f.roster[pk]).map(([pk, m]) => [pk, Object.assign({ role: f.roster[pk].role }, m)])); }
  // список авторов эпохи (подписан владельцем, закрыт ключом этой эпохи) уходит в ленту раньше обёрток с ключом
  function announce(f, ep) { const list = senders(f); postBody(f, { t: 'em', s: list }, true); settle(f, ep, list); }
  // ключ меняет только владелец: только у него ключи обёрток участников
  function rotate(f) {
    if (!f.w || !f.o || !f.pq) return;
    const ep = f.ep + 1, key = b64(randomBytes(32)); f.keys[ep] = key; f.ep = ep; f.rot = now(); f.cnt = 0;
    const extra = m => Object.assign({}, f.kind === 'g' ? { w: f.w } : {}, m.role === 'admin' || m.role === 'owner' ? { ak: f.ak, w: f.w } : {});
    const wraps = keyPackets(f, ep, members(f), extra);
    announce(f, ep);
    enqueue(f, wraps);
    prune(f); persist();
  }
  // участник: новый ключ обёртки на следующую эпоху — владельцу в его ящик, подписан. Старый стирается, как только
  // владелец перешёл на новый: украденный телефон не откроет обёртки прошлых эпох из ленты
  // письмо не дошло (владелец всё ещё шлёт на старый ключ) — через сутки то же самое ещё раз: новый ключ не придумываем,
  // иначе владелец мог успеть перейти на прежний «следующий», и мы бы его потеряли
  function offerWrap(f) {
    if (f.o || !f.box || !f.ep || !f.pq || !f.me.rs) return;
    const nx = f.me.nx;
    if (nx && now() - (nx.sent || 0) < 864e5) return;
    const next = nx || Object.assign(newWrap(), { ts: now() });
    const d = sha256(cat(RK_SIG, fbytes(f), unb64(next.x), unb64(next.k), te.encode(String(next.ts))));
    if (!next.s) next.s = b64(ed25519.sign(d, unb64(f.me.sk)));
    const note = te.encode(JSON.stringify({ t: 'rk', pk: f.me.pk, x: next.x, k: next.k, ts: next.ts, s: next.s, m: b64(hmac(sha256, unb64(f.me.rs), cat(RK_MAC, d))) }));
    next.sent = now(); f.me.nx = next;
    const st = S(); st.post = (st.post || []).concat({ w: f.box.w, wire: b64(cat(Uint8Array.of(9), seal(JOIN_INFO, unb64(f.box.x), unb64(f.box.k), note, 4096 - 1 - 1132 - 16))) });
  }
  function promoteWrap(f) {
    const me = f.me; if (!me.nx) return;
    me.old = [{ xk: me.xk, kk: me.kk, x: me.x }];
    Object.assign(me, { xk: me.nx.xk, kk: me.nx.kk, x: me.nx.x, k: me.nx.k }); delete me.nx;
  }
  async function removeMember(id, pk) {
    const f = F()[id]; if (!f || pk === f.owner) return;
    if (!can(f, f.me.pk, 'ban')) throw new Error('удалять участников может только владелец или админ с этим правом');
    delete f.roster[pk]; if (f.mk) delete f.mk[pk];
    if (!f.o) { publishRoster(f); persist(); emit('change'); return; }   // ключ сменит владелец, увидев новый состав
    if (f.kind === 'g') {                                      // новый токен записи: удалённый больше не сможет писать даже мусор
      const w2 = b64u(randomBytes(32)); await fnet(f).feedKeep({ f: f.f, o: f.o, w2 }); f.w = w2;
    }
    rotate(f);
    publishRoster(f); persist(); emit('change');
  }

  // ---------- приглашения: именные, одноразовые. В ссылке — адрес ленты, ящик для записки «вступаю» и ключ владельца ----------
  function invite(id, label) {
    const f = F()[id]; if (!f || !f.jb) throw new Error('приглашать можно только в частный канал или группу');
    if (!f.o && !can(f, f.me.pk, 'inv')) throw new Error('приглашать могут владелец и админы с этим правом');
    if (!f.pq || !f.oq) throw new Error(OLD);
    if (Object.keys(f.roster).length >= (f.kind === 'g' ? GROUP_LIMIT : CHANNEL_LIMIT)) throw new Error(f.kind === 'g' ? 'в группе уже 100 человек — пока такой предел' : 'в канале уже 500 участников');
    const s = b64u(randomBytes(12)); f.invites = f.invites || {};
    f.invites[s] = { label: cleanName(label) || 'приглашение', exp: now() + 7 * 864e5 };
    // Впускает только владелец: ключи участников — у него. Поэтому о приглашении админа он должен узнать: в ленту уходит хэш
    // секрета и пометка под ключом админов. Сам секрет знает только тот, у кого ссылка. (До выпуска 72 владелец о таких
    // приглашениях не знал, и пришедший по ним ждал вечно.)
    if (!f.o) postBody(f, { t: 'iv', z: sealAk(f, { h: invHash(s), exp: f.invites[s].exp }) });
    persist();
    // компактно, чтобы влезло в qr: [2][вид 1][лента 16][ключ владельца 32][отпечаток его ML-DSA 32][ящик 32][X25519 32][ML-KEM 1184][секрет 12]
    // [откуда читать 4][название]. Раньше этого места новичку читать незачем: прошлые эпохи ему не открыть
    const bk = boxKeys(f.jb);
    return b64u(cat(Uint8Array.of(2, f.kind === 'g' ? 2 : 1), c.unb64u(f.f), unb64(f.owner), unb64(f.oq), c.unb64u(f.jb.w), bk.x, bk.k, c.unb64u(s), u32(f.after || 0), te.encode(f.name).slice(0, 80)));
  }
  const IV_INFO = te.encode('runa-feed-inv-v1'), invHash = s => hex(sha256(cat(IV_INFO, te.encode(s)))).slice(0, 32);
  function onAdminInvite(f, a, body) {
    if (!f.o || !f.ak || a === f.owner || !can(f, a, 'inv')) return;
    const v = openAk(f, body.z);
    if (!v || typeof v.h !== 'string' || !/^[0-9a-f]{32}$/.test(v.h) || typeof v.exp !== 'number' || !(v.exp > now()) || v.exp > now() + 8 * 864e5) return;
    f.inva = f.inva || {};
    for (const [h, x] of Object.entries(f.inva)) if (!(x.exp > now())) delete f.inva[h];
    if (f.inva[v.h] || Object.values(f.inva).filter(x => x.by === a).length >= 100) return;
    f.inva[v.h] = { label: 'приглашение админа', exp: v.exp, by: a };
    // пришедший мог успеть раньше, чем владелец прочитал ленту: его записка подождала
    const w = (f.jwait || []).filter(x => now() - x.ts < JOIN_TTL); f.jwait = w.filter(x => x.h !== v.h); if (!f.jwait.length) delete f.jwait;
    for (const x of w) if (x.h === v.h) onJoin(f, unb64(x.d));
  }
  function inviteFor(f, s) {
    const own1 = f.invites && own(f.invites, s) ? f.invites[s] : null; if (own1) return own1;
    const h = invHash(s), x = f.inva && own(f.inva, h) ? f.inva[h] : null;
    return x && can(f, x.by, 'inv') ? x : null;                // админа разжаловали — его приглашения больше не действуют
  }
  function readInvite(code) {
    let b; try { b = c.unb64u(code); } catch { return null; }
    if (b.length < 1346 || b[0] !== 2 || ![1, 2].includes(b[1])) return null;
    const name = (() => { try { return td.decode(b.slice(1346)); } catch { return ''; } })();
    return { v: 2, t: b[1] === 2 ? 'g' : 'c', f: b64u(b.slice(2, 18)), op: b64(b.slice(18, 50)), oq: b64(b.slice(50, 82)), jw: b64u(b.slice(82, 114)), jx: b64(b.slice(114, 146)), jk: b64(b.slice(146, 1330)), s: b64u(b.slice(1330, 1342)), at: rd32(b, 1342), n: cleanName(name) };
  }
  async function join(code, nm) {
    const v = readInvite(code); if (!v) throw new Error('приглашение повреждено');
    const id = 'f' + v.f; if (F()[id] && F()[id].keys[F()[id].ep]) return id;
    if (!S().enabled) await c.enable();
    const me = Object.assign(newMe(), { rs: b64(randomBytes(32)) }), name = cleanName(nm) || cleanName(S().name) || 'участник', q = qKeys(me).publicKey;
    const note = te.encode(JSON.stringify({ t: 'join', s: v.s, nm: name, pk: me.pk, x: me.x, k: me.k, q: qHash(q), rs: me.rs }));
    const s = S(); s.post = (s.post || []).concat({ w: v.jw, wire: b64(cat(Uint8Array.of(9), seal(JOIN_INFO, unb64(v.jx), unb64(v.jk), note, 4096 - 1 - 1132 - 16))) });
    F()[id] = { id, f: v.f, kind: v.t, pub: false, pq: 1, name: cleanName(v.n) || 'канал', about: '', me, owner: v.op, oq: v.oq, qk: { [me.pk]: b64(q) }, ep: 0, keys: {}, after: v.at, unread: 0, wait: now(), roster: null, nm: name, box: { w: v.jw, x: v.jx, k: v.jk } };
    persist(); emit('change');
    return id;
  }
  const b64Len = (x, n) => { try { return typeof x === 'string' && unb64(x).length === n; } catch { return false; } };
  const wrapOk = m => isKey(m.x) && b64Len(m.k, 1184) && keysWork(unb64(m.x), unb64(m.k));
  function onJoin(f, wire) {
    if (wire[0] !== 9 || !f.o || !f.pq) return;
    const bk = boxKeys(f.jb), p = open(JOIN_INFO, bk.xk, bk.kk, wire.slice(1), true); if (!p) return;
    let m; try { m = parse(td.decode(p)); } catch { return; }
    if (m && m.t === 'rk') return onWrapKey(f, m);
    if (!m || m.t !== 'join' || typeof m.s !== 'string') return;
    const inv = inviteFor(f, m.s);
    if (!inv && m.s.length <= 32 && f.roster && Object.values(f.roster).some(x => x.role === 'admin' && (x.perms || []).includes('inv'))) {
      const h = invHash(m.s); f.jwait = (f.jwait || []).filter(x => now() - x.ts < JOIN_TTL && x.h !== h).concat({ h, d: b64(wire), ts: now() }).slice(-JOIN_WAIT);
    }
    if (!inv || inv.used || inv.exp < now()) return;
    if (!isKey(m.pk) || !isKey(m.rs) || !isQh(m.q) || !wrapOk(m)) return;
    if (f.roster[m.pk]) return;
    if (Object.keys(f.roster).length >= (f.kind === 'g' ? GROUP_LIMIT : CHANNEL_LIMIT)) return;
    inv.used = now();
    f.roster[m.pk] = { nm: cleanName(m.nm) || 'участник', role: 'member', perms: [], label: inv.label, ts: now(), q: m.q };
    f.mk = f.mk || {}; f.mk[m.pk] = { x: m.x, k: m.k, q: m.q, rs: m.rs };
    rotate(f); publishRoster(f);                               // новый ключ и список авторов с новичком, потом состав — уже новым ключом
    persist(); emit('feed', f.id);
  }
  function onWrapKey(f, m) {
    const cur = f.mk && f.mk[m.pk]; if (!cur || !f.roster || !f.roster[m.pk]) return;
    if (!wrapOk(m) || !b64Len(m.s, 64)) return;
    if (!Number.isFinite(m.ts) || m.ts <= (cur.ts || 0) || m.ts > now() + 6e5 || !cur.rs || typeof m.m !== 'string') return;
    // Ed25519 и MAC на общем секрете из записки «вступаю»: тот секрет ходил только внутри постквантовой запечатки
    const d = sha256(cat(RK_SIG, fbytes(f), unb64(m.x), unb64(m.k), te.encode(String(m.ts))));
    let ok = false; try { ok = ed25519.verify(unb64(m.s), d, unb64(m.pk)) && hex(hmac(sha256, unb64(cur.rs), cat(RK_MAC, d))) === hex(unb64(m.m)); } catch {}
    if (!ok) return;
    f.mk[m.pk] = Object.assign({}, cur, { x: m.x, k: m.k, ts: m.ts }); persist();
  }

  // ---------- публичные каналы: найти и подписаться ----------
  // Карточку канала пишет чужой человек, а отдаёт сервер: берём только известные поля нужного вида
  function readCard(text) {
    let x; try { x = parse(text); } catch { return null; }
    const s = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
    if (!x || x.v !== 1 || typeof x.f !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(x.f) || !b64Len(x.op, 32) || !b64Len(x.k, 32) || !Number.isInteger(x.ep) || x.ep < 0) return null;
    return { v: 1, f: x.f, n: s(x.n, 40), a: s(x.a, 300), t: s(x.t, 24), op: x.op, q: s(x.q, 4000), ep: x.ep, k: x.k };
  }
  async function find(q) {
    const r = await c.laneNet(c.once()).dir('find', { q }); if (r.status !== 200) throw new c.NetError('сервер: ' + r.status);
    return (Array.isArray(r.d.c) ? r.d.c : []).map(readCard).filter(Boolean);
  }
  async function byTag(tag) {
    const r = await c.laneNet(c.once()).dir('get', { t: tag }); if (r.status !== 200 || !r.d.c) return null;
    return readCard(r.d.c);
  }
  // отпечаток ключей владельца едет в ссылке на канал: по нему видно, если сервер подсунул под тегом другой канал
  const pinOf = (op, q) => c.pinOf('runa-chan-pin-v1', cat(unb64(op), unb64(q)));
  const pin = id => { const f = F()[id]; return f && f.pub && f.qk && f.qk[f.owner] ? pinOf(f.owner, f.qk[f.owner]) : ''; };
  const cardPin = cd => { try { return pinOf(cd.op, cd.q); } catch { return ''; } };
  function subscribe(cd) {
    const id = 'f' + cd.f; if (F()[id]) return id;
    let q = null; try { q = typeof cd.q === 'string' && unb64(cd.q).length === PQK ? cd.q : null; } catch {}
    if (!q) throw new Error('канал старой версии: подписаться на него нельзя');
    const oq = qHash(unb64(q));
    F()[id] = { id, f: cd.f, kind: 'c', pub: true, pq: 1, name: cleanName(cd.n) || 'канал', about: String(cd.a || '').slice(0, 300), tag: cd.t || '', me: newMe(), owner: cd.op, oq, qk: { [cd.op]: q }, ep: cd.ep | 0, keys: { [cd.ep | 0]: cd.k }, after: 0, unread: 0, roster: { [cd.op]: { nm: 'канал', role: 'owner', perms: PERMS.slice(), q: oq } } };
    persist(); emit('change');
    return id;
  }

  // ---------- посты ----------
  function mayPost(id) {
    const f = F()[id]; if (!f) throw new Error('нет такого канала');
    if (!f.pq) throw new Error(OLD);
    if (f.kind === 'c' && !can(f, f.me.pk, 'post')) throw new Error('публиковать могут только админы');
    if (f.kind === 'g' && !(f.roster && f.roster[f.me.pk])) throw new Error('ты ещё не в группе');
    return f;
  }
  const files = createFeedFiles(c, { mayPost, post: (f, body) => postBody(f, body) });
  function send(id, body) {
    const f = mayPost(id), mid = rid(), ts = now(), item = Object.assign({ id: mid, me: true, ts, st: 'sent', from: f.me.pk }, body.x !== undefined ? { x: body.x } : { n: body.n }, body.q ? { q: { id: body.q.id } } : {});
    postBody(f, Object.assign({ t: 'p', id: mid, ts }, body.x !== undefined ? { x: body.x } : { n: body.n }, body.q ? { q: { id: body.q.id } } : {}));
    addHist(f.id, item); persist(); emit('message', f.id);
    return mid;
  }
  function edit(id, mid, x) {
    const f = F()[id], h = histOf(id), it = h.find(y => y.id === mid && !y.sys); if (!f || !it || !textOk(x)) return;
    if (it.from !== f.me.pk && !can(f, f.me.pk, 'edit')) throw new Error('нет права править чужое');
    if (it.up) files.caption(it.f.i, x); else postBody(f, { t: 'e', id: mid, by: it.from, x });
    it.x = x; it.ed = 1; saveHist(id); persist(); emit('message', id);
  }
  function remove(id, mid) {
    const f = F()[id], h = histOf(id), i = h.findIndex(y => y.id === mid && !y.sys); if (!f || i < 0) return;
    const it = h[i];
    if (it.from !== f.me.pk && !can(f, f.me.pk, 'del')) throw new Error('нет права удалять чужое');
    if (!it.up && !(it.f && (it.f.nofit || it.f.deny))) postBody(f, { t: 'd', id: mid, by: it.from });   // недогруженный файл в группе ещё никто не видел
    h.splice(i, 1); files.unpublish(it); c.dropFile(it); saveHist(id); persist(); emit('message', id);
  }
  function react(id, mid, e, on) {
    const f = F()[id]; if (!f || f.kind !== 'g') return;
    const it = histOf(id).find(y => y.id === mid && !y.sys); if (!it) return;
    if (it.up) throw new Error('файл ещё уходит');
    c.setRx(it, e, 'me', on); postBody(f, { t: 'rx', id: mid, e, on: on ? 1 : 0 }); saveHist(id); persist(); emit('message', id);
  }
  function apply(f, a, body) {
    const h = histOf(f.id), byMe = a === f.me.pk;
    if (body.t === 'm') return applyRoster(f, a, body);
    if (f.kind === 'c' && body.t !== 'rx' && !can(f, a, 'post') && a !== f.owner) return;
    if (f.kind === 'g' && !(f.roster && f.roster[a])) return;   // не участник — не слушаем
    if (body.t === 'p' && typeof body.id === 'string' && body.id.length <= 32 && (body.x !== undefined ? textOk(body.x) : stickerOk(body.n))) {
      if (byMe || h.some(y => y.id === body.id && y.from === a)) return;
      const file = body.f ? files.read(body) : null, text = file ? (body.c !== undefined && textOk(body.c) ? { f: file, x: body.c } : { f: file }) : body.x !== undefined ? { x: body.x } : { n: body.n };
      const it = Object.assign({ id: body.id, ts: Number.isFinite(body.ts) && body.ts > 0 ? Math.min(body.ts, now()) : now(), from: a }, text, body.q && typeof body.q.id === 'string' ? { q: { id: body.q.id } } : {});
      if (addHist(f.id, it)) {
        if (file) files.arrived(f, it);
        f.unread = (f.unread || 0) + 1;
        emit('message', f.id);
      }
    } else if (body.t === 'e' && textOk(body.x)) {
      const it = h.find(y => y.id === body.id && y.from === body.by); if (!it || (it.from !== a && !can(f, a, 'edit'))) return;
      it.x = body.x; it.ed = 1; saveHist(f.id); emit('message', f.id);
    } else if (body.t === 'd') {
      const i = h.findIndex(y => y.id === body.id && y.from === body.by); if (i < 0 || (h[i].from !== a && !can(f, a, 'del'))) return;
      const [it] = h.splice(i, 1); files.unpublish(it); c.dropFile(it); saveHist(f.id); emit('message', f.id);
    } else if (body.t === 'rx' && f.kind === 'g' && c.reactOk(body)) {
      const it = h.find(y => y.id === body.id && !y.sys); if (it) { c.setRx(it, body.e, a.slice(0, 16), !!body.on); saveHist(f.id); emit('message', f.id); }
    } else if (body.t === 'lv' && f.kind === 'g' && a !== f.owner) {
      const nm = (f.roster && f.roster[a] && f.roster[a].nm) || 'участник';
      if (f.roster) delete f.roster[a];
      if (f.mk) delete f.mk[a];
      if (!h.some(y => y.sys === 'out' && y.who === a)) addHist(f.id, { id: rid(), sys: 'out', who: a, nm, ts: now() });
      if (f.o) { rotate(f); publishRoster(f); }
      emit('message', f.id);
    }
  }
  function onPacket(f, pkt, raw) {
    if (pkt[0] === K_POST) {                                      // старый формат: только в лентах выпуска 32, и только читаем
      if (f.pq) return;
      const r = openPost(f, pkt); if (r && r.need) return pend(f, raw || b64(pkt), r.need);
      if (r) deliver(f, r);
      return;
    }
    if (!f.pq && pkt[0] !== K_KEYS) return;
    if (pkt[0] === K_Q) { const r = openQ(f, pkt); if (r && r.need) pend(f, raw || b64(pkt), r.need); return; }
    if (pkt[0] === K_KEYS) {
      const k = openKeys(f, pkt); if (!k || !k.d) return;
      if (k.signer !== f.owner) return;                          // ключи раздаёт только владелец (его ключ — в приглашении)
      const d = k.d;
      if (k.nx) promoteWrap(f);
      if (!f.keys[k.ep] && !(f.eps && f.eps[k.ep] && f.eps[k.ep].man)) f.keys[k.ep] = d.k;
      if (k.ep > (f.ep || 0)) f.ep = k.ep;
      if (d.w) f.w = d.w;
      if (d.ak) f.ak = d.ak;
      if (f.wait) { delete f.wait; emit('joined-feed', f.id); }
      f.again = 1; prune(f); offerWrap(f);
      return;
    }
    if (pkt[0] === K_MSG) {
      const r = openMsg(f, pkt);
      if (r && r.need) return pend(f, raw || b64(pkt), r.need);
      if (!r || r.own) return;
      if (f.o) f.cnt = (f.cnt || 0) + 1;
      return deliver(f, r);
    }
    if (pkt[0] !== K_POST2) return;
    const r = openPost2(f, pkt);
    if (r && r.need) return pend(f, raw || b64(pkt), r.need);
    if (!r) return;
    if (r.body.t === 'fp') { const whole = onPart(f, 'e' + r.a, r.body); if (!whole) return; r.body = whole; }
    if (r.body.t !== 'em') return;                                // под ключом эпохи пишется только список авторов
    deliver(f, r);
  }
  function deliver(f, r) {
    if (r.body.t === 'fp') { const whole = onPart(f, r.a, r.body); if (!whole) return; r.body = whole; }
    if (r.body.t === 'em') {
      if (!f.pq || r.a !== f.owner || !Array.isArray(r.body.s) || r.body.s.length > CHANNEL_LIMIT) return;
      const list = r.body.s.filter(pk => typeof pk === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(pk));
      if (!(f.eps && f.eps[r.ep] && f.eps[r.ep].man)) settle(f, r.ep, list);
      return;
    }
    if (r.body.t === 'as') {                                      // ящик заявок заводит и объявляет только владелец
      const jb = !f.o && f.ak && r.a === f.owner ? (openAk(f, r.body.z) || {}).jb : null;
      if (jb && isTok(jb.r) && isTok(jb.w) && isKey(jb.xs) && b64Len(jb.ks, 64)) f.jb = { r: jb.r, w: jb.w, xs: jb.xs, ks: jb.ks };
      return;
    }
    if (r.body.t === 'iv') return onAdminInvite(f, r.a, r.body);
    if (!f.roster && r.body.t !== 'm' && f.kind === 'g') return;
    apply(f, r.a, r.body);
  }

  // ---------- такт: раз в несколько тактов — одно чтение пачкой из шести лент (настоящие и пустышки) ----------
  async function readLane(f) { const at = f.after || 0; try { const r = (await fnet(f).feedRead([[f.f, at]]))[0]; if (!laneDone.some(x => x[0] === f)) laneDone.push([f, at, r]); } catch {} }
  const pending = () => laneDone.length > 0, keys = () => Object.values(F()).flatMap(f => ['feed:' + f.f, ...(f.jb ? ['box:' + f.jb.r] : [])]).concat(files.keys());
  async function tick() {
    const list = Object.values(F());
    if (c.lanesOn) files.loops();
    if (c.lanesOn && !list.length) return [];                 // на сайте чтение уходит и без групп: иначе по нему видно, у кого они есть
    if (c.lanesOn) for (const f of list) c.laneLoop('feed:' + f.f, () => F()[f.id] === f, () => readLane(f));
    if (c.lanesOn ? !laneDone.length : ++tickN % READ_EVERY !== 0) return [];
    for (const f of list) if (f.hist !== undefined || f.reread !== undefined) {   // режима «вся история» больше нет: старые ключи эпох стираем
      delete f.hist; delete f.reread;
      if (!f.pub) for (const e of Object.keys(f.keys || {})) if (f.eps && f.eps[e] && f.eps[e].man) delete f.keys[e];
      prune(f);
    }
    let got; const tasks = [];                                 // got: [лента, ответы по порядку]
    if (c.lanesOn) {                                          // дорожки Tor: каждая лента — отдельным запросом, своей дорожкой и по своим часам
      got = laneDone.splice(0).filter(([f, at]) => F()[f.id] === f && (f.after || 0) === at).map(([f, , r]) => [f, [r]]);
    } else {
      if (files.chores() && (choreTurn = !choreTurn)) { await files.chore(); persist(); return []; }
      const order = list.slice().sort((a, b) => (a.readAt || 0) - (b.readAt || 0)), jobs = files.jobs().slice(0, FEED_SLOTS), ask = [];
      const add = (to, id, at) => ask.push({ to, id, at });
      const some = order.slice(0, FEED_SLOTS - (order.length ? Math.min(jobs.length, FEED_SLOTS - 1) : FEED_SLOTS));
      for (const f of some) add(f, f.f, f.after || 0);
      let free = FEED_SLOTS - some.length;                    // свободные места — файлам, а нет файлов — той группе, где накопилось
      if (jobs.length) { const n = jobs.map((_, i) => Math.floor(free / jobs.length) + (i < free % jobs.length ? 1 : 0)); jobs.forEach((j, i) => { if (n[i]) { tasks.push(j); for (const at of j.at(n[i])) add(j, j.f, at); } }); }
      else for (const f of some) for (let k = 1; f.much && free > 0; k++, free--) add(f, f.f, (f.after || 0) + 2 * k);
      while (ask.length < FEED_SLOTS) add(null, b64u(randomBytes(16)), 0);
      const mixed = ask.slice(); for (let i = mixed.length - 1; i > 0; i--) { const j = randomBytes(1)[0] % (i + 1); [mixed[i], mixed[j]] = [mixed[j], mixed[i]]; }
      const res = await net.feedRead(mixed.map(x => [x.id, x.at])), of = to => ask.filter(x => x.to === to).map(x => res[mixed.indexOf(x)]);
      for (const j of tasks) await j.take(of(j));
      got = some.filter(f => F()[f.id] === f).map(f => [f, of(f)]);
    }
    const changed = new Set();
    got.forEach(([f, rs]) => { const from = f.after || 0; rs.every((r, k) => {
      if (!r || (f.after || 0) < from + 2 * k) return false;  // ответа нет или он неполный: дальше не идём, иначе пропустим сообщения
      f.readAt = now();
      if (r.gone && f.after) { f.gone = 1; changed.add(f.id); return false; }
      if (r.trim && f.o) f.trim = 1;
      for (const [seq, d] of r.p || []) { if (seq <= f.after) continue; try { onPacket(f, unb64(d), d); flushPend(f); } catch {} f.after = seq; changed.add(f.id); }
      if (r.more) { f.readAt = 0; f.much = 1; }
      else { delete f.much; f.fresh = now(); if (f.outq) flushOut(f); }
      return true;
    }); });
    // плановая смена ключа: раз в сутки и каждые 100 сообщений. У публичного канала ключ открыт — менять незачем
    for (const f of list) if (f.o && f.w && f.pq && !(f.kind === 'c' && f.pub) && f.ep && (ripe(f, 'rot', ROT_AGE) || (f.cnt || 0) >= ROT_MSGS)) { try { rotate(f); } catch {} changed.add(f.id); }
    for (const f of list) if (f.o && ripe(f, 'keep', KEEP_EVERY)) { f.keep = now(); fnet(f).feedKeep({ f: f.f, o: f.o }).catch(() => {}); }
    if (changed.size || tasks.length) persist();
    return [...changed];
  }
  // На дорожках суточные дела каждой ленты начинаются в свой случайный момент: сделанные разом, они показали бы почте, что ленты одного хозяина
  // Момент записан в самой ленте: иначе при коротких заходах он выбирался бы заново и не наступал. Пропущенный, пока руна была закрыта, — чуть позже входа.
  const begun = now(), rand = () => randomBytes(2).reduce((a, x) => a * 256 + x, 0) / 65536;
  function ripe(f, what, every) {
    const due = f.due && typeof f.due === 'object' ? f.due : (f.due = {}), late = now() - (f[what] || 0) - every;
    if (late <= 0) { delete due[what]; return false; }
    if (!c.lanesOn) return true;
    if (!(due[what] > 0)) { due[what] = now() + SPREAD * rand(); persist(); }
    else if (due[what] < begun) due[what] = now() + SOON * rand();
    if (now() < due[what]) return false;
    delete due[what]; return true;
  }
  // ящики «вступаю» — опрашиваются вместе с остальными очередями
  const boxes = () => Object.values(F()).filter(f => f.jb && f.o).map(f => ({ r: f.jb.r, box: f }));

  // «стереть всё»: из групп выходим сразу (пакет уходит мимо ритма вместе с остальными просьбами стереть),
  // свои ленты, теги и ящики снимаем с сервера
  function wipePackets() {
    const out = [];
    for (const f of Object.values(F())) {
      if (f.o || f.kind !== 'g' || !f.w || !f.roster || !f.roster[f.me.pk]) continue;
      try { for (const pkt of packets(f, { t: 'lv' })) out.push([f.w, pkt, f.id]); } catch {}
    }
    return out;
  }
  async function wipeOwned() {
    await Promise.allSettled(Object.values(F()).filter(f => f.o).flatMap(f => [
      fnet(f).feedDel({ f: f.f, o: f.o }), f.tag ? fnet(f).dir('del', { t: f.tag, o: f.o }) : null, f.jb ? c.delBox(f.jb.r) : null].filter(Boolean)).concat(files.wipe()));
  }
  // Состояние поднято из копии: цепочка автора в ней старая, и её ключи уже были потрачены. Прокручиваем её вперёд (за эпоху
  // сообщений не больше сотни, читатели терпят пропуск до MAX_SKIP), владелец ещё и сразу меняет ключ эпохи.
  const RESTORE_STEP = 200;
  function onRestore() {
    for (const f of Object.values(F())) {
      if (!f.pq) continue;
      for (const e of Object.values(f.eps || {})) { const ch = e.ch && e.ch[f.me.pk]; if (!ch) continue; let ck = unb64(ch.ck); for (let i = 0; i < RESTORE_STEP; i++) ck = step(ck)[1]; ch.ck = b64(ck); ch.n += RESTORE_STEP; }
      delete f.qs; f.fresh = 0;
      if (f.o && f.w && !(f.kind === 'c' && f.pub) && f.ep) { try { rotate(f); publishRoster(f); } catch {} }
    }
  }
  const owned = () => Object.values(F()).some(f => f.o) || files.holds();
  const keyOfW = w => { const f = Object.values(F()).find(x => x.w === w); return f ? 'feed:' + f.f : null; };
  async function leave(id) {
    const f = F()[id]; if (!f) return;
    if (f.o) { try { await fnet(f).feedDel({ f: f.f, o: f.o }); } catch {} if (f.tag) { try { await fnet(f).dir('del', { t: f.tag, o: f.o }); } catch {} } }
    else if (f.kind === 'g' && f.w && f.roster && f.roster[f.me.pk]) { try { postBody(f, { t: 'lv' }); } catch {} }
    if (f.jb && f.o) c.delBox(f.jb.r).catch(() => {});
    files.left(id, !!f.o); delete F()[id]; c.dropHist(id); persist(); emit('change');
  }
  function setRole(id, pk, role, perms) {
    const f = F()[id]; if (!f || !f.roster[pk] || pk === f.owner) return;
    if (!f.o) throw new Error('назначать админов может владелец');
    const was = f.roster[pk].role;
    f.roster[pk].role = role === 'admin' ? 'admin' : 'member'; f.roster[pk].perms = role === 'admin' ? (perms || ['post', 'del', 'pin', 'inv']).filter(p => PERMS.includes(p)) : [];
    publishRoster(f);
    if ((role === 'admin') !== (was === 'admin')) rotate(f);     // авторы сменились: новый ключ и новый список авторов
    if (role === 'admin' && was !== 'admin') publishBox(f);
    persist(); emit('change');
  }
  function update(id, o) {
    const f = F()[id]; if (!f) return;
    if (!f.o && !can(f, f.me.pk, 'info')) throw new Error('менять профиль канала может владелец или админ с этим правом');
    if (o.name !== undefined) { const n = cleanName(o.name); if (!n) throw new Error('нужно название'); f.name = n; }
    if (o.about !== undefined) f.about = String(o.about).slice(0, 300);
    if (o.listed !== undefined) f.listed = !!o.listed;
    if (o.ava !== undefined) { if (o.ava !== null && !avaOk(o.ava)) throw new Error('эта картинка не подходит'); if (o.ava) f.ava = normAva(o.ava); else delete f.ava; }
    publishRoster(f); persist(); emit('change');
  }
  const info = id => { const f = F()[id]; if (!f) return null; return { id: f.id, kind: f.kind, pub: !!f.pub, name: f.name, about: f.about, ava: f.ava || null, tag: f.tag, listed: f.listed !== false, review: !!f.review, old: !f.pq, owner: !!f.o, admin: !!f.w && (f.kind === 'g' ? can(f, f.me.pk, 'ban') : can(f, f.me.pk, 'post')), canPost: !!f.pq && (f.kind === 'g' ? !!(f.roster && f.roster[f.me.pk] && f.w) : can(f, f.me.pk, 'post')), wait: !!f.wait, gone: !!f.gone, trim: !!f.trim, me: f.me.pk, roster: f.roster ? Object.entries(f.roster).map(([pk, r]) => Object.assign({ pk }, r)) : null, can: p => can(f, f.me.pk, p), ep: f.ep, invites: f.invites ? Object.values(f.invites) : [] }; };
  const list = () => Object.values(F()).map(f => { const h = histOf(f.id), last = h[h.length - 1]; return { kind: f.kind === 'g' ? 'fg' : 'fc', id: f.id, name: f.name, ava: f.ava || null, last, unread: f.unread || 0, ts: last ? last.ts : (f.wait || 0), wait: !!f.wait, pub: !!f.pub, count: f.roster ? Object.keys(f.roster).length : 0 }; });
  const markRead = id => { const f = F()[id]; if (f) f.unread = 0; };
  const nameOf = (id, pk) => { const f = F()[id]; return (f && f.roster && f.roster[pk] && f.roster[pk].nm) || (f && f.kind === 'c' ? f.name : 'участник'); };

  // админ публичного канала — человек из контактов: владелец сам заводит ему ключи для этой ленты и отдаёт их внутри
  // личного чата (постквантовый рэтчет). Сервер и подписчики не знают, кто это.
  function grantAdmin(id, perms) {
    const f = F()[id]; if (!f || !f.o) throw new Error('назначать админов публичного канала может только владелец');
    if (!f.pq) throw new Error(OLD);
    const me = Object.assign(newMe(), { rs: b64(randomBytes(32)) }), q = qKeys(me).publicKey;
    f.roster[me.pk] = { nm: 'админ', role: 'admin', perms: (perms || ['post', 'edit', 'del', 'pin']).filter(p => PERMS.includes(p)), ts: now(), q: qHash(q) };
    f.mk = f.mk || {}; f.mk[me.pk] = { x: me.x, k: me.k, q: qHash(q), rs: me.rs };
    f.qk[me.pk] = b64(q);
    publishRoster(f); persist(); emit('change');
    return { f: f.f, kind: f.kind, pub: !!f.pub, name: f.name, about: f.about, ava: f.ava || null, tag: f.tag, op: f.owner, oq: f.oq, qk: f.qk, ep: f.ep, keys: f.keys, w: f.w, ak: f.ak, jb: f.jb || null, me, rev: f.rev || 0, roster: f.roster };
  }
  // «Ты админ» приходит от человека из контактов и ничем не подписано, поэтому ему нельзя верить на слово: свой канал, группу и
  // чужого владельца оно не заменит. У канала, на который ты уже подписан, меняются только твои ключи и адрес записи.
  const GRANT_EACH = 5;                                       // каналов, которые один контакт может добавить сам, пока ты их не убрал
  function onGrant(d, from) {
    if (!d || typeof d !== 'object' || typeof d.f !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(d.f) || d.kind !== 'c' || !d.pub || !isTok(d.w)) return null;
    if (!isKey(d.op) || !isQh(d.oq) || !d.me || typeof d.me !== 'object' || !d.keys || typeof d.keys !== 'object' || !d.qk || typeof d.qk !== 'object') return null;
    const m = d.me, id = 'f' + d.f, old = own(F(), id) ? F()[id] : null;
    if (![m.sk, m.pk, m.qd, m.rs, m.xk].every(isKey) || !wrapOk(m) || !b64Len(m.kk, 2400) || b64(ed25519.getPublicKey(unb64(m.sk))) !== m.pk) return null;
    if (old && (old.o || old.kind !== 'c' || !old.pub || old.owner !== d.op || old.oq !== d.oq || (old.w && can(old, old.me.pk, 'post')))) return null;
    const q = d.qk[d.op]; if (!b64Len(q, PQK) || qHash(unb64(q)) !== d.oq) return null;
    const me = { sk: m.sk, pk: m.pk, qd: m.qd, rs: m.rs, xk: m.xk, x: m.x, kk: m.kk, k: m.k }, mq = qKeys(me).publicKey, r = d.roster && typeof d.roster === 'object' && own(d.roster, m.pk) ? d.roster[m.pk] : null;
    const mine = { nm: 'админ', role: 'admin', perms: r && Array.isArray(r.perms) ? r.perms.filter(p => PERMS.includes(p)) : ['post'], q: qHash(mq) };
    if (old) Object.assign(old, { me, w: d.w, ak: isKey(d.ak) ? d.ak : undefined, qk: Object.assign({}, old.qk, { [m.pk]: b64(mq) }), roster: Object.assign({}, old.roster, { [m.pk]: mine }) });
    else {
      if (Object.values(F()).filter(x => x.by === from).length >= GRANT_EACH) return null;
      const keys = Object.fromEntries(Object.entries(d.keys).filter(([e, k]) => /^\d{1,9}$/.test(e) && isKey(k)).slice(-EP_MAX));
      F()[id] = { id, f: d.f, by: from, kind: 'c', pub: true, pq: 1, name: cleanName(d.name) || 'канал', about: typeof d.about === 'string' ? d.about.slice(0, 300) : '', ava: normAva(d.ava) || undefined, tag: typeof d.tag === 'string' && TAG_RE.test(d.tag) ? d.tag : '', me, owner: d.op, oq: d.oq, qk: { [d.op]: q, [m.pk]: b64(mq) },
        ep: d.ep | 0, keys, w: d.w, ak: isKey(d.ak) ? d.ak : undefined, jb: null, rev: 0, after: 0, unread: 0, rot: now(), cnt: 0, invites: {},
        roster: { [d.op]: { nm: 'владелец', role: 'owner', perms: PERMS.slice(), q: d.oq }, [m.pk]: mine } };
    }
    persist(); emit('change');
    return id;
  }
  // байт в секунду при скачивании: на сайте — места файлов в каждом чтении, на дорожках — полный запрос раз в пару секунд и дорога через Tor
  const fileSpeed = slotMs => (c.lanesOn ? (LANE_SLOTS * 2 * c.FILE_CHUNK) / 4 : ((FEED_SLOTS - 1) * 2 * c.FILE_CHUNK) / (READ_EVERY * slotMs / 1000));
  return { wipePackets, files, fileSpeed, sendFile: files.send, fetchFile: files.fetchFile, stopFile: files.stopFile, missingFile: files.missing, wipeOwned, pending, keys, onRestore, owned, keyOfW, create, setTag, invite, grantAdmin, onGrant, readInvite, join, onJoin, boxes, find, byTag, subscribe, pin, cardPin, send, edit, remove, react, tick, leave, setRole, removeMember, update, info, list, markRead, nameOf, rotate: id => rotate(F()[id]), card: id => card(F()[id]),
    probePost: (id, body) => postBody(F()[id], body),
    probe: (id, d) => { const f = F()[id], pkt = unb64(d); return pkt[0] === K_MSG ? openMsg(f, pkt) : pkt[0] === K_Q ? openQ(f, pkt) : pkt[0] === K_POST2 ? openPost2(f, pkt) : openPost(f, pkt); } };
}
