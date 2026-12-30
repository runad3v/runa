'use strict';
// runa для windows. Код руны лежит внутри приложения (подписанный выпуск), а не приходит с сервера при каждом запуске.
// Вся сеть — только через встроенный Tor и только к lowvisibility.net и api.lowvisibility.net: остальное запрещено.
const { app, BrowserWindow, Menu, Tray, Notification, protocol, net, session, ipcMain, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { Tor, LANES, parseBridges, pause } = require('./tor');
const guard = require('./guard');
const { cleanHeaders, plainAgent } = require('./headers');
const verify = require('./verify');
const update = require('./update');
const bridges = require('./bridges');
const makePurge = require('./purge');
const { Lanes } = require('./onion');

const ORIGIN = 'runa://app';
const SITE = 'https://lowvisibility.net';
const HOSTS = new Set(['lowvisibility.net', 'api.lowvisibility.net']);
const LIVE = /^\/(q|r)\//;
const DESK = new Set(['status.html', 'status.js']);
const ONION_RE = /^http:\/\/[a-z2-7]{56}\.onion$/;
const HIDDEN = process.argv.includes('--hidden');
const PICKS = new Set(['auto', 'direct', 'snowflake', 'obfs4', 'meek', 'custom']);
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json',
  webmanifest: 'application/manifest+json', svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', ico: 'image/x-icon', woff2: 'font/woff2', txt: 'text/plain; charset=utf-8' };

const RES = app.isPackaged ? process.resourcesPath : __dirname;
const BUNDLED = path.join(RES, app.isPackaged ? 'web' : 'app-web');
const TORDIR = path.join(RES, app.isPackaged ? 'tor' : 'app-tor');

protocol.registerSchemesAsPrivileged([{ scheme: 'runa', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
app.commandLine.appendSwitch('webrtc-ip-handling-policy', 'disable_non_proxied_udp');
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy');
// Мимо Tor не уходит ничего, даже то, что Chromium делает сам. Пока Tor не готов, прокси — в никуда; имён компьютер не спрашивает (их
// разбирает Tor). До версии 0.2.3 проверка орфографии при запуске шла за словарём к Google напрямую, со своего ip.
const NOWHERE = 'socks5://127.0.0.1:9';
app.commandLine.appendSwitch('proxy-server', NOWHERE);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND , EXCLUDE 127.0.0.1');
app.commandLine.appendSwitch('disable-component-update');
app.userAgentFallback = plainAgent(app.userAgentFallback);
// Через отладочный порт любая программа этого компьютера прочла бы ключи прямо со страницы
if (app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe'].some(s => app.commandLine.hasSwitch(s))) app.exit(1);
app.on('session-created', s => {
  s.setSpellCheckerEnabled(false); s.setSpellCheckerLanguages([]); s.setSpellCheckerDictionaryDownloadURL(ORIGIN + '/none/');
  s.setProxy({ proxyRules: NOWHERE, proxyBypassRules: '<-loopback>' }).catch(() => {});
});
Menu.setApplicationMenu(null);

let onion = null, lanes = null, tray = null, quitting = false, toldTray = false, exeReady = null, statusWin = null, mainWin = null, tor = null, purge = null, keys = null, web = null, prefs = { bridges: 'auto', custom: '', shield: true };
const prefsFile = () => path.join(app.getPath('userData'), 'desktop.json');
const loadPrefs = () => {
  try { prefs = Object.assign(prefs, JSON.parse(fs.readFileSync(prefsFile(), 'utf8'))); } catch {}
  if (!PICKS.has(prefs.bridges)) prefs.bridges = 'auto';
  if (typeof prefs.custom !== 'string') prefs.custom = '';
  if (!prefs.fresh || !Array.isArray(prefs.fresh.list)) prefs.fresh = null; else prefs.fresh.list = parseBridges(prefs.fresh.list.join('\n'));
  prefs.shield = prefs.shield !== false;
  prefs.autostart = prefs.autostart === true;
};
const savePrefs = () => { try { fs.writeFileSync(prefsFile(), JSON.stringify(prefs)); } catch {} };
const say = msg => { if (statusWin && !statusWin.isDestroyed()) statusWin.webContents.send('runa:status', msg); };

function staticResponse(dir, rel) {
  const name = rel.replace(/^\/+/, '') || 'app.html';
  if (name.includes('..')) return new Response('нет', { status: 404 });
  const desk = name.startsWith('_desk/');
  if (desk && !DESK.has(name.slice(6))) return new Response('нет', { status: 404 });
  const own = desk ? path.join(__dirname, name.slice(6)) : path.join(dir, name);
  const listed = desk || name === 'sw.js' || name === 'sw-pq.js' || name === 'release.json' || Object.prototype.hasOwnProperty.call(web.rel.files, name);
  if (!listed || !fs.existsSync(own) || fs.statSync(own).isDirectory()) return new Response('нет в выпуске', { status: 404 });
  const headers = new Headers(desk ? { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'" } : web.rel.h);
  headers.set('Content-Type', TYPES[name.split('.').pop().toLowerCase()] || 'application/octet-stream');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Cache-Control', 'no-store');
  const body = fs.readFileSync(own);
  // файл могли поправить уже после запуска: странице уходит только то, что сошлось с подписанным списком
  if (!desk && Object.prototype.hasOwnProperty.call(web.rel.files, name) && verify.sha256(body) !== web.rel.files[name]) return new Response('файл не сходится с подписью', { status: 500 });
  return new Response(body, { status: 200, headers });
}

// Почта — только по адресу .onion из подписанного выпуска (turn-config.json): без выходных узлов Tor и без входа.
function readOnion(dir) {
  try { const c = JSON.parse(fs.readFileSync(path.join(dir, 'turn-config.json'), 'utf8')); return typeof c.onion === 'string' && ONION_RE.test(c.onion) ? c.onion : null; } catch { return null; }
}
async function relay(req, url, lane) {
  if (!tor || !tor.port) return new Response('tor ещё не готов', { status: 503 });
  const init = { method: req.method, headers: cleanHeaders(req.headers, SITE), bypassCustomProtocolHandlers: true, redirect: 'manual' };
  if (!['GET', 'HEAD'].includes(req.method)) { init.body = await req.arrayBuffer(); }
  const r = lane === undefined ? await net.fetch(url, init) : await lanes.fetch(lane, url, Object.assign(init, { agentName: app.userAgentFallback }));
  const out = new Headers(r.headers);
  if (out.has('access-control-allow-origin')) out.set('access-control-allow-origin', ORIGIN);
  for (const h of ['set-cookie', 'content-encoding', 'content-length', 'transfer-encoding']) out.delete(h);
  out.set('x-runa-via', lane === undefined ? 'site' : 'onion-lane-' + lane);
  // Ответ сервера — только данные. Окно, открытое прямо по адресу runa://app/r/…, показало бы его страницу на адресе руны, рядом с
  // ключами: поэтому такой документ заперт (без скриптов и с чужим происхождением), а тип «страница» или «скрипт» не проходит.
  out.set('content-security-policy', "default-src 'none'; sandbox"); out.set('x-content-type-options', 'nosniff');
  if (!/^(application\/(json|octet-stream)|text\/plain)\b/i.test(out.get('content-type') || '')) out.set('content-type', 'application/octet-stream');
  return new Response(r.status === 204 || req.method === 'HEAD' ? null : lane === undefined ? await r.arrayBuffer() : r.body, { status: r.status, headers: out });
}

async function wipeStep(req) {
  const step = req.method === 'POST' ? await req.text() : '';
  if (step === 'start') purge.mark(); else if (step === 'finish') await purge.run(); else return new Response('нет', { status: 400 });
  return new Response(null, { status: 204 });
}

function routes() {
  protocol.handle('runa', async req => {
    const u = new URL(req.url);
    if (u.host !== 'app') return new Response('нет', { status: 404 });
    if (u.pathname === '/_native/wipe') return wipeStep(req);
    if (/^\/(app\.html)?$/.test(u.pathname) && purge.pending()) await purge.run();
    if (LIVE.test(u.pathname)) {
      if (onion && u.pathname.startsWith('/q/') && tor && tor.port && lanes) {
        const l = req.headers.get('x-runa-lane'), i = /^\d{1,2}$/.test(l || '') ? +l % LANES : Math.floor(Math.random() * LANES);
        return relay(req, onion + u.pathname + u.search, i);
      }
      return relay(req, SITE + u.pathname + u.search);
    }
    return staticResponse(web.dir, decodeURIComponent(u.pathname));
  });
  protocol.handle('https', req => {
    const u = new URL(req.url);
    if (!HOSTS.has(u.hostname)) return new Response('руна ходит только на свои серверы', { status: 403 });
    return relay(req, u.href);
  });
  protocol.handle('http', () => new Response('руна ходит только через tor и только на свои серверы', { status: 403 }));
}

function harden(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(ORIGIN + '/session.html')) return { action: 'deny' };
    return { action: 'allow', overrideBrowserWindowOptions: { width: 900, height: 820, minWidth: 380, minHeight: 560, backgroundColor: '#0b0b0a', title: 'runa · сессия', autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false, devTools: !app.isPackaged } } };
  });
  contents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGIN + '/')) e.preventDefault(); });
  contents.on('will-attach-webview', e => e.preventDefault());
  contents.on('did-create-window', w => w.setContentProtection(!!(prefs && prefs.shield)));
  if (contents.setWebRTCIPHandlingPolicy) contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
}

