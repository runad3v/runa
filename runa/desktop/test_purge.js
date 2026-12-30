'use strict';
// node_modules/electron/dist/electron.exe test_purge.js <файл отчёта> — «стереть всё» не оставляет стёртое в файлах движка
const { app, BrowserWindow, protocol, session } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const makePurge = require('./purge');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-purge-')), out = [], SECRET = 'SECRET-KEY-7781';
app.setPath('userData', dir);
protocol.registerSchemesAsPrivileged([{ scheme: 'runa', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const ok = (name, cond) => out.push((cond ? '  ok   ' : '  FAIL ') + name);
const nap = ms => new Promise(r => setTimeout(r, ms));
const found = (d = dir) => fs.readdirSync(d, { withFileTypes: true }).some(f => {
  const p = path.join(d, f.name);
  if (f.isDirectory()) return found(p);
  try { const b = fs.readFileSync(p); return b.includes(SECRET) || b.includes(Buffer.from(SECRET, 'utf16le')); } catch { return false; }
});

app.whenReady().then(async () => {
  try {
    protocol.handle('runa', () => new Response('<p>x', { headers: { 'content-type': 'text/html' } }));
    const w = new BrowserWindow({ show: false }), js = s => w.webContents.executeJavaScript(s), purge = makePurge(dir, () => session.defaultSession);
    await w.loadURL('runa://app/app.html');
    await js(`localStorage.setItem('k', '${SECRET}'); new Promise(r => { const q = indexedDB.open('f', 1); q.onupgradeneeded = () => q.result.createObjectStore('s');
      q.onsuccess = () => { const t = q.result.transaction('s', 'readwrite'); t.objectStore('s').put('${SECRET}', 1); t.oncomplete = () => { q.result.close(); r(1); }; }; })`);
    await nap(7000);
    ok('секрет лежит в файлах профиля', found());
    await js("localStorage.clear(); new Promise(r => { const q = indexedDB.deleteDatabase('f'); q.onsuccess = q.onerror = () => r(1); })");
    await nap(6000);
    ok('одного стирания со страницы мало (иначе чистка не нужна)', found());
    purge.mark();
    ok('пометка стоит', purge.pending());
    await Promise.all([purge.run(), purge.run()]);
    await nap(1500);
    ok('после чистки секрета нет ни в одном файле', !found());
    ok('пометка снята', !purge.pending());
    await js("localStorage.setItem('n', 'новый')");
    ok('хранилище работает дальше', await js("localStorage.getItem('n')") === 'новый');
  } catch (e) { ok('проверка дошла до конца: ' + e.message, false); }
  fs.writeFileSync(process.argv[process.argv.length - 1], out.join('\n') + '\n');
  app.exit(out.some(x => x.includes('FAIL')) ? 1 : 0);
});
