'use strict';
// node runa/desktop/test_desktop.js — проверка выпуска, журнала, обновления и разбора мостов (нужен prepare.py: app-web/)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const verify = require('./verify');
const update = require('./update');
const { parseBridges, torrc, startOrder, stallOf } = require('./tor');
const bridges = require('./bridges');
const guard = require('./guard');

const WEB = path.join(__dirname, 'app-web');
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
  await ok('файл не сходится с подписью — не ставится', async () => {
    const bad = new Map(site); bad.set('https://lowvisibility.net/app.html', 'подмена');
    const older = Object.assign({}, rel, { v: rel.v - 1 });
    await assert.rejects(update.check(fetcher(bad), fs.mkdtempSync(path.join(os.tmpdir(), 'runa-desk-')), k, older), /не сходится/);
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
  fs.rmSync(tmp, { recursive: true, force: true });

  await ok('мосты: берутся только известные виды', () => {
    const b = parseBridges('Bridge obfs4 1.2.3.4:443 FP cert=x iat-mode=0\nwebtunnel [2001::1]:443 FP url=https://a/b\nhttp://evil\n\nsnowflake 192.0.2.3:80 FP');
    assert.deepStrictEqual(b.map(x => x.split(' ')[0]), ['obfs4', 'webtunnel', 'snowflake']);
  });
  await ok('мосты: строка с переводом строки не протащит лишнюю настройку', () => {
    assert.deepStrictEqual(parseBridges('obfs4 1.2.3.4:1 X\rSocksPort 0.0.0.0:9050').length, 1);
  });
  const sig = path.join(__dirname, 'dist', 'runa-setup-' + require('./package.json').version + '.exe.sig.json');
  if (fs.existsSync(sig)) {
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
  const TOR = path.join(__dirname, 'app-tor');
  await ok('tor: выходит вместе с приложением, слушает только 127.0.0.1', () => {
    const rc = torrc(TOR, 'D', 9100, 9101, 'direct', []);
    assert(rc.includes('__OwningControllerProcess ' + process.pid));
    assert(/SocksPort 127\.0\.0\.1:9100/.test(rc) && /ControlPort 127\.0\.0\.1:9101/.test(rc) && !/UseBridges/.test(rc));
  });
  await ok('tor: странный режим не ломает настройку и не добавляет мостов', () => {
    for (const m of ['constructor', '__proto__', 'toString']) assert(!/UseBridges/.test(torrc(TOR, 'D', 1, 2, m, [])));
    assert(/UseBridges 1/.test(torrc(TOR, 'D', 1, 2, 'snowflake', [])));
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
