// Дорожки Tor глазами почты: можно ли по соединениям и времени запросов понять, какие очереди принадлежат одному человеку.
// Настоящее ядро чатов, почта — заглушка с теми же ответами, часы виртуальные: полчаса жизни десяти человек идут около минуты.
import { core, prims, Session, hsTag, scrypt, ok, section, client, add, finish } from './lib_chat.mjs';
const { createChat, createLaneNet, memBlobs } = core, LANES = 32, PEOPLE = 10, CHATS = 25, rnd = Math.random;

const realTimeout = setTimeout;
let T = 1.8e12, seq = 0; const heap = [];
const before = (a, b) => a.t < b.t || (a.t === b.t && a.s < b.s);
const push = x => { heap.push(x); for (let i = heap.length - 1; i;) { const p = (i - 1) >> 1; if (!before(x, heap[p])) break; [heap[i], heap[p]] = [heap[p], heap[i]]; i = p; } };
const pop = () => { const top = heap[0], x = heap.pop(); if (heap.length) { heap[0] = x; for (let i = 0;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && before(heap[c + 1], heap[c])) c++; if (!before(heap[c], heap[i])) break; [heap[i], heap[c]] = [heap[c], heap[i]]; i = c; } } return top; };
const immediate = setImmediate, settle = () => new Promise(r => immediate(r));
globalThis.setTimeout = (f, ms = 0) => { const x = { t: T + Math.max(0, +ms || 0), s: seq++, f }; push(x); return x; };
globalThis.clearTimeout = x => { if (x) x.f = null; };
Date.now = () => Math.floor(T);
const vsleep = ms => new Promise(r => setTimeout(r, ms));
const step = async () => { const x = pop(); T = Math.max(T, x.t); if (x.f) { x.f(); await settle(); } };
const runFor = async ms => { const end = T + ms; await settle(); while (heap.length && heap[0].t <= end) await step(); T = end; };
const wait = async p => { let done = false, bad = null, v; p.then(x => { v = x; done = true; }, e => { bad = e; done = true; }); await settle(); while (!done) await step(); if (bad) throw bad; return v; };

const byR = new Map(), byW = new Map(), log = [], tok = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url'), text = new TextDecoder();
let mid = 0;
const answer = (status, o) => ({ status, ok: status < 300, json: async () => o, arrayBuffer: async () => new ArrayBuffer(0) });
function mail(conn, u, o) {
  const op = u.replace(/^.*\/q/, ''), rec = { t: T, c: conn, op, r: [] }; log.push(rec);
  if (op === '/new') { const q = { r: tok(), w: tok(), m: [] }; byR.set(q.r, q); byW.set(q.w, q); rec.r = [q.r]; return answer(201, { r: q.r, w: q.w }); }
  if (op === '/sendb') {
    const s = [];
    for (let i = 0; i < o.body.length; i += 4139) { const q = byW.get(text.decode(o.body.subarray(i, i + 43))); if (q && q.m.length < 1024) q.m.push({ id: (mid++).toString(16).padStart(12, '0'), d: o.body.slice(i + 43, i + 4139) }); s.push(q ? 201 : 404); }
    return answer(200, { s });
  }
  if (op === '/del') { rec.r = JSON.parse(o.body).r; for (const r of rec.r) { const q = byR.get(r); if (q) { byR.delete(r); byW.delete(q.w); } } return answer(200, { n: 1 }); }
  if (op === '/pollb') {
    const d = JSON.parse(o.body), m = [], gone = []; rec.r = d.r;
    for (const [r, ids] of d.a || []) { const q = byR.get(r); if (q) q.m = q.m.filter(x => !ids.includes(x.id)); }
    d.r.forEach((r, i) => { const q = byR.get(r); if (!q) return gone.push(i); for (const x of q.m) if (m.length < (d.n || 5)) m.push({ i, x }); });
    const head = new TextEncoder().encode(JSON.stringify({ m: m.map(y => ({ q: y.i, id: y.x.id, l: 4096 })), gone, more: false })), out = new Uint8Array(4 + head.length + 4096 * m.length);
    new DataView(out.buffer).setUint32(0, head.length); out.set(head, 4); m.forEach((y, k) => out.set(y.x.d, 4 + head.length + 4096 * k));
    return { status: 200, ok: true, json: async () => ({}), arrayBuffer: async () => out.buffer };
  }
  return answer(op === '/health' ? 200 : 404, {});
}
// у каждой цепочки Tor своя задержка
const lanesOf = who => { const base = Array.from({ length: LANES }, () => 300 + rnd() * 600); return createLaneNet(Array.from({ length: LANES }, (_, i) => ({ base: '/q', lane: i })), async (u, o) => {
  const l = +o.headers['X-Runa-Lane'], lag = () => vsleep(base[l] / 2 - Math.log(1 - rnd()) * 120); await lag(); const r = mail(who * LANES + l, u, o); await lag(); return r; }); };

