// Маскот-кукла: дух в капюшоне собран из деталей (капюшон, лицо, глаза, рот, руна, варежки), каждая движется сама.
// Дышит, моргает, следит глазами за пальцем, прыгает с отскоком. Стикеры — та же кукла с позой, настроением и поведением.
// Номера стикеров (stickers/pack.js) не меняются: старая руна у собеседника покажет тот же стикер картинкой.
(function () {
  var NS = 'http://www.w3.org/2000/svg', root = document.documentElement;
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  var reduce = function () { return window.RunaFx ? RunaFx.reduce() : false; };
  function Spring(v, k, c) { return window.RunaFx ? new RunaFx.Spring(v, k, c) : { v: v, t: v, vel: 0, step: function () { this.v = this.t; return this.v; }, set: function (x) { this.v = this.t = x; } }; }
  var ST = { g: '#5fe39a', v: '#f5c451', y: '#ff8f4d', r: '#ff6b6b' };

  var MIT = function (p) {
    return '<g class="mn"><path d="M-5.2 -2.8 C-8.2 -3.6 -9.8 -6.4 -8.4 -8.3 C-7 -10.1 -4.4 -8.7 -3.2 -5.6" fill="url(#' + p + 'm)" stroke="#08080b" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<circle r="6.9" fill="url(#' + p + 'm)" stroke="#08080b" stroke-width="1.8"/><path d="M-3.8 -3.2 C-2 -5 1.8 -5 3.8 -3" fill="none" stroke="#c9c9d6" stroke-opacity=".55" stroke-width="1.3" stroke-linecap="round"/>' +
      '<path d="M-1.8 3.8 L-1.4 5.2" stroke="#08080b" stroke-width="1" stroke-linecap="round" opacity=".7"/></g>' +
      '<g class="mt" opacity="0"><path d="M-3.4 -4.4 C-4.4 -8.4 -4.2 -12.8 -1.4 -13.4 C1.6 -14 2.8 -10.4 2.6 -5" fill="url(#' + p + 'm)" stroke="#08080b" stroke-width="1.7" stroke-linejoin="round"/>' +
      '<circle r="6.9" fill="url(#' + p + 'm)" stroke="#08080b" stroke-width="1.8"/><path d="M-3 1.6 L3 1.6 M-2.6 4 L2.6 4" stroke="#08080b" stroke-width="1" stroke-linecap="round" opacity=".7"/></g>' +
      '<g class="mf" opacity="0"><circle r="6.9" fill="url(#' + p + 'm)" stroke="#08080b" stroke-width="1.8"/><path d="M-3 .8 L-3 3.2 M0 1.4 L0 4 M3 .8 L3 3.2" stroke="#08080b" stroke-width="1.1" stroke-linecap="round" opacity=".8"/></g>';
  };
  // предметы в руках. Рисуются в теле, перед руной, варежки — поверх: держит их по-настоящему
  var PROP = {
    onion: function (p, mini) {
      return '<g transform="translate(50 77) scale(.92)">' + (mini ? '' :
        '<ellipse cx="0" cy="2" rx="21" ry="20" fill="url(#' + p + 'ou)" opacity=".55"/>' +
        '<path d="M-3 16 C-4 19 -6 20 -8 20.5 M0 16.5 L0 21 M3 16 C4 19 6 20 8 20.5" fill="none" stroke="#c9b48c" stroke-width="1.1" stroke-linecap="round" opacity=".8"/>') +
        '<path d="M0 -16 C6 -10 14 -4.5 14 5 C14 12.5 7.5 17 0 17 C-7.5 17 -14 12.5 -14 5 C-14 -4.5 -6 -10 0 -16Z" fill="url(#' + p + 'o)" stroke="#120a22" stroke-width="1.7"/>' +
        '<path d="M0 -12.5 C-6.5 -5 -9 4 -4.6 16.2" fill="none" stroke="#2c1752" stroke-width="1.2" opacity=".55"/><path d="M0 -12.5 C6.5 -5 9 4 4.6 16.2" fill="none" stroke="#2c1752" stroke-width="1.2" opacity=".55"/>' +
        '<path d="M0 -12.5 C-3 -4 -3.5 6 -1.6 16.5" fill="none" stroke="#efe2ff" stroke-width="1" opacity=".5"/><path d="M0 -12.5 C3 -4 3.5 6 1.6 16.5" fill="none" stroke="#efe2ff" stroke-width="1" opacity=".35"/>' +
        '<path d="M-8.5 -3 C-10.5 1 -10.5 6 -8.8 9.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" opacity=".35"/>' +
        (mini ? '' :
        '<path d="M0 -16 C-.4 -20.5 -3 -23.5 -8 -25.2 C-5.2 -21.6 -3.6 -19 -2.4 -16.4" fill="url(#' + p + 'ol)" stroke="#0e3a22" stroke-width="1.1" stroke-linejoin="round"/>' +
        '<path d="M.4 -16 C1.4 -21.5 4.6 -24.8 9.6 -25.6 C6.8 -21.8 4.6 -19 2.6 -16.2" fill="url(#' + p + 'ol)" stroke="#0e3a22" stroke-width="1.1" stroke-linejoin="round"/>' +
        '<path d="M.2 -16.2 L.2 -26" stroke="#5fd18f" stroke-width="1.6" stroke-linecap="round"/>') + '</g>';
    },
    paper: function (p) {
      return '<g transform="translate(50 71) rotate(-4)">' +
        '<rect x="-26.5" y="-15.5" width="53" height="34" rx="2.2" fill="#000" opacity=".25" transform="translate(1.6 2)"/>' +
        '<rect x="-26" y="-16" width="52" height="34" rx="2.2" fill="#ece8dc" stroke="#141418" stroke-width="1.5"/>' +
        '<path d="M-23 -12.4h20" stroke="#26262e" stroke-width="3.4" stroke-linecap="round"/><path d="M-23 -7.6h9" stroke="#8b2fd6" stroke-width="1.6" stroke-linecap="round"/>' +
        '<rect x="-23" y="-4.6" width="9" height="7.5" rx="1" fill="#c9c4b3"/><path d="M-21.4 1.4 L-18.6 -1.6 L-16.6 .2 L-15.4 -1" fill="none" stroke="#8e8a7d" stroke-width="1" stroke-linejoin="round"/>' +
        '<path d="M-12 -4.2h9M-12 -1.2h9M-12 1.8h7M-23 6h20M-23 9h20M-23 12h14" stroke="#8b8a83" stroke-width="1.3" stroke-linecap="round"/>' +
        '<line x1="0" y1="-16" x2="0" y2="18" stroke="#b9b5a8" stroke-width="1.1"/>' +
        '<path d="M4 -12.4h19M4 -8.4h19M4 -4.4h19M4 -.4h19M4 3.6h13M4 8h19M4 12h11" stroke="#8b8a83" stroke-width="1.3" stroke-linecap="round"/>' +
        '<g class="pg"><rect x="0" y="-16" width="26" height="34" fill="#f6f3ea" stroke="#141418" stroke-width="1.3"/>' +
        '<rect x="4" y="-12.5" width="17" height="8" rx="1" fill="#d7d2c2"/><path d="M6 -6.4 L10 -10.2 L13 -7.6 L15.6 -9.6 L19 -6.4" fill="none" stroke="#9d998b" stroke-width="1" stroke-linejoin="round"/>' +
        '<path d="M4 -1h18M4 2.4h18M4 5.8h18M4 9.2h12M4 12.6h16" stroke="#9a988f" stroke-width="1.2" stroke-linecap="round"/>' +
        '<rect x="0" y="-16" width="26" height="34" fill="url(#' + p + 'pg)" opacity=".5"/></g></g>';
    },
    shield: function (p) {
      return '<g transform="translate(50 73) scale(.92)">' +
        '<path d="M0 -17 L15 -11.5 V1 C15 10 8.5 15.5 0 18.5 C-8.5 15.5 -15 10 -15 1 V-11.5 Z" fill="url(#' + p + 'sd)" stroke="#06202a" stroke-width="1.8" stroke-linejoin="round"/>' +
        '<path d="M0 -13.2 L11.6 -8.9 V1 C11.6 7.8 6.6 12 0 14.6 Z" fill="#fff" opacity=".12"/>' +
        '<text x="0" y="4.2" text-anchor="middle" font-family="Onest,system-ui,sans-serif" font-weight="800" font-size="9.6" fill="#f2fdff" letter-spacing=".4">VPN</text></g>';
    }
  };
  // лупа сверху: на духа смотрят, он боится
  var GLASS = function (p) {
    return '<g class="lens"><circle cx="0" cy="0" r="15" fill="url(#' + p + 'ln)" stroke="#2b2b33" stroke-width="3.4"/><circle cx="0" cy="0" r="15" fill="none" stroke="#9a9aa8" stroke-width="1.2"/>' +
      '<path d="M-8 -6 A10 10 0 0 1 2 -10.5" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".75"/>' +
      '<path d="M10.6 10.6 L22 22" stroke="#2b2b33" stroke-width="6.4" stroke-linecap="round"/><path d="M10.6 10.6 L22 22" stroke="#6d5a46" stroke-width="3.6" stroke-linecap="round"/></g>';
  };
  function markup(p, prop, lens, mini) {
    return '<defs>' +
      '<radialGradient id="' + p + 'h" cx="36%" cy="20%" r="88%"><stop offset="0" stop-color="#5c5c70"/><stop offset=".42" stop-color="#34343f"/><stop offset="1" stop-color="#1b1b23"/></radialGradient>' +
      '<radialGradient id="' + p + 'f" cx="50%" cy="38%" r="72%"><stop offset="0" stop-color="#0f0f15"/><stop offset="1" stop-color="#030305"/></radialGradient>' +
      '<radialGradient id="' + p + 'e" cx="50%" cy="42%" r="62%"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#e3ecff"/><stop offset="1" stop-color="#a9c7ff"/></radialGradient>' +
      '<linearGradient id="' + p + 'r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6f8ff"/><stop offset="1" stop-color="#a9c7ff"/></linearGradient>' +
      '<radialGradient id="' + p + 'm" cx="42%" cy="30%" r="78%"><stop offset="0" stop-color="#6a6a78"/><stop offset=".55" stop-color="#3b3b47"/><stop offset="1" stop-color="#1f1f27"/></radialGradient>' +
      '<radialGradient id="' + p + 's"><stop offset="0" stop-color="#000" stop-opacity=".5"/><stop offset=".6" stop-color="#000" stop-opacity=".25"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="' + p + 'c"><stop offset="0" stop-color="#ff8fa3" stop-opacity=".8"/><stop offset="1" stop-color="#ff8fa3" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="' + p + 'o" cx="38%" cy="32%" r="78%"><stop offset="0" stop-color="#d4b4ff"/><stop offset=".55" stop-color="#8d5fd8"/><stop offset="1" stop-color="#4b2b8c"/></radialGradient>' +
      '<radialGradient id="' + p + 'ou"><stop offset="0" stop-color="#b98cff" stop-opacity=".9"/><stop offset="1" stop-color="#b98cff" stop-opacity="0"/></radialGradient>' +
      '<linearGradient id="' + p + 'ol" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9af0bd"/><stop offset="1" stop-color="#2fa865"/></linearGradient>' +
      '<linearGradient id="' + p + 'pg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity=".18"/><stop offset=".35" stop-color="#000" stop-opacity="0"/></linearGradient>' +
      '<linearGradient id="' + p + 'sd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5fd6e6"/><stop offset="1" stop-color="#1f7f9a"/></linearGradient>' +
      '<radialGradient id="' + p + 'ln" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#e8f4ff" stop-opacity=".35"/><stop offset="1" stop-color="#9fc4e8" stop-opacity=".12"/></radialGradient>' +
      '<filter id="' + p + 'g" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="3"/></filter></defs>' +
      '<ellipse class="sh" cx="50" cy="100" rx="35" ry="6" fill="url(#' + p + 's)"/>' +
      '<g class="bd"><path class="hood" fill="url(#' + p + 'h)" stroke="#08080b" stroke-width="2.3" stroke-linejoin="round"/>' +
      '<path d="M66 13.5 C73.6 20 76.6 30 78.2 41" fill="none" stroke="#8c9cc4" stroke-opacity=".38" stroke-width="2.1" stroke-linecap="round"/>' +
      '<path d="M81 60 C82.4 67 83.8 73 85.2 79.5" fill="none" stroke="#8c9cc4" stroke-opacity=".32" stroke-width="1.5" stroke-linecap="round"/>' +
      '<path d="M25.4 60 C24.6 68 23 77 20.8 84.4" fill="none" stroke="#101016" stroke-width="1.5" stroke-linecap="round"/>' +
      '<path d="M74.8 60 C75.6 69 78 80 81 89.6" fill="none" stroke="#101016" stroke-width="1.5" stroke-linecap="round"/>' +
      '<path class="hem" fill="none" stroke="#50506a" stroke-width="1.2" stroke-linecap="round"/>' +
      '<ellipse cx="50" cy="44.4" rx="21.4" ry="23.3" fill="#0a0a0f" stroke="#40405a" stroke-width="2.6"/>' +
      '<path d="M45.5 22 Q50 21.5 56.5 22.4" fill="none" stroke="#7a7a96" stroke-width="1" stroke-linecap="round"/>' +
      '<ellipse cx="50" cy="44.4" rx="19.9" ry="21.8" fill="url(#' + p + 'f)"/>' +
      '<g class="face"><ellipse class="bl" cx="35.5" cy="54.5" rx="5.5" ry="3.3" fill="url(#' + p + 'c)"/><ellipse class="bl" cx="64.5" cy="54.5" rx="5.5" ry="3.3" fill="url(#' + p + 'c)"/>' +
      '<g class="eL"><ellipse class="eo" cx="40.9" cy="46.5" rx="3.9" ry="5.3" fill="url(#' + p + 'e)"/><ellipse class="hi" cx="42.2" cy="44.3" rx="1.2" ry="1.5" fill="#fff"/></g>' +
      '<g class="eR"><ellipse class="eo" cx="59.1" cy="46.5" rx="3.9" ry="5.3" fill="url(#' + p + 'e)"/><ellipse class="hi" cx="60.4" cy="44.3" rx="1.2" ry="1.5" fill="#fff"/></g>' +
      '<path class="ehL" d="M37.2 48 Q40.9 42.4 44.6 48" fill="none" stroke="url(#' + p + 'e)" stroke-width="2.3" stroke-linecap="round"/>' +
      '<path class="ehR" d="M55.4 48 Q59.1 42.4 62.8 48" fill="none" stroke="url(#' + p + 'e)" stroke-width="2.3" stroke-linecap="round"/>' +
      '<path class="ecL" d="M37.2 47 Q40.9 49.6 44.6 47" fill="none" stroke="url(#' + p + 'e)" stroke-width="2" stroke-linecap="round"/>' +
      '<path class="ecR" d="M55.4 47 Q59.1 49.6 62.8 47" fill="none" stroke="url(#' + p + 'e)" stroke-width="2" stroke-linecap="round"/>' +
      '<g class="esp" fill="none" stroke="url(#' + p + 'e)" stroke-width="1.6" stroke-linecap="round"><path class="spL" d="M40.9 46.5 m0 0 a1.2 1.2 0 1 1 1.2 1.2 a2.4 2.4 0 1 1 -2.4 -2.4 a3.6 3.6 0 1 1 3.6 3.6"/><path class="spR" d="M59.1 46.5 m0 0 a1.2 1.2 0 1 1 1.2 1.2 a2.4 2.4 0 1 1 -2.4 -2.4 a3.6 3.6 0 1 1 3.6 3.6"/></g>' +
      '<path class="brw" d="M36.4 41.6 L44.6 39 M63.6 41.6 L55.4 39" fill="none" stroke="#a9c7ff" stroke-width="1.7" stroke-linecap="round"/>' +
      '<path class="bra" d="M36.6 39.4 L44.4 41.8 M63.4 39.4 L55.6 41.8" fill="none" stroke="#ff8a8a" stroke-width="2" stroke-linecap="round"/>' +
      '<path class="mo" fill="none" stroke="url(#' + p + 'e)" stroke-width="2" stroke-linecap="round"/>' +
      '<ellipse class="mO" cx="50" cy="57.4" rx="2.7" ry="3.4" fill="#06060a" stroke="url(#' + p + 'e)" stroke-width="1.6"/></g>' +
      '<g transform="translate(50 76.4) scale(.33) translate(-50 -52)"><path class="rg" d="M37 19 L23 46 L50 85 L77 46 L63 19" fill="none" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" filter="url(#' + p + 'g)" opacity="0"/>' +
      '<path class="rn" d="M37 19 L23 46 L50 85 L77 46 L63 19" fill="none" stroke="url(#' + p + 'r)" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></g>' +
      '<g class="prop">' + (prop ? PROP[prop](p, mini) : '') + '</g>' +
      '<g class="hL">' + MIT(p) + '</g><g class="hR"><g transform="scale(-1 1)">' + MIT(p) + '</g></g></g>' + (lens ? GLASS(p) : '') + '<g class="fx"></g>';
  }

  // позы: [x, y, поворот, масштаб] каждой варежки и вид варежки (n — обычная, t — большой палец, f — кулак)
  var POSE = {
    idle: { L: [10, 84, -8, 1.14], R: [90, 84, 8, 1.14] }, wave: { L: [10, 84, -8, 1.14], R: [93, 50, 14, 1.14] },
    bye: { L: [7, 50, -14, 1.14], R: [93, 50, 14, 1.14] }, cover: { L: [42, 47, -28, 1.5], R: [58, 47, 28, 1.5] },
    peek: { L: [42, 47, -28, 1.5], R: [67, 63, 40, 1.25] }, hold: { L: [27, 82, -25, 1.12], R: [73, 82, 25, 1.12] },
    cup: { L: [38, 84, -35, 1.1], R: [62, 84, 35, 1.1] }, cheer: { L: [6, 34, -35, 1.14], R: [94, 34, 35, 1.14] },
    cheeks: { L: [30, 55, -60, 1.15], R: [70, 55, 60, 1.15] }, hug: { L: [42, 73, -40, 1.1], R: [58, 73, 40, 1.1] },
    think: { L: [10, 84, -8, 1.14], R: [60, 63, -40, 1.1] }, thumb: { L: [10, 84, -8, 1.14], R: [88, 58, -10, 1.25], kR: 't' },
    fists: { L: [16, 70, -10, 1.14], R: [84, 70, 10, 1.14], kL: 'f', kR: 'f' }, belly: { L: [36, 80, -30, 1.12], R: [64, 80, 30, 1.12] },
    shh: { L: [10, 84, -8, 1.14], R: [53, 60, -20, 1.05] }, no: { L: [10, 84, -8, 1.14], R: [80, 56, -6, 1.14] },
    shield: { L: [22, 84, -15, 1.1], R: [78, 84, 15, 1.1] }, scared: { L: [27, 66, -45, 1.12], R: [73, 66, 45, 1.12] }
  };
  // настроение: h — счастливые глаза-дуги, c — закрыты, w — тревога (брови), a — злость, s — спирали, wl — подмигнуть левым,
  // mc/mw — изгиб и ширина рта, o — рот «о», bl — румянец, dr — понурость, big — большие глаза
  var BASE = { h: 0, c: 0, w: 0, a: 0, s: 0, wl: 0, mc: 4, mw: 0, o: 0, bl: .3, dr: 0, big: 0 };
  var MOOD = {
    calm: {}, happy: { h: 1, mc: 6.5, mw: 1.8, bl: .95 }, worried: { w: 1, mc: -1.6, mw: -1.2, bl: 0, dr: .3 },
    sad: { w: .75, mc: -4.6, mw: -.4, bl: 0, dr: 1 }, sleep: { c: 1, mc: 0, mw: -1.6, o: .32, bl: .5, dr: .5 },
    shock: { mc: 0, o: 1, bl: 0, big: 1 }, focus: { mc: 2.6, mw: .4, bl: .45 }, angry: { a: 1, mc: -3.5, mw: .6, bl: 0 },
    wink: { wl: 1, mc: 6, mw: 1.4, bl: .8 }, dizzy: { s: 1, mc: 1, mw: -1, o: .2, bl: .2 }, joy: { mc: 7, mw: 2.2, o: .25, bl: .9, big: .6 },
    laugh: { h: 1, mc: 7, mw: 2.4, o: .45, bl: 1 }, flat: { mc: 0, mw: -.6, bl: .1 }, scared: { w: 1, mc: -1, mw: -1.4, o: .75, bl: 0, big: 1 }
  };
  for (var mk in MOOD) for (var bk in BASE) if (!(bk in MOOD[mk])) MOOD[mk][bk] = BASE[bk];
  var STAR = 'M0 -4.5 C.7 -.7 .7 -.7 4.5 0 C.7 .7 .7 .7 0 4.5 C-.7 .7 -.7 .7 -4.5 0 C-.7 -.7 -.7 -.7 0 -4.5Z';
  var HEART = 'M0 2.8 C-5.8 -1.6 -3.4 -6.6 0 -3.6 C3.4 -6.6 5.8 -1.6 0 2.8Z';
  var DROP = 'M0 -4 C2 -1 3 1 3 2.4 A3 3 0 0 1 -3 2.4 C-3 1 -2 -1 0 -4Z';
  var PUFF = 'M-4 1 A2.6 2.6 0 0 1 -1 -2.6 A3 3 0 0 1 4 -1 A2.4 2.4 0 0 1 3.4 3 L-3 3 A2 2 0 0 1 -4 1Z';

  var rigs = [], rid = 0, ptr = { x: -1, y: -1, t: -1e9 };
  addEventListener('pointermove', function (e) { ptr.x = e.clientX; ptr.y = e.clientY; ptr.t = performance.now(); }, { passive: true });
  addEventListener('pointerdown', function (e) { ptr.x = e.clientX; ptr.y = e.clientY; ptr.t = performance.now(); }, { passive: true });
  var io = window.IntersectionObserver ? new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.target._rig) { e.target._rig.vis = e.isIntersecting; if (e.isIntersecting) wake(); } }); }) : null;

  function create(host, o) {
    o = o || {};
    var p = 'rg' + (rid++) + '_', svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '-14 -18 128 128'); svg.setAttribute('class', 'rig'); svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = markup(p, o.prop, o.lens, o.mini); host.append(svg);
    var q = function (s) { return svg.querySelector(s); }, qa = function (s) { return [].slice.call(svg.querySelectorAll(s)); };
    var E = { bd: q('.bd'), hood: q('.hood'), hem: q('.hem'), face: q('.face'), eL: q('.eL'), eR: q('.eR'), eo: qa('.eo'), hi: qa('.hi'),
      ehL: q('.ehL'), ehR: q('.ehR'), ecL: q('.ecL'), ecR: q('.ecR'), esp: q('.esp'), spL: q('.spL'), spR: q('.spR'), brw: q('.brw'), bra: q('.bra'),
      lens: q('.lens'), mo: q('.mo'), mO: q('.mO'), bl: qa('.bl'), rn: q('.rn'), rg: q('.rg'), hL: q('.hL'), hR: q('.hR'), sh: q('.sh'), pg: q('.pg'), fx: q('.fx'),
      kinds: { L: { n: q('.hL .mn'), t: q('.hL .mt'), f: q('.hL .mf') }, R: { n: q('.hR .mn'), t: q('.hR .mt'), f: q('.hR .mf') } } };
    var m = { p: p, svg: svg, E: E, o: o, vis: !io, lx: Spring(0, 80, 12), ly: Spring(0, 80, 12), jy: Spring(0, 240, 10), st: Spring(0, 380, 12), lean: Spring(0, 110, 11),
      HL: [0, 1, 2, 3].map(function () { return Spring(0, 150, 14); }), HR: [0, 1, 2, 3].map(function () { return Spring(0, 150, 14); }), md: {},
      pose: 'idle', kL: 'n', kR: 'n', mood: 'calm', nb: 1 + Math.random() * 2, bs: -9, nw: 0, wander: [0, 0], look: null, status: o.status || null,
      nf: 2.5, fs: -9, ph: Math.random() * 9, beh: o.beh || null, col: 'x', rc: null, rct: -9, shake: 0, spin: 0 };
    for (var k in BASE) m.md[k] = Spring(0, 150, 15);
    m.setPose = function (n, inst) {
      var P = POSE[n] || POSE.idle; m.pose = n; m.kL = P.kL || 'n'; m.kR = P.kR || 'n';
      for (var i = 0; i < 4; i++) { m.HL[i].t = P.L[i]; m.HR[i].t = P.R[i]; if (inst) { m.HL[i].set(P.L[i]); m.HR[i].set(P.R[i]); } }
      ['L', 'R'].forEach(function (s) { var kk = s === 'L' ? m.kL : m.kR; for (var t in E.kinds[s]) E.kinds[s][t].setAttribute('opacity', t === kk ? 1 : 0); });
      wake();
    };
    m.setMood = function (n, inst) { var M = MOOD[n] || MOOD.calm; m.mood = n; for (var k in m.md) { m.md[k].t = M[k]; if (inst) m.md[k].set(M[k]); } wake(); };
    m.jump = function (f) { f = f || 1; m.jy.vel -= 150 * f; m.st.vel += 5 * f; wake(); };
    m.nod = function (f) { f = f || 1; m.st.vel -= 3.2 * f; m.ly.vel += 2 * f; wake(); };
    m.fxBurst = function (d, col, n, spread, dist, y0) {
      if (reduce()) return; n = n || 5; spread = spread || .55; dist = dist || 40; y0 = y0 || 34;
      for (var i = 0; i < n; i++) {
        var a = -Math.PI / 2 + (i - (n - 1) / 2) * spread + (Math.random() - .5) * .3, r = dist * (.85 + Math.random() * .3), e = document.createElementNS(NS, 'path');
        e.setAttribute('d', d); e.setAttribute('fill', Array.isArray(col) ? col[i % col.length] : col); E.fx.append(e);
        var x1 = 50 + Math.cos(a) * r, y1 = y0 + Math.sin(a) * r;
        e.animate([{ transform: 'translate(50px,' + y0 + 'px) scale(0)', opacity: 1 }, { transform: 'translate(' + x1 + 'px,' + y1 + 'px) scale(1.3) rotate(70deg)', opacity: 1, offset: .55 },
          { transform: 'translate(' + (x1 + Math.cos(a) * 8) + 'px,' + (y1 + Math.sin(a) * 8) + 'px) scale(0) rotate(140deg)', opacity: 0 }], { duration: 950, easing: 'cubic-bezier(.2,.8,.3,1)' }).onfinish = function () { this.effect.target.remove(); };
      }
    };
    m.burst = function () { m.fxBurst(STAR, ['#fff6b0', '#a9c7ff', '#ffb3c7']); };
    m.float = function (d, col, x, y, line) {
      if (reduce()) return; var e = document.createElementNS(NS, 'path'); e.setAttribute('d', d);
      if (line) { e.setAttribute('fill', 'none'); e.setAttribute('stroke', col); e.setAttribute('stroke-width', '2'); e.setAttribute('stroke-linecap', 'round'); e.setAttribute('stroke-linejoin', 'round'); }
      else e.setAttribute('fill', col);
      E.fx.append(e);
      e.animate([{ transform: 'translate(' + x + 'px,' + y + 'px) scale(.3)', opacity: 0 }, { transform: 'translate(' + (x + 6) + 'px,' + (y - 10) + 'px) scale(1)', opacity: 1, offset: .3 },
        { transform: 'translate(' + (x + 14) + 'px,' + (y - 30) + 'px) scale(1.25) rotate(12deg)', opacity: 0 }], { duration: 2200, easing: 'ease-out' }).onfinish = function () { this.effect.target.remove(); };
    };
    m.fall = function (d, col, x, y) {
      if (reduce()) return; var e = document.createElementNS(NS, 'path'); e.setAttribute('d', d); e.setAttribute('fill', col); E.fx.append(e);
      e.animate([{ transform: 'translate(' + x + 'px,' + y + 'px) scale(.4)', opacity: 0 }, { transform: 'translate(' + x + 'px,' + (y + 4) + 'px) scale(1)', opacity: 1, offset: .25 },
        { transform: 'translate(' + x + 'px,' + (y + 26) + 'px) scale(.8)', opacity: 0 }], { duration: 1500, easing: 'cubic-bezier(.5,0,.8,.6)' }).onfinish = function () { this.effect.target.remove(); };
    };
    m.setStatus = function (s) { m.status = s; wake(); };
    m.destroy = function () { svg.remove(); };
    m.setPose(o.pose || 'idle', true); m.setMood(o.mood || 'calm', true);
    if (!o.noTap) {
      svg.style.cursor = 'pointer';
      svg.addEventListener('pointerdown', function () { m.jump(); m.burst(); if (window.RunaFx) RunaFx.buzz(6); if (o.onTap) o.onTap(m); });
    }
    svg._rig = m; if (io) io.observe(svg);
    rigs.push(m); wake();
    return m;
  }

  function tick(m, dt, t) {
    if (!m.svg.isConnected) return 'gone';
    if (m.o.still && m.drawn > 30) return;
    if (!m.vis || m.svg.closest('[hidden],.gone')) return;
    if (t - m.rct > .35) { m.rc = m.svg.getBoundingClientRect(); m.rct = t; }
    var r = m.rc; if (!r.width) return;
    var calm = reduce();
    if (!m.ok) { m.ok = 1; m.svg.dataset.ready = '1'; }
    if (m.o.still) m.drawn = (m.drawn || 0) + 1;
    if (m.beh && !calm) m.beh(m, t, dt);
    var E = m.E, tx, ty;
    if (m.look) { tx = m.look[0]; ty = m.look[1]; }
    else if (performance.now() - ptr.t < 2600 && ptr.x >= 0) {
      var cx = r.left + r.width / 2, cy = r.top + r.height * .42;
      tx = clamp((ptr.x - cx) / (r.width * 1.3 + 120), -1, 1); ty = clamp((ptr.y - cy) / (r.height * 1.3 + 150), -1, 1);
    } else {
      if (t > m.nw) { m.nw = t + 1.1 + Math.random() * 2.6; m.wander = Math.random() < .4 ? [0, 0] : [Math.random() * 1.6 - .8, Math.random() * 1.1 - .45]; }
      tx = m.wander[0]; ty = m.wander[1];
    }
    m.lx.t = tx; m.ly.t = ty; m.lean.t = tx * 5 + Math.sin(t * 7) * m.shake * 6;
    var lx = m.lx.step(dt), ly = m.ly.step(dt), lean = m.lean.step(dt), jy = m.jy.step(dt), stv = m.st.step(dt), M = {};
    for (var k in m.md) M[k] = m.md[k].step(dt);
    var br = calm ? 0 : Math.sin(t * 2.3 + m.ph), dr = M.dr;
    var sy = 1 + br * .022 + stv * .055 - dr * .05, sx = 1 - br * .016 - stv * .04 + dr * .035;
    E.bd.setAttribute('transform', 'translate(0 ' + (jy + dr * 2.5).toFixed(2) + ') translate(50 96) skewX(' + lean.toFixed(2) + ') scale(' + sx.toFixed(4) + ' ' + sy.toFixed(4) + ') translate(-50 -96)');
    var w1 = calm ? 0 : Math.sin(t * 2.6 + m.ph) * 1.3, w2 = calm ? 0 : Math.sin(t * 2.6 + m.ph + 1.7) * 1.3, b = (stv * 3).toFixed(2), a = calm ? 0 : Math.sin(t * 2.6 + m.ph) * 1.1;
    E.hood.setAttribute('d', 'M50 ' + (8 - b) + ' C33 ' + (8 - b) + ' 24 20 21 38 C19 52 16 68 12.5 84 C11 91 14 95.5 20 95.5 C35 ' + (95.5 + w1).toFixed(2) + ' 65 ' + (95.5 + w2).toFixed(2) + ' 80 95.5 C86 95.5 89 91 87.5 84 C84 68 81 52 79 38 C76 20 67 ' + (8 - b) + ' 50 ' + (8 - b) + ' Z');
    E.hem.setAttribute('d', 'M14.8 90.4 C22 ' + (92.2 + a).toFixed(2) + ' 30 ' + (89.4 - a).toFixed(2) + ' 38 87.8 C43 86.8 47 88.8 50 90.8 C53 88.8 57 86.8 62 87.8 C70 ' + (89.4 + a).toFixed(2) + ' 78 ' + (92.2 - a).toFixed(2) + ' 85.2 90.4');
    var sc = 1 - clamp(-jy / 70, 0, .45);
    E.sh.setAttribute('transform', 'translate(50 100) scale(' + (sc * sx).toFixed(3) + ' ' + sc.toFixed(3) + ') translate(-50 -100)'); E.sh.style.opacity = sc;
    E.face.setAttribute('transform', 'translate(' + (lx * 2.8).toFixed(2) + ' ' + (ly * 2.1 + dr * 1.4).toFixed(2) + ')');
    if (t > m.nb) { m.bs = t; m.nb = t + 2 + Math.random() * 3.4; if (Math.random() < .18) m.nb = t + .32; }
    var bt = (t - m.bs) / .17, bl = !calm && bt >= 0 && bt < 1 ? Math.sin(bt * Math.PI) : 0;
    var base = (1 - bl) * (1 - M.h) * (1 - M.c) * (1 - M.s) * (1 - M.w * .18) * (1 + M.big * .2), oL = base * (1 - M.wl), oR = base;
    var rx = 3.9 * (1 + M.big * .14);
    [[E.eo[0], E.hi[0], oL], [E.eo[1], E.hi[1], oR]].forEach(function (z) {
      z[0].setAttribute('ry', Math.max(.01, 5.3 * z[2]).toFixed(2)); z[0].setAttribute('rx', rx.toFixed(2)); z[0].style.opacity = z[2] > .04 ? 1 : 0;
      z[1].setAttribute('transform', 'translate(' + (lx * 1.2).toFixed(2) + ' ' + (ly * 1.3).toFixed(2) + ')'); z[1].style.opacity = clamp(z[2] * 1.4, 0, 1);
    });
    E.ehL.style.opacity = M.h; E.ehR.style.opacity = M.h; E.ecL.style.opacity = Math.max(M.c, M.wl); E.ecR.style.opacity = M.c;
    E.brw.style.opacity = M.w; E.bra.style.opacity = M.a; E.esp.style.opacity = M.s;
    if (M.s > .02) { m.spin += dt * 360; E.spL.setAttribute('transform', 'rotate(' + m.spin.toFixed(1) + ' 40.9 46.5)'); E.spR.setAttribute('transform', 'rotate(' + (-m.spin).toFixed(1) + ' 59.1 46.5)'); }
    var hw = 3.9 + M.mw;
    E.mo.setAttribute('d', 'M' + (50 - hw).toFixed(2) + ' 55.6 Q50 ' + (55.6 + M.mc).toFixed(2) + ' ' + (50 + hw).toFixed(2) + ' 55.6'); E.mo.style.opacity = (1 - M.o).toFixed(3);
    E.mO.setAttribute('transform', 'translate(50 57.4) scale(' + Math.max(.01, M.o).toFixed(3) + ') translate(-50 -57.4)');
    E.bl.forEach(function (e) { e.style.opacity = M.bl.toFixed(3); });
    var hb = br * .9, L = m.HL.map(function (s) { return s.step(dt); }), R = m.HR.map(function (s) { return s.step(dt); });
    var rw = !calm && (m.pose === 'wave' || m.pose === 'bye') ? Math.sin(t * 10) * 24 : 0, lw = !calm && m.pose === 'bye' ? Math.sin(t * 10 + 1.2) * 20 : 0;
    var cb = !calm && m.pose === 'cheer' ? Math.sin(t * 7) * 3 : 0, nw = !calm && m.pose === 'no' ? Math.sin(t * 9) * 14 : 0;
    E.hL.setAttribute('transform', 'translate(' + L[0].toFixed(2) + ' ' + (L[1] + hb + cb).toFixed(2) + ') rotate(' + (L[2] - lw).toFixed(1) + ') scale(' + L[3].toFixed(3) + ')');
    E.hR.setAttribute('transform', 'translate(' + (R[0] + nw * .3).toFixed(2) + ' ' + (R[1] + hb - cb).toFixed(2) + ') rotate(' + (R[2] + rw + nw).toFixed(1) + ') scale(' + R[3].toFixed(3) + ')');
    var col = m.status ? ST[m.status] : '';
    if (col !== m.col) { m.col = col; E.rn.setAttribute('stroke', col || 'url(#' + m.p + 'r)'); E.rg.setAttribute('stroke', col || '#a9c7ff'); }
    E.rg.setAttribute('opacity', (col ? .45 + .3 * Math.sin(t * 3.2) : .18 + .12 * Math.sin(t * 2)).toFixed(3));
    if (E.pg) {
      if (t > m.nf) { m.fs = t; m.nf = t + 3.6 + Math.random() * 2.4; }
      var d = t - m.fs, f = clamp((d - .15) / .75, 0, 1), e = (1 - Math.cos(f * Math.PI)) / 2;
      var op = d < .15 ? d / .15 : d < .9 ? 1 : d < 1.3 ? 1 - (d - .9) / .4 : 0;
      E.pg.setAttribute('transform', 'scale(' + (d < 1.3 ? Math.cos(e * Math.PI) : 1).toFixed(3) + ' 1)');
      E.pg.setAttribute('opacity', clamp(op, 0, 1).toFixed(3));
    }
    if (E.lens) { var lt = calm ? 0 : t; E.lens.setAttribute('transform', 'translate(' + (82 + Math.sin(lt * 1.3) * 7).toFixed(2) + ' ' + (4 + Math.cos(lt * 1.7) * 4).toFixed(2) + ') rotate(' + (Math.sin(lt) * 8).toFixed(1) + ')'); }
  }
  var act = false;
  function loop(dt, t) {
    var live = 0;
    rigs = rigs.filter(function (m) { var r = tick(m, dt, t); if (r !== 'gone' && m.vis && !(m.o.still && m.drawn > 30)) live++; return r !== 'gone'; });
    if (!live) { act = false; return false; }
  }
  function wake() {
    if (act) return;
    if (window.RunaFx) { act = true; RunaFx.run(loop); return; }
    act = true; var last = performance.now();
    (function f(now) { var r = loop(Math.min(.05, (now - last) / 1000), now / 1000); last = now; if (r !== false) requestAnimationFrame(f); })(last);
  }

  // поведение каждого стикера пака (номер → поза, настроение, что делает сам)
  function every(m, t, s, f) { if (!m.nx || t > m.nx) { m.nx = t + s; f(); } }
  var STICKER = {
    1: { pose: 'wave', mood: 'happy' },
    2: { pose: 'cheer', mood: 'happy', beh: function (m, t) { every(m, t, 1.7, function () { m.jump(.8); if (Math.random() < .6) m.burst(); }); } },
    3: { pose: 'hug', mood: 'happy', beh: function (m, t) { every(m, t, .9, function () { m.float(HEART, '#ff7a9a', 58 + Math.random() * 24, 26); }); } },
    4: { pose: 'belly', mood: 'laugh', beh: function (m, t) { m.shake = .35; every(m, t, .22, function () { m.st.vel += 1.6; }); } },
    5: { pose: 'thumb', mood: 'happy', beh: function (m, t) { every(m, t, 2.4, function () { m.nod(.8); m.fxBurst(STAR, '#fff6b0', 2, .5, 30, 40); }); } },
    6: { pose: 'no', mood: 'flat', beh: function (m, t) { m.look = [Math.sin(t * 6) * .7, 0]; } },
    7: { pose: 'cheeks', mood: 'shock', beh: function (m, t) { m.look = [0, 0]; every(m, t, 2.2, function () { m.st.vel += 4; m.lx.vel += 3; }); } },
    8: { pose: 'idle', mood: 'sad', beh: function (m, t) { m.look = [Math.sin(t * .6) * .3, .5]; every(m, t, 1.6, function () { m.fall(DROP, '#8fc3ff', 41 + (Math.random() < .5 ? 0 : 18), 50); }); } },
    9: { pose: 'fists', mood: 'angry', beh: function (m, t) { m.shake = .25; m.look = [0, .1]; every(m, t, 1.1, function () { m.float(PUFF, '#d9d9e6', Math.random() < .5 ? 18 : 78, 10); }); } },
    10: { pose: 'idle', mood: 'sleep', beh: function (m, t) { m.look = [Math.sin(t * .8) * .3, .4]; every(m, t, 1.3, function () { m.float('M0 0h5l-5 6h5', '#a9c7ff', 66, 16, true); }); } },
    11: { pose: 'think', mood: 'focus', beh: function (m, t) { m.look = [-.55 + Math.sin(t * .7) * .15, -.75]; every(m, t, 2.6, function () { m.nod(.5); }); } },
    12: { pose: 'thumb', mood: 'wink', beh: function (m, t) { m.look = [.4, -.1]; every(m, t, 2.2, function () { m.nod(.6); m.fxBurst(STAR, '#fff6b0', 1, .1, 26, 30); }); } },
    13: { pose: 'idle', mood: 'dizzy', beh: function (m, t) { m.shake = .5; m.look = [Math.sin(t * 2.2) * .6, Math.cos(t * 2.2) * .4]; every(m, t, 1.4, function () { m.fxBurst(STAR, ['#fff6b0', '#a9c7ff'], 3, 1.6, 30, 14); }); } },
    14: { pose: 'cheer', mood: 'joy', beh: function (m, t) { every(m, t, 1.2, function () { m.jump(.7); m.burst(); }); } },
    15: { pose: 'shh', mood: 'flat', beh: function (m, t) { m.look = [Math.sin(t * .9) > 0 ? .7 : -.7, 0]; } },
    16: { pose: 'bye', mood: 'happy' }
  };
  function sticker(host, n, o) {
    var S = STICKER[n]; if (!S) return null;
    o = o || {};
    return create(host, { pose: S.pose, mood: S.mood, beh: S.beh, noTap: o.noTap, onTap: o.onTap });
  }
  window.RunaRig = { create: create, sticker: sticker, has: function (n) { return !!STICKER[n]; }, POSE: POSE, MOOD: MOOD, ST: ST };
})();
