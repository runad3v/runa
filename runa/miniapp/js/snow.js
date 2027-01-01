// Снег под новый год: с 20 декабря по 10 января, позади текста. Символами на сайте и в виде «терминал», точками в чатах.
// Стоит, когда холст не виден, страница свёрнута или человек просил меньше движения. window.RunaSnow.
(function () {
  var now = new Date(), month = now.getMonth(), day = now.getDate(), season = month === 0 ? day <= 10 : month === 11 && day >= 20;
  var root = document.documentElement, still = matchMedia('(prefers-reduced-motion: reduce)'), GLYPHS = '···**', STEP = 33, all = [];

  function start(cv, opts) {
    var g = cv.getContext('2d'), W = 0, H = 0, flakes = [], raf = 0, last = 0, glyphs = false, color = '#fff';
    var on = function () { return season && !document.hidden && !still.matches && !root.hasAttribute('data-calm') && cv.getClientRects().length > 0 && (!opts.on || opts.on()); };
    function flake(y) {
      var near = Math.random();
      return { x: Math.random() * W, y: y, near: near, v: 9 + near * 17, sway: 5 + Math.random() * 12, ph: Math.random() * 6.28, w: .25 + Math.random() * .4, c: GLYPHS[(Math.random() * GLYPHS.length) | 0] };
    }
    function size() {
      var dpr = Math.min(devicePixelRatio || 1, 2), w = cv.clientWidth, h = cv.clientHeight;
      if (!w || !h || (w === W && h === H)) return;
      var n = Math.max(14, Math.min(90, Math.round(w * h / (opts.area || 13000)))), kx = W ? w / W : 1, ky = H ? h / H : 1;
      W = w; H = h; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      flakes.forEach(function (f) { f.x *= kx; f.y *= ky; });
      flakes.length = Math.min(flakes.length, n);
      while (flakes.length < n) flakes.push(flake(Math.random() * H));
    }
    function look() { glyphs = !!(opts.glyphs && opts.glyphs()); color = getComputedStyle(cv).color; }
    function draw(t, dt) {
      g.clearRect(0, 0, W, H); g.fillStyle = color; g.textBaseline = 'middle';
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        f.y += f.v * dt;
        if (f.y > H + 12) f = flakes[i] = flake(-12);
        var x = f.x + Math.sin(t * f.w + f.ph) * f.sway;
        g.globalAlpha = glyphs ? .07 + f.near * .2 : .16 + f.near * .34;
        if (glyphs) { g.font = '500 ' + Math.round(10 + f.near * 6) + 'px "IBM Plex Mono", ui-monospace, monospace'; g.fillText(f.c, x, f.y); }
        else { g.beginPath(); g.arc(x, f.y, .9 + f.near * 1.7, 0, 6.29); g.fill(); }
      }
    }
    function frame(t) {
      raf = 0;
      if (!on()) { g.clearRect(0, 0, W, H); last = 0; return; }
      if (t - last >= STEP) { draw(t / 1000, last ? Math.min(.1, (t - last) / 1000) : 0); last = t; }
      raf = requestAnimationFrame(frame);
    }
    function wake() { size(); look(); if (!raf) raf = requestAnimationFrame(frame); }
    if (!season || !g) return { wake: function () {} };
    var me = { cv: cv, wake: wake };
    all = all.filter(function (s) { return s.cv.isConnected; }).concat(me);
    new ResizeObserver(wake).observe(cv);
    return me;
  }
  function wakeAll() { all.forEach(function (s) { s.wake(); }); }
  document.addEventListener('visibilitychange', wakeAll);
  still.addEventListener('change', wakeAll);
  if (window.RunaTheme) { var prev = RunaTheme.onchange; RunaTheme.onchange = function () { if (prev) prev(); wakeAll(); }; }
  function chat(cv) { return start(cv, { area: 8500, glyphs: function () { return RunaTheme.get().look === 'term'; }, on: function () { return RunaTheme.get().snow; } }); }
  window.RunaSnow = { season: season, start: start, chat: chat };
})();
