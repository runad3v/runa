// runa: сервис-воркер-загрузчик. Он отдаёт странице ТОЛЬКО файлы из списка выпуска, подписанного ключом автора.
//
// Зачем. Код руны приходит с сервера. Кто управляет сервером (хостер, взломщик, тот, кто встал посередине с поддельным
// сертификатом), мог бы молча отдать изменённую страницу и украсть ключи. Теперь у каждого выпуска есть release.json:
// хэши всех файлов и подпись. Закрытый ключ подписи лежит только на компьютере автора, на сервере его нет. Здесь —
// открытый ключ. Файл, которого нет в списке или который не сошёлся по хэшу, странице не отдаётся никогда.
//
// Этот файл от выпуска к выпуску НЕ меняется (номер версии и список файлов живут в release.json). Если браузер вдруг
// находит на сервере другой sw.js, а подписанный выпуск нового загрузчика не объявлял, открытая руна поднимает тревогу
// (js/loader.js): это подмена. Честные границы (первый заход, .onion без сервис-воркера) — verification/THREAT_MODEL.md.
// Подпись двойная: ECDSA P-256 (проверяет WebCrypto) и постквантовая ML-DSA-65, FIPS 204 (проверяет sw-pq.js из сборки).
// Выпуск принимается, только если сошлись обе: подделать его не выйдет и с квантовым компьютером. sw-pq.js — часть
// загрузчика: его смена без подписанного выпуска поднимает ту же тревогу, что и смена sw.js.
// Собрать и подписать выпуск: python runa/relay/server/release.py sign runa/miniapp
const PUB = 'BIfHc1EKTYK8knzdhO9jaWduT1WMG1ffHHmnUHCi5aMMe2Yb4EqTY0rLCXhhhBmJEdRK28eK6cknopdQUBbtkOM=';   // ECDSA P-256, открытый ключ выпусков
const PQPUB = 'edM9d8NLluJkHDxV7KnhHviYQWm1p02RAOGDhQAdNcSkb2eBJH/rg0Rr/nai1ao0M8Sep6R8JIW3DJStYYSqGyc4gn6y18tQpW1z5g3KgaqP6PKPLb8BdbswjuVhe2U3mQQQpv/RlxRuvmlSNqvgCNBAKBB4KJjW2v008PM+nEXeN/lYlOtbDh8lWkc57dJLXXOcWibjPo3PuCmuLXk0H/Z1m6zpGWTNIvnNYvMZ1pmvI5FCSPaGucOpCY20wtDd5WfRYmQVqj4/u59UO0yrnUkZjTDZt0U2XIIQ7Qzg1Yr4OIrL3pNWlm36Xuq8/0j4IXM962fGcCyULhMvMi0ZuN79x8DtfJIZVff8GngZgbrG2q8TC+ggXyporAZhdLcj2LHQ9EAxyDuqo7XlCwgeadnMcXYNdRY0DJfOZo88zlgG2n0tzSzrI3HzJwcablDVq6PAqC/HcosZ8buzuCXcWkvjZF1QFn/euSYgetdIlhUS7mnQ5gLJ7iD1D2LW5cH6Pe7Zy7nM8X+b7ZcLbry0DCPWJEdccj2TgrRQgQcwxsQUPUMuzhzeSS3r8Oj53vqalMMlb9Kz4DJL37ITWJ5KuItgsk+iV1JDx8WWbG7LP0KLUPWed4x0ypxUmLqPwV4gL2Uiiz9qtUOQmBHSKEnU1kqxao1aMmOyGexKEEHyoO9pw3/r3OlBN/hyESoc1+al8XWUpCcOr2nMF4TjhI7i9RXaPtYi01B+84zaboTrBMtAh5PMcx1JzhknKv8qAmq1jLY0Q/07dRfvj4oAeh0J/Y8YqRPUV8zewFqugqfRA8miQ7X0lJjVF2y2QxfFyIGOKjfgO4PSdV5SQXADC89Y3ii9VDtYkF47/PQR8VygLn3XwByWE79RurNimvjtNhic+MS0HscmzdDMPMNE9CnMtNJ8uGriJXGvXh3RRPXrFcmVp+28UsWfgdkNd4GJ/5d1umYK3IX3Bp5I6pw3HW4MT8PfRIcVnGW96vULr7Nb1m8hS9dCYDGvUoFX3/lVO+58PVuFvyN4n3vV5yARF7lUux2yyxvZPvMDaapxBTwA0Y75t17xso315azPxPHIwZcpEnTWmRptHR2oxOwQ1lS/rGt4x/obzb24t3bRho7EAQNg20JLI+qgnqER3Pm8+R/w0gkp4+2c3FpezgZ/q/f+Uug/+pp6VVD8Vw85g9u4iEM6nCNmS0Oejpq6PcL6Yd+r2DPRb8+XZro0E1zCvoUaj+xe7NaXUExi8gEh/HC39pAS5O2eTaHonBDwBn/uv4+uHL1Q868bcn8sXb9YY05oixvXa/sN+TpLqq4awe8lifPJXElBwVvPSl9Dde4PXzPMAXhRY8XNmkKhietg21jqd5JucBE7oGkYgI4HDub7rTdaJ9N5/9yM0FepzNaYE7XKg3nVTv19zCf5zA2RI+19EdqOK2Dgi+oj0wIrUC5z+2iiwcol7ipJ6vnzq2rXVusWu6c6SOmr7WTVpkM3MqnF0IdYWxsDQOoGXaHLIuat6amviDiINhLvh5/mqt9x7ZXf2/aBOhDCNH7UWe5mnTWMOrNB9l7JV0xemNJ7ki7sxB/GesNi6GCyu0YTwr1WN1mjL88l/UClLbMGDC4y9t5+9Y/X8AG2oLoYnhdMktT/w2s2zltU5IN1rXGNLzL2RY7WIPrta3YMt4w4KoOzoepMZXaGmulVS7hA9o4U0rDPCRZFSJnMSqj7PvoCZlm8jxriubr+S0mDXQW/doihZW/Gdw5sH57764K5Z+2PhhEi0rM1KHY+LLjJSW/OhJtmtgtmXG6np2bWh3kJukIHHxK96fXZa2zNEF3nX8ZP/xsghjFIOFXPqV4aYYs0Wch9aP3F9TDdeehC6Fs+xNuo0vJHUerdmhMD31FF86RyAvOwDBjbN+9qQZKxER0ae9gMTWBtQr4QmURLLahn4TzfuPhgKo70zUv5P5oA+CV4Ho3or4M0/EeI5IA+dFxXXhcxBrv6FQ62YmkmoUDuo41704Z1tuky9sbR+NQh8Uu1EyOjX+WxTG88bTwit/bfwq1oSQ/gAm7X6rl/AKQyCsSIAF4oX+vg9o+fNzpjnbAUJVVozGzOtRY7/Toin6GJ94pGs/0jvDZc184R+UJXlx4zkJqaGdhRw73U6U2xRABnfWanh0pJRNireMkv/O4nA8Q3l2teKFh52n5+pySssxAkok+NvYA24GsQ9cSfTy30WVap/mmBGEKtRO4kR3ZBgFl2hiNvU094tzNDop7NnzeV8QL5pAu5XbX0D+TPMt+IuSlBr3PEh0rwpXeeCPXH4TdbIaewOdWUv6IwQLhWppV4iyzBMbGl5uiPchBhU7Abg6a6+ZkQ0uVdkjSypO7bYNNuGxYPNAedrIdInOhirRJhF1vT1vUaw99tlQHWIb2IsPFiUBCDrbvjSzAx2jpDzJHuOdOPbRamcq72/nSV0sYn2sTZW7qLUssomPctjeurkb04kT1w7s07w18AVkkyRTqcNy3/uhxrAoJJMI4aLAsyt4IrbqZeoC1vq1fzVMXG0nhCZIxTmUHjxa2WxK2eF5YUaW8lcSSCF18omvW/BO678MXhcCjyr7wFwkLyn/oITd9MaLc=';   // ML-DSA-65, открытый ключ выпусков: вписывает release.py при первой подписи
importScripts('./sw-pq.js');

