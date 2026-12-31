// Оформление: применяем до первой отрисовки, чтобы страница не мигала другим цветом.
// Настройка не секретная и лежит открыто, чтобы действовать и на экране ввода пароля. «Стереть всё» её тоже стирает.
// Вся палитра выводится из одного цвета акцента в OKLCH: фон, поверхности и пузыри берут его оттенок, контраст держится сам.
(function () {
  var KEY = 'runa_prefs_v1', root = document.documentElement, p = {};
  var PRESET = {
    indigo: [.7, .15, 278], violet: [.73, .16, 302], blue: [.73, .14, 248], teal: [.77, .11, 205], mint: [.8, .12, 166],
    lime: [.84, .15, 128], amber: [.83, .13, 76], coral: [.74, .15, 40], rose: [.77, .14, 355], chalk: [.9, .012, 280]
  };
  var NAMES = { indigo: 'индиго', violet: 'фиалка', blue: 'синий', teal: 'бирюза', mint: 'мята', lime: 'лайм', amber: 'янтарь', coral: 'коралл', rose: 'роза', chalk: 'мел' };
  var THEMES = ['auto', 'night', 'black', 'light'], OLD_THEME = { graphite: 'night', moss: 'night' };
  var WALLS = ['mesh', 'runes', 'dots', 'grid', 'glow', 'plain', 'photo'];
  var OLD_RADIUS = { sharp: 8, soft: 14, round: 20 };
  var LOOKS = ['clean', 'term', 'classic'];
  var PHOS = { paper: '#ece7da', white: '#f2f2f0', sand: '#e6c99a', amber: '#ffbf5e', coral: '#ff9f85', rose: '#f6a8c0', lilac: '#c8b6ff', ice: '#a9d6ff', mint: '#97e3c4', green: '#a6e87c' };
  var PHOS_NAMES = { paper: 'бумага', white: 'белый', sand: 'песок', amber: 'янтарь', coral: 'коралл', rose: 'роза', lilac: 'сирень', ice: 'лёд', mint: 'мята', green: 'зелёный' };
  var MINE = ['fill', 'line'], DOTS = ['fine', 'normal', 'coarse'];
  function mixHex(a, b, k) {
    var x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16);
    return '#' + [16, 8, 0].map(function (s) { var v = Math.round(((y >> s) & 255) * (1 - k) + ((x >> s) & 255) * k); return (v < 16 ? '0' : '') + v.toString(16); }).join('');
  }
  function termPal(ink) {
    var bg = '#0b0b0a', n = parseInt(ink.slice(1), 16), c = [n >> 16 & 255, n >> 8 & 255, n & 255].join(',');
    return {
      bg: bg, surface: mixHex(ink, bg, .04), raise: mixHex(ink, bg, .075), raise2: mixHex(ink, bg, .11), hair: mixHex(ink, bg, .12), hair2: mixHex(ink, bg, .2),
      ink: ink, muted: mixHex(ink, bg, .7), faint: mixHex(ink, bg, .6), 'on-ink': bg, 'ink-hover': '#ffffff', 'on-ink-muted': mixHex(ink, bg, .35),
      accent: ink, 'on-accent': bg, fill: ink, 'on-fill': bg, me: ink, 'on-me': bg, them: mixHex(ink, bg, .075),
      glass: 'rgba(14,14,12,.96)', 'glass-line': mixHex(ink, bg, .12), 'glass-shine': 'rgba(255,255,255,0)', pill: 'rgba(' + c + ',.12)', 'pill-shine': 'rgba(255,255,255,0)',
      shadow: 'none', scrim: 'rgba(0,0,0,.66)', 'me-mix': '0%', 'wall-a': 0
    };
  }
  // «чистый»: тёплая палитра сайта, ровные поверхности без стекла; цвет текста — тот же выбор, что у терминала
  function cleanPal(ink, light) {
    if (light) {
      var pb = '#f3f0e8', pi = ink === PHOS.paper || ink === PHOS.white ? '#1c1b17' : mixHex(ink, '#15140f', .42);
      return {
        bg: pb, surface: '#fbfaf6', raise: mixHex(pi, pb, .06), raise2: mixHex(pi, pb, .1), hair: mixHex(pi, pb, .1), hair2: mixHex(pi, pb, .18),
        ink: pi, muted: mixHex(pi, pb, .62), faint: mixHex(pi, pb, .55), 'on-ink': pb, 'ink-hover': '#000000', 'on-ink-muted': mixHex(pi, pb, .3),
        accent: pi, 'on-accent': pb, fill: pi, 'on-fill': pb, me: pi, 'on-me': pb, them: '#ffffff',
        glass: 'rgba(251,250,246,.86)', 'glass-line': mixHex(pi, pb, .1), 'glass-shine': 'rgba(255,255,255,0)', pill: 'rgba(28,27,23,.07)', 'pill-shine': 'rgba(255,255,255,0)',
        shadow: '0 10px 30px rgba(40,36,28,.12)', scrim: 'rgba(28,27,23,.4)', 'me-mix': '0%', 'wall-a': 0
      };
    }
    var bg = '#0d0d0c', n = parseInt(ink.slice(1), 16), c = [n >> 16 & 255, n >> 8 & 255, n & 255].join(',');
    return {
      bg: bg, surface: mixHex(ink, bg, .05), raise: mixHex(ink, bg, .085), raise2: mixHex(ink, bg, .125), hair: mixHex(ink, bg, .09), hair2: mixHex(ink, bg, .16),
      ink: ink, muted: mixHex(ink, bg, .66), faint: mixHex(ink, bg, .56), 'on-ink': bg, 'ink-hover': '#ffffff', 'on-ink-muted': mixHex(ink, bg, .35),
      accent: ink, 'on-accent': bg, fill: ink, 'on-fill': bg, me: ink, 'on-me': bg, them: mixHex(ink, bg, .085),
      glass: 'rgba(17,17,15,.84)', 'glass-line': mixHex(ink, bg, .1), 'glass-shine': 'rgba(255,255,255,0)', pill: 'rgba(' + c + ',.1)', 'pill-shine': 'rgba(255,255,255,0)',
      shadow: '0 14px 40px rgba(0,0,0,.5)', scrim: 'rgba(0,0,0,.6)', 'me-mix': '0%', 'wall-a': 0
    };
  }
  try { p = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { p = {}; }
  var sys = window.matchMedia ? matchMedia('(prefers-color-scheme: light)') : null;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function gam(x) { return x <= .0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - .055; }
  function rgb(L, C, H) {
    var a = C * Math.cos(H * Math.PI / 180), b = C * Math.sin(H * Math.PI / 180);
    var l = Math.pow(L + .3963377774 * a + .2158037573 * b, 3), m = Math.pow(L - .1055613458 * a - .0638541728 * b, 3), s = Math.pow(L - .0894841775 * a - 1.291485548 * b, 3);
    return [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s]
      .map(function (x) { return Math.round(gam(clamp(x, 0, 1)) * 255); });
  }
  function hex(L, C, H) { return '#' + rgb(L, C, H).map(function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join(''); }
  function rgba(L, C, H, a) { return 'rgba(' + rgb(L, C, H).join(',') + ',' + a + ')'; }
  function lum(L, C, H) { var v = rgb(L, C, H).map(function (x) { x /= 255; return x <= .04045 ? x / 12.92 : Math.pow((x + .055) / 1.055, 2.4); }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; }
  function contrast(a, b) { var x = Math.max(a, b), y = Math.min(a, b); return (x + .05) / (y + .05); }
  // самая близкая к нужной светлота, при которой текст этого цвета читается на фоне (WCAG 4.5:1)
  function legible(L, C, H, bgLum, up) { for (var i = 0; i < 60 && contrast(lum(L, C, H), bgLum) < 4.6; i++) L = clamp(L + (up ? .01 : -.01), .05, .98); return L; }
  function onFill(L, C, H) { var y = lum(L, C, H); return contrast(y, 1) >= contrast(y, lum(.16, .02, H)) ? '#ffffff' : hex(.16, Math.min(C * .4, .05), H); }
  function lin(c) { c /= 255; return c <= .04045 ? c / 12.92 : Math.pow((c + .055) / 1.055, 2.4); }
  function lch(hx) {
    var n = parseInt(hx.slice(1), 16), r = lin(n >> 16 & 255), g = lin(n >> 8 & 255), b = lin(n & 255);
    var l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
    var L = .2104542553 * l + .793617785 * m - .0040720468 * s, A = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, B = .0259040371 * l + .7827717662 * m - .808675766 * s;
    return [L, Math.sqrt(A * A + B * B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
  }

  // Палитра темы из цвета акцента [L, C, H]. Имена переменных общие для index.html, session.html и skin.css.
  function palette(theme, acc) {
    var L = acc[0], C = acc[1], H = acc[2], t = Math.min(C * .2, .026);
    if (theme === 'light') {
      var ac = Math.min(C, .17), al = legible(Math.min(L, .56), ac, H, lum(.965, t * .5, H), false), fl = legible(Math.min(L, .58), ac, H, 1, false);
      return {
        bg: hex(.965, t * .5, H), surface: hex(.995, t * .2, H), raise: hex(.935, t * .6, H), raise2: hex(.905, t * .7, H),
        hair: hex(.885, t * .6, H), hair2: hex(.79, t * .7, H), ink: hex(.2, t, H), muted: hex(.48, t, H), faint: hex(.5, t, H),
        'on-ink': hex(.985, t * .3, H), 'ink-hover': '#000000', 'on-ink-muted': hex(.8, t * .6, H),
        accent: hex(al, ac, H), 'on-accent': onFill(al, ac, H), fill: hex(fl, ac, H), 'on-fill': onFill(fl, ac, H), me: hex(.885, Math.min(C * .42, .075), H), 'on-me': hex(.2, t, H), them: '#ffffff',
        glass: rgba(.99, t * .2, H, .66), 'glass-line': 'rgba(0,0,0,.07)', 'glass-shine': 'rgba(255,255,255,.9)', pill: rgba(al, ac, H, .14), 'pill-shine': 'rgba(255,255,255,.7)',
        shadow: '0 10px 34px ' + rgba(.3, t, H, .16), scrim: rgba(.25, t, H, .42), 'me-mix': '16%', 'wall-a': .55
      };
    }
    var k = theme === 'black', dt = k ? t * .35 : t, ad = legible(Math.max(L, .66), C, H, lum(k ? .145 : .205, dt, H), true);
    return {
      bg: k ? '#000000' : hex(.16, dt, H), surface: hex(k ? .145 : .205, dt * 1.05, H), raise: hex(k ? .195 : .25, dt * 1.1, H), raise2: hex(k ? .245 : .3, dt * 1.15, H),
      hair: hex(k ? .21 : .265, dt * .9, H), hair2: hex(k ? .31 : .355, dt, H), ink: hex(.97, t * .3, H), muted: hex(.75, t * 1.1, H), faint: hex(.71, t, H),
      'on-ink': k ? '#000000' : hex(.16, dt, H), 'ink-hover': '#ffffff', 'on-ink-muted': hex(.42, dt, H),
      accent: hex(ad, C, H), 'on-accent': onFill(ad, C, H), fill: hex(ad, C, H), 'on-fill': onFill(ad, C, H),
      me: hex(ad, C, H), 'on-me': onFill(ad, C, H), them: hex(k ? .2 : .235, dt * 1.1, H),
      glass: rgba(k ? .15 : .21, dt, H, .62), 'glass-line': 'rgba(255,255,255,.08)', 'glass-shine': 'rgba(255,255,255,.2)', pill: rgba(ad, C, H, .2), 'pill-shine': 'rgba(255,255,255,.22)',
      shadow: '0 12px 36px rgba(0,0,0,.42)', scrim: 'rgba(0,0,0,.55)', 'me-mix': '42%', 'wall-a': k ? .6 : 1
    };
  }

  function themeRaw() { return OLD_THEME[p.theme] || p.theme || (look() === 'clean' ? 'auto' : 'night'); }
  function themeName() {
    var t = themeRaw();
    if (t === 'auto') return sys && sys.matches ? 'light' : 'night';
    return THEMES.indexOf(t) > 0 ? t : 'night';
  }
  function accent() {
    if (p.accent === 'custom' && p.acc && p.acc.length === 3 && p.acc.every(isFinite)) return [clamp(+p.acc[0], .35, .95), clamp(+p.acc[1], 0, .3), ((+p.acc[2] % 360) + 360) % 360];
    return PRESET[p.accent] || PRESET.indigo;
  }
  function radius() { var r = OLD_RADIUS[p.radius] || +p.radius; return clamp(r || 22, 4, 26); }
  function wall() { return WALLS.indexOf(p.wall) >= 0 ? p.wall : 'mesh'; }
  function look() { return LOOKS.indexOf(p.look) >= 0 ? p.look : 'clean'; }
  function phos() { return PHOS[p.phos] ? p.phos : 'paper'; }
  function apply() {
    var lk = look(), term = lk === 'term', clean = lk === 'clean', flat = term || clean, theme = term ? 'night' : clean && themeName() === 'black' ? 'night' : themeName(), acc = accent(), light = theme === 'light';
    var pal = term ? termPal(PHOS[phos()]) : clean ? cleanPal(PHOS[phos()], light) : palette(theme, acc);
    root.setAttribute('data-look', look());
    root.setAttribute('data-mine', term && MINE.indexOf(p.mine) >= 0 ? p.mine : 'fill');
    root.setAttribute('data-dots', DOTS.indexOf(p.dots) >= 0 ? p.dots : 'normal');
    root.toggleAttribute('data-crt', term && !!p.crt);
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-accent', p.accent === 'custom' ? 'custom' : PRESET[p.accent] ? p.accent : 'indigo');
    root.setAttribute('data-wall', flat ? 'plain' : wall());
    for (var k in pal) root.style.setProperty('--' + k, pal[k]);
    root.style.setProperty('--acc-l', acc[0]); root.style.setProperty('--acc-c', acc[1]); root.style.setProperty('--acc-h', acc[2]);
    root.style.setProperty('--fs', clamp(+p.size || 16, 13, 21) + 'px');
    root.style.setProperty('--bub-r', (term ? 2 : clean ? 18 : radius()) + 'px');
    root.style.setProperty('--gb', clamp(p.glass === undefined ? 24 : +p.glass, 0, 40) + 'px');
    root.style.setProperty('--pb', clamp(p.pb === undefined ? 6 : +p.pb, 0, 30) + 'px');
    root.style.setProperty('--pd', (1 - clamp(p.pd === undefined ? 35 : +p.pd, 0, 80) / 100).toFixed(2));
    root.toggleAttribute('data-refr', !flat && (p.refr === undefined ? true : !!p.refr));
    root.toggleAttribute('data-solid', flat || (p.glass !== undefined && +p.glass === 0));
    root.toggleAttribute('data-calm', !!p.calm);
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', pal.bg);
    var c = document.querySelector('meta[name="color-scheme"]'); if (c) c.setAttribute('content', light ? 'light' : 'dark');
    if (window.RunaTheme && RunaTheme.onchange) RunaTheme.onchange();
  }
  apply();
  if (sys && sys.addEventListener) sys.addEventListener('change', function () { if (themeRaw() === 'auto' && look() !== 'term') apply(); });
  window.RunaTheme = {
    presets: PRESET, names: NAMES, walls: WALLS, phosphors: PHOS, phosNames: PHOS_NAMES, palette: palette, hex: hex, lch: lch, rgb: rgb, accent: accent,
    get: function () {
      return { look: look(), phos: phos(), mine: MINE.indexOf(p.mine) >= 0 ? p.mine : 'fill', dots: DOTS.indexOf(p.dots) >= 0 ? p.dots : 'normal', crt: !!p.crt, accent: p.accent === 'custom' ? 'custom' : PRESET[p.accent] ? p.accent : 'indigo', acc: accent(), theme: themeRaw() === 'auto' ? 'auto' : themeName(), wall: wall(),
        size: clamp(+p.size || 16, 13, 21), radius: radius(), glass: clamp(p.glass === undefined ? 24 : +p.glass, 0, 40), refr: p.refr === undefined ? true : !!p.refr, calm: !!p.calm, snow: p.snow !== false,
        pb: clamp(p.pb === undefined ? 6 : +p.pb, 0, 30), pd: clamp(p.pd === undefined ? 35 : +p.pd, 0, 80), snd: p.snd !== false, sndq: p.sndq !== false,
        lock: ['now', '1', '2', '5', '15'].indexOf(String(p.lock)) >= 0 ? String(p.lock) : '2' };
    },
    set: function (k, v) {
      if (k === 'acc') { p.accent = 'custom'; p.acc = v.map(function (x) { return Math.round(x * 1000) / 1000; }); }
      else p[k] = v;
      try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) {}
      apply();
    },
    onchange: null
  };
})();
