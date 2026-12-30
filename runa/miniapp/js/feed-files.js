// Файлы в группах и каналах (docs/11-tags-channels.md, «Файлы»). Каждый файл лежит на почте отдельной лентой под своим ключом:
// сообщения за ним в очереди не стоят, скачивает его каждый сам, а автор стирает в любой момент. Сообщение с ключом уходит
// в группу, только когда файл лежит на почте целиком.

const PKT = 3, IDX = 4, NONCE = 12, TAG = 16, SIZE = 4096, PLAIN = SIZE - 1 - NONCE - TAG, LABEL = 'runa-feed-file-v1';
const FEED_RE = /^[A-Za-z0-9_-]{22}$/, NO_ID = '0'.repeat(16);
const AUTO_MAX = 1024 * 1024, AUTO_DAY = 100 * 1024 * 1024, AUTO_FRESH = 3 * 864e5, AUTO_WAIT = 20e3;
const LIFE = 30 * 864e5, DEL_WAIT = 30e3, FULL_MS = 10 * 60e3, UP_AT_ONCE = 3, DOWN_AT_ONCE = 2, UP_MAX = 30, TRIES = 5;
const OLD_TEXT = '📎 здесь файл. обнови руну, чтобы открыть его';
export const LANE_SLOTS = 6;