const BASE = new URL('./', self.location).pathname;   // сайт может лежать не в корне домена
const META = 'runa-meta';                             // здесь лежат подписанные списки: действующий, прошлый, ждущий
const K_CUR = './__current', K_PREV = './__prev', K_PEND = './__pending', K_PINS = './__pins', K_LOADER = './__loader', K_NEXT = './__loader-next';
const CHECK_MS = 5 * 60e3;                            // не чаще раза в 5 минут спрашиваем сервер о новом выпуске
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json',
  webmanifest: 'application/manifest+json', svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', ico: 'image/x-icon', woff2: 'font/woff2' };
// Живые ответы сервера не кэшируются и не проверяются: пароль ретранслятора (/cred), почта (/q/), ретранслятор (/r/)
const live = p => p.endsWith('/cred') || p.includes('/q/') || p.includes('/r/');

const te = new TextEncoder();
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = buf => [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha256 = async buf => hex(await crypto.subtle.digest('SHA-256', buf));
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const cname = rel => 'runa-r' + rel.v + '-' + rel.fp;

// ---------- подпись ----------
let pubKey = null;
async function signedBy(x, m) {
  if (!x || typeof x.s !== 'string' || typeof x.q !== 'string' || !PQPUB) return false;
  pubKey = pubKey || await crypto.subtle.importKey('raw', unb64(PUB), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  try { if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pubKey, unb64(x.s), te.encode(m))) return false; } catch { return false; }
  try { return !!self.RunaPQ.verify(unb64(PQPUB), te.encode(m), unb64(x.q)); } catch { return false; }
}
// Подписи сверху или в поле n (переходный выпуск при смене ключей): годится любая пара, но обе проверяются ключами этого загрузчика
async function verify(text) {
  let rel; try { rel = JSON.parse(text); } catch { throw new Error('release: не json'); }
  if (!rel || typeof rel.m !== 'string' || typeof rel.s !== 'string') throw new Error('release: формат');
  if (!await signedBy(rel, rel.m) && !await signedBy(rel.n, rel.m)) throw new Error('release: подпись');
  const m = JSON.parse(rel.m);
  if (!m || !Number.isInteger(m.v) || typeof m.sw !== 'string' || !m.files || typeof m.files !== 'object' || !own(m.files, 'index.html')) throw new Error('release: состав');
  const mh = await sha256(te.encode(rel.m)), j = typeof m.j === 'string' && /^(https:\/\/[^/]+|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?)\//.test(m.j) ? m.j : '';
  return { v: m.v, sw: m.sw, files: m.files, h: m.h && typeof m.h === 'object' ? m.h : {}, raw: text, fp: mh.slice(0, 16), mh, j };
}
// Журнал выпусков лежит на втором сервере (вход). Обновление ставится, только если оно там записано: тайный выпуск
// «для одного» пришлось бы показать всем. Адрес журнала берётся из уже установленного выпуска, а не из нового.
async function journal(url) {
  const r = await fetch(new Request(url, { cache: 'no-store', credentials: 'omit' }));
  if (!r.ok) throw new Error('journal ' + r.status);
  const seen = new Map();
  for (const line of (await r.text()).split('\n')) {
    const [v, h] = line.trim().split(/\s+/);
    if (!/^\d+$/.test(v || '') || !/^[0-9a-f]{64}$/.test(h || '')) continue;
    if (seen.has(v) && seen.get(v) !== h) throw new Error('release: журнал раздвоен');
    seen.set(v, h);
  }
  return seen;
}
async function listed(cur, rel) {
  if (!cur || !cur.j) return;
  if ((await journal(cur.j)).get(String(rel.v)) !== rel.mh) throw new Error('release: нет в журнале');
}
// Первая установка: сравнивать не с чем, и сервер мог бы выдать старый, честно подписанный выпуск с уже закрытой дырой. Журнал
// (он на другом сервере) показывает, какой выпуск последний. Отставать можно на один: выкладка идёт не мгновенно. Журнал не
// ответил — ставим, что есть: иначе его сбой не пускал бы в руну новых людей.
async function fresh(rel) {
  if (!rel.j) return;
  let seen; try { seen = await journal(rel.j); } catch (e) { if (String(e && e.message).startsWith('release:')) throw e; return; }
  if (Math.max(0, ...[...seen.keys()].map(Number)) > rel.v + 1) throw new Error('release: сервер отдаёт старый выпуск');
}

