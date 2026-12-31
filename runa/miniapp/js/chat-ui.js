// runa: интерфейс чатов и групп. Логика и криптография — в chat-core.js, здесь только экран и ритм опроса.
import { createChat, createNet, createMixNet, createLaneNet, GROUP_MAX, INVITE_DIGITS, FILE_MAX, FILE_CHUNK, RATE, RX_SET, padCount, cleanFileName } from './chat-core.js?v=84';   // версия в адресе: см. sw.js
import { prepareFile, sniff, pixels, PIC_MAX } from './media.js?v=84';
import { PACK } from '../stickers/pack.js';

const SLOT_MS = 1500;   // ровный ритм: одна запись и один опрос раз в ~1,5 с, независимо от того, пишешь ли ты
const ICON = {
  key: '<path d="M14.5 9.5a3.5 3.5 0 1 1-1-2.5"/><path d="M13 12l7 7"/><path d="M17 16l2-2"/>',
  eye: '<path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><path d="M4 4l16 16"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  read: '<path d="M2.5 12.5l4.5 4.5 9.5-9.5"/><path d="M12 17l9.5-9.5"/>',
  swap: '<path d="M6 8h11l-3-3"/><path d="M18 16H7l3 3"/>',
  onion: '<circle cx="12" cy="13" r="7"/><path d="M12 6c-2.5 2.5-2.5 11.5 0 14"/><path d="M12 6c2.5 2.5 2.5 11.5 0 14"/><path d="M12 6V3"/>',
  photo: '<rect x="3.5" y="5" width="17" height="14" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="M4 17l5-4.5 3.5 3 3-2.5 4.5 4"/>',
  file: '<path d="M7 3.5h6.5L18.5 8.5V19a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z"/><path d="M13.5 3.5V8.5h5"/>',
  camera: '<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.5-2h5.6l1.5 2h2.2A1.5 1.5 0 0 1 20 8.5V18a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18z"/><circle cx="12" cy="13" r="3.6"/>',
  speed: '<path d="M4.5 16a7.5 7.5 0 1 1 15 0"/><path d="M12 16l4-5"/>',
  save: '<path d="M12 4v11"/><path d="M7 10.5l5 5 5-5"/><path d="M5 19.5h14"/>',
  close: '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>',
};
const KIND_LABEL = { photo: 'фото', video: 'видео', audio: 'аудио', file: 'файл' };
const fmtSize = n => (n < 1024 ? n + ' б' : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0).replace('.', ',') + ' кб' : (n / 1048576).toFixed(1).replace('.', ',') + ' мб');
const fmtDur = d => { d = Math.round(d || 0); return Math.floor(d / 60) + ':' + String(d % 60).padStart(2, '0'); };
const mediaLabel = m => (m.f.kd === 'file' ? '📎 ' + (m.f.nm || 'файл') : KIND_LABEL[m.f.kd] || 'файл');
const snippetOf = m => (m.n ? 'стикер' : m.f ? mediaLabel(m) + (m.x ? ': ' + m.x : '') : String(m.x)).replace(/\s+/g, ' ').slice(0, 120);
// галочки как в telegram: часики — ещё на устройстве, одна — ушло (и дошло), две — прочитано.
// все одной ширины: время рядом не прыгает, когда статус меняется
const ONE = '<path d="M3.7 6 6.8 9.1 13.7 1.8"/>', TWO = '<path d="M1.2 6 4.3 9.1 11.2 1.8"/><path d="M8.2 9.1 15.2 1.8"/>';
const TICK = {
  wait: ['tick wait', '<circle cx="8.5" cy="5.5" r="4.6"/><path d="M8.5 3.2v2.3l1.6 1"/>'],
  sent: ['tick', ONE],
  delivered: ['tick', TWO],
  read: ['tick read', TWO],
};
const tickEl = st => { const t = TICK[st]; if (!t) return null; const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', t[0]); s.setAttribute('viewBox', '0 0 17 11'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = t[1]; return s; };
const svg = d => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = d; return s; };

