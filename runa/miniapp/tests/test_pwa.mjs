// Проверка PWA без браузера: манифест, иконки, CSP, service worker, следы Telegram.
// Поведение в настоящем Chromium (установка, офлайн, /cred) проверяет tests/e2e/test_pwa.py.
import fs from 'node:fs';

const at = p => new URL('../' + p, import.meta.url);
const read = p => fs.readFileSync(at(p), 'utf8');
const exists = p => fs.existsSync(at(p));

let fails = 0;
const ok = (n, c, x = '') => { console.log((c ? '  ok   ' : '  FAIL ') + n + (x ? ' — ' + x : '')); if (!c) fails++; };

function pngSize(p) {                                     // ширина и высота из заголовка IHDR
  const b = fs.readFileSync(at(p));
  if (b.readUInt32BE(0) !== 0x89504e47) throw new Error('не png: ' + p);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}
const metaCsp = html => (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';

console.log('=== 1. манифест ===');
const man = JSON.parse(read('manifest.webmanifest'));
ok('name и short_name = runa', man.name === 'runa' && man.short_name === 'runa');
ok('display: standalone', man.display === 'standalone');
ok('тёмные цвета', man.theme_color === '#17212b' && man.background_color === '#0e1621');
ok('start_url и scope заданы', !!man.start_url && !!man.scope);
const sizes = new Set(man.icons.map(i => i.sizes + '/' + i.purpose));
for (const s of ['192x192/any', '512x512/any', '192x192/maskable', '512x512/maskable']) ok('иконка ' + s, sizes.has(s));

console.log('\n=== 2. иконки на месте и нужного размера ===');
for (const i of man.icons) {
  const p = i.src.replace(/^\.\//, ''), [w, h] = exists(p) ? pngSize(p) : [0, 0];
  ok(p, i.sizes === w + 'x' + h, w + '×' + h);
}
ok('apple-touch-icon 180×180', pngSize('icons/apple-touch-icon.png').join() === '180,180');
ok('favicon на месте', exists('icons/favicon.svg') && exists('icons/favicon-32.png'));

console.log('\n=== 2б. сайт на главной (index.html) ===');
{
  const land = read('index.html'), csp = metaCsp(land);
  ok('сайт: свой meta-CSP без внешних адресов, кроме журнала на входе', !!csp && !/https?:\/\/(?!api\.lowvisibility\.net)/.test(csp) && /default-src 'none'/.test(csp));
  const outLinks = /<a href="https:\/\/(www\.torproject\.org|play\.google\.com|apps\.apple\.com|github\.com)\/[^"]*" rel="noopener noreferrer" target="_blank">/g;   // переходы, а не загрузка
  ok('сайт: ничего не грузит с чужих серверов', !/(src|href)="https?:\/\//.test(land.replace(/href="https:\/\/api\.lowvisibility\.net\/(r\/journal|dl\/[\w.-]+)"/g, '').replace(outLinks, '').replace(/<a [^>]*href="http:\/\/(runa5sgyybv5ej54r5pjviuaye4mnbde5f3ot5vvq2mwokt2pd5ah5id\.onion|ofxunynpzhvgx4ssl3yjb4fqe7iv52kp7aodqihize7bqx6ejbjq\.b32\.i2p)"/g, '')));
  ok('сайт: почта для уязвимостей одна и та же на странице и в security.txt', (land.match(/mailto:[^"]+/g) || []).every(m => m === 'mailto:runa-dev@tutamail.com') && /^Contact: mailto:runa-dev@tutamail\.com$/m.test(read('.well-known/security.txt').replace(/\r/g, '')));
  const shots = land.match(/\.\/shots\/[\w-]+\.webp/g) || [];
  ok('сайт: все кадры приложения лежат у себя и легче 80 КБ', new Set(shots).size === 8 && shots.every(f => exists(f) && fs.statSync(at(f)).size <= 80 * 1024));
  ok('сайт: чужие ссылки — только на tor browser, onion browser, магазины и github, без referrer', (land.match(/href="https:\/\/(?!api\.lowvisibility\.net)[^"]+"/g) || []).length === (land.match(outLinks) || []).length);
  ok('сайт: шрифты из своей папки', /href="\.\/fonts\/fonts\.css/.test(land));
  ok('сайт: приглашения (#i=, #t=), маскировка (?m=) и вернувшиеся люди уходят в приложение', /location\.replace\('app\.html'\+q\+h\)/.test(land) && /\^#\[a-z\]\+=/.test(land) && /\^runa_/.test(land));
  ok('сайт: кнопка веб-версии ведёт в app.html', /<a class="btn[^"]*" href="app\.html">/.test(land));
}

console.log('\n=== 3. страницы и CSP ===');
for (const page of ['app.html', 'session.html']) {
  const html = read(page), csp = metaCsp(html);
  ok(page + ': есть meta-CSP', !!csp);
  ok(page + ": manifest-src 'self'", csp.includes("manifest-src 'self'"));
  ok(page + ": default-src 'none'", csp.includes("default-src 'none'"));
  ok(page + ': подключён манифест', html.includes('<link rel="manifest" href="./manifest.webmanifest">'));
  ok(page + ': apple-touch-icon', html.includes('rel="apple-touch-icon"'));
  ok(page + ': apple-mobile-web-app-capable', html.includes('apple-mobile-web-app-capable'));
  ok(page + ': манифест идёт после CSP', html.indexOf('Content-Security-Policy') < html.indexOf('rel="manifest"'));
  ok(page + ': нет чужих адресов', !/(?:src|href)="https?:/.test(html));
}
const hdr = read('_headers');
ok("_headers: frame-ancestors 'none'", hdr.includes("frame-ancestors 'none'"));
ok("_headers: manifest-src 'self'", hdr.includes("manifest-src 'self'"));
ok('_headers: нет telegram', !/telegram/i.test(hdr));

console.log('\n=== 4. следов Telegram и бота нет ===');
for (const page of ['app.html', 'session.html', 'sw.js', 'js/loader.js', 'manifest.webmanifest']) {
  const s = read(page);
  ok(page + ': нет telegram', !/telegram|телеграм/i.test(s));
  ok(page + ': нет «бота» и /panic', !/\/panic|(?<![а-яё])бот(?:а|е|у|ом)?(?![а-яё])/i.test(s));
}

console.log('\n=== 5. сервис-воркер-загрузчик и подписанные выпуски ===');
const sw = read('sw.js');
const pub = (sw.match(/const PUB = '([A-Za-z0-9+/=]+)'/) || [])[1] || '';
ok('в sw.js вшит открытый ключ выпусков (P-256, 65 байт)', Buffer.from(pub, 'base64').length === 65 && Buffer.from(pub, 'base64')[0] === 4);
ok('в sw.js нет номера версии: от выпуска к выпуску он не меняется', !/VERSION|runa-v\d/.test(sw));
ok('подпись проверяется через WebCrypto (ECDSA P-256)', /crypto\.subtle\.verify\(\{ name: 'ECDSA', hash: 'SHA-256' \}/.test(sw));
const pqpub = (sw.match(/const PQPUB = '([A-Za-z0-9+/=]*)'/) || [])[1];
ok('место под постквантовый ключ выпусков (ML-DSA-65, 1952 байта; до первой подписи пусто)', pqpub === '' || Buffer.from(pqpub, 'base64').length === 1952);
ok('вторая подпись (ML-DSA-65) обязательна: без неё выпуск не принимается', /importScripts\('\.\/sw-pq\.js'\)/.test(sw) && /typeof x\.q !== 'string' \|\| !PQPUB\) return false/.test(sw) && /self\.RunaPQ\.verify\(unb64\(PQPUB\)/.test(sw));
ok('переходный выпуск: годится пара подписей сверху или в поле n, обе только ключами загрузчика', /if \(!await signedBy\(rel, rel\.m\) && !await signedBy\(rel\.n, rel\.m\)\) throw new Error\('release: подпись'\)/.test(sw) && (sw.match(/importKey\('raw', unb64\(PUB\)/g) || []).length === 1);
ok('обновление ставится, только если записано в журнале выпусков (адрес — из уже установленного выпуска)', /async function listed\(cur, rel\)/.test(sw) && /if \(!cur \|\| !cur\.j\) return;/.test(sw) && /await listed\(st\.cur, rel\);\s*await stage/.test(sw) && /if \(st\.cur && rel\.v > st\.cur\.v\) await listed\(st\.cur, rel\)/.test(sw) && /release: журнал раздвоен/.test(sw));
ok('каждый файл сверяется с хэшем из подписанного списка', /await sha256\(buf\) !== rel\.files\[key\]/.test(sw));
ok('файл не из списка не отдаётся, сеть напрямую не используется', /нет в выпуске/.test(sw) && !/respondWith\(fetch\(/.test(sw) && !/return fetch\(req\)/.test(sw));
ok('выпуск с меньшим номером не принимается', /rel\.v <= st\.cur\.v/.test(sw) && /rel\.v < st\.cur\.v/.test(sw));
ok('/cred, /q/ и /r/ обходят кэш', /p\.endsWith\('\/cred'\) \|\| p\.includes\('\/q\/'\) \|\| p\.includes\('\/r\/'\)/.test(sw));
ok('работающую руну новый загрузчик не перехватывает', (sw.match(/skipWaiting\(\)/g) || []).length === 1 && /if \(!self\.registration\.active\) await self\.skipWaiting\(\)/.test(sw));
ok('заголовки безопасности берутся из подписанного списка', /new Headers\(rel\.h\)/.test(sw));
// номер выпуска — число из ?v= в адресах стилей и модулей; оно одно на все страницы
const vAll = new Set();
for (const f of ['app.html', 'session.html', 'js/chat-ui.js']) {
  const vs = [...read(f).matchAll(/\.(?:css|js)\?v=(\d+)/g)].map(m => m[1]).filter(v => v !== '2');   // fonts.css?v=2 — отдельно
  ok(f + ': в адресах есть ?v=', vs.length > 0);
  vs.forEach(v => vAll.add(v));
}
ok('номер выпуска ?v= один на все страницы', vAll.size === 1, [...vAll].join(','));
// CSP: встроенные скрипты разрешены только по хэшу. Забыл пересчитать после правки — тест скажет (release.py csp)
const { createHash } = await import('node:crypto');
const inlineHashes = html => [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(m => "'sha256-" + createHash('sha256').update(m[1].replace(/\r\n?/g, '\n'), 'utf8').digest('base64') + "'");
for (const page of ['app.html', 'session.html']) {
  const html = read(page), csp = metaCsp(html), src = (csp.match(/script-src[^;]*/) || [''])[0];
  const hs = inlineHashes(html);
  ok(page + ": в script-src нет 'unsafe-inline'", !src.includes("'unsafe-inline'"));
  ok(page + ': у каждого встроенного скрипта свой хэш в meta-CSP (иначе: release.py csp)', hs.length > 0 && hs.every(h => src.includes(h)), hs.length + ' скриптов');
  ok(page + ': все хэши есть и в _headers', hs.every(h => hdr.includes(h)));
  ok(page + ': нет обработчиков в атрибутах (onclick= и т.п.)', !/<[a-z][^>]*\son[a-z]+\s*=/i.test(html.replace(/<script[\s\S]*?<\/script>/gi, '')));
  ok(page + ': сервис-воркер регистрирует только js/loader.js', /<script src="\.\/js\/loader\.js\?v=\d+"><\/script>/.test(html) && !/serviceWorker\.register/.test(html));
}
ok("_headers: в script-src нет 'unsafe-inline'", !(hdr.match(/script-src[^;]*/) || [''])[0].includes("'unsafe-inline'"));
ok('_headers: HSTS и COOP', /Strict-Transport-Security: max-age=\d+/.test(hdr) && /Cross-Origin-Opener-Policy: same-origin/.test(hdr));
const loader = read('js/loader.js');
ok('загрузчик страницы: спрашивает тот воркер, под которым открылась страница', /var first = sw\.controller/.test(loader) && /runa-loader-check' \}, 20000, first\)/.test(loader));
ok('загрузчик страницы: перехват открытой страницы — тревога', /controllerchange/.test(loader));
// что войдёт в выпуск: те же правила, что в release.py и deploy-site.sh
const listDir = d => fs.readdirSync(at(d), { withFileTypes: true }).flatMap(e => e.isDirectory() ? listDir(d + '/' + e.name) : [d + '/' + e.name]);
const shell = [...fs.readdirSync(at('.')).filter(n => /\.(html|js|json|css|webmanifest)$/.test(n) && !['release.json', 'sw.js', 'sw-pq.js'].includes(n)), ...['icons', 'stickers', 'js'].flatMap(listDir)];
for (const need of ['index.html', 'app.html', 'session.html', 'manifest.webmanifest', 'theme.css', 'theme.js', 'skin.css', 'turn-config.json', 'js/chat-core.js', 'js/chat-ui.js', 'js/media.js', 'js/beat.js', 'js/kdf.js', 'js/loader.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'stickers/pack.js', 'stickers/mark.svg', 'stickers/01-privet.svg', 'stickers/still/16-poka.svg'])
  ok('в выпуск входит ' + need, shell.includes(need));
for (const page of ['app.html', 'session.html']) {
  const css = (read(page).match(/href="(\.\/fonts\/fonts\.css[^"]*)"/) || [])[1];
  ok(page + ': шрифты подключены из своей папки', /^\.\/fonts\/fonts\.css/.test(css || ''), css);
}

console.log('\n=== 6. стикеры ===');
const { PACK, AVAS } = await import(at('stickers/pack.js').href);
ok('в паке 40 стикеров', PACK.length === 40);
ok('номера 1..40 подряд', PACK.every((s, i) => s.id === i + 1));
const OLD = ['привет', 'радость', 'люблю', 'смех', 'класс', 'нет', 'шок', 'грусть', 'злость', 'сон', 'думаю', 'подмигнуть', 'голова кружится', 'восторг', 'тсс', 'пока'];
ok('старые номера значат то же самое', OLD.every((l, i) => PACK[i].label === l));
ok('16 аватаров: номера 240..255 подряд, со стикерами не пересекаются', AVAS.length === 16 && AVAS.every((s, i) => s.id === 240 + i));
const rigSrc = read('js/rig.js');
ok('у каждого стикера есть живая сценка', PACK.every(s => new RegExp('^    ' + s.id + ': \\{ pose:', 'm').test(rigSrc)));
for (const file of [...AVAS.map(s => s.file), ...PACK.map(s => 'ava/' + s.file)]) {
  const f = read('stickers/' + file);
  ok(file + ': живой векторный портрет без текста и ссылок, умеет стоять, лёгкий и в выпуске', f.startsWith('<svg') && !/<text|<image|<script|https?:\/\/(?!www\.w3\.org)/.test(f) && f.includes('@keyframes') && f.includes('prefers-reduced-motion') && f.includes('#s:target *{animation:none') && f.includes('#p:target .l{animation-iteration-count:') && f.length < 16000 && shell.includes('stickers/' + file));
}
for (const it of PACK) {
  const live = read('stickers/' + it.file), still = read('stickers/still/' + it.file);
  ok(it.file + ': живой и статичный файлы', live.includes('@keyframes') && !still.includes('@keyframes') && !still.includes('animation:'));
  ok(it.file + ': есть статичный кадр для reduced motion', live.includes('prefers-reduced-motion'));
  ok(it.file + ': нет текста и внешних ссылок', !/<text|<image|<script|https?:\/\/(?!www\.w3\.org)/.test(live + still));
  ok(it.file + ': файл лёгкий', live.length < 16000, Math.round(live.length / 1024) + ' КБ');
  ok(it.file + ': входит в выпуск', shell.includes('stickers/' + it.file) && shell.includes('stickers/still/' + it.file));
}
ok('весь код не вызывает старый svg-символ маскота', !/#m-idle|#m-happy|#m-alert/.test(read('app.html') + read('session.html')));
for (const m of (read('app.html') + read('session.html')).matchAll(/\.\/stickers\/(?:still\/)?([\w-]+)\.svg/g))
  if (!exists('stickers/' + m[1] + '.svg')) ok('нет файла ' + m[0], false);

console.log('\n=== 7. шрифты: файлы на месте ===');
if (exists('fonts/fonts.css')) {
  const css = read('fonts/fonts.css');
  const files = [...new Set([...css.matchAll(/url\(\.\/([^)]+\.woff2)\)/g)].map(m => m[1]))];
  ok('все файлы из fonts.css на месте', files.length > 0 && files.every(f => exists('fonts/' + f)), files.length + ' файлов');
  const signature = f => { const b = fs.readFileSync(at('fonts/' + f)); return b.toString('latin1', 0, 4); };
  ok('это woff2', files.every(f => signature(f) === 'wOF2'));
} else console.log('  (fonts/ нет: это артефакт build.sh, пропускаю)');

console.log('\n' + (fails ? 'ЕСТЬ ПРОБЛЕМЫ ✗ (' + fails + ')' : 'ВСЁ ВЕРНО ✓'));
process.exit(fails ? 1 : 0);