// ---------- что установлено ----------
const metaGet = async k => { const r = await (await caches.open(META)).match(k); return r ? r.text() : null; };
const metaPut = async (k, text) => { await (await caches.open(META)).put(k, new Response(text)); };
const metaDel = async k => { await (await caches.open(META)).delete(k); };
let stateP = null;
const load = () => stateP || (stateP = (async () => {
  const rd = async k => { const t = await metaGet(k); if (!t) return null; try { return await verify(t); } catch { return null; } };
  const st = { cur: await rd(K_CUR), prev: await rd(K_PREV), pend: await rd(K_PEND), pins: {} };
  try { st.pins = JSON.parse(await metaGet(K_PINS) || '{}') || {}; } catch { st.pins = {}; }
  return st;
})());

// ---------- файлы выпуска: каждый проверен по хэшу из подписанного списка ----------
function respond(rel, key, buf) {
  const h = new Headers(rel.h);                         // заголовки безопасности (CSP и др.) — тоже из подписанного списка, не от сервера
  h.set('Content-Type', TYPES[key.slice(key.lastIndexOf('.') + 1).toLowerCase()] || 'application/octet-stream');
  h.set('X-Content-Type-Options', 'nosniff');
  return new Response(buf, { status: 200, headers: h });
}
async function fetchVerified(rel, key) {
  const r = await fetch(new Request(BASE + key, { cache: 'no-store', credentials: 'omit' }));   // мимо HTTP-кэша браузера и без права ответа что-то стереть (Clear-Site-Data)
  if (!r.ok) throw new Error(key + ' ' + r.status);
  const buf = await r.arrayBuffer();
  if (await sha256(buf) !== rel.files[key]) throw new Error(key + ': не сошёлся с подписанным списком');
  return respond(rel, key, buf);
}
// Скачать выпуск целиком в свой кэш. Не изменившиеся файлы берём из уже проверенных выпусков. Любой сбой — выпуск не принят.
async function stage(rel, olds) {
  const c = await caches.open(cname(rel)), todo = Object.keys(rel.files);
  let i = 0;
  const worker = async () => {
    while (i < todo.length) {
      const key = todo[i++], want = rel.files[key];
      if (await c.match(key)) continue;
      let r = null;
      for (const o of olds) if (o && own(o.files, key) && o.files[key] === want) { r = await (await caches.open(cname(o))).match(key); if (r) break; }
      await c.put(key, r || await fetchVerified(rel, key));
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}
async function fetchRelease() {
  const r = await fetch(new Request(BASE + 'release.json', { cache: 'no-store', credentials: 'omit' }));
  if (!r.ok) throw new Error('release.json ' + r.status);
  return r.text();
}
// первая установка (или кэш пропал): берём выпуск с сервера, проверяем подпись и каждый файл
async function bootstrap(st) {
  const rel = await verify(await fetchRelease());
  await fresh(rel);
  await stage(rel, [st.prev, st.pend]);
  await metaPut(K_CUR, rel.raw); st.cur = rel;
  return rel;
}
// Убрать лишнее: старые выпуски, кэши прежнего сервис-воркера (runa-vNN), метки закрытых вкладок
async function gc() {
  const st = await load();
  const alive = new Set((await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).map(c => c.id));
  for (const id of Object.keys(st.pins)) if (!alive.has(id)) delete st.pins[id];
  await metaPut(K_PINS, JSON.stringify(st.pins));
  if (st.prev && !Object.values(st.pins).includes(st.prev.fp)) { st.prev = null; await metaDel(K_PREV); }
  const keep = new Set([META, ...[st.cur, st.prev, st.pend].filter(Boolean).map(cname)]);
  for (const k of await caches.keys()) if (!keep.has(k)) await caches.delete(k);
}

self.addEventListener('install', e => e.waitUntil((async () => {
  const st = await load(), rel = await verify(await fetchRelease());   // подпись не сошлась — установка отменяется
  if (st.cur && rel.v < st.cur.v) throw new Error('release: версия меньше установленной');
  if (st.cur && rel.v > st.cur.v) await listed(st.cur, rel);
  if (!st.cur) { await fresh(rel); await stage(rel, [st.prev, st.pend]); await metaPut(K_CUR, rel.raw); st.cur = rel; }
  else if (rel.raw !== st.cur.raw && rel.v > st.cur.v) { await stage(rel, [st.cur, st.pend, st.prev]); await metaPut(K_PEND, rel.raw); st.pend = rel; }
  await metaPut(K_NEXT, JSON.stringify({ sw: rel.sw }));               // каким загрузчиком я себя считаю: вступит в силу при активации
  // Работающую руну не перехватываем: новый загрузчик ждёт, пока закроют все вкладки. Так прежний успевает ответить
  // странице, законна ли замена (см. loaderCheck). Только при самой первой установке начинаем сразу.
  if (!self.registration.active) await self.skipWaiting();
})()));

self.addEventListener('activate', e => e.waitUntil((async () => {
  const next = await metaGet(K_NEXT);
  if (next) { await metaPut(K_LOADER, next); await metaDel(K_NEXT); }
  await gc();
  await self.clients.claim();
})()));

// ---------- новый выпуск: скачивается в фоне, включается при следующем открытии руны ----------
let lastCheck = 0, checking = null;
function checkUpdate(force) {
  if (checking) return checking;
  if (!force && Date.now() - lastCheck < CHECK_MS) return Promise.resolve(null);
  lastCheck = Date.now();
  checking = (async () => {
    const st = await load(), text = await fetchRelease();
    if (st.cur && text === st.cur.raw) return null;
    if (st.pend && text === st.pend.raw) return st.pend.v;
    const rel = await verify(text);
    if (st.cur && rel.v <= st.cur.v) return null;        // прошлый выпуск обратно не принимаем
    if (st.pend && rel.v <= st.pend.v) return st.pend.v;
    await listed(st.cur, rel);
    await stage(rel, [st.cur, st.pend, st.prev]);
    await metaPut(K_PEND, rel.raw); st.pend = rel;
    for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ t: 'runa-update', v: rel.v });
    return rel.v;
  })().finally(() => { checking = null; });
  return checking;
}
async function promote(st) {                            // ждущий выпуск становится действующим: только в момент открытия страницы
  const p = st.pend;
  st.prev = st.cur; st.cur = p; st.pend = null;
  await metaPut(K_PREV, st.prev.raw); await metaPut(K_CUR, p.raw); await metaDel(K_PEND);
  gc().catch(() => {});
  return p;
}