export function mountChat(app, mailboxUrl) {
  const { $, h, sticker, toast, askConfirm, askText, fingerprint, avatarFor, unb64, deps } = app;
  let core, openId = null, netDown = false, leader = false, timer = null, stopped = false, beatTimer = null, fullSaid = false;
  const onLead = [];                                          // что сделать, когда эта вкладка получит чаты (ссылка-приглашение)
  const fmtCode = c => c.slice(0, 5) + ' ' + c.slice(5);

  const nameOf = b => (deps.contacts.find(b) || {}).name || 'участник ' + fingerprint(unb64(b)).slice(0, 4).toLowerCase();
  const peerOf = id => (Object.values(core.state.ch).find(c => core.chatId(c.peer) === id) || {}).peer;
  const clock = ts => new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const when = ts => { if (!ts) return ''; const d = new Date(ts), n = new Date(); return d.toDateString() === n.toDateString() ? clock(ts) : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }); };
  const stickerFile = n => (PACK.find(s => s.id === n) || {}).file;
  // статус своего сообщения: [значок, текст]. В группе — по всем участникам
  function statusOf(m, t) {
    if (!m || !m.me || m.sys) return [null, ''];
    if (m.f && m.up) {                                         // файл ещё уходит кусками
      const hold = t && t.ch && (t.ch.upl || []).some(u => u.f === m.f.i && u.st === 'hold');
      return ['wait', hold ? 'ждёт, когда собеседник будет в сети' : `отправляется: ${Math.round(progressOf(m) * 100)}%`];
    }
    if (t && t.group) {
      const n = m.total || 1, d = (m.dl || []).length, r = (m.rd || []).length;
      if (r >= n) return ['read', n > 1 ? 'прочитали все' : 'прочитано'];
      if (d || r) return ['delivered', `доставлено ${Math.min(n, Math.max(d, r))} из ${n}` + (r ? ` · прочитали ${r}` : '')];
      return [m.st, m.st === 'wait' ? 'ждёт отправки' : 'отправлено'];
    }
    if (m.st === 'read') return ['read', 'прочитано'];
    if (m.st === 'delivered') return ['delivered', 'доставлено'];
    if (m.st === 'sent') return ['sent', 'отправлено'];
    const ch = t && t.ch;
    return ['wait', ch && ch.st !== 'ready' ? 'ждёт, когда собеседник примет приглашение' : 'ждёт отправки'];
  }
  const tgt = id => core.state.feeds && core.state.feeds[id] ? { feed: core.feeds.info(id) } : core.state.groups[id] ? { group: core.state.groups[id] } : { ch: Object.values(core.state.ch).find(c => core.chatId(c.peer) === id) };
  // «прочитано» — только когда чат правда на экране: вкладка видна и не закрыта паролем
  const seeing = () => document.visibilityState === 'visible' && !(document.getElementById('lockModal') && !document.getElementById('lockModal').hidden);
  const busyLeader = () => { if (leader) return false; toast('руна открыта в другой вкладке: продолжай там.'); return true; };

  function refresh() { renderList(); if (openId) renderConv(); app.onChange(); }
  const lastSeen = new Map();
  // короткий звук: синтез на месте, без файлов. Только пока руна на экране — фоновых уведомлений веб-версия не даёт
  let actx = null;
  function blip(kind) {
    const p = RunaTheme.get(); if ((kind === 'req' ? !p.sndq : !p.snd) || document.visibilityState !== 'visible') return;
    try {
      actx = actx || new AudioContext(); if (actx.state === 'suspended') actx.resume();
      const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime, f = kind === 'req' ? 620 : 880;
      o.type = 'sine'; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 1.5, t + .12);
      g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.07, t + .02); g.gain.exponentialRampToValueAtTime(.0001, t + .28);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + .3);
      if (kind === 'req') { const o2 = actx.createOscillator(), g2 = actx.createGain(); o2.frequency.setValueAtTime(f * 1.5, t + .14); g2.gain.setValueAtTime(.0001, t + .14); g2.gain.exponentialRampToValueAtTime(.06, t + .16); g2.gain.exponentialRampToValueAtTime(.0001, t + .42); o2.connect(g2).connect(actx.destination); o2.start(t + .14); o2.stop(t + .44); }
    } catch {}
  }
  const sessBc = typeof BroadcastChannel === 'function' ? new BroadcastChannel('runa-session') : null;
  const sessKind = x => typeof x === 'string' && x.length >= 1600 && x.length <= 12000 && /^Ug[EI][BC][A-Za-z0-9_-]+$/.test(x) ? (x[3] === 'B' ? 'offer' : 'answer') : null;
  // В адрес сессии идёт только случайная метка: номер собеседника остался бы в истории браузера, а чужая страница могла бы
  // открыть сессию с ним сама и связать посетителя с его чатом. Что за меткой, знает только эта вкладка.
  const sessRef = new Map(), SESS_TTL = 30 * 60e3;
  const refOf = s => { const x = typeof s === 'string' ? sessRef.get(s) : null; return x && Date.now() - x.at < SESS_TTL ? x : null; };
  function openSession(q) {
    const s = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join(''), u = './session.html#s=' + s;
    for (const [k, x] of sessRef) if (Date.now() - x.at > SESS_TTL) sessRef.delete(k);
    sessRef.set(s, { via: q.via, go: q.go, j: q.j, at: Date.now(), sent: 0 });
    let w = null; try { w = window.open(u, 'runa-session'); } catch {}
    if (w) return;
    try { sessionStorage.setItem('runa_sess_v1', JSON.stringify({ s, go: q.go, j: q.j })); } catch {}   // вкладка та же: спросить будет некого
    location.href = u;
  }
  if (sessBc) sessBc.onmessage = e => {
    const d = e.data || {}, ref = refOf(d.s); if (!ref) return;
    if (d.t === 'hello') { if (!ref.open) { ref.open = true; sessBc.postMessage({ t: 'open', s: d.s, go: ref.go, j: ref.j }); } return; }
    if (d.t !== 'send' || !leader || !sessKind(d.code) || ref.sent >= 3) return;
    const t = target(ref.via); if (!t || t.group || t.feed || !t.ch || t.ch.peer === undefined) return;
    ref.sent++;
    core.sendText(t.ch.peer, d.code).catch(() => toast('код сессии не ушёл: нет связи'));
  };
  const sessAnswer = (id, code) => { for (const [s, x] of sessRef) if (x.via === id && refOf(s)) sessBc.postMessage({ t: 'answer', s, code }); };
  function incoming(id) {
    const h = core.history(id), last = h[h.length - 1]; if (!last) return;
    const key = last.id + (last.me ? 'm' : 't'); if (lastSeen.get(id) === key) return; lastSeen.set(id, key);
    if (last.me || last.sys) return;
    if (sessBc && sessKind(last.x) === 'answer' && Date.now() - last.ts < 30 * 60e3) sessAnswer(id, last.x);
    if (!core.muted(id) && (id !== openId || !seeing())) { blip('msg'); if (window.runaNative) window.runaNative.note(); }
    if (core.ui().arch.includes(id) && !core.muted(id)) core.setArch(id, false);
  }
  core = createChat(Object.assign({}, deps, {
    // есть ретранслятор (поле mix в настройках сайта) — вся почта идёт через него запечатанной, см. createMixNet
    // дорожки Tor (приложение, Tor Browser на .onion): у каждого чата своя цепочка — сильнее микса, см. createLaneNet
    sleep: ms => new Promise(res => later('lane' + laneTimer++, res, Math.max(1, ms))),   // в свёрнутом окне дорожки идут тем же ритмом
    net: app.lanes ? createLaneNet(app.lanes) : app.mix ? createMixNet({ url: app.mix.url, mpk: app.mix.mpk, kpk: app.mix.kpk, prims: deps.prims }) : createNet(mailboxUrl),
    emit: (e, a) => {
      if (stopped || e === 'dropped') return;                            // шум и мусор: молча
      if (e === 'undecrypted') { if (openId) renderConv(); return; }
      if (e === 'contacts') { deps.onContacts(); if (openId) renderConv(); renderList(); return; }
      if (e === 'wiped') { toast('собеседник нажал «стереть всё»: ваша переписка стёрта и здесь.', 6000); return; }
      if (e === 'erased') { if (openId === core.chatId(a)) closeConv(); toast('собеседник снёс ваш чат у обоих: переписка удалена и здесь.', 6000); deps.onContacts(); return; }
      if (e === 'accepted') { const p = peerOf(a); blip('req'); toast(`«${p ? nameOf(p) : 'собеседник'}» принял твою заявку. чат открыт.`, 5000); if (folder === 'req') pickFolder('all'); refresh(); return; }
      if (e === 'joined-feed') { const i = core.feeds.info(a); toast(`тебя впустили в «${i ? i.name : 'канал'}»`, 4500); refresh(); return; }
      if (e === 'granted') { const i = core.feeds.info(a); toast(`ты теперь админ канала «${i ? i.name : ''}»`, 5000); refresh(); return; }
      if (e === 'feed') { refresh(); return; }
      if (e === 'knock') { blip('req'); toast('новая заявка — в папке «заявки»'); renderList(); return; }
      if (e === 'joined') { if (!$('#invModal').hidden) closeInvite(); const p = peerOf(a); toast(`«${p ? nameOf(p) : 'собеседник'}» пришёл по твоему коду. чат открыт.`); }
      if (e === 'message') incoming(a);
      if (e === 'message' && a === openId) { if (seeing()) core.markRead(a); renderConv(); renderList(); return; }
      if (e === 'progress') { if (a === openId) updateProgress(); return; }
      if (e === 'file') return;
      if (e === 'trimmed') { if (!fullSaid) { fullSaid = true; toast('память браузера заполнена: самые старые сообщения самого большого чата удалены, чтобы приходили новые.', 8000); setTimeout(() => { fullSaid = false; }, 60e3); } if (openId === a) renderConv(); return; }
      if (e === 'full') { if (!fullSaid) { fullSaid = true; toast('память браузера заполнена: файлы не докачиваются. удали старые чаты.', 6000); setTimeout(() => { fullSaid = false; }, 60e3); } return; }
      refresh();
    },
  }));

  // ---------- ритм ----------
  // таймер в воркере (js/beat.js): в свёрнутой вкладке ритм не проседает. Нет воркера — обычный setTimeout
  // воркер не загрузился — всё ожидающее переходит на обычный таймер: ритм не встаёт
  const waits = new Map();
  let ticker = null, laneTimer = 0;
  try { ticker = new Worker('./js/beat.js?v=84'); ticker.onmessage = e => { const f = waits.get(e.data); waits.delete(e.data); if (f) f(); }; ticker.onerror = () => { ticker = null; for (const f of waits.values()) setTimeout(f, 500); waits.clear(); }; } catch { ticker = null; }
  function later(id, f, ms) {
    if (!ticker) return setTimeout(f, ms);
    waits.set(id, f); ticker.postMessage({ id, ms });
    return id;
  }
  function cancel(t) { if (typeof t === 'string') { waits.delete(t); if (ticker) ticker.postMessage({ id: t, ms: 0 }); } else clearTimeout(t); }
  async function slot() {
    if (stopped) return;
    if (!ours()) { location.reload(); return; }              // фоновую вкладку браузер усыпил, и место заняла другая: вдвоём рэтчет не ведём
    try {
      if (!core.state.enabled) await core.enable();           // чаты включены всегда: без кнопок и настроек
      await core.tick();
      if (netDown) { netDown = false; refresh(); }
    } catch (e) {
      if (e && e.name === 'StorageFull') toast('память браузера заполнена: удали старые чаты.');
      if (!netDown) { netDown = true; renderList(); }
    }
    if (!stopped) timer = later('slot', slot, SLOT_MS * (.75 + Math.random() * .5));
  }
  function startLoop() {
    if (timer) return;
    const begin = async () => {
      leader = true; core.load();
      if (deps.takeResetFlag() && core.state.enabled) { try { await core.resetAll(); } catch { deps.setResetFlag(); } }   // копия из файла: рэтчет устарел, заводим каналы заново
      refresh(); slot();
      setTimeout(() => { try { core.prepareInvite(); } catch {} }, 4000);
      for (const f of onLead.splice(0)) f();
    };
    // рэтчет ведёт только одна вкладка: две разошлись бы в состоянии и сломали бы переписку
    if (navigator.locks) navigator.locks.request('runa-chat', () => { begin(); return new Promise(() => {}); });
    else leadByHeartbeat(begin);                               // http-адрес .onion: Web Locks нет, договариваемся через localStorage
    timer = timer || 1;
  }

  // Запасная блокировка: ведущая вкладка раз в 2 с отмечается в localStorage. Остальные ждут, пока отметка не устареет (6 с).
  const LEAD_KEY = 'runa_leader_v1', me = [...crypto.getRandomValues(new Uint8Array(8))].map(x => x.toString(16).padStart(2, '0')).join('');
  const readLead = () => { try { return JSON.parse(localStorage.getItem(LEAD_KEY) || 'null'); } catch { return null; } };
  const beat = () => { if (stopped) return; try { localStorage.setItem(LEAD_KEY, JSON.stringify({ id: me, ts: Date.now() })); } catch {} };
  const foreign = () => { const v = readLead(); return !!v && v.id !== me && Date.now() - v.ts < 6000; };
  // Две вкладки, открытые разом (браузер восстановил сеанс), обе увидели бы место свободным и повели бы рэтчет вдвоём, а это ломает
  // переписку. Поэтому заняв место, ждём случайную паузу и проверяем, что отметка всё ещё наша; увидели чужую позже — уступаем.
  let ours = () => true;
  function leadByHeartbeat(begin) {
    const later1 = () => setTimeout(() => { if (!stopped) leadByHeartbeat(begin); }, 3000);
    if (foreign()) { renderList(); later1(); return; }
    beat();
    setTimeout(() => {
      if (stopped) return;
      if (foreign()) { renderList(); later1(); return; }
      const again = () => {
        if (stopped) return;
        if (foreign()) { location.reload(); return; }         // место заняла другая вкладка: начинаем заново уже как вторая
        beat(); beatTimer = later('lead', again, 2000);
      };
      again();
      ours = () => { const v = readLead(); return !v || v.id === me; };
      addEventListener('pagehide', () => { const x = readLead(); if (x && x.id === me) try { localStorage.removeItem(LEAD_KEY); } catch {} });
      begin();
    }, 250 + (crypto.getRandomValues(new Uint8Array(1))[0] * 3));
  }


  // ---------- каналы и группы на лентах (js/feeds.js) ----------
  const SVG_CH = '<path d="M4 10v4a1 1 0 0 0 1 1h2l5 4V5L7 9H5a1 1 0 0 0-1 1Z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/>';
  const isFeed = id => !!(core.state.feeds && core.state.feeds[id]);
  const feedAva = (info, small) => { if (info.ava && app.avaFrom) { const a = app.avaFrom(info.ava, info.name); a.classList.add('feedpic'); if (small) a.classList.add('sm'); return a; } const e = h('span', { class: 'ava feed' + (small ? ' sm' : ''), 'aria-hidden': 'true' }); if (info.kind === 'c') e.append(svg(SVG_CH)); else e.textContent = String((info.roster || []).length || info.count || '·'); e.style.setProperty('--h', parseInt(hexOf(info.id), 16) % 360); return e; };
  const hexOf = id => [...id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 65536, 7).toString(16);
  const feedSub = i => i.wait ? 'ждём, когда тебя впустят' : i.gone ? 'канал удалён владельцем' : i.kind === 'g' ? `группа · участников: ${(i.roster || []).length} из 100` : i.pub ? (i.tag ? '@' + i.tag + ' · ' : '') + 'публичный канал' : 'частный канал';
  const link = (k, v) => location.origin + location.pathname.replace(/[^/]*$/, '') + '#' + k + '=' + v;
  async function qrSheet(title, sub, url) {
    const holder = h('div', { class: 'qr-holder' }), copy = h('button', { class: 'btn primary block', type: 'button' }, 'копировать ссылку');
    copy.onclick = () => app.copy(url, copy);
    app.sheet(h('h3', {}, title), h('p', { class: 'muted-note', style: 'text-align:left' }, sub), holder, h('p', { class: 'mono link-line' }, url), copy, h('button', { class: 'btn block', type: 'button', style: 'margin-top:8px', onclick: () => app.closeSheet() }, 'готово'));
    try { const im = new Image(); im.alt = 'qr-код'; im.src = await app.qr(url); holder.append(im); } catch { holder.append(h('p', {}, 'не вышло нарисовать qr.')); }
  }
  function createSheet(kind) {
    if (busyLeader()) return;
    const nm = h('input', { type: 'text', placeholder: kind === 'c' ? 'название канала' : 'название группы', maxlength: '40', 'aria-label': 'название' });
    const about = h('input', { type: 'text', placeholder: 'описание (необязательно)', maxlength: '300', 'aria-label': 'описание' });
    const tag = h('input', { type: 'text', placeholder: '@тег канала латиницей', maxlength: '25', autocapitalize: 'none', spellcheck: 'false', 'aria-label': 'тег канала' });
    let pub = false;
    const seg = (opts, val, on) => { const s0 = h('div', { class: 'seg', role: 'group' }, opts.map(([v, t]) => { const b = h('button', { type: 'button', 'aria-pressed': String(v === val) }, t); b.onclick = () => { s0.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); on(v); }; return b; })); return s0; };
    const tagRow = h('div', { hidden: 'hidden' }, tag, h('p', { class: 'muted-note', style: 'text-align:left;margin-top:6px' }, 'по тегу и названию канал найдут в поиске. посты публичного канала читает любой — и сервер тоже. кто подписан, не знает никто.'));
    const err = h('p', { class: 'err', hidden: 'hidden' }), go = h('button', { class: 'btn primary block', type: 'button' }, 'создать');
    go.onclick = async () => {
      go.disabled = true; go.textContent = 'создаю…'; err.hidden = true;
      try {
        const id = await core.feeds.create(kind, { name: nm.value, about: about.value, pub, tag: pub ? core.normTag(tag.value) : '', nm: core.state.name || '' });
        app.closeSheet(); app.goChats(); openConv(id);
        if (kind === 'g') setTimeout(() => pickInvite(id), 350);
        else toast(pub ? 'канал создан. поделись тегом или ссылкой из ⋯' : 'канал создан. позови людей из ⋯', 5000);
      } catch (e) { err.textContent = e.name === 'NetError' ? 'нет связи с сервером. попробуй ещё раз.' : e.message; err.hidden = false; go.disabled = false; go.textContent = 'создать'; }
    };
    const kids = [h('h3', {}, kind === 'c' ? 'новый канал' : 'новая группа'), nm, about];
    if (kind === 'c') kids.push(h('span', { class: 'look-l', style: 'margin-top:12px' }, 'кто читает'), seg([[false, 'по приглашению'], [true, 'любой, через поиск']], false, v => { pub = v; tagRow.hidden = !v; }), tagRow);
    kids.push(h('p', { class: 'muted-note', style: 'text-align:left;margin-top:8px' }, kind === 'g' ? 'до 100 человек. у каждого сообщения свой ключ, он стирается сразу после прочтения. ключ группы меняется при каждом входе и выходе, раз в сутки и каждые 100 сообщений. каждое сообщение подписано и обычной, и постквантовой подписью. новичок видит переписку с момента входа. сервер не знает, кто из группы пишет.' : 'админы подписывают посты обычной и постквантовой подписью. новый подписчик частного канала видит посты с момента входа.'), err, h('div', { class: 'row-actions' }, go, h('button', { class: 'btn block', type: 'button', onclick: () => app.closeSheet() }, 'отмена')));
    app.sheet(...kids);
    setTimeout(() => nm.focus(), 80);
  }
  async function inviteFlow(id) {
    const label = await askText('для кого приглашение?', '');
    if (label === null || label === undefined) return;
    try { const code = core.feeds.invite(id, label || 'приглашение'); persistNote(); await qrSheet('приглашение', `одноразовое, на 7 дней. пометка «${label || 'приглашение'}» видна только тебе. отправь ссылку человеку лично.`, link('j', code)); }
    catch (e) { toast(e.message); }
  }
  const persistNote = () => { renderList(); };
  // позвать в группу или частный канал людей из контактов: каждому — личное одноразовое приглашение внутри вашего чата
  function pickInvite(id) {
    const i = core.feeds.info(id);
    const list = deps.contacts.all().filter(c => c.mail && core.state.ch[c.bundle] && core.state.ch[c.bundle].st === 'ready');
    if (!list.length) return toast('в контактах пока никого, с кем открыт чат. позови ссылкой: ⋯ → пригласить.', 5000);
    const boxes = list.map(c => { const x = h('input', { type: 'checkbox', value: c.bundle }); return { x, row: h('label', { class: 'chk' }, x, avatarFor(c.bundle, c.name), h('span', {}, c.name)) }; });
    const go = h('button', { class: 'btn primary block', type: 'button' }, 'позвать');
    go.onclick = () => {
      const sel = boxes.filter(b => b.x.checked).map(b => b.x.value); if (!sel.length) return toast('выбери, кого позвать.');
      try { const n = core.inviteToFeed(id, sel); app.closeSheet(); toast(n ? `приглашения ушли: ${n}. когда примут, ключ дойдёт сам.` : 'не вышло: чаты ещё не открыты.'); } catch (e) { toast(e.message); }
    };
    app.sheet(h('h3', {}, 'позвать в «' + i.name + '»'), h('p', { class: 'muted-note' }, 'каждый получит одноразовое приглашение в вашем личном чате. сервер не узнает, кого ты позвал.'),
      h('div', { class: 'chk-list' }, boxes.map(b => b.row)), go, h('button', { class: 'btn block', type: 'button', style: 'margin-top:8px', onclick: () => app.closeSheet() }, 'отмена'));
  }
  function memberMenu(id, r) {
    const i = core.feeds.info(id), rows = [];
    if (i.owner && r.role !== 'owner') {
      if (r.role === 'admin') {
        rows.push(sheetRow('<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6L12 3Z"/>', 'права админа', (r.perms || []).map(p => core.feedPerms[p]).join(', '), () => permsSheet(id, r)));
        rows.push(sheetRow('<path d="M6 12h12"/>', 'убрать из админов', '', () => core.feeds.setRole(id, r.pk, 'member')));
      } else rows.push(sheetRow('<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6L12 3Z"/>', 'сделать админом', '', () => permsSheet(id, r)));
    }
    if (r.role !== 'owner' && i.can('ban')) rows.push(sheetRow('<path d="M6 6l12 12M18 6L6 18"/>', 'удалить', 'ключ сменится: он больше не прочтёт новое', async () => { if (await askConfirm('удалить участника?', `«${r.nm}» больше не прочтёт новых сообщений: ключ сменится.`, 'удалить')) { try { await core.feeds.removeMember(id, r.pk); toast('удалён'); } catch (e) { toast(e.message); } } }, true));
    if (!rows.length) return;
    app.sheet(h('h3', {}, r.nm), r.label ? h('p', { class: 'muted-note' }, 'приглашение: ' + r.label) : null, h('div', { class: 'rows' }, rows), h('button', { class: 'btn block', type: 'button', style: 'margin-top:10px', onclick: () => app.closeSheet() }, 'отмена'));
  }
  function permsSheet(id, r) {
    const cur = new Set(r.role === 'admin' ? r.perms || [] : ['post', 'del', 'pin', 'inv']);
    const boxes = core.feedPermList.map(p => { const i0 = h('input', { type: 'checkbox' }); i0.checked = cur.has(p); return { p, i0, row: h('label', { class: 'chk' }, i0, h('span', {}, core.feedPerms[p])) }; });
    const go = h('button', { class: 'btn primary block', type: 'button' }, 'сохранить');
    go.onclick = () => { try { core.feeds.setRole(id, r.pk, 'admin', boxes.filter(b => b.i0.checked).map(b => b.p)); app.closeSheet(); toast(`«${r.nm}» — админ`); } catch (e) { toast(e.message); } };
    app.sheet(h('h3', {}, 'права: ' + r.nm), h('div', { class: 'chk-list' }, boxes.map(b => b.row)), h('div', { class: 'row-actions' }, go, h('button', { class: 'btn block', type: 'button', onclick: () => app.closeSheet() }, 'отмена')));
  }
  function grantSheet(id) {
    const list = deps.contacts.all().filter(c0 => core.state.ch[c0.bundle] && core.state.ch[c0.bundle].st === 'ready');
    if (!list.length) return toast('админом можно сделать человека, с которым у тебя открыт чат.');
    app.sheet(h('h3', {}, 'новый админ'), h('p', { class: 'muted-note', style: 'text-align:left' }, 'ключи канала уйдут ему внутри вашего личного чата. подписчики и сервер не узнают, кто это.'),
      h('div', { class: 'rows' }, list.map(c0 => sheetRow('<circle cx="12" cy="8.5" r="3.6"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/>', c0.name, '', () => { try { core.grantAdmin(id, c0.bundle, ['post', 'edit', 'del', 'pin']); toast(`«${c0.name}» станет админом, когда получит твоё сообщение`); } catch (e) { toast(e.message); } }))),
      h('button', { class: 'btn block', type: 'button', style: 'margin-top:10px', onclick: () => app.closeSheet() }, 'отмена'));
  }
  function editFeed(id) {
    const i = core.feeds.info(id), nm = h('input', { type: 'text', maxlength: '40', 'aria-label': 'название' }), ab = h('input', { type: 'text', maxlength: '300', placeholder: 'описание', 'aria-label': 'описание' });
    nm.value = i.name; ab.value = i.about || '';
    const go = h('button', { class: 'btn primary block', type: 'button' }, 'сохранить');
    go.onclick = () => { try { core.feeds.update(id, { name: nm.value, about: ab.value }); app.closeSheet(); } catch (e) { toast(e.message); } };
    app.sheet(h('h3', {}, 'профиль'), nm, ab, h('div', { class: 'row-actions' }, go, h('button', { class: 'btn block', type: 'button', onclick: () => app.closeSheet() }, 'отмена')));
  }
  function feedSheet(id) {
    const i = core.feeds.info(id); if (!i) return;
    ourSheet = true;
    const rows = [];
    if (i.pub && i.tag) rows.push(sheetRow('<path d="M4 9h16M4 15h16M10 3L8 21M16 3l-2 18"/>', 'ссылка и qr', '@' + i.tag + (i.review ? ' · название ждёт проверки, по тегу находится' : ''), () => qrSheet('@' + i.tag, 'по ссылке откроют канал и смогут подписаться.', link('c', i.tag + (core.feeds.pin(id) ? '.' + core.feeds.pin(id) : '')))));
    if (i.pub && i.owner) rows.push(sheetRow('<circle cx="12" cy="8.5" r="3.6"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/>', 'добавить админа', 'из твоих контактов', () => grantSheet(id)));
    if (!i.pub && !i.wait && (i.owner || i.can('inv'))) rows.push(sheetRow('<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c0-3 2.4-5 5.5-5s5.5 2 5.5 5"/><path d="M16 6a3 3 0 0 1 0 5.5"/><path d="M20.5 19c0-2.4-1-4-2.8-4.7"/>', 'позвать из контактов', 'приглашение придёт им в «заявки»', () => pickInvite(id)));
    if (!i.pub && !i.wait && (i.owner || i.can('inv'))) rows.push(sheetRow('<circle cx="10" cy="8" r="3.5"/><path d="M3.5 20c0-3.6 2.9-6 6.5-6"/><path d="M18.5 14v6M15.5 17h6"/>', 'пригласить', 'одноразовая ссылка с пометкой «для кого»', () => inviteFlow(id)));
    if (i.owner || i.can('info')) rows.push(sheetRow('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/>', 'название и описание', '', () => editFeed(id)));
    if ((i.owner || i.can('info')) && app.pickAva) rows.push(sheetRow('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="10" r="3"/><path d="M6.5 18c1.3-2.2 3.2-3.3 5.5-3.3s4.2 1.1 5.5 3.3"/>', i.kind === 'g' ? 'аватар группы' : 'аватар канала', i.ava ? 'сменить или убрать' : 'маскот или фото',
      () => app.pickAva(i.ava, a => { try { core.feeds.update(id, { ava: a }); app.closeSheet(); toast(a ? 'аватар сохранён' : 'аватар убран'); } catch (e) { toast(e.message); } }, i.kind === 'g' ? 'его увидят все участники группы.' : 'его увидят все подписчики.')));
    rows.push(sheetRow('<path d="M14 5h5v14h-5"/><path d="M10 8l-4 4 4 4"/><path d="M6 12h9"/>', i.owner ? (i.kind === 'g' ? 'снести группу у всех' : 'снести канал у всех') : i.kind === 'g' ? 'выйти из группы' : 'отписаться', i.owner ? 'лента и всё в ней исчезнут с сервера' : '', async () => {
      if (!(await askConfirm(i.owner ? 'снести у всех?' : 'уйти?', i.owner ? 'лента удалится с сервера, у участников она перестанет обновляться. вернуть нельзя.' : 'переписка удалится у тебя.', i.owner ? 'снести' : 'уйти'))) return;
      closeConv(); await core.feeds.leave(id); toast(i.owner ? 'снесено' : 'готово');
    }, true));
    const staff = i.owner || i.can('ban') || i.can('adm');
    const people = i.kind === 'c' && !staff ? [] : (i.roster || []).filter(r => i.kind === 'g' || staff).sort((a, b) => (a.role === 'owner' ? -2 : a.role === 'admin' ? -1 : 0) - (b.role === 'owner' ? -2 : b.role === 'admin' ? -1 : 0));
    const plist = people.map(r => { const b = h('button', { class: 'rowi', type: 'button' }, h('span', { class: 'ava sm', style: `--h:${parseInt(hexOf(r.pk), 16) % 360}` }, ([...r.nm][0] || '·').toUpperCase()), h('span', { class: 'tx' }, r.pk === i.me ? r.nm + ' (ты)' : r.nm, h('small', {}, r.role === 'owner' ? 'владелец' : r.role === 'admin' ? 'админ' : r.label ? 'по приглашению «' + r.label + '»' : 'участник'))); b.onclick = () => memberMenu(id, r); return b; });
    app.sheet(h('div', { class: 'prof-sheet' }, feedAva(i), h('h3', {}, i.name), h('p', { class: 'muted-note' }, feedSub(i))), i.about ? h('p', { class: 'about-line' }, i.about) : null,
      h('div', { class: 'rows' }, rows), plist.length ? h('p', { class: 'sec-title' }, i.kind === 'g' ? 'участники' : 'админы и участники') : null, plist.length ? h('div', { class: 'rows' }, plist) : null,
      i.trim ? h('p', { class: 'note-s' }, 'место канала закончилось: старые посты удаляются.') : null,
      h('button', { class: 'btn block', type: 'button', style: 'margin-top:10px', onclick: () => { ourSheet = false; app.closeSheet(); } }, 'закрыть'));
  }
  function joinSheet(code) {
    if (busyLeader()) return;
    const v = core.feeds.readInvite(code); if (!v) return toast('приглашение повреждено или от старой версии руны: попроси новое');
    const nm = h('input', { type: 'text', maxlength: '40', placeholder: 'твоё имя здесь', 'aria-label': 'имя' }); nm.value = core.state.name || '';
    const go = h('button', { class: 'btn primary block', type: 'button' }, v.t === 'g' ? 'вступить' : 'подписаться');
    go.onclick = async () => { go.disabled = true; try { const id = await core.feeds.join(code, nm.value); app.closeSheet(); app.goChats(); openConv(id); toast('записка ушла владельцу. как только он выйдет в сеть, тебя впустят.', 5000); } catch (e) { toast(e.name === 'NetError' ? 'нет связи. попробуй ещё раз.' : e.message); go.disabled = false; } };
    app.sheet(h('h3', {}, (v.t === 'g' ? 'группа «' : 'канал «') + (v.n || '') + '»'), h('p', { class: 'muted-note', style: 'text-align:left' }, 'тебя здесь увидят под этим именем. твой основной профиль никто не узнает.'), nm, h('div', { class: 'row-actions' }, go, h('button', { class: 'btn block', type: 'button', onclick: () => app.closeSheet() }, 'отмена')));
  }
  async function channelLink(tag, pin) {
    try {
      const cd = await core.feeds.byTag(tag); if (!cd) return toast('такого канала нет');
      if (pin && core.feeds.cardPin(cd) !== pin) return toast('под этим тегом на сервере другой канал, не тот, что в ссылке: ссылка старая или канал подменили. не подписывайся, спроси новую ссылку у автора.', 9000);
      app.sheet(h('div', { class: 'prof-sheet' }, h('span', { class: 'ava feed' }, svg(SVG_CH)), h('h3', {}, cd.n), h('p', { class: 'muted-note' }, '@' + cd.t)), cd.a ? h('p', { class: 'about-line' }, cd.a) : null,
        h('button', { class: 'btn primary block', type: 'button', onclick: () => { let id; try { id = core.feeds.subscribe(cd); } catch (e) { return toast(e.message); } app.closeSheet(); app.goChats(); openConv(id); } }, 'подписаться'),
        h('button', { class: 'btn block', type: 'button', style: 'margin-top:8px', onclick: () => app.closeSheet() }, 'отмена'));
    } catch { toast('нет связи'); }
  }
  // поиск каналов: по началу названия или тегу, с паузой после набора
  let findT = 0, findQ = '', found = [];
  // Поле поиска общее, и в него пишут имена людей и куски переписки. Поэтому сам собой на сервер уходит только запрос с «@» (так
  // ищут тег); остальное — лишь когда человек нажал «искать среди каналов». До выпуска 72 серверу уходила каждая набранная строка.
  function findChannels(q, asked) {
    clearTimeout(findT);
    if (q !== findQ) { found = []; }
    if (q.length < 2 || q === findQ || !(asked || q.startsWith('@'))) return;
    findT = setTimeout(async () => { try { const r = await core.feeds.find(q); found = r; findQ = q; renderList(); } catch { found = []; if (asked) toast('нет связи'); } }, asked ? 0 : 450);
  }
  function findRow(q) {
    const b = h('button', { class: 'req-banner', type: 'button' }, svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>'), h('span', {}, `искать «${q}» среди каналов`), h('span', { class: 'chev', 'aria-hidden': 'true' }));
    b.onclick = () => findChannels(q, true); return b;
  }
  function foundRows() {
    return found.filter(cd => !isFeed('f' + cd.f)).map(cd => { const b = h('button', { class: 'chat-row', type: 'button' }, h('span', { class: 'ava feed', 'aria-hidden': 'true' }, svg(SVG_CH)), h('span', { class: 'cr-main' }, h('span', { class: 'cr-top' }, h('span', { class: 'cr-name' }, cd.n), h('span', { class: 'cr-time' }, '@' + cd.t)), h('span', { class: 'cr-bot' }, h('span', { class: 'cr-last' }, cd.a || 'публичный канал')))); b.onclick = () => { const id = core.feeds.subscribe(cd); openConv(id); toast('подписка оформлена'); }; return b; });
  }

  // ---------- список: папки, архив, закрепы ----------
  // «все чаты» и «заявки» есть всегда, свои папки — до шести. Всё это живёт только на устройстве (core.ui()).
  let folder = 'all', folderL = null, archOpen = false;
  let searchOn = false;
  const SVG_ARCH = '<rect x="3.5" y="4" width="17" height="5" rx="1.5"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"/>';
  const SVG_PIN = '<path d="M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5Z"/><path d="M12 14v6"/>';
  const SVG_MUTE = '<path d="M8 5.5A6 6 0 0 1 18 10v3l2 3H8M6 9.5V13l-2 3h4M10 19a2 2 0 0 0 4 0M3 3l18 18"/>';
  const reqCount = () => Object.values(core.state.req).filter(q => !q.parked).length + Object.keys(core.state.invites).length + Object.keys(core.state.knocks || {}).length + Object.keys(core.state.finv || {}).length;
  function renderFolders() {
    const box = $('#folderChips'); if (!box) return;
    const u = core.ui(), n = reqCount(), list = [['all', 'все чаты'], ['req', 'заявки', n], ...u.fold.map(f => [f.id, f.name])];
    if (list.every(([k]) => k !== folder)) folder = 'all';
    const sig = JSON.stringify([list, folder]); if (box.dataset.sig === sig) return; box.dataset.sig = sig;
    const btns = list.map(([k, t, c]) => { const b = h('button', { type: 'button', role: 'tab', 'aria-selected': String(k === folder), 'data-f': k }, t, c ? h('em', {}, String(c)) : null); b.onclick = () => pickFolder(k); return b; });
    const add = h('button', { type: 'button', class: 'add', 'aria-label': 'новая папка' }, '+'); add.onclick = () => folderEdit(null);
    box.replaceChildren(h('span', { class: 'drop', 'aria-hidden': 'true' }), ...btns, ...(u.fold.length < core.FOLD_MAX ? [add] : []));
    folderL = RunaFx.Liquid(box, { items: () => [...box.querySelectorAll('button[data-f]')] });
    requestAnimationFrame(() => folderL.go(Math.max(0, list.findIndex(([k]) => k === folder)), true));
  }
  function pickFolder(k) {
    folder = k; archOpen = false;
    const box = $('#folderChips'), btns = [...box.querySelectorAll('button[data-f]')], i = btns.findIndex(b => b.dataset.f === k);
    btns.forEach(b => b.setAttribute('aria-selected', String(b.dataset.f === k))); box.dataset.sig = '';
    if (folderL) folderL.go(i); RunaFx.buzz(5);
    renderList(true);
  }
  function itemsOf(all) {
    const u = core.ui(), arch = new Set(u.arch);
    if (archOpen) return all.filter(it => arch.has(it.id));
    if (folder === 'all') {
      const rest = all.filter(it => !arch.has(it.id)), pin = u.pin.map(id => rest.find(it => it.id === id)).filter(Boolean);
      return [...pin.map(it => Object.assign({ pinned: true }, it)), ...rest.filter(it => !u.pin.includes(it.id))];
    }
    const f = u.fold.find(x => x.id === folder); if (!f) return [];
    const inF = all.filter(it => f.ids.includes(it.id)), pin = (f.pin || []).map(id => inF.find(it => it.id === id)).filter(Boolean);
    return [...pin.map(it => Object.assign({ pinned: true }, it)), ...inF.filter(it => !(f.pin || []).includes(it.id))];
  }
  function knockAva(k) {
    if (k.av >= 240 && app.avaFrom) return app.avaFrom({ n: k.av }, k.nm || '?');
    const f = k.av && stickerFile(k.av);
    if (f) { const e = h('span', { class: 'ava stk', 'aria-hidden': 'true' }); const im = new Image(); im.src = './stickers/still/' + f; im.alt = ''; e.append(im); return e; }
    return avatarFor(k.b, k.nm || '?');
  }
  function knockProfile(k) {
    app.sheet(h('div', { class: 'prof-sheet' }, knockAva(k), h('h3', {}, k.nm || 'без имени'), k.tag ? h('p', { class: 'muted-note' }, `пишет по твоему тегу @${k.tag}`) : null),
      k.ab ? h('p', { class: 'about-line' }, k.ab) : h('p', { class: 'muted-note' }, '«о себе» не заполнено'),
      h('p', { class: 'muted-note', style: 'text-align:left' }, 'отпечаток ключа: ', h('span', { class: 'mono' }, fingerprint(unb64(k.b)))),
      h('p', { class: 'muted-note', style: 'text-align:left' }, (k.ok ? 'заявку писал владелец этого ключа. ' : 'у него старая версия руны: не доказано даже то, что ключ его. ') + 'имя и «о себе» он написал сам — это не проверено. сверь отпечаток с ним другим путём, если важно, кто это.'),
      h('button', { class: 'btn block', type: 'button', onclick: () => app.closeSheet() }, 'закрыть'));
  }
  function knockCards() {
    const S = core.state, kids = [];
    for (const k of Object.values(S.knocks || {}).sort((a, b) => b.ts - a.ts)) {
      const yes = h('button', { class: 'btn sm primary', type: 'button' }, 'принять'), no = h('button', { class: 'btn sm', type: 'button' }, 'отклонить'), ban = h('button', { class: 'btn sm danger', type: 'button' }, 'заблокировать'), who = h('button', { class: 'btn sm', type: 'button' }, 'профиль');
      yes.onclick = async () => { yes.disabled = true; try { const id = await core.acceptKnock(k.b, ''); deps.onContacts(); RunaFx.buzz(10); if (id) openConv(id); } catch (e) { toast(e.name === 'NetError' ? 'нет связи. попробуй ещё раз.' : e.message); yes.disabled = false; } };
      no.onclick = () => core.declineKnock(k.b, false);
      ban.onclick = async () => { if (await askConfirm('заблокировать?', 'его заявки и сообщения больше не будут приходить. он об этом не узнает.', 'заблокировать')) core.declineKnock(k.b, true); };
      who.onclick = () => knockProfile(k);
      kids.push(h('div', { class: 'card req knock' }, h('div', { class: 'kn-head' }, knockAva(k), h('span', { class: 'kn-who' }, h('b', {}, k.nm || 'без имени'), h('small', {}, (k.tag ? `по тегу @${k.tag} · ` : '') + when(k.ts)))),
        k.ab ? h('p', { class: 'muted-note kn-about' }, k.ab) : null, h('p', { class: 'kn-msg' }, k.x), k.ok ? null : h('p', { class: 'muted-note' }, 'ключ отправителя не подтверждён: у него старая версия руны или это подделка.'), h('div', { class: 'req-acts' }, yes, no, ban, who)));
    }
    const sent = core.sentKnocks();
    if (sent.length) kids.push(h('p', { class: 'sec-title' }, 'ты постучался'), h('div', { class: 'rows' }, sent.map(x => {
      const b = h('button', { class: 'rowi', type: 'button' }, h('span', { class: 'ic' }, svg('<path d="M4 6h16v12H4z"/><path d="M4 7l8 6 8-6"/>')), h('span', { class: 'tx' }, '@' + x.tag, h('small', {}, x.x)), h('span', { class: 'kn-wait' }, 'ждём'));
      b.onclick = async () => { if (await askConfirm('отозвать заявку?', `если @${x.tag} её примет, чат не откроется сам: придёт обычный запрос.`, 'отозвать')) core.cancelKnock(x.s); };
      return b;
    })));
    return kids;
  }
  function requestCards() {
    const S = core.state, kids = knockCards();
    for (const q of Object.values(S.req)) {
      if (q.parked) continue;
      const nm = h('input', { type: 'text', placeholder: 'как назвать', 'aria-label': 'имя контакта', maxlength: '40' });
      const yes = h('button', { class: 'btn sm primary', type: 'button' }, 'принять'), no = h('button', { class: 'btn sm danger', type: 'button' }, 'отклонить');
      yes.onclick = async () => { if (!nm.value.trim()) return nm.focus(); yes.disabled = true; try { await core.acceptRequest(q.b, nm.value.trim()); deps.onContacts(); } catch { toast('нет связи. попробуй ещё раз.'); yes.disabled = false; } };
      no.onclick = () => core.declineRequest(q.b);
      const known = (q.warn || q.wary) && deps.contacts.find(q.b);
      if (known) nm.value = known.name;
      kids.push(h('div', { class: 'card req' + (q.warn ? ' warn' : '') }, h('b', {}, q.warn || q.wary ? 'переписку начинают заново' : 'запрос на переписку'),
        q.wary ? h('p', { class: 'muted-note' }, `«${known ? known.name : 'контакт'}» начинает переписку заново. ты с ним осторожен, поэтому руна не отвечает сама: ответ показал бы, что ты в сети.`) :
        q.warn ? h('p', { class: 'muted-note' }, `«${known ? known.name : 'контакт'}» начинает переписку заново, но без вашего общего секрета. если вы не стирали руну и не сбрасывали чат — это может быть подмена: отклони и сверь отпечатки при встрече.`)
          : h('p', { class: 'muted-note' }, 'кто-то пишет по твоему длинному коду. отпечаток: ', h('span', { class: 'mono' }, fingerprint(unb64(q.b)))),
        h('p', { class: 'muted-note', style: 'margin:6px 0 10px' }, q.warn || q.wary ? 'принять — значит доверять этому устройству заново.' : 'не ждёшь сообщений — отклони.'), nm,
        h('div', { class: 'row-actions' }, yes, no)));
    }
    for (const [id, v] of Object.entries(S.invites)) {
      const yes = h('button', { class: 'btn sm primary', type: 'button' }, 'вступить'), no = h('button', { class: 'btn sm', type: 'button' }, 'отказаться');
      yes.onclick = async () => { yes.disabled = true; try { await core.acceptInvite(id); } catch { toast('нет связи. попробуй ещё раз.'); yes.disabled = false; } };
      no.onclick = () => core.declineInvite(id);
      kids.push(h('div', { class: 'card req' }, h('b', {}, `приглашение в группу «${v.name}»`), h('p', { class: 'muted-note', style: 'margin-bottom:0' }, `от «${nameOf(v.from)}». участников: ${Object.keys(v.m).length}.`), h('div', { class: 'row-actions' }, yes, no)));
    }
    for (const [f, v] of Object.entries(S.finv || {})) {
      const yes = h('button', { class: 'btn sm primary', type: 'button' }, v.t === 'g' ? 'вступить' : 'подписаться'), no = h('button', { class: 'btn sm', type: 'button' }, 'отказаться');
      yes.onclick = () => {
        const nm = h('input', { type: 'text', maxlength: '40', placeholder: 'твоё имя здесь', 'aria-label': 'имя в группе' }); nm.value = core.state.name || '';
        const go = h('button', { class: 'btn primary block', type: 'button' }, v.t === 'g' ? 'вступить' : 'подписаться');
        go.onclick = async () => { go.disabled = true; try { const id = await core.acceptFeedInvite(f, nm.value); app.closeSheet(); if (id) { app.goChats(); openConv(id); toast('записка ушла владельцу. как только он будет в сети, ключ дойдёт сам.'); } } catch { toast('нет связи. попробуй ещё раз.'); go.disabled = false; } };
        app.sheet(h('h3', {}, (v.t === 'g' ? 'группа «' : 'канал «') + (v.n || '') + '»'), h('p', { class: 'muted-note', style: 'text-align:left' }, 'тебя здесь увидят под этим именем. оно только для этой группы: по нему не связать тебя с другими чатами.'), nm, go,
          h('button', { class: 'btn block', type: 'button', style: 'margin-top:8px', onclick: () => app.closeSheet() }, 'отмена'));
        setTimeout(() => nm.focus(), 80);
      };
      no.onclick = () => core.declineFeedInvite(f);
      kids.push(h('div', { class: 'card req' }, h('b', {}, (v.t === 'g' ? 'приглашение в группу «' : 'приглашение в канал «') + (v.n || '') + '»'), h('p', { class: 'muted-note', style: 'margin-bottom:0' }, `от «${nameOf(v.from)}»`), h('div', { class: 'row-actions' }, yes, no)));
    }
    return kids;
  }
  function renderList(anim) {
    const box = $('#talkBox'), S = core.state, kids = [], u = core.ui();
    app.setStatus(!leader && (navigator.locks || readLead()) ? 'открыто в другой вкладке' : netDown ? 'нет связи · жду сеть' : !S.enabled ? 'подключаюсь…' : '');
    renderFolders();
    const all = core.list(), q = (($('#chatSearch') || {}).value || '').trim().toLowerCase(), recent = searchOn && !q;
    if (folder === 'req' && !q && !recent) {
      kids.push(...requestCards());
      if (!kids.length) kids.push(h('div', { class: 'blank' }, liveArt(15, '15-tss'), h('b', {}, 'заявок нет'), h('span', {}, 'здесь появятся те, кто пишет тебе впервые: по длинному коду или по тегу. ты сам решаешь, отвечать ли.')));
    } else {
      const nreq = reqCount();
      if (!q && !recent && folder === 'all' && !archOpen && nreq) { const b = h('button', { class: 'req-banner', type: 'button' }, svg('<path d="M4 6h16v12H4z"/><path d="M4 7l8 6 8-6"/>'), h('span', {}, `заявки: ${nreq}`), h('span', { class: 'chev', 'aria-hidden': 'true' })); b.onclick = () => pickFolder('req'); kids.push(b); }
      const pool = q ? all.filter(it => it.name.toLowerCase().includes(q) || (!S.hidePrev && it.last && String(it.last.x || '').toLowerCase().includes(q)))
        : recent ? all.filter(it => it.kind === 'fc' || it.kind === 'fg').sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 8) : itemsOf(all);
      const tq = core.normTag(q);
      if (q.startsWith('@') && !core.tagErr(tq)) { const b = h('button', { class: 'req-banner', type: 'button' }, svg('<path d="M4 12h16M14 6l6 6-6 6"/>'), h('span', {}, `написать @${tq}`), h('span', { class: 'chev', 'aria-hidden': 'true' })); b.onclick = () => knockSheet(tq); kids.push(b); }
      if (q && !pool.length && !(q === findQ && found.length)) kids.push(h('p', { class: 'note-s', style: 'text-align:center;margin-top:24px' }, 'в твоих чатах ничего не нашлось'));
      const rows = [];
      if (recent) {
        kids.push(h('p', { class: 'note-s search-hint' }, 'ищи по имени, по @тегу человека или канала, по названию канала'));
        if (pool.length) rows.push(h('p', { class: 'sec-title' }, 'недавние каналы и группы'));
      }
      if (!q && !recent && folder === 'all') {
        const archived = all.filter(it => u.arch.includes(it.id));
        if (archOpen) {
          const back = h('button', { class: 'chat-row arch', type: 'button' }, h('span', { class: 'ava', 'aria-hidden': 'true' }, svg('<path d="M15 5l-7 7 7 7"/>')), h('span', { class: 'cr-main' }, h('span', { class: 'cr-top' }, h('span', { class: 'cr-name' }, 'архив')), h('span', { class: 'cr-bot' }, h('span', { class: 'cr-last' }, 'назад ко всем чатам'))));
          back.onclick = () => { archOpen = false; renderList(true); }; rows.push(back);
        } else if (archived.length && !u.hideArch) {
          const unread = archived.reduce((n, it) => n + (it.unread || 0), 0);
          const row = h('button', { class: 'chat-row arch', type: 'button' }, h('span', { class: 'ava', 'aria-hidden': 'true' }, svg(SVG_ARCH)),
            h('span', { class: 'cr-main' }, h('span', { class: 'cr-top' }, h('span', { class: 'cr-name' }, 'архив')), h('span', { class: 'cr-bot' }, h('span', { class: 'cr-last' }, archived.map(it => it.name).join(', ')), unread ? h('span', { class: 'badge mu' }, String(unread)) : null)));
          row.onclick = () => { archOpen = true; renderList(true); };
          rowMenu(row, null); rows.push(row);
        }
      }
      for (const it of pool) {
        const last = it.wait ? 'ждём, когда тебя впустят' : it.state === 'out' && !it.last ? 'ждём ответа' : preview(it.last, it), mu = core.muted(it.id), blocked = it.kind === 'dm' && S.blocked.includes(it.peer);
        const row = h('button', { class: 'chat-row', type: 'button', 'data-id': it.id }, it.kind === 'dm' ? avatarFor(it.peer, it.name) : it.kind === 'fc' || it.kind === 'fg' ? feedAva(Object.assign({ id: it.id, kind: it.kind === 'fc' ? 'c' : 'g' }, it)) : h('span', { class: 'ava group', 'aria-hidden': 'true' }, String(it.count)),
          h('span', { class: 'cr-main' },
            h('span', { class: 'cr-top' }, h('span', { class: 'cr-name' }, it.name), h('span', { class: 'cr-time' }, tickEl(statusOf(it.last, tgt(it.id))[0]), when(it.ts))),
            h('span', { class: 'cr-bot' }, h('span', { class: 'cr-last' + (S.hidePrev && it.last && !it.last.sys ? ' hid' : '') }, blocked ? 'заблокирован' : last),
              mu ? icon(SVG_MUTE) : null, it.pinned ? icon(SVG_PIN) : null,
              it.unread ? h('span', { class: 'badge' + (mu ? ' mu' : ''), 'aria-label': 'непрочитанных: ' + it.unread }, String(it.unread)) : null)));
        if (it.id === openId) row.setAttribute('aria-current', 'true');
        row.onclick = () => { if (row._held && Date.now() - row._held < 700) return; openConv(it.id); };
        rowMenu(row, it); rows.push(row);
      }
      if (q) {
        findChannels(q); const fr = q === findQ ? foundRows() : [];
        if (fr.length) { rows.push(h('p', { class: 'sec-title' }, 'каналы')); rows.push(...fr); }
        else if (q === findQ) rows.push(h('p', { class: 'note-s', style: 'text-align:center' }, 'среди каналов ничего не нашлось'));
        else if (q.length > 1 && !q.startsWith('@')) rows.push(findRow(q));
      }
      if (rows.length) kids.push(h('div', { class: 'chat-list' }, rows));
      else if (recent) { /* подсказка уже стоит */ }
      else if (!q && folder === 'all' && !all.length) {
        const inv = h('button', { class: 'btn primary block', type: 'button', onclick: invite }, 'пригласить собеседника');
        const got = h('button', { class: 'btn block', type: 'button', onclick: () => codeModal('') }, 'у меня есть код');
        const art = liveArt(1, '01-privet');
        kids.push(h('div', { class: 'blank' }, art, h('b', {}, 'здесь будут чаты'),
          h('span', {}, 'дай собеседнику одноразовый код или ссылку. они сгорают после первого входа и через 10 минут.')),
          h('div', { class: 'empty-cta' }, inv, got));
      } else if (!q) kids.push(h('div', { class: 'blank' }, h('b', {}, archOpen ? 'архив пуст' : 'в этой папке пусто'), folder !== 'all' ? h('button', { class: 'btn sm', type: 'button', onclick: () => folderEdit(core.ui().fold.find(f => f.id === folder)) }, 'добавить чаты') : null));
    }
    // одинаковый список не перерисовываем: строка под пальцем не сбрасывается посреди нажатия
    const sig = kids.map(k => k.outerHTML).join('');
    if (box._sig !== sig || anim) {
      box._sig = sig; box.replaceChildren(...kids);
      if (anim && !RunaFx.reduce()) [...box.querySelectorAll('.chat-row,.card')].slice(0, 14).forEach((r, i) => r.animate([{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: RunaFx.SOFT.d, delay: i * 24, easing: RunaFx.SOFT.e, fill: 'backwards' }));
    }
    app.setUnread(all.filter(it => !core.muted(it.id)).reduce((s, i) => s + (i.unread || 0), 0) + reqCount());
  }
  const icon = d => { const s = svg(d); s.setAttribute('class', 'cr-ic'); return s; };
  function liveArt(n, still) { const art = h('span', { class: 'blank-art' }); if (window.RunaRig && RunaRig.has(n)) RunaRig.sticker(art, n); else art.append(sticker(still)); return art; }
  // долгое нажатие (или правая кнопка) на строке чата — меню: закрепить, архив, звук, папка, блок, снести
  function rowMenu(row, it) {
    let hold = null;
    const open = () => { row._held = Date.now(); RunaFx.buzz(12); it ? chatMenu(it) : archMenu(); };
    row.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') return; hold = setTimeout(() => { hold = null; open(); }, 450); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave', 'pointermove']) row.addEventListener(ev, e => { if (ev === 'pointermove' && Math.abs(e.movementX) + Math.abs(e.movementY) < 4) return; clearTimeout(hold); hold = null; });
    row.addEventListener('contextmenu', e => { e.preventDefault(); open(); });
  }
  function archMenu() {
    const u = core.ui();
    app.sheet(h('h3', {}, 'архив'), h('div', { class: 'rows' },
      sheetRow(SVG_ARCH, u.hideArch ? 'показывать архив в списке' : 'спрятать архив', u.hideArch ? 'строка архива снова будет вверху чатов' : 'открыть его можно будет из настроек → папки чатов', () => { u.hideArch = !u.hideArch; core.flushUi(); })),
      h('button', { class: 'btn block', type: 'button', style: 'margin-top:10px', onclick: () => app.closeSheet() }, 'отмена'));
  }
  const sheetRow = (d, title, sub, fn, danger) => { const b = h('button', { class: 'rowi' + (danger ? ' danger' : ''), type: 'button' }, h('span', { class: 'ic' }, svg(d)), h('span', { class: 'tx' }, title, sub ? h('small', {}, sub) : null)); b.onclick = () => { app.closeSheet(); fn(); }; return b; };
  function chatMenu(it) {
    const u = core.ui(), f = u.fold.find(x => x.id === folder), pinList = f ? (f.pin || []) : u.pin, pinned = pinList.includes(it.id), arch = u.arch.includes(it.id), mu = core.muted(it.id);
    const blocked = it.kind === 'dm' && core.state.blocked.includes(it.peer), rows = [];
    rows.push(sheetRow(SVG_PIN, pinned ? 'открепить' : 'закрепить', f ? `в папке «${f.name}» можно ${core.FOLD_PIN_MAX}` : `в «все чаты» можно ${core.PIN_MAX}`, () => { if (!core.setPin(it.id, !pinned, f ? f.id : null)) toast(`пока такой предел: ${f ? core.FOLD_PIN_MAX : core.PIN_MAX} закреплённых${f ? ' в папке' : ''}`); }));
    rows.push(sheetRow(SVG_ARCH, arch ? 'вернуть из архива' : 'в архив', arch ? '' : 'чат со звуком вернётся сам, когда придёт сообщение', () => core.setArch(it.id, !arch)));
    if (mu) rows.push(sheetRow(SVG_MUTE, 'включить звук', '', () => core.setMute(it.id, 0)));
    else for (const [t, ms] of [['без звука на час', 36e5], ['без звука на день', 864e5], ['без звука навсегда', -1]]) rows.push(sheetRow(SVG_MUTE, t, '', () => core.setMute(it.id, ms === -1 ? -1 : Date.now() + ms)));
    rows.push(sheetRow('<path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7Z"/>', 'в папку…', u.fold.length ? '' : 'сначала создай папку', () => pickFolderFor(it)));
    if (it.kind === 'dm') {
      rows.push(sheetRow('<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>', blocked ? 'разблокировать' : 'заблокировать', blocked ? '' : 'больше не сможет писать. сами мы ему не скажем, но по молчанию он может догадаться', () => core.setBlocked(it.peer, !blocked), !blocked));
      rows.push(sheetRow('<path d="M5 7h14"/><path d="M9 7V5h6v2"/><path d="M7 7l1 12h8l1-12"/><path d="M10 11v5M14 11v5"/>', 'снести у обоих', 'переписка, файлы и контакт исчезнут у тебя и у него', () => eraseFlow(it.peer, it.name), true));
    } else rows.push(sheetRow('<path d="M14 5h5v14h-5"/><path d="M10 8l-4 4 4 4"/><path d="M6 12h9"/>', 'выйти из группы', 'переписка удалится у тебя', async () => { if (await askConfirm('выйти из группы?', 'остальные увидят, что ты вышел. переписка удалится у тебя.', 'выйти')) { core.leaveGroup(it.id); if (openId === it.id) closeConv(); } }, true));
    app.sheet(h('h3', {}, it.name), h('div', { class: 'rows' }, rows), h('button', { class: 'btn block', type: 'button', style: 'margin-top:10px', onclick: () => app.closeSheet() }, 'отмена'));
  }
  async function eraseFlow(peer, name) {
    if (!(await askConfirm('снести чат у обоих?', `переписка с «${name}», файлы и контакт исчезнут у тебя и у него — как только его руна выйдет в сеть. вернуть нельзя. если он успел что-то сохранить или сфотографировать экран, это не стереть.`, 'снести'))) return;
    if (openId === core.chatId(peer)) closeConv();
    await core.eraseChat(peer); deps.onContacts(); toast('снесено у обоих');
  }
  function pickFolderFor(it) {
    const u = core.ui(); if (!u.fold.length) return folderEdit(null, [it.id]);
    const boxes = u.fold.map(f => { const i = h('input', { type: 'checkbox' }); i.checked = f.ids.includes(it.id); return { f, i, row: h('label', { class: 'chk' }, i, h('span', {}, f.name)) }; });
    const go = h('button', { class: 'btn primary block', type: 'button' }, 'готово');
    go.onclick = () => { for (const { f, i } of boxes) { const ids = f.ids.filter(x => x !== it.id); if (i.checked) ids.push(it.id); core.saveFolder({ id: f.id, name: f.name, ids }); } app.closeSheet(); };
    app.sheet(h('h3', {}, 'в папку'), h('div', { class: 'chk-list' }, boxes.map(b => b.row)), h('div', { class: 'row-actions' }, go, h('button', { class: 'btn block', type: 'button', onclick: () => app.closeSheet() }, 'отмена')));
  }
  function folderEdit(f, preset) {
    const all = core.list(), nm = h('input', { type: 'text', placeholder: 'название папки', 'aria-label': 'название папки', maxlength: '40' }); nm.value = f ? f.name : '';
    const sel = new Set(f ? f.ids : preset || []);
    const boxes = all.map(it => { const i = h('input', { type: 'checkbox', value: it.id }); i.checked = sel.has(it.id); return { i, row: h('label', { class: 'chk' }, i, it.kind === 'dm' ? avatarFor(it.peer, it.name) : h('span', { class: 'ava group', 'aria-hidden': 'true' }, String(it.count)), h('span', {}, it.name)) }; });
    const go = h('button', { class: 'btn primary block', type: 'button' }, f ? 'сохранить' : 'создать папку');
    go.onclick = () => { try { core.saveFolder({ id: f && f.id, name: nm.value, ids: boxes.filter(b => b.i.checked).map(b => b.i.value) }); app.closeSheet(); toast(f ? 'папка сохранена' : 'папка создана'); } catch (e) { toast(e.message); } };
    const del = f ? h('button', { class: 'btn block danger', type: 'button' }, 'удалить папку') : null;
    if (del) del.onclick = () => { core.dropFolder(f.id); if (folder === f.id) folder = 'all'; app.closeSheet(); };
    app.sheet(h('h3', {}, f ? 'папка' : 'новая папка'), h('p', { class: 'muted-note', style: 'text-align:left' }, `своих папок можно ${core.FOLD_MAX}. папки живут только на этом устройстве, сервер о них не знает.`), nm,
      all.length ? h('div', { class: 'chk-list' }, boxes.map(b => b.row)) : h('p', { class: 'note-s' }, 'чатов пока нет'), h('div', { class: 'row-actions' }, go, del, h('button', { class: 'btn block', type: 'button', onclick: () => app.closeSheet() }, 'отмена')));
    setTimeout(() => nm.focus(), 80);
  }
  function knockSheet(prefill, pin) {
    if (busyLeader()) return;
    const tag = h('input', { type: 'text', placeholder: '@тег', 'aria-label': 'тег', maxlength: '25', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false' }); tag.value = prefill ? '@' + core.normTag(prefill) : '';
    const msg = h('textarea', { rows: '3', maxlength: '300', placeholder: 'первое сообщение: кто ты и зачем пишешь', 'aria-label': 'первое сообщение' });
    const left = h('small', { class: 'counter' }, '300'), err = h('p', { class: 'err', hidden: 'hidden' });
    msg.oninput = () => { left.textContent = String(300 - msg.value.length); };
    tag.oninput = () => { const v = core.normTag(tag.value); err.hidden = !tag.value || !core.tagErr(v); err.textContent = core.tagErr(v) || ''; };
    const go = h('button', { class: 'btn primary block', type: 'button' }, 'постучаться');
    go.onclick = async () => {
      const t = core.normTag(tag.value), x = msg.value.trim();
      if (core.tagErr(t)) { err.textContent = core.tagErr(t); err.hidden = false; return tag.focus(); }
      if (!x) return msg.focus();
      go.disabled = true; go.textContent = 'стучусь…';
      try { await core.knock(t, x, pin && t === core.normTag(prefill) ? pin : ''); app.closeSheet(); app.goChats(); pickFolder('req'); toast(`заявка уйдёт @${t} в общем потоке. ни «доставлено», ни «прочитано» не будет — пока он не примет.`, 6000); }
      catch (e) { err.textContent = e.name === 'NetError' ? 'нет связи с сервером. попробуй ещё раз.' : e.message; err.hidden = false; go.disabled = false; go.textContent = 'постучаться'; }
    };
    app.sheet(h('h3', {}, 'написать по тегу'), h('p', { class: 'muted-note', style: 'text-align:left' }, 'человек увидит твоё имя, «о себе» и это сообщение и сам решит, принять ли. до этого он о тебе ничего не узнает, а ты не узнаешь, прочитал ли он.'),
      tag, msg, h('div', { class: 'counter-row' }, left), err, h('div', { class: 'row-actions' }, go, h('button', { class: 'btn block', type: 'button', onclick: () => app.closeSheet() }, 'отмена')));
    setTimeout(() => (prefill ? msg : tag).focus(), 80);
  }
  function foldersSheet() {
    const u = core.ui(), rows = u.fold.map(f => sheetRow('<path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7Z"/>', f.name, 'чатов: ' + f.ids.length, () => folderEdit(f)));
    if (u.fold.length < core.FOLD_MAX) rows.push(sheetRow('<path d="M12 5v14M5 12h14"/>', 'новая папка', `ещё можно ${core.FOLD_MAX - u.fold.length}`, () => folderEdit(null)));
    rows.push(sheetRow(SVG_ARCH, 'архив', `чатов: ${u.arch.length}`, () => { app.goChats(); folder = 'all'; archOpen = true; renderList(true); }));
    rows.push(sheetRow(SVG_ARCH, u.hideArch ? 'показывать архив в списке' : 'спрятать строку архива', '', () => { u.hideArch = !u.hideArch; core.flushUi(); }));
    app.sheet(h('h3', {}, 'папки чатов'), h('p', { class: 'muted-note', style: 'text-align:left' }, `«все чаты» и «заявки» есть всегда. закрепить можно ${core.PIN_MAX} чатов в «все чаты» и по ${core.FOLD_PIN_MAX} в своих папках — пока такой предел.`),
      h('div', { class: 'rows' }, rows), h('button', { class: 'btn block', type: 'button', style: 'margin-top:10px', onclick: () => app.closeSheet() }, 'закрыть'));
  }
  const preview = m => !m ? '' : m.sys ? (m.sys === 'in' ? 'новый участник' : 'участник вышел') : (m.me ? 'ты: ' : '') + (m.n ? 'стикер' : core.state.hidePrev ? 'сообщение' : sessKind(m.x) ? 'живая сессия' : m.f ? mediaLabel(m) + (m.x ? ' · ' + String(m.x).slice(0, 100) : '') : String(m.x || '').slice(0, 120));

  // ---------- приглашение: одноразовый код и ссылка ----------
  let invTimer = null;
  async function invite() {
    if (busyLeader()) return;
    const m = $('#invModal'), body = $('#invBody');
    clearInterval(invTimer);
    body.replaceChildren(h('div', { class: 'busy', style: 'justify-content:center;padding:28px 0' }, app.spinner(), 'готовлю код…'), newChatTools());
    $('#invClose').onclick = closeInvite;
    RunaModal.open(m, $('#invClose'), closeInvite);
    let r;
    try { r = await core.createInvite(); }
    catch (e) { body.replaceChildren(h('p', { class: 'err' }, e && e.name === 'NetError' ? 'нет связи с сервером. попробуй ещё раз.' : 'не вышло: ' + ((e && e.message) || '')), newChatTools()); return; }
    const link = location.origin + location.pathname.replace(/[^/]*$/, '') + '#i=' + r.code;
    const left = h('small', { class: 'timer' }), qr = h('div', { class: 'nc-qr' });
    const tickLeft = () => {
      const s = Math.max(0, Math.round((r.until - Date.now()) / 1000));
      left.textContent = s ? `действует ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} · сработает один раз` : 'код истёк. открой окно заново.';
      if (!s) { clearInterval(invTimer); body.querySelector('.nc-card').classList.add('dead'); }
    };
    const share = h('button', { class: 'btn primary', type: 'button' }, navigator.share ? 'поделиться' : 'копировать ссылку');
    share.onclick = async () => {
      if (navigator.share) { try { await navigator.share({ text: 'напиши мне в руне: ' + link }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
      app.copy(link, share);
    };
    const copyCode = h('button', { class: 'btn', type: 'button' }, 'копировать код');
    copyCode.onclick = () => app.copy(r.code, copyCode);
    app.qr(link).then(src => { const im = new Image(); im.alt = 'qr-код со ссылкой-приглашением'; im.src = src; qr.append(im); }).catch(() => qr.append(h('small', {}, 'qr не нарисовался')));
    body.replaceChildren(
      h('div', { class: 'nc-card' }, qr, h('div', { class: 'nc-code' },
        h('p', { class: 'code-big', 'aria-label': 'код ' + r.code.split('').join(' ') }, fmtCode(r.code)), left,
        h('div', { class: 'nc-acts' }, share, copyCode))),
      newChatTools());
    tickLeft(); invTimer = setInterval(tickLeft, 1000);
  }
  // под кодом: сканер, ввод кода, поиск по тегу, создание группы и канала
  function newChatTools() {
    const scan = h('button', { class: 'nc-row', type: 'button' }, h('span', { class: 'ic' }, svg('<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/>')),
      h('span', { class: 'tx' }, 'сканировать qr', h('small', {}, 'камерой, с экрана собеседника')));
    scan.onclick = () => { closeInvite(); app.scan(); };
    const code = h('input', { type: 'text', inputmode: 'numeric', placeholder: '10 цифр', 'aria-label': 'код собеседника', autocomplete: 'off', enterkeyhint: 'go' });
    code.oninput = () => { const d = code.value.replace(/\D/g, '').slice(0, INVITE_DIGITS); code.value = d.length > 5 ? fmtCode(d) : d; if (d.length === INVITE_DIGITS) { closeInvite(); codeModal(d, true); } };
    const tag = h('input', { type: 'text', placeholder: '@тег', 'aria-label': 'тег', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', enterkeyhint: 'go' });
    tag.onkeydown = e => { if (e.key === 'Enter' && tag.value.trim()) { closeInvite(); knockSheet(tag.value.trim()); } };
    const btn = (t, fn) => h('button', { class: 'btn', type: 'button', onclick: () => { closeInvite(); fn(); } }, t);
    return h('div', { class: 'nc-tools' }, scan,
      h('div', { class: 'nc-ins' }, h('label', {}, h('small', {}, 'у меня есть код'), code), h('label', {}, h('small', {}, 'найти по тегу'), tag)),
      h('div', { class: 'nc-make' }, btn('группа', () => createSheet('g')), btn('канал', () => createSheet('c')), btn('ещё…', () => app.plus && app.plus())));
  }
  function closeInvite() { clearInterval(invTimer); RunaModal.close($('#invModal')); }

  function codeModal(prefill, autoGo) {
    if (busyLeader()) return;
    const m = $('#codeModal'), inp = $('#codeIn'), err = $('#codeErr'), go = $('#codeGo');
    inp.value = prefill ? fmtCode(prefill) : ''; err.hidden = true; go.disabled = false; go.textContent = 'открыть чат';
    const done = () => RunaModal.close(m);
    inp.oninput = () => { const d = inp.value.replace(/\D/g, '').slice(0, INVITE_DIGITS); inp.value = d.length > 5 ? fmtCode(d) : d; err.hidden = true; };
    const submit = async () => {
      if (go.disabled) return;                                 // enter и кнопка вместе не должны сжечь код дважды
      const code = inp.value.replace(/\D/g, '');
      if (code.length !== INVITE_DIGITS) { err.textContent = `в коде ${INVITE_DIGITS} цифр.`; err.hidden = false; return inp.focus(); }
      go.disabled = true; go.textContent = 'проверяю…';
      try { const r = await core.redeemInvite(code); done(); app.goChats(); openConv(r.id); toast(`готово: это «${r.name}». имя можно поменять в ⋯`); }
      catch (e) { err.textContent = e && e.name === 'NetError' ? 'нет связи с сервером. попробуй ещё раз.' : (e && e.message) || 'не вышло'; err.hidden = false; go.disabled = false; go.textContent = 'открыть чат'; }
    };
    go.onclick = submit;
    inp.onkeydown = e => { if (e.key === 'Enter') submit(); };
    $('#codeCancel').onclick = done;
    RunaModal.open(m, inp, done);
    if (autoGo) submit();
  }

  // ссылка-приглашение: открыть окно, когда чаты в этой вкладке готовы. Заняты другой вкладкой — подсказать код, чтобы не пропал
  function codeFromLink(code) {
    if (leader) return codeModal(code);
    onLead.push(() => codeModal(code));
    setTimeout(() => { if (!leader) toast(`руна уже открыта в другой вкладке. введи там код ${fmtCode(code)}`, 12000); }, 2500);
  }

  // ---------- новая группа ----------


  // ---------- настройки приватности ----------
  function renderPriv(box) {
    const S = core.state, rows = [];
    const KEEP = [[10 / 1440, '10 минут'], [1 / 24, '1 час'], [1, '1 день'], [7, '7 дней'], [30, '30 дней'], [0, 'никогда']];
    const sel = h('select', { 'aria-label': 'через сколько исчезают сообщения', class: 'inline-sel', id: 'keepSel' }, KEEP.map(([v, t]) => h('option', { value: String(v) }, t)));
    sel.value = String(S.days); if (sel.value !== String(S.days)) sel.value = '7';
    sel.onchange = () => { core.setDays(+sel.value); app.onChange(); };
    rows.push(h('label', { class: 'rowi' }, h('span', { class: 'ic' }, svg(ICON.clock)), h('span', { class: 'tx' }, 'сообщения исчезают через', h('small', {}, 'у тебя и у собеседника: срок уходит вместе с сообщением')), sel));
    const dlv = h('input', { type: 'checkbox', class: 'switch', 'aria-label': 'отчёты о доставке' }); dlv.checked = S.receipts !== false; dlv.onchange = () => core.setReceipts(dlv.checked);
    rows.push(h('label', { class: 'rowi' }, h('span', { class: 'ic' }, svg(ICON.check)), h('span', { class: 'tx' }, 'отчёты «доставлено»', h('small', {}, 'собеседник видит, что сообщение дошло до тебя')), dlv));
    const rec = h('input', { type: 'checkbox', class: 'switch', 'aria-label': 'отчёты о прочтении' }); rec.checked = S.readRcpt !== false; rec.onchange = () => core.setReadReceipts(rec.checked);
    rows.push(h('label', { class: 'rowi' }, h('span', { class: 'ic' }, svg(ICON.read)), h('span', { class: 'tx' }, 'отчёты «прочитано»', h('small', {}, 'выключишь — у собеседников останется одна галочка. когда вы оба в сети, отчёт сразу прячется в общем потоке. иначе едет с твоим ответом, а без ответа — сам через 20–60 с: так по времени не связать вас двоих')), rec));
    // ритм один для всех и не настраивается: любая настройка была бы приметой
    rows.push(h('div', { class: 'rowi static' }, h('span', { class: 'ic' }, svg(ICON.speed)), h('span', { class: 'tx' }, 'ровный поток',
      h('small', {}, `каждые ~1,5 с ${RATE} пакетов по 4 кб туда и обратно — с сообщениями, файлами или пустые. снаружи не видно, пишешь ли ты. на сайте около 215 мб в час, пока руна открыта. фото уходит ${eta(200e3)}. пока вы с собеседником оба в сети, между вами идёт постоянный поток: сервер видит, что вы на связи, но не видит, переписываетесь ли вы. собеседник при этом знает, что ты в сети`))));
    const hide = h('input', { type: 'checkbox', class: 'switch', 'aria-label': 'скрывать текст в списке чатов' }); hide.checked = !!S.hidePrev; hide.onchange = () => core.setHidePrev(hide.checked);
    rows.push(h('label', { class: 'rowi' }, h('span', { class: 'ic' }, svg(ICON.eye)), h('span', { class: 'tx' }, 'прятать текст в списке чатов', h('small', {}, 'если кто-то смотрит в твой экран, в списке видно только, что тебе написали, а не что. в самом чате текст виден как обычно')), hide));
    const rot = h('button', { class: 'rowi', type: 'button' }, h('span', { class: 'ic' }, svg(ICON.swap)), h('span', { class: 'tx' }, 'сменить адрес', h('small', {}, 'старый длинный код перестанет работать. чаты останутся')));
    rot.onclick = async () => { if (busyLeader()) return; if (await askConfirm('сменить адрес?', 'старый длинный код перестанет работать для новых запросов. текущие чаты не пострадают.', 'сменить')) { try { await core.rotateInbox(); toast('адрес сменён. собеседники узнают новый из твоего следующего сообщения каждому.', 5000); } catch { toast('нет связи. попробуй позже.'); } } };
    rows.push(rot);
    if (app.onion && !location.hostname.endsWith('.onion')) {
      const tor = h('button', { class: 'rowi', type: 'button' }, h('span', { class: 'ic' }, svg(ICON.onion)), h('span', { class: 'tx' }, 'адрес для tor browser', h('small', { class: 'mono' }, app.onion)));
      tor.onclick = () => app.copy(app.onion, null).then(ok => toast(ok ? 'адрес скопирован. открой его в tor browser: сервер не увидит твой ip.' : 'не вышло скопировать: ' + app.onion, 6000));
      rows.push(tor);
    }
    box.replaceChildren(h('div', { class: 'rows' }, rows));
  }

  // ---------- разговор ----------
  function target(id) {
    if (isFeed(id)) return { feed: core.feeds.info(id) };
    if (core.state.groups[id]) return { group: core.state.groups[id] };
    const ch = Object.values(core.state.ch).find(c => core.chatId(c.peer) === id);
    return ch ? { ch } : null;
  }
  const snow = RunaSnow.chat($('#convWall .snow'));
  let replyTo = null;                                        // {id, s, mine, who} — на что отвечаем
  function openConv(id) {
    if (openId !== id) dropUrls();
    openId = id; replyTo = null; if (seeing()) core.markRead(id);
    $('#conv').hidden = false; document.body.classList.add('in-conv');
    RunaFx.mesh.add($('#convWall canvas'));
    snow.wake();
    $('#convLog').replaceChildren();                           // новый разговор: без анимации старых пузырей и сразу внизу
    { const h0 = core.history(id), l0 = h0[h0.length - 1]; if (l0) lastSeen.set(id, l0.id + (l0.me ? 'm' : 't')); }
    renderReply(); renderConv(); renderList();
    if (matchMedia('(pointer:fine)').matches) $('#convMsg').focus();
  }
  function closeConv() { dropUrls(); openId = null; replyTo = null; $('#conv').hidden = true; document.body.classList.remove('in-conv'); $('#convStk').hidden = true; closeSheetIfOurs(); renderAside(); renderList(); }
  // компьютер: профиль собеседника справа от переписки
  let asideOn = true;
  function renderAside() {
    const box = $('#peerAside'); if (!box) return;
    const t = openId && target(openId), peer = t && !t.feed && !t.group ? t.ch.peer : null;
    document.body.classList.toggle('aside-on', !!peer && asideOn);
    if (!peer || !asideOn) { box.hidden = true; return; }
    const c = deps.contacts.find(peer), saved = deps.contacts.saved(peer), mu = core.muted(openId), big = avatarFor(peer, nameOf(peer));
    const act = (d, label, fn, bad) => { const b = h('button', { type: 'button', class: bad ? 'bad' : '' }, svg(d), label); b.onclick = fn; return b; };
    const add = h('button', { class: 'btn primary block', type: 'button' }, saved ? 'убрать из контактов' : 'добавить в контакты');
    add.onclick = () => { deps.contacts.save(peer, !saved); toast(saved ? 'убран из контактов' : 'добавлен в контакты'); renderAside(); };
    box.replaceChildren(...[big, h('b', { class: 'nm' }, nameOf(peer)), c && c.about ? h('span', { class: 'ab' }, c.about) : null, add,
      h('div', { class: 'acts' },
        act(SVG_MUTE, mu ? 'звук' : 'без звука', () => { core.setMute(openId, mu ? 0 : -1); renderAside(); }),
        act('<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6Z"/><path d="M9 12l2 2 4-4"/>', 'сверить', infoSheet),
        window.runaNative ? null : act('<circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 1.5"/><path d="M9.5 3h5"/>', 'сессия', () => openSession({ go: 'create', via: openId })),
        act('<path d="M5 7h14"/><path d="M9 7V5h6v2"/><path d="M7 7l1 12h8l1-12"/>', 'снести', () => eraseFlow(peer, nameOf(peer)), true)),
      h('div', { class: 'fp' }, h('small', {}, 'отпечаток собеседника'), h('b', {}, fingerprint(unb64(peer))), h('small', {}, c && c.verified ? 'сверен ✓' : 'сверь его при встрече'))].filter(Boolean));
    box.hidden = false;
  }
  let ourSheet = false;
  const closeSheetIfOurs = () => { if (ourSheet) { ourSheet = false; app.closeSheet(); } };
  async function openPeer(b) {
    if (busyLeader()) return;
    const c = deps.contacts.find(b);
    if (!core.state.ch[b]) {
      if (!c || !c.mail) return toast('у этого контакта старый код без адреса. пригласи его заново кодом.');
      try { await core.startChat(b); } catch { return toast('нет связи. попробуй ещё раз.'); }
    }
    app.goChats(); openConv(core.chatId(b));
  }
  const DAY = ts => { const d = new Date(ts), n = new Date(), y = new Date(n - 864e5);
    return d.toDateString() === n.toDateString() ? 'сегодня' : d.toDateString() === y.toDateString() ? 'вчера' : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: d.getFullYear() === n.getFullYear() ? undefined : 'numeric' }); };
  let emptyKey = '', emptyEl = null, emptyMz = null;
  function convEmpty(t) {
    const f = t.feed, chan = f && f.kind === 'c', key = openId + '|' + (chan ? (f.canPost ? 'cw' : 'cr') : f ? 'g' : t.group ? 'g' : 'd');
    if (key === emptyKey && emptyEl) return emptyEl;
    if (emptyMz) emptyMz.destroy();
    const host = h('div', { class: 'empty-mz', 'aria-hidden': 'true' });
    const look = chan ? { prop: 'paper', pose: 'hold', mood: 'calm' } : f || t.group ? { pose: 'cheer', mood: 'happy' } : { pose: 'wave', mood: 'happy' };
    emptyMz = window.RunaRig ? RunaRig.create(host, Object.assign({ noTap: false }, look)) : null;
    if (!emptyMz) host.append(sticker(f || t.group ? '02-radost' : '01-privet'));
    const [title, text] = chan ? (f.canPost ? ['здесь будут посты', 'подписчики видят только посты и название канала. кто его ведёт, им не видно.'] : ['постов пока нет', 'как только в канале что-то появится, оно будет здесь.'])
      : f || t.group ? ['напиши первым', 'сообщения видят только участники группы. сервер не знает, кто в ней.']
      : ['напиши первым', 'сообщения шифруются на твоём устройстве и уходят пакетами по 4 кб — снаружи не видно, кто и сколько пишет.'];
    emptyKey = key; emptyEl = h('div', { class: 'conv-empty' }, host, h('b', {}, title), h('span', {}, text));
    return emptyEl;
  }
  function renderConv() {
    const t = target(openId); if (!t) return closeConv();
    renderAside();
    const log = $('#convLog'), atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    const ava = $('#convAva');
    $('#convAttach').hidden = !!(t.feed && !t.feed.canPost);
    if (t.feed) {
      const i = t.feed; $('#conv').classList.remove('blocked'); $('#unblockBtn').hidden = true;
      $('#convName').textContent = i.name; $('#convSub').textContent = feedSub(i);
      ava.replaceChildren(feedAva(i, true));
      $('#conv').classList.toggle('readonly', !i.canPost); $('#feedBar').hidden = i.canPost;
      $('#feedBar').textContent = i.old ? 'старая версия: здесь можно только читать. создай новую группу — в ней постквантовые подписи' : i.wait ? 'ждём, когда владелец тебя впустит' : i.gone ? 'канал удалён' : 'публикуют только админы';
    } else if (t.group) {
      $('#conv').classList.remove('blocked', 'readonly'); $('#feedBar').hidden = true; $('#unblockBtn').hidden = true;
      const n = Object.keys(t.group.m).length;
      $('#convName').textContent = t.group.name;
      $('#convSub').textContent = `участников: ${n} из ${GROUP_MAX}`;
      ava.replaceChildren(h('span', { class: 'ava group sm', 'aria-hidden': 'true' }, String(n)));
    } else {
      const c = deps.contacts.find(t.ch.peer), blocked = core.state.blocked.includes(t.ch.peer);
      $('#conv').classList.remove('readonly'); $('#feedBar').hidden = true;
      $('#conv').classList.toggle('blocked', blocked); $('#unblockBtn').hidden = !blocked;
      $('#unblockBtn').onclick = () => { core.setBlocked(t.ch.peer, false); toast('разблокирован: его новые сообщения снова будут приходить'); };
      $('#convName').textContent = nameOf(t.ch.peer);
      $('#convSub').textContent = t.ch.st === 'ready' ? (c && c.verified ? 'шифрование · сверено ✓' : 'сквозное шифрование') + (core.history(openId).some(m => m.ex) ? ' · сообщения исчезают' : '') : t.ch.stale ? 'код устарел: пригласи заново' : 'соединяемся · можно писать, сообщения уйдут, когда он будет в сети';
      if (t.ch.bad) $('#convSub').textContent = 'часть сообщений не расшифровалась';
      const a = avatarFor(t.ch.peer, nameOf(t.ch.peer)); a.classList.add('sm'); ava.replaceChildren(a);
    }
    // Пузыри не пересоздаются, если в них ничего не поменялось: лента не мигает и не прыгает, фото не грузятся заново,
    // выделение текста не слетает. Новые узлы — только для нового и изменённого.
    const hist = core.history(openId), seen = bubbles.size, rows = [];
    let prev = null, day = '';
    for (const m of hist) {
      const d = DAY(m.ts);
      if (d !== day) { rows.push({ key: 'day:' + d, make: () => h('div', { class: 'day' }, d) }); day = d; prev = null; }
      if (m.sys) { const tx = `${nameOf(m.who)} ${m.sys === 'in' ? 'вступил в группу' : 'вышел из группы'}`; rows.push({ key: 'sys:' + m.id, sig: tx, make: () => h('div', { class: 'sys' }, tx) }); prev = null; continue; }
      const cont = !!prev && !!prev.me === !!m.me && prev.from === m.from && m.ts - prev.ts < 300e3;   // подряд от одного — склеиваем
      rows.push({ key: (m.me ? 'm:' : 't:' + (m.from || '') + ':') + m.id, m, cont }); prev = m;
    }
    rows.forEach((r, i) => { if (r.m) r.tail = !(rows[i + 1] && rows[i + 1].m && rows[i + 1].cont); });   // хвостик — у последнего пузыря подряд
    const kids = [], keep = new Map();
    for (const r of rows) {
      const sig = r.m ? sigOf(r.m, t, r.cont, r.tail) : r.sig || '', old = bubbles.get(r.key);
      let el;
      if (old && old.sig === sig) el = old.el;
      else if (r.m) { el = bubble(r.m, t, !old && seen > 0, r.cont); if (r.tail) el.classList.add('tail'); }
      else el = r.make();
      keep.set(r.key, { sig, el }); kids.push(el);
    }
    bubbles.clear(); for (const [k, v] of keep) bubbles.set(k, v);
    if (!hist.length) kids.push(convEmpty(t));
    const now = log.children;
    if (now.length !== kids.length || kids.some((k, i) => now[i] !== k)) log.replaceChildren(...kids);   // ничего не поменялось — не трогаем
    if (atEnd || !seen) log.scrollTop = log.scrollHeight;
    toBottomBtn();
  }
  function sessCard(m, kind) {
    const title = kind === 'offer' ? (m.me ? 'ты позвал в живую сессию' : 'зовёт в живую сессию') : m.me ? 'ответ на живую сессию ушёл' : 'ответ на живую сессию';
    const note = kind === 'offer' ? (m.me ? 'ответ придёт сюда и вставится в сессию сам' : '10 минут напрямую, потом ни следа') : m.me ? 'канал откроется сам' : 'вставится в открытую сессию сам';
    const btn = !m.me ? h('button', { class: 'btn sm primary', type: 'button' }, kind === 'offer' ? 'присоединиться' : 'вставить в сессию') : null;
    if (btn) btn.onclick = e => { e.stopPropagation(); if (kind === 'offer') openSession({ j: m.x, via: openId }); else if (sessBc) { sessAnswer(openId, m.x); toast('ответ передан в сессию'); } };
    const copy = h('button', { class: 'btn sm', type: 'button' }, 'копировать код');
    copy.onclick = async e => { e.stopPropagation(); try { await navigator.clipboard.writeText(m.x); toast('код скопирован'); } catch { toast('не вышло скопировать'); } };
    return h('span', { class: 'sess-card' }, h('b', {}, title), h('small', {}, note), h('span', { class: 'sess-acts' }, btn, copy));
  }
  const bubbles = new Map();                                   // ключ сообщения → {подпись состояния, узел}
  function sigOf(m, t, cont, tail) {
    const o = m.q ? core.history(openId).find(x => x.id === m.q.id && !x.sys) : null;
    return JSON.stringify([m.st, m.x, m.n, m.ex, cont, tail, m.f ? [fileState(m), m.f.ok || 0] : 0, (m.dl || []).length, (m.rd || []).length, m.total || 0,
      t.group && !m.me ? nameOf(m.from) : 0, m.q ? (o ? snippetOf(o) + (o.me ? 1 : t.group ? nameOf(o.from) : 0) : '-') : 0, m.up ? 1 : 0, m.rx || 0]);
  }
  function bubble(m, t, fresh, cont) {
    const vis = m.f && (m.f.kd === 'photo' || m.f.kd === 'video') && !m.f.lost && !m.f.bad && !m.f.gone && !m.f.nofit && !m.f.deny;
    const cls = 'bub ' + (m.me ? 'me' : 'them') + (m.n ? ' sticker' : '') + (m.f ? ' has-file' : '') + (vis ? ' has-media' + (m.x ? '' : ' bare') : '') + (fresh ? '' : ' old') + (cont ? ' cont' : '');
    const body = [];
    if ((t.group || (t.feed && t.feed.kind === 'g')) && !m.me && !cont) body.push(h('span', { class: 'who' }, t.feed ? core.feeds.nameOf(openId, m.from) : nameOf(m.from)));
    if (m.q) {
      const o = core.history(openId).find(x => x.id === m.q.id && !x.sys);   // автор и текст — из своей истории, не со слов отправителя
      const who = !o ? '' : o.me ? 'ты' : t.feed ? core.feeds.nameOf(openId, o.from) : t.group ? nameOf(o.from) : nameOf(t.ch.peer);
      const qt = o && o.f && o.f.t ? h('img', { class: 'q-thumb', src: o.f.t, alt: '' }) : null;
      const qb = h('span', { class: 'quote' + (o ? '' : ' gone') + (qt ? ' with-thumb' : ''), role: 'button', tabindex: '0' }, qt, h('span', { class: 'q-tx' }, h('b', {}, who || 'ответ'), h('span', {}, o ? snippetOf(o) : 'сообщение недоступно')));
      qb.onclick = e => { e.stopPropagation(); const el = $('#convLog').querySelector(`[data-id="${CSS.escape(m.q.id)}"]`); if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); } else toast('этого сообщения уже нет'); };
      body.push(qb);
    }
    if (m.n) {
      const f = stickerFile(m.n);
      if (f && window.RunaRig && RunaRig.has(m.n)) { const host = h('span', { class: 'stk-host', role: 'img', 'aria-label': 'стикер: ' + PACK.find(s => s.id === m.n).label }); RunaRig.sticker(host, m.n); body.push(host); }
      else if (f) { const im = new Image(); im.src = './stickers/still/' + f; im.alt = 'стикер: ' + PACK.find(s => s.id === m.n).label; body.push(im); }
      else body.push('стикер, которого нет в этой версии');
    }
    else if (m.f) { body.push(mediaEl(m, t)); if (m.x) body.push(h('span', { class: 'tx' }, String(m.x))); }
    else if (sessKind(m.x)) body.push(sessCard(m, sessKind(m.x)));
    else body.push(h('span', { class: 'tx' }, String(m.x)));
    const [st, stText] = statusOf(m, t);
    let title = stText;
    const mark = tickEl(st);
    if (m.ex) title = (title ? title + ' · ' : '') + 'исчезнет ' + clock(m.ex);
    body.push(h('span', { class: 'meta', title, 'aria-label': title ? clock(m.ts) + ', ' + title : clock(m.ts) }, clock(m.ts), mark));
    if (m.rx) body.push(h('span', { class: 'rxs' }, Object.entries(m.rx).map(([e, who]) => {
      const mine = who.includes('me'), b = h('button', { type: 'button', class: mine ? 'mine' : '', 'aria-label': `реакция ${e}: ${who.length}` }, e, who.length > 1 ? String(who.length) : null);
      b.onclick = ev => { ev.stopPropagation(); react(m, e, !mine); }; return b;
    })));
    body.push(h('span', { class: 'ra', 'aria-hidden': 'true' }, svg('<path d="M10 8L5 12.5 10 17"/><path d="M5.5 12.5H15a4.5 4.5 0 0 1 4.5 4.5V18"/>')));
    const el = h('div', { class: cls + (fly && fresh && m.me && !m.f ? ' flying' : ''), 'data-id': m.id }, body);
    el._m = m; el._t = t;
    if (fly && fresh && m.me && !m.f) { const from = fly; fly = null; requestAnimationFrame(() => flyIn(el, from)); }
    // меню сообщения: долгое нажатие на телефоне, правая кнопка на компьютере
    let hold = null;
    el.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') return; hold = setTimeout(() => { hold = null; el._held = Date.now(); msgMenu(m, t, el); }, 450); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave', 'pointermove']) el.addEventListener(ev, e => { if (ev === 'pointermove' && Math.abs(e.movementX) + Math.abs(e.movementY) < 4) return; clearTimeout(hold); hold = null; });
    el.addEventListener('contextmenu', e => { e.preventDefault(); msgMenu(m, t, el); });
    return el;
  }
  // ---------- меню сообщения: пузырь приподнимается над размытым фоном, сверху реакции, снизу действия ----------
  let fly = null;
  function flyIn(el, from) {
    el.classList.remove('flying');
    if (RunaFx.reduce() || !el.isConnected) return;
    const r = el.getBoundingClientRect(), dx = from.left + 10 - r.left, dy = from.top + from.height / 2 - (r.top + r.height / 2);
    el.animate([{ transform: `translate(${dx}px,${dy}px) scale(.92)`, opacity: .35 }, { transform: 'none', opacity: 1 }], { duration: RunaFx.SP.d, easing: RunaFx.SP.e });
  }
  function react(m, e, on) { try { if (isFeed(openId)) core.feeds.react(openId, m.id, e, on); else core.react(openId, m.id, e, on); RunaFx.buzz(8); } catch (err) { toast(err.message || 'не вышло'); } }
  function editSheet(m) {
    const ta = h('textarea', { rows: '4', maxlength: '1500', 'aria-label': 'текст' }); ta.value = m.x || '';
    const go = h('button', { class: 'btn primary block', type: 'button' }, 'сохранить');
    go.onclick = () => { try { core.feeds.edit(openId, m.id, ta.value.trim()); app.closeSheet(); } catch (e) { toast(e.message); } };
    app.sheet(h('h3', {}, 'править'), ta, h('div', { class: 'row-actions' }, go, h('button', { class: 'btn block', type: 'button', onclick: () => app.closeSheet() }, 'отмена')));
    setTimeout(() => ta.focus(), 80);
  }
  function startReply(m, t) { replyTo = { id: m.id, s: snippetOf(m), mine: !!m.me, who: m.me ? 'ты' : t.group ? nameOf(m.from) : nameOf(t.ch.peer) }; renderReply(); $('#convMsg').focus(); }
  const MI = {
    reply: '<path d="M10 8L5 12.5 10 17"/><path d="M5.5 12.5H15a4.5 4.5 0 0 1 4.5 4.5V18"/>',
    copy: '<rect x="8" y="8" width="11" height="12" rx="2.5"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>',
    del: '<path d="M5 7h14"/><path d="M9 7V5h6v2"/><path d="M7 7l1 12h8l1-12"/>',
    delAll: '<path d="M5 7h14"/><path d="M9 7V5h6v2"/><path d="M7 7l1 12h8l1-12"/><path d="M10 11v5M14 11v5"/>',
  };
  function msgMenu(m, t, el) {
    el = el || $('#convLog').querySelector(`.bub[data-id="${CSS.escape(m.id)}"]`);
    if (!el || document.querySelector('.ctx')) return;
    RunaFx.buzz(14);
    const r = el.getBoundingClientRect(), me = !!m.me, W = innerWidth, H = innerHeight, calm = RunaFx.reduce();
    const rows = [];
    const row = (icon, title, fn, danger) => { const b = h('button', { type: 'button', class: danger ? 'danger' : '' }, svg(icon), title); b.onclick = () => close(fn); rows.push(b); };
    row(MI.reply, 'ответить', () => startReply(m, t));
    if (m.f && fileState(m) === 'ready') row(ICON.save, 'сохранить', () => saveFile(m));
    if (m.f && fileState(m) === 'up') row(ICON.close, 'отменить отправку', () => cancelFile(m, t), true);
    if (m.f && m.f.src && fileState(m) === 'down') row(ICON.close, 'остановить загрузку', () => core.feeds.stopFile(openId, m.id, m.from));
    else if (m.f && fileState(m) === 'down') row(ICON.close, 'отменить загрузку', async () => { if (await askConfirm('отменить загрузку?', 'сообщение с файлом удалится у тебя, а собеседник перестанет его слать. вернуть нельзя.', 'отменить')) cancelFile(m, t); }, true);
    if (!m.n && m.x) row(MI.copy, m.f ? 'копировать подпись' : 'копировать', () => app.copy(String(m.x), null).then(ok => toast(ok ? 'скопировано' : 'не вышло скопировать: этот браузер не даёт')));
    rows.push(h('hr'));
    row(MI.del, 'удалить у меня', () => core.deleteMessage(openId, m.id, false, m.me, m.from), true);
    if (t.feed) {
      if (!m.n && m.x && (m.me || t.feed.can('edit'))) rows.splice(rows.indexOf(rows.find(x => x.tagName === 'HR')), 0, (() => { const b = h('button', { type: 'button' }, svg('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/>'), 'править'); b.onclick = () => close(() => editSheet(m)); return b; })());
      if (m.me || t.feed.can('del')) row(MI.delAll, 'удалить у всех', () => { try { core.feeds.remove(openId, m.id); } catch (e) { toast(e.message); } }, true);
    } else if (m.me) row(MI.delAll, t.group ? 'удалить у всех' : 'удалить у обоих', () => core.deleteMessage(openId, m.id, true, true, undefined), true);
    const [st, stText] = statusOf(m, t);
    const mn = h('div', { class: 'ctx-mn', role: 'menu' }, stText ? h('div', { class: 'st' }, tickEl(st), stText) : null, ...rows);
    const rx = h('div', { class: 'ctx-rx', role: 'group', 'aria-label': 'реакции' }, RX_SET.map(e => {
      const mine = !!(m.rx && m.rx[e] && m.rx[e].includes('me')), b = h('button', { type: 'button', class: mine ? 'mine' : '', 'aria-label': 'реакция ' + e, 'aria-pressed': String(mine) }, e);
      b.onclick = () => close(() => react(m, e, !mine)); return b;
    }));
    if (t.feed && t.feed.kind === 'c') rx.hidden = true;           // в канале реакций нет: их некому показать, подписчики анонимны
    const cl = el.cloneNode(true); cl.classList.remove('flash', 'flying', 'swp', 'old', 'dn'); cl.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;transform:none`;
    cl.querySelectorAll('.ra').forEach(x => x.remove());
    const ov = h('div', { class: 'ctx', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'действия с сообщением' }, cl, rx, mn);
    document.body.append(ov); el.style.visibility = 'hidden';
    const safe = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 0;
    const rh = rx.offsetHeight, rw = rx.offsetWidth, mh = mn.offsetHeight, mw = mn.offsetWidth;
    const fits = r.height + rh + mh + 44 <= H;
    const top = fits ? Math.min(Math.max(r.top, 14 + safe + rh + 10), H - mh - r.height - 24) : 14 + safe + rh + 10, dy = top - r.top;
    rx.style.top = (top - rh - 10) + 'px'; rx.style.left = Math.min(Math.max(me ? r.right - rw : r.left, 10), W - rw - 10) + 'px';
    mn.style.top = (fits ? top + r.height + 10 : H - mh - 14) + 'px'; mn.style.left = Math.min(Math.max(me ? r.right - mw : r.left, 10), W - mw - 10) + 'px';
    const o1 = me ? '90% 100%' : '10% 100%', o2 = me ? '90% 0' : '10% 0';
    if (!calm) {
      cl.animate([{ transform: 'none' }, { transform: `translateY(${dy}px) scale(1.035)` }], { duration: RunaFx.SP.d, easing: RunaFx.SP.e, fill: 'forwards' });
      ov.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
      rx.animate([{ transform: 'translateY(10px) scale(.5)', opacity: 0, transformOrigin: o1 }, { transform: 'none', opacity: 1, transformOrigin: o1 }], { duration: RunaFx.SP.d, easing: RunaFx.SP.e, delay: 30, fill: 'backwards' });
      [...rx.children].forEach((x, i) => x.animate([{ transform: 'scale(0)' }, { transform: 'none' }], { duration: RunaFx.SP.d, easing: RunaFx.SP.e, delay: 60 + i * 32, fill: 'backwards' }));
      mn.animate([{ transform: 'scale(.4)', opacity: 0, transformOrigin: o2 }, { transform: 'none', opacity: 1, transformOrigin: o2 }], { duration: RunaFx.SP.d, easing: RunaFx.SP.e, delay: 40, fill: 'backwards' });
    } else cl.style.transform = `translateY(${dy}px)`;
    let done = false;
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    function close(after) {
      if (done) return; done = true; removeEventListener('keydown', key, true);
      const end = () => { ov.remove(); el.style.visibility = ''; if (after) after(); };
      if (calm) return end();
      cl.animate([{ transform: `translateY(${dy}px) scale(1.035)` }, { transform: 'none' }], { duration: RunaFx.SOFT.d * .8, easing: RunaFx.SOFT.e, fill: 'forwards' });
      rx.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.7)' }], { duration: 140, fill: 'forwards' });
      mn.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.7)' }], { duration: 140, fill: 'forwards' });
      ov.animate([{ opacity: 1 }, { opacity: 0 }], { duration: RunaFx.SOFT.d * .7, easing: 'ease-in', fill: 'forwards' }).onfinish = end;
    }
    ov.addEventListener('click', e => { if (e.target === ov || e.target === cl || cl.contains(e.target)) close(); });
    addEventListener('keydown', key, true);
    (rows.find(x => x.tagName === 'BUTTON') || rx.firstChild).focus({ preventScroll: true });
  }
  function renderReply() {
    const bar = $('#replyBar');
    if (!replyTo) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.replaceChildren(h('span', { class: 'rb-tx' }, h('b', {}, 'ответ: ' + replyTo.who), h('span', {}, replyTo.s)),
      h('button', { class: 'ibtn', type: 'button', 'aria-label': 'не отвечать', onclick: () => { replyTo = null; renderReply(); } }, svg('<path d="M6 6l12 12"/><path d="M18 6L6 18"/>')));
  }
  function toBottomBtn() { const log = $('#convLog'), far = log.scrollHeight - log.scrollTop - log.clientHeight > 260; $('#toBottom').hidden = !far; }
  // профиль собеседника или группы — по нажатию на шапку разговора
  function infoSheet() {
    const t = target(openId); if (!t) return;
    if (t.feed) return feedSheet(openId);
    const me = deps.identity().bundleB64;
    ourSheet = true;
    if (t.group) {
      const rows = Object.keys(t.group.m).map(b => { const a = avatarFor(b, b === me ? 'ты' : nameOf(b)); a.classList.add('sm');
        return h('div', { class: 'rowi static' }, a, h('span', { class: 'tx' }, b === me ? 'ты' : nameOf(b), h('small', { class: 'mono' }, fingerprint(unb64(b))))); });
      const leave = h('button', { class: 'btn danger block', type: 'button' }, 'выйти из группы');
      leave.onclick = async () => { closeSheetIfOurs(); if (await askConfirm('выйти из группы?', 'история группы на этом устройстве сотрётся.', 'выйти')) { await core.leaveGroup(openId); closeConv(); } };
      const addable = deps.contacts.all().filter(c => c.mail && !t.group.m[c.bundle]);
      const adds = addable.map(c => { const b = h('button', { class: 'btn block', type: 'button' }, 'пригласить: ' + c.name); b.onclick = async () => { b.disabled = true; try { await core.inviteToGroup(openId, c.bundle); toast('приглашение отправлено.'); } catch (e) { toast(e.message || 'нет связи.'); b.disabled = false; } }; return b; });
      return app.sheet(h('span', { class: 'ava group big', 'aria-hidden': 'true' }, String(rows.length)), h('h3', {}, t.group.name),
        h('p', { class: 'muted-note', style: 'text-align:center' }, `участников: ${rows.length} из ${GROUP_MAX}. состав сообщает пригласивший — сверь отпечатки вживую.`),
        h('div', { class: 'rows' }, rows), h('div', { class: 'stack' }, ...adds, leave));
    }
    const peer = t.ch.peer, c = deps.contacts.find(peer), big = avatarFor(peer, nameOf(peer)); big.classList.add('big');
    const saved = deps.contacts.saved(peer), save = h('button', { class: 'btn primary block', type: 'button' }, saved ? 'убрать из контактов' : 'добавить в контакты');
    save.onclick = () => { deps.contacts.save(peer, !saved); closeSheetIfOurs(); toast(saved ? 'убран из контактов' : 'добавлен в контакты'); renderAside(); };
    const ren = h('button', { class: 'btn block', type: 'button' }, 'переименовать');
    ren.onclick = async () => { closeSheetIfOurs(); const v = await askText('имя контакта', nameOf(peer)); if (v) { deps.contacts.rename(peer, v); renderConv(); renderList(); } };
    const ver = c && !c.verified ? h('button', { class: 'btn block', type: 'button' }, 'отпечатки совпали') : null;
    if (ver) ver.onclick = () => { deps.contacts.verify(peer); closeSheetIfOurs(); renderConv(); toast('отмечено: между вами никого.'); };
    const del = h('button', { class: 'btn danger block', type: 'button' }, 'удалить чат');
    del.onclick = async () => { closeSheetIfOurs(); if (await askConfirm('удалить чат?', 'переписка и очереди сотрутся. собеседнику уйдёт служебное сообщение о закрытии.', 'удалить')) { closeConv(); await core.deleteChat(peer).catch(() => toast('нет связи: сервер забудет очередь сам через 30 дней.')); } };
    // «осторожно с ним»: этому человеку не уходит ничего, что выдаёт, когда ты в сети и что ты прочитал (см. careful в ядре)
    let care = null;
    if (c && deps.contacts.careful) {
      const sw = h('input', { type: 'checkbox', class: 'switch', id: 'careSw', 'aria-label': 'осторожно с этим контактом' }); sw.checked = !!c.careful;
      sw.onchange = () => { deps.contacts.careful(peer, sw.checked); dropUrls(); renderConv(); toast(sw.checked ? 'он больше не получит отчётов и ответов, по которым видно, что ты в сети.' : 'обычный режим: отчёты и живой поток снова работают.', 4200); };
      care = h('div', { class: 'rows' }, h('label', { class: 'rowi' }, h('span', { class: 'ic' }, svg(ICON.eye)), h('span', { class: 'tx' }, 'осторожно с ним',
        h('small', {}, 'не узнает, когда ты в сети и что прочитал: без живого потока, отчётов и обновлений профиля. его фото и видео открываются только по нажатию')), sw));
    }
    app.sheet(big, h('h3', {}, nameOf(peer)),
      h('p', { class: 'muted-note', style: 'text-align:center' }, c && c.verified ? 'отпечатки сверены ✓' : 'сверьте отпечатки вживую или по другому каналу. совпали — между вами никого.'),
      h('p', { class: 'fp-pair' }, h('span', {}, 'его'), h('b', { class: 'mono' }, fingerprint(unb64(peer)))),
      h('p', { class: 'fp-pair' }, h('span', {}, 'твой'), h('b', { class: 'mono' }, fingerprint(unb64(me)))),
      care, h('div', { class: 'stack' }, save, window.runaNative ? null : h('button', { class: 'btn block', type: 'button', onclick: () => { closeSheetIfOurs(); openSession({ go: 'create', via: openId }); } }, 'живая сессия'), ver, ren, del));
  }
  async function sendNow(body) {
    const t = target(openId); if (!t) return;
    if (replyTo) { body.q = { id: replyTo.id, s: replyTo.s, m: replyTo.mine }; replyTo = null; renderReply(); }
    try {
      if (t.feed) core.feeds.send(openId, body);
      else if (t.group) core.sendGroup(openId, body);
      else if (body.x !== undefined) await core.sendText(t.ch.peer, body.x, body.q);
      else await core.sendSticker(t.ch.peer, body.n, body.q);
      const log = $('#convLog'); log.scrollTop = log.scrollHeight;
    } catch (e) { toast(e.name === 'StorageFull' ? 'память браузера заполнена: удали старые чаты.' : 'не вышло отправить: ' + (e.message || '')); }
  }
  // ---------- файлы: скрепка, подготовка (очистка метаданных), пузыри, просмотр, сохранение ----------
  const eta = (bytes, n = 1) => {
    const s = Math.ceil((padCount(Math.ceil(bytes / FILE_CHUNK)) * n) / core.rate()) * SLOT_MS / 1000;
    return s < 60 ? `за ~${Math.max(3, Math.round(s))} с` : s < 3600 ? `за ~${Math.round(s / 60)} мин` : `за ~${(s / 3600).toFixed(1).replace('.', ',')} ч`;
  };
  // файл в группе или канале: сколько ждать скачивания. На сайте место под файлы в ровном потоке небольшое, на дорожках Tor больше
  const downEta = bytes => { const s = Math.max(3, bytes / core.feeds.fileSpeed(SLOT_MS)); return s < 60 ? `за ~${Math.round(s)} с` : s < 3600 ? `за ~${Math.round(s / 60)} мин` : `за ~${(s / 3600).toFixed(1).replace('.', ',')} ч`; };
  const BROKEN = { lost: 'файл остался на другом устройстве', bad: 'файл пришёл повреждённым и не показан', gone: 'файл не докачался', nofit: 'не отправилось: на сервере кончилось место. попробуй позже' };
  const urls = new Map(), mediaNodes = new Map();             // адреса blob: и узлы файлов, пока открыт разговор
  // показываем только то, что браузер рисует как картинку, видео или звук. Остальное — только «сохранить», никогда не во вкладке
  async function fileUrl(fid) {
    if (urls.has(fid)) return urls.get(fid);
    const bytes = await core.getFile(fid); if (!bytes) return null;
    const k = sniff(bytes), probe = document.createElement(k.group === 'audio' ? 'audio' : 'video');
    const show = (['jpeg', 'png', 'gif', 'webp'].includes(k.t) && pixels(bytes) <= PIC_MAX) || ((k.group === 'video' || k.group === 'audio') && !!probe.canPlayType(k.mime));
    const v = { huge: !show && ['jpeg', 'png', 'gif', 'webp'].includes(k.t), url: show ? URL.createObjectURL(new Blob([bytes], { type: k.mime })) : null, k };
    urls.set(fid, v);
    return v;
  }
  function dropUrls() { for (const v of urls.values()) if (v.url) URL.revokeObjectURL(v.url); urls.clear(); mediaNodes.clear(); bubbles.clear(); }
  function fileState(m) {
    if (m.f.lost) return 'lost'; if (m.f.bad) return 'bad'; if (m.f.gone) return 'gone';
    if (m.f.nofit || m.f.deny) return 'nofit';
    if (m.f.src && core.incoming(m.f.i)) return 'down';
    if (m.f.src && (m.f.far || (!m.me && !m.f.ok))) return 'cloud';   // файл в группе: качается по нажатию
    if (m.me) return m.up ? 'up' : 'ready';
    return m.f.ok ? 'ready' : 'down';
  }
  function progressOf(m) {
    if (m.me && m.up) return m.up.total ? m.up.done / m.up.total : 0;
    const r = core.incoming(m.f.i); return r ? r.got / r.n : 0;
  }
  const afterHold = e => { const b = e.currentTarget.closest('.bub'); return b && Date.now() - (b._held || 0) < 900; };   // долгое нажатие открыло меню — не открываем ещё и файл
  const shown = new Set();                                    // файлы «осторожных» контактов, которые человек сам открыл
  const wary = m => { if (m.me) return false; const t = target(openId), b = m.from || (t && t.ch && t.ch.peer), c = b && deps.contacts.find(b); return !!(c && c.careful); };
  function mediaEl(m, t) {
    const st = fileState(m), key = m.f.i + ':' + st;
    if (mediaNodes.has(key)) { const el = mediaNodes.get(key); setRing(el, m); return el; }
    const f = m.f, vis = (f.kd === 'photo' || f.kd === 'video') && !BROKEN[st];
    let el;
    if (vis) {
      const W = f.w || 4, H = f.hh || 3, w = Math.round(Math.max(160, Math.min(300, (340 * W) / H)));
      el = h('div', { class: 'media vis ' + f.kd, 'data-fid': f.i, style: `width:${w}px;aspect-ratio:${W}/${H}` });
      // от «осторожного» контакта ничего не декодируется само: ни превью, ни файл. Ошибка в декодере браузера не сработает без нажатия
      const lazy = wary(m) && !shown.has(f.i);
      if (f.t && !lazy) { const im = new Image(); im.className = 'thumb'; im.src = f.t; im.alt = ''; el.append(im); }
      if (lazy && st === 'ready') {
        const note = h('span', { class: 'f-note' }, f.kd === 'photo' ? 'фото: нажми, чтобы открыть' : 'видео: нажми, чтобы открыть');
        el.append(note); el.tabIndex = 0; el.setAttribute('role', 'button'); el.setAttribute('aria-label', 'открыть');
        el.onclick = e => { e.stopPropagation(); if (afterHold(e)) return; shown.add(f.i); mediaNodes.delete(key); bubbles.clear(); renderConv(); };
        el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.onclick(e); } };
      } else if (st === 'ready') {
        const load = n => fileUrl(f.i).then(v => {               // хранилище могло споткнуться: пробуем ещё пару раз, а не оставляем пустую рамку
          if (!v) { if (n < 3) setTimeout(() => load(n + 1), 1500); else if (m.f.src) core.feeds.missingFile(openId, m.id, m.from); return; }
          if (!v.url) { el.append(h('span', { class: 'f-note' }, v.huge ? 'картинка слишком большая, чтобы показать её здесь: сохрани её' : 'этот браузер не показывает такой файл: сохрани его')); return; }
          if (v.k.group === 'image') { const im = new Image(); im.className = 'full'; im.alt = 'фото'; im.decoding = 'async'; im.onload = () => im.classList.add('in'); im.src = v.url; el.append(im); }
          else {                                                  // видео: первый кадр вместо размытого превью (#t — чтобы и iOS показал кадр)
            const fr = h('video', { class: 'full', src: v.url + '#t=0.1', preload: 'metadata', 'aria-hidden': 'true' });
            fr.muted = true; fr.playsInline = true; fr.onloadeddata = () => fr.classList.add('in');
            el.append(fr, h('span', { class: 'play', 'aria-hidden': 'true' }));
          }
        }, () => { if (n < 3) setTimeout(() => load(n + 1), 1500); });
        load(0);
        el.tabIndex = 0; el.setAttribute('role', 'button'); el.setAttribute('aria-label', f.kd === 'photo' ? 'открыть фото' : 'открыть видео');
        el.onclick = e => { e.stopPropagation(); if (!afterHold(e)) openViewer(m); };
        el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openViewer(m); } };
      }
      if (f.kd === 'video' && f.d) el.append(h('span', { class: 'dur' }, fmtDur(f.d)));
    } else {
      const ext = ((f.nm && /\.([a-z0-9]{1,5})$/i.exec(f.nm)) || [])[1];
      el = h('div', { class: 'media doc' + (f.kd === 'audio' ? ' audio' : ''), 'data-fid': f.i },
        h('span', { class: 'doc-ic' }, f.kd === 'audio' ? svg('<path d="M9 7.5v9l7.5-4.5z"/>') : h('span', { class: 'ext' }, (ext || KIND_LABEL[f.kd] || '').toLowerCase().slice(0, 5))),
        h('span', { class: 'doc-tx' }, h('b', {}, f.nm || KIND_LABEL[f.kd] || 'файл'), h('small', { class: 'doc-sub' }, fmtSize(f.s) + (f.d ? ' · ' + fmtDur(f.d) : ''))));
      if (st === 'ready') {
        el.tabIndex = 0; el.setAttribute('role', 'button'); el.setAttribute('aria-label', f.kd === 'audio' ? 'слушать' : 'сохранить файл ' + (f.nm || ''));
        el.onclick = e => { e.stopPropagation(); if (afterHold(e)) return; if (f.kd === 'audio') playAudio(m, el); else saveFile(m); };
        el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.onclick(e); } };
      }
    }
    if (st === 'up') {                                         // своё: крестик отменяет отправку, как в telegram
      const ring = h('button', { class: 'ring', type: 'button', 'aria-label': 'отменить отправку' }, h('span', { class: 'pct' }), svg(ICON.close));
      ring.onclick = e => { e.stopPropagation(); cancelFile(m, t); };
      el.append(ring);
    }
    if (st === 'cloud') {
      const get = e => { e.stopPropagation(); if (afterHold(e)) return; RunaFx.buzz(5); core.feeds.fetchFile(openId, m.id, m.from); };
      el.append(h('span', { class: 'ring down cloud', 'aria-hidden': 'true' }, svg(ICON.save)));
      if (vis) el.append(h('span', { class: 'f-size' }, `${fmtSize(f.s)} · ${downEta(f.s)}`)); else el.querySelector('.doc-sub').textContent = `${fmtSize(f.s)} · скачается ${downEta(f.s)}`;
      el.tabIndex = 0; el.setAttribute('role', 'button'); el.setAttribute('aria-label', `скачать ${f.nm || KIND_LABEL[f.kd] || 'файл'}, ${fmtSize(f.s)}`);
      el.onclick = get; el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); get(e); } };
    }
    if (st === 'down' && f.src) {                              // файл в группе лежит на почте: загрузку можно остановить и начать снова
      const ring = h('button', { class: 'ring', type: 'button', 'aria-label': 'остановить загрузку' }, h('span', { class: 'pct' }), svg(ICON.close));
      ring.onclick = e => { e.stopPropagation(); core.feeds.stopFile(openId, m.id, m.from); };
      el.append(ring);
    } else if (st === 'down') {                                // чужое: кольцо только показывает, сколько дошло. Случайным касанием не стереть
      el.append(h('span', { class: 'ring down', role: 'img', 'aria-label': 'загружается' }, h('span', { class: 'pct' }), svg(ICON.save)));
      el.onclick = e => { e.stopPropagation(); if (!afterHold(e)) toast(`загружается: ${Math.round(progressOf(m) * 100)}%`); };
    }
    if (BROKEN[st]) el.append(h('span', { class: 'f-note' }, f.deny ? 'не отправилось: писать сюда тебе уже нельзя' : st === 'gone' && f.src ? 'файла на сервере больше нет: его удалили или прошло 30 дней' : BROKEN[st]));
    setRing(el, m);
    mediaNodes.set(key, el);
    return el;
  }
  function setRing(el, m) {
    const r = el.querySelector('.ring:not(.cloud)'); if (!r) return;
    const p = Math.round(progressOf(m) * 100);
    r.style.setProperty('--p', p); r.querySelector('.pct').textContent = p + '%';
    const sub = el.querySelector('.doc-sub'); if (sub) sub.textContent = `${fmtSize(Math.round((m.f.s * p) / 100))} из ${fmtSize(m.f.s)}`;
  }
  function updateProgress() {
    if (!openId) return;
    const hist = core.history(openId), t = target(openId);
    for (const el of $('#convLog').querySelectorAll('[data-fid]')) {
      const m = hist.find(x => x.f && x.f.i === el.dataset.fid); if (!m) continue;
      setRing(el, m);
      const meta = el.closest('.bub') && el.closest('.bub').querySelector('.meta'), stt = statusOf(m, t)[1];
      if (meta && stt) meta.title = stt;
    }
  }
  function cancelFile(m) {
    if (isFeed(openId)) { if (!m.me || !m.up) return; core.feeds.remove(openId, m.id); return toast('отправка отменена'); }
    core.deleteMessage(openId, m.id, !!m.me, !!m.me, m.from);   // своё недоотправленное стирается у всех, чужое недокачанное — у себя
    toast(m.me ? 'отправка отменена' : 'загрузка отменена');
  }
  async function playAudio(m, el) {
    let a = el.querySelector('audio');
    if (!a) {
      const v = await fileUrl(m.f.i); if (!v || !v.url) return saveFile(m);
      a = h('audio', { src: v.url, preload: 'auto' }); a.controls = true; el.append(a);
    }
    if (a.paused) a.play().catch(() => {}); else a.pause();
  }
  async function saveFile(m) {
    const bytes = await core.getFile(m.f.i); if (!bytes) { if (m.f.src) core.feeds.missingFile(openId, m.id, m.from); return toast('файла нет на этом устройстве'); }
    const k = sniff(bytes), name = cleanFileName(m.f.nm || '') || `runa-${new Date(m.ts).toISOString().slice(0, 10)}-${m.id.slice(0, 4)}.${k.ext}`;
    await app.saveAs(bytes, name, k.group === 'image' || k.group === 'video' ? k.mime : 'application/octet-stream');
  }
  async function openViewer(m) {
    const v = await fileUrl(m.f.i); if (!v || !v.url) return saveFile(m);
    const vid = v.k.group === 'video', who = m.me ? 'ты' : isFeed(openId) ? core.feeds.nameOf(openId, m.from) : m.from ? nameOf(m.from) : (target(openId) && target(openId).ch ? nameOf(target(openId).ch.peer) : '');
    const media = vid ? h('video', { src: v.url, preload: 'auto' }) : h('img', { src: v.url, alt: 'фото' });
    if (vid) { media.controls = true; media.autoplay = true; media.playsInline = true; }
    const x = h('button', { class: 'ibtn', type: 'button', 'aria-label': 'закрыть' }, svg(ICON.close));
    const sv = h('button', { class: 'ibtn', type: 'button', 'aria-label': 'сохранить' }, svg(ICON.save));
    const box = h('div', { class: 'viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': vid ? 'видео' : 'фото' },
      h('div', { class: 'vw-bar' }, x, h('span', { class: 'vw-info' }, h('b', {}, who), h('small', {}, `${DAY(m.ts)}, ${clock(m.ts)}`)), sv),
      h('div', { class: 'vw-body' }, media), m.x ? h('p', { class: 'vw-cap' }, String(m.x)) : null);
    const close = () => { if (vid) media.pause(); box.remove(); removeEventListener('keydown', esc, true); };
    const esc = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    x.onclick = close; sv.onclick = () => saveFile(m);
    box.onclick = e => { if (e.target === box || e.target.classList.contains('vw-body')) close(); };
    let y0 = null;                                             // смахнуть вниз — закрыть, как в telegram
    box.addEventListener('touchstart', e => { y0 = e.touches.length === 1 ? e.touches[0].clientY : null; }, { passive: true });
    box.addEventListener('touchmove', e => { if (y0 !== null) { const d = Math.max(0, e.touches[0].clientY - y0); media.style.transform = `translateY(${d}px)`; box.style.background = `rgba(0,0,0,${Math.max(0.35, 0.94 - d / 500)})`; } }, { passive: true });
    box.addEventListener('touchend', e => { if (y0 === null) return; const d = e.changedTouches[0].clientY - y0; y0 = null; if (d > 110) close(); else { media.style.transform = ''; box.style.background = ''; } });
    document.body.append(box); addEventListener('keydown', esc, true); x.focus();
  }

  // ---------- скрепка: выбрать → очистить на устройстве → посмотреть, что ушло бы → отправить ----------
  let preparing = false;
  function attachMenu() {
    if (busyLeader() || !target(openId)) return;
    $('#convStk').hidden = true;
    const row = (icon, title, sub, fn) => { const b = h('button', { class: 'rowi', type: 'button' }, h('span', { class: 'ic' }, svg(icon)), h('span', { class: 'tx' }, title, sub ? h('small', {}, sub) : null)); b.onclick = () => { ourSheet = false; app.closeSheet(); fn(); }; return b; };
    const rows = [row(ICON.photo, 'фото или видео', 'фото пересожмётся: от снимка останутся только пиксели', () => $('#pickMedia').click()),
      row(ICON.file, 'файл', 'без сжатия, метаданные вырезаются из файла', () => $('#pickFile').click())];
    if (matchMedia('(pointer:coarse)').matches) rows.unshift(row(ICON.camera, 'камера', null, () => $('#pickCam').click()));
    ourSheet = true;
    app.sheet(h('h3', {}, 'отправить'), h('div', { class: 'rows' }, rows),
      h('p', { class: 'hint' }, `до 50 мб. фото уходит ${eta(200e3)}, файл в 5 мб — ${eta(5e6)}: в том же ровном потоке, что и сообщения, вместо пустых пакетов.`),
      h('button', { class: 'btn block', type: 'button', style: 'margin-top:10px', onclick: () => { ourSheet = false; app.closeSheet(); } }, 'отмена'));
  }
  async function prepareSend(files, photo) {
    if (preparing || busyLeader() || !target(openId)) return;
    if (target(openId).feed && !target(openId).feed.canPost) return toast('здесь можно только читать.');
    const big = files.filter(f => f.size > FILE_MAX);
    if (big.length) toast('больше 50 мб не отправить: ' + big.map(f => f.name).join(', '), 5000);
    files = files.filter(f => f.size > 0 && f.size <= FILE_MAX).slice(0, 10);
    if (!files.length) return;
    preparing = true; ourSheet = true;
    const stat = h('span', {}, 'очищаю метаданные…');
    app.sheet(h('h3', {}, 'подготовка'), h('div', { class: 'busy', style: 'justify-content:center;padding:24px 0' }, app.spinner(), stat));
    const items = [];
    try {
      for (const [i, f] of files.entries()) {
        if (files.length > 1) stat.textContent = `очищаю метаданные: ${i + 1} из ${files.length}…`;
        try { items.push({ file: f, prep: await prepareFile(f, photo) }); }
        catch (e) { items.push({ file: f, err: (e && e.message) || 'файл не открылся' }); }
      }
    } finally { preparing = false; }
    if ($('#sheetModal').hidden || !ourSheet) return;          // закрыли, пока готовилось
    previewSheet(items, photo);
  }
  function previewSheet(items, photo) {
    const t = target(openId); if (!t) return;
    const peers = t.group ? Object.keys(t.group.m).length - 1 : 1, made = [];
    const free = () => { for (const u of made.splice(0)) URL.revokeObjectURL(u); };
    const grid = h('div', { class: 'att-grid' }), notes = h('ul', { class: 'att-notes' }), sum = h('p', { class: 'hint att-sum' });
    const cap = h('textarea', { class: 'att-cap', rows: '1', placeholder: 'подпись', 'aria-label': 'подпись', maxlength: '4000', spellcheck: 'false', 'data-gramm': 'false', 'data-enable-grammarly': 'false' });
    cap.addEventListener('input', () => { cap.style.height = 'auto'; cap.style.height = Math.min(cap.scrollHeight, 120) + 'px'; });
    const send = h('button', { class: 'btn primary block', type: 'button' }, 'отправить'), cancel = h('button', { class: 'btn block', type: 'button' }, 'отмена');
    const images = () => items.filter(x => x.prep ? ['photo', 'file'].includes(x.prep.kd) && /^image\//.test(x.prep.m || '') : /^image\//.test(x.file.type));
    const zip = h('input', { type: 'checkbox', class: 'switch', 'aria-label': 'сжать фото' }); zip.checked = photo;
    const zipRow = h('label', { class: 'rowi att-zip' }, h('span', { class: 'tx' }, 'сжать фото', h('small', {}, 'сжатое — пиксели без единого следа камеры. без сжатия — оригинал, метаданные вырезаны из файла')), zip);
    const close = () => { free(); ourSheet = false; app.closeSheet(); };
    const draw = () => {
      free();
      zipRow.hidden = !images().length;
      grid.classList.toggle('one', items.length === 1);
      grid.replaceChildren(...items.map((x, i) => {
        const rm = h('button', { class: 'att-rm', type: 'button', 'aria-label': 'убрать ' + x.file.name }, svg(ICON.close));
        rm.onclick = () => { items.splice(i, 1); if (!items.length) close(); else draw(); };
        let face;
        if (x.prep && /^image\/(jpeg|png|gif|webp)$/.test(x.prep.m || '') && x.prep.level !== 'none') { const u = URL.createObjectURL(new Blob([x.prep.bytes], { type: x.prep.m })); made.push(u); face = h('img', { src: u, alt: '' }); }
        else if (x.prep && x.prep.kd === 'video' && x.prep.level !== 'none') { const u = URL.createObjectURL(new Blob([x.prep.bytes], { type: x.prep.m })); made.push(u); face = h('video', { src: u + '#t=0.1', preload: 'metadata' }); face.muted = true; face.playsInline = true; }
        else if (x.prep && x.prep.t) face = h('img', { src: x.prep.t, alt: '' });
        else { const nm = (x.prep && x.prep.nm) || x.file.name, ext = (/\.([a-z0-9]{1,5})$/i.exec(nm) || [])[1] || '?'; face = h('span', { class: 'att-doc' }, h('b', {}, ext.toLowerCase()), h('small', {}, nm)); }
        return h('div', { class: 'att-tile' + (x.err ? ' err' : '') }, face, rm, x.prep && x.prep.kd === 'video' && x.prep.d ? h('span', { class: 'dur' }, fmtDur(x.prep.d)) : null);
      }));
      notes.replaceChildren(...items.map(x => {
        const lvl = x.err ? 'err' : x.prep.level, mark = lvl === 'clean' ? '✓' : lvl === 'partial' ? '!' : '⚠';
        const nm = x.prep && x.prep.nm && x.prep.nm !== x.file.name ? `${x.file.name} → ${x.prep.nm}` : x.file.name;
        return h('li', { class: 'lv-' + lvl }, h('b', {}, mark), h('span', {}, h('i', {}, nm), ' — ', x.err ? 'не получилось очистить: ' + x.err + '. не отправим' : x.prep.note));
      }));
      const ok = items.filter(x => x.prep), size = ok.reduce((a, x) => a + x.prep.bytes.length, 0), risky = ok.some(x => x.prep.level === 'none');
      sum.textContent = ok.length ? `${ok.length === 1 ? '1 файл' : ok.length + (ok.length < 5 ? ' файла' : ' файлов')} · ${fmtSize(size)} · уйдёт ${eta(size, peers)}${peers > 1 ? ` (каждому из ${peers})` : ''}. ` + (risky ? 'в отмеченных ⚠ могут остаться скрытые данные.' : 'имя и метаданные — только те, что видны выше.') : '';
      send.textContent = risky ? 'отправить как есть' : ok.length > 1 ? `отправить ${ok.length}` : 'отправить';
      send.classList.toggle('danger', risky); send.classList.toggle('primary', !risky); send.disabled = !ok.length;
    };
    zip.onchange = async () => {
      zip.disabled = true; send.disabled = true;
      for (const x of images()) { try { x.prep = await prepareFile(x.file, zip.checked); x.err = undefined; } catch (e) { x.prep = undefined; x.err = (e && e.message) || 'не открылся'; } }
      zip.disabled = false; draw();
    };
    send.onclick = async () => {
      send.disabled = true;
      const caption = cap.value.trim(), q = replyTo ? { id: replyTo.id } : undefined;
      let first = true;
      for (const x of items.filter(y => y.prep)) {
        try {
          if (t.feed) await core.feeds.sendFile(openId, x.prep, first && caption ? caption : undefined, first ? q : undefined);
          else if (t.group) await core.sendGroupFile(openId, x.prep, first && caption ? caption : undefined, first ? q : undefined);
          else await core.sendFile(t.ch.peer, x.prep, first && caption ? caption : undefined, first ? q : undefined);
          first = false;
        } catch (e) { toast(e && e.name === 'StorageFull' ? 'память браузера заполнена: удали старые чаты.' : 'не вышло отправить: ' + ((e && e.message) || '')); break; }
      }
      if (replyTo) { replyTo = null; renderReply(); }
      close();
      const log = $('#convLog'); log.scrollTop = log.scrollHeight;
    };
    cancel.onclick = close;
    ourSheet = true;
    app.sheet(h('h3', {}, 'отправка'), grid, zipRow, notes, cap, sum, h('div', { class: 'stack' }, send, cancel));
    draw();
    if (matchMedia('(pointer:fine)').matches) setTimeout(() => cap.focus(), 60);
  }

  function wire() {
    $('#convBack').onclick = closeConv;
    $('#convMore').onclick = infoSheet;
    $('#convHead').onclick = e => { if (e.target.closest('button')) return; infoSheet(); };
    $('#convLog').addEventListener('scroll', toBottomBtn, { passive: true });
    const search = $('#chatSearch');
    if (search) {
      search.addEventListener('input', () => renderList());
      search.addEventListener('focus', () => { searchOn = true; renderList(true); });
      search.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== search) { searchOn = false; renderList(); } }, 200));
    }
    $('#toBottom').onclick = () => { const log = $('#convLog'); log.scrollTo({ top: log.scrollHeight, behavior: 'smooth' }); };
    const inp = $('#convMsg');
    const fit = () => { inp.style.height = 'auto'; inp.style.height = Math.min(inp.scrollHeight, 140) + 'px'; $('#conv').classList.toggle('typing', !!inp.value.trim()); };
    const send = () => { const v = inp.value; if (!v.trim()) return; fly = inp.closest('.field').getBoundingClientRect(); inp.value = ''; fit(); sendNow({ x: v }); RunaFx.buzz(8); inp.focus(); };
    $('#convSend').onclick = send;
    inp.addEventListener('input', fit);
    // enter отправляет на компьютере; на телефоне enter — перенос строки, отправка кнопкой
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer:fine)').matches) { e.preventDefault(); send(); } });
    $('#convStkBtn').onclick = () => {
      const p = $('#convStk'); p.hidden = !p.hidden; RunaFx.buzz(5);
      if (!p.hidden && !p.childElementCount) for (const s of PACK) {
        const b = h('button', { type: 'button', 'aria-label': 'отправить стикер: ' + s.label });
        if (window.RunaRig && RunaRig.has(s.id)) RunaRig.sticker(b, s.id, { noTap: true });
        else { const im = new Image(); im.src = './stickers/still/' + s.file; im.alt = ''; im.loading = 'lazy'; b.append(im); }
        b.onclick = () => { p.hidden = true; sendNow({ n: s.id }); RunaFx.buzz(10); };
        p.append(b);
      }
    };
    // высоты стеклянной шапки и поля ввода: переписка прокручивается под ними, отступы — по их настоящему размеру
    const conv0 = $('#conv'), head0 = $('#convHead'), comp0 = document.querySelector('.conv-compose');
    const sizes = () => { conv0.style.setProperty('--hh', head0.offsetHeight + 'px'); conv0.style.setProperty('--ch', comp0.offsetHeight + 'px'); };
    if (window.ResizeObserver) { const ro = new ResizeObserver(sizes); ro.observe(head0); ro.observe(comp0); } else addEventListener('resize', sizes);
    // ответ свайпом: пузырь тянется влево за пальцем с «резинкой», на пороге — щелчок, отпустил — ответ
    const log0 = $('#convLog'); let sw = null;
    log0.addEventListener('pointerdown', e => { const b = e.target.closest('.bub'); if (!b || !b._m || e.button) return; sw = { b, x: e.clientX, y: e.clientY, id: e.pointerId, on: false, hit: false }; });
    log0.addEventListener('pointermove', e => {
      if (!sw || e.pointerId !== sw.id) return;
      const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
      if (!sw.on) { if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return; if (dx < 0 && Math.abs(dx) > Math.abs(dy) * 1.3) { sw.on = true; sw.b.classList.add('swp'); sw.b.classList.remove('back'); try { log0.setPointerCapture(e.pointerId); } catch {} } else { sw = null; return; } }
      const d = Math.max(0, -dx), x = -88 * (1 - Math.exp(-d / 88)), p = Math.min(1, d / 70);
      sw.b.style.transform = `translateX(${x.toFixed(1)}px)`; sw.b.style.setProperty('--rp', p.toFixed(3));
      if (p >= 1 && !sw.hit) { sw.hit = true; RunaFx.buzz(10); } else if (p < 1) sw.hit = false;
    });
    const swEnd = () => { if (!sw) return; const s0 = sw; sw = null; if (!s0.on) return; s0.b.classList.remove('swp'); s0.b.classList.add('back'); s0.b.style.transform = ''; s0.b.style.setProperty('--rp', 0); if (s0.hit) startReply(s0.b._m, s0.b._t); };
    log0.addEventListener('pointerup', swEnd); log0.addEventListener('pointercancel', swEnd);
    $('#convAttach').onclick = attachMenu;
    for (const [id, photo] of [['#pickMedia', true], ['#pickCam', true], ['#pickFile', false]]) {
      const pick = $(id); pick.onchange = () => { const fs = [...pick.files]; pick.value = ''; if (fs.length) prepareSend(fs, photo); };
    }
    inp.addEventListener('paste', e => { const fs = [...((e.clipboardData && e.clipboardData.files) || [])]; if (fs.length) { e.preventDefault(); prepareSend(fs, true); } });
    const conv = $('#conv'), dz = $('#dropZone'), isFiles = e => [...((e.dataTransfer && e.dataTransfer.types) || [])].includes('Files');
    let dragN = 0;
    conv.addEventListener('dragenter', e => { if (!isFiles(e)) return; e.preventDefault(); dragN++; dz.hidden = !!((target(openId) || {}).feed && !target(openId).feed.canPost); });
    conv.addEventListener('dragover', e => { if (isFiles(e)) e.preventDefault(); });
    conv.addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; dz.hidden = true; } });
    conv.addEventListener('drop', e => { if (!isFiles(e)) return; e.preventDefault(); dragN = 0; dz.hidden = true; const fs = [...e.dataTransfer.files]; if (fs.length && openId) prepareSend(fs, true); });
    // файл, брошенный мимо разговора, браузер открыл бы вместо руны
    addEventListener('dragover', e => { if (isFiles(e)) e.preventDefault(); });
    addEventListener('drop', e => { if (isFiles(e)) e.preventDefault(); });
    document.addEventListener('visibilitychange', () => { if (openId && seeing() && !stopped) { core.markRead(openId); renderList(); } });
    addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && openId && !document.querySelector('.modal:not([hidden])')) { e.preventDefault(); if (!$('#convStk').hidden) { $('#convStk').hidden = true; return; } if (replyTo) { replyTo = null; renderReply(); } else closeConv(); } });
  }

  wire();
  core.load();
  renderList();
  startLoop();
  return {
    stop: () => { stopped = true; core.halt(); cancel(beatTimer); if (timer && timer !== 1) cancel(timer); timer = 1; dropUrls(); try { if (ticker) ticker.terminate(); } catch {} },
    dropUrls,
    code: () => core.myCode(), enabled: () => core.state.enabled, wipeRemote: () => core.wipeRemote(), ownsPublic: () => core.ownsPublic(), reloadList: renderList,
    // «стереть всё» у собеседников: только ведущая вкладка — у остальных рэтчет мог устареть, а два пакета на одном ключе нельзя
    isLeader: () => leader, wipeEverywhere: ms => leader && core.state.enabled ? core.wipeEverywhere(ms) : Promise.resolve(null),
    invite, codeModal, codeFromLink, openPeer, renderPriv, foldersSheet, folderCount: () => core.ui().fold.length, knockSheet, createSheet, joinSheet, channelLink, setName: n => core.setName(n), name: () => core.state.name || '',
    tag: () => core.state.tag ? { t: core.state.tag.t, days: core.state.tag.days, exp: core.state.tag.exp, pin: core.tagPin() } : null, setTag: (t, d) => core.setTag(t, d), dropTag: () => core.dropTag(),
    about: () => core.state.about || '', setAbout: t => core.setAbout(t),
    avatar: () => core.state.ava || null, setAvatar: a => core.setAvatar(a), tickEl,
    hasChat: b => !!core.state.ch[b],
    days: () => core.state.days,
    // видит ли сервер, что ты пришёл через tor: ip узла tor он знает из открытого списка. null — не удалось узнать
    // при миксе почта не видит адреса, спрашиваем вход
    torStatus: async () => { if (app.lanes) return { tor: true, ru: false }; try { const r = await fetch((app.mix ? app.mix.url : mailboxUrl) + '/tor', { cache: 'no-store', credentials: 'omit' }); if (!r.ok) return {}; const j = await r.json(); return { tor: j.tor, ru: j.ru }; } catch { return {}; } },
    viaMix: () => !!app.mix, mixOn: () => !!app.mix, lanesOn: () => !!app.lanes,
  };
}
