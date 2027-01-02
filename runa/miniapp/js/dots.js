// Маскот точками (вид «терминал»). Кукла остаётся настоящим SVG — двигается, моргает, ловит нажатия, только прозрачная.
// Поверх неё холст: каждый кадр поза снимается в маленькую картинку и рисуется сеткой точек — размер по плотности, яркость по свету.
// Стикеры в «чистом» виде остаются цветными. Не дал браузер холст — показываем саму куклу: пустого места быть не должно.
(function () {
  var root = document.documentElement, items = new Map(), ser = new XMLSerializer(), raf = 0, io = null, ro = null, readable = null;
  var flat = function () { var l = root.getAttribute('data-look'); return l === 'term' || l === 'clean'; };
  var on = function () { return flat() && canRead(); };
  var want = function (svg) { return on() && !svg.dataset.noDots && (root.getAttribute('data-look') === 'term' || !svg.closest('.stk-host,.stk-panel')); };
  function canRead() {
    if (readable !== null) return readable;
    try {
      var c = document.createElement('canvas'); c.width = c.height = 4;
      var g = c.getContext('2d', { willReadFrequently: true });
      g.fillStyle = 'rgb(10,200,30)'; g.fillRect(0, 0, 2, 4); g.fillStyle = 'rgb(240,20,130)'; g.fillRect(2, 0, 2, 4);
      var d = g.getImageData(0, 0, 4, 4).data, near = function (i, r, gg, b) { return Math.abs(d[i] - r) < 6 && Math.abs(d[i + 1] - gg) < 6 && Math.abs(d[i + 2] - b) < 6 && d[i + 3] > 250; };
      readable = near(0, 10, 200, 30) && near(12, 240, 20, 130) && near(48, 10, 200, 30) && near(60, 240, 20, 130);
    } catch (e) { readable = false; }
    if (!readable) root.setAttribute('data-nodots', '');
    return readable;
  }
  function inkOf(it) {
    var t = it.host.closest('.tab[aria-selected="true"]');
    if (!t) return INK;
    var m = /(\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(t).color);
    return m ? [+m[1], +m[2], +m[3]] : INK;
  }
  var calm = function () { return root.hasAttribute('data-calm') || (window.RunaFx ? RunaFx.reduce() : false); };
  var INK = [236, 231, 218], DENS = { fine: 1.8, normal: 2.4, coarse: 3.6 };
  function ink() {
    var v = getComputedStyle(root).getPropertyValue('--ink').trim(), m = /^#([0-9a-f]{6})$/i.exec(v);
    if (m) { var n = parseInt(m[1], 16); INK = [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  }

  function attach(svg) {
    if (items.has(svg) || !svg.isConnected || !svg.parentElement || !want(svg)) return;
    var host = svg.parentElement;
    if (getComputedStyle(host).position === 'static') { host.style.position = 'relative'; host.dataset.dotsPos = '1'; }
    [].forEach.call(host.querySelectorAll(':scope > canvas.dots'), function (c) {
      var owned = false;
      items.forEach(function (o) { if (o.cv === c && o.svg.isConnected) owned = true; });
      if (!owned) c.remove();
    });
    var cv = document.createElement('canvas');
    cv.className = 'dots'; cv.setAttribute('aria-hidden', 'true');
    host.appendChild(cv);
    svg.classList.add('dotting');                                             // пока нет первого кадра точек, видна сама кукла
    var it = { svg: svg, host: host, cv: cv, img: new Image(), busy: false, vis: true, t: 0, small: document.createElement('canvas'), dirty: true, last: '' };
    it.img.onload = function () { draw(it); it.busy = false; };
    it.img.onerror = function () { it.busy = false; };
    items.set(svg, it);
    io.observe(svg);
    ro.observe(svg);
    loop();
  }
  function detach(it) {
    io.unobserve(it.svg);
    ro.unobserve(it.svg);
    it.svg.classList.remove('dotted', 'dotting');
    if (it.cv.parentNode) it.cv.parentNode.removeChild(it.cv);
    it.cv.width = it.small.width = 0;                                         // Safari держит память холста, пока её не отпустят
    it.img.onload = it.img.onerror = null;
    items.delete(it.svg);
    var shared = false;
    items.forEach(function (o) { if (o.host === it.host) shared = true; });
    if (it.host.dataset.dotsPos && !shared) { it.host.style.position = ''; delete it.host.dataset.dotsPos; }
  }
  function scan(node) {
    if (!on() || !node || node.nodeType !== 1) return;
    if (node.matches && node.matches('svg.rig')) attach(node);
    if (node.querySelectorAll) node.querySelectorAll('svg.rig').forEach(attach);
  }
  function place(it) {
    if (!it.dirty) return it.w > 0;
    var a = it.svg.getBoundingClientRect(), b = it.host.getBoundingClientRect();
    if (!a.width || !a.height) return false;
    it.dirty = false;
    var s = it.cv.style, fill = Math.abs(a.width - it.host.clientWidth) < 1 && Math.abs(a.height - it.host.clientHeight) < 1 && it.host.clientLeft === 0 && it.host.clientTop === 0;
    if (fill) { s.left = s.top = '0'; s.width = s.height = '100%'; }
    else {
      s.left = (a.left - b.left + it.host.scrollLeft - it.host.clientLeft) + 'px';
      s.top = (a.top - b.top + it.host.scrollTop - it.host.clientTop) + 'px';
      s.width = a.width + 'px'; s.height = a.height + 'px';
    }
    var d = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(a.width * d), h = Math.round(a.height * d);
    if (it.cv.width !== w || it.cv.height !== h) { it.cv.width = w; it.cv.height = h; it.last = ''; }
    it.w = a.width;
    return true;
  }
  function snap(it, now) {
    if (it.svg._rig && !it.svg.dataset.ready) return;                          // кукла ещё не встала в позу: сырой svg не снимаем
    if (!place(it)) return;
    it.born = it.born || now;
    if (!it.painted && now - it.born > 1500) { fallback(it); return; }
    if (it.busy && now - it.sent < 1500) return;
    var n = Math.max(20, Math.min(90, Math.round(it.w / (DENS[root.getAttribute('data-dots')] || 2.4))));
    it.n = n;
    var vb = (it.svg.getAttribute('viewBox') || '0 0 100 100').split(/[\s,]+/).map(Number), ratio = vb[3] / vb[2] || 1;
    it.nh = Math.max(1, Math.round(n * ratio));
    var x = ser.serializeToString(it.svg), e = x.indexOf('>');
    x = x.slice(0, e).replace(/\s(class|style|width|height)="[^"]*"/g, '').replace(/^<svg\b/, '<svg width="' + n + '" height="' + it.nh + '"') + x.slice(e);
    var ink = inkOf(it), key = ink.join() + '|' + x;
    if (key === it.last) return;
    it.last = key; it.ink = ink;
    it.busy = true; it.sent = now;
    it.img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(x);
  }
  function draw(it) { if (!paint(it.img, it.n, it.nh, it.small, it.cv, it.ink || INK)) fallback(it); else if (!it.painted) { it.painted = true; it.cv.dataset.painted = '1'; it.svg.classList.replace('dotting', 'dotted'); } }
  function paint(img, n, nh, sm, cv, col) {
    if (sm.width !== n || sm.height !== nh) { sm.width = n; sm.height = nh; }
    var sx = sm.getContext('2d', { willReadFrequently: true }), g = cv.getContext('2d'), px;
    if (!sx || !g) return false;
    sx.clearRect(0, 0, n, nh);
    try { sx.drawImage(img, 0, 0, n, nh); px = sx.getImageData(0, 0, n, nh).data; } catch (e) { return false; }
    var W = cv.width, H = cv.height, cw = W / n, chh = H / nh, rmax = Math.min(cw, chh) * 0.56;
    g.clearRect(0, 0, W, H);
    var lv = [[], [], [], [], [], []];
    for (var y = 0; y < nh; y++) for (var x = 0; x < n; x++) {
      var i = (y * n + x) * 4, a = px[i + 3] / 255;
      if (a < 0.08) continue;
      var L = (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
      var r = rmax * Math.sqrt(a) * (0.42 + 0.58 * Math.sqrt(L));
      if (r < 0.35) continue;
      lv[Math.min(5, (L * 6) | 0)].push(x * cw + cw / 2, y * chh + chh / 2, r);
    }
    for (var k = 0; k < 6; k++) {
      var arr = lv[k]; if (!arr.length) continue;
      g.fillStyle = 'rgba(' + col[0] + ',' + col[1] + ',' + col[2] + ',' + (0.3 + k * 0.14) + ')';
      g.beginPath();
      for (var j = 0; j < arr.length; j += 3) { g.moveTo(arr[j] + arr[j + 2], arr[j + 1]); g.arc(arr[j], arr[j + 1], arr[j + 2], 0, 6.2832); }
      g.fill();
    }
    return true;
  }
  function fallback(it) { detach(it); it.svg.dataset.noDots = '1'; }
  function loop() {
    if (raf) return;
    raf = requestAnimationFrame(function tick(now) {
      raf = 0;
      if (!items.size) return;
      var gap = calm() ? 400 : 66;
      items.forEach(function (it) {
        if (!it.svg.isConnected) { detach(it); return; }
        if (it.vis && now - it.t > gap) { it.t = now; snap(it, now); }
      });
      if (items.size && !document.hidden) raf = requestAnimationFrame(tick);
    });
  }
  function sync() {
    items.forEach(function (it) { if (!want(it.svg)) detach(it); });
    if (on()) scan(document.body);
  }
  function start() {
    io = new IntersectionObserver(function (es) { es.forEach(function (e) { var it = items.get(e.target); if (it) { it.vis = e.isIntersecting; it.dirty = true; } }); loop(); });
    ro = new ResizeObserver(function (es) { es.forEach(function (e) { var it = items.get(e.target); if (it) it.dirty = true; }); loop(); });
    addEventListener('resize', function () { items.forEach(function (it) { it.dirty = true; }); });
    document.addEventListener('click', function () { setTimeout(function () { items.forEach(function (it) { it.t = 0; }); loop(); }, 0); }, true);
    new MutationObserver(function (ms) {
      if (!on()) return;
      ms.forEach(function (m) { m.addedNodes.forEach(function (n) { if (!n.dataset || !n.dataset.noDots) scan(n); }); });
    }).observe(document.body, { childList: true, subtree: true });
    new MutationObserver(function () { ink(); sync(); items.forEach(function (it) { it.t = 0; it.last = ''; it.dirty = true; }); loop(); }).observe(root, { attributes: true, attributeFilter: ['data-look', 'data-dots', 'style'] });
    document.addEventListener('visibilitychange', loop);
    addEventListener('pagehide', function () { items.forEach(detach); });
    addEventListener('pageshow', function (e) { if (e.persisted) sync(); });
    ink();
    sync();
  }
  window.RunaDots = { readable: canRead };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