// Страница целиком живёт на том выпуске, с которым открылась: вкладке, открытой до обновления, новые скрипты не подмешиваются.
async function serve(e, req, path) {
  const st = await load(), nav = req.mode === 'navigate';
  if (!st.cur) { try { await bootstrap(st); } catch { return new Response('руна не смогла проверить подпись выпуска. проверь интернет и открой её снова.', { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }); } }
  let rel = st.cur;
  if (nav) {
    if (st.pend) rel = await promote(st);
    if (e.resultingClientId) { st.pins[e.resultingClientId] = rel.fp; metaPut(K_PINS, JSON.stringify(st.pins)).catch(() => {}); }
    e.waitUntil(checkUpdate(false).catch(() => {}));
  } else if (st.prev && st.pins[e.clientId] === st.prev.fp) rel = st.prev;
  const key = path || 'index.html';
  // незнакомый адрес: на главную переходим, а не отдаём её здесь — её относительные ссылки с чужой глубины вели бы в никуда
  if (!own(rel.files, key)) return nav ? Response.redirect(new URL(BASE, self.location).href, 302) : new Response('нет в выпуске', { status: 404 });
  const c = await caches.open(cname(rel)), hit = await c.match(key);
  if (hit) return hit;
  try { const r = await fetchVerified(rel, key); c.put(key, r.clone()).catch(() => {}); return r; }   // кэш почистил браузер: берём заново и проверяем
  catch { return new Response('файл на сервере не сошёлся с подписанным выпуском, или нет связи.', { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }); }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url; try { url = new URL(req.url); } catch { return; }
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;   // чужое не трогаем
  const path = url.pathname.slice(BASE.length);
  // Мимо проверки идут только запросы данных из кода страницы (fetch: у них пустой destination). Страница, фрейм, скрипт или воркер с
  // тех же адресов — нет: иначе по ссылке «/r/что-угодно» или «/release.json» сервер мог бы отдать свою страницу на адресе руны,
  // без подписи, и она прочла бы ключи из хранилища. Такой переход открывает подписанную главную.
  const data = req.mode !== 'navigate' && req.destination === '';
  if (data && (live(url.pathname) || path === 'release.json' || path === 'sw.js' || path === 'sw-pq.js')) return;   // список проверяет сам загрузчик, sw.js — браузер
  e.respondWith(serve(e, req, path));
});