const own = wc => { try { return !!wc && wc.getURL().startsWith(ORIGIN + '/'); } catch { return false; } };

function permissions() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, perm, cb, d) => cb(perm === 'media' ? !(d.mediaTypes || []).includes('audio') : perm === 'clipboard-sanitized-write' || perm === 'notifications' || (perm === 'clipboard-read' && own(wc))));
  ses.setPermissionCheckHandler((wc, perm) => perm === 'media' || perm === 'clipboard-sanitized-write' || (perm === 'clipboard-read' && own(wc)));
  ses.setSpellCheckerEnabled(false);
  ses.on('will-download', (e, item) => { item.setSaveDialogOptions({ title: 'сохранить файл' }); });
}

function makeStatus() {
  statusWin = new BrowserWindow({ width: 520, height: 560, resizable: false, backgroundColor: '#0b0b0a', title: 'runa', autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, devTools: !app.isPackaged } });
  statusWin.once('ready-to-show', () => { if (!HIDDEN) statusWin.show(); });
  statusWin.loadURL(ORIGIN + '/_desk/status.html');
  statusWin.on('closed', () => { statusWin = null; if (!mainWin) { quitting = true; app.quit(); } });
}

// Фон: окно закрывается в трей, руна работает дальше — по ней не видно, когда человек сел за компьютер
function showMain() {
  const w = mainWin || statusWin; if (!w) return;
  if (w.isMinimized()) w.restore();
  w.show(); w.focus();
}
function setAutostart(on) {
  prefs.autostart = !!on; savePrefs();
  try { app.setLoginItemSettings({ openAtLogin: prefs.autostart, args: ['--hidden'] }); } catch {}
  if (tray) tray.setContextMenu(trayMenu());
}
function trayMenu() {
  return Menu.buildFromTemplate([
    { label: 'открыть руну', click: showMain },
    { label: 'запускать вместе с windows', type: 'checkbox', checked: prefs.autostart, click: it => setAutostart(it.checked) },
    ...(exeReady ? [{ label: 'обновить до ' + exeReady.v, click: askUpdate }] : []),
    { type: 'separator' },
    { label: 'выйти совсем', click: () => { quitting = true; app.quit(); } }
  ]);
}
function makeTray() {
  if (tray) return;
  tray = new Tray(path.join(__dirname, 'tray.ico'));
  tray.setToolTip('runa — работает в фоне');
  tray.setContextMenu(trayMenu());
  tray.on('click', showMain);
}

