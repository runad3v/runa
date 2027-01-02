// Маскот-кукла: дух в капюшоне собран из деталей, каждая движется сама. Дышит, моргает, следит глазами за пальцем.
// Стикеры — та же кукла с позой, настроением, предметом и сценкой. Частицы рисует тот же такт, поэтому их видно и в точках.
// Номера стикеров (stickers/pack.js) не меняются. Неподвижные картинки и аватары из этой же куклы делает design/stickers/still.py.
(function () {
  var NS = 'http://www.w3.org/2000/svg', INK = '#08080b', PI = Math.PI;
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  var ss = function (a, b, x) { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
  var hump = function (x, a, b, c, d) { return ss(a, b, x) * (1 - ss(c, d, x)); };
  var reduce = function () { return window.RunaFx ? RunaFx.reduce() : false; };
  function Spring(v, k, c) { return window.RunaFx ? new RunaFx.Spring(v, k, c) : { v: v, t: v, vel: 0, step: function () { this.v = this.t; return this.v; }, set: function (x) { this.v = this.t = x; } }; }
  var ST = { g: '#5fe39a', v: '#f5c451', y: '#ff8f4d', r: '#ff6b6b' };
  var path = function (d, fill, sw, extra) { return '<path d="' + d + '" fill="' + (fill || 'none') + '" stroke="' + INK + '" stroke-width="' + (sw || 1.7) + '" stroke-linejoin="round" stroke-linecap="round"' + (extra || '') + '/>'; };
  var line = function (d, col, sw, op) { return '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="' + sw + '" stroke-linecap="round" stroke-linejoin="round"' + (op ? ' opacity="' + op + '"' : '') + '/>'; };

  var RUNE = 'M37 19 L23 46 L50 85 L77 46 L63 19';
  var HEART = 'M0 5.2 C-7.6 0 -8 -5.8 -4 -7.2 C-1.9 -7.9 -.3 -6.6 0 -4.9 C.3 -6.6 1.9 -7.9 4 -7.2 C8 -5.8 7.6 0 0 5.2Z';
  var STAR5 = (function () { var d = ''; for (var i = 0; i < 10; i++) { var r = i % 2 ? 2.9 : 6, a = -PI / 2 + i * PI / 5; d += (i ? 'L' : 'M') + (r * Math.cos(a)).toFixed(2) + ' ' + (r * Math.sin(a)).toFixed(2); } return d + 'Z'; })();
  var SPARK = 'M0 -5 C.7 -1.2 1.2 -.7 5 0 C1.2 .7 .7 1.2 0 5 C-.7 1.2 -1.2 .7 -5 0 C-1.2 -.7 -.7 -1.2 0 -5Z';
  var DROP = 'M0 -5 C2.4 -1.6 3.8 .4 3.8 2.2 C3.8 4.4 2 5.8 0 5.8 C-2 5.8 -3.8 4.4 -3.8 2.2 C-3.8 .4 -2.4 -1.6 0 -5Z';
  var PUFF = 'M-5 2 C-7.6 2 -8 -2 -5 -2.4 C-5 -5.6 -.6 -6.4 .8 -3.6 C3.6 -5 6.6 -2.4 5 .2 C6.8 1.6 5.4 3.6 3.6 3.2 C1.6 4.6 -2.6 4.4 -5 2Z';
  var ZED = 'M-3.2 -3.4 L3.2 -3.4 L-3.2 3.4 L3.2 3.4';
  var NOTE = 'M-2 3.4 A2.4 1.9 0 1 1 -2 3.3 L-2 -5.4 L4.4 -6.8 L4.4 1.8 A2.4 1.9 0 1 1 4.3 1.7 L4.4 -4 L-2 -2.6Z';
  var FLAME = 'M0 9 C-7 9 -9.5 3.4 -7 -1.6 C-6 -3.6 -5.2 -4.6 -5.4 -7 C-3.4 -6 -2.4 -4.4 -2.2 -2.6 C-.6 -5.4 -.8 -9.4 -2.4 -12.6 C3 -10.6 8.8 -4 8.2 2.4 C7.8 6.6 4.6 9 0 9Z';

  // ---------- варежка: обычная, большой палец, кулак ----------
  var FIN = ['M-5.2 0 L-5.8 -7.6', 'M-1.8 -2 L-2.1 -10', 'M1.7 -2 L1.9 -9.6', 'M5 0 L5.6 -7', 'M5.8 3.6 L10 -.6'];
  function mit(p) {
    var m = 'url(#' + p + 'm)', shine = line('M-4 -3 C-2.2 -5 1.6 -5.2 3.8 -3.2', '#d6d8e8', 1.3, '.6'), cuff = line('M-4.4 4.6 C-2 6.2 2 6.2 4.4 4.6', '#14141b', 1.1, '.75');
    var ball = '<circle r="6.9" fill="' + m + '" stroke="' + INK + '" stroke-width="1.7"/>';
    var rim = '<circle r="8" fill="none" stroke="#6b7190" stroke-width="1.1"/>';
    return '<g class="mn">' + rim + path('M-5.2 -2.8 C-8.2 -3.6 -9.8 -6.4 -8.4 -8.3 C-7 -10.1 -4.4 -8.7 -3.2 -5.6', m, 1.6) + ball + shine + cuff + '</g>' +
      '<g class="mt" opacity="0">' + rim + line('M-4.6 -6 C-5.4 -10 -4.6 -14.4 -1.4 -14.8 C2.8 -15.2 4.2 -10.6 3.9 -6.4', '#6b7190', 1.1) + path('M-3.4 -4.4 C-4.4 -8.4 -4.2 -12.8 -1.4 -13.4 C1.6 -14 2.8 -10.4 2.6 -5', m) + line('M-2 -9.6 C-1.6 -11 -.8 -11.8 .2 -11.8', '#d6d8e8', 1.1, '.6') + ball + line('M-3.2 1 L3 1 M-2.8 3.5 L2.6 3.5', INK, 1, '.65') + '</g>' +
      '<g class="mf" opacity="0">' + rim + ball + shine + line('M-3 .8 L-3 3.2 M0 1.4 L0 4 M3 .8 L3 3.2', INK, 1.1, '.8') + '</g>' +
      '<g class="mp" opacity="0">' + FIN.map(function (d) { return line(d, INK, 6.4); }).join('') + '<ellipse cx="0" cy="1.6" rx="7.6" ry="6.9" fill="' + m + '" stroke="' + INK + '" stroke-width="1.5"/>' + FIN.map(function (d, i) { return line(d, ['#5a5a6e', '#5f5f74', '#5a5a6e', '#505062', '#4c4c5d'][i], 4); }).join('') + '<ellipse cx="0" cy="1.8" rx="6.2" ry="5.3" fill="#4b4b5c"/>' + line('M-5.4 -7.6 L-5.1 -5 M-2 -9.9 L-1.9 -7 M1.6 -9.4 L1.5 -6.6', '#d6d8e8', .9, '.5') + line('M-3.4 3.6 C-1.4 5.2 1.8 5.2 3.8 3.4', '#14141b', .9, '.7') + '</g>';
  }
  // обводка: те же контуры толстой светлой линией под фигурой. Без фильтров: Safari считает их в низком разрешении
  function mitO() { return '<circle class="mn" r="6.9"/><path class="mn" d="M-5.2 -2.8 C-8.2 -3.6 -9.8 -6.4 -8.4 -8.3 C-7 -10.1 -4.4 -8.7 -3.2 -5.6"/><g class="mt" opacity="0"><circle r="6.9"/><path d="M-3.4 -4.4 C-4.4 -8.4 -4.2 -12.8 -1.4 -13.4 C1.6 -14 2.8 -10.4 2.6 -5"/></g><circle class="mf" opacity="0" r="6.9"/><circle class="mp" opacity="0" r="6.9"/>'; }

  // ---------- предметы ----------
  var grad = function (id, a, b, c) { return '<linearGradient id="' + id + '" x1="0" y1="0" x2=".35" y2="1"><stop offset="0" stop-color="' + a + '"/>' + (c ? '<stop offset=".5" stop-color="' + c + '"/>' : '') + '<stop offset="1" stop-color="' + b + '"/></linearGradient>'; };
  var rad = function (id, a, b, c, at) { return '<radialGradient id="' + id + '" cx="' + (at || '36%') + '" cy="28%" r="82%"><stop offset="0" stop-color="' + a + '"/>' + (c ? '<stop offset=".5" stop-color="' + c + '"/>' : '') + '<stop offset="1" stop-color="' + b + '"/></radialGradient>'; };
  var miniRune = function (x, y, s, col, w) { return '<path transform="translate(' + x + ' ' + y + ') scale(' + s + ') translate(-50 -52)" d="' + RUNE + '" fill="none" stroke="' + col + '" stroke-width="' + (w || 11) + '" stroke-linecap="round" stroke-linejoin="round"/>'; };
  // каждый предмет: d — градиенты, f — рисунок перед телом, b — позади тела, h — на капюшоне, e — на лице; центр рисунка — его место в сцене
  var PROP = {
    onion: { d: function (p) { return rad(p + 'o', '#dcc2ff', '#45267f', '#8f62d9') + grad(p + 'ol', '#a8f5c8', '#2c9c5e'); }, f: function (p, mini) {
      return '<g transform="translate(50 81.5) scale(.82)">' + (mini ? '' : line('M-3 16 C-4 19 -6 20 -8 20.5 M0 16.5 L0 21 M3 16 C4 19 6 20 8 20.5', '#c9b48c', 1.1, '.8')) +
        path('M0 -16 C6 -10 14 -4.5 14 5 C14 12.5 7.5 17 0 17 C-7.5 17 -14 12.5 -14 5 C-14 -4.5 -6 -10 0 -16Z', 'url(#' + p + 'o)') +
        line('M0 -12.5 C-6.5 -5 -9 4 -4.6 16.2 M0 -12.5 C6.5 -5 9 4 4.6 16.2', '#2c1752', 1.2, '.55') + line('M0 -12.5 C-3 -4 -3.5 6 -1.6 16.5', '#efe2ff', 1, '.5') + line('M-8.8 -3 C-10.6 1 -10.6 5.4 -9 9', '#fff', 2.4, '.45') +
        (mini ? '' : path('M0 -16 C-.4 -20.5 -3 -23.5 -8 -25.2 C-5.2 -21.6 -3.6 -19 -2.4 -16.4Z', 'url(#' + p + 'ol)', 1.2) + path('M.4 -16 C1.4 -21.5 4.6 -24.8 9.6 -25.6 C6.8 -21.8 4.6 -19 2.6 -16.2Z', 'url(#' + p + 'ol)', 1.2) + line('M.2 -16.2 L.2 -25', '#5fd18f', 1.8)) + '</g>'; } },
    paper: { d: function (p) { return '<linearGradient id="' + p + 'pg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity=".18"/><stop offset=".35" stop-color="#000" stop-opacity="0"/></linearGradient>'; }, f: function (p) {
      return '<g transform="translate(50 72)"><rect x="-26" y="-16" width="52" height="34" rx="2.2" fill="#ece8dc" stroke="' + INK + '" stroke-width="1.7"/>' +
        line('M-22 -11.6h17', '#26262e', 3.4) + line('M-22.5 -6.4h9', '#8b5cf0', 1.8) + '<rect x="-23" y="-3.6" width="9" height="7.5" rx="1" fill="#c9c4b3"/>' + line('M-11 -3h7.5M-11 .2h7.5M-11 3.4h5M-22.4 7.6h18.6M-22.4 10.8h18.6M-22.4 14h12', '#8b8a83', 1.3) +
        '<line x1="0" y1="-16" x2="0" y2="18" stroke="#b9b5a8" stroke-width="1.1"/>' + line('M4 -11.6h18M4 -8h18M4 -4.4h18M4 -.8h18M4 2.8h12M4 7.6h18M4 11h10', '#8b8a83', 1.3) +
        '<g class="pg"><rect x="0" y="-16" width="26" height="34" fill="#f6f3ea" stroke="' + INK + '" stroke-width="1.3"/><rect x="4" y="-12.5" width="17" height="8" rx="1" fill="#d7d2c2"/>' + line('M6 -6.4 L10 -10.2 L13 -7.6 L15.6 -9.6 L19 -6.4', '#9d998b', 1) +
        line('M4 -1h18M4 2.4h18M4 5.8h18M4 9.2h12M4 12.6h16', '#9a988f', 1.2) + '<rect x="0" y="-16" width="26" height="34" fill="url(#' + p + 'pg)" opacity=".5"/></g></g>'; } },
    shield: { d: function (p) { return grad(p + 'sd', '#8ff0ff', '#15647f', '#36a9c4'); }, f: function (p) {
      return '<g transform="translate(50 74)">' + path('M0 -17.5 C5 -14 10 -12.6 15 -12.4 V0 C15 9.6 8.5 15.2 0 18.6 C-8.5 15.2 -15 9.6 -15 0 V-12.4 C-10 -12.6 -5 -14 0 -17.5Z', 'url(#' + p + 'sd)') +
        '<path d="M0 -14 C4 -11.4 8 -10.2 11.8 -9.8 V0 C11.8 7.4 6.6 11.8 0 14.8Z" fill="#fff" opacity=".16"/>' + line('M-11.4 -8.6 V-1.4 C-11.4 2 -10.4 4.6 -8.8 7', '#eafcff', 1.7, '.75') + miniRune(0, .6, .2, '#f4feff', 11) + '</g>'; } },
    heart: { d: function (p) { return rad(p + 'ht', '#ffc0cd', '#e23d66', '#ff6f90'); }, f: function (p) {
      return '<g transform="translate(50 77.5) scale(2.25)">' + path(HEART, 'url(#' + p + 'ht)', .8) + line('M-5.3 -2.6 C-5.5 -4.6 -4.2 -5.9 -2.6 -5.8', '#fff', 1, '.85') + line('M5.7 -2 C5.2 .2 3.4 1.8 1.4 3.3', '#b31e46', .8, '.6') + '</g>'; } },
    cup: { d: function (p) { return grad(p + 'cu', '#fff6e6', '#c9a77c', '#f0d9b6'); }, f: function (p) {
      return '<g transform="translate(50 77)">' + path('M11 -4.5 C19 -6.5 20 6 10.5 6', 'none', 4.6) + line('M11 -4.5 C19 -6.5 20 6 10.5 6', '#e7cda6', 2) + path('M-12.4 -9 L12.4 -9 C12.4 -1 11.4 6.4 8.6 11 C7.6 12.7 5.6 13 4 13 L-4 13 C-5.6 13 -7.6 12.7 -8.6 11 C-11.4 6.4 -12.4 -1 -12.4 -9Z', 'url(#' + p + 'cu)') +
        '<ellipse cx="0" cy="-9" rx="12.4" ry="3.3" fill="#fff3dd" stroke="' + INK + '" stroke-width="1.6"/><ellipse cx="0" cy="-8.6" rx="10" ry="2.1" fill="#b0622b"/><path d="M-7 -9 C-3 -10.2 2 -10.2 5 -9.3" stroke="#e39a55" stroke-width=".9" fill="none" stroke-linecap="round"/>' +
        miniRune(0, 3.4, .125, '#8a5b34', 11) + line('M-9.4 -3 C-9 1.6 -8.2 5 -7 7.6', '#fff', 1.5, '.8') + '</g><g class="stm" fill="none" stroke="#e9eefb" stroke-width="2" stroke-linecap="round"><path/><path/><path/></g>'; } },
    lock: { d: function (p) { return grad(p + 'lk', '#ffe9a3', '#b9791c', '#f3bd4d'); }, f: function (p) {
      return '<g transform="translate(50 80.5) scale(.86)"><g class="shk">' + path('M-7.6 -4 V-10 C-7.6 -20 7.6 -20 7.6 -10 V-4', 'none', 6.4) + line('M-7.6 -4 V-10 C-7.6 -20 7.6 -20 7.6 -10 V-4', '#b9c0d3', 3.2) + line('M-8.2 -8 C-8.4 -13 -5.4 -16 -1.6 -16.8', '#fff', 1, '.8') + '</g>' +
        '<rect x="-14" y="-6.4" width="28" height="21" rx="5" fill="url(#' + p + 'lk)" stroke="' + INK + '" stroke-width="1.7"/>' + line('M-10.6 -2.4 V8', '#fff6d6', 1.8, '.8') + line('M10.8 10.4 H-6', '#8d5a10', 1.2, '.5') + '<circle cx="1" cy="2" r="3.1" fill="#3a2505"/><path d="M1 3 L-.9 9.4 H2.9Z" fill="#3a2505" stroke="#3a2505" stroke-width="1" stroke-linejoin="round"/></g>'; } },
    letter: { d: function (p) { return grad(p + 'lt', '#fffaf0', '#d3c6ab', '#efe6d3') + rad(p + 'wx', '#c9a6ff', '#55309b', '#8654d6'); }, f: function (p) {
      return '<g transform="translate(50 76)"><rect x="-18" y="-11.5" width="36" height="24" rx="2.6" fill="url(#' + p + 'lt)" stroke="' + INK + '" stroke-width="1.7"/>' + line('M-16 10.6 L-5 1.4 M16 10.6 L5 1.4', '#a99c80', 1.2, '.9') +
        path('M-17.6 -10.4 L-2.4 3 C-1 4.2 1 4.2 2.4 3 L17.6 -10.4', '#f9f2e2', 1.4) + '<circle cy="2.4" r="5.4" fill="url(#' + p + 'wx)" stroke="' + INK + '" stroke-width="1.3"/>' + miniRune(0, 2.5, .072, '#f1e6ff', 12) + '</g>'; } },
    laptop: { d: function (p) { return grad(p + 'lp', '#565b70', '#20222c', '#343848') + '<radialGradient id="' + p + 'gw"><stop offset="0" stop-color="#8dffc4" stop-opacity=".55"/><stop offset="1" stop-color="#8dffc4" stop-opacity="0"/></radialGradient>'; }, e: function (p) { return '<ellipse class="scr" cx="50" cy="62" rx="17" ry="13" fill="url(#' + p + 'gw)"/>'; }, f: function (p) {
      return '<g transform="translate(50 80)">' + path('M-19 -12.6 C-19 -14.4 -17.8 -15.4 -16.2 -15.4 H16.2 C17.8 -15.4 19 -14.4 19 -12.6 L20.4 9 H-20.4Z', 'url(#' + p + 'lp)') + line('M-16.6 -11.6 L-17.6 5.6', '#aab2cc', 1.3, '.55') + miniRune(0, -2.6, .15, '#8dffc4', 11) +
        path('M-24 9 H24 C24 12.4 22.4 14 19.6 14 H-19.6 C-22.4 14 -24 12.4 -24 9Z', '#3d4152', 1.6) + line('M-5 11.3 H5', '#8f97b2', 1.2, '.7') + '</g>'; } },
    corn: { d: function (p) { return rad(p + 'pc', '#fffdf2', '#f0c86c', '#ffeeb4'); }, f: function (p) {
      var k = ''; [[-9, -10, 4.6], [-2.6, -12.6, 5], [4.6, -12, 4.8], [10, -9, 4.2], [-6, -7, 4.8], [1, -7.6, 5], [7, -6, 4.4]].forEach(function (c) { k += '<circle cx="' + c[0] + '" cy="' + c[1] + '" r="' + c[2] + '" fill="url(#' + p + 'pc)" stroke="' + INK + '" stroke-width="1.3"/>' + line('M' + (c[0] - 1.6) + ' ' + (c[1] + .6) + ' q1.4 1.6 3 .2', '#c98f2e', .9, '.8'); });
      return '<g transform="translate(50 79)">' + k + path('M-13.4 -5 L13.4 -5 L10 14.5 H-10Z', '#fbf3ea') + '<path d="M-9.4 -4.2 L-4.8 -4.2 L-3.6 13.8 L-7 13.8Z M0 -4.2 H4.8 L3.6 13.8 H0Z M9.4 -4.2 L12.5 -4.2 L9.3 13.8 H7Z" fill="#e8566a"/>' + line('M-13 -5 H13', '#fff', 1.6) + path('M-13.4 -5 L13.4 -5 L10 14.5 H-10Z', 'none') + '</g>'; } },
    flower: { d: function (p) { return rad(p + 'fl', '#ffd6e6', '#e2588f', '#ff8fbb', '50%'); }, f: function (p) {
      var k = ''; for (var i = 0; i < 6; i++) k += '<ellipse transform="rotate(' + i * 60 + ') translate(0 -6.4)" rx="4.1" ry="5.4" fill="url(#' + p + 'fl)" stroke="' + INK + '" stroke-width="1.3"/>';
      return '<g transform="translate(66 57) scale(1.08)">' + path('M0 2 C2 10 1 17 -2 25', 'none', 4.2) + line('M0 2 C2 10 1 17 -2 25', '#4fc07f', 2.1) + path('M.8 15 C5 9.6 10 10.4 11.6 11.6 C9.8 16 5 18.4 .6 17Z', '#4fc07f', 1.2) + '<g class="blm" transform="translate(0 -3)">' + k + '<circle r="4.3" fill="#ffd45e" stroke="' + INK + '" stroke-width="1.3"/>' + line('M-1.8 -1.6 Q-.6 -2.6 .8 -2.2', '#fff6cf', 1.1) + '</g></g>'; } },
    box: { d: function (p) { return grad(p + 'bx', '#dcae78', '#93643a', '#c08d57'); }, f: function (p) {
      return '<g transform="translate(50 80)">' + path('M-33 -14 L-41 -22 L-20 -24 L-14 -14Z', '#b07c49') + path('M33 -14 L41 -22 L20 -24 L14 -14Z', '#b07c49') + '<rect x="-33" y="-14" width="66" height="33" rx="1.6" fill="url(#' + p + 'bx)" stroke="' + INK + '" stroke-width="1.8"/><rect x="-5.4" y="-13" width="10.8" height="31" fill="#e9cf9f" opacity=".55"/>' +
        line('M-29 -9 V13', '#f6d6a8', 1.5, '.6') + line('M-29 15.4 H29', '#6d4522', 1.4, '.5') + miniRune(20, 4, .13, '#6d4522', 11) + '</g>'; } },
    fire: { d: function (p) { return grad(p + 'lt', '#fffaf0', '#d3c6ab', '#efe6d3') + '<linearGradient id="' + p + 'f1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb347"/><stop offset="1" stop-color="#f0442e"/></linearGradient><linearGradient id="' + p + 'f2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3b0"/><stop offset="1" stop-color="#ffb02e"/></linearGradient><clipPath id="' + p + 'bc"><path class="brn" d="M-20 -30H20V30H-20Z"/></clipPath>'; }, f: function (p) {
      return '<g transform="translate(50 76)"><g clip-path="url(#' + p + 'bc)"><rect x="-15" y="-9" width="30" height="21" rx="2" fill="url(#' + p + 'lt)" stroke="' + INK + '" stroke-width="1.6"/>' + line('M-10 -3 H8 M-10 1.4 H10 M-10 5.8 H3', '#9a8f78', 1.5) + '</g><g class="flm">' +
        ['-11 2 .78', '11 1 .84', '0 -1 1.12'].map(function (a) { a = a.split(' '); return '<g transform="translate(' + a[0] + ' ' + a[1] + ') scale(' + a[2] + ')"><g class="fl1">' + path(FLAME, 'url(#' + p + 'f1)', 1.4) + '<path transform="translate(.4 2.6) scale(.56)" d="' + FLAME + '" fill="url(#' + p + 'f2)"/></g></g>'; }).join('') + '</g></g>'; } },
    cross: { t: function () { var x = 'M93 4 L105 16 M105 4 L93 16'; return '<g class="xx">' + line(x, INK, 7) + line(x, '#ff7468', 3.9) + '</g>'; }, f: function (p) { var a = 'M15 64 C25 69 40 77 58 71', b = 'M85 64 C75 69 60 77 42 71'; return path(a, 'none', 11) + line(a, '#3a3a48', 7.8) + line('M18 62.6 C27 66.6 40 73 54 70', '#6a6a80', 1.3, '.6') + path(b, 'none', 11) + line(b, '#41414f', 7.8) + line('M82 62.6 C73 66.6 60 73 46 70', '#74748c', 1.3, '.6'); } },
    cloud: { d: function (p) { return grad(p + 'cl', '#aeb9d6', '#59627f', '#8490b0'); }, t: function (p) { return '<g class="cld"><path d="M-17 6 C-24 6 -25 -3 -18 -4.4 C-17.6 -12 -7.4 -14 -3.6 -8.4 C1 -15 13 -12 12.4 -4.6 C21 -6 24 5.4 15.6 6Z" fill="url(#' + p + 'cl)" stroke="' + INK + '" stroke-width="1.7" stroke-linejoin="round"/>' + line('M-15.6 -1.6 C-14.6 -3.4 -12.6 -3.6 -11.4 -3 M-7 -8 C-5 -10.4 -1.8 -10 -.4 -8', '#e6ecfb', 1.4, '.8') + '</g>'; } },
    bubble: { t: function () { return '<g class="thk" fill="#eef3ff" stroke="' + INK + '" stroke-width="1.5"><circle cx="76" cy="22" r="2.4"/><circle cx="82.5" cy="15" r="3.6"/><path transform="translate(-6 3)" d="M84 -2 C79 -3 79 -11 85 -11.4 C86 -17 96 -18 98.6 -13.4 C104 -16.4 111 -11 108.4 -5.6 C113 -2 109.6 5 104 3.6 C101 8 92 8 90 3.8 C86.4 5 83 1.6 84 -2Z" stroke-linejoin="round"/><g class="tdt" fill="#5a688e" stroke="none" transform="translate(-6 3)"><circle cx="90.6" cy="-4.8" r="2"/><circle cx="97" cy="-4.8" r="2"/><circle cx="103.4" cy="-4.8" r="2"/></g></g>'; } },
    rays: { t: function () { return '<g class="ray" fill="none" stroke="#f4f7ff" stroke-width="2.6" stroke-linecap="round"><path d="M50 -7 V-15 M26 -1 L21 -8 M74 -1 L79 -8 M8 15 L0 10 M92 15 L100 10"/></g>'; } },
    ears: { u: function (p) { return [-1, 1].map(function (s) { return '<g transform="translate(50 0) scale(' + s + ' 1)"><g class="ear">' + '<path d="M10 15 C12 4 18 -7 25 -10 C29 -3 29.6 10 26.5 24" fill="none" stroke="#cfd8ec" stroke-width="4.5" stroke-linejoin="round"/>' + path('M10 15 C12 4 18 -7 25 -10 C29 -3 29.6 10 26.5 24Z', 'url(#' + p + 'h)', 2.2) + '<path d="M16 13 C17.4 6 20.4 0 24 -3.4 C26.2 1.6 26.6 9 25 17Z" fill="#ff9fb4" opacity=".75"/></g></g>'; }).join(''); } },
    party: { d: function (p) { return grad(p + 'ph', '#b79bff', '#5b36c0', '#8a63f0'); }, h: function (p) { return '<g transform="translate(55 10.5) rotate(11) scale(.86)">' + path('M-12 4 C-7 -4 -3 -14 0 -25 C3 -14 7 -4 12 4 C5 7.4 -5 7.4 -12 4Z', 'url(#' + p + 'ph)') + line('M-7.6 -3.4 C-3 -1 4 -2.4 6.6 -6 M-3.8 -13 C-1.4 -11.6 2 -12.4 3 -14.6', '#ffe08a', 2.1) + line('M-11.4 4.2 C-5 7 5 7 11.4 4.2', '#ffd1dc', 2.6) + '<circle cy="-25" r="3.9" fill="#ffe08a" stroke="' + INK + '" stroke-width="1.4"/></g>'; } },
    night: { d: function (p) { return grad(p + 'nc', '#8fb0ff', '#3b52a8', '#5f7fdb'); }, h: function (p) { return path('M27.5 22 C31 8 42 1 52 1.6 C68 2 82 14 88.6 32 C80 27 76 22 71 20 C58 14.6 40 15.6 27.5 22Z', 'url(#' + p + 'nc)') + line('M38 12 C44 6.6 52 5 58 6.4', '#d6e2ff', 1.6, '.7') + '<path d="M50 4.6 l1.2 2.6 2.8.3 -2.1 1.9 .6 2.8 -2.5 -1.4 -2.5 1.4 .6 -2.8 -2.1 -1.9 2.8 -.3Z M66 10.4 l1 2.1 2.3.3 -1.7 1.6 .4 2.3 -2 -1.1 -2 1.1 .4 -2.3 -1.7 -1.6 2.3 -.3Z" fill="#ffe9a8"/>' + path('M25.6 24.4 C36 15.6 62 14 73.6 22.4 C75.6 24 74 27.6 71 26.6 C60 20.6 40 21.6 29.4 28 C26.6 29.4 24 26.4 25.6 24.4Z', '#eef3ff', 1.6) + '<g class="pom"><circle cx="89" cy="34.6" r="4.7" fill="#f4f7ff" stroke="' + INK + '" stroke-width="1.5"/></g>'; } },
    phones: { d: function (p) { return rad(p + 'hp', '#ffb3c7', '#c02f62', '#f0608d'); }, h: function (p) { var a = 'M22.6 42 C21 -1 79 -1 77.4 42'; return path(a, 'none', 6.6) + line(a, '#3c4054', 3.6) + line('M30 17 C36 9.6 44 7.2 51 7.2', '#aeb6d0', 1.2, '.8') + [-1, 1].map(function (s) { return '<g transform="translate(50 45) scale(' + s + ' 1)">' + path('M24 -9 C31 -11.6 35.6 -6 35.6 0 C35.6 6 31 11.6 24 9Z', 'url(#' + p + 'hp)') + line('M30.6 -5.4 C32.4 -3.6 32.8 -1 32.6 1', '#ffe3eb', 1.5, '.85') + '<rect x="20.6" y="-9.6" width="5.6" height="19.2" rx="2.8" fill="#2a2d3b" stroke="' + INK + '" stroke-width="1.5"/></g>'; }).join(''); } },
    shades: { e: function (p) { return '<g class="gls">' + path('M30.6 41.4 C36 40.4 44 40.6 47.6 41.6 C47.8 48 45.6 53.4 39.8 53.4 C33.6 53.4 30.4 48.4 30.6 41.4Z', '#14161f', 1.8, ' style="stroke:#e9eefc;stroke-width:1.2"') + path('M69.4 41.4 C64 40.4 56 40.6 52.4 41.6 C52.2 48 54.4 53.4 60.2 53.4 C66.4 53.4 69.6 48.4 69.4 41.4Z', '#14161f', 1.8, ' style="stroke:#e9eefc;stroke-width:1.2"') + line('M47.4 42.6 Q50 41 52.6 42.6', '#e9eefc', 1.5) + '<path d="M34 44 L38.4 43.6 L35.6 49.6Z M55.8 44 L60.2 43.6 L57.4 49.6Z" fill="#9fc0ff" opacity=".7"/></g>'; } },
    crown: { d: function (p) { return grad(p + 'cw', '#fff0b0', '#c88916', '#ffd04e'); }, h: function (p) { return '<g class="crw"><g transform="translate(50 8)">' + path('M-17 5 L-20.4 -11.4 L-9.6 -4 L0 -15.4 L9.6 -4 L20.4 -11.4 L17 5 C7 8.4 -7 8.4 -17 5Z', 'url(#' + p + 'cw)') + line('M-15.4 2 C-6 5 6 5 15.4 2', '#fff8d6', 1.5, '.8') + '<circle cy="-15.6" r="2.4" fill="#ff7f97" stroke="' + INK + '" stroke-width="1.2"/><circle cx="-20.4" cy="-11.8" r="2" fill="#8fd6ff" stroke="' + INK + '" stroke-width="1.2"/><circle cx="20.4" cy="-11.8" r="2" fill="#8fd6ff" stroke="' + INK + '" stroke-width="1.2"/></g></g>'; } },
    tears: { e: function () { return '<g class="riv" fill="none" stroke-linecap="round"><path d="M39.6 51 C37.6 57 36.4 62 36.8 67" stroke="#5f9df0" stroke-width="5"/><path d="M60.4 51 C62.4 57 63.6 62 63.2 67" stroke="#5f9df0" stroke-width="5"/><path class="rv" d="M39.6 51 C37.6 57 36.4 62 36.8 67" stroke="#d3e7ff" stroke-width="1.8" stroke-dasharray="4 5"/><path class="rv" d="M60.4 51 C62.4 57 63.6 62 63.2 67" stroke="#d3e7ff" stroke-width="1.8" stroke-dasharray="4 5"/></g>'; } }
  };
  // лупа сверху: на духа смотрят, он боится
  var GLASS = function (p) {
    return '<g class="lens"><circle r="15" fill="url(#' + p + 'ln)" stroke="' + INK + '" stroke-width="5.4"/><circle r="15" fill="none" stroke="#b6bdd4" stroke-width="2.6"/>' + line('M-9 -5 A10.4 10.4 0 0 1 1.6 -10.6', '#fff', 2.4, '.8') +
      line('M11.4 11.4 L22 22', INK, 8) + line('M12.6 12.6 L22 22', '#8a6a48', 4.6) + line('M13.6 12 L20 18.4', '#c9a37a', 1.2, '.8') + '</g>';
  };
  function markup(p, props, lens, mini, acc) {
    var slot = function (k) { return props.map(function (n) { return PROP[n][k] ? PROP[n][k](p, mini) : ''; }).join(''); }, eye = 'url(#' + p + 'e)';
    var two = function (f) { return f(40.9, 0) + f(59.1, 1); };
    return '<defs>' +
      '<radialGradient id="' + p + 'h" cx="34%" cy="16%" r="92%"><stop offset="0" stop-color="#6d6d86"/><stop offset=".36" stop-color="#3d3d4c"/><stop offset=".78" stop-color="#22222c"/><stop offset="1" stop-color="#191921"/></radialGradient>' +
      '<radialGradient id="' + p + 'f" cx="50%" cy="38%" r="72%"><stop offset="0" stop-color="#101018"/><stop offset="1" stop-color="#030305"/></radialGradient>' +
      '<radialGradient id="' + p + 'e" cx="50%" cy="42%" r="62%"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#e3ecff"/><stop offset="1" stop-color="#a9c7ff"/></radialGradient>' +
      '<linearGradient id="' + p + 'r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f8faff"/><stop offset="1" stop-color="' + (acc || '#a9c7ff') + '"/></linearGradient>' +
      '<radialGradient id="' + p + 'rg"><stop offset="0" stop-color="' + (acc || '#a9c7ff') + '" stop-opacity=".55"/><stop offset="1" stop-color="' + (acc || '#a9c7ff') + '" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="' + p + 'm" cx="40%" cy="26%" r="80%"><stop offset="0" stop-color="#85859a"/><stop offset=".5" stop-color="#474757"/><stop offset="1" stop-color="#23232d"/></radialGradient>' +
      '<radialGradient id="' + p + 's"><stop offset="0" stop-color="#000" stop-opacity=".5"/><stop offset=".6" stop-color="#000" stop-opacity=".25"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="' + p + 'c"><stop offset="0" stop-color="#ff8fa3" stop-opacity=".85"/><stop offset="1" stop-color="#ff8fa3" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="' + p + 'ang" cx="50%" cy="20%" r="80%"><stop offset="0" stop-color="#ff4d3d" stop-opacity=".6"/><stop offset="1" stop-color="#ff4d3d" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="' + p + 'ln" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#e8f4ff" stop-opacity=".4"/><stop offset="1" stop-color="#9fc4e8" stop-opacity=".14"/></radialGradient>' +
      '<clipPath id="' + p + 'cut"><rect class="cut" x="-40" y="-40" width="180" height="180"/></clipPath>' + slot('d') + '</defs>' +
      '<ellipse class="sh" cx="50" cy="100" rx="35" ry="6" fill="url(#' + p + 's)"/>' + '<g class="all" clip-path="url(#' + p + 'cut)">' +
      '<g class="bd"><g class="ol" fill="#cfd8ec" stroke="#cfd8ec" stroke-width="4.5" stroke-linejoin="round" stroke-linecap="round"><path class="hood"/><g class="hL">' + mitO() + '</g><g class="hR"><g transform="scale(-1 1)">' + mitO() + '</g></g></g>' + slot('u') +
      '<path class="hood" fill="url(#' + p + 'h)" stroke="' + INK + '" stroke-width="2.3" stroke-linejoin="round"/><path class="hood fury" fill="url(#' + p + 'ang)" opacity="0"/>' +
      // ткань: свет сверху слева, холодный край справа, складки к полу
      line('M29.6 21.6 C32.6 15.6 38.4 11.8 45 11.2', '#c6cbe2', 2.3, '.5') + line('M66 13.5 C73.6 20 76.6 30 78.2 41', '#8fa4d8', 2, '.5') + line('M81 60 C82.4 67 83.8 73 85.2 79.5', '#8fa4d8', 1.6, '.42') +
      line('M25.4 58 C24.6 67 23 77 20.4 85', '#101016', 1.7, '.9') + line('M27.6 62 C27 69 26 76 24.4 82', '#6a6a82', 1, '.35') + line('M74.8 58 C75.6 68 78 79 81 88.6', '#101016', 1.7, '.9') + line('M33 72 C32 79 30.6 84 28.6 87.6 M67.4 73 C68.6 79 70.6 84 72.6 87.4', '#15151c', 1.3, '.7') +
      '<path class="hem" fill="none" stroke="#62627e" stroke-width="1.3" stroke-linecap="round"/>' +
      '<ellipse cx="50" cy="44.6" rx="22.4" ry="24.4" fill="#15151d"/><ellipse cx="50" cy="44.4" rx="21.4" ry="23.3" fill="#0a0a0f" stroke="#4c4c68" stroke-width="2.4"/>' + line('M30.8 36 C33.6 27.6 41 21.8 50 21.6', '#9a9ab8', 1.3, '.75') +
      '<ellipse cx="50" cy="44.4" rx="19.9" ry="21.8" fill="url(#' + p + 'f)"/>' +
      '<g class="face"><ellipse class="bl" cx="34.8" cy="54.4" rx="6" ry="3.6" fill="url(#' + p + 'c)"/><ellipse class="bl" cx="65.2" cy="54.4" rx="6" ry="3.6" fill="url(#' + p + 'c)"/>' +
      two(function (x) { return '<g><ellipse class="eo" cx="' + x + '" cy="46.5" rx="3.9" ry="5.3" fill="' + eye + '"/><g class="hi"><ellipse cx="' + (x + 1.3) + '" cy="44.3" rx="1.25" ry="1.55" fill="#fff"/><circle cx="' + (x - 1.3) + '" cy="48.9" r=".7" fill="#fff" opacity=".8"/></g></g>'; }) +
      two(function (x) { return '<path class="lid" d="M' + (x - 5.6) + ' 38.4 H' + (x + 5.6) + ' V46 H' + (x - 5.6) + 'Z" fill="#0a0a10"/><path class="lidl" d="M' + (x - 4.9) + ' 46 H' + (x + 4.9) + '" stroke="#dbe4fa" stroke-width="1.7" stroke-linecap="round"/>'; }) +
      two(function (x) { return '<path class="eh" d="M' + (x - 4.7) + ' 48.4 Q' + x + ' 41.2 ' + (x + 4.7) + ' 48.4" fill="none" stroke="' + eye + '" stroke-width="2.7" stroke-linecap="round"/>'; }) +
      two(function (x) { return '<path class="ec" d="M' + (x - 4.3) + ' 46.8 Q' + x + ' 50.2 ' + (x + 4.3) + ' 46.8" fill="none" stroke="' + eye + '" stroke-width="2.3" stroke-linecap="round"/>'; }) +
      two(function (x, i) { var s = i ? -1 : 1; return '<path class="eq" d="M' + (x - 3.9 * s) + ' 43 L' + (x + 3.4 * s) + ' 46.7 L' + (x - 3.9 * s) + ' 50.4" fill="none" stroke="' + eye + '" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>'; }) +
      two(function (x) { return '<g class="ev"><path d="' + HEART + '" fill="#ff6f8e" stroke="#ffd7df" stroke-width=".9"/><path d="M-4.4 -3.4 C-4.4 -4.8 -3.4 -5.6 -2.3 -5.4" fill="none" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/></g>'; }) +
      two(function (x) { return '<path class="es" d="' + STAR5 + '" fill="#ffe08a" stroke="#fffbe6" stroke-width=".8" stroke-linejoin="round"/>'; }) +
      two(function (x) { return '<path class="ep" d="M' + x + ' 46.5 m0 0 a1.2 1.2 0 1 1 1.2 1.2 a2.4 2.4 0 1 1 -2.4 -2.4 a3.6 3.6 0 1 1 3.6 3.6" fill="none" stroke="' + eye + '" stroke-width="1.7" stroke-linecap="round"/>'; }) +
      two(function (x) { return '<g class="ek"><circle cx="' + x + '" cy="46" r="5.2" fill="#0a0a10" stroke="' + eye + '" stroke-width="2"/><circle cx="' + x + '" cy="46" r="1.6" fill="#fff"/></g>'; }) +
      '<path class="brw" d="M35.8 40.6 L44 37.6 M64.2 40.6 L56 37.6" fill="none" stroke="#bcd0fa" stroke-width="1.9" stroke-linecap="round"/><path class="bra" d="M35.6 38.2 L45 42 M64.4 38.2 L55 42" fill="none" stroke="#ff8f86" stroke-width="2.5" stroke-linecap="round"/><path class="brr" d="M55 37.4 Q59.4 33.8 64 36.6" fill="none" stroke="#bcd0fa" stroke-width="1.9" stroke-linecap="round"/>' +
      '<path class="mo" fill="none" stroke="' + eye + '" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/><g class="mw"><path class="mpb" fill="#7c2440" stroke="#ffe3ea" stroke-width="1.3" stroke-linejoin="round"/><path class="mpt" fill="#ff8fa3"/></g><ellipse class="mO" cx="50" cy="57.6" rx="2.7" ry="3.5" fill="#06060a" stroke="' + eye + '" stroke-width="1.7"/>' + slot('e') + '</g>' +
      '<ellipse class="rg" cx="50" cy="77" rx="17" ry="18" fill="url(#' + p + 'rg)"/><g transform="translate(50 76.6) scale(.33) translate(-50 -52)"><path class="rn" d="' + RUNE + '" fill="none" stroke="url(#' + p + 'r)" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></g>' +
      slot('h') + '<g class="prop">' + slot('f') + '</g><g class="hL">' + mit(p) + '</g><g class="hR"><g transform="scale(-1 1)">' + mit(p) + '</g></g></g>' + slot('t') + '</g>' + (lens ? GLASS(p) : '') + '<g class="fx"></g>';
  }

  // позы: [x, y, поворот, масштаб] каждой варежки и вид варежки (n — обычная, t — большой палец, f — кулак)
  var REST = [10, 84, -8, 1.14];
  var POSE = {
    idle: { L: REST, R: [90, 84, 8, 1.14] }, wave: { L: REST, R: [93, 50, 14, 1.14] }, bye: { L: [7, 50, -14, 1.14], R: [93, 50, 14, 1.14] },
    cover: { L: [42, 47, -28, 1.5], R: [58, 47, 28, 1.5] }, peek: { L: [42, 47, -28, 1.5], R: [67, 63, 40, 1.25] },
    hold: { L: [27, 82, -25, 1.12], R: [73, 82, 25, 1.12] }, cup: { L: [34, 80, -40, 1.1], R: [66, 80, 40, 1.1] }, cheer: { L: [6, 34, -35, 1.14], R: [94, 34, 35, 1.14] },
    yay: { L: [14, 42, -30, 1.14], R: [86, 42, 30, 1.14] }, cheeks: { L: [28, 57, -62, 1.15], R: [72, 57, 62, 1.15] }, hug: { L: [32, 78, 24, 1.1], R: [68, 78, -24, 1.1] }, think: { L: REST, R: [61, 66, -34, 1.1] },
    thumb: { L: REST, R: [88, 58, -4, 1.25], kR: 't' }, fists: { L: [14, 70, -6, 1.18], R: [86, 70, 6, 1.18], kL: 'f', kR: 'f' }, belly: { L: [33, 79, -30, 1.12], R: [67, 79, 30, 1.12] },
    shh: { L: REST, R: [50, 68.5, 0, 1.02], kR: 't' }, no: { L: REST, R: [80, 56, -6, 1.14] }, cross: { L: [61, 70.5, 28, 1], R: [39, 70.5, -28, 1], kL: 'f', kR: 'f' },
    shield: { L: [30, 79, -15, 1.1], R: [70, 79, 15, 1.1] }, scared: { L: [27, 66, -45, 1.12], R: [73, 66, 45, 1.12] }, shrug: { L: [9, 62, -50, 1.16], R: [91, 62, 50, 1.16] }, open: { L: [5, 58, -40, 1.2], R: [95, 58, 40, 1.2] },
    beg: { L: [44.6, 76, 20, 1.08], R: [55.4, 76, -20, 1.08] }, palm: { L: REST, R: [50, 50, -14, 1.95], kR: 'p' }, type: { L: [31, 92, 0, 1], R: [69, 92, 0, 1] }, low: { L: [17, 90, -4, 1.14], R: [83, 90, 4, 1.14] },
    give: { L: [26, 86, -10, 1.12], R: [64, 84, 20, 1.12] }, nap: { L: [41, 82, 18, 1.04], R: [59, 82, -18, 1.04] }, edge: { L: [25, 62, 0, 1.06], R: [75, 62, 0, 1.06], kL: 'f', kR: 'f' }, eat: { L: [31, 84, -20, 1.1], R: [69, 84, 20, 1.1] }
  };
  // настроение: h — дуги, c — закрыты, q — зажмурены, w — тревожные брови, a — злость, r — поднятая бровь, s — спирали, k — глаза-кольца, v — сердечки, t — звёзды,
  // l — прикрыты веками, wl/wr — подмигнуть; mc/mw — изгиб и ширина рта, o — рот «о», p — открытый рот, z — рот волной; bl — румянец, dr — понурость, big — большие глаза
  var BASE = { h: 0, c: 0, q: 0, w: 0, a: 0, r: 0, s: 0, k: 0, v: 0, t: 0, l: 0, wl: 0, wr: 0, mc: 4, mw: 0, o: 0, p: 0, z: 0, bl: .3, dr: 0, big: 0 };
  var MOOD = {
    calm: {}, happy: { h: 1, mc: 6.5, mw: 1.4, bl: .95 }, worried: { w: 1, mc: -1.6, mw: -1.2, bl: 0, dr: .3 }, sad: { w: .9, mc: -4.6, mw: -.4, bl: 0, dr: 1 }, sleep: { c: 1, mc: 1.4, mw: -1.9, bl: .6, dr: .5 },
    shock: { k: 1, mc: 0, o: 1.25, bl: 0 }, focus: { mc: 2.6, mw: .4, bl: .45 }, angry: { a: 1, mc: -3.4, mw: .4, bl: 0 }, wink: { wr: 1, mc: 6, mw: 1.4, bl: .9 }, dizzy: { s: 1, mc: 0, mw: .6, z: 1, bl: .2 },
    joy: { t: 1, mc: 7, mw: 2, p: .95, bl: .95 }, laugh: { h: 1, mc: 7, mw: 2.6, p: 1.15, bl: 1 }, cheer: { h: 1, mc: 7, mw: 2, p: .85, bl: 1 }, flat: { mc: 0, mw: -.6, bl: .1 }, scared: { w: 1, mc: -1, mw: -.4, z: .9, bl: 0, big: 1 },
    love: { v: 1, mc: 6, mw: 1, bl: 1 }, cry: { q: 1, w: .6, mc: -5, mw: 1.4, z: .8, bl: .6, dr: .7 }, smug: { l: .55, mc: 4.6, mw: .6, r: .9, bl: .3 }, hush: { l: .5, mc: 0, mw: -1, bl: .2 }, bliss: { c: 1, mc: 4.5, mw: .4, bl: 1 },
    dunno: { r: 1, mc: -1.6, mw: .2, bl: .3 }, beg: { w: .9, big: 2.3, mc: -1.4, mw: -1.4, bl: .9 }, squeeze: { q: 1, mc: 6, mw: 1.4, bl: 1 }, cool: { mc: 4.4, mw: .8, bl: .15 }, think: { r: 1, mc: -.8, mw: -1, bl: .25 }, no: { a: 1, mc: -2.6, mw: .2, bl: 0 }, wow: { big: 1.1, mc: 0, o: .9, bl: .5 }, chew: { mc: 1, mw: -1.4, bl: .7, big: .4 }
  };
  for (var mk in MOOD) for (var bk in BASE) if (!(bk in MOOD[mk])) MOOD[mk][bk] = BASE[bk];

  var rigs = [], rid = 0, ptr = { x: -1, y: -1, t: -1e9 };
  var seen = function (e) { ptr.x = e.clientX; ptr.y = e.clientY; ptr.t = performance.now(); };
  addEventListener('pointermove', seen, { passive: true }); addEventListener('pointerdown', seen, { passive: true });
  var io = window.IntersectionObserver ? new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.target._rig) { e.target._rig.vis = e.isIntersecting; if (e.isIntersecting) wake(); } }); }) : null;

  function create(host, o) {
    o = o || {};
    var p = 'rg' + (rid++) + '_', svg = document.createElementNS(NS, 'svg'), props = [].concat(o.prop || []).filter(function (n) { return PROP[n]; }), rnd = Math.random;
    if (o.seed) { var sd = o.seed * 48271 % 2147483647; rnd = function () { sd = sd * 16807 % 2147483647; return sd / 2147483647; }; }
    svg.setAttribute('viewBox', '-14 -18 128 128'); svg.setAttribute('class', 'rig'); svg.setAttribute('aria-hidden', 'true');
    svg.style.fill = '#000'; svg.style.stroke = 'none'; svg.style.strokeWidth = '1';   // значкам вкладок и кнопок цвет задаёт текст, маскота он красить не должен
    svg.innerHTML = markup(p, props, o.lens, o.mini, o.acc); host.append(svg);
    var q = function (s) { return svg.querySelector(s); }, qa = function (s) { return [].slice.call(svg.querySelectorAll(s)); }, E = { kinds: { L: {}, R: {} } };
    ['bd', 'ol', 'fury', 'hem', 'face', 'brw', 'bra', 'brr', 'lens', 'mo', 'mw', 'mpb', 'mpt', 'mO', 'rn', 'rg', 'prop', 'sh', 'pg', 'fx', 'cut', 'shk', 'stm', 'blm', 'flm', 'brn', 'cld', 'thk', 'tdt', 'ray', 'pom', 'gls', 'riv', 'scr', 'xx', 'crw'].forEach(function (n) { E[n] = q('.' + n); });
    ['hood', 'eo', 'hi', 'lid', 'lidl', 'eh', 'ec', 'eq', 'ev', 'es', 'ep', 'ek', 'bl', 'hL', 'hR', 'rv', 'fl1', 'ear'].forEach(function (n) { E[n] = qa('.' + n); });
    ['n', 't', 'f', 'p'].forEach(function (k) { E.kinds.L[k] = qa('.hL .m' + k); E.kinds.R[k] = qa('.hR .m' + k); });
    var spr = function (k, c) { return function () { return Spring(0, k, c); }; };
    var m = { p: p, svg: svg, E: E, o: o, rnd: rnd, vis: !io, T: 0, pT: -1, lx: Spring(0, 80, 12), ly: Spring(0, 80, 12), jy: Spring(0, 240, 10), st: Spring(0, 380, 12), lean: Spring(0, 110, 11),
      bx: Spring(0, 130, 13), by: Spring(0, 130, 13), br: Spring(0, 130, 12), bs: Spring(1, 150, 13), lag: Spring(0, 90, 7), HL: [0, 1, 2, 3].map(spr(170, 15)), HR: [0, 1, 2, 3].map(spr(170, 15)), md: {},
      hl: [0, 0, 0], hr: [0, 0, 0], pp: [0, 0, 0, 1], cut: 130, pose: 'idle', kL: 'n', kR: 'n', mood: 'calm', nb: 1 + rnd() * 2, bk: -9, nw: 0, wander: [0, 0], look: null, status: o.status || null,
      nf: 2.5, fs: -9, ph: rnd() * 9, beh: o.beh || null, col: 'x', rct: -9, shake: 0, spin: 0, up: o.still || o.mini ? 0 : .4, pt: [], acc: 0, box: props.indexOf('box') >= 0 };
    for (var k in BASE) m.md[k] = Spring(0, 170, 16);
    m.setPose = function (n, inst) {
      var P = POSE[n] || POSE.idle; m.pose = n; m.kL = P.kL || 'n'; m.kR = P.kR || 'n';
      for (var i = 0; i < 4; i++) { m.HL[i].t = P.L[i]; m.HR[i].t = P.R[i]; if (inst) { m.HL[i].set(P.L[i]); m.HR[i].set(P.R[i]); } }
      ['L', 'R'].forEach(function (s) { var kk = s === 'L' ? m.kL : m.kR; for (var t in E.kinds[s]) E.kinds[s][t].forEach(function (e) { e.setAttribute('opacity', t === kk ? 1 : 0); }); });
      wake();
    };
    m.setMood = function (n, inst) { var M = MOOD[n] || MOOD.calm; m.mood = n; for (var k in m.md) { m.md[k].t = M[k]; if (inst) m.md[k].set(M[k]); } wake(); };
    m.jump = function (f) { f = f || 1; m.jy.vel -= 150 * f; m.st.vel += 5 * f; wake(); };
    m.nod = function (f) { f = f || 1; m.st.vel -= 3.2 * f; m.ly.vel += 2 * f; wake(); };
    // частица: d — контур, x,y — откуда, vx,vy — скорость, g — тяжесть, k — торможение, s0→s1 — размер, rot, vr — поворот, life — сколько живёт; sway — качание
    m.emit = function (c) {
      if (reduce() || m.pt.length > 44) return;
      var e = document.createElementNS(NS, 'path'); e.setAttribute('d', c.d || SPARK); e.setAttribute('fill', c.fill || 'none'); e.setAttribute('opacity', 0);
      if (c.line) { e.setAttribute('stroke', c.line); e.setAttribute('stroke-width', c.lw || 2.2); e.setAttribute('stroke-linecap', 'round'); e.setAttribute('stroke-linejoin', 'round'); }
      E.fx.append(e);
      m.pt.push({ e: e, t: m.T, x: c.x, y: c.y, vx: c.vx || 0, vy: c.vy || 0, g: c.g || 0, k: c.k || 0, s0: c.s0 === undefined ? .4 : c.s0, s1: c.s1 === undefined ? 1 : c.s1, r: c.rot || 0, vr: c.vr || 0, L: c.life || 1.4, sw: c.sway || 0, sp: rnd() * 6, hold: c.hold });
    };
    m.fxBurst = function (d, col, n, spread, dist, y0, x0) {
      n = n || 5; spread = spread || .55; dist = dist || 40;
      for (var i = 0; i < n; i++) { var a = -PI / 2 + (i - (n - 1) / 2) * spread + (rnd() - .5) * .3, v = dist * 3.4 * (.85 + rnd() * .3); m.emit({ d: d, fill: Array.isArray(col) ? col[i % col.length] : col, x: x0 || 50, y: y0 || 34, vx: Math.cos(a) * v, vy: Math.sin(a) * v, k: 3.2, s0: .3, s1: 1.25, vr: 120, life: 1 }); }
    };
    m.burst = function () { m.fxBurst(SPARK, ['#fff6b0', '#a9c7ff', '#ffb3c7']); };
    m.float = function (d, col, x, y, ln) { m.emit({ d: d, fill: ln ? '' : col, line: ln ? col : '', x: x, y: y, vx: 7, vy: -14, s0: .4, s1: 1.25, life: 2.2, sway: 2.5 }); };
    m.fall = function (d, col, x, y) { m.emit({ d: d, fill: col, x: x, y: y, g: 42, s0: .4, s1: .85, life: 1.1 }); };
    m.at = function (P, list) { for (var i = 0; i < list.length; i++) if (Math.floor((m.T - list[i][0]) / P) > Math.floor((m.pT - list[i][0]) / P) && m.T >= list[i][0]) list[i][1](); return (m.T % P) / P; };
    m.setStatus = function (s) { m.status = s; wake(); };
    m.destroy = function () { svg.remove(); };
    m.setPose(o.pose || 'idle', true); m.setMood(o.mood || 'calm', true);
    if (!o.noTap) {
      svg.style.cursor = 'pointer';
      svg.addEventListener('pointerdown', function () { m.jump(); m.burst(); if (window.RunaFx) RunaFx.buzz(6); if (o.onTap) o.onTap(m); });
    }
    svg._rig = m; draw(m, 0, 0);                             // первый кадр сразу: кукла не бывает разобранной, даже пока её не видно
    if (io) io.observe(svg);
    rigs.push(m); wake();
    return m;
  }

  function tick(m, dt, t) {
    if (!m.svg.isConnected) return 'gone';
    if (m.o.still && m.drawn > 30) return;
    if (!m.vis || m.svg.closest('[hidden],.gone')) return;
    if (t - m.rct > .35) { m.rc = m.svg.getBoundingClientRect(); m.rct = t; }
    if (!m.rc.width) return;
    if (m.o.still) m.drawn = (m.drawn || 0) + 1;
    draw(m, dt, t, m.rc);
    if (!m.ok) { m.ok = 1; m.svg.dataset.ready = '1'; }
  }
  // пишем в документ только то, что изменилось; невидимое не рисуем вовсе
  var op = function (e, v) {
    v = clamp(v, 0, 1).toFixed(2); if (e._o === v) return;
    if (v === '0.00') e.setAttribute('display', 'none'); else if (e._o === '0.00') e.removeAttribute('display');
    e._o = v; e.setAttribute('opacity', v);
  };
  var tf = function (e, v) { if (e._t !== v) { e._t = v; e.setAttribute('transform', v); } };
  var f2 = function (v) { return v.toFixed(2); };
  function draw(m, dt, t, r) {
    var calm = reduce(), E = m.E, tx, ty;
    m.pT = m.T; m.T += dt; m.hl = [0, 0, 0]; m.hr = [0, 0, 0]; m.pp = [0, 0, 0, 1];
    if (m.beh && !calm && dt) m.beh(m, m.T, dt);
    if (m.look) { tx = m.look[0]; ty = m.look[1]; }
    else if (r && performance.now() - ptr.t < 2600 && ptr.x >= 0) {
      tx = clamp((ptr.x - r.left - r.width / 2) / (r.width * 1.3 + 120), -1, 1); ty = clamp((ptr.y - r.top - r.height * .42) / (r.height * 1.3 + 150), -1, 1);
    } else {
      if (t > m.nw) { m.nw = t + 1.1 + m.rnd() * 2.6; m.wander = m.rnd() < .4 ? [0, 0] : [m.rnd() * 1.6 - .8, m.rnd() * 1.1 - .45]; }
      tx = m.wander[0]; ty = m.wander[1];
    }
    m.lx.t = tx; m.ly.t = ty; m.lean.t = tx * 5 * m.up;
    var lx = m.lx.step(dt), ly = m.ly.step(dt), lean = m.lean.step(dt), jy = m.jy.step(dt), stv = m.st.step(dt), bx = m.bx.step(dt), by = m.by.step(dt), rot = m.br.step(dt) * m.up, big = m.bs.step(dt), M = {};
    for (var k in m.md) M[k] = m.md[k].step(dt);
    var trem = calm ? 0 : m.shake, qx = trem * Math.sin(t * 61) * 1.5, qy = trem * Math.cos(t * 47) * .8;
    m.lag.t = bx * .6 + lean * .5; var lag = m.lag.step(dt) - m.lag.t;                     // подол догоняет тело
    var br = calm ? 0 : Math.sin(t * 2.3 + m.ph), dr = M.dr, sy = (1 + br * .022 + stv * .055 - dr * .05) * big, sx = (1 - br * .016 - stv * .04 + dr * .035) * big;
    tf(E.bd, 'translate(' + f2(bx + qx) + ' ' + f2(by + jy + dr * 2.5 + qy) + ') translate(50 96) rotate(' + f2(rot) + ') skewX(' + f2(lean) + ') scale(' + sx.toFixed(4) + ' ' + sy.toFixed(4) + ') translate(-50 -96)');
    if (m.box) { m.pp[1] = 96 - (1 + by + jy + dr * 2.5 + qy) / sy - 78 - m.pp[3] * 21.9 - br * .63; m.cut = 94; }   // коробка стоит на полу, как бы дух внутри ни прыгал
    var w1 = calm ? 0 : Math.sin(t * 2.6 + m.ph) * 1.3, w2 = calm ? 0 : Math.sin(t * 2.6 + m.ph + 1.7) * 1.3, b = stv * 3, a = calm ? 0 : Math.sin(t * 2.6 + m.ph) * 1.1, g = clamp(lag * .5, -4, 4), top = f2(8 - b);
    var d = 'M50 ' + top + ' C33 ' + top + ' 24 20 21 38 C19 52 16 68 ' + f2(12.5 + g) + ' 84 C' + f2(11 + g) + ' 91 ' + f2(14 + g) + ' 95.5 ' + f2(20 + g) + ' 95.5 C35 ' + f2(95.5 + w1) + ' 65 ' + f2(95.5 + w2) + ' ' + f2(80 + g) + ' 95.5 C' + f2(86 + g) + ' 95.5 ' + f2(89 + g) + ' 91 ' + f2(87.5 + g) + ' 84 C84 68 81 52 79 38 C76 20 67 ' + top + ' 50 ' + top + 'Z';
    E.hood.forEach(function (e) { e.setAttribute('d', d); });
    E.hem.setAttribute('d', 'M' + f2(14.8 + g) + ' 90.4 C22 ' + f2(92.2 + a) + ' 30 ' + f2(89.4 - a) + ' 38 87.8 C43 86.8 47 88.8 50 90.8 C53 88.8 57 86.8 62 87.8 C70 ' + f2(89.4 + a) + ' 78 ' + f2(92.2 - a) + ' ' + f2(85.2 + g) + ' 90.4');
    op(E.fury, M.a * (.75 + .25 * Math.sin(t * 9)) * (m.fury === undefined ? 0 : m.fury));
    var sc = 1 - clamp(-(jy + by) / 70, 0, .45);
    tf(E.sh, 'translate(' + f2(50 + bx) + ' 100) scale(' + (sc * sx).toFixed(3) + ' ' + sc.toFixed(3) + ') translate(-50 -100)'); op(E.sh, sc * clamp((m.cut - 60) / 40, 0, 1));
    tf(E.face, 'translate(' + f2(lx * 2.8) + ' ' + f2(ly * 2.1 + dr * 1.4) + ')');
    if (t > m.nb) { m.bk = t; m.nb = t + 2 + m.rnd() * 3.4; if (m.rnd() < .18) m.nb = t + .32; }
    var bt = (t - m.bk) / .17, bl = !calm && dt && bt >= 0 && bt < 1 ? Math.sin(bt * PI) : 0, off = clamp(1 - M.h - M.c - M.q - M.s - M.k - M.v - M.t, 0, 1);
    for (var i = 0; i < 2; i++) {
      var wk = clamp(i ? M.wr : M.wl, 0, 1), s = off * (1 - bl) * (1 - wk) * (1 - M.w * .12) * (1 + M.big * .2), gx = lx * 1.2, gy = ly * 1.3, ex = i ? 59.1 : 40.9, pu = 1 + .12 * Math.sin(t * 7);
      E.eo[i].setAttribute('ry', f2(Math.max(.01, 5.3 * s))); E.eo[i].setAttribute('rx', f2(3.9 * (1 + M.big * .16))); op(E.eo[i], s > .04 ? 1 : 0);
      tf(E.hi[i], 'translate(' + f2(gx) + ' ' + f2(gy - M.big * .5) + ')'); op(E.hi[i], s * 1.6 - .5);
      tf(E.lid[i], 'translate(0 ' + f2(-8 + M.l * 8) + ')'); tf(E.lidl[i], 'translate(0 ' + f2(-8 + M.l * 8) + ')'); op(E.lid[i], s > .2 ? M.l * 6 : 0); op(E.lidl[i], s > .2 ? M.l * 3 - .3 : 0);
      op(E.eh[i], Math.max(M.h, wk)); op(E.ec[i], M.c); op(E.eq[i], M.q); op(E.ep[i], M.s); op(E.ek[i], M.k);
      op(E.ev[i], M.v * 2); tf(E.ev[i], 'translate(' + ex + ' 47.4) scale(' + f2(Math.max(.01, M.v * pu)) + ')');
      op(E.es[i], M.t * 2); tf(E.es[i], 'translate(' + ex + ' 46.5) rotate(' + f2(Math.sin(t * 5 + i) * 12) + ') scale(' + f2(Math.max(.01, M.t * (pu + .06))) + ')');
      if (M.s > .02) tf(E.ep[i], 'rotate(' + f2((i ? -1 : 1) * m.spin) + ' ' + ex + ' 46.5)');
      op(E.bl[i], M.bl);
    }
    m.spin += dt * 360; op(E.brw, M.w); op(E.bra, M.a); op(E.brr, M.r);
    tf(E.brr, 'translate(0 ' + f2((1 - M.r) * 4) + ')');
    var hw = 3.9 + M.mw, x0 = f2(50 - hw), x1 = f2(50 + hw), pm = clamp(M.p, 0, 1.4), dp = pm * 7.4;
    E.mo.setAttribute('d', M.z > .05 ? 'M' + x0 + ' ' + f2(56.2 + M.z) + ' q' + f2(hw / 4) + ' ' + f2(-3.4 * M.z) + ' ' + f2(hw / 2) + ' 0 t' + f2(hw / 2) + ' 0 t' + f2(hw / 2) + ' 0 t' + f2(hw / 2) + ' 0' : 'M' + x0 + ' 55.6 Q50 ' + f2(55.6 + M.mc) + ' ' + x1 + ' 55.6');
    op(E.mo, 1 - M.o * 1.5 - pm * 4); op(E.mO, M.o * 2); op(E.mw, (pm - .12) * 6);
    tf(E.mO, 'translate(50 57.6) scale(' + f2(Math.max(.01, M.o)) + ') translate(-50 -57.6)');
    if (pm > .02) {
      E.mpb.setAttribute('d', 'M' + x0 + ' 54.2 Q50 ' + f2(55.4) + ' ' + x1 + ' 54.2 C' + x1 + ' ' + f2(54.2 + dp * .8) + ' ' + f2(50 + hw * .6) + ' ' + f2(54.6 + dp) + ' 50 ' + f2(54.6 + dp) + ' C' + f2(50 - hw * .6) + ' ' + f2(54.6 + dp) + ' ' + x0 + ' ' + f2(54.2 + dp * .8) + ' ' + x0 + ' 54.2Z');
      E.mpt.setAttribute('d', 'M' + f2(50 - hw * .58) + ' ' + f2(54.2 + dp * .82) + ' Q50 ' + f2(54 + dp * .32) + ' ' + f2(50 + hw * .58) + ' ' + f2(54.2 + dp * .82) + ' Q50 ' + f2(55 + dp * 1.06) + ' ' + f2(50 - hw * .58) + ' ' + f2(54.2 + dp * .82) + 'Z');
    }
    var hb = br * .9, L = m.HL.map(function (s) { return s.step(dt); }), R = m.HR.map(function (s) { return s.step(dt); });
    var wv = calm || m.beh ? 0 : 1, rw = wv && (m.pose === 'wave' || m.pose === 'bye') ? Math.sin(t * 10) * 24 : 0, lw = wv && m.pose === 'bye' ? Math.sin(t * 10 + 1.2) * 20 : 0, cb = wv && m.pose === 'cheer' ? Math.sin(t * 7) * 3 : 0;
    var hl = 'translate(' + f2(L[0] + m.hl[0]) + ' ' + f2(L[1] + hb + cb + m.hl[1]) + ') rotate(' + f2(L[2] - lw + m.hl[2]) + ') scale(' + f2(L[3]) + ')', hr = 'translate(' + f2(R[0] + m.hr[0]) + ' ' + f2(R[1] + hb - cb + m.hr[1]) + ') rotate(' + f2(R[2] + rw + m.hr[2]) + ') scale(' + f2(R[3]) + ')';
    E.hL.forEach(function (e) { tf(e, hl); }); E.hR.forEach(function (e) { tf(e, hr); });
    tf(E.prop, 'translate(' + f2(m.pp[0]) + ' ' + f2(m.pp[1] + hb * .7) + ') translate(50 78) rotate(' + f2(m.pp[2]) + ') scale(' + f2(m.pp[3]) + ') translate(-50 -78)');
    var col = m.status ? ST[m.status] : '';
    if (col !== m.col) { m.col = col; E.rn.setAttribute('stroke', col || 'url(#' + m.p + 'r)'); [].forEach.call(m.svg.querySelector('#' + m.p + 'rg').children, function (s) { s.setAttribute('stop-color', col || m.o.acc || '#a9c7ff'); }); }
    op(E.rg, col ? .7 + .3 * Math.sin(t * 3.2) : .55 + .25 * Math.sin(t * 2));
    details(m, E, t, calm);
    E.cut.setAttribute('height', f2(Math.max(0, m.cut + 40)));
    if (m.pt.length) m.pt = m.pt.filter(function (c) {
      var u = m.T - c.t, v = u / c.L; if (v >= 1) { c.e.remove(); return false; }
      var z = c.k ? (1 - Math.exp(-c.k * u)) / c.k : u, s = c.s0 + (c.s1 - c.s0) * ss(0, .3, v);
      if (!c.hold) s *= 1 - ss(.75, 1, v) * .5;
      tf(c.e, 'translate(' + f2(c.x + c.vx * z + Math.sin(u * 3 + c.sp) * c.sw) + ' ' + f2(c.y + c.vy * z + c.g * u * u / 2) + ') rotate(' + f2(c.r + c.vr * u) + ') scale(' + f2(s) + ')'); op(c.e, ss(0, .1, v) * (1 - ss(.65, 1, v))); return true;
    });
  }
  // мелочи у предметов: пар, пламя, страницы, облако, помпон, слёзы
  function details(m, E, t, calm) {
    var T = calm ? 0 : m.T;
    if (E.pg) {
      if (t > m.nf) { m.fs = t; m.nf = t + 3.6 + m.rnd() * 2.4; }
      var d = t - m.fs, f = clamp((d - .15) / .75, 0, 1), e = (1 - Math.cos(f * PI)) / 2;
      tf(E.pg, 'scale(' + (d < 1.3 ? Math.cos(e * PI) : 1).toFixed(3) + ' 1)'); op(E.pg, d < .15 ? d / .15 : d < .9 ? 1 : d < 1.3 ? 1 - (d - .9) / .4 : 0);
    }
    if (E.lens) tf(E.lens, 'translate(' + f2(82 + Math.sin(T * 1.3) * 7) + ' ' + f2(4 + Math.cos(T * 1.7) * 4) + ') rotate(' + f2(Math.sin(T) * 8) + ')');
    if (E.stm) for (var i = 0; i < 3; i++) { var u = (T * .55 + i / 3) % 1, x = 44 + i * 5, y = 65 - u * 7, w = Math.sin(T * 2.4 + i * 2) * 2.2; E.stm.children[i].setAttribute('d', 'M' + x + ' ' + f2(y) + ' q' + f2(2 + w) + ' -2.6 0 -5 t0 -4'); op(E.stm.children[i], hump(u, 0, .3, .5, 1) * .6); }
    if (E.stm) tf(E.stm, 'translate(' + f2(m.pp[0]) + ' ' + f2(m.pp[1]) + ')');
    E.fl1.forEach(function (e, i) { var a = T * 9 + i * 2.1; tf(e, 'translate(0 9) skewX(' + f2(Math.sin(a) * 7) + ') scale(' + f2(1 + Math.sin(a * 1.3) * .07) + ' ' + f2(1 + Math.sin(a * 1.7 + 1) * .13) + ') translate(0 -9)'); });
    if (E.cld) tf(E.cld, 'translate(' + f2(50 + Math.sin(T * 1.1) * 3) + ' -3)');
    if (E.pom) tf(E.pom, 'translate(' + f2(m.lean.vel * .05 - m.st.v * 1.5) + ' ' + f2(Math.sin(T * 2.3) * .8 + m.st.v * 2) + ')');
    E.ear.forEach(function (e, i) { tf(e, 'rotate(' + f2((Math.sin(T * 1.7 + i) > .93 ? Math.sin(T * 30) * 5 : 0)) + ' 20 16)'); });
    E.rv.forEach(function (e) { e.setAttribute('stroke-dashoffset', f2(-T * 26)); });
    if (E.scr) op(E.scr, .65 + .2 * Math.sin(T * 13) * Math.sin(T * 5.3));
    if (E.blm) tf(E.blm, 'translate(0 -3) rotate(' + f2(Math.sin(T * 2) * 9) + ')');
  }
  var act = false, crowd = 0;
  function loop(dt, t) {
    var live = 0, many = crowd > 3;                               // кукол на экране много — каждой хватает 30 кадров в секунду
    rigs = rigs.filter(function (m) {
      m.acc += dt; if (many && m.acc < .028 && m.vis && m.svg.isConnected) { live++; return true; }
      var r = tick(m, m.acc, t); m.acc = 0; if (r !== 'gone' && m.vis && !(m.o.still && m.drawn > 30)) live++; return r !== 'gone'; });
    crowd = live;
    if (!live) { act = false; return false; }
  }
  function wake() {
    if (act) return;
    act = true;
    if (window.RunaFx) { RunaFx.run(loop); return; }
    var last = performance.now();
    (function f(now) { var r = loop(Math.min(.05, (now - last) / 1000), now / 1000); last = now; if (r !== false) requestAnimationFrame(f); })(last);
  }

  // ---------- сценки стикеров. P — длина цикла, s — доля цикла; пружины дают замах и отскок сами ----------
  var C = { blue: '#a9c7ff', rose: '#ff9db2', red: '#ff7468', green: '#7be39a', gold: '#ffdf85', violet: '#c3a6ff', pale: '#f4f7ff', dim: '#8fa0c4' };
  var wave = function (x, n) { return Math.sin(x * PI * 2 * n); };
  var STICKER = {
    1: { pose: 'wave', mood: 'happy', acc: C.blue, beh: function (m, T) {       // привет
      var s = m.at(2.8, [[.12, function () { m.setMood('cheer'); m.st.vel += 2; }], [.3, function () { m.emit({ fill: '#dfe9ff', x: 103, y: 30, vx: 10, vy: -14, k: 2, s1: 1.1, life: .8 }); m.emit({ fill: C.blue, x: 106, y: 48, vx: 14, vy: 2, k: 2, s1: .8, life: .9 }); }], [1.6, function () { m.setMood('happy'); }]]);
      var on = hump(s, .02, .1, .5, .62); m.hr = [on * 2, on * -8, on * (wave(s, 7) * 30 - 6)]; m.br.t = on * -3.4 + wave(s, 7) * on * .8; m.look = [.15, -.05]; } },
    2: { pose: 'cheer', mood: 'cheer', acc: C.rose, beh: function (m, T) {       // радость
      var s = m.at(1.5, [[.04, function () { m.st.vel -= 9; }], [.2, function () { m.jump(1.05); m.fxBurst(SPARK, [C.rose, '#ffd9e1', C.gold], 3, .9, 34, 20); }], [.86, function () { m.st.vel -= 8; }]]);
      var up = hump(s, .08, .2, .4, .6); m.hl = [up * 2, 14 - up * 20, up * -18]; m.hr = [-up * 2, 14 - up * 20, up * 18]; m.look = [0, -.1]; } },
    3: { pose: 'hug', mood: 'love', prop: 'heart', acc: C.rose, beh: function (m, T) {       // люблю
      var s = m.at(1.5, [[.1, function () { m.st.vel += 1.6; }], [.42, function () { m.st.vel += 1.2; var l = m.rnd() < .5; m.emit({ d: HEART, fill: '#ff7a98', x: l ? 14 : 86, y: 34, vx: l ? -5 : 5, vy: -17, s0: .2, s1: .85, life: 2, sway: 2.4, rot: l ? -12 : 12 }); }]]);
      var b = hump(s, .04, .1, .12, .24) * .17 + hump(s, .25, .31, .33, .48) * .12; m.pp = [0, 0, 0, 1 + b]; m.hl = [-b * 15, 0, 0]; m.hr = [b * 15, 0, 0]; m.br.t = wave(T / 4, 1) * 2.6; m.look = [0, .05]; } },
    4: { pose: 'belly', mood: 'laugh', acc: C.blue, beh: function (m, T) {       // смех
      m.at(.24, [[0, function () { m.st.vel += m.pt.length % 2 ? 2.6 : 2; }]]); m.at(.72, [[.1, function () { m.emit({ d: DROP, fill: '#9ec4ff', x: 29, y: 46, vx: -26, vy: -20, g: 70, s1: .75, rot: 40, life: .9 }); }], [.4, function () { m.emit({ d: DROP, fill: '#9ec4ff', x: 71, y: 46, vx: 26, vy: -20, g: 70, s1: .75, rot: -40, life: .9 }); }]]);
      var s = m.at(3.2, []), back = hump(s, .1, .25, .55, .75); m.br.t = back * -9 + wave(T, 4) * 1.6; m.hr = [back * 15, back * -2 - Math.abs(wave(T, 2)) * back * 13, back * 20]; m.look = [0, -.3 * back]; } },
    5: { pose: 'thumb', mood: 'happy', acc: C.green, beh: function (m, T) {       // класс
      var s = m.at(2.4, [[.1, function () { m.st.vel -= 5; }], [.42, function () { m.HR[3].vel += 8; m.st.vel += 4; m.fxBurst(SPARK, [C.green, '#d9ffe2'], 4, .55, 26, 44, 92); }]]);
      var w = hump(s, .02, .12, .15, .22), o = ss(.17, .24, s) * (1 - ss(.86, .97, s)); m.hr = [-w * 7 - (1 - o) * 4, w * 10 + (1 - o) * 12, w * -24 + o * 4]; m.br.t = o * 3 - w * 4; m.look = [.2 * o, 0]; } },
    6: { pose: 'cross', mood: 'no', prop: 'cross', acc: C.red, beh: function (m, T) {       // нет
      var s = m.at(2.6, [[.1, function () { m.st.vel -= 3; }]]), on = hump(s, .05, .12, .6, .72); m.lx.k = 260; m.look = [wave(s, 4.5) * on * 1.3, .1]; m.br.t = wave(s, 4.5) * on * 4; m.bx.t = wave(s, 4.5) * on * 1.6; var x = 1 + Math.max(0, wave(s, 4.5)) * on * .22; m.E.xx.setAttribute('transform', 'translate(99 10) scale(' + f2(x) + ') translate(-99 -10)'); } },
    7: { pose: 'low', mood: 'wow', prop: 'rays', acc: C.pale, beh: function (m, T) {       // шок
      var s = m.at(2.8, [[.24, function () { m.st.vel -= 12; }], [.42, function () { m.setMood('shock'); m.setPose('cheeks'); m.jump(.95); m.st.vel += 12; }], [2.3, function () { m.setMood('wow'); m.setPose('low'); }]]);
      var on = hump(s, .15, .2, .6, .74); op(m.E.ray, on); m.E.ray.setAttribute('transform', 'translate(50 34) scale(' + f2(.86 + .2 * ss(.15, .3, s)) + ') translate(-50 -34)'); m.shake = on * .5; m.look = [0, 0]; } },
    8: { pose: 'low', mood: 'sad', prop: 'cloud', acc: C.dim, beh: function (m, T) {       // грусть
      m.at(.3, [[0, function () { m.emit({ d: 'M0 -3.4 V3.4', line: '#8fb9f5', lw: 1.9, x: 36 + m.rnd() * 30, y: 5, vy: 8, g: 150, s0: .8, s1: 1, life: .36, hold: 1 }); }]]);
      m.at(3.4, [[.9, function () { m.emit({ d: DROP, fill: '#a9c7ff', x: 38.5, y: 54, vy: 3, g: 12, s0: .2, s1: .78, life: 1.8 }); }], [2.2, function () { m.st.vel += 3; }], [2.5, function () { m.st.vel += 2.4; }]]); m.look = [wave(T / 7, 1) * .25, .6]; m.by.t = 1; } },
    9: { pose: 'fists', mood: 'angry', acc: C.red, beh: function (m, T) {       // злость
      var s = m.at(1.8, [[.3, function () { m.st.vel -= 7; }], [.5, function () { m.emit({ d: PUFF, fill: '#dfe3ee', line: INK, lw: 1.1, x: 20, y: 22, vx: -34, vy: -18, k: 2.4, s0: .4, s1: 1.3, life: 1.1 }); m.emit({ d: PUFF, fill: '#dfe3ee', line: INK, lw: 1.1, x: 80, y: 22, vx: 34, vy: -18, k: 2.4, s0: .4, s1: 1.3, life: 1.1 }); }]]);
      m.fury = .5 + .5 * hump(s, .05, .28, .5, .9); m.shake = .25 + .55 * hump(s, .1, .25, .4, .6); var a = Math.abs(wave(T, 1.7)); m.hl = [0, -a * 6, 0]; m.hr = [0, -Math.abs(wave(T + .15, 1.7)) * 6, 0]; m.look = [0, .25]; } },
    10: { pose: 'nap', mood: 'sleep', prop: 'night', acc: '#7f8db0', beh: function (m, T) {       // сон
      var s = m.at(3.6, [[.5, function () { m.emit({ d: ZED, line: '#c6d6f5', lw: 2, x: 72, y: 12, vx: 8, vy: -9, s0: .4, s1: .8, life: 2, sway: 2 }); }], [1.1, function () { m.emit({ d: ZED, line: '#c6d6f5', lw: 2, x: 78, y: 8, vx: 9, vy: -9, s0: .4, s1: 1.1, life: 2.2, sway: 2 }); }]]);
      m.look = [wave(T / 7.2, 1) * .5, .45]; m.br.t = wave(T / 7.2, 1) * 4.5; m.bs.t = 1 + wave(s, 1) * .022; } },
    11: { pose: 'think', mood: 'think', prop: 'bubble', acc: C.blue, beh: function (m, T) {       // думаю
      var s = m.at(3.6, [[2.6, function () { m.nod(.8); }]]), k = m.E.thk.children, d = m.E.tdt.children; m.look = [1.1, -1.7]; m.br.t = 2;
      for (var i = 0; i < 3; i++) { op(k[i], hump(s, .03 + i * .06, .08 + i * .06, .92, .98)); op(d[i], hump(s, .3 + i * .11, .34 + i * .11, .88, .92)); d[i].setAttribute('cy', f2(-4.8 - Math.max(0, wave(s * 4 - i * .12, 1)) * 2)); } m.hr = [0, wave(s, 3) * 1.4, wave(s, 3) * 5]; } },
    12: { pose: 'wave', mood: 'focus', acc: C.blue, beh: function (m, T) {       // подмигнуть
      var s = m.at(2.6, [[.55, function () { m.setMood('wink'); m.st.vel -= 3; }], [.72, function () { m.emit({ fill: '#fff', x: 93, y: 27, vx: 10, vy: -12, k: 2, s0: .2, s1: 1.5, vr: 70, life: .9 }); m.emit({ fill: C.gold, x: 102, y: 36, vx: 10, vy: -3, k: 2, s0: .2, s1: .8, vr: 70, life: .8 }); }], [1.6, function () { m.setMood('focus'); }]]);
      var o = hump(s, .17, .25, .58, .72); m.br.t = o * 6; m.look = [.1 + o * .3, -.05]; m.hr = [-o * 3, 10 - o * 12, o * -26]; } },
    13: { pose: 'low', mood: 'dizzy', acc: C.violet, beh: function (m, T) {       // голова кружится
      if (!m.orb) m.orb = [C.gold, C.violet, C.pale].map(function (c, i) { var e = document.createElementNS(NS, 'path'); e.setAttribute('d', STAR5); e.setAttribute('fill', c); e.setAttribute('stroke', INK); e.setAttribute('stroke-width', 1.3); m.E.fx.append(e); return e; });
      m.orb.forEach(function (e, i) { var a = T * 2.9 + i * PI * 2 / 3, z = Math.sin(a); e.setAttribute('transform', 'translate(' + f2(50 + m.br.v * 1.3 + Math.cos(a) * 35) + ' ' + f2(4 + z * 9) + ') rotate(' + f2(T * 90) + ') scale(' + f2(.78 + z * .26) + ')'); op(e, .72 + z * .28); });
      m.br.t = wave(T / 2.2, 1) * 9; m.bx.t = wave(T / 2.2 + .2, 1) * 4; m.look = [wave(T / 2.2, 1) * .6, wave(T / 2.2 + .25, 1) * .4]; m.hl = [0, 0, wave(T / 2.2, 1) * 14]; m.hr = [0, 0, wave(T / 2.2, 1) * 14]; } },
    14: { pose: 'cheeks', mood: 'joy', acc: C.gold, beh: function (m, T) {       // восторг
      var s = m.at(2.4, [[.9, function () { m.st.vel -= 9; }], [1.06, function () { m.setPose('cheer'); m.jump(1.1); [[-26, C.gold], [0, '#fff3c4'], [26, C.gold]].forEach(function (a) { m.emit({ d: STAR5, fill: a[1], line: INK, lw: 1, x: 50 + a[0], y: 14, vx: a[0] * 1.6, vy: -62, g: 70, s0: .2, s1: 1.1, vr: a[0] * 7, life: 1.2 }); }); }], [1.9, function () { m.setPose('cheeks'); m.st.vel -= 5; }]]);
      m.shake = hump(s, .02, .1, .34, .42) * .45; m.look = [0, -.2]; } },
    15: { pose: 'shh', mood: 'hush', acc: C.blue, beh: function (m, T) {       // тсс
      var s = m.at(4, [[.2, function () { m.lx.vel += 2; }]]); m.look = s < .42 ? [-.95, .05] : s < .84 ? [.95, .05] : [0, 0]; m.br.t = s < .42 ? -3 : s < .84 ? 3 : 0;
      m.hr = [0, hump(s, .84, .88, .9, .97) * -3.4, 0]; op(m.E.rn, .45 + .55 * hump(s, .8, .88, .95, 1)); } },
    16: { pose: 'wave', mood: 'happy', acc: C.blue, beh: function (m, T) {       // пока: машет и рассыпается снизу вверх
      var s = m.at(4, [[3.5, function () { m.st.vel += 9; }]]), g = ss(.44, .74, s), on = hump(s, .02, .07, .36, .44); m.hr = [0, -on * 4, on * wave(s, 11) * 28]; m.br.t = on * -2.5; m.cut = 104 - g * 112; m.look = [.1, 0];
      if (s > .86) m.cut = 104 - 112 * (1 - ss(.86, .93, s)); if (s < .44 || s > .93) m.cut = 130; if (s > .44 && s < .74 && m.T - (m.ds || 0) > .026) { m.ds = m.T; var w = m.cut > 50 ? 37 : 28; m.emit({ d: 'M-2.3 -2.3H2.3V2.3H-2.3Z', fill: m.rnd() < .35 ? C.blue : '#7d7f98', x: 50 + (m.rnd() * 2 - 1) * w, y: m.cut, vx: (m.rnd() - .5) * 26, vy: -14 - m.rnd() * 22, s0: 1, s1: .5, life: 1.3, vr: 90 }); } } },
    17: { pose: 'cup', mood: 'focus', prop: 'cup', acc: '#ffc98f', beh: function (m, T) {       // чай
      var s = m.at(4.2, [[1.1, function () { m.setMood('bliss'); }], [2.5, function () { m.st.vel += 2.5; }], [3.6, function () { m.setMood('focus'); }]]), u = hump(s, .2, .32, .48, .6);
      m.pp = [0, -u * 13, u * -7, 1]; m.hl = [0, -u * 13, u * -6]; m.hr = [0, -u * 13, u * -6]; m.look = [0, .45 - u * .6]; m.br.t = u * -2.5; } },
    18: { pose: 'hug', mood: 'focus', prop: 'lock', acc: C.gold, beh: function (m, T) {       // секрет: замок закрылся
      var s = m.at(3, [[.98, function () { m.st.vel -= 8; m.setMood('happy'); [[-1, 66], [1, 66], [-1, 84], [1, 84]].forEach(function (a) { m.emit({ fill: a[1] > 70 ? C.gold : '#fff6d6', x: 50 + a[0] * 22, y: a[1], vx: a[0] * 62, vy: a[1] - 92, k: 3, s0: .2, s1: 1.1, vr: 120, life: .9 }); }); }], [2.5, function () { m.setMood('focus'); }]]);
      var o = 1 - hump(s, .28, .33, .86, .94); m.E.shk.setAttribute('transform', 'translate(0 ' + f2(-5.6 * o) + ') rotate(' + f2(-13 * o) + ' 7.6 -4)'); var k = hump(s, .24, .3, .32, .4); m.pp = [0, k * 2, 0, 1 + k * .06]; m.hl = [k * 3, 0, 0]; m.hr = [-k * 3, 0, 0]; m.look = [0, .6 - ss(.33, .42, s) * .6]; } },
    19: { pose: 'hold', mood: 'focus', prop: 'letter', acc: C.violet, beh: function (m, T) {       // письмо: подбросил и поймал
      var s = m.at(2.8, [[.5, function () { m.st.vel -= 6; }], [.68, function () { m.st.vel += 7; m.setMood('cheer'); }], [1.56, function () { m.st.vel -= 7; }], [2.3, function () { m.setMood('focus'); }]]), u = clamp((s - .24) / .32, 0, 1), h = 4 * u * (1 - u), d = hump(s, .14, .22, .23, .27);
      m.pp = [0, -h * 62 + d * 4, u * 360, 1]; m.hl = [-h * 12, d * 4 - h * 16, -h * 25]; m.hr = [h * 12, d * 4 - h * 16, h * 25]; m.look = [0, .4 - h * 1.5]; } },
    20: { pose: 'hold', mood: 'happy', prop: 'onion', acc: C.violet, beh: function (m, T) {       // tor: три кольца вокруг луковицы
      var s = m.at(3, [[.3, function () { m.st.vel += 2; }]]);
      if (!m.orb) m.orb = [0, 1, 2].map(function () { var e = document.createElementNS(NS, 'ellipse'); e.setAttribute('fill', 'none'); e.setAttribute('stroke', '#c9a6ff'); m.E.prop.parentNode.insertBefore(e, m.E.prop); return e; });
      m.orb.forEach(function (e, i) { var u = (s + i / 3) % 1; e.setAttribute('cx', 50); e.setAttribute('cy', 79); e.setAttribute('rx', f2(13 + u * 27)); e.setAttribute('ry', f2(13 + u * 18)); e.setAttribute('stroke-width', f2(2.8 - u * 2)); op(e, hump(u, .05, .2, .4, 1) * .85); });
      m.pp = [0, wave(s, 1) * -1.6, wave(s, 1) * 5, 1 + Math.max(0, wave(s, 3)) * .045]; m.br.t = wave(s, 1) * -2.4; } },
    21: { pose: 'idle', mood: 'cool', prop: 'shades', acc: '#8fd6ff', beh: function (m, T) {       // круто: очки сами садятся на место
      var s = m.at(3.6, [[.06, function () { m.setPose('low'); }], [.72, function () { m.ly.vel += 7; m.st.vel -= 5; }], [1.1, function () { m.setPose('thumb'); m.emit({ fill: '#fff', x: 41, y: 42, vx: 0, vy: 0, s0: .2, s1: 1.9, vr: 60, life: .9 }); }]]), y = s < .2 ? -62 * Math.pow(1 - s / .2, 1.6) : 0, out = ss(.93, 1, s);
      m.E.gls.setAttribute('transform', 'translate(0 ' + f2(y - out * 62) + ') rotate(' + f2(y * .5) + ' 50 46)'); op(m.E.gls, s < .03 ? 0 : 1 - out); m.br.t = s > .3 && s < .9 ? 4 + wave(T, .8) * 1.5 : 0; m.look = [s < .2 ? 0 : .25, s < .2 ? -.6 : 0]; } },
    22: { pose: 'fists', mood: 'happy', prop: 'phones', acc: C.rose, beh: function (m, T) {       // танец
      var b = T * 2.2, s = m.at(1 / 1.1, [[0, function () { m.st.vel -= 5; }], [.4545, function () { m.st.vel -= 5; var l = m.rnd() < .5; m.emit({ d: NOTE, fill: l ? C.rose : C.blue, line: INK, lw: 1, x: l ? 10 : 90, y: 28, vx: l ? -9 : 9, vy: -20, s0: .3, s1: 1.1, life: 1.5, sway: 3 }); }]]);
      var w = Math.sin(b * PI); m.br.t = w * 8; m.bx.t = w * 5; m.hl = [0, -Math.max(0, w) * 20, -w * 10]; m.hr = [0, -Math.max(0, -w) * 20, -w * 10]; m.look = [w * .5, 0]; } },
    23: { pose: 'cheer', mood: 'cheer', prop: 'party', acc: C.gold, beh: function (m, T) {       // праздник
      var s = m.at(2.4, [[.12, function () { m.st.vel -= 8; }], [.28, function () { m.jump(1); var c = [C.rose, C.gold, C.blue, C.green, C.violet]; for (var i = 0; i < 16; i++) { var a = -PI / 2 + (i - 7.5) * .17; m.emit({ d: i % 3 ? 'M-2.2 -1.3H2.2V1.3H-2.2Z' : 'M0 -1.9A1.9 1.9 0 1 1 -.1 -1.9Z', fill: c[i % 5], x: 50, y: 20, vx: Math.cos(a) * 125, vy: Math.sin(a) * 105 - 12, k: 1.7, g: 62, s0: .5, s1: 1, rot: i * 40, vr: 260, life: 1.9, sway: 2 }); } }]]), u = hump(s, .08, .16, .5, .7); m.hl = [0, 10 - u * 14, -u * 12]; m.hr = [0, 10 - u * 14, u * 12]; m.br.t = wave(s, 2) * 2.4; } },
    24: { pose: 'eat', mood: 'chew', prop: 'corn', acc: C.red, beh: function (m, T) {       // попкорн
      var s = m.at(1.9, [[.62, function () { m.setMood('wow'); }], [.86, function () { m.setMood('chew'); m.st.vel -= 2.4; }], [.34, function () { m.emit({ d: PUFF, fill: '#fff1c4', line: '#a5762a', lw: .9, x: 58, y: 64, vx: 14, vy: -40, g: 130, s0: .5, s1: .55, vr: 200, life: .8 }); }]]), u = hump(s, .16, .36, .44, .6);
      m.hr = [-u * 13, -u * 22, -u * 30]; m.look = [.25 * wave(T / 4, 1), -.25]; m.bx.t = wave(T / 4, 1) * 1; if (s > .5) m.md.mc.t = 1 + wave(s, 8) * 2; } },
    25: { pose: 'edge', mood: 'scared', prop: 'box', acc: '#e2b274', beh: function (m, T) {       // прячусь в коробке
      var s = m.at(4, [[.9, function () { m.setMood('worried'); }], [3.1, function () { m.setMood('scared'); m.st.vel -= 4; }]]), up = hump(s, .1, .2, .74, .79); m.by.t = 58 - up * 57; var y = m.by.v;
      m.pp = [0, 0, 0, 1.18]; m.hl = [-3, -y - 3, 0]; m.hr = [3, -y - 3, 0]; m.HL[3].t = m.HR[3].t = up > .3 ? 1.06 : .01; m.look = s < .44 ? [-.9, -.1] : [.9, -.1]; } },
    26: { pose: 'hold', mood: 'smug', prop: 'fire', acc: '#ff9a56', beh: function (m, T) {       // сжечь
      var s = m.at(3.4, [[2.5, function () { m.setMood('happy'); }], [3.3, function () { m.setMood('smug'); }]]), f = hump(s, .1, .22, .62, .78), y = 14 - ss(.16, .7, s) * 30; m.at(.16, [[0, function () { if (f > .4) m.emit({ d: 'M0 -1.3A1.3 1.3 0 1 1 -.1 -1.3Z', fill: m.rnd() < .5 ? '#ffb347' : '#ff6a3d', x: 38 + m.rnd() * 24, y: 62, vx: (m.rnd() - .5) * 18, vy: -34, s0: 1, s1: .5, life: 1.1, sway: 3 }); }]]);
      m.E.brn.setAttribute('d', 'M-20 -30H20V' + f2(s > .95 ? 30 : y) + ' L12 ' + f2(s > .95 ? 30 : y - 3) + ' L6 ' + f2(s > .95 ? 30 : y + 1.4) + ' L-1 ' + f2(s > .95 ? 30 : y - 3.4) + ' L-8 ' + f2(s > .95 ? 30 : y + 1) + ' L-14 ' + f2(s > .95 ? 30 : y - 2.4) + ' L-20 ' + f2(s > .95 ? 30 : y) + 'Z'); m.E.flm.setAttribute('transform', 'translate(0 ' + f2(10 - ss(.16, .7, s) * 9) + ') scale(' + f2(Math.max(.01, f)) + ')'); m.look = [0, .5]; } },
    27: { pose: 'low', mood: 'cry', prop: 'tears', acc: '#8fc3ff', beh: function (m, T) {       // рыдаю
      var s = m.at(2.4, [[.1, function () { m.st.vel += 5; }], [1.1, function () { m.st.vel -= 5; }]]); m.at(.2, [[0, function () { var l = m.rnd() < .5; m.emit({ d: DROP, fill: '#9ec9ff', x: l ? 34 : 66, y: 58, vx: l ? -32 - m.rnd() * 14 : 32 + m.rnd() * 14, vy: -26, g: 120, s0: .3, s1: .7, rot: l ? 50 : -50, life: .85 }); }]]);
      m.shake = .35; m.br.t = wave(s, 1) * 5; m.look = [wave(s, 1) * .3, -.35]; m.hl = [0, -Math.abs(wave(T, 2)) * 5, 0]; m.hr = [0, -Math.abs(wave(T + .12, 2)) * 5, 0]; } },
    28: { pose: 'open', mood: 'happy', acc: C.rose, beh: function (m, T) {       // обнимаю: тянется к тебе
      var s = m.at(3, [[.7, function () { m.setMood('squeeze'); m.setPose('hug'); m.st.vel -= 4; }], [1, function () { m.emit({ d: HEART, fill: '#ff7a98', x: 50, y: 4, vy: -12, s0: .2, s1: 1.15, life: 1.3 }); }], [2.1, function () { m.setMood('happy'); m.setPose('open'); }]]), c = hump(s, .2, .3, .64, .76); m.bs.t = 1 + c * .12; m.br.t = c * wave(s, 3) * 4; m.hl = [c * 8, (1 - c) * wave(T, 1.2) * 4, 0]; m.hr = [-c * 8, (1 - c) * wave(T, 1.2) * 4, 0]; m.look = [0, 0]; } },
    29: { pose: 'low', mood: 'flat', acc: C.dim, beh: function (m, T) {       // фейспалм
      var s = m.at(3.2, [[.55, function () { m.setPose('palm'); m.setMood('sleep'); }], [.68, function () { m.st.vel -= 6; m.ly.vel += 5; }], [2.6, function () { m.setPose('low'); m.setMood('flat'); }]]), o = hump(s, .3, .38, .7, .8); m.look = [wave(s, 3.5) * o * .7, .35]; m.br.t = wave(s, 3.5) * o * 3.4; m.hr = [wave(s, 3.5) * o * 2, 0, 0]; } },
    30: { pose: 'give', mood: 'happy', prop: 'flower', acc: C.rose, beh: function (m, T) {       // цветок
      var s = m.at(3, [[.5, function () { m.setMood('squeeze'); }], [1.4, function () { m.setMood('happy'); m.emit({ fill: '#ffd6e6', x: 84, y: 46, vx: 9, vy: -12, s0: .2, s1: 1, life: 1, vr: 60 }); }]]), g = hump(s, .1, .25, .6, .8); m.pp = [g * 7 - 1, -g * 7, g * 9, 1]; m.hr = [g * 7 - 1, -g * 7, g * 9]; m.br.t = -3 + g * 7; m.look = [.5 - g * .5, .2]; } },
    31: { pose: 'type', mood: 'focus', prop: 'laptop', acc: '#8dffc4', beh: function (m, T) {       // работаю
      var s = m.at(4, [[2.9, function () { m.setMood('happy'); m.st.vel += 4; m.fxBurst(SPARK, ['#8dffc4', '#dffff0'], 4, .6, 26, 62); }], [3.9, function () { m.setMood('focus'); }]]), on = s < .68 ? 1 : 0; m.hl = [0, -Math.max(0, wave(T, 4.2)) * 5 * on, 0]; m.hr = [0, -Math.max(0, wave(T + .11, 4.2)) * 5 * on, 0]; m.look = on ? [wave(T / 1.4, 1) * .7, .75] : [0, 0]; m.by.t = on ? 1.4 : 0; } },
    32: { pose: 'beg', mood: 'beg', acc: C.rose, beh: function (m, T) {       // пожалуйста
      var s = m.at(2.6, [[.5, function () { m.st.vel += 3; }], [1.5, function () { m.emit({ fill: '#fff', x: 32, y: 36, s0: .2, s1: .9, life: .8, vr: 50 }); m.emit({ fill: '#fff', x: 69, y: 34, s0: .2, s1: .9, life: .9, vr: 50 }); }]]), k = wave(s, 3) * hump(s, .05, .15, .5, .62); m.hl = [0, k * 3, 0]; m.hr = [0, k * 3, 0]; m.br.t = 4.5 * wave(s, .5); m.look = [0, -.55]; } },
    33: { pose: 'shield', mood: 'focus', prop: 'shield', acc: '#8ff0ff', beh: function (m, T) {       // защита: стрелы отскакивают
      var s = m.at(2.6, [.1, .42].map(function (at, i) { var l = i ? 1 : -1; return [at * 2.6, function () { m.emit({ d: 'M-5 0 H5 M2 -3 L5 0 L2 3', line: '#ff7468', lw: 2.4, x: 50 + l * 62, y: 66, vx: -l * 135, s0: 1, s1: 1, rot: i ? 180 : 0, life: .36, hold: 1 }); }]; }).concat([.1, .42].map(function (at, i) { var l = i ? 1 : -1; return [at * 2.6 + .3, function () { m.br.vel += -l * 40; m.st.vel -= 3; [-1, 0, 1].forEach(function (k) { m.emit({ fill: k ? '#8ff0ff' : '#fff', x: 50 + l * 17, y: 70, vx: l * (40 + Math.abs(k) * -12), vy: k * 40 - 12, k: 3, s0: .3, s1: 1.1, vr: 160, life: .6 }); }); }]; }), [[1.9, function () { m.setMood('wink'); }], [2.5, function () { m.setMood('focus'); }]]));
      m.look = s < .3 ? [-.8, .2] : s < .62 ? [.8, .2] : [0, 0]; var h = hump(s, .2, .23, .24, .34) + hump(s, .52, .55, .56, .66); m.pp = [0, -h * 2, 0, 1 + h * .1]; } },
    34: { pose: 'hold', mood: 'calm', prop: 'paper', acc: C.blue, beh: function (m, T) {       // новости
      var s = m.at(5, [[2.6, function () { m.setMood('wow'); m.st.vel += 5; }], [3.7, function () { m.setMood('laugh'); }], [4.8, function () { m.setMood('calm'); }]]); m.look = s < .5 ? [wave(s, 4) * .7, .75] : [0, s < .74 ? -.1 : .3]; var u = hump(s, .5, .55, .7, .76); m.pp = [0, u * 7, u * 2, 1]; m.hl = [0, u * 7, 0]; m.hr = [0, u * 7, 0]; } },
    35: { pose: 'scared', mood: 'scared', lens: true, acc: C.dim, beh: function (m, T) {       // под лупой
      var s = m.at(4, [[1.9, function () { m.setMood('worried'); }], [3, function () { m.setMood('scared'); m.st.vel -= 6; }]]); m.shake = .15 + .45 * hump(s, .74, .78, .9, 1); m.look = [.75 + Math.sin(T * 1.3) * .2, -.8]; m.bx.t = -3; m.br.t = -3; m.by.t = 1.5; } },
    36: { pose: 'cheeks', mood: 'happy', prop: 'ears', acc: C.rose, beh: function (m, T) {       // мяу
      var s = m.at(2.8, [[1.1, function () { m.setMood('wink'); m.st.vel += 3; m.emit({ d: HEART, fill: '#ff9db2', x: 88, y: 30, vx: 6, vy: -14, s0: .2, s1: 1, life: 1.3, sway: 2 }); }], [2, function () { m.setMood('happy'); }]]), p = hump(s, .08, .16, .34, .42); m.br.t = wave(s, 1) * 5; m.hl = [0, p * wave(s, 8) * 4, p * 22]; m.hr = [0, p * wave(s + .06, 8) * 4, p * -22]; m.look = [wave(s, 1) * .3, 0]; } },
    37: { pose: 'idle', mood: 'smug', prop: 'crown', acc: C.gold, beh: function (m, T) {       // король: корона падает на место
      var s = m.at(3.6, [[.02, function () { m.setMood('wow'); m.setPose('low'); }], [.74, function () { m.st.vel -= 8; m.setMood('smug'); }], [1.2, function () { m.setPose('thumb'); m.emit({ fill: '#fff', x: 50, y: -8, s0: .2, s1: 1.7, vr: 60, life: 1 }); }], [2, function () { m.emit({ fill: '#fff3c4', x: 68, y: 2, s0: .2, s1: 1.2, vr: 60, life: .9 }); }]]), y = s < .2 ? -60 * Math.pow(1 - s / .2, 1.6) : 0, out = ss(.94, 1, s);
      tf(m.E.crw, 'translate(0 ' + f2(y - out * 50) + ') rotate(' + f2(y * .4) + ' 50 8)'); op(m.E.crw, s < .03 ? 0 : 1 - out); m.look = s < .2 ? [0, -1] : [.2, 0]; m.br.t = s > .32 && s < .92 ? 4 : 0; } },
    38: { pose: 'idle', mood: 'calm', acc: C.green, beh: function (m, T) {       // ага: кивает
      var s = m.at(2.4, [[.3, function () { m.setMood('bliss'); m.st.vel -= 5; }], [.75, function () { m.st.vel -= 5; }], [1.6, function () { m.setMood('calm'); }]]), n = hump(s, .1, .17, .2, .28) + hump(s, .29, .36, .39, .48); m.by.t = n * 3; m.look = [0, n * 1.6]; m.hl = [n * 2, -n * 3, 0]; m.hr = [-n * 2, -n * 3, 0]; } },
    39: { pose: 'edge', mood: 'cheer', prop: 'box', acc: C.gold, beh: function (m, T) {       // сюрприз из коробки
      var s = m.at(3.6, [[1, function () { m.setPose('cheer'); m.by.vel -= 120; var c = [C.rose, C.gold, C.blue, C.green, C.violet]; for (var i = 0; i < 14; i++) { var a = -PI / 2 + (i - 6.5) * .19; m.emit({ d: i % 3 ? 'M-2.2 -1.3H2.2V1.3H-2.2Z' : 'M0 -1.9A1.9 1.9 0 1 1 -.1 -1.9Z', fill: c[i % 5], x: 50, y: 30, vx: Math.cos(a) * 120, vy: Math.sin(a) * 110 - 10, k: 1.7, g: 64, s0: .5, s1: 1, rot: i * 40, vr: 260, life: 1.8, sway: 2 }); } }], [3, function () { m.setPose('edge'); }]]), up = s > .28 && s < .84;
      m.by.t = up ? -13 : 58; var y = m.by.v, j = hump(s, .02, .12, .22, .28); m.pp = [wave(s, 16) * j * 1.2, 0, wave(s, 16) * j * 2, 1.18]; m.HL[3].t = m.HR[3].t = up ? 1.14 : .01; m.hl = m.hr = [0, up ? wave(T, 3) * 2 : -y, 0]; } },
    40: { pose: 'shrug', mood: 'dunno', acc: C.blue, beh: function (m, T) {       // не знаю
      var s = m.at(2.8, [[.3, function () { m.st.vel += 5; }]]), u = hump(s, .1, .2, .6, .74); m.hl = [-u * 3, 12 - u * 14, -u * 16]; m.hr = [u * 3, 12 - u * 14, u * 16]; m.br.t = u * 5; m.by.t = -u * 2; m.look = [.5 - u * .2, -.5 * u]; } }
  };
  function sticker(host, n, o) {
    var S = STICKER[n]; if (!S) return null;
    o = o || {};
    return create(host, { pose: S.pose, mood: S.mood, prop: S.prop, acc: S.acc, beh: S.beh, lens: S.lens, noTap: o.noTap, onTap: o.onTap, seed: o.seed });
  }
  window.RunaRig = { create: create, sticker: sticker, has: function (n) { return !!STICKER[n]; }, POSE: POSE, MOOD: MOOD, ST: ST };
})();