// ---------- разговор со страницей ----------
// Браузер нашёл на сервере другой sw.js. Законно это, только если свежий подписанный выпуск объявляет другой загрузчик.
async function loaderCheck() {
  let mine = null; try { mine = JSON.parse(await metaGet(K_LOADER) || 'null'); } catch { mine = null; }
  for (let i = 0; i < 4; i++) {
    try { const rel = await verify(await fetchRelease()); return { ok: !mine || rel.sw !== mine.sw, v: rel.v }; }
    catch (err) { if (String(err && err.message).startsWith('release:')) return { ok: false, why: 'подпись выпуска не сошлась' }; }
    await new Promise(res => setTimeout(res, 2500));
  }
  return { ok: false, why: 'сервер не отдал подписанный выпуск' };
}
self.addEventListener('message', e => {
  const d = e.data || {}, port = e.ports && e.ports[0];
  if (!port || typeof d.t !== 'string') return;
  const reply = p => e.waitUntil(p.then(v => port.postMessage(v), () => port.postMessage(null)));
  const info = st => ({ loader: 1, v: st.cur ? st.cur.v : 0, fp: st.cur ? st.cur.fp : '', pending: st.pend ? st.pend.v : 0 });
  if (d.t === 'runa-info') reply(load().then(info));
  else if (d.t === 'runa-check') reply(checkUpdate(true).catch(() => null).then(load).then(info));
  else if (d.t === 'runa-loader-check') reply(loaderCheck());
});
