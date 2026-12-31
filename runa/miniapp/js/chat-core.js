// runa: ядро постоянных чатов и групп. Без DOM: всё внешнее приходит через deps, поэтому тестируется в node.
// Протокол и границы: docs/08-mailbox-design.md. Сообщения — обычные рэтчет-блобы v5 внутри внешнего слоя очереди.
import { createFeeds, PERMS as FEED_PERMS, PERM_LABEL } from './feeds.js?v=84';
import { smallPic } from './media.js?v=84';
export const BUCKETS = [4096];   // один размер на всё: длинное сообщение режется на части, по трафику его не отличить
const LEGACY = [4096, 16384, 65536];   // только для перешифровки неотправленного, которое осталось от старой версии
export const GROUP_MAX = 8;
export const GROUP_MAX_BIG = 100;
export const RX_SET = ['❤️', '👍', '😂', '😮', '😢', '🔥'];
export const INVITE_DIGITS = 10;
const NONCE = 12, TAG = 16, X_PUB = 32, BUNDLE = 1216, FP_LEN = 8, KEM_CT = 1088;
const STATE_KEY = 'runa_chats_v1', HIST_PREFIX = 'runa_hist_v1:', HIST_MAX = 500, SKIP_KEEP = 300;
// Память браузера под переписку — около 5 млн знаков на всех. Один собеседник не должен занять её целиком: на чат не больше
// HIST_CHARS, лишнее уходит с начала. HIST_MIN — столько последних сообщений остаётся в чате при любой нехватке места.
export const HIST_CHARS = 1_000_000;
const HIST_MIN = 20;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const te = new TextEncoder(), td = new TextDecoder();
export const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); };
export const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64u = u => b64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4));
const hex = u => [...u].map(x => x.toString(16).padStart(2, '0')).join('');
const cat = (...a) => { let n = 0; for (const x of a) n += x.length; const o = new Uint8Array(n); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
// Случай, от которого зависит прикрытие (куда уйдёт шум, порядок записей, дорожка, задержка), — из криптографического источника:
// внутреннее состояние Math.random восстанавливается по нескольким выданным числам, и по нему шум отделили бы от настоящего.
const rnd = () => { const b = crypto.getRandomValues(new Uint32Array(2)); return (b[0] * 2097152 + (b[1] >>> 11)) / 9007199254740992; };
const ROTATE_MS = 3 * 864e5, OLD_QUEUE_MS = 8 * 864e5, NOISE_TO_PEER = 0.05;
const GID_RE = /^g[0-9a-f]{32}$/, MAX_PARKED = 16, MAX_LATER = 200, PARK_TTL = 7 * 864e5;
const FRAG_RE = /^[0-9a-f]{16}$/, FRAG_MAX = 32, FRAG_KEEP = 3, FRAG_BYTES = 120000, FRAG_TTL = 864e5;   // чужие части не забьют память
// секрет приглашения действует 15 минут, а не сутки: у сервера нет времени перебрать код. Опоздавший придёт обычным запросом.
const INV_SIZE = 2560, INV_LIVE = 600e3, INV_ACCEPT = 900e3, CODE_LEN = INVITE_DIGITS;
// Ритм один для всех: 6 пакетов по 4 КБ за такт туда и столько же обратно — настоящих, кусков файлов или шума.
// Выбора нет намеренно: любая настройка — примета, по которой человека можно отличить от остальных.
export const RATE = 5;
// Сколько пакетов уходит на сообщение или файл, округляется вверх «в корзину»: до 4 — как есть, дальше шаг в четверть
// степени двойки (лишнего не больше 25%). Сервер видит не точный размер, а только корзину.
export const padCount = n => { if (n <= 4) return n; const p = 2 ** (Math.floor(Math.log2(n - 1)) - 2); return Math.ceil(n / p) * p; };
// Файлы: свой ключ на каждый файл (он едет внутри рэтчета, в заголовке), куски — в отдельной «грузовой» очереди собеседника.
// Рэтчет кусками не двигается: потеря или повтор куска ничего не ломает, а текст не стоит в очереди за файлом.
export const FILE_MAX = 50 * 1024 * 1024;
export const FILE_CHUNK = 4032;                              // 4096 − внешний слой (32) − заголовок куска (13) − метка (16)
export const FILE_KINDS = ['photo', 'video', 'audio', 'file'];
const FILE_RE = /^[0-9a-f]{16}$/, FILE_PKT = 0xf1, RF_PER_PEER = 8, REPAIR_MS = 10 * 60e3, PART_DIGITS = 6;
// Живой разговор (v25). Свой шум сервер отсеивает: очередь шума пишет и читает один и тот же клиент. Поэтому, пока вы с
// собеседником оба в сети, между вами идёт постоянный поток: у разговора своя доля каждого такта, и сообщения, куски файлов
// и отчёты встают в неё вместо заполнителя. Сервер видит ровный поток в обе стороны и не знает, писали вы что-то или нет.
// Заполнитель лежит внутри внешнего слоя очереди: [0xf0][1][сколько у меня живых разговоров: 1, 2 или 3+][время, с]. Сервер его от
// сообщения не отличит, а собеседник отличит: он узнаёт, что ты в сети (только тот, с кем вы переписываетесь).
// Поток начинается со свежего пакета собеседника и гаснет через HOT_MS тишины. Ещё WARM_MS после этого раз в ~минуту
// уходит одиночный заполнитель: если собеседник снова в сети, поток оживёт сам, без нового сообщения.
const COVER_PKT = 0xf0, HOT_MS = 25e3, WARM_MS = 30 * 60e3, PING_MS = 60e3, SKEW_S = 40;
const POLL_MAX = 64;                                           // адресов в одном опросе
const FEED_BATCH = 6;                                          // столько лент в пачке у mailbox_server.py (FEED_SLOTS)
const THUMB_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/, MIME_RE = /^[a-z0-9.+-]{1,40}\/[a-z0-9.+-]{1,80}$/;
// Невидимые знаки и разворот текста: «gpj.exe» показался бы как «exe.jpg», а «анна» с пустышкой внутри — как настоящая «анна»
const HIDDEN = '\\u0000-\\u001f\\u007f\\u115f\\u1160\\u2800\\u3164\\uffa0\\p{Default_Ignorable_Code_Point}\\p{Cf}\\p{Zl}\\p{Zp}', HIDDEN_RE = new RegExp('[' + HIDDEN + ']', 'gu'), FNAME_RE = new RegExp('[' + HIDDEN + '/\\\\:*?"<>|]', 'gu');
export const cleanFileName = x => typeof x === 'string' ? x.replace(FNAME_RE, '_').replace(/^[.\s]+/, '').trim().slice(0, 120) : '';
const cleanName = x => typeof x === 'string' ? x.replace(HIDDEN_RE, '').replace(/\s+/g, ' ').trim().slice(0, 40) : '';
const isTok = t => typeof t === 'string' && TOKEN_RE.test(t);
const isKey = k => { try { return typeof k === 'string' && unb64(k).length === 32; } catch { return false; } };
// ровно одна запись на ключ: atob прощает пробелы, и тот же ключ другой строкой обошёл бы чёрный список
const isBundle = b => { try { const p = typeof b === 'string' ? unb64(b) : null; return !!p && p.length === BUNDLE && b64(p) === b; } catch { return false; } };
// JSON.parse читает любую вложенность, а JSON.stringify на глубокой падает: такое нельзя пускать в хранилище
export const shallow = (x, d = 10) => x === null || typeof x !== 'object' || (d > 0 && Object.values(x).every(v => shallow(v, d - 1)));

export class StorageFull extends Error { constructor(m) { super(m); this.name = 'StorageFull'; } }
export class NetError extends Error { constructor(m) { super(m); this.name = 'NetError'; } }
// хранилище файлов в памяти: для тестов и как запасное, если IndexedDB нет. Ключи: f:<id> — файл целиком, p:<id>:<номер> — куски
export function memBlobs() {
  const m = new Map(), pick = p => [...m.keys()].filter(k => k.startsWith(p)).sort();
  return {
    put: async (k, v) => { m.set(k, v.slice()); },
    get: async k => (m.has(k) ? m.get(k).slice() : null),
    del: async k => { m.delete(k); },
    delPrefix: async p => { for (const k of pick(p)) m.delete(k); },
    list: async p => pick(p).map(k => m.get(k).slice()),
    keys: async p => pick(p),
    _m: m,
  };
}

// ---------- код-приглашение: бандл + «R1» + токен записи входящей очереди ----------
export function encodeInvite(bundle, mailToken) {
  return b64(mailToken ? cat(bundle, Uint8Array.of(0x52, 0x31), unb64u(mailToken)) : bundle);
}
export function parseInvite(bytes) {
  if (bytes.length === BUNDLE) return { bundle: bytes, mail: null };
  if (bytes.length === BUNDLE + 34 && bytes[BUNDLE] === 0x52 && bytes[BUNDLE + 1] === 0x31) return { bundle: bytes.slice(0, BUNDLE), mail: b64u(bytes.slice(BUNDLE + 2)) };
  throw new Error('неверная длина кода (' + bytes.length + ' байт)');
}

// ---------- одноразовый код-приглашение: 10 цифр ----------
// Из кода медленной функцией выводятся адрес на сервере и ключ. Сервер видит только адрес и шум одного размера.
// С выпуска 28 это scrypt на 128 МБ памяти (до него — PBKDF2 в 600 000 шагов): чтобы подменить ключ внутри, серверу
// пришлось бы перебрать 10^10 кодов за 10 минут, а одна игровая видеокарта успеет проверить меньше 0,01% (на PBKDF2 — около
// 0,1%). Сверка отпечатков закрывает и этот остаток. Внутри приглашения нет имени: только открытые ключи и адрес; имя и
// аватар приходят уже по защищённому каналу. Так тот, кто всё же подберёт код, не узнает о человеке ничего личного.
// Запасного пути через старую функцию нет нарочно: он дал бы серверу дешёвый способ перебора. Поэтому код, созданный
// руной до выпуска 28, новая руна не примет, и наоборот.
export function newInviteCode(randomBytes) {
  for (;;) {                                                 // равномерно: 1 090 000 000 000 делится на 10^10
    const r = randomBytes(5), x = r[0] * 4294967296 + r[1] * 16777216 + r[2] * 65536 + r[3] * 256 + r[4];
    if (x < 1090000000000) return String(x % 10000000000).padStart(CODE_LEN, '0');
  }
}
// scrypt(pass, salt, logN, bytes) — из js/kdf.js (makeScrypt): чистый JS, работает и там, где нет crypto.subtle
export const INVITE_LOG_N = 17;
export async function inviteKeys(code, scrypt, logN = INVITE_LOG_N) {
  if (typeof scrypt !== 'function') throw new Error('нет scrypt: коды приглашения недоступны');
  const bits = await scrypt(te.encode('runa-inv-v2:' + code), te.encode('runa-invite-v2'), logN, 64);
  return { id: b64u(bits.slice(0, 32)), key: bits.slice(32) };
}

// ---------- сеть ----------
export function createNet(base, fetchImpl = (...a) => fetch(...a), opt = {}) {
  const call = async (path, opt) => {
    let r;
    try { r = await fetchImpl(base + path, Object.assign({ cache: 'no-store', credentials: 'omit' }, opt)); }
    catch (e) { throw new NetError('нет связи'); }
    return r;
  };
  const json = async (path, obj, ms) => {
    const ctl = ms ? new AbortController() : null, t = ms ? setTimeout(() => ctl.abort(), ms) : null;
    try {
      const r = await call(path, Object.assign({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) }, ctl ? { signal: ctl.signal } : {}));
      if (!r.ok) throw new NetError('сервер: ' + r.status);
      return await r.json();
    } catch (e) { throw e && e.name === 'AbortError' ? new NetError('сервер не ответил вовремя') : e; }
    finally { clearTimeout(t); }
  };
  let feedBatch = false;                                      // почта старая: ленты читаются только пачкой
  const pad4k = body => { body.p = ''; const len = JSON.stringify(body).length; body.p = 'x'.repeat(4096 - (len % 4096)); return body; };   // запрос кратен 4 КБ, как запись и опрос
  return {
    health: async () => { const r = await call('/health', {}); return r.ok; },
    newQueue: async () => { const r = await call('/new', { method: 'POST' }); if (!r.ok) throw new NetError('сервер: ' + r.status); return r.json(); },
    // keep: запрос доживёт, даже если вкладку сразу закроют («стереть всё»). Браузер держит так не больше 64 КБ
    send: async (w, bytes, keep) => {
      const r = await call('/send', Object.assign({ method: 'POST', headers: { 'X-Q-Token': w, 'Content-Type': 'application/octet-stream' }, body: bytes }, keep ? { keepalive: true } : {}));
      if (r.status === 404) return 'gone';
      if (r.status === 507) return 'full';
      if (!r.ok) throw new NetError('сервер: ' + r.status);
      return 'ok';
    },
    // пакетная запись: [токен 43 байта][пакет 4096] × n одним запросом. Сервер старый (нет /sendb) — по одному
    sendBatch: async function (items) {
      const U = 43 + BUCKETS[0], body = new Uint8Array(items.length * U);
      items.forEach(([w, b], i) => { body.set(te.encode(w), i * U); body.set(b, i * U + 43); });
      const r = await call('/sendb', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body });
      if (r.status === 404) { const out = []; for (const [w, b] of items) out.push(await this.send(w, b)); return out; }
      if (!r.ok) throw new NetError('сервер: ' + r.status);
      const j = await r.json();
      return items.map((_, i) => { const c = j.s && j.s[i]; return c === 201 ? 'ok' : c === 404 ? 'gone' : c === 507 ? 'full' : 'err'; });
    },
    // опрос: запрос кратен 4 КБ, ответ двоичный и всегда одного размера под n — [длина заголовка][заголовок JSON][пакеты подряд]
    poll: async function (tokens, acks = [], n = 0, np = false) {
      const body = pad4k(np ? { r: tokens, a: acks, n, np: true } : { r: tokens, a: acks, n });
      if (!this.oldPoll) {
        const r = await call('/pollb', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (r.status === 404) this.oldPoll = true;
        else {
          if (!r.ok) throw new NetError('сервер: ' + r.status);
          const b = new Uint8Array(await r.arrayBuffer());
          if (b.length < 4) throw new NetError('сервер: пустой ответ');
          const L = new DataView(b.buffer, b.byteOffset, 4).getUint32(0); let o = 4 + L;
          if (L > b.length - 4) throw new NetError('сервер: битый ответ');
          const head = JSON.parse(td.decode(b.subarray(4, 4 + L)));
          head.m = (head.m || []).map(x => { const d = b.slice(o, o + x.l); o += x.l; return { q: x.q, id: x.id, d }; });
          return head;
        }
      }
      return json('/poll', body);
    },
    ack: (r, ids) => json('/ack', { r, ids }),
    del: tokens => json('/del', { r: tokens }),
    quiet: (tokens, on) => json('/quiet', { r: tokens, on }),
    feedNew: async () => { const r = await call('/feed/new', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pad4k({})) }); if (r.status !== 201) throw new NetError('сервер: ' + r.status); return r.json(); },
    // По дорожкам Tor лента читается отдельным запросом. Почта до выпуска 72 принимала только пачку ровно из шести и на одну
    // отвечала 400: тогда дополняем пустышками до шести и запоминаем это до перезапуска.
    feedRead: async slots => {
      if (slots.length < FEED_BATCH && !feedBatch) {
        const r = await call('/feed/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pad4k({ s: slots })) });
        if (r.ok) return (await r.json()).r;
        if (r.status !== 400) throw new NetError('сервер: ' + r.status);
        feedBatch = true;
      }
      const full = slots.concat(Array.from({ length: Math.max(0, FEED_BATCH - slots.length) }, () => [b64u(crypto.getRandomValues(new Uint8Array(16))), 0]));
      return (await json('/feed/read', pad4k({ s: full }))).r.slice(0, slots.length);
    },
    feedKeep: async body => { const r = await call('/feed/keep', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pad4k(body)) }); if (!r.ok) throw new NetError('сервер: ' + r.status); },
    feedDel: async body => { const r = await call('/feed/del', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pad4k(body)) }); if (!r.ok) throw new NetError('сервер: ' + r.status); },
    dir: async (op, body) => { const r = await call('/dir/' + op, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pad4k(body)) }); let d = {}; try { d = await r.json(); } catch {} return { status: r.status, d }; },
    // теги: ответ всегда разбираем сами — 409/423 нужны интерфейсу
    tag: async (op, body) => { const r = await call('/tag/' + op, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pad4k(body)) }); let d = {}; try { d = await r.json(); } catch {} return { status: r.status, d }; },
    invPut: (id, d) => json('/inv/put', pad4k({ id, d })),
    // сервер не может долго держать ответ, выжидая время на подбор кода: через 20 с сдаёмся
    invTake: async id => (await json('/inv/take', pad4k({ id }), opt.slow ? 60000 : 20000)).d || null,
  };
}

// ---------- дорожки Tor (docs/18-plan-final.md) ----------
// Каждая группа очередей (чат, ящик, тег, канал, шум) ходит своей дорожкой: в приложении — свой SocksPort Tor
// (заголовок X-Runa-Lane), в Tor Browser — свой адрес .onion. Почта видит много несвязанных анонимов, а не одного человека.
// lanes: [{ base, lane? }]. Какая группа какой дорожкой ходит, решает laneOf в createChat; здесь случайная — только запасной путь.
export function createLaneNet(lanes, fetchImpl = (...a) => fetch(...a)) {
  const used = lanes.map(() => 0);
  const nets = lanes.map((l, i) => createNet(l.base, (u, o) => { used[i] = Date.now();
    return fetchImpl(u, l.lane === undefined ? o : Object.assign({}, o, { headers: Object.assign({}, o && o.headers, { 'X-Runa-Lane': String(l.lane) }) })); }, { slow: true }));
  const out = { lanes: nets.length, at: i => nets[((i % nets.length) + nets.length) % nets.length],
    // цепочка Tor к адресу .onion строится 5–15 с: простаивающие дорожки держим «тёплыми» коротким запросом
    // каждую в своё время (см. laneStart): разом они выдали бы, что все эти дорожки одного человека
    warm: async (i, idle) => { if (Date.now() - used[i] > idle) await nets[i].health().catch(() => {}); } };
  for (const k of Object.keys(nets[0])) if (typeof nets[0][k] === 'function') out[k] = (...a) => { const n = nets[Math.floor(rnd() * nets.length)]; return n[k].apply(n, a); };
  return out;
}

// ---------- сеть через ретранслятор-микс (docs/10-mix-design.md) ----------
// Руна говорит только с ретранслятором (другой сервер, другой хостер). Каждая запись запечатана открытым ключом ПОЧТЫ:
// ретранслятор видит твой адрес, но не видит, в чью очередь запись; он перемешивает записи всех людей и отдаёт почте пачкой,
// поэтому почта видит, куда легла запись, но не знает, от кого. Опрос и прочие запросы идут сквозь него запечатанными так же,
// ответ шифруется одноразовым ключом из запроса. Интерфейс тот же, что у createNet.
// mix: { url — адрес ретранслятора (…/r), mpk — открытый ключ почты X25519, kpk — её ключ ML-KEM-768 (base64, из подписанного
// выпуска; без него старый слой v1), prims — noble }
export function createMixNet(mix, fetchImpl = (...a) => fetch(...a)) {
  const { x25519, ml_kem768, chacha20poly1305, hkdf, hmac, sha256, randomBytes } = mix.prims;
  const mpk = unb64(mix.mpk), kpk = mix.kpk && ml_kem768 ? unb64(mix.kpk) : null, url = mix.url.replace(/\/$/, '');
  const INFO = te.encode(kpk ? 'runa-mix-v2' : 'runa-mix-v1'), kpkHash = kpk ? sha256(kpk) : null;
  const sealTo = plain => {
    const e = x25519.utils.randomPrivateKey(), ep = x25519.getPublicKey(e), nonce = randomBytes(NONCE), xs = x25519.getSharedSecret(e, mpk);
    let head = ep, k;
    if (kpk) {
      const { cipherText: kc, sharedSecret: ks } = ml_kem768.encapsulate(kpk);
      head = cat(ep, kc);
      k = hkdf(sha256, cat(xs, ks), undefined, cat(INFO, ep, kc, mpk, kpkHash), 32);
    } else k = hkdf(sha256, xs, undefined, cat(INFO, ep, mpk), 32);
    return cat(head, nonce, chacha20poly1305(k, nonce, INFO).encrypt(plain));
  };
  // text/plain — «простой» запрос: браузер не шлёт перед ним предварительный OPTIONS
  const post = async (path, body, ms) => {
    const ctl = ms ? new AbortController() : null, t = ms ? setTimeout(() => ctl.abort(), ms) : null;
    try { return await fetchImpl(url + path, Object.assign({ method: 'POST', cache: 'no-store', credentials: 'omit', headers: { 'Content-Type': 'text/plain' }, body }, ctl ? { signal: ctl.signal } : {})); }
    catch (e) { throw new NetError(e && e.name === 'AbortError' ? 'сервер не ответил вовремя' : 'нет связи'); }
    finally { clearTimeout(t); }
  };
  // запечатанный запрос к почте: [длина заголовка 2][заголовок JSON: путь, ключ ответа, токен, длина тела][тело][нули до 4 КБ]
  const ob = async (path, body = new Uint8Array(0), token, ms) => {
    const key = randomBytes(32), hdr = te.encode(JSON.stringify(Object.assign({ p: '/q' + path, k: b64(key), n: body.length }, token ? { t: token } : {})));
    const plain = cat(Uint8Array.of(hdr.length >> 8, hdr.length & 255), hdr, body);
    const r = await post('/o', sealTo(cat(plain, new Uint8Array((4096 - plain.length % 4096) % 4096))), ms);
    if (!r.ok) throw new NetError('ретранслятор: ' + r.status);
    const b = new Uint8Array(await r.arrayBuffer());
    let inner; try { inner = chacha20poly1305(key, b.subarray(0, NONCE), INFO).decrypt(b.subarray(NONCE)); } catch { throw new NetError('ретранслятор: ответ не расшифровался'); }
    return { status: (inner[0] << 8) | inner[1], body: inner.subarray(6, 6 + new DataView(inner.buffer, inner.byteOffset + 2, 4).getUint32(0)) };
  };
  const obJson = async (path, obj, okCode, ms) => {
    const r = await ob(path, te.encode(JSON.stringify(obj)), null, ms);
    if (r.status !== (okCode || 200)) throw new NetError('сервер: ' + r.status);
    return JSON.parse(td.decode(r.body));
  };
  const tagOf = (rk, code) => hmac(sha256, rk, te.encode(String(code))).slice(0, 8);
  const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length && i < b.length; i++) d |= a[i] ^ b[i]; return d === 0; };
  return {
    mix: true,
    pq: !!kpk,
    health: async () => { try { return (await fetchImpl(url + '/health', { cache: 'no-store', credentials: 'omit' })).ok; } catch { return false; } },
    newQueue: async () => { const r = await ob('/new'); if (r.status !== 201) throw new NetError('сервер: ' + r.status); return JSON.parse(td.decode(r.body)); },
    // запись: [токен 43][ключ ответа 16][пакет 4096], запечатано ключом почты. Ответ на каждую — HMAC(ключ ответа, код): прочтём только мы
    sendBatch: async items => {
      const rks = items.map(() => randomBytes(16));
      const r = await post('/x', cat(...items.map(([w, b], i) => sealTo(cat(te.encode(w), rks[i], b)))));
      if (!r.ok) throw new NetError('ретранслятор: ' + r.status);
      const t = new Uint8Array(await r.arrayBuffer());
      return items.map((_, i) => { const g = t.subarray(i * 8, i * 8 + 8); return same(g, tagOf(rks[i], 201)) ? 'ok' : same(g, tagOf(rks[i], 404)) ? 'gone' : same(g, tagOf(rks[i], 507)) ? 'full' : 'err'; });
    },
    send: async function (w, bytes) { return bytes.length === BUCKETS[0] ? (await this.sendBatch([[w, bytes]]))[0] : 'err'; },
    poll: async (tokens, acks = [], n = 0) => {
      const r = await ob('/pollb', te.encode(JSON.stringify({ r: tokens, a: acks, n })));
      if (r.status !== 200) throw new NetError('сервер: ' + r.status);
      const b = r.body;
      if (b.length < 4) throw new NetError('сервер: пустой ответ');
      const L = new DataView(b.buffer, b.byteOffset, 4).getUint32(0); let o = 4 + L;
      if (L > b.length - 4) throw new NetError('сервер: битый ответ');
      const head = JSON.parse(td.decode(b.subarray(4, 4 + L)));
      head.m = (head.m || []).map(x => { const d = b.slice(o, o + x.l); o += x.l; return { q: x.q, id: x.id, d }; });
      return head;
    },
    ack: (r, ids) => obJson('/ack', { r, ids }),
    del: tokens => obJson('/del', { r: tokens }),
    quiet: (tokens, on) => obJson('/quiet', { r: tokens, on }),
    feedNew: async () => obJson('/feed/new', {}, 201),
    feedRead: async slots => (await obJson('/feed/read', { s: slots })).r,
    feedKeep: async body => { const r = await ob('/feed/keep', te.encode(JSON.stringify(body))); if (r.status !== 200) throw new NetError('сервер: ' + r.status); },
    feedDel: async body => { const r = await ob('/feed/del', te.encode(JSON.stringify(body))); if (r.status !== 200) throw new NetError('сервер: ' + r.status); },
    dir: async (op, body) => { const r = await ob('/dir/' + op, te.encode(JSON.stringify(body))); let d = {}; try { d = JSON.parse(td.decode(r.body)); } catch {} return { status: r.status, d }; },
    tag: async (op, body) => { const r = await ob('/tag/' + op, te.encode(JSON.stringify(body))); let d = {}; try { d = JSON.parse(td.decode(r.body)); } catch {} return { status: r.status, d }; },
    invPut: (id, d) => obJson('/inv/put', { id, d }, 201),
    invTake: async id => (await obJson('/inv/take', { id }, 200, 20000)).d || null,
  };
}

