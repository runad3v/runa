// runa: маскировка. На экране «домой», в списке приложений и на вкладке руна может называться и выглядеть как обычное
// приложение («заметки», «погода»), а экран пароля становится безымянным. Это защита от беглого осмотра телефона:
// кто откроет руну без пароля или изучит хранилище браузера, всё равно увидит, что это.
//
// Подключается в <head> обычным скриптом, после тегов значков и манифеста: меняет их до того, как браузер ими воспользуется.
// Выбор лежит в localStorage (runa_mask_v1) и переживает «стереть всё». Имя и значок установленного приложения система
// запоминает в момент установки, поэтому в манифесте каждой маски свой адрес запуска (?m=имя): установленная копия
// включает маску сама, даже если её хранилище пустое (на iPhone у установленной копии оно отдельное).
(function () {
  var MASKS = { notes: 'заметки', weather: 'погода' }, KEY = 'runa_mask_v1', id = null;
  try {
    var q = /[?&]m=([a-z]+)(?:&|$)/.exec(location.search);
    if (q && q[1] === 'runa') localStorage.removeItem(KEY);                 // ?m=runa — снять маскировку
    else if (q && MASKS[q[1]]) { id = q[1]; localStorage.setItem(KEY, id); }
    else id = localStorage.getItem(KEY);
    if (q && history.replaceState) history.replaceState(null, '', location.pathname + location.hash);   // адрес остаётся чистым
  } catch (e) {}
  if (!id || !MASKS[id]) id = null;
  window.RunaMask = {
    id: id, name: id ? MASKS[id] : 'runa', all: MASKS,
    // сменить маску: страница откроется заново уже под новым именем
    set: function (next) { location.replace(location.pathname + '?m=' + (next && MASKS[next] ? next : 'runa')); },
    // стереть хранилище, но не выбор маски: после «стереть всё» руна не должна вдруг назваться своим именем
    clear: function () {
      var keep = null;
      try { keep = localStorage.getItem(KEY); } catch (e) {}
      try { localStorage.clear(); sessionStorage.clear(); } catch (e) {}
      try { if (keep) localStorage.setItem(KEY, keep); } catch (e) {}
    }
  };
  if (!id) return;
  var d = document, set = function (sel, attr, v) { var el = d.querySelector(sel); if (el) el.setAttribute(attr, v); };
  d.documentElement.setAttribute('data-mask', id);
  d.title = MASKS[id];
  set('link[rel="manifest"]', 'href', './manifest-' + id + '.webmanifest');
  set('link[rel="icon"][type="image/svg+xml"]', 'href', './icons/' + id + '.svg');
  set('link[rel="icon"][sizes="32x32"]', 'href', './icons/' + id + '-32.png');
  set('link[rel="apple-touch-icon"]', 'href', './icons/' + id + '-touch.png');
  set('meta[name="apple-mobile-web-app-title"]', 'content', MASKS[id]);
  set('meta[name="description"]', 'content', MASKS[id]);
})();