export function createFeedFiles(c, host) {
  const { chacha20poly1305, randomBytes } = c.prims, { cat, te, unb64, unb64u, now, emit, persist, rid, histOf, saveHist } = c;
  const S = () => c.state(), feedOf = id => (S().feeds || {})[id];
  const ups = () => (S().fup = S().fup || []), downs = () => (S().fdn = S().fdn || {}), mine = () => (S().fown = S().fown || {}), dels = () => (S().fdel = S().fdel || []);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const u32 = n => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  const rd32 = b => ((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3];
  const rand = () => randomBytes(2).reduce((a, x) => a * 256 + x, 0) / 65536;
  const aad = b => cat(te.encode(LABEL), unb64u(b));
  const itemOf = (id, i) => histOf(id).find(x => x.f && x.f.i === i);
  const changed = id => { saveHist(id); emit('message', id); };

  // пакет: [3][nonce 12][AEAD(ключ файла): номер куска 4 | кусок, дополненный до полного размера]; ни номера, ни длины снаружи не видно
  function seal(k, blob, idx, bytes) {
    const plain = randomBytes(PLAIN), nonce = randomBytes(NONCE);
    plain.set(u32(idx)); plain.set(bytes, IDX);
    return cat(Uint8Array.of(PKT), nonce, chacha20poly1305(unb64(k), nonce, aad(blob)).encrypt(plain));
  }
  function open(d, pkt) {
    if (pkt.length !== SIZE || pkt[0] !== PKT) return null;
    let p; try { p = chacha20poly1305(unb64(d.k), pkt.slice(1, 1 + NONCE), aad(d.b)).decrypt(pkt.slice(1 + NONCE)); } catch { return null; }
    const idx = rd32(p); if (idx >= d.n) return null;
    return { idx, bytes: p.slice(IDX, IDX + (idx < d.n - 1 ? c.FILE_CHUNK : d.s - (d.n - 1) * c.FILE_CHUNK)) };
  }

  // ---------- отправка ----------
  async function send(id, prep, x, q) {
    host.mayPost(id);
    if (x !== undefined && x !== '' && !c.textOk(x)) throw new Error('подпись слишком длинная');
    if (ups().length >= UP_MAX) throw new Error('уже много файлов в очереди: дождись, пока уйдут');
    const h = c.prepFile(prep), f = feedOf(id), mid = rid(), n = c.nChunks(h.s), quote = q && typeof q.id === 'string' ? { id: q.id } : null;
    await c.storeOwn(h, prep.bytes);
    ups().push(Object.assign({ i: h.i, c: id, mid, h, n, pad: c.padCount(n) - n, nx: 0, b: null }, x ? { x } : {}, quote ? { q: quote } : {}));
    c.addHist(id, Object.assign({ id: mid, me: true, ts: now(), st: 'wait', from: f.me.pk, f: c.localF(h), up: { done: 0, total: n } }, x ? { x } : {}, quote ? { q: quote } : {}));
    persist(); emit('message', id);
    return mid;
  }
  const active = () => ups().slice(0, UP_AT_ONCE), alive = u => c.alive() && ups().includes(u);
  const restart = u => { if (u.b) { delete mine()[u.b.f]; u.b = null; } u.nx = 0; u.pad = c.padCount(u.n) - u.n; u.tries = (u.tries || 0) + 1; if (u.tries > TRIES) fail(u, 'nofit'); };
  function release(u) { S().fup = ups().filter(x => x !== u); c.unload(u.i); }
  function fail(u, why) {
    if (u.b) discard(u.b.f);
    release(u);
    const it = itemOf(u.c, u.i); if (it) { it.f[why] = 1; delete it.up; changed(u.c); }
  }
  // по куску от каждого файла по кругу. Настоящие кончились — дополнение до «корзины», чтобы почта не знала точного размера
  async function plan(picks, K, only) {
    const list = active().filter(u => u.b && (!only || u.i === only)).map(u => [u, picks.filter(p => p.fu === u).length]);
    for (let more = true; more && picks.length < K;) {
      more = false;
      for (const e of list) {
        const [u, j] = e; if (picks.length >= K || !alive(u)) continue;
        const idx = u.nx + j;
        if (idx >= u.n + u.pad) continue;
        const pick = { fu: u, idx, pad: idx >= u.n, w: u.b.w, blob: u.b.f };
        if (pick.pad) pick.wire = cat(Uint8Array.of(PKT), randomBytes(SIZE - 1));
        else {
          const bytes = await c.fileBytes(u.i);
          if (!alive(u) || !u.b) continue;
          if (!bytes) { fail(u, 'lost'); continue; }
          pick.wire = seal(u.h.k, u.b.f, idx, bytes.subarray(idx * c.FILE_CHUNK, (idx + 1) * c.FILE_CHUNK));
        }
        e[1]++; picks.push(pick); more = true;
      }
    }
  }
  function full(u) { u.fullAt = u.fullAt || now(); if (now() - u.fullAt > FULL_MS) fail(u, 'nofit'); }
  function sent(p, res, dirty) {
    const u = p.fu; if (!alive(u) || !u.b || u.b.f !== p.blob) return false;
    if (res === 'gone') { restart(u); return false; }
    if (res === 'full') { full(u); return false; }
    if (res !== 'ok') return false;
    delete u.fullAt;
    if (p.pad) { u.pad = Math.max(0, u.pad - 1); return true; }
    if (p.idx !== u.nx) return false;
    u.nx++;
    const it = itemOf(u.c, u.i); if (it && it.up) { it.up.done = u.nx; dirty.add(u.c); }
    return true;
  }
  const uploaded = u => !!u.b && u.nx >= u.n && !u.pad;
  // файл на месте целиком: первый пакет не срезан нехваткой места. Тогда о нём узнаёт группа
  function publish(u) {
    const f = feedOf(u.c), it = itemOf(u.c, u.i), h = Object.assign({}, u.h, { b: u.b.f }); delete h.i;
    if (!f || !it) return cancel(u);
    try { host.mayPost(u.c); } catch { return fail(u, 'deny'); }
    try { host.post(f, Object.assign({ t: 'p', id: u.mid, ts: now(), x: OLD_TEXT + (u.x ? '\n\n' + u.x : ''), f: h }, u.x ? { c: u.x } : {}, u.q ? { q: u.q } : {})); } catch { return; }   // ключ группы ещё не пришёл: попробуем в другой раз
    it.f.src = { b: u.b.f, k: u.h.k, hs: u.h.hs }; it.st = 'sent'; delete it.up;
    release(u); changed(u.c);
  }
  function checked(u, r) {
    if (!r) return;
    if (r.gone) return restart(u);
    if (r.trim || !r.p.length || r.p[0][0] !== 1) return fail(u, 'nofit');
    publish(u);
  }
  const caption = (i, x) => { const u = ups().find(y => y.i === i); if (u) u.x = x; };
  const cancel = u => { if (u.b) discard(u.b.f); release(u); };

  // ---------- приём ----------
  // заголовок из чужого сообщения. Номер файла на устройстве свой, случайный: чужим номером нельзя задеть уже скачанное
  function read(body) {
    const h = body.f; if (!h || typeof h !== 'object' || typeof h.b !== 'string' || !FEED_RE.test(h.b) || !c.fileOk(Object.assign({}, h, { i: NO_ID }))) return null;
    return Object.assign(c.localF(Object.assign({}, h, { i: rid() })), { src: { b: h.b, k: h.k, hs: h.hs } });
  }
  function arrived(f, it) {
    const day = Math.floor(now() / 864e5), a = S().fauto && S().fauto.d === day ? S().fauto : (S().fauto = { d: day, b: 0 });
    if (it.f.s > AUTO_MAX || it.f.kd === 'file' && it.f.s > AUTO_MAX / 4 || now() - it.ts > AUTO_FRESH || a.b + it.f.s > AUTO_DAY) return;
    a.b += it.f.s; start(f.id, it, now() + (c.lanesOn ? AUTO_WAIT * rand() : 0));
  }
  function start(id, it, from) {
    const s = it.f.src; if (!s || own(downs(), it.f.i)) return;
    for (const k of ['ok', 'gone', 'bad', 'far', 'lost']) delete it.f[k];
    downs()[it.f.i] = { c: id, b: s.b, k: s.k, hs: s.hs, s: it.f.s, n: c.nChunks(it.f.s), after: 0, got: 0, bm: '', from };
  }
  const find = (id, mid, from) => histOf(id).find(x => x.id === mid && x.from === from && x.f);
  function fetchFile(id, mid, from) { const it = find(id, mid, from); if (!it || it.up) return; start(id, it, 0); persist(); changed(id); }
  function stopFile(id, mid, from) { const it = find(id, mid, from); if (!it) return; dropDown(it.f.i); persist(); changed(id); }
  // файл значится скачанным, а на устройстве его нет (история приехала переносом): снова предложим скачать
  function missing(id, mid, from) { const it = find(id, mid, from); if (it && it.f.src && !it.f.far && !it.up) { delete it.f.ok; it.f.far = 1; changed(id); } }
  function dropDown(i) { if (own(downs(), i)) { delete downs()[i]; c.blobs.delPrefix('p:' + i + ':').catch(() => {}); } }
  const loading = () => Object.entries(downs()).filter(([, d]) => (d.from || 0) <= now()).slice(0, DOWN_AT_ONCE);
  function done(i, d, mark) {
    delete downs()[i];
    if (mark) c.blobs.delPrefix('p:' + i + ':').catch(() => {});
    const it = itemOf(d.c, i); if (it) { it.f[mark || 'ok'] = 1; changed(d.c); }
    if (!mark) emit('file', i);
  }
  async function take(i, d, list) {
    const still = () => c.alive() && downs()[i] === d;
    if (list.some(r => !r || !Array.isArray(r.p))) return;
    if (list.some(r => r.gone)) return done(i, d, 'gone');
    const bits = d.bm ? unb64(d.bm) : new Uint8Array(Math.ceil(d.n / 8));
    const from = d.after; let last = null;
    for (const [j, r] of list.entries()) {
      if (d.after < from + j * 2) break;                      // предыдущий ответ неполный: этот прочитаем заново, чтобы ничего не пропустить
      last = r;
      for (const [seq, raw] of r.p) {
        if (seq <= d.after) continue;
        const x = open(d, unb64(raw));
        if (x && !(bits[x.idx >> 3] & (1 << (x.idx & 7)))) {
          try { await c.blobs.put(c.partKey(i, x.idx), x.bytes); } catch { d.from = now() + 60e3; emit('full'); return; }
          if (!still()) { c.blobs.delPrefix('p:' + i + ':').catch(() => {}); return; }
          bits[x.idx >> 3] |= 1 << (x.idx & 7); d.bm = c.b64(bits); d.got++;
        }
        d.after = seq;
      }
    }
    emit('progress', d.c);
    if (d.got >= d.n) {
      let how; try { how = await c.assemble(i, d.n, d.s, d.hs); } catch { d.from = now() + 60e3; return; }
      if (!still()) { c.blobs.del('f:' + i).catch(() => {}); return; }
      if (how === 'part') { Object.assign(d, { after: 0, got: 0, bm: '' }); return; }   // куски пропали с диска: читаем заново
      return done(i, d, how === 'bad' ? 'bad' : '');
    }
    if (!last.more && last.p.length < 2 || d.after > d.n * 2 + 64) done(i, d, 'gone');
  }

  // ---------- удаление с почты ----------
  function discard(b) { const m = mine()[b]; if (!m) return; delete mine()[b]; dels().push({ f: b, o: m.o, at: now() + (c.lanesOn ? DEL_WAIT * rand() : 0) }); }
  function unpublish(it) { if (it.f && it.f.src && it.me) discard(it.f.src.b); }
  // сообщение исчезло с устройства: недоотправленное дальше не шлём, недокачанное не качаем
  function drop(i) { const u = ups().find(x => x.i === i); if (u) cancel(u); dropDown(i); }
  function left(id, all) { for (const u of ups().filter(x => x.c === id)) cancel(u); for (const [i, d] of Object.entries(downs())) if (d.c === id) dropDown(i); if (all) for (const [b, m] of Object.entries(mine())) if (m.c === id) discard(b); }
  async function erase(x, net) {
    try { await net.feedDel({ f: x.f, o: x.o }); }
    catch (e) {                                               // «нет такой ленты» — уже стёрт. Остальное повторяем, пока почта не удалит его сама по сроку
      x.t = x.t || now(); x.n = (x.n || 0) + 1; x.at = now() + Math.min(36e5, 60e3 * x.n);
      if (now() - x.t < LIFE && !/: 40[034]$/.test(e.message)) return;
    }
    S().fdel = dels().filter(y => y !== x);
  }
  const wipe = () => [...Object.entries(mine()).map(([f, m]) => ({ f, o: m.o })), ...dels()].map(x => c.laneNet(c.once()).feedDel({ f: x.f, o: x.o }));

  // ---------- такт ----------
  async function born(u, net) {
    let r;
    try { r = await net.feedNew(); }
    catch (e) {                                               // норма почты исчерпана, нет места или связи: попробуем позже
      if (!alive(u)) return;
      u.wait = now() + (/: (4\d\d|507)$/.test(e.message) ? 60e3 : 15e3);
      if (/: 507$/.test(e.message)) full(u);
      return;
    }
    delete u.wait;
    mine()[r.f] = { o: r.o, c: u.c, ts: now() };
    if (!alive(u)) { discard(r.f); return; }
    u.b = { f: r.f, w: r.w };
  }
  const dueDel = () => { for (const [b, m] of Object.entries(mine())) if (now() - m.ts > LIFE && !ups().some(u => u.b && u.b.f === b)) discard(b); return dels().find(x => x.at <= now()); };
  // просьбы, которым не нужен ответ с пакетами: на сайте такая встаёт на место одного чтения, поэтому число запросов прежнее
  const unborn = u => !u.b && (u.wait || 0) <= now();
  const chores = () => !!dueDel() || active().some(unborn);
  async function chore() {
    const x = dueDel(), u = active().find(unborn);
    if (x && !(u && x.n)) await erase(x, c.laneNet(c.once())); else if (u) await born(u, c.laneNet('blob:' + u.i));
  }
  // кому нужно чтение: свой файл проверить (одно место), чужой скачать (сколько дадут)
  const jobs = () => [...active().filter(uploaded).map(u => ({ f: u.b.f, at: () => [0], take: l => { if (alive(u) && uploaded(u)) checked(u, l[0]); } })),
    ...loading().map(([i, d]) => ({ f: d.b, at: k => Array.from({ length: k }, (_, j) => d.after + j * 2), take: l => take(i, d, l) }))];
  // дорожки Tor: у каждого файла свои часы и своя дорожка
  function loops() {
    for (const u of active()) c.laneLoop('blob:' + u.i, () => active().includes(u) && (unborn(u) || uploaded(u)), async () => {
      const net = c.laneNet('blob:' + u.i);
      try { if (!u.b) await born(u, net); else checked(u, (await net.feedRead([[u.b.f, 0]]))[0]); } catch { return; }
      if (c.alive()) persist();
    }, true);
    for (const [i, d] of loading()) c.laneLoop('blob:' + i, () => downs()[i] === d && (d.from || 0) <= now(), async () => {
      try { await take(i, d, await c.laneNet('blob:' + i).feedRead(Array.from({ length: LANE_SLOTS }, (_, j) => [d.b, d.after + j * 2]))); } catch { return; }
      if (c.alive()) persist();
    }, true);
    if (dueDel()) c.laneLoop('blob-del', () => !!dueDel(), async () => { const x = dueDel(); if (x) await erase(x, c.laneNet(c.once())); if (c.alive()) persist(); }, true);
  }
  const holds = () => Object.keys(mine()).length > 0 || dels().length > 0;
  const progress = i => (own(downs(), i) ? { got: downs()[i].got, n: downs()[i].n } : null);
  const sending = () => active().filter(u => u.b && !uploaded(u)).map(u => u.i);
  const keys = () => [...ups().map(u => 'blob:' + u.i), ...Object.keys(downs()).map(i => 'blob:' + i)];
  return { holds, caption, send, plan, sent, read, arrived, fetchFile, stopFile, missing, unpublish, drop, left, wipe, chores, chore, jobs, loops, progress, sending, keys };
}