function makeMain() {
  mainWin = new BrowserWindow({ width: 1280, height: 820, minWidth: 380, minHeight: 560, backgroundColor: '#0b0b0a', title: 'runa', autoHideMenuBar: true, show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false, devTools: !app.isPackaged } });
  mainWin.setContentProtection(prefs.shield);
  mainWin.once('ready-to-show', () => { if (!HIDDEN) mainWin.show(); if (statusWin) statusWin.close(); });
  mainWin.on('close', e => {
    if (quitting) return;
    e.preventDefault(); mainWin.hide();
    if (!toldTray && Notification.isSupported()) { toldTray = true; new Notification({ title: 'runa', body: 'руна работает в фоне. открыть или выйти совсем — значок справа внизу.', silent: true }).show(); }
  });
  mainWin.on('closed', () => { mainWin = null; quitting = true; app.quit(); });
  mainWin.loadURL(ORIGIN + '/app.html');
}

async function connect() {
  say({ step: 'tor', text: 'запускаю tor…' });
  if (!tor) {
    tor = new Tor(TORDIR, path.join(app.getPath('userData'), 'tor'), s => say(Object.assign({ step: 'tor' }, s)));
    tor.onLost = reconnect;
  }
  const { port, mode } = await tor.start(prefs.bridges, parseBridges(prefs.custom), prefs.fresh && prefs.fresh.list, prefs.last);
  if (prefs.bridges === 'auto' && prefs.last !== mode) { prefs.last = mode; savePrefs(); }
  await session.defaultSession.setProxy({ proxyRules: 'socks5://127.0.0.1:' + port, proxyBypassRules: '<-loopback>' });
  if (lanes) lanes.close();
  lanes = new Lanes(tor.lanePorts);
  say({ step: 'tor', pct: 100, mode, text: 'tor подключён' + (mode !== 'direct' ? ' через мосты (' + mode + ')' : '') });
  return mode;
}

