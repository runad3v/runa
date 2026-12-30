// runa: регистрация сервис-воркера-загрузчика (sw.js) и тревога, если сервер подменил сам загрузчик.
// Загрузчик отдаёт странице только файлы из подписанного выпуска, а сам от выпуска к выпуску не меняется. Если браузер
// нашёл на сервере другой sw.js, действующий загрузчик проверяет: объявлял ли подписанный выпуск новый загрузчик. Нет —
// значит, код подменили: руна останавливается и говорит об этом прямо. Скрипт общий для index.html и session.html.
(function () {
  if (!('serviceWorker' in navigator)) return;
  var sw = navigator.serviceWorker, me = document.currentScript;
  if (me && me.hasAttribute('data-guard') && !sw.controller) return;          // страница-описание: стережём, только если руна уже стоит
  // Спрашиваем всегда тот загрузчик, под которым страница открылась: подменённый мог бы уже перехватить её и ответить «всё хорошо»
  var first = sw.controller;
  function ask(msg, ms, worker) {
    return new Promise(function (res) {
      var c = worker || sw.controller; if (!c) return res(null);
      var ch = new MessageChannel(), t = setTimeout(function () { res(null); }, ms || 3000);
      ch.port1.onmessage = function (e) { clearTimeout(t); res(e.data); };
      try { c.postMessage(msg, [ch.port2]); } catch (e) { clearTimeout(t); res(null); }
    });
  }
  var api = window.RunaLoader = {
    info: function () { return ask({ t: 'runa-info' }, 4000); },            // {loader, v, fp, pending} или null, если загрузчика нет
    check: function () { return ask({ t: 'runa-check' }, 90000); },         // спросить сервер о новом выпуске прямо сейчас
    onupdate: null,                                                          // страница ставит сюда свою подсказку «есть новая версия»
    tampered: false, wiping: false,                                          // wiping: страница сама стирает всё («стереть всё») — это не подмена
  };
  function el(tag, style, text) { var e = document.createElement(tag); if (style) e.setAttribute('style', style); if (text) e.textContent = text; return e; }
  function wipeHere() {                                                      // всё с этого устройства: ключи, переписка, файлы, кэш приложения
    if (window.RunaMask) window.RunaMask.clear(); else try { localStorage.clear(); sessionStorage.clear(); } catch (e) {}   // маскировка остаётся
    try { indexedDB.deleteDatabase('runa-files'); } catch (e) {}
    var jobs = [];
    try { jobs.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); })); } catch (e) {}
    try { jobs.push(sw.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); })); } catch (e) {}
    return Promise.all(jobs).catch(function () {});
  }
  function alarm(why) {
    if (api.tampered) return; api.tampered = true;
    try { localStorage.setItem('runa_tamper_v1', String(Date.now())); } catch (e) {}
    try { document.dispatchEvent(new CustomEvent('runa-tamper')); } catch (e) {}   // страница убирает ключ из памяти и останавливает чаты
    window.onbeforeunload = function (e) { e.preventDefault(); e.returnValue = ''; return ''; };   // подменённый загрузчик не перезагрузит страницу молча
    var box = el('div', 'position:fixed;inset:0;z-index:2147483647;background:#1a0b0b;color:#fff;display:flex;align-items:center;justify-content:center;padding:24px;font:400 16px/1.5 system-ui,sans-serif;overflow:auto');
    box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-modal', 'true'); box.id = 'tamperBox';
    var card = el('div', 'max-width:440px');
    card.appendChild(el('h1', 'font-size:22px;margin:0 0 12px;color:#ff8a80', 'код руны на сервере подменили'));
    card.appendChild(el('p', 'margin:0 0 10px', 'сервер прислал другой загрузчик приложения, а подписанного автором выпуска с новым загрузчиком нет. при обычном обновлении так не бывает.'));
    card.appendChild(el('p', 'margin:0 0 10px', 'руна остановлена, ключ из памяти убран. не вводи пароль и не открывай руну с этого адреса, пока автор не подтвердит, что всё в порядке.'));
    card.appendChild(el('p', 'margin:0 0 18px;opacity:.75;font-size:14px', 'причина: ' + (why || 'загрузчик изменён без подписи') + '. если страница попросит «покинуть сайт» — не соглашайся, просто закрой вкладку.'));
    var b = el('button', 'display:block;width:100%;padding:14px;border:0;border-radius:12px;background:#ff5a4d;color:#1a0b0b;font:600 16px system-ui,sans-serif;cursor:pointer', 'стереть всё с этого устройства');
    b.type = 'button'; b.id = 'tamperWipe';
    b.onclick = function () { b.disabled = true; b.textContent = 'стираю…'; wipeHere().then(function () { b.textContent = 'стёрто. закрой вкладку.'; }); };
    card.appendChild(b); box.appendChild(card);
    (document.body || document.documentElement).appendChild(box);
    try { b.focus(); } catch (e) {}
  }
  api._alarm = alarm;                                                        // для проверки вида тревоги в тестах
  addEventListener('load', function () {
    sw.register('./sw.js').then(function (reg) {
      // прежний сервис-воркер (до v26) проверять не умеет: тогда не тревожим, новый загрузчик просто встанет на его место
      var armed = first ? ask({ t: 'runa-info' }, 2500, first).then(function (i) { return !!(i && i.loader); }) : Promise.resolve(false);
      var cleared = false;                                                   // замену загрузчика подтвердил подписанный выпуск
      function fresh(next) {
        if (!first || !next || next === first) return;                       // самая первая установка
        armed.then(function (on) {
          if (!on) return;
          ask({ t: 'runa-loader-check' }, 20000, first).then(function (r) { if (r && r.ok) cleared = true; else alarm(r && r.why); });
        });
      }
      reg.addEventListener('updatefound', function () { fresh(reg.installing); });
      fresh(reg.installing || reg.waiting);                                  // чужой загрузчик мог найтись раньше, чем мы подписались
      // Законный новый загрузчик ждёт, пока руну закроют, и открытую страницу не перехватывает. Перехватил — значит, чужой
      sw.addEventListener('controllerchange', function () {
        armed.then(function (on) { if (on && !cleared && !api.wiping) alarm('страницу перехватил другой загрузчик'); });
      });
    }).catch(function () {});
    sw.addEventListener('message', function (e) { var d = e.data || {}; if (d.t === 'runa-update' && typeof api.onupdate === 'function') api.onupdate(d); });
  });
})();
