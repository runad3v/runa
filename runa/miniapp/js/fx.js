// Движение и отклик: пружины, капля на вкладках, отклик нажатия, вибрация, перетекающий фон чата, линза стекла.
// Ничего не знает о переписке и ключах. Общий для index.html и session.html: window.RunaFx.
(function () {
  var root = document.documentElement;
  var reduce = function () { return root.hasAttribute('data-calm') || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); };
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };

  function Spring(v, k, c) { this.v = v || 0; this.t = this.v; this.vel = 0; this.k = k || 170; this.c = c || 18; }
  Spring.prototype.step = function (dt) {
    var n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
    for (var i = 0; i < n; i++) { this.vel += (-this.k * (this.v - this.t) - this.c * this.vel) * h; this.v += this.vel * h; }
    return this.v;
  };
  Spring.prototype.rest = function () { return Math.abs(this.v - this.t) < .003 && Math.abs(this.vel) < .03; };
  Spring.prototype.set = function (v) { this.v = this.t = v; this.vel = 0; };

  var tasks = [], raf = 0, last = 0;
  function frame(now) {
    var dt = Math.min(.05, (now - last) / 1000 || .016), t = now / 1000; last = now;
    tasks = tasks.filter(function (f) { return f(dt, t) !== false; });
    raf = tasks.length ? requestAnimationFrame(frame) : 0;
  }
  function run(f) { if (tasks.indexOf(f) < 0) tasks.push(f); if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }

  // кривая перехода из настоящей пружины: CSS linear() с точками раз в кадр
  function ease(k, c) {
    var x = 0, v = 0, t = 0, pts = [0], h = 1 / 480;
    while (t < 2.5) {
      for (var i = 0; i < 8; i++) { v += (-k * (x - 1) - c * v) * h; x += v * h; t += h; }
      pts.push(+x.toFixed(4));
      if (t > .15 && Math.abs(x - 1) < .002 && Math.abs(v) < .03) break;
    }
    pts[pts.length - 1] = 1;
    return { e: 'linear(' + pts.join(',') + ')', d: Math.round(t * 1000) };
  }
  var lin = window.CSS && CSS.supports && CSS.supports('transition-timing-function', 'linear(0, 1)');
  var SP = lin ? ease(230, 19) : { e: 'cubic-bezier(.34,1.45,.5,1)', d: 480 };
  var SOFT = lin ? ease(260, 30) : { e: 'cubic-bezier(.2,.9,.25,1)', d: 400 };
  root.style.setProperty('--spr', SP.e); root.style.setProperty('--sprd', SP.d + 'ms');
  root.style.setProperty('--sps', SOFT.e); root.style.setProperty('--spsd', SOFT.d + 'ms');

  // вибрация: Android — vibrate; iPhone её не даёт, но щёлкает при переключении системного переключателя (Safari 18+).
  // Трюк не трогаем, пока набирают текст: фокус не должен уйти с поля.
  var hap = null;
  function buzz(ms) {
    if (reduce()) return;
    if (navigator.vibrate) { try { navigator.vibrate(ms || 8); } catch (e) {} return; }
    var a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    if (!hap) {
      hap = document.createElement('label'); hap.setAttribute('aria-hidden', 'true');
      hap.style.cssText = 'position:fixed;left:-200px;top:0;opacity:0;pointer-events:none';
      var i = document.createElement('input'); i.type = 'checkbox'; i.setAttribute('switch', ''); i.tabIndex = -1; hap.append(i); document.body.append(hap);
    }
    try { hap.click(); } catch (e) {}
    if (a && a !== document.activeElement && a.focus) a.focus({ preventScroll: true });
  }

  // отклик нажатия: кнопка проседает и пружинит обратно, под пальцем вспыхивает свет
  var PRESS = '.btn,.ibtn,.rowi,.chat-row,.tab,.chip,.swatch,.seg button,.chips button,[data-press]', pressed = null;
  function unpress() { if (pressed) { pressed.classList.remove('dn'); pressed = null; } }
  document.addEventListener('pointerdown', function (e) {
    var b = e.target.closest && e.target.closest(PRESS); if (!b || b.disabled) return;
    var r = b.getBoundingClientRect();
    b.style.setProperty('--px', (e.clientX - r.left) + 'px'); b.style.setProperty('--py', (e.clientY - r.top) + 'px');
    b.classList.add('dn'); pressed = b;
  }, { passive: true });
  ['pointerup', 'pointercancel', 'dragstart'].forEach(function (ev) { addEventListener(ev, unpress, { passive: true }); });
  addEventListener('scroll', unpress, { passive: true, capture: true });

  // Капля: выделение в ряду кнопок ездит на пружине и тянется по скорости; по ряду можно вести пальцем.
  // box — контейнер, btns — кнопки, drop — сама капля. vertical() — ряд сейчас вертикальный (панель вкладок на компьютере).
  function Liquid(box, opts) {
    opts = opts || {};
    var drop = opts.drop || box.querySelector('.drop'), btns = function () { return opts.items ? opts.items() : [].slice.call(box.querySelectorAll('button')); };
    var L = { i: 0, x: new Spring(0, 230, 22), w: new Spring(0, 230, 22), dr: false, act: false, skip: false };
    var vert = function () { return !!(opts.vertical && opts.vertical()); };
    var cache = null;
    function geo(i) {
      if (!cache) { var v = vert(); cache = btns().map(function (b) { return v ? [b.offsetTop, b.offsetHeight] : [b.offsetLeft, b.offsetWidth]; }); }
      return cache[i] || [0, 0];
    }
    if (window.ResizeObserver) new ResizeObserver(function () { cache = null; if (!L.act) L.go(L.i, true); }).observe(box);
    function paint() {
      var v = vert(), x = L.x.v, w = L.w.v, s = reduce() ? 0 : Math.min(Math.abs(L.x.vel) / 1500, .5), g = L.dr ? .1 : 0, a = 1 + s * .5 + g, b = 1 - s * .22 + g * .8;
      drop.style.width = v ? '' : w.toFixed(1) + 'px'; drop.style.height = v ? w.toFixed(1) + 'px' : '';
      drop.style.transform = v ? 'translateY(' + x.toFixed(2) + 'px) scale(' + b.toFixed(3) + ',' + a.toFixed(3) + ')' : 'translateX(' + x.toFixed(2) + 'px) scale(' + a.toFixed(3) + ',' + b.toFixed(3) + ')';
    }
    function tick(dt) {
      L.x.step(dt); L.w.step(dt); paint();
      if (!L.dr && L.x.rest() && L.w.rest()) { L.x.set(L.x.t); L.w.set(L.w.t); paint(); L.act = false; return false; }
    }
    function wake() { if (reduce()) { L.x.set(L.x.t); L.w.set(L.w.t); paint(); return; } if (!L.act) { L.act = true; run(tick); } }
    L.go = function (i, inst) {
      L.i = i; var g = geo(i); L.x.t = g[0]; L.w.t = g[1];
      if (inst || !drop.style.transform) { L.x.set(g[0]); L.w.set(g[1]); paint(); return; }
      wake();
    };
    L.relayout = function () { cache = null; L.go(L.i, true); };
    function near() {
      var c = L.x.t + L.w.v / 2, bi = 0, bd = 1e9;
      btns().forEach(function (b, i) { var m = vert() ? b.offsetTop + b.offsetHeight / 2 : b.offsetLeft + b.offsetWidth / 2, d = Math.abs(m - c); if (d < bd) { bd = d; bi = i; } });
      return bi;
    }
    if (opts.drag) {
      var on = false, mv = false, sx = 0, hv = -1;
      box.addEventListener('pointerdown', function (e) { if (e.button) return; on = true; mv = false; sx = vert() ? e.clientY : e.clientX; hv = L.i; });
      box.addEventListener('pointermove', function (e) {
        if (!on) return;
        var p = vert() ? e.clientY : e.clientX;
        if (!mv) { if (Math.abs(p - sx) < 8) return; mv = true; L.dr = true; box.classList.add('drag'); try { box.setPointerCapture(e.pointerId); } catch (_) {} }
        var r = box.getBoundingClientRect(), list = btns(), i = near(), first = list[0], end = list[list.length - 1];
        L.w.t = vert() ? list[i].offsetHeight : list[i].offsetWidth;
        var lo = vert() ? first.offsetTop : first.offsetLeft, hi = vert() ? end.offsetTop + end.offsetHeight : end.offsetLeft + end.offsetWidth;
        L.x.t = clamp(p - (vert() ? r.top : r.left) - L.w.v / 2, lo, hi - L.w.v); wake();
        if (i !== hv) { hv = i; buzz(4); if (opts.onHover) opts.onHover(i); }
      });
      var end = function () {
        if (!on) return; on = false; if (!mv) return;
        L.dr = false; L.skip = true; box.classList.remove('drag');
        var i = near(), ch = i !== L.i; L.go(i); if (ch && opts.onPick) opts.onPick(i, true);
        setTimeout(function () { L.skip = false; }, 50);
      };
      box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
      box.addEventListener('click', function (e) { if (L.skip) { e.stopPropagation(); e.preventDefault(); } }, true);
    }
    return L;
  }

  // Перетекающий фон чата: четыре пятна цвета акцента на маленьком холсте, браузер растягивает его гладко.
  // Сообщение ушло или пришло — пятна переезжают на соседние места (как градиенты в telegram). Рисуется только видимый холст.
  var MP = [[.265, .582], [.176, .918], [.124, .169], [.475, .252], [.748, .418], [.824, .082], [.876, .831], [.525, .748]];
  var mesh = { cols: null, canv: [], lastT: 0 };
  function meshCols() {
    var a = window.RunaTheme ? RunaTheme.accent() : [.7, .15, 278], H = a[2], c = Math.max(a[1], .02), light = root.getAttribute('data-theme') === 'light';
    var set = light ? [[.92, .5, 0], [.86, .62, 30], [.9, .5, 62], [.84, .42, -25]] : [[.37, .6, 0], [.28, .66, 30], [.33, .5, 62], [.22, .42, -25]];
    return set.map(function (s) { return RunaTheme.rgb(s[0], Math.min(c * s[1], light ? .07 : .095), H + s[2]); });
  }
  // пятна медленно и плавно обходят точки по кругу: полный круг примерно за две минуты
  function meshPos(t) {
    var f = t * .065;
    return [0, 1, 2, 3].map(function (i) {
      var k = Math.floor(f), e = f - k, a = MP[(i * 2 + k) % 8], b = MP[(i * 2 + k + 1) % 8];
      e = e * e * (3 - 2 * e);
      return [a[0] + (b[0] - a[0]) * e + Math.sin(t * .23 + i * 1.7) * .05, a[1] + (b[1] - a[1]) * e + Math.cos(t * .19 + i * 2.3) * .05];
    });
  }
  function drawMesh(cv, t) {
    var W = cv.width, H = cv.height, x = cv.getContext('2d'); if (!x) return;
    var im = x.createImageData(W, H), d = im.data, P = meshPos(t), C = mesh.cols, o = 0;
    for (var j = 0; j < H; j++) {
      var v = j / H;
      for (var i = 0; i < W; i++) {
        var u = i / W, r = 0, g = 0, b = 0, s = 0;
        for (var k = 0; k < 4; k++) {
          var dx = u - P[k][0], dy = v - P[k][1], w = Math.max(0, .92 - Math.sqrt(dx * dx + dy * dy)); w *= w; w *= w;
          r += w * C[k][0]; g += w * C[k][1]; b += w * C[k][2]; s += w;
        }
        s = s || 1; d[o++] = r / s; d[o++] = g / s; d[o++] = b / s; d[o++] = 255;
      }
    }
    x.putImageData(im, 0, 0);
  }
  function visible(cv) { return cv.isConnected && cv.offsetParent !== null && root.getAttribute('data-wall') === 'mesh'; }
  function meshTick(dt, t) {
    var live = mesh.canv.filter(visible);
    if (!live.length) { mesh.active = false; return false; }
    if (!mesh.cols) mesh.cols = meshCols();
    if (reduce() && mesh.lastT > 0) { mesh.active = false; return false; }
    if (t - mesh.lastT < 1 / 15) return;
    mesh.lastT = t; live.forEach(function (cv) { drawMesh(cv, reduce() ? 0 : t); });
  }
  function meshWake() { if (!mesh.active) { mesh.active = true; mesh.lastT = 0; run(meshTick); } }
  function meshAdd(cv) { if (mesh.canv.indexOf(cv) < 0) mesh.canv.push(cv); mesh.canv = mesh.canv.filter(function (c) { return c.isConnected; }); meshWake(); }
  function meshRecolor() { mesh.cols = null; mesh.lastT = 0; meshWake(); }

  // Линза по краям стекла (Chrome): карта смещения для backdrop-filter. Край таблетки преломляет то, что под ней.
  function lens(el, img) {
    var w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight); if (!w || !h) return;
    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    var x = cv.getContext('2d'); if (!x) return;
    var im = x.createImageData(w, h), d = im.data, R = Math.min(h, w) / 2, B = Math.min(18, R);
    var sdf = function (px, py) { var qx = Math.abs(px - w / 2) - (w / 2 - R), qy = Math.abs(py - h / 2) - (h / 2 - R); return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - R; };
    for (var j = 0; j < h; j++) for (var i = 0; i < w; i++) {
      var o = (j * w + i) * 4, s = -sdf(i + .5, j + .5), dx = 0, dy = 0;
      if (s > 0 && s < B) { var gx = sdf(i + 1.5, j + .5) - sdf(i - .5, j + .5), gy = sdf(i + .5, j + 1.5) - sdf(i + .5, j - .5), n = Math.hypot(gx, gy) || 1, k = Math.pow(1 - s / B, 2); dx = gx / n * k; dy = gy / n * k; }
      d[o] = 128 + dx * 127; d[o + 1] = 128 + dy * 127; d[o + 2] = 128; d[o + 3] = 255;
    }
    x.putImageData(im, 0, 0);
    img.setAttribute('href', cv.toDataURL()); img.setAttribute('width', w); img.setAttribute('height', h);
  }
  var chromium = !!(navigator.userAgentData && navigator.userAgentData.brands && navigator.userAgentData.brands.some(function (b) { return /Chromium/.test(b.brand); }));

  window.RunaFx = { Spring: Spring, run: run, ease: ease, SP: SP, SOFT: SOFT, buzz: buzz, Liquid: Liquid, reduce: reduce,
    mesh: { add: meshAdd, recolor: meshRecolor }, lens: lens, chromium: chromium };
  if (window.RunaTheme) { var prev = RunaTheme.onchange; RunaTheme.onchange = function () { if (prev) prev(); meshRecolor(); }; }
})();