export function createChat(deps) {
  const { prims, Session, hsTag, identity, store, net, contacts } = deps;
  const { x25519, ml_kem768, chacha20poly1305, hkdf, hmac, sha256, randomBytes } = prims;
  const now = deps.now || (() => Date.now());
  const emit = deps.emit || (() => {});
  const coverP = deps.coverP === undefined ? 1 : deps.coverP;   // каждый такт ровно одна запись: настоящая или шум
  // Через ретранслятор (createMixNet) живой разговор не нужен: почта и так не знает, кто пишет, а поток между двумя людьми
  // только выдал бы пару по одновременному началу и концу. Там другое прикрытие — см. раскладку такта (mixOn во flushOnce).
  const mixOn = !!net.mix;
  const hotOn = !mixOn && (deps.hot === undefined ? coverP > 0 : !!deps.hot);   // живой разговор (в тестах без шума выключен)
  const hvOn = deps.hv !== false;                             // метка времени в сообщениях; false — как руна до v25 (для тестов)
  // сколько пакетов за такт: столько же уходит и столько же забираем опросом. Ответ опроса всегда под это число — одного размера
  const slots = () => deps.slots || RATE;
  const pollN = () => (deps.pollBatch === undefined ? slots() : deps.pollBatch);
  // Отчёт «доставлено/прочитано» — автоматический ответ собеседнику: по паре «он записал — через секунды ответили»
  // сервер связал бы двоих. Поэтому отчёт едет вместе с твоим ответом этому человеку, а если ответа нет — сам,
  // в случайный момент через 20–60 с. В тестах (receiptP: 1) — сразу.
  const receiptP = deps.receiptP === undefined ? null : deps.receiptP;
  const rcptWait = () => 20e3 + rnd() * 40e3;
  const AAD = te.encode('runa-mbox-v1'), SEAL_INFO = te.encode('runa-mbox-seal-v1'), FILE_AAD = te.encode('runa-file-v1');
  // файлы на устройстве: put/get/del/delPrefix/list. В браузере — IndexedDB под ключом хранилища (index.html), в тестах — память
  const blobs = deps.blobs || memBlobs();
  let S = fresh();
  const hist = new Map();

  function fresh() { return { enabled: false, inbox: null, noise: null, ch: {}, req: {}, groups: {}, invites: {}, myInv: {}, joins: {}, seen: [], blocked: [], days: 1, name: '', rf: {}, ui: { pin: [], arch: [], mute: {}, fold: [] } }; }
  const invLogN = deps.invLogN || INVITE_LOG_N, scrypt = deps.scrypt;
  const INV_AAD = te.encode('runa-inv-v1');
  const me = () => b64(identity().bundle);
  // id из сети никогда не обращается к S.groups напрямую: «__proto__» и подобное отсекаются здесь
  const G = id => (typeof id === 'string' && GID_RE.test(id) && Object.prototype.hasOwnProperty.call(S.groups, id) ? S.groups[id] : null);
  const chatId = peerB64 => hex(sha256(unb64(peerB64))).slice(0, 16);

  // ---------- внешний слой: сервер не видит заголовки рэтчета, размер — только корзина ----------
  // Длина ключа ещё не ключ: с нулевой точкой или испорченным ML-KEM обмен падает у того, кто их принял
  const probeKey = x25519.utils.randomPrivateKey();
  const keysWork = (x, k) => { try { x25519.getSharedSecret(probeKey, x); ml_kem768.encapsulate(k); return true; } catch { return false; } };
  const bundleOk = b => { if (!isBundle(b)) return false; const p = unb64(b); return keysWork(p.slice(0, X_PUB), p.slice(X_PUB)); };
  function bucketFor(n, list = BUCKETS) { for (const b of list) if (n <= b) return b; throw new Error('сообщение слишком большое'); }
  function block(blob, room) {                              // длина + блоб + случайный хвост до размера room
    const out = randomBytes(room);
    new DataView(out.buffer, out.byteOffset, 4).setUint32(0, blob.length);
    out.set(blob, 4);
    return out;
  }
  function unblock(p) {
    const n = new DataView(p.buffer, p.byteOffset, 4).getUint32(0);
    if (n > p.length - 4) throw new Error('повреждено');
    return p.slice(4, 4 + n);
  }
  function wrap(k, blob, legacy) {
    const size = bucketFor(NONCE + TAG + 4 + blob.length, legacy ? LEGACY : BUCKETS), nonce = randomBytes(NONCE);
    return cat(nonce, chacha20poly1305(k, nonce, AAD).encrypt(block(blob, size - NONCE - TAG)));
  }
  function unwrap(k, wire) { return unblock(chacha20poly1305(k, wire.slice(0, NONCE), AAD).decrypt(wire.slice(NONCE))); }
  function sealKey(ss, eph, rcpt) { return hkdf(sha256, ss, undefined, cat(SEAL_INFO, eph, rcpt), 32); }
  function seal(rcptX, blob) {
    const size = bucketFor(X_PUB + NONCE + TAG + 4 + blob.length), e = x25519.utils.randomPrivateKey(), ep = x25519.getPublicKey(e), nonce = randomBytes(NONCE);
    const k = sealKey(x25519.getSharedSecret(e, rcptX), ep, rcptX);
    return cat(ep, nonce, chacha20poly1305(k, nonce, AAD).encrypt(block(blob, size - X_PUB - NONCE - TAG)));
  }
  function unseal(wire) {
    const id = identity(), ep = wire.slice(0, X_PUB);
    const k = sealKey(x25519.getSharedSecret(id.xPriv, ep), ep, id.xPub);
    return unblock(chacha20poly1305(k, wire.slice(X_PUB, X_PUB + NONCE), AAD).decrypt(wire.slice(X_PUB + NONCE)));
  }

  // ---------- рэтчет в хранилище: приватные ключи личности не дублируем, пропущенных ключей не больше SKIP_KEEP ----------
  function pack(sess) {
    const j = sess.toJSON();
    if (j.RK) { j.resp_x = null; j.resp_kem = null; }
    unsaved = true;
    if (j.skipped.length > SKIP_KEEP) j.skipped = j.skipped.slice(-SKIP_KEEP);
    return j;
  }
  function newInitiator(peer) {
    const b = unb64(peer), id = identity(), s = Session.initiator(b, new Uint8Array(FP_LEN));
    s._senderFp = hsTag(id.xPriv, b.slice(0, X_PUB), id.bundle, b, s._handshake);
    return s;
  }

  // ---------- хранение ----------
  let unsaved = false;
  function persist() { saveOrTrim(() => store.save(STATE_KEY, S)); unsaved = false; }
  // Сначала записать сдвиг рэтчета, потом отправлять: иначе программу, убитую между ними, ждал бы повтор ключа и потерянное сообщение
  const settled = () => { if (unsaved) persist(); };
  function load() { S = Object.assign(fresh(), store.load(STATE_KEY, null) || {}); if (S.post) S.post = S.post.filter(x => isTok(x.w)); hist.clear(); purge(); return S.enabled; }
  function histOf(id) { if (!hist.has(id)) hist.set(id, store.load(HIST_PREFIX + id, []) || []); return hist.get(id); }
  const itemSize = x => 120 + (x.x ? x.x.length : 0) + (x.f && x.f.t ? x.f.t.length : 0);
  const histSize = id => histOf(id).reduce((a, x) => a + itemSize(x), 0);
  // Места в памяти нет. Раньше приём вставал целиком: письма не сохранялись, не подтверждались и приходили снова, и так мог сделать
  // один назойливый собеседник. Теперь уходит четверть самых старых сообщений самого большого чата, и человек об этом узнаёт.
  function makeRoom() {
    const ids = [...new Set([...Object.keys(S.ch).map(chatId), ...Object.keys(S.groups), ...Object.keys(S.feeds || {})])].filter(id => histOf(id).length > HIST_MIN);
    if (!ids.length) return false;
    const id = ids.reduce((a, b) => (histSize(b) > histSize(a) ? b : a)), h = histOf(id), old = h.splice(0, Math.min(h.length - HIST_MIN, Math.ceil(h.length / 4)));
    for (const x of old) dropFile(x);
    store.save(HIST_PREFIX + id, h); emit('trimmed', id);
    return true;
  }
  function saveOrTrim(save) {
    for (let i = 0; i < 24; i++) {
      let done; try { done = save(); } catch (e) { if (e instanceof RangeError || e instanceof TypeError) throw e; throw new StorageFull('память не записалась'); }
      if (done) return;
      if (!makeRoom()) break;                                 // старое стираем, только когда места правда нет
    }
    throw new StorageFull('память заполнена');
  }
  function saveHist(id) { saveOrTrim(() => store.save(HIST_PREFIX + id, histOf(id))); }
  function addHist(id, item) {
    const h = histOf(id);
    if (h.some(x => x.id === item.id && !!x.me === !!item.me)) return false;
    h.push(item);
    let cut = Math.max(0, h.length - HIST_MAX), size = 0;
    for (let i = h.length - 1; i >= cut; i--) { size += itemSize(h[i]); if (size > HIST_CHARS && h.length - i > HIST_MIN) { cut = i + 1; break; } }
    if (cut) for (const x of h.splice(0, cut)) dropFile(x);
    saveHist(id);
    return true;
  }
  // Исчезающие сообщения: своё стирается по своей настройке, чужое — по более короткой из двух (собеседник присылает свой срок).
  function purge() {
    let changed = false;
    for (const [k, q] of Object.entries(S.req)) if (q.parked && now() - q.ts > PARK_TTL) delete S.req[k];
    const t = now(), edge = S.days ? t - S.days * 864e5 : -Infinity;
    for (const id of [...Object.keys(S.ch).map(chatId), ...Object.keys(S.groups)]) {
      const h = histOf(id), keep = h.filter(x => x.ts >= edge && !(x.ex && x.ex <= t));
      if (keep.length !== h.length) { for (const x of h) if (!keep.includes(x)) dropFile(x); hist.set(id, keep); saveHist(id); changed = true; }
    }
    return changed;
  }
  const expiry = () => (S.days > 0 ? Math.round(S.days * 864e5) : 0);   // срок, который уходит собеседнику вместе с сообщением
  const takeExpiry = (item, e) => { if (Number.isFinite(e) && e >= 60e3 && e <= 31 * 864e5) item.ex = now() + e; return item; };

  // ---------- включение ----------
  async function enable() {
    if (!S.inbox) S.inbox = await newQueue('inbox');
    if (!S.noise) S.noise = await newQueue('noise');
    S.enabled = true; persist(); emit('change');
  }
  const myCode = () => encodeInvite(identity().bundle, S.inbox ? S.inbox.w : null);

  // Очередь заводится и удаляется той же дорожкой, которой потом читается: на чужой почта увидела бы, что они одного человека
  async function newQueue(key) { return bear(laneNet(key), key); }
  async function bear(n, key) {
    const q = await n.newQueue(); if (!q || !isTok(q.r) || !isTok(q.w)) throw new NetError('сервер: битый ответ');
    if (hushKey(key)) { try { await timely(n.quiet([q.r], true)); hushed()[q.r] = 1; } catch {} }
    return { r: q.r, w: q.w };
  }
  // Молчащие очереди: на полную почта не отвечает «полна». Иначе тот, кто знает адрес, забил бы её мусором и по отказу видел бы, в сети ли ты.
  // Пометка ставится сразу, а очередям, которые уже есть, — каждой в свой случайный момент: разом они выдали бы, что хозяин у них один.
  const timely = p => Promise.race([p, new Promise((_, no) => { const t = setTimeout(() => no(new NetError('нет ответа')), 20e3); if (t.unref) t.unref(); })]);
  const HUSH_MS = deps.hushMs === undefined ? 10 * 60e3 : deps.hushMs; let hushAt = 0, hushWait = 0;
  const hushed = () => (S.hush && typeof S.hush === 'object' ? S.hush : (S.hush = {}));
  const hushKey = k => k === 'inbox' || k.startsWith('door:') || k.startsWith('box:') || (k.startsWith('ch:') && guarded(k.slice(3)));
  async function hushTick() {
    const t = now(), dt = Math.min(60e3, Math.max(0, t - (hushAt || t))), own = new Map([[S.inbox && S.inbox.r, 'inbox']]); hushAt = t;
    if (t < hushWait) return;
    // пометил человека сейчас — все его ящики молчат сразу: дорожка у них и так одна. Старые пометки расходятся по времени.
    const people = Object.keys(S.ch).filter(guarded), known = S.guard || (S.guard = Object.fromEntries(people.map(p => [p, 1])));
    for (const g of [S.tag, ...(S.tagOld || [])]) if (g) own.set(g.door.r, 'door:' + g.door.r);
    for (const b of feeds.boxes()) own.set(b.r, 'box:' + b.r);
    for (const ch of Object.values(S.ch)) for (const r of queuesOf(ch)) own.set(r, 'ch:' + ch.peer);
    for (const r of Object.keys(hushed())) if (!own.has(r)) delete S.hush[r];
    for (const [r, key] of own) {
      const on = hushKey(key), soon = on && key.startsWith('ch:') && !known[key.slice(3)];
      if (!isTok(r) || on === !!hushed()[r] || (!soon && HUSH_MS && rnd() >= dt / HUSH_MS)) continue;
      try { await timely(laneNet(key).quiet([r], on)); if (on) S.hush[r] = 1; else delete S.hush[r]; }
      catch (e) { hushWait = now() + (/^сервер/.test(e && e.message) ? 6e5 : 15e3); return; }   // старая почта пометок не знает, обрыв пройдёт быстро
      if (halted) return;
    }
    S.guard = Object.fromEntries(people.map(p => [p, 1]));
  }
  async function newRx(peer) { const q = await newQueue('ch:' + peer); return { r: q.r, w: q.w, k: b64(randomBytes(32)) }; }
  const queuesOf = ch => [ch.rx.r, ...(ch.rxb ? [ch.rxb.r] : []), ...(ch.rxOld || []).map(o => o.r)];
  const delQueues = (key, list) => laneNet(key).del(list);

  // ---------- общий секрет пары ----------
  // Новое рукопожатие с уже знакомым контактом подтверждается не только постоянным ключом X25519 (его сломал бы квантовый
  // компьютер), но и MAC на общем секрете пары. Секрет ходил только внутри постквантового рэтчета, поэтому подделать
  // рукопожатие «от знакомого» не выйдет и с квантовым компьютером. Подписи тут нет нарочно: MAC не доказывает третьим лицам,
  // кто с кем говорил. Секрет заводит тот, чей бандл меньше; «mutual» — оба точно знают секрет, без него рукопожатие не примем.
  const PS_INFO = te.encode('runa-pair-secret-v1'), PS_RESEND = 864e5;
  const psMac = (k, sender, rcpt, hs) => hmac(sha256, hkdf(sha256, unb64(k), undefined, PS_INFO, 32), cat(sender, rcpt, hs));
  const psHash = k => hex(sha256(cat(PS_INFO, unb64(k)))).slice(0, 16);
  function psOffer(ch) {
    if (ch.st !== 'ready' || cmp(me(), ch.peer) >= 0 || (careful(ch) && !speaking(ch))) return;
    S.ps = S.ps || {};
    const p = S.ps[ch.peer];
    if (p && (p.st === 'mutual' || now() - (p.at || 0) < PS_RESEND)) return;
    const k = p ? p.k : b64(randomBytes(32));
    S.ps[ch.peer] = { k, st: 'sent', at: now() };
    pushTo(ch, { t: 'ps', k });
  }
  const psProof = (peer, hs) => { const p = S.ps && S.ps[peer]; return p ? b64(psMac(p.k, identity().bundle, unb64(peer), hs)) : undefined; };

  // ---------- каналы ----------
  // Забитый мусором открытый ящик отвечает «принято», а письмо пропадает. Поэтому первое сообщение и заявка по тегу повторяются тем же
  // пакетом, пока не ответят: через полдня, потом всё реже. Повтор уже полученного руна узнаёт и пропускает.
  const AGAIN_MS = 6 * 3600e3, AGAIN_MAX = 5;
  const later = p => Object.assign(p, { n: (p.n || 0) + 1, at: now() + AGAIN_MS * (1 + rnd()) * 2 ** (p.n || 0) });
  function again() {
    S.post = S.post || [];
    for (const ch of Object.values(S.ch)) if (ch.hello && !ch.needReset && !careful(ch)) {
      const h = ch.hello; if (ch.st !== 'out' || h.n > AGAIN_MAX) { delete ch.hello; continue; }
      if (now() >= h.at && !ch.out.some(o => o.w === h.w)) { ch.out.push({ w: h.w, wire: h.wire }); later(h); }
    }
    for (const v of Object.values(S.myInv)) if (v.k) {
      if (v.k.n > AGAIN_MAX || v.exp < now()) { delete v.k; continue; }
      if (now() >= v.k.at && !S.post.some(o => o.w === v.k.w)) { S.post.push({ w: v.k.w, wire: v.k.wire }); later(v.k); }
    }
  }
  async function openChannel(peer, inbox, gid, extra) {
    if (S.ch[peer]) return S.ch[peer];
    if (!isTok(inbox)) throw new Error('у контакта нет адреса');
    const rx = await newRx(peer), rxb = await newRx(peer), sess = newInitiator(peer);
    const joined = Object.prototype.hasOwnProperty.call(S.joins, peer) ? { inv: S.joins[peer] } : null;   // код уже взят, а первое сообщение не ушло
    const hello = Object.assign({ t: 'hello', b: me(), w: rx.w, k: rx.k, wb: rxb.w, kb: rxb.k, i: S.inbox.w, pq: psProof(peer, sess._handshake) }, extra || joined || {});
    if (S.name && !gid) hello.nm = S.name;                   // имя видит только тот, кого ты позвал сам: оно внутри шифра
    if (gid) hello.g = gid;
    const wire = seal(unb64(peer).slice(0, X_PUB), sess.encrypt(JSON.stringify(hello)));
    const ch = { peer, st: 'out', s: pack(sess), rx, rxAt: now(), rxb, rxbAt: now(), tx: null, inbox, hello: later({ w: inbox, wire: b64(wire) }), out: [{ w: inbox, wire: b64(wire) }], wait: [], ack: [], unread: 0, hidden: !!gid && !contacts.find(peer) };
    S.ch[peer] = ch;
    delete S.joins[peer];
    persist();
    return ch;
  }
  // Каждый пакет ровно 4 КБ. Не влезло — режем на части, каждая часть — отдельное сообщение рэтчета того же размера.
  const ROOM = BUCKETS[0] - NONCE - TAG - 4;   // сколько места у рэтчет-блоба внутри пакета
  // написанное человеком уходит раньше служебного (аватар частями, отчёты): иначе сообщение висело бы с часиками
  const PRI = new Set(['m', 's', 'gm', 'd', 'gd', 'mf', 'qbr']);
  // файл не шифруется сразу: он ждёт в ch.upl, пока у собеседника не появится грузовая очередь (см. releaseHeaders)
  function pushTo(ch, payload) {
    if (payload.f && typeof payload.f === 'object') { queueUpload(ch, payload); return; }   // у fr/fc в f — только номер файла
    if (ch.st !== 'ready') { ch.wait.push(payload); return; }
    encode(ch, payload);
    if (PRI.has(payload.t)) extras(ch);
  }
  // Правило: нет твоего действия — нет записи собеседнику. Каждая отдельная запись показала бы серверу «этот клиент знает
  // того», а рассылка по всем сразу — весь список контактов. Поэтому новое имя и аватар, новый адрес в коде и смена очередей
  // уходят только «заодно» — вместе с твоим следующим сообщением этому человеку.
  function extras(ch) {
    if (ch.owe) { const list = ch.owe; delete ch.owe; for (const m of list) dispatch(ch, m).catch(() => {}); }
    const r = receiptOf(ch); if (r) encode(ch, r);           // отчёты — вместе с ответом, без отдельной записи
    if (ch.rxTell) { delete ch.rxTell; encode(ch, { t: 'q', w: ch.rx.w, k: ch.rx.k }); }
    if (ch.pfDirty) { ch.pfDirty = false; sendProfile(ch, true); }
    if (ch.iDirty) { ch.iDirty = false; if (S.inbox) encode(ch, { t: 'i', i: S.inbox.w }); }
    if (!ch.rxAt) ch.rxAt = now();
    if (ch.tx && now() - ch.rxAt > ROTATE_MS) ch.rotWant = true;
  }
  // fh — у заголовка файла: когда он уйдёт, можно слать куски. id у него нет, иначе «отправлено» встало бы раньше времени
  // hv — время отправки (с), внутри шифра: по нему собеседник отличает свежий пакет от пролежавшего на сервере (см. COVER_PKT)
  // «Осторожный» контакт (флажок в его карточке): ему не уходит ничего, что выдаёт, когда ты в сети и что ты прочитал, —
  // ни живого потока, ни отчётов, ни обновлений профиля, ни метки времени. Для защиты от собеседника, которому не доверяешь.
  const wary = b => !!(contacts.find(b) || {}).careful, guarded = b => wary(b) || S.blocked.includes(b), careful = ch => !!ch && guarded(ch.peer);
  const hvNow = ch => (hvOn && !careful(ch) ? { hv: Math.floor(now() / 1000) } : {});
  function encode(ch, payload, fh) {
    const json = JSON.stringify(Object.assign({}, payload, hvNow(ch))), s = Session.fromJSON(ch.s), blob = s.encrypt(json), p = PRI.has(payload.t) ? 1 : undefined;
    const mid = fh ? undefined : payload.id;
    if (blob.length <= ROOM) {
      ch.s = pack(s);
      ch.out.push({ w: ch.tx.w, wire: b64(wrap(unb64(ch.tx.k), blob)), id: mid, g: payload.g, p, fh });
      return;
    }
    const bytes = te.encode(json), fid = rid();
    for (let size = 2700; size >= 200; size = Math.floor(size * 0.7)) {   // заголовок рэтчета бывает с ключом ML-KEM: тогда части мельче
      const n = Math.ceil(bytes.length / size);
      if (n > FRAG_MAX) break;
      const s2 = Session.fromJSON(ch.s), parts = [];
      for (let i = 0; i < n; i++) {
        const b = s2.encrypt(JSON.stringify(Object.assign({ t: 'f', id: fid, i, n, d: b64(bytes.subarray(i * size, (i + 1) * size)) }, hvNow(ch))));
        if (b.length > ROOM) break;
        parts.push(b);
      }
      if (parts.length < n) continue;
      for (let k = n; k < padCount(n); k++) { const z = s2.encrypt(JSON.stringify(Object.assign({ t: 'z' }, hvNow(ch)))); parts.push(z); }   // пустышки: получатель их молча пропускает
      ch.s = pack(s2);
      parts.forEach((b, i) => ch.out.push({ w: ch.tx.w, wire: b64(wrap(unb64(ch.tx.k), b)), id: i === n - 1 ? mid : undefined, g: payload.g, p, fh: i === n - 1 ? fh : undefined }));
      return;
    }
    throw new Error('сообщение слишком большое');
  }
  function ready(ch) {
    ch.st = 'ready';
    if ((S.req[ch.peer] || {}).wary) delete S.req[ch.peer];   // чат уже починился сам: «принять» старую заявку сломало бы его
    const w = ch.wait; ch.wait = [];
    for (const p of w) pushTo(ch, p);
    sendProfile(ch);
  }
  // ---------- профиль: имя и аватар уходят только контактам (не участникам групп), внутри шифра ----------
  const AVA_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;     // только jpeg: его делает сама руна, а чем меньше декодеров, тем меньше дыр
  const normAva = a => !a ? null : a.n !== undefined ? { n: a.n } : { p: a.p };   // лишние поля не храним и не пересылаем
  const avaOk = a => a === null || (!!a && typeof a === 'object' && !Array.isArray(a) &&
    ((Number.isInteger(a.n) && a.n >= 1 && a.n <= 255 && a.p === undefined) || (typeof a.p === 'string' && a.p.length <= 40000 && AVA_RE.test(a.p) && smallPic(a.p) && a.n === undefined)));
  const profileMsg = () => Object.assign({ t: 'pf', nm: S.name || '', av: S.ava || null }, S.about ? { ab: S.about } : {});
  function sendProfile(ch, force) { if (ch && ch.st === 'ready' && contacts.find(ch.peer) && !careful(ch) && (force || S.name || S.ava || S.about)) pushTo(ch, profileMsg()); }
  async function adopt(ch, peer, sess, m) {                  // принимаем чужой hello: у нас появляется адрес его очереди
    const rx = ch ? ch.rx : await newRx(peer);
    const c = ch || { peer, rx, rxAt: now(), out: [], wait: [], ack: [], unread: 0, hidden: !contacts.find(peer) };
    if (!c.rxb) { c.rxb = await newRx(peer); c.rxbAt = now(); }
    c.s = sess; c.tx = { w: m.w, k: m.k }; c.inbox = m.i || c.inbox || null;
    c.txb = isTok(m.wb) && isKey(m.kb) ? { w: m.wb, k: m.kb } : null;   // старая руна грузовую не присылает: попросим, когда понадобится
    c.out = m.reset ? [] : c.out.filter(x => x.w !== c.inbox);   // наш неотправленный hello больше не нужен; при сбросе старые пакеты мертвы
    c.st = 'ready'; c.bad = 0; c.txGone = 0; c.stale = false; delete c.needReset;
    if (m.tg) c.hs = (c.hs || []).concat(m.tg).slice(-64);     // принят из заявки: его рукопожатие канал тоже запомнит
    if (m.reset) for (const u of c.upl || []) if (u.p) u.st = 'hold';   // заголовки файлов уйдут заново
    S.ch[peer] = c;
    pushTo(c, { t: 'ok', w: rx.w, k: rx.k, wb: c.rxb.w, kb: c.rxb.k, i: S.inbox.w });
    if (m.reset) requeue(c);
    ready(c);
    return c;
  }

  // Сброс канала: новый рэтчет и новая очередь через входящую собеседника, с тем же подтверждением отправителя, что и в первый раз.
  // Нужен, если обе очереди потеряны или копия восстановлена из файла и её рэтчет устарел. Неотправленное шифруется заново.
  function requeue(ch) {
    for (const x of histOf(chatId(ch.peer))) if (x.me && x.st === 'wait' && !x.f) ch.wait.push(Object.assign({ t: x.n ? 's' : 'm', id: x.id, ts: x.ts }, x.n ? { n: x.n } : { x: x.x }));
  }
  async function resetChannel(ch) {
    if (!isTok(ch.inbox)) { ch.stale = true; return false; }
    const rx = await newRx(ch.peer), rxb = await newRx(ch.peer), sess = newInitiator(ch.peer), old = queuesOf(ch);
    const wire = seal(unb64(ch.peer).slice(0, X_PUB), sess.encrypt(JSON.stringify({ t: 'hello', b: me(), w: rx.w, k: rx.k, wb: rxb.w, kb: rxb.k, i: S.inbox.w, reset: true, pq: psProof(ch.peer, sess._handshake) })));
    Object.assign(ch, { st: 'out', s: pack(sess), rx, rxAt: now(), rxOld: [], tx: null, hello: later({ w: ch.inbox, wire: b64(wire) }), out: [{ w: ch.inbox, wire: b64(wire) }], wait: [], ack: [], txGone: 0, bad: 0, rxb, rxbAt: now(), txb: null });
    for (const u of ch.upl || []) if (u.p) u.st = 'hold';    // заголовки уйдут заново, когда канал и грузовая очередь оживут
    requeue(ch);
    delQueues('ch:' + ch.peer, [...new Set(old)]).catch(() => {});
    return true;
  }
  // После переноса или копии рэтчет мог устареть: заводим каналы заново. Пока канал не заведён, из старого состояния ничего не
  // уходит, а сбой сети ничего не теряет: канал остаётся помеченным, и такт пробует снова.
  async function resetAll() {
    prep = null; feeds.onRestore(); delete S.lanes;
    for (const ch of Object.values(S.ch)) Object.assign(ch, { needReset: 1, st: 'out', out: [], wait: [] });
    persist();
    await resetMarked();
    emit('change');
  }
  // На дорожках общий всплеск связал бы чаты между собой: каждый заводится в свой случайный миг. Написал человек сам — не ждём.
  const RESET_GAP = [30e3, 240e3]; let resetAt = 0;
  async function resetMarked() {
    const marked = Object.values(S.ch).filter(c => c.needReset && (!careful(c) || c.wait.length));   // «осторожному» само не уходит ничего
    for (const ch of !lanesOn ? marked : [marked.find(c => c.wait.length) || (now() >= resetAt && marked[0])].filter(Boolean)) {
      try { await resetChannel(ch); delete ch.needReset; persist(); } catch { return; }
      resetAt = now() + gapOf(RESET_GAP);
    }
  }

  // ---------- входящая очередь ----------
  async function onInbox(wire) {
    let blob; try { blob = unseal(wire); } catch { return; }
    if (blob.length < 2 + FP_LEN + X_PUB + KEM_CT || blob[0] !== 5 || !(blob[1] & 1)) return;
    const hs = blob.slice(2 + FP_LEN, 2 + FP_LEN + X_PUB + KEM_CT), tagSeen = hex(hs.slice(0, 16));
    if (S.seen.includes(tagSeen)) return;                    // повтор старого первого сообщения
    const id = identity();
    let text, sess; try { sess = Session.responder(id.xPriv, id.kemDk); text = sess.decrypt(blob); } catch { return; }
    let m; try { m = JSON.parse(text); } catch { return; }
    if (!m || m.t !== 'hello' || !shallow(m) || !bundleOk(m.b) || !isTok(m.w) || !isKey(m.k) || (m.i != null && !isTok(m.i))) return;
    if (m.wb !== undefined && !(isTok(m.wb) && isKey(m.kb))) return;
    const pb = unb64(m.b);
    const tag = hsTag(id.xPriv, pb.slice(0, X_PUB), pb, id.bundle, hs);
    if (hex(tag) !== hex(sess.peer_fp)) return;              // отправитель не доказал владение ключом: подделка
    if (m.b === me() || S.blocked.includes(m.b)) return;
    if (m.g !== undefined && (typeof m.g !== 'string' || !GID_RE.test(m.g))) return;
    const ps = S.ps && S.ps[m.b];
    let psOk = false; if (ps && typeof m.pq === 'string') { try { psOk = hex(psMac(ps.k, pb, id.bundle, hs)) === hex(unb64(m.pq)); } catch {} }
    if (ps && m.pq !== undefined && !psOk) return;                 // MAC на общем секрете не сошёлся: подделка
    const doubt = !!ps && ps.st === 'mutual' && !psOk;            // знакомый пришёл без общего секрета: решает человек
    // Общий журнал виденных вытесняется: 500 чужих рукопожатий — и сервер мог бы повторить старый «сброс канала», сломав живой
    // чат. Поэтому рукопожатия знакомого помнит ещё и сам канал: этот список посторонний вытеснить не может.
    if (S.ch[m.b] && (S.ch[m.b].hs || []).includes(tagSeen)) return;
    // отмечаем увиденным только в конце: если сеть упала посреди adopt, сообщение придёт снова и не потеряется
    const mark = () => { S.seen.push(tagSeen); if (S.seen.length > 500) S.seen.shift(); const c = S.ch[m.b]; if (c) c.hs = (c.hs || []).concat(tagSeen).slice(-64); };
    const ch = S.ch[m.b], j = pack(sess);
    // пришёл по нашему одноразовому коду: собеседник доказал, что знает секрет из приглашения, принимаем сразу
    const inv = typeof m.inv === 'string' && Object.prototype.hasOwnProperty.call(S.myInv, m.inv) && S.myInv[m.inv].exp > now();
    if (inv && !ch) {
      const kn = S.myInv[m.inv];
      delete S.myInv[m.inv]; delete S.req[m.b]; if (S.ps) delete S.ps[m.b];
      contacts.add(cleanName(m.nm) || (kn.tag ? '@' + kn.tag : 'контакт ' + chatId(m.b).slice(0, 4)), m.b, isTok(m.i) ? m.i : null, true);
      await adopt(null, m.b, j, m); mark();
      if (kn.tag && textOk(kn.x)) addHist(chatId(m.b), { id: rid(), me: true, ts: kn.ts || now(), x: kn.x, st: 'read' });
      persist();
      emit('contacts'); emit(kn.tag ? 'accepted' : 'joined', chatId(m.b)); emit('change');
      return;
    }
    if (ch && ch.st === 'ready' && m.reset !== true) return mark();   // рабочий канал простым первым сообщением не сбросить
    if (ch && ch.st === 'out' && cmp(me(), m.b) < 0) return mark();   // встречные запросы: выигрывает меньший бандл, это мы
    if (doubt) {
      S.req[m.b] = { b: m.b, s: j, w: m.w, k: m.k, wb: m.wb, kb: m.kb, i: m.i || null, ts: now(), tg: tagSeen, warn: 1 };
      mark(); persist(); emit('request', m.b); emit('change');
      return;
    }
    const known = contacts.find(m.b), g = G(m.g), inGroup = g && g.m[m.b];
    if (wary(m.b)) {                               // ответ сразу показал бы «осторожному», что ты в сети: решает человек
      S.req[m.b] = { b: m.b, s: j, w: m.w, k: m.k, wb: m.wb, kb: m.kb, i: m.i || null, ts: now(), tg: tagSeen, wary: 1 };
      mark(); persist(); emit('request', m.b); emit('change');
      return;
    }
    if (ch || known || inGroup) { await adopt(ch, m.b, j, m); mark(); emit('change'); return; }
    const queued = Object.values(S.req);
    if (m.g) {                                               // ждём, пока состав группы подтвердит этого участника
      const parked = queued.filter(q => q.parked);
      if (parked.length >= MAX_PARKED) delete S.req[parked[0].b];
      S.req[m.b] = { b: m.b, s: j, w: m.w, k: m.k, wb: m.wb, kb: m.kb, i: m.i || null, ts: now(), tg: tagSeen, g: m.g, parked: true };
      return mark();
    }
    const open = queued.filter(q => !q.parked && !q.warn && !q.wary);   // заявку знакомого чужие не вытесняют
    if (open.length >= 20) delete S.req[open[0].b];
    S.req[m.b] = { b: m.b, s: j, w: m.w, k: m.k, wb: m.wb, kb: m.kb, i: m.i || null, ts: now(), tg: tagSeen };
    mark();
    emit('request', m.b);
  }
  async function acceptRequest(peer, name) {
    const q = S.req[peer]; if (!q) return;
    if (q.warn && S.ps) delete S.ps[peer];                       // человек сам решил начать заново: секрет заведём новый
    if (S.ch[peer] && S.ch[peer].st === 'ready' && !q.warn && !q.wary) {  // канал уже работает: старый запрос не должен подменить его сессию
      contacts.add(name, peer, q.i); delete S.req[peer]; persist(); emit('change'); return;
    }
    await adopt(S.ch[peer], peer, q.s, q);                   // упадёт сеть — запрос останется, можно нажать ещё раз
    contacts.add(name, peer, q.i);
    sendProfile(S.ch[peer]);
    delete S.req[peer];
    persist(); emit('change');
  }
  function declineRequest(peer) {
    const q = S.req[peer]; delete S.req[peer];
    if (!q || !(q.warn || q.wary)) { S.blocked.push(peer); if (S.blocked.length > 500) S.blocked.shift(); }   // знакомого из-за подделки не блокируем
    persist(); emit('change');
  }
  async function unpark(gid) {
    const g = G(gid); if (!g) return;
    for (const q of Object.values(S.req)) if (q.parked && q.g === gid && g.m[q.b]) { await adopt(S.ch[q.b], q.b, q.s, q); delete S.req[q.b]; }
  }

  // ---------- личная и грузовая очереди ----------
  // Что внутри внешнего слоя, решает первый байт: заполнитель, кусок файла или рэтчет. До v25 текст шёл только в личную
  // очередь, а куски — только в грузовую; в живом разговоре очередь выбирается случайно, чтобы по ней не было видно, что едет.
  async function onPacket(ch, wire, key, qid) {
    let blob; try { blob = unwrap(unb64(key), wire); } catch { emit('dropped', ch.peer); return; }   // шум: не наш внешний слой
    if (blob[0] === COVER_PKT) { coverIn(ch, blob); return; }
    if (blob[0] === FILE_PKT) {
      const r = await onChunk(ch, blob, qid);
      if (r !== 'later' && isHot(ch)) ch.hb = now();        // кусок поддерживает поток, но не начинает: он мог пролежать на сервере
      return r;
    }
    return onPrivate(ch, blob);
  }
  function coverIn(ch, blob) {
    if (blob.length < 7 || blob[1] !== 1) return;
    const ts = new DataView(blob.buffer, blob.byteOffset + 3, 4).getUint32(0);
    ch.pcv = 1;
    if (Math.abs(now() / 1000 - ts) < SKEW_S) { ch.hb = now(); ch.ph = blob[2] || 1; }
  }
  // свежее (по часам отправителя) сообщение или заполнитель: собеседник в сети прямо сейчас. Старое из очереди поток не будит
  function heard(ch, hv) { ch.pcv = 1; if (Math.abs(now() / 1000 - hv) < SKEW_S) ch.hb = now(); }
  async function onPrivate(ch, blob) {
    let text; const prev = ch.s;
    // Повтор уже принятого: сервер получил пакет, а ответ до отправителя не дошёл (закрыл страницу, сеть мигнула) — он шлёт
    // его снова. Рэтчет повтор отверг бы, и в чате висело бы «часть сообщений не расшифровалась». Узнаём по отпечатку и молча пропускаем.
    const seenId = hex(sha256(blob).slice(0, 8));
    if ((ch.rxSeen || []).includes(seenId)) return;
    try {
      const s = Session.fromJSON(ch.s);
      text = s.decrypt(blob);                                // подмена и повтор падают здесь, состояние не меняется
      ch.s = pack(s);
      ch.lastRx = now();
    } catch { ch.bad = (ch.bad || 0) + 1; emit('undecrypted', ch.peer); return; }   // ключ очереди верный, а рэтчет нет: это сбой, а не шум
    let m; try { m = JSON.parse(text); } catch { return; }
    if (!m || typeof m.t !== 'string' || !shallow(m)) return;
    if (typeof m.hv === 'number' && Number.isFinite(m.hv)) heard(ch, m.hv);
    // упала обработка (память, сеть): возвращаем рэтчет назад, иначе повтор письма отвергнется и оно пропадёт
    try { await dispatch(ch, m); } catch (e) { if (passing(e)) ch.s = prev; throw e; }
    ch.rxSeen = (ch.rxSeen || []).concat(seenId).slice(-256);   // только после успешной обработки: сбой — и повтор обработается заново
  }
  const timeOk = t => (Number.isFinite(t) && t > 0 && t < 8e15 ? t : 0);   // дальше 8,64e15 даты не бывает, и чат не нарисовался бы
  const textOk = x => typeof x === 'string' && x.length > 0 && x.length <= 20000;
  const stickerOk = n => Number.isInteger(n) && n >= 1 && n <= 255;
  // ответ: по сети уходит только id цитируемого. Кто автор и какой там текст, каждый берёт из своей истории:
  // так цитату нельзя подделать, а удалённое не остаётся жить в ответах
  const quoteOk = q => !!q && typeof q === 'object' && typeof q.id === 'string' && q.id.length > 0 && q.id.length <= 32;
  const takeQuote = (item, q) => { if (quoteOk(q)) item.q = { id: q.id }; return item; };
  // от заблокированного принимаем только служебное: рэтчет и очереди остаются целыми, а сообщения, файлы и реакции
  // молча выбрасываются. Отчётов «доставлено» он не получит: их шлют только в ответ на принятое
  // На это руна отвечает сама, и по ответу видно, что ты в сети. Заблокированному не отвечаем, осторожному — только вместе со своим действием
  const REPLIED = new Set(['ps', 'qbr', 'fr', 'gj', 'ga', 'gr']), OWE_MAX = 32;
  const BLOCKED_DROP = new Set(['m', 's', 'mf', 'pf', 'rx', 'd', 'fi', 'fa', 'gi', ...REPLIED]);
  const speaking = ch => ch.out.length > 0;
  const dropQueues = ch => { delQueues('ch:' + ch.peer, queuesOf(ch)).catch(() => {}); };
  async function dispatch(ch, m) {
    const peer = ch.peer;
    if (BLOCKED_DROP.has(m.t) && S.blocked.includes(peer)) return;
    if (REPLIED.has(m.t) && careful(ch) && !speaking(ch)) { ch.owe = (ch.owe || []).filter(x => x.t !== m.t || m.t[0] === 'g').concat(m).slice(-OWE_MAX); return; }
    switch (m.t) {
      case 'ok':
        if (ch.st === 'out' && isTok(m.w) && isKey(m.k)) {
          ch.tx = { w: m.w, k: m.k }; if (isTok(m.i)) ch.inbox = m.i;
          if (isTok(m.wb) && isKey(m.kb)) ch.txb = { w: m.wb, k: m.kb };
          ready(ch); emit('change');
        }
        return;
      case 'q':                                              // у собеседника новая очередь: ждущие сообщения перекладываем на неё
        if (isTok(m.w) && isKey(m.k)) {
          const old = ch.tx; ch.tx = { w: m.w, k: m.k };
          if (old) for (const it of ch.out) if (it.w === old.w) { it.wire = b64(wrap(unb64(m.k), unwrap(unb64(old.k), unb64(it.wire)), true)); it.w = m.w; }
        }
        return;
      case 'm': case 's': {
        if (typeof m.id !== 'string' || m.id.length > 32) return;
        if (m.t === 'm' ? !textOk(m.x) : !stickerOk(m.n)) return;
        const item = takeQuote(takeExpiry({ id: m.id, me: false, ts: now(), sent: timeOk(m.ts) }, m.e), m.q);
        if (m.t === 'm') item.x = m.x; else item.n = m.n;
        if (addHist(chatId(peer), item)) { ch.unread = (ch.unread || 0) + 1; emit('message', chatId(peer)); }
        if (S.receipts !== false) ch.ack.push(m.id);
        return;
      }
      case 'i': if (isTok(m.i)) { ch.inbox = m.i; ch.stale = false; } return;
      case 'qb': if (isTok(m.w) && isKey(m.k)) { ch.txb = { w: m.w, k: m.k }; emit('change'); } return;   // грузовая очередь собеседника для кусков файлов
      case 'qbr': ch.wantBulk = true; return;                 // собеседнику нужна наша грузовая (чат заведён старой руной)
      case 'mf': {                                           // заголовок файла: кто, что, ключ; куски придут грузовой очередью
        if (typeof m.id !== 'string' || m.id.length > 32 || !fileOk(m.f) || (m.x !== undefined && !textOk(m.x))) return;
        incomingFile(ch, chatId(peer), m, null);
        return;
      }
      case 'fr': {                                           // собеседнику не хватает кусков: шлём их ещё раз, если файл у нас ещё есть
        if (typeof m.f !== 'string' || !FILE_RE.test(m.f) || !Array.isArray(m.r) || m.r.length > 64) return;
        resendFile(ch, m.f, m.r);
        return;
      }
      case 'fc':                                             // собеседник удалил недокачанный файл: дальше не шлём
        if (typeof m.f === 'string' && FILE_RE.test(m.f) && ch.upl) { ch.upl = ch.upl.filter(u => u.f !== m.f); uploadsChanged(m.f); }
        return;
      case 'pf':                                             // собеседник обновил имя или аватар
        if (contacts.find(peer) && contacts.profile && (m.nm === undefined || typeof m.nm === 'string') && avaOk(m.av === undefined ? null : m.av)) {
          contacts.profile(peer, { nm: cleanName(m.nm || ''), av: normAva(m.av), ab: typeof m.ab === 'string' ? m.ab.replace(/\s+/g, ' ').trim().slice(0, 140) : '' }); emit('contacts');
        }
        return;
      case 'd': {                                            // собеседник удалил своё сообщение у обоих
        if (typeof m.id !== 'string' || m.id.length > 32) return;
        const id2 = chatId(peer), h = histOf(id2), i = h.findIndex(x => x.id === m.id && !x.me);
        if (i >= 0) { const [x] = h.splice(i, 1); dropFile(x); saveHist(id2); emit('message', id2); }
        return;
      }
      case 'f': {                                            // часть длинного сообщения
        if (typeof m.id !== 'string' || !FRAG_RE.test(m.id) || !Number.isInteger(m.n) || m.n < 1 || m.n > FRAG_MAX
          || !Number.isInteger(m.i) || m.i < 0 || m.i >= m.n || typeof m.d !== 'string' || m.d.length > 4000) return;
        ch.frag = ch.frag || {};
        for (const [k, v] of Object.entries(ch.frag)) if (!(v.ts > now() - FRAG_TTL)) delete ch.frag[k];   // недособранное живёт сутки
        let f = ch.frag[m.id];
        if (!f) { const ks = Object.keys(ch.frag); if (ks.length >= FRAG_KEEP) delete ch.frag[ks[0]]; f = ch.frag[m.id] = { n: m.n, p: [], ts: now() }; }
        if (f.n !== m.n) return;
        const used = Object.values(ch.frag).reduce((a, v) => a + v.p.reduce((b, x) => b + (x ? x.length : 0), 0), 0);
        if (f.p[m.i] == null && used + m.d.length > FRAG_BYTES) return;   // не больше 120 КБ недособранного на собеседника
        f.p[m.i] = m.d;
        if (f.p.filter(x => x != null).length < f.n) return;
        let inner; try { inner = JSON.parse(td.decode(cat(...f.p.map(unb64)))); } catch { delete ch.frag[m.id]; return; }
        if (!inner || typeof inner.t !== 'string' || !shallow(inner) || inner.t === 'f' || inner.t === 'hello') { delete ch.frag[m.id]; return; }
        await dispatch(ch, inner);                             // упадёт (сеть, память) — части останутся, повтор последней соберёт заново
        delete ch.frag[m.id];
        return;
      }
      case 'r': {                                            // отчёт: ids — дошли до устройства, v — из них прочитаны
        if (!Array.isArray(m.ids)) return;
        const ids = m.ids.filter(x => typeof x === 'string').slice(0, 128), v = Array.isArray(m.v) ? m.v.filter(x => typeof x === 'string').slice(0, 128) : [];
        for (const id of [chatId(peer), ...Object.keys(S.groups)]) markDelivered(id, peer, ids, v);
        return;
      }
      case 'bye':                                            // чата больше нет: очереди, которые читали только ради него, серверу незачем хранить 30 дней
        dropQueues(ch); delete S.ch[peer]; if (S.ps) delete S.ps[peer]; emit('change');
        return;
      case 'ps': {                                           // общий секрет пары: приходит только внутри рэтчета
        let ok = false; try { ok = typeof m.k === 'string' && unb64(m.k).length === 32; } catch {}
        if (!ok || cmp(me(), peer) < 0) return;
        S.ps = S.ps || {}; S.ps[peer] = { k: m.k, st: 'mutual', at: now() };
        pushTo(ch, { t: 'psok', h: psHash(m.k) }); persist();
        return;
      }
      case 'psok': {
        const p = S.ps && S.ps[peer];
        if (p && m.h === psHash(p.k)) { p.st = 'mutual'; persist(); }
        return;
      }
      case 'fi': {                                           // приглашение в группу или канал — внутри личного чата, ссылка не нужна
        const v = contacts.find(peer) && typeof m.c === 'string' && m.c.length < 2200 ? feeds.readInvite(m.c) : null;
        const was = v && S.finv && S.finv[v.f];
        if (v && !(S.feeds && S.feeds['f' + v.f]) && !(was && was.from !== peer)) { S.finv = roomFor(S.finv, v.f, peer); S.finv[v.f] = { from: peer, c: m.c, n: v.n, t: v.t, ts: now() }; persist(); emit('change'); }
        return;
      }
      case 'fa':                                             // владелец канала сделал тебя админом: ключи ленты внутри шифра
        if (contacts.find(peer)) { const fid = feeds.onGrant(m.d, peer); if (fid) emit('granted', fid); }
        return;
      case 'rx':                                             // реакция на сообщение
        if (reactOk(m)) { const id = chatId(peer), x = histOf(id).find(y => y.id === m.id && !y.sys); if (x) { setRx(x, m.e, 'p', !!m.on); saveHist(id); emit('message', id); } }
        return;
      case 'x':                                              // c: 1 — собеседник снёс один этот чат у обоих
        if (m.c === 1) { dropDm(peer); contacts.remove(peer); emit('erased', peer); emit('contacts'); emit('change'); return; }
        // собеседник нажал «стереть всё»: у нас тоже не остаётся ничего о нём
        forget(peer);
        emit('wiped', peer); emit('contacts'); emit('change');
        return;
      default:
        if (m.t[0] === 'g') await onGroup(ch, m);
    }
  }
  // статус только растёт: запоздалое «доставлено» не откатит «прочитано»
  const RANK = { wait: 0, sent: 1, delivered: 2, read: 3 };
  function markDelivered(id, peer, ids, read = []) {
    const h = histOf(id); let ch = false;
    for (const x of h) {
      if (!x.me) continue;
      const isRead = read.includes(x.id); if (!isRead && !ids.includes(x.id)) continue;
      if (id.length === 16) { const st = isRead ? 'read' : 'delivered'; if (RANK[st] > (RANK[x.st] || 0)) { x.st = st; ch = true; } }
      else if (S.groups[id] && S.groups[id].m[peer]) {           // в истории — короткий id участника, а не ключ в 1,6 КБ
        const pid = chatId(peer), short = l => (l || []).map(b => b.length > 16 ? chatId(b) : b);
        x.dl = short(x.dl); if (!x.dl.includes(pid)) { x.dl.push(pid); ch = true; }
        if (isRead) { x.rd = short(x.rd); if (!x.rd.includes(pid)) { x.rd.push(pid); ch = true; } }
      }
    }
    if (ch) { saveHist(id); emit('message', id); }
  }

  // ---------- теги и заявки (docs/11-tags-channels.md) ----------
  // Тег ведёт не к тебе, а к «двери»: отдельный ящик и свой ключ (X25519 + ML-KEM-768), не связанные с ключом личности.
  // На сервере — только «тег → дверь» и хэш секрета владельца. Заявка запечатана ключом двери и идёт в общем ритме, как любое
  // письмо; внутри — имя, «о себе», первое сообщение и обычный код пишущего с одноразовым секретом. «Принять» открывает чат
  // тем же путём, что одноразовый код: секрет из заявки доказывает пишущему, что это ответ на его заявку.
  const TAG_RE = /^[a-z][a-z0-9_]{2,23}$/, KNOCK_INFO = te.encode('runa-knock-v1'), KEM_EK = 1184, KNOCK_TTL = 30 * 864e5, KNOCK_MAX = 50;
  // Доказательство, что заявку пишет владелец ключа, который в ней назван: MAC на общем секрете его постоянного ключа X25519 и
  // двери. Без него любой, кто знает чужой открытый ключ, мог постучаться чужим именем: чат он бы не прочёл, но первое сообщение
  // легло бы в историю под чужим отпечатком. Подписи нет нарочно: MAC мог составить и владелец двери, третьим лицам он ничего не докажет.
  const KNOCK_AUTH = te.encode('runa-knock-auth-v1');
  const knockMac = (ss, doorP, m) => hmac(sha256, hkdf(sha256, ss, undefined, KNOCK_AUTH, 32),
    cat(sha256(doorP), sha256(unb64(m.b)), sha256(te.encode(m.i)), sha256(te.encode(m.inv)), sha256(te.encode(m.x)), sha256(te.encode(m.nm || ''))));
  // Отпечаток двери едет в ссылке и qr с тегом: по нему видно, если сервер подсунул вместо неё свою
  const PIN_AZ = '0123456789abcdefghjkmnpqrstvwxyz', PIN_LEN = 16;
  const pinOf = (label, bytes) => { const d = sha256(cat(te.encode(label), bytes)); let v = 0, n = 0, out = ''; for (const x of d) { v = ((v << 8) | x) & 0xffff; n += 8; while (n >= 5 && out.length < PIN_LEN) { n -= 5; out += PIN_AZ[(v >> n) & 31]; } } return out; };
  const doorPin = d => pinOf('runa-door-pin-v1', unb64(doorPub(d)));
  const normTag = t => String(t || '').trim().toLowerCase().replace(/^@/, '');
  const tagErr = t => TAG_RE.test(t) ? null : 'тег: от 3 до 24 знаков — латинские буквы, цифры и «_», начинается с буквы';
  function sealKnock(pub, blob) {
    const xp = pub.slice(0, X_PUB), ek = pub.slice(X_PUB), e = x25519.utils.randomPrivateKey(), ep = x25519.getPublicKey(e), { cipherText: kc, sharedSecret: ks } = ml_kem768.encapsulate(ek), nonce = randomBytes(NONCE);
    const k = hkdf(sha256, cat(x25519.getSharedSecret(e, xp), ks), undefined, cat(KNOCK_INFO, ep, kc, sha256(pub)), 32);
    return cat(ep, kc, nonce, chacha20poly1305(k, nonce, KNOCK_INFO).encrypt(block(blob, BUCKETS[0] - X_PUB - KEM_CT - NONCE - TAG)));
  }
  function openKnock(door, wire) {
    if (wire.length !== BUCKETS[0]) return null;
    try {
      const xk = unb64(door.xk), kd = unb64(door.kk), pub = cat(x25519.getPublicKey(xk), unb64(door.ek));
      const ep = wire.slice(0, X_PUB), kc = wire.slice(X_PUB, X_PUB + KEM_CT), nonce = wire.slice(X_PUB + KEM_CT, X_PUB + KEM_CT + NONCE);
      const k = hkdf(sha256, cat(x25519.getSharedSecret(xk, ep), ml_kem768.decapsulate(kc, kd)), undefined, cat(KNOCK_INFO, ep, kc, sha256(pub)), 32);
      const x = JSON.parse(td.decode(unblock(chacha20poly1305(k, nonce, KNOCK_INFO).decrypt(wire.slice(X_PUB + KEM_CT + NONCE)))));
      return shallow(x) ? x : null;
    } catch { return null; }
  }
  async function newDoor() {
    const q = await laneBorn('door:'), xk = x25519.utils.randomPrivateKey(), kem = ml_kem768.keygen();
    return { r: q.r, w: q.w, xk: b64(xk), kk: b64(kem.secretKey), ek: b64(kem.publicKey) };
  }
  const doorPub = d => b64(cat(x25519.getPublicKey(unb64(d.xk)), unb64(d.ek)));
  async function tagCall(op, body, door) {
    const r = await laneNet(door ? 'door:' + door.r : once()).tag(op, body);
    if (r.status === 409) throw new Error('этот тег уже занят');
    if (r.status === 423) throw new Error('этот тег сейчас занять нельзя: он служебный или недавно освободился (держится 7 дней)');
    if (r.status === 429) throw new NetError('слишком часто. попробуй через час');
    if (r.status >= 400 && !(op === 'del' && r.status === 404)) throw new NetError('сервер: ' + r.status);
    return r.d || {};
  }
  // days: 1, 7, 30 или 0 — «бессрочно» (на сервере 30 дней, руна продлевает сама, пока заходит)
  async function setTag(name, days) {
    const t = normTag(name), bad = tagErr(t); if (bad) throw new Error(bad);
    if (![0, 1, 7, 30].includes(days)) throw new Error('срок: 1, 7, 30 дней или бессрочно');
    if (!S.enabled) await enable();
    const cur = S.tag, same = !!cur && cur.t === t, door = same ? cur.door : await newDoor(), o = same ? cur.o : b64u(randomBytes(32));
    await tagCall('put', { t, o, w: door.w, x: doorPub(door), days: days || 30 });
    if (cur && !same) {                                     // старый тег гаснет не сразу: по времени не связать старый и новый
      S.tagOld = (S.tagOld || []).concat({ t: cur.t, o: cur.o, door: cur.door, at: now() + (1 + rnd() * 11) * 3600e3 }).slice(-4);
    }
    S.tag = { t, o, door, days, exp: now() + (days || 30) * 864e5, renew: 0 };
    persist(); emit('change');
    return t;
  }
  async function dropTag() {
    const cur = S.tag; if (!cur) return;
    await tagCall('del', { t: cur.t, o: cur.o });
    S.tag = null; delQueues('door:' + cur.door.r, [cur.door.r]).catch(() => {});
    persist(); emit('change');
  }
  async function tagTick() {
    const cur = S.tag;
    if (cur && cur.days && cur.exp < now()) { S.tag = null; delQueues('door:' + cur.door.r, [cur.door.r]).catch(() => {}); emit('change'); }
    else if (cur && !cur.days && cur.exp - now() < 10 * 864e5 && now() - (cur.renew || 0) > 864e5) {
      cur.renew = now();
      try { await tagCall('put', { t: cur.t, o: cur.o, w: cur.door.w, x: doorPub(cur.door), days: 30 }); cur.exp = now() + 30 * 864e5; } catch {}
    }
    for (const old of [...(S.tagOld || [])]) if (old.at < now()) {
      try { await tagCall('del', { t: old.t, o: old.o }); delQueues('door:' + old.door.r, [old.door.r]).catch(() => {}); S.tagOld = S.tagOld.filter(x => x !== old); } catch {}
    }
  }
  function onKnock(door, wire) {
    const m = openKnock(door, wire);
    if (!m || m.t !== 'knock' || !isBundle(m.b) || !isTok(m.i) || typeof m.inv !== 'string' || !m.inv || m.inv.length > 32 || !textOk(m.x) || m.x.length > 300) return;
    if (m.b === me() || S.blocked.includes(m.b) || (S.ch[m.b] && S.ch[m.b].st === 'ready')) return;
    let proven = false;
    if (m.a !== undefined) {
      try { proven = hex(knockMac(x25519.getSharedSecret(unb64(door.xk), unb64(m.b).slice(0, X_PUB)), unb64(doorPub(door)), m)) === hex(unb64(m.a)); } catch {}
      if (!proven) return;                                   // доказательство есть, но не сошлось: подделка
    } else if (contacts.find(m.b) || S.ch[m.b]) return;      // руна до выпуска 72 доказательства не шлёт; от имени знакомого без него не верим
    if ((S.knocked || []).includes(m.inv)) return;           // повтор заявки, которую уже видели
    S.knocked = (S.knocked || []).concat(m.inv).slice(-500);
    S.knocks = S.knocks || {};
    const k = { b: m.b, i: m.i, inv: m.inv, x: m.x, nm: cleanName(m.nm), ab: typeof m.ab === 'string' ? m.ab.replace(/\s+/g, ' ').trim().slice(0, 140) : '',
      av: Number.isInteger(m.av) && m.av >= 1 && m.av <= 255 ? m.av : 0, ts: now(), tag: door === (S.tag && S.tag.door) ? S.tag.t : '', ok: proven ? 1 : 0 };
    S.knocks[m.b] = k;
    const all = Object.values(S.knocks).sort((a, b) => a.ts - b.ts);
    while (all.length > KNOCK_MAX) delete S.knocks[all.shift().b];
    emit('knock', m.b);
  }
  // Постучаться по тегу. Ни «доставлено», ни «прочитано»: по тегу нельзя проверить, жив ли человек и сидит ли он в руне.
  // pin — отпечаток двери из ссылки или qr: не сошёлся — тег на сервере подменили, заявку не шлём
  async function knock(tag, text, pin) {
    const t = normTag(tag), bad = tagErr(t); if (bad) throw new Error(bad);
    if (!textOk(text) || text.length > 300) throw new Error('первое сообщение — до 300 знаков');
    if (S.tag && S.tag.t === t) throw new Error('это твой собственный тег');
    if (!S.enabled) await enable();
    const d = await tagCall('get', { t });
    let pub = null; try { pub = d.w && isTok(d.w) && typeof d.x === 'string' ? unb64(d.x) : null; } catch {}
    if (!pub || pub.length !== X_PUB + KEM_EK) throw new Error('такого тега нет или его срок вышел');
    if (pin && pinOf('runa-door-pin-v1', pub) !== pin) throw new Error('ключ этого тега на сервере не тот, что в ссылке: ссылка старая или тег подменили. попроси у человека новую ссылку другим путём');
    const s = b64u(randomBytes(16)), body = { t: 'knock', b: me(), i: S.inbox.w, inv: s, x: text };
    if (S.name) body.nm = S.name; if (S.about) body.ab = S.about; if (S.ava && S.ava.n) body.av = S.ava.n;
    body.a = b64(knockMac(x25519.getSharedSecret(identity().xPriv, pub.slice(0, X_PUB)), pub, body));
    const KROOM = BUCKETS[0] - X_PUB - KEM_CT - NONCE - TAG - 4;
    if (te.encode(JSON.stringify(body)).length > KROOM) delete body.ab;   // «о себе» он увидит и потом, в профиле
    if (te.encode(JSON.stringify(body)).length > KROOM) throw new Error('сообщение не помещается в заявку: напиши короче');
    const wire = sealKnock(pub, te.encode(JSON.stringify(body)));
    S.myInv[s] = { exp: now() + KNOCK_TTL, tag: t, x: text, ts: now(), k: later({ w: d.w, wire: b64(wire) }) };
    S.post = (S.post || []).concat({ w: d.w, wire: b64(wire) });
    persist(); emit('change');
  }
  async function acceptKnock(b, name) {
    const k = (S.knocks || {})[b]; if (!k) return;
    contacts.add(cleanName(name) || k.nm || 'контакт ' + chatId(b).slice(0, 4), b, k.i);
    if (!S.ch[b]) await openChannel(b, k.i, null, { inv: k.inv });
    const id = chatId(b), ch = S.ch[b];
    if (k.ok) addHist(id, { id: rid(), ts: k.ts, x: k.x, rs: 1 });   // неподтверждённый текст не кладём в чат под чужим отпечатком
    if (ch) sendProfile(ch, true);
    delete S.knocks[b];
    persist(); emit('contacts'); emit('change');
    return id;
  }
  function declineKnock(b, block) { if (!S.knocks) return; delete S.knocks[b]; if (block) setBlocked(b, true); persist(); emit('change'); }
  const sentKnocks = () => Object.entries(S.myInv).filter(([, v]) => v.tag && v.exp > now()).map(([s, v]) => ({ s, tag: v.tag, x: v.x, ts: v.ts }));
  function cancelKnock(s) { if (S.myInv[s] && S.myInv[s].tag) { delete S.myInv[s]; persist(); emit('change'); } }
  function setAbout(t) { S.about = typeof t === 'string' ? t.replace(/\s+/g, ' ').trim().slice(0, 140) : ''; profileLater(); persist(); emit('change'); }

  // ---------- одноразовые коды ----------
  function purgeInv() { for (const [k, v] of Object.entries(S.myInv)) if (!(v.exp > now())) delete S.myInv[k]; }
  let prep = null;                                     // код и его ключи, посчитанные заранее (только в памяти): по «+» код готов сразу
  function prepareInvite() {
    if (prep || typeof scrypt !== 'function') return prep;
    const code = newInviteCode(randomBytes);
    const p = inviteKeys(code, scrypt, invLogN).then(k => ({ code, id: k.id, key: k.key }));
    prep = p;
    p.catch(() => { if (prep === p) prep = null; });
    return p;
  }
  async function createInvite() {
    if (!S.enabled) await enable();
    purgeInv();
    const ready = prep || prepareInvite();
    if (!ready) throw new Error('нет scrypt: коды приглашения недоступны');
    prep = null;
    const { code, id, key } = await ready, sec = b64u(randomBytes(16));
    setTimeout(() => { try { prepareInvite(); } catch {} }, 1500);
    const body = { v: 1, b: me(), i: S.inbox.w, s: sec };    // имени тут нет: оно придёт по каналу (см. ready → sendProfile)
    const nonce = randomBytes(NONCE);
    const box = cat(nonce, chacha20poly1305(key, nonce, INV_AAD).encrypt(block(te.encode(JSON.stringify(body)), INV_SIZE - NONCE - TAG)));
    S.myInv[sec] = { exp: now() + INV_ACCEPT };
    persist();
    await laneNet(once()).invPut(id, b64(box));
    return { code, until: now() + INV_LIVE };
  }
  async function redeemInvite(code) {
    code = String(code || '').replace(/\D/g, '');
    if (code.length !== CODE_LEN) throw new Error('в коде ' + CODE_LEN + ' цифр');
    if (!S.enabled) await enable();
    const { id, key } = await inviteKeys(code, scrypt, invLogN), d = await laneNet(once()).invTake(id);
    if (!d) throw new Error('код не найден: он истёк, уже использован или набран с ошибкой. если код точно верный — у одного из вас старая версия руны: закройте её и откройте снова');
    let v;
    try { const w = unb64(d); v = JSON.parse(td.decode(unblock(chacha20poly1305(key, w.slice(0, NONCE), INV_AAD).decrypt(w.slice(NONCE))))); }
    catch { throw new Error('приглашение повреждено'); }
    if (!v || !shallow(v) || !isBundle(v.b) || !isTok(v.i) || typeof v.s !== 'string' || v.s.length > 32) throw new Error('приглашение повреждено');
    if (v.b === me()) throw new Error('это твой собственный код');
    const name = cleanName(v.nm) || 'контакт ' + chatId(v.b).slice(0, 4);
    contacts.add(name, v.b, v.i, true);
    // код уже сгорел на сервере: секрет запоминаем до первого сообщения, иначе сбой сети сделал бы приглашение бесполезным
    if (!S.ch[v.b]) { S.joins[v.b] = v.s; persist(); }
    emit('contacts');
    try { if (!S.ch[v.b]) await openChannel(v.b, v.i, null); }
    catch { throw new NetError('нет связи. контакт «' + name + '» сохранён: напиши ему из «контактов», когда появится сеть'); }
    persist(); emit('change');
    return { id: chatId(v.b), name };
  }
  // имя и аватар дойдут до каждого вместе с твоим следующим сообщением ему (см. extras), а не рассылкой по всем сразу
  const profileLater = () => { for (const ch of Object.values(S.ch)) if (contacts.find(ch.peer)) ch.pfDirty = true; };
  function setName(n) { S.name = cleanName(n); profileLater(); persist(); }
  function setAvatar(a) {
    if (!avaOk(a === undefined ? null : a)) throw new Error('эта картинка не подходит');
    S.ava = normAva(a); profileLater(); persist(); emit('change');
  }

  // ---------- отправка ----------
  const rid = () => hex(randomBytes(8));
  async function sendTo(peer, body) {                        // body: {x} или {n}, и q — ответ
    const ch = S.ch[peer] || await openChannel(peer, (contacts.find(peer) || {}).mail);
    const id = rid(), ts = now(), id2 = chatId(peer), e = expiry(), q = quoteOk(body.q) ? body.q : null;
    const core = body.x !== undefined ? { x: body.x } : { n: body.n };
    pushTo(ch, Object.assign({ t: body.x !== undefined ? 'm' : 's', id, ts }, core, e ? { e } : {}, q ? { q: { id: q.id } } : {}));
    addHist(id2, takeQuote(Object.assign({ id, me: true, ts, st: 'wait' }, core), q));
    persist(); emit('message', id2);
    return id;
  }
  async function startChat(peer) { await openChannel(peer, (contacts.find(peer) || {}).mail); persist(); emit('change'); }
  const sendText = (peer, x, q) => { if (!textOk(x)) throw new Error('пустое или слишком длинное сообщение'); return sendTo(peer, { x, q }); };
  const sendSticker = (peer, n, q) => { if (!stickerOk(n)) throw new Error('нет такого стикера'); return sendTo(peer, { n, q }); };
  // удалить сообщение: у себя — любое; у обоих — только своё (собеседнику уходит просьба стереть, он её проверяет)
  function deleteMessage(id, mid, both, mine, from) {
    const h = histOf(id), i = h.findIndex(x => x.id === mid && !x.sys && !!x.me === !!mine && (x.from || null) === (from || null)); if (i < 0) return;
    const item = h[i]; h.splice(i, 1); saveHist(id);
    if (item.me && item.f && item.up) both = true;           // недоотправленный файл: у получателя не должно остаться полфайла
    if (!item.me && item.f && S.rf[item.f.i]) {              // недокачанный: просим отправителя не тратить трафик дальше
      const c = S.ch[S.rf[item.f.i].p]; if (c && c.st === 'ready') pushTo(c, { t: 'fc', f: item.f.i });
    }
    dropFile(item);
    if (both && item.me) {
      if (S.groups[id]) toAll(S.groups[id], { t: 'gd', g: id, id: mid });
      else { const ch = Object.values(S.ch).find(c => chatId(c.peer) === id); if (ch) pushTo(ch, { t: 'd', id: mid }); }
    }
    persist(); emit('message', id);
  }
  async function deleteChat(peer) {
    const ch = S.ch[peer];
    if (ch) {
      // «пока» уходит обычным ритмом из общей очереди отложенного (S.post), а не отдельной пачкой: всплеск был бы приметой
      if (ch.st === 'ready' && ch.tx) { const n0 = ch.out.length; encode(ch, { t: 'bye' }); S.post = (S.post || []).concat(ch.out.splice(n0).map(x => ({ w: x.w, wire: x.wire })));
        if (S.post.length > 64) S.post = S.post.slice(-64); }
      try { await delQueues('ch:' + ch.peer, queuesOf(ch)); } catch {}
      delete S.ch[peer];
    }
    for (const x of histOf(chatId(peer))) dropFile(x);
    for (const [fid, r] of Object.entries(S.rf)) if (r.p === peer && r.c === chatId(peer)) dropFile({ f: { i: fid } });
    hist.delete(chatId(peer)); store.remove(HIST_PREFIX + chatId(peer)); uiForget(chatId(peer));
    persist(); emit('change');
  }

  // ---------- файлы: свой ключ, куски по 4 КБ в грузовую очередь, сборка и проверка на устройстве ----------
  const nChunks = s => Math.ceil(s / FILE_CHUNK);
  const partKey = (fid, i) => 'p:' + fid + ':' + String(i).padStart(PART_DIGITS, '0');
  const unhex = s => Uint8Array.from(s.match(/../g), x => parseInt(x, 16));
  const u32 = i => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, i); return b; };
  const chunkNonce = i => cat(new Uint8Array(NONCE - 4), u32(i));   // ключ у каждого файла свой, номер куска не повторяется
  const okB64 = (s, n) => { try { return typeof s === 'string' && s.length < 64 && unb64(s).length === n; } catch { return false; } };
  const dimOk = v => v === undefined || (Number.isInteger(v) && v > 0 && v <= 30000);
  function fileOk(f) {
    return !!f && typeof f === 'object' && !Array.isArray(f) && typeof f.i === 'string' && FILE_RE.test(f.i) && isKey(f.k)
      && Number.isInteger(f.s) && f.s > 0 && f.s <= FILE_MAX && okB64(f.hs, 32) && FILE_KINDS.includes(f.kd)
      && (f.nm === undefined || (typeof f.nm === 'string' && f.nm.length <= 200))
      && (f.m === undefined || (typeof f.m === 'string' && MIME_RE.test(f.m)))
      && dimOk(f.w) && dimOk(f.hh) && (f.d === undefined || (typeof f.d === 'number' && f.d >= 0 && f.d < 864e3))
      && (f.t === undefined || (typeof f.t === 'string' && f.t.length <= 8000 && THUMB_RE.test(f.t) && smallPic(f.t)));
  }
  // в историю — только то, что показывают: без ключа файла и хэша
  const localF = f => { const o = { i: f.i, s: f.s, kd: f.kd }; for (const k of ['nm', 'm', 'w', 'hh', 'd', 't']) if (f[k] !== undefined) o[k] = k === 'nm' ? (cleanFileName(f.nm) || 'файл') : f[k]; return o; };
  const bits = r => (r.bm ? unb64(r.bm) : new Uint8Array(Math.ceil(r.n / 8)));
  const has = (b, i) => !!(b[i >> 3] & (1 << (i & 7)));
  const progressed = new Set();                               // чаты, где за этот такт сдвинулась полоска загрузки

  async function incomingFile(ch, cid, m, from) {
    const fid = m.f.i;
    if (Object.prototype.hasOwnProperty.call(S.rf, fid) || histOf(cid).some(x => x.f && x.f.i === fid)) return;   // повтор заголовка после сброса канала
    let taken = false; try { taken = (await blobs.keys('f:' + fid)).length > 0; } catch {}
    if (taken) { doneFile(fid); return; }                     // чужой номер файла не перезапишет наш
    if (Object.values(S.rf).filter(r => r.p === ch.peer).length >= RF_PER_PEER) { doneFile(fid); return; }   // не больше 8 недокачанных от одного
    const item = takeQuote(takeExpiry({ id: m.id, me: false, ts: now(), f: localF(m.f) }, m.e), m.q);
    if (from) item.from = from; else item.sent = timeOk(m.ts);
    if (m.x !== undefined) item.x = m.x;
    if (!addHist(cid, item)) return;
    S.rf[fid] = { p: ch.peer, c: cid, id: m.id, k: m.f.k, n: nChunks(m.f.s), s: m.f.s, hs: m.f.hs, bm: '', got: 0, ts: now(), at: now() };
    if (from) { const g = S.groups[cid]; if (g) g.unread = (g.unread || 0) + 1; } else ch.unread = (ch.unread || 0) + 1;
    emit('message', cid);
  }
  // Кусок из грузовой очереди: [0xf1][номер файла 8][номер куска 4][шифр]. Чужой, лишний или битый — молча мимо.
  // Сервер показывает каждое сообщение со случайной задержкой (0–8 с, мера против сопоставления по времени), поэтому кусок
  // бывает виден раньше заголовка. Такой не выбрасываем и не подтверждаем ('later'): он полежит на сервере до 2 минут.
  const early = new Map();                                    // кусок → когда впервые увидели без заголовка
  const doneFile = fid => { S.fdone = (S.fdone || []).filter(x => x !== fid).concat(fid).slice(-300); };
  async function onChunk(ch, blob, qid) {
    if (blob.length < 13 + TAG || blob[0] !== FILE_PKT) return;
    const fidB = blob.slice(1, 9), fid = hex(fidB), i = new DataView(blob.buffer, blob.byteOffset + 9, 4).getUint32(0);
    const r = Object.prototype.hasOwnProperty.call(S.rf, fid) ? S.rf[fid] : null;
    if (!r) {
      if ((S.fdone || []).includes(fid) || !qid) return;      // файл уже собран, удалён или отвергнут: лишний кусок
      if (early.size > 4000) early.clear();
      const t0 = early.get(qid) || now(); early.set(qid, t0);
      if (now() - t0 < 120e3) return 'later';
      early.delete(qid); return;
    }
    if (qid) early.delete(qid);
    if (r.p !== ch.peer || i >= r.n) return;
    const b = bits(r); if (has(b, i)) return;
    let data; try { data = chacha20poly1305(unb64(r.k), chunkNonce(i), cat(FILE_AAD, fidB, u32(i))).decrypt(blob.slice(13)); } catch { return; }
    if (data.length !== (i < r.n - 1 ? FILE_CHUNK : r.s - (r.n - 1) * FILE_CHUNK)) return;
    try { await blobs.put(partKey(fid, i), data); } catch { emit('full'); return; }   // нет места: кусок попросим потом ещё раз
    b[i >> 3] |= 1 << (i & 7); r.bm = b64(b); r.got++; r.at = now(); progressed.add(r.c);
    if (r.got >= r.n) { try { await finishFile(fid); } catch { /* хранилище споткнулось: соберём в следующем такте (repairCheck) */ } }
  }
  // Куски файла на месте — собрать и сверить хэш: 'ok', 'bad' (файл не тот) или 'part' (кусков на диске не хватает)
  async function assemble(fid, n, size, hs) {
    if ((await blobs.keys('f:' + fid)).length) return 'ok';   // уже собран (сбой между сборкой и сохранением)
    if ((await blobs.keys('p:' + fid + ':')).length < n) return 'part';
    const bytes = cat(...await blobs.list('p:' + fid + ':')), good = bytes.length === size && b64(sha256(bytes)) === hs;
    if (good) await blobs.put('f:' + fid, bytes);
    blobs.delPrefix('p:' + fid + ':').catch(() => {});
    return good ? 'ok' : 'bad';
  }
  async function finishFile(fid) {
    const r = S.rf[fid]; if (!r) return;
    const it = histOf(r.c).find(x => !x.me && x.f && x.f.i === fid);
    const done = () => {
      delete S.rf[fid]; doneFile(fid);
      if (it) { it.f.ok = 1; saveHist(r.c); const c = S.ch[r.p]; if (c && S.receipts !== false) c.ack.push(it.id); }   // «доставлено» — когда файл целиком
      emit('message', r.c); emit('file', fid);
    };
    const how = await assemble(fid, r.n, r.s, r.hs);
    if (how === 'part') {                                     // куски пропали с диска: отметим, каких нет, и попросим их снова
      const keys = await blobs.keys('p:' + fid + ':');
      const b = new Uint8Array(Math.ceil(r.n / 8)); let got = 0;
      for (const k of keys) { const i = +k.slice(k.lastIndexOf(':') + 1); if (i < r.n && !has(b, i)) { b[i >> 3] |= 1 << (i & 7); got++; } }
      r.bm = b64(b); r.got = got; r.at = 0; return;
    }
    if (how === 'bad') {                                      // куски сошлись, а файл не тот: такой не показываем
      if (it) { it.f.bad = 1; saveHist(r.c); }
      delete S.rf[fid]; doneFile(fid); emit('message', r.c); return;
    }
    done();
  }
  // Дозапрос: кусков давно нет, а собеседник за это время что-то присылал — значит, они потерялись (очередь пропала).
  // Молчит — он просто не в сети, ждём. Через 30 дней без движения недокачанное забываем.
  async function repairCheck() {
    for (const [fid, r] of Object.entries(S.rf)) {
      const ch = S.ch[r.p];
      if (r.at && now() - r.at > 30 * 864e5) { const it = histOf(r.c).find(x => !x.me && x.f && x.f.i === fid); if (it) { it.f.gone = 1; saveHist(r.c); } delete S.rf[fid]; blobs.delPrefix('p:' + fid + ':').catch(() => {}); continue; }
      if (r.got >= r.n) { try { await finishFile(fid); } catch {} continue; }   // всё пришло, а сборка тогда не удалась — пробуем каждый такт
      if (!ch || ch.st !== 'ready' || now() - (r.at || 0) < REPAIR_MS || now() - (r.rq || 0) < REPAIR_MS) continue;
      if ((r.at && !(ch.lastRx > r.at)) || (careful(ch) && !speaking(ch))) continue;
      const b = bits(r), miss = [];
      for (let i = 0; i < r.n && miss.length < 64; i++) if (!has(b, i)) { const l = miss[miss.length - 1]; if (l && l[1] === i - 1) l[1] = i; else miss.push([i, i]); }
      if (!miss.length) { await finishFile(fid); continue; }
      r.rq = now();
      pushTo(ch, { t: 'fr', f: fid, r: miss });
    }
  }
  // просьба прислать куски ещё раз: только тому, кому мы этот файл и отправляли, и только пока он у нас есть
  function resendFile(ch, fid, ranges) {
    let own = histOf(chatId(ch.peer)).find(x => x.me && x.f && x.f.i === fid), gid = null;
    if (!own) for (const g of Object.values(S.groups)) {
      if (!g.m[ch.peer]) continue;
      const x = histOf(g.id).find(y => y.me && y.f && y.f.i === fid); if (x) { own = x; gid = g.id; break; }
    }
    if (!own || !own.fk) return;
    const n = nChunks(own.f.s);
    const rs = ranges.filter(r => Array.isArray(r) && r.length === 2 && Number.isInteger(r[0]) && Number.isInteger(r[1]) && r[0] >= 0 && r[0] <= r[1] && r[1] < n).slice(0, 64);
    if (!rs.length) return;
    ch.upl = ch.upl || [];
    let u = ch.upl.find(x => x.f === fid);
    if (!u) { u = { f: fid, k: own.fk, n, st: 'data', nx: n, rs: [], id: own.id, g: gid || undefined, p: null }; ch.upl.push(u); }
    u.rs = u.rs.concat(rs).slice(0, 64);
  }
  function queueUpload(ch, payload) {
    ch.upl = ch.upl || [];
    if (ch.upl.some(u => u.f === payload.f.i)) return;
    const n = nChunks(payload.f.s);
    ch.upl.push({ f: payload.f.i, k: payload.f.k, n, st: 'hold', nx: 0, rs: [], id: payload.id, g: payload.g, p: payload, pad: padCount(n) - n });
  }
  // заголовок уходит, только когда у собеседника есть грузовая очередь: старая руна без неё файл всё равно не поймёт
  function releaseHeaders() {
    for (const ch of Object.values(S.ch)) for (const u of ch.upl || []) {
      if (u.st !== 'hold' || !u.p || ch.st !== 'ready' || !ch.tx) continue;
      if (ch.txb) { encode(ch, u.p, u.f); extras(ch); u.st = 'head'; }
      else if (now() - (ch.qbrAt || 0) > 60e3) { ch.qbrAt = now(); pushTo(ch, { t: 'qbr' }); }   // попросить грузовую — вместе с отправкой файла
    }
  }
  const fileCache = new Map();                                // файлы, которые сейчас уходят: не читать диск на каждый кусок
  async function fileBytes(fid) {
    if (fileCache.has(fid)) return fileCache.get(fid);
    const b = await blobs.get('f:' + fid);
    if (b) { fileCache.set(fid, b); while (fileCache.size > 6) fileCache.delete(fileCache.keys().next().value); }
    return b;
  }
  function nextIdx(u, j) {
    if (u.nx + j < u.n) return u.nx + j;
    j -= Math.max(0, u.n - u.nx);
    for (const [a, b] of u.rs) { if (j <= b - a) return a + j; j -= b - a + 1; }
    return -1;
  }
  async function chunkPacket(ch, u, idx) {
    const bytes = await fileBytes(u.f);
    if (!bytes) { lostUpload(u.f); return null; }
    const fidB = unhex(u.f), ct = chacha20poly1305(unb64(u.k), chunkNonce(idx), cat(FILE_AAD, fidB, u32(idx))).encrypt(bytes.subarray(idx * FILE_CHUNK, (idx + 1) * FILE_CHUNK));
    return { ch, u, idx, w: ch.txb.w, wire: wrap(unb64(ch.txb.k), cat(Uint8Array.of(FILE_PKT), fidB, u32(idx), ct)) };
  }
  const realLeft = u => Math.max(0, u.n - u.nx) + u.rs.reduce((a, [x, y]) => a + y - x + 1, 0);
  // по куску от каждой загрузки по кругу: десять фото уходят вместе, а не одно за другим.
  // Настоящие куски кончились — дополнение до корзины: случайные 4 КБ в ту же грузовую очередь (получатель их отбросит)
  async function planChunks(order, picks, K) {
    const ups = [];
    for (const ch of order) if (ch.st === 'ready' && ch.txb) for (const u of ch.upl || []) if (u.st === 'data') ups.push([ch, u, 0]);
    for (let more = true; more && picks.length < K;) {
      more = false;
      for (const e of ups) {
        if (picks.length >= K) break;
        const [ch, u] = e, idx = nextIdx(u, e[2]);
        if (idx < 0) {
          if (e[2] - realLeft(u) >= (u.pad || 0)) continue;
          picks.push({ ch, u, pad: true, w: ch.txb.w, wire: randomBytes(BUCKETS[0]) }); e[2]++; more = true; continue;
        }
        const pk = await chunkPacket(ch, u, idx);
        if (!pk) { e[2] = Infinity; continue; }
        e[2]++; picks.push(pk); more = true;
      }
    }
  }
  const ownCid = (ch, u) => u.g || chatId(ch.peer);
  function chunkSent(p, dirty) {
    const { ch, u, idx } = p;
    if (p.pad) { u.pad = Math.max(0, (u.pad || 0) - 1); if (!u.pad && !realLeft(u)) ch.upl = ch.upl.filter(x => x !== u); return; }
    if (idx === u.nx && u.nx < u.n) {
      u.nx++;
      if (u.p) { const cid = ownCid(ch, u), x = histOf(cid).find(y => y.me && y.id === u.id); if (x && x.up) { x.up.done++; dirty.add(cid); } }
    } else if (u.rs.length && u.rs[0][0] === idx) { u.rs[0][0]++; if (u.rs[0][0] > u.rs[0][1]) u.rs.shift(); }
    if (u.nx >= u.n && !u.rs.length) {                       // настоящие куски ушли: «отправлено»; дополнение дойдёт следом
      if (!u.pad) ch.upl = ch.upl.filter(x => x !== u);
      uploadsChanged(u.f, ownCid(ch, u));
    }
  }
  // загрузок этого файла больше нет: сообщение «отправлено», файл из памяти выгружаем
  function uploadsChanged(fid, cid) {
    const left = Object.values(S.ch).flatMap(c => c.upl || []).filter(u => u.f === fid && realLeft(u) > 0);
    if (!left.length) fileCache.delete(fid);
    if (left.some(u => u.p) || !cid) return;
    const x = histOf(cid).find(y => y.me && y.f && y.f.i === fid);
    if (x && x.up) { delete x.up; if (x.st === 'wait') x.st = 'sent'; saveHist(cid); emit('message', cid); }
  }
  function lostUpload(fid) {                                  // файла на устройстве больше нет (перенос, очистка): отправлять нечего
    for (const c of Object.values(S.ch)) if (c.upl && c.upl.some(u => u.f === fid)) {
      const gone = c.upl.filter(u => u.f === fid); c.upl = c.upl.filter(u => u.f !== fid);
      for (const u of gone) { const cid = ownCid(c, u), x = histOf(cid).find(y => y.me && y.f && y.f.i === fid); if (x) { x.f.lost = 1; delete x.up; saveHist(cid); emit('message', cid); } }
    }
  }
  // сообщение с файлом удалено (кем угодно и как угодно): никаких следов — ни загрузок, ни кусков, ни файла
  function dropFile(x) {
    if (!x || !x.f || typeof x.f.i !== 'string') return;
    const fid = x.f.i;
    if (x.me) for (const c of Object.values(S.ch)) if (c.upl) c.upl = c.upl.filter(u => u.f !== fid);
    if (x.me) for (const g of Object.values(S.groups)) if (g.later) g.later = g.later.filter(([, p]) => !(p.f && typeof p.f === 'object' && p.f.i === fid));
    if (S.rf[fid]) doneFile(fid);
    delete S.rf[fid]; feeds.files.drop(fid);
    fileCache.delete(fid);
    blobs.del('f:' + fid).catch(() => {}); blobs.delPrefix('p:' + fid + ':').catch(() => {});
  }
  function prepFile(prep) {
    if (!prep || !(prep.bytes instanceof Uint8Array) || !prep.bytes.length || prep.bytes.length > FILE_MAX || !FILE_KINDS.includes(prep.kd)) throw new Error('этот файл не подходит');
    const f = { i: rid(), k: b64(randomBytes(32)), s: prep.bytes.length, hs: b64(sha256(prep.bytes)), kd: prep.kd };
    if (prep.nm) f.nm = cleanFileName(prep.nm) || 'файл';
    if (typeof prep.m === 'string' && MIME_RE.test(prep.m)) f.m = prep.m;
    for (const k of ['w', 'hh']) if (prep[k] !== undefined && dimOk(prep[k])) f[k] = prep[k];
    if (typeof prep.d === 'number' && prep.d >= 0 && prep.d < 864e3) f.d = Math.round(prep.d * 10) / 10;
    if (typeof prep.t === 'string' && prep.t.length <= 8000 && THUMB_RE.test(prep.t)) f.t = prep.t;
    return f;
  }
  async function storeOwn(f, bytes) {
    try { await blobs.put('f:' + f.i, bytes); } catch { throw new StorageFull('память заполнена'); }
    fileCache.set(f.i, bytes);
  }
  // prep — уже очищенный файл из интерфейса: {bytes, kd, nm, m, w, hh, d, t}
  async function sendFile(peer, prep, x, q) {
    if (x !== undefined && x !== '' && !textOk(x)) throw new Error('подпись слишком длинная');
    const f = prepFile(prep);
    const ch = S.ch[peer] || await openChannel(peer, (contacts.find(peer) || {}).mail);
    await storeOwn(f, prep.bytes);
    const id = rid(), ts = now(), cid = chatId(peer), e = expiry(), qq = quoteOk(q) ? q : null;
    pushTo(ch, Object.assign({ t: 'mf', id, ts, f }, x ? { x } : {}, e ? { e } : {}, qq ? { q: { id: qq.id } } : {}));
    addHist(cid, takeQuote(Object.assign({ id, me: true, ts, st: 'wait', f: localF(f), fk: f.k, up: { done: 0, total: nChunks(f.s) } }, x ? { x } : {}), qq));
    persist(); emit('message', cid);
    return id;
  }
  async function sendGroupFile(gid, prep, x, q) {
    const g = S.groups[gid]; if (!g) throw new Error('нет группы');
    if (x !== undefined && x !== '' && !textOk(x)) throw new Error('подпись слишком длинная');
    const f = prepFile(prep), peers = peersOf(g);
    await storeOwn(f, prep.bytes);
    const mid = rid(), ts = now(), e = expiry(), qq = quoteOk(q) ? q : null;
    toAll(g, Object.assign({ t: 'gm', g: gid, id: mid, ts, f }, x ? { x } : {}, e ? { e } : {}, qq ? { q: { id: qq.id } } : {}));
    const item = Object.assign({ id: mid, me: true, ts, st: peers.length ? 'wait' : 'sent', total: peers.length, f: localF(f), fk: f.k }, x ? { x } : {});
    if (peers.length) item.up = { done: 0, total: nChunks(f.s) * peers.length };
    addHist(gid, takeQuote(item, qq));
    persist(); emit('message', gid);
    return mid;
  }
  async function getFile(fid) { return typeof fid === 'string' && FILE_RE.test(fid) ? (fileCache.get(fid) || await blobs.get('f:' + fid)) : null; }
  const incoming = fid => { const r = typeof fid === 'string' && Object.prototype.hasOwnProperty.call(S.rf, fid) ? S.rf[fid] : null; return r ? { got: r.got, n: r.n } : feeds.files.progress(fid); };
  // Грузовая очередь приходит в рукопожатии. Если её нет (чат заведён старой руной) — собеседник просит «qbr», когда
  // у него есть для нас файл: просьба уходит вместе с этим действием, ответ — как отчёт. Пропала у нас — сообщаем заново.
  async function ensureBulk() {
    for (const ch of Object.values(S.ch)) if (ch.wantBulk && ch.st === 'ready' && ch.tx && (!careful(ch) || speaking(ch))) {
      ch.wantBulk = false;
      if (!ch.rxb) { ch.rxb = await newRx(ch.peer); ch.rxbAt = now(); }
      encode(ch, { t: 'qb', w: ch.rxb.w, k: ch.rxb.k });
      return;
    }
  }

  // ---------- один такт: K пакетов (настоящие, куски файлов, шум), опрос на K, сохранение, подтверждение ----------
  function setSent(item) {
    if (!item.id) return;
    const id = item.g && S.groups[item.g] ? item.g : null;
    for (const c of Object.values(S.ch)) if (c.out.includes(item) || c.peer) {
      const h = histOf(id || chatId(c.peer)), x = h.find(y => y.me && y.id === item.id);
      if (x) { if (x.st === 'wait') { x.st = 'sent'; saveHist(id || chatId(c.peer)); emit('message', id || chatId(c.peer)); } return; }
    }
  }
  let flushChain = Promise.resolve(), slotN = 0;
  function flushAll(all, files) {                             // по одной: два параллельных прохода отправили бы и выбросили не то
    const run = () => (all ? flushEverything(files) : lanesOn ? 0 : flushOnce());   // на дорожках каждая отправляет сама, см. laneSend
    const p = flushChain.then(run, run);
    flushChain = p.catch(() => {});
    return p;
  }
  // итог записи готового пакета: true — ушёл, 'reset' — канал заведён заново, false — попробуем в другой такт
  async function settleOut(ch, it, res) {
    if (res === 'gone' && ch.st === 'out' && it.w === ch.inbox) { ch.stale = true; emit('change'); }   // код устарел: скажем пользователю
    if (res === 'gone' && ch.st === 'ready' && ch.tx && it.w === ch.tx.w && ++ch.txGone >= 10) { await resetChannel(ch); persist(); emit('change'); return 'reset'; }
    if (res !== 'ok') return false;
    ch.txGone = 0;
    const i = ch.out.indexOf(it); if (i >= 0) ch.out.splice(i, 1);
    setSent(it);
    if (it.fh) { const u = (ch.upl || []).find(x => x.f === it.fh); if (u && u.st === 'head') u.st = 'data'; }
    return true;
  }
  function settleChunk(p, res, dirty) {
    if (res === 'ok') { chunkSent(p, dirty); return true; }
    if (res === 'gone' && p.ch.txb && p.w === p.ch.txb.w) p.ch.txb = null;   // грузовой очереди собеседника нет: ждём, пока он заведёт новую
    return false;
  }
  function saveDirty(dirty) { for (const cid of dirty) { saveHist(cid); emit('progress', cid); } }
  async function sendPicks(picks) {
    settled();
    if (lanesOn) {                                            // сюда попадают только куски файлов из flushNow
      const out = [];
      for (const p of picks) out.push(await laneNet(keyOfW(p)).send(p.w, p.wire).catch(() => 'err'));
      return out;
    }
    if (picks.length === 1 && slots() === 1) return [await net.send(picks[0].w, picks[0].wire)];
    const std = [], out = new Array(picks.length);
    picks.forEach((p, i) => { if (p.wire.length === BUCKETS[0]) std.push(i); });
    if (std.length) { const r = await net.sendBatch(std.map(i => [picks[i].w, picks[i].wire])); std.forEach((i, j) => { out[i] = r[j]; }); }
    for (let i = 0; i < picks.length; i++) if (out[i] === undefined) { try { out[i] = await net.send(picks[i].w, picks[i].wire); } catch { out[i] = 'err'; } }   // старые пакеты другого размера
    return out;
  }
  function noisePick() {                                      // шум: для сервера неотличим от настоящей записи
    // Часть шума идёт в настоящие очереди живых собеседников (и в грузовые тоже): получатель просто отбросит её.
    // Только тем, кто отвечал за сутки: иначе забили бы очередь того, кто офлайн. С кем идёт живой разговор — тем не нужно.
    const live = Object.values(S.ch).filter(c => c.st === 'ready' && c.tx && c.lastRx && now() - c.lastRx < 864e5 && !isHot(c) && !careful(c));
    if (live.length && rnd() < NOISE_TO_PEER) { const c = live[Math.floor(rnd() * live.length)]; return { noise: 'peer', w: c.txb && rnd() < 0.5 ? c.txb.w : c.tx.w, wire: randomBytes(BUCKETS[0]) }; }
    return { noise: 'own', w: S.noise.w, wire: randomBytes(BUCKETS[0]) };
  }
  // ---------- живой разговор (см. COVER_PKT) ----------
  const hotOK = ch => hotOn && !!ch && ch.st === 'ready' && !!ch.tx && !!ch.pcv && !careful(ch);
  const isHot = ch => hotOK(ch) && now() - (ch.hb || 0) < HOT_MS;
  let hotCount = 0;
  function coverBlob() {
    const b = new Uint8Array(7); b[0] = COVER_PKT; b[1] = 1; b[2] = Math.min(3, Math.max(1, hotCount));   // не точное число: 1, 2 или «3 и больше»
    new DataView(b.buffer).setUint32(3, Math.floor(now() / 1000));
    return b;
  }
  const coverPick = (ch, d) => ({ cover: ch, w: d.w, wire: wrap(unb64(d.k), coverBlob()) });
  // поток затих недавно: раз в ~минуту одиночный заполнитель — вдруг собеседник снова здесь
  const warmDue = ch => hotOK(ch) && !isHot(ch) && ch.hb && now() - ch.hb < WARM_MS && now() >= (ch.pingAt || 0);
  // Доля разговора в такте: r записей, половина в личную очередь собеседника, половина в грузовую — независимо от того, что
  // едет. Внутри: написанное, служебное, куски файлов, остальное — заполнитель. Чужое этот разговор не занимает и наоборот.
  // пакет 4 КБ в base64: только такие идут в долю разговора (неотправленное старого размера уходит общими записями, как раньше)
  const STD64 = 4 * Math.ceil(BUCKETS[0] / 3);
  const inHot = (ch, it) => it.w === ch.tx.w && it.wire.length === STD64;
  async function planHot(ch, r, picks) {
    const dst = [];
    for (let i = 0; i < r; i++) dst.push(ch.txb && i < Math.floor(r / 2) ? ch.txb : ch.tx);
    if (ch.txb && r % 2 && rnd() < 0.5) dst[r - 1] = ch.txb;
    shuffle(dst);
    const items = [];
    for (const want of [true, false]) for (const it of ch.out) {
      if (items.length >= r) break;
      if (!!it.p === want && inHot(ch, it)) items.push({ ch, it, w: it.w, wire: unb64(it.wire), src: ch.tx });
    }
    if (items.length < r && ch.txb) { const cp = []; await planChunks([ch], cp, r - items.length); for (const c of cp) items.push(Object.assign(c, { src: ch.txb })); }
    const out = dst.map((d, i) => {
      const c = items[i];
      if (!c) return coverPick(ch, d);
      if (c.w !== d.w) {                                      // в другую очередь того же собеседника: меняем только внешний слой
        if (!c.pad) c.wire = wrap(unb64(d.k), unwrap(unb64(c.src.k), c.wire));
        c.w = d.w; c.via = d;
      }
      return c;
    });
    picks.push(...out);
  }
  // Ровный ритм: каждый такт ровно K записей одним запросом. Сначала живые разговоры (своя доля у каждого, одна запись всегда
  // остаётся общей), потом написанное человеком, служебное, куски файлов, остаток — шум. Отправка, опрос и их размер не
  // зависят от того, что ты делаешь.
  async function flushOnce() {
    const K = slots(), list = Object.values(S.ch), shift = list.length ? slotN++ % list.length : 0;
    const order = [...list.slice(shift), ...list.slice(0, shift)];   // по кругу: один разговор не занимает все такты
    const picks = [], hot = order.filter(isHot);
    hotCount = hot.length;
    // доля разговора учитывает и собеседника: сколько живых разговоров у него (он присылает это в заполнителе).
    // Тогда к нему приходит не больше K−1 за такт, и опрос на K успевает всё забрать
    let budget = K > 1 ? K - 1 : 0;
    for (const ch of hot) {
      if (budget <= 0) break;
      const r = Math.min(budget, Math.max(1, Math.floor((K - 1) / Math.max(hot.length, ch.ph || 1))));
      try { await planHot(ch, r, picks); budget -= r; } catch { /* сбой одного разговора не останавливает такт */ }
    }
    // Через ретранслятор такт устроен иначе. Большая половина записей (при 5 — три) — «груз»: настоящие или пустышки (запись в очередь, которой
    // нет; ретранслятор её не отличит, а почта не знает, чья она). Вторая половина — «прикрытие»: с вероятностью 1/2 запись в
    // одну из СВОИХ очередей (почта не отличит её от письма собеседника: кто пишет, она не видит), иначе тоже пустышка.
    // Настоящее занимает только места груза, поэтому число записей в свои очереди не зависит от того, пишешь ли ты.
    const P = mixOn ? Math.ceil(K / 2) : K;
    // живой разговор, которому в этом такте не хватило места (их больше K−1), ждёт своей очереди, а не лезет в общие записи
    const general = order.filter(ch => !hot.includes(ch));
    for (const want of [true, false]) for (const ch of order) for (const it of ch.out) {   // части и отчёты рэтчет примет и не по порядку
      if (picks.length >= P) break;
      if (hot.includes(ch) && inHot(ch, it)) continue;       // у живого разговора своя доля
      if (mixOn && it.wire.length !== STD64) continue;        // запечатать можно только пакет 4 КБ
      if (!!it.p === want) picks.push({ ch, it, w: it.w, wire: unb64(it.wire) });
    }
    for (const it of S.post || []) { if (picks.length >= P) break; picks.push({ post: it, w: it.w, wire: unb64(it.wire) }); }   // «пока» удалённым чатам
    if (general.some(uploading)) await feeds.files.plan(picks, P - Math.floor((P - picks.length) / 2));   // файл в чат и файл в группу делят место поровну
    await planChunks(general, picks, P); await feeds.files.plan(picks, P);
    if (mixOn && S.inbox && rnd() < coverP) {
      const dummy = () => ({ noise: 'dummy', w: b64u(randomBytes(32)), wire: randomBytes(BUCKETS[0]) });
      const mine = [S.inbox.w, ...list.flatMap(c => [c.rx && c.rx.w, c.rxb && c.rxb.w])].filter(Boolean);
      while (picks.length < P) picks.push(dummy());
      picks.forEach((p, i) => { p.ord = i; });                // куски файла засчитываются по порядку, а уходят вперемешку
      for (let i = P; i < K; i++) picks.push(rnd() < 0.5 ? { noise: 'self', w: mine[Math.floor(rnd() * mine.length)], wire: randomBytes(BUCKETS[0]) } : dummy());
      shuffle(picks);
    }
    for (const ch of mixOn ? [] : general) {
      if (picks.length >= K) break;
      if (!warmDue(ch) || rnd() >= coverP) continue;
      ch.pingAt = now() + PING_MS * (0.7 + rnd() * 0.6);
      picks.push(coverPick(ch, ch.txb && rnd() < 0.5 ? ch.txb : ch.tx));
    }
    if (!mixOn && S.noise && rnd() < coverP) while (picks.length < K) picks.push(noisePick());
    if (!picks.length) return 0;
    const [sent, noiseBad] = await settlePicks(picks, await sendPicks(picks));
    // очередь шума читается последней (см. tick), поэтому не копится. Меняем её, как и настоящие, примерно раз в 50 минут
    if (noiseBad || (S.noiseN || 0) >= 1000 * K) await renewNoise();
    persist();
    return sent;
  }
  async function renewNoise() { try { const old = S.noise; S.noise = await newQueue('noise'); S.noiseN = 0; delQueues('noise', [old.r]).catch(() => {}); } catch {} }
  async function settlePicks(picks, res) {
    const dirty = new Set(), reset = new Set(); let sent = 0, noiseBad = false;
    for (const i of picks.map((_, i) => i).sort((a, b) => (picks[a].ord || 0) - (picks[b].ord || 0))) {
      const p = picks[i], r = res[i];
      if (p.noise) { if (p.noise === 'own') { S.noiseN = (S.noiseN || 0) + 1; if (r !== 'ok') noiseBad = true; } continue; }
      if (p.cover) continue;                                  // заполнитель ничего не ждёт
      if (p.fu) { if (feeds.files.sent(p, r, dirty)) sent++; continue; }
      if (p.post) { if (r !== 'full') S.post = (S.post || []).filter(x => x !== p.post); continue; }   // ушло или адреса уже нет — больше не пробуем
      if (reset.has(p.ch)) continue;
      if (p.via && r === 'gone') { if (p.via === p.ch.txb) p.ch.txb = null; continue; }   // переложенное не дошло: уйдёт в другой такт
      if (p.u) { if (settleChunk(p, r, dirty)) sent++; continue; }
      const s = await settleOut(p.ch, p.it, r);
      if (s === 'reset') reset.add(p.ch); else if (s) sent++;
    }
    saveDirty(dirty);
    return [sent, noiseBad];
  }
  // всё сразу, мимо ритма: «удалить чат», «выйти из группы» (и тесты). Куски файлов — только если попросили
  async function flushEverything(files) {
    laneHold = true;
    try { while (laneSending) await sleep(5); return await flushNow(files); } finally { laneHold = false; }
  }
  async function flushNow(files) {
    let sent = 0;
    for (const it of [...(S.post || [])]) { const r = await laneNet(keyOfW(it)).send(it.w, unb64(it.wire)); if (r !== 'full') S.post = S.post.filter(x => x !== it); if (r === 'ok') sent++; }
    for (const ch of Object.values(S.ch)) {
      while (ch.out.length) {
        const it = ch.out[0], s = await settleOut(ch, it, await laneNet('ch:' + ch.peer).send(it.w, unb64(it.wire)));
        if (s !== true) break;
        sent++;
        persist();
      }
    }
    while (files) {
      const picks = []; await planChunks(Object.values(S.ch), picks, 16);
      if (!picks.length) break;
      const res = await sendPicks(picks), dirty = new Set(); let any = false;
      picks.forEach((p, i) => { if (settleChunk(p, res[i], dirty)) { any = true; sent++; } });
      saveDirty(dirty); persist();
      if (!any) break;
    }
    return sent;
  }
  // Отчёты «доставлено» и «прочитано» — одним пакетом, в случайный такт: по времени не видно, когда ты читаешь.
  // В ids — всё, что дошло (прочитанное тоже: старая версия руны поймёт хотя бы «доставлено»), в v — что прочитано.
  function receiptOf(ch) {                                    // отчёт из накопленного: ids — дошло, v — из них прочитано
    if (careful(ch)) { ch.ack = []; ch.seenQ = []; ch.rcptDue = 0; return null; }   // осторожному контакту отчёты не уходят вовсе
    const d = S.receipts !== false ? (ch.ack || []) : [], v = S.readRcpt !== false ? (ch.seenQ || []) : [];
    if (!d.length && !v.length) { ch.rcptDue = 0; return null; }
    const rv = v.splice(0, 32), rd = d.splice(0, 32);
    if (!(ch.ack || []).length && !(ch.seenQ || []).length) ch.rcptDue = 0;
    return Object.assign({ t: 'r', ids: [...new Set([...rd, ...rv])] }, rv.length ? { v: rv } : {});
  }
  function sendReceipts() {
    for (const ch of Object.values(S.ch)) {
      if (ch.st !== 'ready') continue;
      if (careful(ch)) { ch.ack = []; ch.seenQ = []; ch.rcptDue = 0; continue; }
      const pend = (S.receipts !== false && (ch.ack || []).length) || (S.readRcpt !== false && (ch.seenQ || []).length);
      if (!pend) { ch.rcptDue = 0; continue; }
      if (receiptP !== null) { if (!(rnd() < receiptP)) continue; }
      else if (!isHot(ch)) { if (!ch.rcptDue) ch.rcptDue = now() + rcptWait(); if (now() < ch.rcptDue) continue; }
      // в живом разговоре отчёт прячется в потоке: уходит сразу, галочки как в Telegram
      const r = receiptOf(ch); if (r) encode(ch, r);
    }
  }
  async function heal(gone) {                         // сервер забыл очередь (долго не заходили): создаём заново
    for (const t of gone) {
      if (t.noise) { if (S.noise.r !== t.r) continue; S.noise = await newQueue('noise'); S.noiseN = 0; }
      else if (S.inbox && t.r === S.inbox.r) { S.inbox = await newQueue('inbox'); emit('code'); }
      else if (t.old) t.ch.rxOld = (t.ch.rxOld || []).filter(o => o.r !== t.r);
      else if (t.bulk) {                                      // грузовая пропала вместе с кусками: новая заведётся в ensureBulk, потерянное дозапросим
        if (t.ch.rxb && t.ch.rxb.r === t.r) { t.ch.rxb = null; t.ch.wantBulk = true; }
        for (const r of Object.values(S.rf)) if (r.p === t.ch.peer && r.at) r.at = Math.min(r.at, now() - REPAIR_MS - 1);
      }
      else if (t.ch && S.ch[t.ch.peer] === t.ch && t.ch.rx.r === t.r) { const rx = await newRx(t.ch.peer); t.ch.rx = rx; if (careful(t.ch)) t.ch.rxTell = true; else pushTo(t.ch, { t: 'q', w: rx.w, k: rx.k }); }
    }
  }
  // смена адресов: старая очередь читается минимум 8 дней и удаляется только пустой (см. tick).
  // Иначе письма собеседника, ещё не узнавшего новый адрес, пропали бы. От самого сервера это почти не прячет: пока старая
  // и новая очередь опрашиваются одним запросом, он связывает их. Смена уменьшает то, что лежит на диске.
  async function rotate() {
    if (now() - (S.rotLast || 0) < 600e3) return;
    for (const ch of Object.values(S.ch)) {
      if (!ch.rotWant || ch.st !== 'ready' || !ch.tx) continue;
      ch.rotWant = false; S.rotLast = now();
      const rx = await newRx(ch.peer);
      ch.rxOld = ch.rxOld || []; ch.rxOld.push({ r: ch.rx.r, k: ch.rx.k, until: now() + OLD_QUEUE_MS, since: now() });
      ch.rx = rx; ch.rxAt = now();
      encode(ch, { t: 'q', w: rx.w, k: rx.k });
      if (ch.rxb) {
        const rb = await newRx(ch.peer);
        ch.rxOld.push({ r: ch.rxb.r, k: ch.rxb.k, until: now() + OLD_QUEUE_MS, b: 1, since: now() });
        ch.rxb = rb; ch.rxbAt = now();
        encode(ch, { t: 'qb', w: rb.w, k: rb.k });
      }
      return;                                                 // не больше одной за раз
    }
  }
  async function rotateInbox() {                              // новый адрес в коде: старый код больше не работает, текущие чаты не страдают
    const old = S.inbox; S.inbox = await newQueue('inbox');
    for (const ch of Object.values(S.ch)) ch.iDirty = true;   // новый адрес собеседники узнают «заодно» (см. extras), не рассылкой
    persist();
    // пометку сначала снять: знакомые должны узнать, что старый адрес больше не работает
    try { await laneNet('inbox').quiet([old.r], false); } catch {}
    try { await delQueues('inbox', [old.r]); } catch {}
    emit('code');
  }
  const pendingAcks = [];
  const lanesOn = typeof net.at === 'function', LANE_WAIT = 1500, LANE_SLEEP = 60e3;
  const laneK = deps.laneSpeed || 1, sleep = deps.sleep || (ms => new Promise(res => setTimeout(res, ms)));
  // Каждая группа опрашивается по своим часам: свой случайный промежуток, никак не связанный ни с тактом, ни с другими. Раньше все
  // дорожки стартовали одним тактом, и по совпадению времени почта за полчаса узнавала, какие из них принадлежат одному человеку.
  const LANE_HOT = [700, 2300], LANE_IDLE = [1500, 8000], LANE_FEED = [5000, 17000], LANE_WARM = [30e3, 90e3];
  const laneLoops = new Map(), laneParts = new Map(), laneDone = [];
  let laneBeat = 0, laneBell = null;
  const gapOf = ([a, b]) => (a + rnd() * (b - a)) / laneK;
  function laneLoop(key, gap, wanted, fire) {
    if (laneLoops.has(key)) return;
    const id = {}; laneLoops.set(key, id);
    (async () => {
      const on = () => !halted && laneLoops.get(key) === id && Date.now() - laneBeat < LANE_SLEEP && wanted();
      try {
        await sleep(rnd() * gapOf(gap()));
        while (on()) {
          await fire(); if (laneBell) laneBell();             // опрос уходит всегда, даже если прошлый ответ не разобран: пропуски выдали бы такт
          await sleep(gapOf(gap()));
        }
      } finally { if (laneLoops.get(key) === id) laneLoops.delete(key); }
    })();
  }
  const laneReady = () => laneDone.length || feeds.pending() ? null : new Promise(res => { laneBell = res; setTimeout(res, LANE_WAIT / laneK); }).then(() => { laneBell = null; });
  // Кто какой дорожкой ходит, записано в состоянии: после перезапуска всё остаётся по местам, иначе на одной цепочке побывали бы два чата
  const laneName = key => key.startsWith('ch:') && key.length > 40 ? 'ch:' + chatId(key.slice(3)) : key;
  let onceN = 0;
  const once = () => '1:' + onceN++;                          // разовый запрос: дорожку не занимает
  const freeLane = () => {
    const use = new Array(net.lanes).fill(0); for (const l of Object.values(S.lanes || {})) if (l < use.length) use[l]++;
    const min = Math.min(...use), free = []; use.forEach((u, i) => { if (u === min) free.push(i); });
    return free[Math.floor(rnd() * free.length)];
  };
  async function laneBorn(prefix) {                           // дверь тега или ящик заявок: имя группы станет известно вместе с очередью
    if (!lanesOn) return newQueue(prefix);
    const l = freeLane(), q = await bear(net.at(l), prefix);
    S.lanes = S.lanes || {}; S.lanes[prefix + q.r] = l; return q;
  }
  function laneOf(key) {                                     // своя дорожка на группу; пока групп не больше дорожек — без совпадений
    const k = laneName(key), own = S.lanes = S.lanes || {};
    if (Object.prototype.hasOwnProperty.call(own, k) && own[k] < net.lanes) return own[k];
    const l = freeLane(); if (!k.startsWith('1:') && !k.startsWith('w:')) own[k] = l;
    return l;
  }
  const laneNet = key => lanesOn ? net.at(laneOf(key)) : net;
  const keyOfT = t => t.ch ? 'ch:' + t.ch.peer : t.inbox ? 'inbox' : t.door ? 'door:' + t.r : t.box ? 'box:' + t.r : t.noise ? 'noise' : 'q:' + t.r;
  function keyOfW(p) {
    if (p.ch) return 'ch:' + p.ch.peer;
    for (const c of Object.values(S.ch)) if ((c.tx && c.tx.w === p.w) || (c.txb && c.txb.w === p.w)) return 'ch:' + c.peer;
    const fk = feeds.keyOfW(p.w); if (fk) return fk;
    return p.noise === 'own' || (S.noise && p.w === S.noise.w) ? 'noise' : 'w:' + p.w;
  }
  const lively = c => !!c && (!c.lastRx || now() - c.lastRx < 6e5);   // от того, пишешь ли ты сам, частота опроса не зависит
  const hotKey = k => (k.startsWith('ch:') ? lively(S.ch[k.slice(3)]) : k !== 'noise' || rnd() < 0.5);
  // Отправка тоже у каждой дорожки своя. Раньше такт раздавал записи всем дорожкам разом, и по совпадению времени почта сводила
  // все чаты одного человека. Теперь чат по своим часам шлёт запрос одного и того же размера: написанное встаёт на место пустышки.
  const uploading = c => !!(c && c.upl && c.upl.some(u => u.st === 'data'));
  const sendsFast = k => { const c = S.ch[k.slice(3)]; return k.startsWith('ch:') && !!c && ((!!c.lastRx && lively(c)) || uploading(c)); };
  let laneHold = false, laneSending = 0;
  const laneShare = new Map();                                // доля чата в общем объёме; пересматривается не сразу, иначе размер менялся бы у всех чатов разом
  function shareOf(k) {
    const s = laneShare.get(k); if (s && s.till > now()) return s.n;
    const n = Math.max(1, Math.floor(slots() / Math.max(1, Object.keys(S.ch).filter(p => sendsFast('ch:' + p)).length)));
    laneShare.set(k, { n, till: now() + 60e3 * (1 + rnd() * 4) }); return n;
  }
  async function lanePicks(k) {
    const picks = [], blank = w => ({ noise: 'dummy', w: w || b64u(randomBytes(32)), wire: randomBytes(BUCKETS[0]) });
    if (k === 'noise') { if (rnd() < coverP) picks.push({ noise: 'own', w: S.noise.w, wire: randomBytes(BUCKETS[0]) }); return picks; }
    if (k.startsWith('blob:')) { await feeds.files.plan(picks, slots(), k.slice(5)); return picks; }
    if (!k.startsWith('ch:')) { for (const it of S.post || []) if (picks.length < slots() && keyOfW(it) === k) picks.push({ post: it, w: it.w, wire: unb64(it.wire) }); return picks; }
    const ch = S.ch[k.slice(3)]; if (!ch) return picks;
    const n = sendsFast(k) ? shareOf(k) : 1;
    if (isHot(ch)) { hotCount = Object.values(S.ch).filter(isHot).length; await planHot(ch, n, picks); return picks; }
    for (const want of [true, false]) for (const it of ch.out) if (picks.length < n && !!it.p === want) picks.push({ ch, it, w: it.w, wire: unb64(it.wire) });
    await planChunks([ch], picks, n);
    if (picks.length < n && warmDue(ch) && rnd() < coverP) { ch.pingAt = now() + PING_MS * (0.7 + rnd() * 0.6); picks.push(coverPick(ch, ch.txb && rnd() < 0.5 ? ch.txb : ch.tx)); }
    const alive = !careful(ch) && ch.st === 'ready' && ch.tx && ch.lastRx && now() - ch.lastRx < 864e5;
    while (picks.length < n && rnd() < coverP) picks.push(blank(alive && rnd() < NOISE_TO_PEER ? (ch.txb && rnd() < 0.5 ? ch.txb.w : ch.tx.w) : null));
    return picks;
  }
  async function laneSend(k) {
    if (laneHold) return;
    laneSending++;
    try {
      const picks = await lanePicks(k); if (!picks.length) return;
      settled();
      const n = net.at(laneOf(k)), std = picks.filter(p => p.wire.length === BUCKETS[0]), out = new Map();
      if (std.length) (await n.sendBatch(std.map(p => [p.w, p.wire]))).forEach((r, i) => out.set(std[i], r));
      for (const p of picks) if (!out.has(p)) out.set(p, await n.send(p.w, p.wire));
      if (halted) return;
      const [, bad] = await settlePicks(picks, picks.map(p => out.get(p)));
      if (k === 'noise' && (bad || (S.noiseN || 0) >= 1000)) await renewNoise();
      persist();
    } catch { /* нет связи: всё осталось в очереди и уйдёт в другой раз */ } finally { laneSending--; }
  }
  function laneStart() {
    if (net.warm) for (let i = 0; i < net.lanes; i++) laneLoop('warm:' + i, () => LANE_WARM, () => true, () => net.warm(i, 45e3));
    for (const k of ['noise', ...Object.keys(S.ch).map(p => 'ch:' + p)]) laneLoop('>' + k, () => (sendsFast(k) ? LANE_HOT : LANE_IDLE), () => k === 'noise' || !!S.ch[k.slice(3)], () => laneSend(k));
    for (const i of feeds.files.sending()) laneLoop('>blob:' + i, () => LANE_HOT, () => feeds.files.sending().includes(i), () => laneSend('blob:' + i));
    for (const k of new Set((S.post || []).map(keyOfW))) laneLoop('>' + k, () => LANE_HOT, () => (S.post || []).some(it => keyOfW(it) === k), () => laneSend(k));
  }
  // Сбой сети или полная память пройдут: письмо остаётся на сервере и придёт снова. Любая другая ошибка значит, что само письмо
  // испорчено. Раньше одно такое письмо останавливало весь приём навсегда, теперь его после трёх попыток выбрасываем.
  const passing = e => !!e && (e.name === 'NetError' || e.name === 'StorageFull'), spoiled = new Map(), SPOILED_TRIES = 3;
  async function receive(t, msg, qid) {
    const wire = typeof msg.d === 'string' ? unb64(msg.d) : msg.d;
    if (t.noise) return;                                      // шум: просто подтверждаем
    if (t.inbox) return onInbox(wire);
    if (t.door) return onKnock(t.door, wire);
    if (t.box) return feeds.onJoin(t.box, wire);
    if (!t.ch || S.ch[t.ch.peer] !== t.ch) return;
    if (t.r === (t.bulk ? t.ch.rxb || {} : t.ch.rx).r) t.ch[t.bulk ? 'rxbHit' : 'rxHit'] = now();   // собеседник уже пишет на новый адрес
    return onPacket(t.ch, wire, t.key || t.ch.rx.k, qid);
  }
  let busy = false;
  let halted = false, purgeTick = 0;                                         // «стереть всё»: ни одного запроса больше, даже из такта в полёте
  function halt() { halted = true; }
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  // На сайте двери тегов и ящики заявок опрашиваются отдельным запросом В ДОПОЛНЕНИЕ к обычным и по своим часам: вместо обычного
  // опроса в ровном ритме осталась бы дыра, и по ней почта нашла бы хозяина тега. Нет ни тега, ни ящиков — уходит такой же пустой.
  const SIDE_GAP = [3000, 15000], sideDone = []; let sideNow = [], sideN = 0, laneBad = 0;
  async function sidePoll() {
    const t = sideNow.length ? sideNow[sideN++ % sideNow.length] : { r: b64u(randomBytes(32)), blank: true }, a = pendingAcks.filter(x => x[0] === t.r).slice(0, 64);
    for (const x of a) pendingAcks.splice(pendingAcks.indexOf(x), 1);
    try { const res = await net.poll([t.r], a, pollN()); if (!t.blank) sideDone.push([[t], res]); } catch { pendingAcks.unshift(...a); }
  }
  async function sideTick(side) {
    sideNow = side;
    if (!deps.sideEvery) laneLoop('side', () => SIDE_GAP, () => S.enabled, sidePoll);
    else if (++tickN % deps.sideEvery === 0) await sidePoll();
  }
  let tickN = 0, hushing = null;
  // Адресов больше, чем помещается в один опрос: берём те, что дольше ждали. Второй запрос за такт показал бы, что чатов очень много.
  const askedAt = new Map(); let askN = 0;
  function pollPart(tokens) {
    if (tokens.length <= POLL_MAX) { askedAt.clear(); return tokens; }
    const last = t => askedAt.get(t.r) || 0, part = new Set(tokens.slice().sort((a, b) => last(a) - last(b)).slice(0, POLL_MAX)); askN++;
    for (const r of [...askedAt.keys()]) if (!tokens.some(t => t.r === r)) askedAt.delete(r);
    for (const t of part) askedAt.set(t.r, askN);
    return tokens.filter(t => part.has(t));
  }
  async function laneFire(k) {
    const part = laneParts.get(k); if (!part) return;
    const mine = new Set(part.map(t => t.r)), a = pendingAcks.filter(x => mine.has(x[0])).slice(0, 64);
    for (const x of a) pendingAcks.splice(pendingAcks.indexOf(x), 1);
    try { const res = await net.at(laneOf(k)).poll(part.map(t => t.r), a, pollN(), true); if (!laneDone.some(d => d.k === k)) laneDone.push({ k, ok: true, part, res }); }
    catch { pendingAcks.unshift(...a); laneDone.push({ k, ok: false }); }
  }
  function laneTidy() {                                       // чата или группы больше нет — дорожка свободна
    const live = new Set([...laneParts.keys(), ...feeds.keys(), 'inbox', 'noise', ...Object.keys(S.ch).map(p => 'ch:' + p)].map(laneName));
    for (const k of Object.keys(S.lanes || {})) if (!live.has(k)) delete S.lanes[k];
  }
  async function tick() {
    if (busy || !S.enabled || halted) return false;
    busy = true;
    try {
      laneBeat = Date.now();
      await resetMarked();
      try { await rotate(); } catch {}                        // сервер не дал новую очередь: приём не останавливаем, попробуем позже
      try { await ensureBulk(); } catch {}
      const hush = hushing || (hushing = hushTick().catch(() => {}).finally(() => { hushing = null; }));   // приём писем пометок не ждёт
      if (deps.hushMs !== undefined) await hush;
      again();
      try { await tagTick(); } catch {}
      releaseHeaders();
      for (const ch of Object.values(S.ch)) psOffer(ch);
      await flushAll(false);
      try { for (const id of await feeds.tick()) emit('message', id); } catch {}
      // Порядок опроса: входящая, личные (вперемешку: иначе спам во входящую заслонял бы личные), грузовые, шум.
      // Сервер отдаёт сообщения по порядку очередей, так что текст не ждёт за кусками файла.
      const priv = [], bulk = [];
      for (const ch of Object.values(S.ch)) {
        priv.push({ r: ch.rx.r, ch, key: ch.rx.k });           // ключ — вместе с адресом: ответ дорожки могут разобрать уже после смены адреса
        if (ch.rxb) bulk.push({ r: ch.rxb.r, ch, key: ch.rxb.k, bulk: true });
        for (const o of ch.rxOld || []) (o.b ? bulk : priv).push({ r: o.r, ch, key: o.k, old: true, bulk: !!o.b });
      }
      const doors = [S.tag && S.tag.door, ...(S.tagOld || []).map(o => o.door)].filter(Boolean).map(d => ({ r: d.r, door: d }));
      const boxes = feeds.boxes().map(b => ({ r: b.r, box: b.box })), side = [...doors, ...boxes].filter(t => isTok(t.r));
      // Входящую может писать любой, у кого есть код, а сервер отдаёт письма по порядку очередей: в двух тактах из трёх личные идут
      // первыми, иначе поток мусора заслонил бы их совсем.
      const inbox = [{ r: S.inbox.r, inbox: true }], people = [...shuffle(priv), ...shuffle(bulk)];
      const tokens = (rnd() < 1 / 3 ? [...inbox, ...people] : [...people, ...inbox]).filter(t => isTok(t.r));   // один негодный адрес — и сервер отверг бы весь опрос
      // Очередь шума читаем тоже, последней: сервер видит обычную очередь, которую пишут и читают, а настоящие письма идут первыми.
      if (S.noise) tokens.push({ r: S.noise.r, noise: true });
      if (lanesOn) tokens.push(...side); else await sideTick(side);
      const acks = pendingAcks.splice(0), got = [], gone = []; let anyMore = false;
      const results = []; let trouble = null;
      try {
        if (lanesOn) {
          pendingAcks.unshift(...acks);
          laneParts.clear();
          for (const t of tokens) { const k = keyOfT(t); if (!laneParts.has(k)) laneParts.set(k, []); laneParts.get(k).push(t); }
          laneStart();
          for (const k of laneParts.keys()) laneLoop(k, () => (hotKey(k) ? LANE_HOT : LANE_IDLE), () => laneParts.has(k), () => laneFire(k));
          await laneReady();
          const ready = laneDone.splice(0);
          for (const d of ready) if (d.ok) results.push([d.part, d.res]);
          if (ready.length && !results.length) { if (++laneBad > laneParts.size) throw new NetError('нет связи'); } else if (results.length) laneBad = 0;
          laneTidy();
        } else {
          const part = pollPart(tokens), mine = new Set(part.map(t => t.r)), a = acks.filter(x => mine.has(x[0])).slice(0, 64);
          const res = await net.poll(part.map(t => t.r), a, pollN());
          for (const x of a) acks.splice(acks.indexOf(x), 1);
          results.push([part, res]);
          pendingAcks.unshift(...acks.splice(0));             // чужие подтверждения в этот запрос не кладём: подождут своего
          results.push(...sideDone.splice(0));
        }
        for (const [part, res] of results) {
          for (const g of res.gone) { const t = part[g]; if (t) gone.push(t); }
          anyMore = anyMore || res.more;
          for (const msg of res.m) {
            const t = part[msg.q]; if (!t) continue;
            const qid = t.r + ':' + msg.id;
            try { if (await receive(t, msg, qid) === 'later') continue; }   // кусок раньше заголовка: не подтверждаем
            catch (e) {
              if (passing(e)) { trouble = trouble || e; continue; }
              const n = (spoiled.get(qid) || 0) + 1; if (spoiled.size > 1000) spoiled.clear();
              if (n < SPOILED_TRIES) { spoiled.set(qid, n); continue; }
              spoiled.delete(qid);
            }
            got.push([t.r, msg.id]);
          }
        }
      } catch (e) { if (!lanesOn) pendingAcks.unshift(...acks); throw e; }
      if (halted) return false;
      await heal(gone);
      const polled = results.flatMap(x => x[0]);
      if (!anyMore) for (const t of polled) if (t.old && !got.some(g => g[0] === t.r)) {
        // Старый адрес пуст: убираем через 8 дней — или раньше, если собеседник уже пишет на новый и прошёл час
        // (опоздавшие письма с задержкой сервера успеют дойти). Меньше адресов — меньше и ровнее запрос опроса.
        const o = (t.ch.rxOld || []).find(x => x.r === t.r);
        const heard = o && o.since && (o.b ? t.ch.rxbHit : t.ch.rxHit) > o.since && now() - o.since > 3600e3;
        if (o && (o.until < now() || heard)) { t.ch.rxOld = t.ch.rxOld.filter(x => x !== o); delQueues('ch:' + t.ch.peer, [o.r]).catch(() => {}); }
      }
      await repairCheck();
      sendReceipts();
      if (++purgeTick % 20 === 0 && purge()) emit('change');   // исчезающие: раз в минуту убираем просроченное
      persist();                                              // сначала сохранили, потом разрешаем серверу удалить
      for (const cid of progressed) emit('progress', cid);
      progressed.clear();
      const byQ = new Map();
      for (const [r, id] of got) { if (!byQ.has(r)) byQ.set(r, []); byQ.get(r).push(id); }
      for (const [r, ids] of byQ) for (let i = 0; i < ids.length; i += 256) pendingAcks.push([r, ids.slice(i, i + 256)]);
      if (trouble) throw trouble;
      return true;
    } finally { busy = false; }
  }

  // ---------- группы: полносвязный меш поверх тех же каналов ----------
  const gmember = () => ({ i: S.inbox.w });
  function peersOf(g) { return Object.keys(g.m).filter(b => b !== me()); }
  async function linkMember(gid, b, inbox) {                  // инициатор пары — меньший бандл, как в research/group.py
    if (S.ch[b] || b === me()) return;
    if (cmp(me(), b) < 0 && isTok(inbox)) await openChannel(b, inbox, gid);
  }
  function toAll(g, payload, except) {
    for (const b of peersOf(g)) {
      if (b === except) continue;
      if (S.ch[b]) pushTo(S.ch[b], payload);
      else { g.later = g.later || []; g.later.push([b, payload]); if (g.later.length > MAX_LATER) g.later.shift(); }
    }
  }
  function drainLater(g) {
    if (!g.later) return;
    const rest = [];
    for (const [b, p] of g.later) { if (S.ch[b] && g.m[b]) pushTo(S.ch[b], p); else if (g.m[b]) rest.push([b, p]); }
    g.later = rest;
  }
  async function createGroup(name, members) {
    if (members.length + 1 > GROUP_MAX) throw new Error('в группе не больше ' + GROUP_MAX);
    const id = 'g' + hex(randomBytes(16)), g = { id, name: String(name).slice(0, 60), rev: 1, m: { [me()]: gmember() }, gone: [], unread: 0 };
    S.groups[id] = g;
    for (const b of members) await inviteToGroup(id, b);
    persist(); emit('change');
    return id;
  }
  async function inviteToGroup(id, b) {
    const g = S.groups[id]; if (!g) return;
    if (Object.keys(g.m).length >= GROUP_MAX) throw new Error('в группе не больше ' + GROUP_MAX);
    const ch = S.ch[b] || await openChannel(b, (contacts.find(b) || {}).mail);
    g.issued = g.issued || []; if (!g.issued.includes(b)) g.issued.push(b);
    pushTo(ch, { t: 'gi', g: id, name: g.name, rev: g.rev, m: g.m });
    persist();
  }
  function rosterOk(m) { return m && typeof m === 'object' && Object.keys(m).length <= GROUP_MAX && Object.entries(m).every(([b, v]) => v && (v.i == null || isTok(v.i)) && bundleOk(b)); }
  const rosterOf = m => Object.fromEntries(Object.entries(m).map(([b, v]) => [b, { i: v.i || null }]));   // только известные поля: лишнее забило бы память
  // приглашений ждёт не больше INV_MAX, от одного человека — не больше INV_EACH: лишние уходят, начиная со старых
  const INV_MAX = 20, INV_EACH = 5;
  function roomFor(o, id, from) {
    const rest = Object.entries(o || {}).filter(([k]) => k !== id).sort((a, b) => (a[1].ts || 0) - (b[1].ts || 0)), mine = rest.filter(([, v]) => v.from === from);
    const cut = new Set(mine.slice(0, Math.max(0, mine.length - INV_EACH + 1)).map(([k]) => k)), left = rest.filter(([k]) => !cut.has(k));
    return Object.fromEntries(left.slice(Math.max(0, left.length - INV_MAX + 1)));
  }
  async function acceptInvite(id) {
    const v = Object.prototype.hasOwnProperty.call(S.invites, id) ? S.invites[id] : null; if (!v) return;
    delete S.invites[id];
    const g = { id, name: v.name, rev: v.rev, m: Object.assign({}, v.m, { [me()]: gmember() }), gone: [], unread: 0 };
    S.groups[id] = g;
    await unpark(id);
    for (const b of peersOf(g)) await linkMember(id, b, g.m[b].i);
    if (S.ch[v.from]) pushTo(S.ch[v.from], { t: 'gj', g: id, i: S.inbox.w });
    persist(); emit('change');
  }
  function declineInvite(id) { delete S.invites[id]; persist(); emit('change'); }
  async function addMember(g, b, inbox, from) {               // рассылаем дальше только при первом знакомстве: состав сходится у всех
    if (g.m[b] || g.gone.includes(b) || Object.keys(g.m).length >= GROUP_MAX || !bundleOk(b)) return;
    g.m[b] = { i: inbox || null };
    addHist(g.id, { id: 'j' + hex(sha256(unb64(b))).slice(0, 12), sys: 'in', who: b, ts: now() });
    toAll(g, { t: 'ga', g: g.id, b, i: inbox || null }, from);
    await unpark(g.id);
    await linkMember(g.id, b, inbox);
    drainLater(g);
  }
  async function onGroup(ch, m) {
    const peer = ch.peer;
    if (m.t === 'gi') {
      if (typeof m.g !== 'string' || !GID_RE.test(m.g) || G(m.g) || !rosterOk(m.m) || !contacts.find(peer)) return;
      if (S.invites && S.invites[m.g] && S.invites[m.g].from !== peer) return;   // приглашение друга чужим с тем же номером не подменить
      S.invites = roomFor(S.invites, m.g, peer);
      S.invites[m.g] = { from: peer, name: groupName(m.name) || 'группа', rev: m.rev | 0, m: rosterOf(m.m), ts: now() };
      emit('invite', m.g);
      return;
    }
    const g = G(m.g); if (!g) return;
    if (m.t === 'gj') {                                       // принял приглашение: отдаём состав и сообщаем остальным
      if (!(g.issued || []).includes(peer)) return;           // войти можно только по выданному приглашению
      await addMember(g, peer, isTok(m.i) ? m.i : null, peer);
      if (g.m[peer]) pushTo(ch, { t: 'gr', g: g.id, name: g.name, rev: g.rev, m: g.m });
      emit('change');
      return;
    }
    if (!g.m[peer]) return;                                   // не участник: всё остальное от него игнорируем
    if (m.t === 'ga' && isBundle(m.b)) { await addMember(g, m.b, isTok(m.i) ? m.i : null, peer); emit('change'); }
    else if (m.t === 'gr' && rosterOk(m.m)) { for (const [b, v] of Object.entries(m.m)) await addMember(g, b, v.i, peer); applyName(g, m); emit('change'); }
    else if (m.t === 'gn') { applyName(g, m); emit('change'); }
    else if (m.t === 'gl') {                                  // выйти можно только за себя: чужой выход не принимается
      delete g.m[peer]; g.gone.push(peer);
      addHist(g.id, { id: 'l' + hex(sha256(unb64(peer))).slice(0, 12), sys: 'out', who: peer, ts: now() });
      emit('change');
    } else if (m.t === 'gx') {                               // реакция участника
      if (!reactOk(m)) return;
      const x = histOf(g.id).find(y => y.id === m.id && !y.sys);
      if (x) { setRx(x, m.e, chatId(peer), !!m.on); saveHist(g.id); emit('message', g.id); }
    } else if (m.t === 'gd') {                               // участник удалил своё сообщение у всех
      if (typeof m.id !== 'string' || m.id.length > 32) return;
      const h = histOf(g.id), i = h.findIndex(x => x.id === m.id && !x.me && x.from === peer);
      if (i >= 0) { const [x] = h.splice(i, 1); dropFile(x); saveHist(g.id); emit('message', g.id); }
    } else if (m.t === 'gm' && m.f !== undefined) {
      if (typeof m.id !== 'string' || m.id.length > 32 || !fileOk(m.f) || (m.x !== undefined && !textOk(m.x))) return;
      incomingFile(ch, g.id, m, peer);
    } else if (m.t === 'gm') {
      if (typeof m.id !== 'string' || m.id.length > 32 || (m.x !== undefined ? !textOk(m.x) : !stickerOk(m.n))) return;
      const item = takeQuote(takeExpiry({ id: m.id, me: false, from: peer, ts: now() }, m.e), m.q);
      if (m.x !== undefined) item.x = m.x; else item.n = m.n;
      if (addHist(g.id, item)) { g.unread = (g.unread || 0) + 1; emit('message', g.id); }
      if (S.receipts !== false) ch.ack.push(m.id);
    }
    drainLater(g);
  }
  const groupName = x => typeof x === 'string' ? x.replace(HIDDEN_RE, '').trim().slice(0, 60) : '';
  function applyName(g, m) {
    const name = groupName(m.name); if (!name || !Number.isInteger(m.rev)) return;
    if (m.rev > g.rev || (m.rev === g.rev && name > g.name)) { g.rev = m.rev; g.name = name; }
  }
  function sendGroup(id, body) {
    const g = S.groups[id]; if (!g) throw new Error('нет группы');
    if (body.x !== undefined ? !textOk(body.x) : !stickerOk(body.n)) throw new Error('пустое или слишком длинное сообщение');
    const mid = rid(), ts = now(), e = expiry(), q = quoteOk(body.q) ? body.q : null, core = body.x !== undefined ? { x: body.x } : { n: body.n };
    toAll(g, Object.assign({ t: 'gm', g: id, id: mid, ts }, core, e ? { e } : {}, q ? { q: { id: q.id } } : {}));
    addHist(id, takeQuote(Object.assign({ id: mid, me: true, ts, st: 'wait', total: peersOf(g).length }, core), q));
    persist(); emit('message', id);
    return mid;
  }
  function renameGroup(id, name) { const g = S.groups[id]; g.rev++; g.name = String(name).slice(0, 60); toAll(g, { t: 'gn', g: id, name: g.name, rev: g.rev }); persist(); emit('change'); }
  async function leaveGroup(id) {
    const g = S.groups[id]; if (!g) return;
    toAll(g, { t: 'gl', g: id });                             // уйдёт обычным ритмом, без всплеска
    for (const x of histOf(id)) dropFile(x);
    for (const [fid, r] of Object.entries(S.rf)) if (r.c === id) dropFile({ f: { i: fid } });
    for (const c of Object.values(S.ch)) if (c.upl) c.upl = c.upl.filter(u => u.g !== id);
    delete S.groups[id]; hist.delete(id); store.remove(HIST_PREFIX + id); uiForget(id);
    persist(); emit('change');
  }

  // ---------- для интерфейса ----------
  function list() {
    const items = [];
    for (const ch of Object.values(S.ch)) {
      if (ch.hidden && !contacts.find(ch.peer)) continue;
      const id = chatId(ch.peer), h = histOf(id), last = h[h.length - 1];
      items.push({ kind: 'dm', id, peer: ch.peer, name: (contacts.find(ch.peer) || {}).name || 'контакт', state: ch.st, last, unread: ch.unread || 0, ts: last ? last.ts : 0 });
    }
    for (const g of Object.values(S.groups)) { const h = histOf(g.id), last = h[h.length - 1]; items.push({ kind: 'group', id: g.id, name: g.name, count: Object.keys(g.m).length, last, unread: g.unread || 0, ts: last ? last.ts : 0 }); }
    items.push(...feeds.list());
    return items.sort((a, b) => b.ts - a.ts);
  }
  // Чат открыт и виден на экране (это решает интерфейс): сбрасываем счётчик и отмечаем «прочитано».
  // Отметка rs ставится всегда, а отчёт уходит, только если он включён: включишь позже — старое не посыплется.
  function markRead(id) {
    if (S.feeds && S.feeds[id]) { feeds.markRead(id); persist(); return; }
    const g = S.groups[id] || null, dm = g ? null : Object.values(S.ch).find(c => chatId(c.peer) === id);
    if (dm) dm.unread = 0;
    if (g) g.unread = 0;
    let changed = false;
    for (const x of (g || dm) ? histOf(id) : []) {
      if (x.me || x.sys || x.rs) continue;
      x.rs = 1; changed = true;
      const c = g ? S.ch[x.from] : dm;
      if (c && S.readRcpt !== false) { c.seenQ = (c.seenQ || []).concat(x.id).slice(-64); }
    }
    if (changed) saveHist(id);
    persist();
  }
  async function wipeRemote() {                               // «стереть всё»: просим сервер забыть очереди; не вышло — забудет сам через 30 дней
    const tags = [S.tag, ...(S.tagOld || [])].filter(Boolean);
    const t = [...(S.inbox ? [['inbox', S.inbox.r]] : []), ...(S.noise ? [['noise', S.noise.r]] : []), ...tags.map(x => ['door:' + x.door.r, x.door.r]), ...Object.values(S.ch).flatMap(c => queuesOf(c).map(r => ['ch:' + c.peer, r]))];
    await Promise.allSettled([...tags.map(x => laneNet('door:' + x.door.r).tag('del', { t: x.t, o: x.o })), feeds.wipeOwned()]);
    const parts = [];
    if (lanesOn) for (const [k, x] of t) parts.push(delQueues(k, [x]));             // по одной очереди: даже напоследок не склеиваем их в одного человека
    else for (let i = 0; i < t.length; i += 64) parts.push(net.del(t.slice(i, i + 64).map(x => x[1])));
    await Promise.allSettled(parts);
  }
  const ownsPublic = () => !!(S.tag || (S.tagOld || []).length || feeds.owned());
  // «Стереть всё» у всех: каждому собеседнику — просьба стереть переписку с нами. Внутри шифра, обычным пакетом 4 КБ,
  // поэтому подделать её может только владелец наших ключей. Пакеты шифруются сразу (ключи ещё в памяти) и уходят разом,
  // мимо ровного ритма: медлить некогда. Сеть есть — собеседник сотрёт, как только его руна выйдет в сеть.
  // Ограничения честно: изменённый клиент или скриншот у собеседника это не отменит.
  async function wipeEverywhere(ms = 6000) {
    halted = true;
    if (ownsPublic()) ms = Math.max(ms, 25000);
    const pk = [];
    for (const ch of Object.values(S.ch)) {
      if (ch.st !== 'ready' || !ch.tx) continue;
      try { const s = Session.fromJSON(ch.s), blob = s.encrypt(JSON.stringify({ t: 'x' })); ch.s = pack(s); pk.push([ch.tx.w, wrap(unb64(ch.tx.k), blob), ch.peer]); } catch {}
    }
    pk.push(...feeds.wipePackets());
    const okTo = new Set();                                   // считаем собеседников, а не пакеты: группе уходит два
    const sends = pk.map(([w, wire, to], i) => laneNet(keyOfW({ w })).send(w, wire, i < 12).then(r => { if (r === 'ok') okTo.add(to); }, () => {}));   // 12 × 4 КБ — предел keepalive
    const all = Promise.allSettled([...sends, wipeRemote().catch(() => {})]);
    await Promise.race([all, new Promise(r => setTimeout(r, ms))]);
    return { total: new Set(pk.map(x => x[2])).size, ok: okTo.size };
  }
  // ---------- реакции ----------
  // по сети уходит только id сообщения и одна из шести реакций; чьё сообщение — каждый смотрит в своей истории
  const reactOk = m => typeof m.id === 'string' && m.id.length > 0 && m.id.length <= 32 && RX_SET.includes(m.e);
  function setRx(item, e, who, on) {
    const rx = Object.assign({}, item.rx), l = (rx[e] || []).filter(x => x !== who);
    if (on) l.push(who);
    if (l.length) rx[e] = l.slice(-GROUP_MAX_BIG); else delete rx[e];
    if (Object.keys(rx).length) item.rx = rx; else delete item.rx;
  }
  function react(id, mid, e, on) {
    if (!RX_SET.includes(e)) throw new Error('нет такой реакции');
    const x = histOf(id).find(y => y.id === mid && !y.sys); if (!x) return;
    setRx(x, e, 'me', on); saveHist(id);
    const body = { id: mid, e, on: on ? 1 : 0 };
    if (S.groups[id]) toAll(S.groups[id], Object.assign({ t: 'gx', g: id }, body));
    else { const ch = Object.values(S.ch).find(c => chatId(c.peer) === id); if (ch && ch.st === 'ready') pushTo(ch, Object.assign({ t: 'rx' }, body)); }
    persist(); emit('message', id);
  }

  // ---------- снести чат у обоих, блок ----------
  // Только личный чат: переписка, файлы, очереди на сервере и запись контакта. Группы этого человека не трогаем.
  function dropDm(peer) {
    const ch = S.ch[peer], id = chatId(peer);
    if (ch) { dropQueues(ch); delete S.ch[peer]; }
    for (const x of histOf(id)) dropFile(x);
    for (const [fid, r] of Object.entries(S.rf)) if (r.p === peer && r.c === id) dropFile({ f: { i: fid } });
    hist.delete(id); store.remove(HIST_PREFIX + id);
    delete S.req[peer]; delete S.joins[peer]; uiForget(id);
  }
  // «снести у обоих»: просьба уходит сразу, мимо ритма, как «стереть всё» — человек ждёт, что чат исчезнет сейчас
  async function eraseChat(peer) {
    const ch = S.ch[peer];
    if (ch && ch.st === 'ready' && ch.tx) {
      try { const s = Session.fromJSON(ch.s), blob = s.encrypt(JSON.stringify({ t: 'x', c: 1 })); ch.s = pack(s); await net.send(ch.tx.w, wrap(unb64(ch.tx.k), blob), true); } catch {}
    }
    dropDm(peer); contacts.remove(peer); persist(); emit('contacts'); emit('change');
  }
  function setBlocked(peer, on) {
    S.blocked = S.blocked.filter(b => b !== peer); if (on) S.blocked.push(peer);
    if (S.blocked.length > 500) S.blocked.shift();
    persist(); emit('change');
  }

  // ---------- закрепы, архив, звук, папки: только на этом устройстве, внутри зашифрованного состояния ----------
  const PIN_MAX = 5, FOLD_PIN_MAX = 3, FOLD_MAX = 6;
  const ui = () => { if (!S.ui || typeof S.ui !== 'object') S.ui = fresh().ui; for (const k of ['pin', 'arch', 'fold']) if (!Array.isArray(S.ui[k])) S.ui[k] = []; if (!S.ui.mute || typeof S.ui.mute !== 'object') S.ui.mute = {}; return S.ui; };
  function uiForget(id) { const u = ui(); u.pin = u.pin.filter(x => x !== id); u.arch = u.arch.filter(x => x !== id); delete u.mute[id]; for (const f of u.fold) { f.ids = f.ids.filter(x => x !== id); f.pin = (f.pin || []).filter(x => x !== id); } }
  function setPin(id, on, fold) {
    const u = ui(), f = fold != null ? u.fold.find(x => x.id === fold) : null, list = f ? (f.pin = f.pin || []) : u.pin, max = f ? FOLD_PIN_MAX : PIN_MAX;
    const i = list.indexOf(id);
    if (on && i < 0) { if (list.length >= max) return false; list.unshift(id); }
    if (!on && i >= 0) list.splice(i, 1);
    persist(); emit('change'); return true;
  }
  function setArch(id, on) { const u = ui(); u.arch = u.arch.filter(x => x !== id); if (on) { u.arch.unshift(id); u.pin = u.pin.filter(x => x !== id); } persist(); emit('change'); }
  function setMute(id, until) { const u = ui(); if (until) u.mute[id] = until; else delete u.mute[id]; persist(); emit('change'); }
  const muted = id => { const v = ui().mute[id]; if (!v) return false; if (v === -1 || v > now()) return true; delete ui().mute[id]; return false; };
  function saveFolder(f) {
    const u = ui(), name = cleanName(f.name); if (!name) throw new Error('нужно название');
    const ids = (Array.isArray(f.ids) ? f.ids : []).filter(x => typeof x === 'string').slice(0, 500);
    const old = f.id && u.fold.find(x => x.id === f.id);
    if (old) { old.name = name; old.ids = ids; old.pin = (old.pin || []).filter(x => ids.includes(x)); }
    else { if (u.fold.length >= FOLD_MAX) throw new Error('пока такой предел: ' + FOLD_MAX + ' своих папок'); u.fold.push({ id: hex(randomBytes(4)), name, ids, pin: [] }); }
    persist(); emit('change');
  }
  function dropFolder(fid) { const u = ui(); u.fold = u.fold.filter(x => x.id !== fid); persist(); emit('change'); }

  // собеседник стёр всё: убираем переписку, контакт, его сообщения в группах, запросы и приглашения от него
  function forget(peer) {
    const ch = S.ch[peer], id = chatId(peer);
    if (S.ps) delete S.ps[peer];
    if (ch) { dropQueues(ch); delete S.ch[peer]; }
    for (const x of histOf(id)) dropFile(x);
    for (const [fid, r] of Object.entries(S.rf)) if (r.p === peer) dropFile({ f: { i: fid } });
    hist.delete(id); store.remove(HIST_PREFIX + id); uiForget(id);
    for (const g of Object.values(S.groups)) {
      if (!g.m[peer]) continue;
      delete g.m[peer]; if (!g.gone.includes(peer)) g.gone.push(peer);   // в gone — только открытый ключ: чтобы рассылка состава не вернула его
      const h = histOf(g.id), keep = h.filter(x => x.from !== peer && x.who !== peer);
      if (keep.length !== h.length) { for (const x of h) if (!keep.includes(x)) dropFile(x); hist.set(g.id, keep); saveHist(g.id); }
      if (g.issued) g.issued = g.issued.filter(b => b !== peer);
      if (g.later) g.later = g.later.filter(([b]) => b !== peer);
    }
    delete S.req[peer]; delete S.joins[peer];
    for (const [k, v] of Object.entries(S.invites)) if (v.from === peer) delete S.invites[k];
    for (const [k, v] of Object.entries(S.finv || {})) if (v.from === peer) delete S.finv[k];
    if (contacts.remove) contacts.remove(peer);
    persist();
  }
  function setDays(d) { S.days = d; purge(); persist(); }
  function setHidePrev(on) { S.hidePrev = !!on; persist(); emit('change'); }
  function setReceipts(on) { S.receipts = !!on; if (!on) for (const ch of Object.values(S.ch)) ch.ack = []; persist(); }
  function setReadReceipts(on) { S.readRcpt = !!on; if (!on) for (const ch of Object.values(S.ch)) ch.seenQ = []; persist(); }

  // ---------- каналы и группы на лентах (js/feeds.js) ----------
  const feeds = createFeeds({ smallPic, state: () => S, prims, isTok, isKey, keysWork, shallow, b64, unb64, b64u, unb64u, cat, hex, te, td, now, emit, persist, net, laneNet, lanesOn, once, newBoxQueue: () => laneBorn('box:'), delBox: r => delQueues('box:' + r, [r]), laneLoop: (k, wanted, fire, fast) => laneLoop(k, () => (fast ? LANE_HOT : LANE_FEED), wanted, fire),
    blobs, FILE_CHUNK, nChunks, padCount, partKey, prepFile, storeOwn, localF, fileOk, fileBytes, assemble, dropFile, unload: fid => fileCache.delete(fid), alive: () => !halted, block, unblock, cleanName, textOk, stickerOk, pinOf,
    histOf, addHist, saveHist, rid, enable, NetError, setRx, reactOk, dropHist: id => { for (const x of histOf(id)) dropFile(x); hist.delete(id); store.remove(HIST_PREFIX + id); uiForget(id); } });
  function inviteToFeed(id, peers) {
    const f = S.feeds && S.feeds[id]; if (!f) throw new Error('нет такой группы');
    let n = 0;
    for (const peer of peers) {
      const ch = S.ch[peer], c = contacts.find(peer); if (!ch || ch.st !== 'ready' || !c) continue;
      pushTo(ch, { t: 'fi', c: feeds.invite(id, c.name) }); n++;
    }
    persist(); return n;
  }
  async function acceptFeedInvite(f, nm) {
    const x = S.finv && S.finv[f]; if (!x) return null;
    const id = await feeds.join(x.c, nm || S.name || ''); delete S.finv[f]; persist(); emit('change'); return id;
  }
  function declineFeedInvite(f) { if (S.finv) delete S.finv[f]; persist(); emit('change'); }
  function grantAdmin(id, peer, perms) {
    const ch = S.ch[peer]; if (!ch || ch.st !== 'ready') throw new Error('сначала нужен открытый чат с этим человеком');
    pushTo(ch, { t: 'fa', d: feeds.grantAdmin(id, perms) }); persist();
  }
  return {
    feeds, grantAdmin, inviteToFeed, acceptFeedInvite, declineFeedInvite, feedPerms: PERM_LABEL, feedPermList: FEED_PERMS,
    ownsPublic, load, enable, tick, halt, myCode, slots, sendFile, sendGroupFile, getFile, incoming, createInvite, prepareInvite, redeemInvite, setName, setAvatar, deleteMessage, setHidePrev, rotateInbox, resetAll, startChat, sendText, sendSticker, deleteChat, acceptRequest, declineRequest, list, history: histOf, chatId, markRead, wipeRemote, wipeEverywhere, setDays, setReceipts, setReadReceipts,
    createGroup, inviteToGroup, acceptInvite, declineInvite, sendGroup, renameGroup, leaveGroup, flushAll,
    setTag, dropTag, tagPin: () => (S.tag ? doorPin(S.tag.door) : ''), knock, acceptKnock, declineKnock, sentKnocks, cancelKnock, setAbout, normTag, tagErr,
    react, eraseChat, setBlocked, setPin, setArch, setMute, muted, saveFolder, dropFolder, ui, PIN_MAX, FOLD_PIN_MAX, FOLD_MAX,
    flushUi: () => { ui(); persist(); emit('change'); },
    live: peer => isHot(S.ch[peer]),                          // идёт ли с этим человеком живой разговор (поток в обе стороны)
    rate: () => (mixOn ? Math.ceil(slots() / 2) : slots()),   // сколько настоящих пакетов уходит за такт
    get state() { return S; },
    wrap, unwrap, seal, unseal,
  };
}