// Tor упал во время работы: без этого руна оставалась без связи до полного перезапуска
let reconnecting = false;
async function reconnect() {
  if (reconnecting || quitting) return;
  reconnecting = true;
  for (let wait = 2000; !quitting && tor && !tor.port; wait = Math.min(wait * 2, 60000)) {
    try { await connect(); } catch { await new Promise(ok => setTimeout(ok, wait)); }
  }
  reconnecting = false;
}

// После «стереть всё» новый профиль не должен прийти на почту по соединениям и цепочкам прежнего: Tor начинает с чистого листа
async function newTrack() {
  if (lanes) { lanes.close(); lanes = null; }
  await session.defaultSession.closeAllConnections().catch(() => {});
  if (tor && tor.port) { tor.stop(); reconnect(); }
}

let heldTold = '';
async function exeCheck() {
  if (!mainWin || exeReady) return;
  const got = await update.installer(net.fetch, keys, path.join(process.env.LOCALAPPDATA || app.getPath('temp'), 'runa-updater'), app.getVersion());
  if (!got) {
    const v = update.appHeld(web.dir, app.getPath('userData'), app.getVersion());
    if (v && v !== heldTold) { heldTold = v; dialog.showMessageBox(mainWin, { type: 'warning', title: 'runa', buttons: ['понятно'], noLink: true, message: 'второй сервер не отдаёт руну ' + v,
      detail: 'в подписанном выпуске новая программа есть, а сервер с установщиками уже несколько часов её не показывает. это сбой или попытка удержать тебя на старой версии. попробуй скачать установщик с главной страницы и сверь sha256.' }); }
    return;
  }
  exeReady = got;
  if (tray) tray.setContextMenu(trayMenu());
  askUpdate();
}

async function askUpdate() {
  if (!exeReady || !mainWin) return;
  const { response } = await dialog.showMessageBox(mainWin, { type: 'info', title: 'runa', buttons: ['обновить сейчас', 'позже'], defaultId: 0, cancelId: 1, noLink: true,
    message: 'руна для windows ' + exeReady.v + ' готова',
    detail: 'у тебя ' + app.getVersion() + '. новая версия уже скачана через tor, подпись и sha256 сверены.\nруна закроется примерно на минуту и откроется сама. ключи и переписки останутся.' });
  if (response === 0) installUpdate();
}