const P = [];
for (let i = 0; i < PEOPLE; i++) {
  const c = client('ч' + i, '/q'), disk = {}; c.net = lanesOf(i);
  c.chat = createChat({ prims, Session, hsTag, identity: () => c.id, store: { load: (k, d) => disk[k] || d, save: () => true, remove: () => {} }, net: c.net, contacts: c.contacts, invLogN: 10, scrypt, blobs: memBlobs(), emit: () => {} });
  await wait(c.chat.enable()); P.push(c);
}
const pairs = new Set(); while (pairs.size < CHATS) { const a = Math.floor(rnd() * PEOPLE), b = Math.floor(rnd() * PEOPLE); if (a < b) pairs.add(a + '-' + b); }
for (const e of pairs) { const [a, b] = e.split('-').map(Number); add(P[a], P[b].name, P[b]); add(P[b], P[a].name, P[a]); await wait(P[a].chat.startChat(P[b].b)); }
for (const c of P) (async () => { await vsleep(rnd() * 5000); for (;;) { try { await c.chat.tick(); } catch {} await vsleep(1500 * (.75 + rnd() * .5)); } })();
await runFor(12 * 60e3);
const ready = P.flatMap(c => Object.values(c.chat.state.ch)).filter(h => h.st === 'ready').length;

section('1. по времени запросов дорожки одного человека не узнать');
ok('все чаты открылись по дорожкам', ready === CHATS * 2, ready + ' из ' + CHATS * 2);
// для каждой пары соединений: насколько разница времени их запросов отличается от случайной. Потом смотрим, чья пара самая похожая
function guess(ops, from) {
  const ev = new Map(); for (const e of log) if (e.t >= from && ops.includes(e.op)) { if (!ev.has(e.c)) ev.set(e.c, []); ev.get(e.c).push(e.t); }
  const cs = [...ev.keys()].filter(c => ev.get(c).length > 8), W = 4000, K = 20, best = new Map(); let same = 0, all = 0;
  for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
    const a = ev.get(cs[i]), b = ev.get(cs[j]), h = new Float64Array(K); let lo = 0, n = 0;
    for (const t of a) { while (lo < b.length && b[lo] < t - W) lo++; for (let k = lo; k < b.length && b[k] < t + W; k++) { h[Math.floor((b[k] - t + W) / (2 * W / K))]++; n++; } }
    const m = n / K; let s = 0; if (m) for (const x of h) s += (x - m) * (x - m) / m;
    const mine = Math.floor(cs[i] / LANES) === Math.floor(cs[j] / LANES); all++; if (mine) same++;
    for (const x of [cs[i], cs[j]]) if (!best.has(x) || best.get(x)[0] < s) best.set(x, [s, mine]);
  }
  return [[...best.values()].filter(x => x[1]).length / best.size, same / all, cs.length];
}
const T0 = T; await runFor(30 * 60e3);
for (const [name, ops] of [['опрос', ['/pollb']], ['отправка', ['/sendb']], ['всё вместе', ['/pollb', '/sendb', '/health']]]) {
  const [hit, chance, n] = guess(ops, T0);
  ok(name + ': угадать не лучше случайного', n > 40 && hit < chance + 0.2, `угадано ${(100 * hit).toFixed(0)}%, наугад ${(100 * chance).toFixed(0)}%, дорожек ${n}`);
}

section('2. смена адресов не сводит чаты на одном соединении');
for (const c of P) for (const h of Object.values(c.chat.state.ch)) h.rotWant = true;
const news = log.length; await runFor(90 * 60e3);
for (const c of P) for (const h of Object.values(c.chat.state.ch)) for (const o of h.rxOld || []) o.until = 0;
await runFor(10 * 60e3);
const late = log.slice(news), owner = new Map();
P.forEach((c, i) => { const S = c.chat.state; for (const [k, r] of [['вх', S.inbox.r], ['шум', S.noise.r], ...Object.values(S.ch).flatMap(h => [[h.peer, h.rx.r], [h.peer, h.rxb && h.rxb.r]])]) if (r) owner.set(r, i + k); });
const seen = new Map(); for (const e of log) for (const r of e.r) if (owner.has(r)) { if (!seen.has(e.c)) seen.set(e.c, new Set()); seen.get(e.c).add(owner.get(r)); }
ok('очереди менялись', late.filter(e => e.op === '/new').length >= CHATS * 2 && late.some(e => e.op === '/del'), `новых ${late.filter(e => e.op === '/new').length}, удалений ${late.filter(e => e.op === '/del').length}`);
const mixed = [...seen.values()].filter(s => s.size > 1).length;
ok('ни на одном соединении нет двух разных чатов', mixed === 0, mixed + ' из ' + seen.size);
globalThis.setTimeout = realTimeout;
await finish();
