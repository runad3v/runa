'use strict';
// node runa/desktop/test_desktop.js — проверка выпуска, журнала, обновления и разбора мостов. Нужен prepare.py (app-web/, app-tor/)
// или стенд с тестовым ключом: python tests/desk_fixture.py <папка>, затем RUNA_DESK=<папка>
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const verify = require('./verify');
const update = require('./update');
const { Tor, parseBridges, torrc, torPath, startOrder, stallOf, freePorts, pause } = require('./tor');
const bridges = require('./bridges');
const guard = require('./guard');
const { cleanHeaders, plainAgent } = require('./headers');

const BASE = process.env.RUNA_DESK || __dirname, WEB = path.join(BASE, 'app-web');
let fails = 0;
const ok = (name, fn) => Promise.resolve().then(fn).then(() => console.log('  ok  ', name), e => { fails++; console.log('  FAIL', name, '-', e.message); });

(async () => {
  const k = verify.keys(WEB);
  const text = fs.readFileSync(path.join(WEB, 'release.json'), 'utf8');
  const rel = verify.release(k, text);

  await ok('встроенный выпуск проходит проверку', () => assert(rel.v >= 38 && rel.files['app.html']));
  await ok('подделанный список не проходит', () => {
    const r = JSON.parse(text); r.m = r.m.replace('"v":', '"v":1');
    assert.throws(() => verify.release(k, JSON.stringify(r)), /подпись/);
  });
  await ok('без ML-DSA подписи не проходит', () => {
    const r = JSON.parse(text); delete r.q;
    assert.throws(() => verify.release(k, JSON.stringify(r)), /подпись/);
  });
  await ok('подпись в n годится, если она верная', () => {
    const r = JSON.parse(text); const pair = { s: r.s, q: r.q }; r.s = r.s.replace(/^./, c => c === 'A' ? 'B' : 'A'); r.n = pair;
    assert.strictEqual(verify.release(k, JSON.stringify(r)).v, rel.v);
  });
  await ok('журнал: выпуск есть', () => verify.listed('1 ' + 'a'.repeat(64) + '\n' + rel.v + ' ' + rel.mh + '\n', rel));
  await ok('журнал: выпуска нет', () => assert.throws(() => verify.listed('1 ' + 'a'.repeat(64), rel), /нет в журнале/));
  await ok('журнал: раздвоен', () => assert.throws(() => verify.listed(rel.v + ' ' + rel.mh + '\n' + rel.v + ' ' + 'b'.repeat(64), rel), /раздвоен/));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-desk-'));
  const site = new Map([['https://lowvisibility.net/release.json', text]]);
  for (const f of Object.keys(rel.files)) site.set('https://lowvisibility.net/' + f, fs.readFileSync(path.join(WEB, f)));
  site.set(rel.j, rel.v + ' ' + rel.mh + '\n');
  const fetcher = map => async url => {
    if (!map.has(url)) return { ok: false, status: 404 };
    const b = Buffer.from(map.get(url));
    return { ok: true, status: 200, text: async () => b.toString('utf8'), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) };
  };
  await ok('тот же выпуск — обновления нет', async () => assert.strictEqual(await update.check(fetcher(site), tmp, k, rel), null));
  await ok('больший выпуск ставится, если всё сходится', async () => {
    const older = Object.assign({}, rel, { v: rel.v - 1 });
    fs.mkdirSync(path.join(tmp, 'releases', '3'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'releases', String(older.v)), { recursive: true });
    assert.strictEqual(await update.check(fetcher(site), tmp, k, older), rel.v);
    assert(!fs.existsSync(path.join(tmp, 'releases', '3')), 'старый выпуск не убран');
    assert(fs.existsSync(path.join(tmp, 'releases', String(older.v))), 'текущий выпуск убран');
    assert(fs.existsSync(path.join(tmp, 'releases', String(rel.v), 'app.html')));
    assert.strictEqual(update.current(tmp, WEB, k).dir, path.join(WEB));
  });
  await ok('уже скачанный выпуск второй раз не качается, испорченный — качается', async () => {
    const older = Object.assign({}, rel, { v: rel.v - 1 }), urls = [], spy = u => { urls.push(u); return fetcher(site)(u); };
    assert.strictEqual(await update.check(spy, tmp, k, older), rel.v);
    assert.deepStrictEqual(urls, ['https://lowvisibility.net/release.json']);
    fs.writeFileSync(path.join(tmp, 'releases', String(rel.v), 'app.html'), 'чужое');
    assert.strictEqual(await update.check(spy, tmp, k, older), rel.v);
    assert(urls.length > 5 && fs.readFileSync(path.join(tmp, 'releases', String(rel.v), 'app.html')).equals(fs.readFileSync(path.join(WEB, 'app.html'))));
  });
  await ok('файл не сходится с подписью — не ставится', async () => {
    const bad = new Map(site); bad.set('https://lowvisibility.net/app.html', 'подмена');
    const older = Object.assign({}, rel, { v: rel.v - 1 });
    await assert.rejects(update.check(fetcher(bad), fs.mkdtempSync(path.join(os.tmpdir(), 'runa-desk-')), k, older), /не сходится/);
  });
  await ok('обрыв посреди обновления: в следующий раз качается только недостающее', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-desk-')), older = Object.assign({}, rel, { v: rel.v - 1 }), all = Object.keys(rel.files).length;
    let n = 0; const cut = u => { if (++n > 40) throw new Error('обрыв'); return fetcher(site)(u); };
    await assert.rejects(update.check(cut, d, k, older), /обрыв/);
    fs.writeFileSync(path.join(d, 'releases', rel.v + '.part', Object.keys(rel.files)[0]), 'испорчено');
    const urls = []; assert.strictEqual(await update.check(u => { urls.push(u); return fetcher(site)(u); }, d, k, older), rel.v);
    assert(urls.length > 10 && urls.length < all - 20, 'запросов: ' + urls.length);
    for (const [f, h] of Object.entries(rel.files)) assert.strictEqual(verify.sha256(fs.readFileSync(path.join(d, 'releases', String(rel.v), f))), h);
  });
  await ok('большой файл докачивается с места обрыва и сверяется целиком', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-desk-')), body = require('crypto').randomBytes(21e6), dst = path.join(d, 'x.exe'), want = verify.sha256(body);
    let n = 0, sent = 0, live = 2;
    const srv = async (u, o) => {
      if (++n > live) throw new Error('обрыв');
      const m = /^bytes=(\d+)-(\d+)$/.exec(o.headers.Range), b = body.subarray(+m[1], +m[2] + 1); sent += b.length;
      return { ok: true, status: 206, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) };
    };
    await assert.rejects(update.pull(srv, 'u', body.length, want, dst, 1), /обрыв/);
    assert(!fs.existsSync(dst)); live = 1e9;
    await update.pull(srv, 'u', body.length, want, dst, 1);
    assert(sent === body.length && fs.readFileSync(dst).equals(body), 'скачано ' + sent);
    const whole = async () => ({ ok: true, status: 200, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length) });
    await update.pull(whole, 'u', body.length, want, path.join(d, 'y.exe'), 1);
    await assert.rejects(update.pull(whole, 'u', body.length, 'a'.repeat(64), path.join(d, 'z.exe'), 1), /не сходится/);
    assert(!fs.existsSync(path.join(d, 'z.exe')) && !fs.existsSync(path.join(d, 'z.exe.part')));
  });
  await ok('выпуска нет в журнале — не ставится', async () => {
    const bad = new Map(site); bad.set(rel.j, '');
    const older = Object.assign({}, rel, { v: rel.v - 1 });
    await assert.rejects(update.check(fetcher(bad), fs.mkdtempSync(path.join(os.tmpdir(), 'runa-desk-')), k, older), /журнале/);
  });
  await ok('скачанный выпуск выбирается, только если он новее встроенного', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-desk-'));
    fs.mkdirSync(path.join(d, 'releases', '999'), { recursive: true });
    fs.writeFileSync(path.join(d, 'current.json'), JSON.stringify({ v: 999 }));
    fs.writeFileSync(path.join(d, 'releases', '999', 'release.json'), text);
    assert.strictEqual(update.current(d, WEB, k).dir, WEB);
  });
  await ok('файл скачанного выпуска поправили на диске — берётся встроенный', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-desk-')), older = path.join(d, 'old');
    fs.cpSync(WEB, older, { recursive: true });               // «встроенный» — тот же, но номером меньше: подменим разбор только для него
    const real = verify.release;
    const dir = path.join(d, 'releases', String(rel.v)); fs.mkdirSync(path.dirname(dir), { recursive: true }); fs.cpSync(WEB, dir, { recursive: true });
    fs.writeFileSync(path.join(d, 'current.json'), JSON.stringify({ v: rel.v }));
    const pick = () => { let i = 0; verify.release = (kk, t) => { const x = real(kk, t); return i++ === 0 ? Object.assign({}, x, { v: x.v - 1 }) : x; }; try { return update.current(d, older, k).dir; } finally { verify.release = real; } };
    assert.strictEqual(pick(), dir, 'целый выпуск должен выбираться');
    fs.appendFileSync(path.join(dir, 'js', 'chat-core.js'), '\n// лишнее');
    assert.strictEqual(pick(), older, 'изменённый выпуск взят');
    fs.appendFileSync(path.join(older, 'js', 'chat-core.js'), '\n// лишнее');
    assert.throws(pick, /изменены/);
  });
  fs.rmSync(tmp, { recursive: true, force: true });

  await ok('мосты: берутся только известные виды', () => {
    const b = parseBridges('Bridge obfs4 1.2.3.4:443 FP cert=x iat-mode=0\nwebtunnel [2001::1]:443 FP url=https://a/b\nhttp://evil\n\nsnowflake 192.0.2.3:80 FP');
    assert.deepStrictEqual(b.map(x => x.split(' ')[0]), ['obfs4', 'webtunnel', 'snowflake']);
  });
  await ok('мосты: строка с переводом строки не протащит лишнюю настройку', () => {
    assert.deepStrictEqual(parseBridges('obfs4 1.2.3.4:1 X\rSocksPort 0.0.0.0:9050').length, 1);
  });
  await ok('второй сервер молчит о новой программе: предупреждение, только если это длится часами', () => {
    const w = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-desk-')), u = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-desk-')), h = 3600e3, set = v => fs.writeFileSync(path.join(w, 'apps.json'), v);
    assert.strictEqual(update.appHeld(w, u, '0.2.7', h), '', 'выпуск без apps.json');
    set('{"windows":"0.2.7"}'); assert.strictEqual(update.appHeld(w, u, '0.2.7', h), ''); set('{"windows":"9.9"}'); assert.strictEqual(update.appHeld(w, u, '0.2.7', h), '');
    set('{"windows":"0.2.8"}'); assert.strictEqual(update.appHeld(w, u, '0.2.7', h), ''); assert.strictEqual(update.appHeld(w, u, '0.2.7', 3 * h), ''); assert.strictEqual(update.appHeld(w, u, '0.2.7', 8 * h), '0.2.8');
    set('{"windows":"0.2.9"}'); assert.strictEqual(update.appHeld(w, u, '0.2.7', 9 * h), '', 'у новой версии свой отсчёт'); assert.strictEqual(update.appHeld(w, u, '0.2.9', 20 * h), ''); assert(!fs.existsSync(path.join(u, 'app-held.json')));
  });
  await ok('описание другого файла за установщик не сойдёт', async () => {
    const real = verify.signed; verify.signed = () => ({ kind: 'android', version: '9.9.9', file: 'runa-setup-9.9.9.exe', sha256: 'a'.repeat(64), size: 5 });
    try { await assert.rejects(update.installer(async () => ({ ok: true, status: 200, text: async () => '' }), null, os.tmpdir(), '0.0.1'), /не от установщика/); } finally { verify.signed = real; }
  });
  const sig = path.join(__dirname, 'dist', 'runa-setup-' + require('./package.json').version + '.exe.sig.json');
  if (fs.existsSync(sig)) {
    const k = verify.keys(path.join(__dirname, '..', 'miniapp'));   // установщик подписан настоящим ключом, даже если стенд — тестовым
    await ok('описание установщика: подпись верна', () => assert(/^\d+\.\d+\.\d+$/.test(verify.signed(k, fs.readFileSync(sig, 'utf8')).version)));
    await ok('описание установщика: подмена не проходит', () => {
      const d = JSON.parse(fs.readFileSync(sig, 'utf8')); d.m = d.m.replace(/"version":"[^"]+"/, '"version":"9.9.9"');
      assert.throws(() => verify.signed(k, JSON.stringify(d)), /подпись/);
    });
    const d = verify.signed(k, fs.readFileSync(sig, 'utf8')), exe = path.join(__dirname, 'dist', d.file);
    if (fs.existsSync(exe)) {
      const DLU = 'https://api.lowvisibility.net/dl/', body = fs.readFileSync(exe);
      const shop = (b2) => fetcher(new Map([[DLU + 'latest.sig.json', fs.readFileSync(sig)], [DLU + d.file, b2]]));
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-upd-'));
      await ok('новая программа: та же версия — ничего не качаем', async () => assert.strictEqual(await update.installer(shop(body), k, dir, d.version), null));
      await ok('новая программа: скачана, сверена и лежит в папке обновлений', async () => {
        const got = await update.installer(shop(body), k, dir, '0.0.1');
        assert.strictEqual(got.v, d.version); assert.strictEqual(verify.sha256(fs.readFileSync(got.file)), d.sha256);
      });
      await ok('новая программа: подменённый файл не ставится', async () => {
        const bad = Buffer.from(body); bad[bad.length - 1] ^= 1;
        await assert.rejects(update.installer(shop(bad), k, fs.mkdtempSync(path.join(os.tmpdir(), 'runa-upd-')), '0.0.1'), /не сходится/);
      });
      await ok('новая программа: версии сравниваются по числам', () => assert(update.newer('0.10.0', '0.9.9') && !update.newer('0.2.1', '0.2.1') && !update.newer('0.2.0', '0.2.1')));
    }
  }
  await ok('дорожки: у каждой свой вход в tor, чужие запросы в её цепочку не попадут', async () => {
    const net = require('net'), http = require('http'), { Lanes } = require('./onion'), seen = [], conns = [];
    const mail = http.createServer((q, s) => { let n = 0; q.on('data', d => { n += d.length; }); q.on('end', () => { const again = q.socket.used; q.socket.used = true; if (q.url === '/q/stale' && again) return q.socket.destroy(); if (q.url === '/q/drip') { s.writeHead(200); const t = setInterval(() => s.write('x'), 50); s.on('close', () => clearInterval(t)); s.on('error', () => {}); return; } if (q.url === '/q/huge') { s.writeHead(200); const b = Buffer.alloc(1 << 20); (function go() { while (s.write(b)); s.once('drain', go); })(); s.on('error', () => {}); return; } s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ n, h: q.headers, m: q.method })); }); });
    await new Promise(r => mail.listen(0, '127.0.0.1', r));
    const socks = net.createServer(c => { conns.push(c); let st = 0; c.on('error', () => {}); c.on('data', d => {
      if (st === 0) { st = 1; if (!d.subarray(2).includes(2)) return c.end(Buffer.from([5, 255])); c.write(Buffer.from([5, 2])); }
      else if (st === 1) { st = 2; const u = d.subarray(2, 2 + d[1]).toString(), p = d.subarray(3 + d[1]).toString(); seen.push(u + ':' + p); c.write(Buffer.from([1, 0])); }
      else if (st === 2) { st = 3; seen.push(d.subarray(5, 5 + d[4]).toString()); const m = net.connect(mail.address().port, '127.0.0.1', () => { c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); c.removeAllListeners('data'); c.pipe(m); m.pipe(c); }); m.on('error', () => {}); }
    }); });
    await new Promise(r => socks.listen(0, '127.0.0.1', r));
    const port = socks.address().port, L = new Lanes([port, port]), host = 'a'.repeat(56) + '.onion', go = (i, p = '/q/pollb') => L.fetch(i, 'http://' + host + p, { method: 'POST', headers: new Headers({ 'content-type': 'x/y' }), body: new Uint8Array(5000).buffer, agentName: 'UA' });
    const a = await go(0), b = await go(0), c = await go(1), j = JSON.parse(a.body);
    assert(a.status === 200 && b.status === 200 && c.status === 200 && j.n === 5000 && j.m === 'POST' && j.h['user-agent'] === 'UA' && j.h.host === host);
    const logins = seen.filter(x => x.includes(':'));
    assert(logins.length === 2 && logins[0] !== logins[1] && logins.every(x => /^[0-9a-f]{32}:[0-9a-f]{32}$/.test(x)) && seen.filter(x => x === host).length === 2, seen.join(' '));
    await assert.rejects(go(0, '/q/huge'), /слишком большой/);
    assert.strictEqual((await go(1, '/q/stale')).status, 200, 'умершее соединение не повторено');
    { const w = Lanes.WHOLE_MS; Lanes.WHOLE_MS = 600; await assert.rejects(go(1, '/q/drip'), /слишком долго/); Lanes.WHOLE_MS = w; }
    const before = conns.filter(x => !x.destroyed).length; L.close(); await new Promise(r => setTimeout(r, 200));
    assert(before > 0 && conns.every(x => x.destroyed || x.readableEnded), 'после «стереть всё» соединения живы');
    const noauth = net.createServer(x => x.on('data', () => x.write(Buffer.from([5, 0])))); await new Promise(r => noauth.listen(0, '127.0.0.1', r));
    await assert.rejects(new Lanes([noauth.address().port]).fetch(0, 'http://' + host + '/q/x', { headers: new Headers(), agentName: 'UA' }), /парол/);
    noauth.close(); socks.close(); mail.close();
  });
  await ok('журнал знает выпуск, которого почта не показывает: предупреждаем через несколько часов', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-desk-')), ahead = new Map(site); ahead.set(rel.j, rel.v + ' ' + rel.mh + '\n' + (rel.v + 1) + ' ' + 'c'.repeat(64) + '\n');
    assert.strictEqual(await update.withheld(fetcher(site), d, k, rel), 0);
    assert.strictEqual(await update.withheld(fetcher(ahead), d, k, rel), 0);
    assert.strictEqual(await update.withheld(fetcher(ahead), d, k, rel, Date.now() + 6e5), 0);
    assert.strictEqual(await update.withheld(fetcher(ahead), d, k, rel, Date.now() + 6 * 3600e3), rel.v + 1);
    assert.strictEqual(await update.withheld(fetcher(site), d, k, rel), 0);
    assert.strictEqual(await update.withheld(fetcher(ahead), d, k, rel, Date.now() + 6 * 3600e3), 0);
  });
  const TOR = path.join(BASE, 'app-tor');
  await ok('tor: выходит вместе с приложением, слушает только 127.0.0.1', () => {
    const rc = torrc(TOR, 'D', 9100, 9101, 'direct', []);
    assert(rc.includes('__OwningControllerProcess ' + process.pid));
    assert(/SocksPort 127\.0\.0\.1:9100/.test(rc) && /ControlPort 127\.0\.0\.1:9101/.test(rc) && !/UseBridges/.test(rc));
  });
  await ok('tor: странный режим не ломает настройку и не добавляет мостов', () => {
    for (const m of ['constructor', '__proto__', 'toString']) assert(!/UseBridges/.test(torrc(TOR, 'D', 1, 2, m, [])));
    assert(/UseBridges 1/.test(torrc(TOR, 'D', 1, 2, 'snowflake', [])));
  });
  await ok('tor: пробел в пути (имя пользователя «Иван Петров») не обрывает запуск мостов', () => {
    const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'runa tor ')), 'app-tor');
    fs.mkdirSync(path.join(d, 'pt'), { recursive: true });
    fs.copyFileSync(path.join(TOR, 'pt', 'pt_config.json'), path.join(d, 'pt', 'pt_config.json'));
    const exec = torrc(d, 'D', 1, 2, 'snowflake', []).split('\n').filter(x => x.startsWith('ClientTransportPlugin'));
    assert(exec.length === 2 && exec.every(x => x.split(' ').length === 4 && x.endsWith(path.join('pt', 'lyrebird.exe'))), exec.join(' | '));
  });
  await ok('tor: кириллица в пути — в настройке и аргументах tor только ascii, пути ведут куда надо', () => {
    const dir = 'C:\\Users\\Мария Иванова\\AppData\\Local\\Programs\\runa\\resources\\tor', data = 'C:\\Users\\Мария Иванова\\AppData\\Roaming\\runa\\tor';
    const d = torPath(dir, data);
    assert(/^[\x20-\x7e]+$/.test(d) && path.win32.resolve(dir, d) === data, d);
    assert.strictEqual(torPath('C:\\runa\\tor', 'C:\\data\\tor'), path.join('..', '..', 'data', 'tor'));
    const rc = torrc(TOR, d, 1, 2, 'snowflake', []);
    assert(/^[\x00-\x7f]*$/.test(rc), rc.split('\n').filter(x => /[^\x00-\x7f]/.test(x)).join(' | '));
  });
  if (fs.existsSync(path.join(TOR, 'tor.exe'))) {
    await ok('tor: живой tor.exe с кириллицей в каталоге данных пишет журнал туда, а не в папку с кракозябрами', async () => {
      const data = fs.mkdtempSync(path.join(os.tmpdir(), 'руна проверка '));
      const [port, ctl] = await freePorts(2), d = torPath(TOR, data);
      fs.writeFileSync(path.join(data, 'torrc'), torrc(TOR, d, port, ctl, 'direct', []));
      const p = require('child_process').spawn(path.join(TOR, 'tor.exe'), ['-f', path.join(d, 'torrc')], { cwd: TOR, stdio: 'ignore', windowsHide: true });
      try {
        for (let i = 0; i < 40 && !fs.existsSync(path.join(data, 'tor.log')); i++) await new Promise(r => setTimeout(r, 250));
        assert(fs.existsSync(path.join(data, 'tor.log')), 'журнала нет в ' + data);
      } finally { p.kill(); await new Promise(r => setTimeout(r, 1000)); try { fs.rmSync(data, { recursive: true, force: true }); } catch {} }
    });
  }
  await ok('tor: порты дорожек не повторяются', async () => {
    for (let i = 0; i < 60; i++) { const p = await freePorts(34); assert.strictEqual(new Set(p).size, 34); }
  });
  await ok('порядок: сначала тот, что сработал в прошлый раз, свежие мосты — до встроенных', () => {
    assert.deepStrictEqual(startOrder('auto', true, 'fresh'), ['fresh', 'direct', 'snowflake', 'obfs4', 'meek']);
    assert.deepStrictEqual(startOrder('auto', false, 'fresh'), ['direct', 'snowflake', 'obfs4', 'meek']);
    assert.deepStrictEqual(startOrder('obfs4', true, 'fresh'), ['obfs4']);
    assert.deepStrictEqual(startOrder('auto', true, 'snowflake'), ['snowflake', 'fresh', 'direct', 'obfs4', 'meek']);
    assert.deepStrictEqual(startOrder('auto', true, 'direct'), ['direct', 'fresh', 'snowflake', 'obfs4', 'meek']);
    assert.deepStrictEqual(startOrder('auto', true, null), ['direct', 'fresh', 'snowflake', 'obfs4', 'meek']);
    assert.deepStrictEqual(startOrder('auto', false, 'meek'), ['meek', 'direct', 'snowflake', 'obfs4']);
  });
  await ok('tor умер сам — руна узнаёт об этом, остановили мы — нет', () => {
    const { EventEmitter } = require('events'), t = new Tor('d', 'd'), p = new EventEmitter(); let lost = 0;
    p.kill = () => {}; t.onLost = () => lost++;
    t.proc = p; t.port = 5; t.lanePorts = [6]; t.watch(p); p.emit('exit', 1);
    assert(lost === 1 && t.port === 0 && t.proc === null && t.lanePorts.length === 0);
    const q = new EventEmitter(); q.kill = () => {};
    t.proc = q; t.port = 5; t.watch(q); t.stop(); q.emit('exit', 0);
    assert(lost === 1 && t.port === 0);
  });
  await ok('в запросах нет языка и версии программы', () => {
    const h = cleanHeaders(new Headers({ 'accept-language': 'ru-RU', 'user-agent': 'x runa/0.2.3 Electron/45', referer: 'r', 'sec-ch-ua': 'z', 'sec-fetch-mode': 'cors', 'x-runa-lane': '3', origin: 'runa://app', 'x-q-token': 't', 'content-type': 'application/json' }), 'https://s');
    assert.deepStrictEqual([...h.keys()].sort(), ['accept-language', 'content-type', 'origin', 'x-q-token']);
    assert(h.get('origin') === 'https://s' && h.get('accept-language') === 'en-US,en;q=0.5' && h.get('x-q-token') === 't');
    assert.strictEqual(plainAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) runa/0.2.3 Chrome/150.0.0.0 Electron/45.8.2 Safari/537.36'), 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36');
  });
  await ok('плохая связь: крупные куски рвутся — докачивает мелкими', async () => {
    const body = Buffer.alloc(5e6, 7), dst = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'runa-pull-')), 'a.bin');
    const net = async (u, o) => { const [a, b] = o.headers.Range.slice(6).split('-').map(Number); if (b - a > 6e5) throw new Error('обрыв'); return new Response(body.subarray(a, b + 1), { status: 206 }); };
    await update.pull(net, 'https://x/a.bin', body.length, verify.sha256(body), dst, 1);
    assert.strictEqual(fs.statSync(dst).size, body.length);
  });
  await ok('не подключилась — пробует сама: через минуту, потом реже, но не реже раза в 10 минут', () => assert.deepStrictEqual([0, 1, 2, 9].map(pause), [60000, 120000, 240000, 600000]));
  await ok('напрямую ждём 20 с, мосты — 45 с', () => assert(stallOf('direct') === 20000 && stallOf('fresh') === 45000 && stallOf('meek') === 45000));
  await ok('свежие мосты: в настройку tor идут только они', () => {
    const rc = torrc(TOR, 'D', 1, 2, 'fresh', ['webtunnel [2001:db8::1]:443 AAAA url=https://a.example/x']);
    assert(/Bridge webtunnel/.test(rc) && !/Bridge obfs4/.test(rc));
  });
  await ok('свежие мосты: разбор ответа, webtunnel первыми, мусор отбрасывается', async () => {
    const body = { settings: [{ bridges: { type: 'obfs4', bridge_strings: ['obfs4 1.2.3.4:443 FP cert=x iat-mode=0', 'evil\nSocksPort 9'] } }, { bridges: { type: 'webtunnel', bridge_strings: ['webtunnel [2001:db8::2]:443 BBBB url=https://b.example/y'] } }] };
    const list = await bridges.fetchFresh(async () => ({ ok: true, json: async () => body }), ['webtunnel [2001:db8::3]:443 CCCC url=https://c.example/z']);
    assert.deepStrictEqual(list.map(x => x.split(' ')[0]), ['webtunnel', 'obfs4', 'webtunnel']);
    assert(bridges.due(null) && !bridges.due({ at: Date.now(), list }));
  });
  await ok('проверка процессов отвечает списком', async () => assert(Array.isArray(await guard.scan())));

  console.log(fails ? '\nПРОБЛЕМЫ: ' + fails : '\nВСЁ ВЕРНО ✓');
  process.exit(fails ? 1 : 0);
})();