async function installUpdate() {
  if (!exeReady) return;
  // между «скачано» и «обновить» могли пройти дни, а папка доступна любой программе с правами пользователя: сверяем ещё раз,
  // и второй раз — после паузы, прямо перед запуском
  const same = () => { try { return verify.sha256(fs.readFileSync(exeReady.file)) === exeReady.sha256; } catch { return false; } };
  if (!same()) { exeReady = null; if (tray) tray.setContextMenu(trayMenu()); return; }
  quitting = true;
  for (const w of BrowserWindow.getAllWindows()) w.hide();
  if (tor) { tor.stop(); tor = null; }
  await new Promise(ok => setTimeout(ok, 2000));
  if (!same()) { dialog.showErrorBox('runa', 'файл обновления подменили, пока он ждал запуска. руна не обновилась. проверь компьютер на вирусы.'); app.quit(); return; }
  require('child_process').spawn(exeReady.file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  app.quit();
}

// Ждём выбор человека, но не вечно: компьютер мог включиться раньше интернета. Сеть появилась — пробуем сразу, иначе по часам.
function nextTry(ms) {
  return new Promise(ok => {
    const end = Date.now() + ms, dark = !net.isOnline();
    const done = v => { clearInterval(t); ipcMain.removeListener('runa:retry', onPick); ipcMain.removeListener('runa:typing', onType); ok(v); };
    const onPick = (e, v) => done(v || {}), onType = () => clearInterval(t);
    const t = setInterval(() => { if (Date.now() > end || (dark && net.isOnline())) done(null); }, 3000);
    ipcMain.on('runa:retry', onPick);
    ipcMain.on('runa:typing', onType);
  });
}

async function startup() {
  say({ step: 'release', text: 'выпуск ' + web.rel.v + ' — подпись верна' });
  const found = await guard.scan();
  if (found.length) {
    if (statusWin && HIDDEN) statusWin.show();
    say({ step: 'guard', found });
    const go = await new Promise(ok => ipcMain.once('runa:guard', (e, v) => ok(!!v)));
    if (!go) return app.quit();
  }
  for (let fails = 0; ; fails++) {
    try { await connect(); break; }
    catch (e) {
      if (statusWin && HIDDEN && !statusWin.isVisible()) statusWin.show();
      say({ step: 'fail', text: 'tor не подключился: ' + e.message + '. сама повторю чуть позже' });
      const pick = await nextTry(pause(fails));
      if (!pick) continue;
      if (PICKS.has(pick.bridges)) prefs.bridges = pick.bridges;
      if (typeof pick.custom === 'string') prefs.custom = pick.custom.slice(0, 20000);
      savePrefs();
    }
  }
  makeMain();
  makeTray();
  let misses = 0, told = 0;
  const tick = async () => {
    let fine = true;
    try { const v = await update.check(net.fetch, app.getPath('userData'), keys, web.rel); if (v) say({ step: 'update', v }); }
    catch (e) { fine = false; console.warn('обновление:', e.message); }
    try {
      const v = await update.withheld(net.fetch, app.getPath('userData'), keys, web.rel);
      if (v && v !== told && mainWin) { told = v; dialog.showMessageBox(mainWin, { type: 'warning', title: 'runa', buttons: ['понятно'], noLink: true, message: 'сервер не отдаёт выпуск ' + v,
        detail: 'в журнале на втором сервере выпуск ' + v + ' есть уже несколько часов, а почта его не показывает. это сбой или попытка удержать тебя на старой версии. спроси автора по другому каналу.' }); }
    } catch (e) { console.warn('журнал:', e.message); }
    try { await exeCheck(); } catch (e) { fine = false; console.warn('установщик:', e.message); }
    if (bridges.due(prefs.fresh)) {
      try { prefs.fresh = { at: Date.now(), list: await bridges.fetchFresh((u, o) => net.fetch(u, Object.assign({ bypassCustomProtocolHandlers: true }, o)), prefs.fresh && prefs.fresh.list) }; savePrefs(); }
      catch (e) { console.warn('мосты:', e.message); }
    }
    misses = fine ? 0 : misses + 1;
    setTimeout(tick, fine ? 6 * 3600e3 : pause(misses - 1));   // не вышло — скачанное цело, продолжим скоро
  };
  setTimeout(tick, 20000);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showMain);
  app.on('web-contents-created', (e, c) => harden(c));
  app.whenReady().then(() => {
    loadPrefs();
    keys = verify.keys(BUNDLED);
    web = update.current(app.getPath('userData'), BUNDLED, keys);
    onion = readOnion(web.dir);
    purge = makePurge(app.getPath('userData'), () => session.defaultSession, newTrack);
    if (prefs.autostart) setAutostart(true);
    routes();
    permissions();
    ipcMain.handle('runa:prefs', () => ({ bridges: prefs.bridges, custom: prefs.custom, shield: prefs.shield, autostart: prefs.autostart }));
    ipcMain.on('runa:autostart', (e, on) => setAutostart(on));
    ipcMain.on('runa:shield', (e, on) => { prefs.shield = !!on; savePrefs(); if (mainWin) mainWin.setContentProtection(prefs.shield); });
    makeStatus();
    statusWin.webContents.once('did-finish-load', () => startup().catch(e => say({ step: 'fatal', text: e.message })));
  });
  app.on('window-all-closed', () => { if (quitting) app.quit(); });
  app.on('before-quit', () => { quitting = true; if (tor) tor.stop(); });
}
