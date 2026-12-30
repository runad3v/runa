// Контраст цветов из theme.css по WCAG: обычный текст не меньше 4.5:1, элементы интерфейса не меньше 3:1.
// Заодно: строчные буквы в текстах интерфейса и отсутствие жёстких цветов, которые ломают тему.
import fs from 'node:fs';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const css = read('theme.css');
let fails = 0;
const ok = (n, c, x = '') => { console.log((c ? '  ok   ' : '  FAIL ') + n + (x ? ' — ' + x : '')); if (!c) fails++; };

// палитру считает theme.js из цвета акцента: проверяем её для каждой темы и каждого готового цвета, плюс крайние свои цвета
const ctx = { window: {}, document: { documentElement: { setAttribute() {}, toggleAttribute() {}, style: { setProperty() {} } }, querySelector: () => null }, localStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: false, addEventListener() {} }) };
new Function('window', 'document', 'localStorage', 'matchMedia', read('theme.js'))(ctx.window, ctx.document, ctx.localStorage, ctx.matchMedia);
const T = ctx.window.RunaTheme;
const lum = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
const fixed = { night: { good: '#7bd88f', bad: '#ec7f78', 'on-bad': '#160707' }, light: { good: '#1b7038', bad: '#b0352d', 'on-bad': '#ffffff' } };
const own = { 'свой бледный': [.95, .02, 90], 'свой тёмный': [.36, .2, 20], 'свой кислотный': [.9, .3, 140], 'свой серый': [.6, 0, 0] };
let worst = 99;
for (const theme of ['night', 'black', 'light']) {
  console.log(`=== тема ${theme} ===`);
  const accs = Object.assign({}, T.presets, own);
  for (const [an, acc] of Object.entries(accs)) {
    const t = Object.assign({}, fixed[theme === 'light' ? 'light' : 'night'], T.palette(theme, acc)), bad = [];
    const need = (what, fg, bg, min = 4.5) => { const c = contrast(t[fg], t[bg]); worst = Math.min(worst, c); if (c < min) bad.push(`${what} ${c.toFixed(2)}`); };
    for (const s of ['bg', 'surface', 'raise']) { need('ink/' + s, 'ink', s); need('muted/' + s, 'muted', s); }
    need('muted/raise2', 'muted', 'raise2'); need('faint/bg', 'faint', 'bg');
    for (const s of ['bg', 'surface']) { need('акцент/' + s, 'accent', s); need('good/' + s, 'good', s); need('bad/' + s, 'bad', s); }
    need('текст кнопки', 'on-fill', 'fill'); need('текст на акценте', 'on-accent', 'accent'); need('своё сообщение', 'on-me', 'me'); need('чужое сообщение', 'ink', 'them');
    need('красная кнопка', 'on-bad', 'bad');
    ok(`${an}`, !bad.length, bad.join('; '));
  }
}
console.log('самый низкий контраст во всех палитрах:', worst.toFixed(2));

console.log('\n=== жёстких цветов в страницах нет ===');
for (const page of ['app.html', 'session.html']) {
  // намеренные исключения: qr должен быть чёрным на белом при любой теме, буква на цветном аватаре всегда белая
  const style = (read(page).match(/<style>([\s\S]*?)<\/style>/) || [])[1].replace(/\.(?:qr-holder|ava)[^{}]*\{[^}]*\}/g, '');
  const bad = [...style.matchAll(/(?<![-\w])(?:color|background|border-color):\s*(#[0-9a-fA-F]{3,6})\b/g)].map(m => m[0]);
  ok(page + ': цвета только через токены', !bad.length, bad.slice(0, 4).join('; '));
  ok(page + ': токены не дублируются', !/:root\{/.test(style));
  ok(page + ': подключён theme.css до стилей страницы', read(page).indexOf('theme.css') < read(page).indexOf('<style>'));
}

console.log('\n=== тексты интерфейса строчными ===');
for (const page of ['app.html', 'session.html']) {
  const html = read(page).replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const text = html.replace(/<[^>]+>/g, ' ');
  const caps = [...text.matchAll(/[А-ЯЁ][а-яё]+|\b[A-Z]{2,}\b/g)].map(m => m[0]);
  ok(page + ': в разметке нет прописных', !caps.length, caps.slice(0, 6).join(', '));
  const attrs = [...html.matchAll(/(?:placeholder|aria-label|title|alt)="([^"]*[А-ЯЁA-Z][^"]*)"/g)].map(m => m[1]);
  ok(page + ': в подписях нет прописных', !attrs.length, attrs.slice(0, 4).join(', '));
}
{
  // строки в коде: то, что показывается пользователю, почти всегда в h(...), textContent, showError, setStatus, addSys, toast
  const src = read('app.html') + read('session.html');
  const shown = [...src.matchAll(/(?:textContent = |showError\([^,]+, |setStatus\(|addSys\(|toast\(|showErr\([^,]+, |UserError\()'([^']*)'/g)].map(m => m[1]);
  const caps = shown.filter(t => /(?:^|[\s«(])[А-ЯЁ][а-яё]/.test(t) || /\b(?:PNG|JPG|JPEG|Кб|Мб)\b/.test(t));
  ok('сообщения в коде строчными', !caps.length, caps.slice(0, 4).join(' | '));
}

console.log('\n' + (fails ? 'ЕСТЬ ПРОБЛЕМЫ ✗ (' + fails + ')' : 'ВСЁ ВЕРНО ✓'));
process.exit(fails ? 1 : 0);
