#!/usr/bin/env python3
"""Проверка ЖИВОГО сайта двумя браузерами: python tests/e2e/test_live.py [адрес] [папка для скриншотов]
Создаёт одноразовые профили и в конце стирает их вместе с очередями на сервере."""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from harness import sub, Report, connect, new_client, open_app, open_chat, say, wait_js  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

url = sys.argv[1] if len(sys.argv) > 1 else 'https://lowvisibility.net'
shots = sys.argv[2] if len(sys.argv) > 2 else None
r = Report()
problems = []


with sync_playwright() as p:
    br = p.chromium.launch()
    ca, a = new_client(br, url, problems, 'аня', viewport=(1280, 800))
    cb, b = new_client(br, url, problems, 'боря')
    open_app(a, url)
    open_app(b, url)

    r.section('1. живой сайт и установка')
    cdp = ca.new_cdp_session(a)
    r.ok('манифест без ошибок', not cdp.send('Page.getAppManifest').get('errors'))
    h = a.request.get(url + '/').headers
    r.ok('заголовки: CSP и запрет фреймов', "frame-ancestors 'none'" in h.get('content-security-policy', ''))
    r.ok('заголовок Onion-Location', '.onion' in h.get('onion-location', ''), h.get('onion-location', '')[:40])
    wait_js(a, "!!navigator.serviceWorker.controller", 30000)
    u1 = a.evaluate("fetch('./turn-config.json',{cache:'no-store'}).then(r=>r.json()).then(c=>fetch(c.cred,{cache:'no-store'})).then(r=>r.json()).then(j=>j.username)")
    u2 = a.evaluate("fetch('./turn-config.json',{cache:'no-store'}).then(r=>r.json()).then(c=>fetch(c.cred,{cache:'no-store'})).then(r=>r.json()).then(j=>j.username)")
    r.ok('пароль ретранслятора не из кэша (старый баг)', u1 != u2)

    r.section('2. чат через настоящий почтовый сервер: одноразовый код')
    sizes, batches, mixed = [], [], []
    a.on('request', lambda q: sizes.append(len(q.post_data_buffer or b'')) if q.url.endswith('/q/send') else batches.append(len(q.post_data_buffer or b'')) if q.url.endswith('/q/sendb') else mixed.append(len(q.post_data_buffer or b'')) if q.url.endswith('/r/x') else None)
    connect(a, b)
    r.ok('код сработал, у бори открыт чат', b.is_visible('#conv'))
    say(b, 'привет с живого сервера')
    open_chat(a, 'контакт')
    wait_js(a, "document.getElementById('convLog').innerText.includes('привет с живого сервера')", 120000)
    r.ok('сообщение дошло без «принять»', True)
    say(a, 'слышу, всё работает. ' * 200)
    wait_js(b, "document.getElementById('convLog').innerText.includes('слышу, всё работает. слышу')", 180000)
    r.ok('длинный ответ дошёл частями', True)
    b.click('#convStkBtn')
    b.click('#convStk button:nth-child(3)')
    a.wait_for_selector('#convLog .bub.sticker svg.rig', timeout=120000)
    r.ok('стикер дошёл', True)
    wait_js(b, "[...document.querySelectorAll('#convLog .bub.me .meta')].some(m => m.title.startsWith('прочитано'))", 180000)
    r.ok('статус «прочитано» (чат открыт у собеседника)', True)
    if mixed:
        r.ok('ровный ритм через микс: каждый такт — 5 запечатанных записей v2 (X25519 + ML-KEM)', set(mixed) == {5 * 5303}, str(sorted(set(mixed))))
        r.ok('напрямую в почту ничего не пишется', not sizes and not batches)
    else:
        r.ok('одиночные пакеты — ровно 4096 байт', set(sizes) <= {4096}, str(sorted(set(sizes))))
        r.ok('ровный ритм: каждая запись — 5 пакетов по 4 кб', batches and set(batches) == {5 * (43 + 4096)}, str(sorted(set(batches))))

    r.section('2а. фото: метаданные остались на устройстве')
    import tempfile
    from PIL import Image
    tmpd = tempfile.mkdtemp()
    im = Image.new('RGB', (2000, 1500), (40, 110, 190))
    for x in range(0, 2000, 50):
        im.paste((240, 190, 50), (x, 300, x + 25, 1200))
    ex = Image.Exif()
    ex[0x010F] = 'LIVE-TEST-CAMERA'
    ex.get_ifd(0x8825).update({1: 'N', 2: (59.0, 56.0, 0.0), 3: 'E', 4: (30.0, 19.0, 0.0)})
    photo = os.path.join(tmpd, 'IMG_20261110_150000.jpg')
    im.save(photo, 'JPEG', quality=88, exif=ex.tobytes())
    if not b.is_visible('#conv'):
        open_chat(b, 'контакт')
    b.set_input_files('#pickMedia', photo)
    b.wait_for_selector('#sheetBox .att-notes li', timeout=30000)
    b.click('#sheetBox .btn.primary:has-text("отправить")')
    try:
        a.wait_for_selector('#convLog .bub.them .media.vis img.full.in', timeout=240000)
    except Exception:
        dbg = "JSON.stringify((() => { const S = JSON.parse(localStorage.getItem('runa_chats_v1')); return { rf: Object.values(S.rf || {}).map(r => [r.got, r.n, r.c]), ch: Object.values(S.ch).map(c => ({ st: c.st, tx: !!c.tx, txb: !!c.txb, rxb: !!c.rxb, out: c.out.length, upl: (c.upl || []).map(u => [u.st, u.nx, u.n]) })) }; })())"
        print('DBG A', a.evaluate(dbg))
        print('DBG B', b.evaluate(dbg))
        print('DBG A hist', a.evaluate("JSON.stringify(Object.keys(localStorage).filter(k => k.startsWith('runa_hist_v2:')).map(k => JSON.parse(localStorage.getItem(k)).filter(x => x.f).map(x => [x.me, x.st, x.f.ok, x.f.kd])))"))
        print('DBG A html', a.evaluate("[...document.querySelectorAll('#convLog .bub.has-file')].map(e => e.outerHTML.slice(0, 400)).join(' || ') || 'нет пузыря'"))
        print('DBG A conv open', a.evaluate("!document.getElementById('conv').hidden"), a.evaluate("document.getElementById('convName').textContent"))
        raise
    a.click('#convLog .bub.them .media.vis')
    a.wait_for_selector('.viewer .vw-body img', timeout=10000)
    with a.expect_download() as dl:
        a.click('.viewer .ibtn[aria-label="сохранить"]')
    got = os.path.join(tmpd, 'got.jpg')
    dl.value.save_as(got)
    g = Image.open(got)
    r.ok('фото дошло через живой сервер: пересжато, без exif и gps', max(g.size) == 1280 and not g.getexif().get_ifd(0x8825) and b'LIVE-TEST' not in open(got, 'rb').read(), str(g.size))
    a.keyboard.press('Escape')
    if shots:
        a.wait_for_timeout(500)
        a.screenshot(path=os.path.join(shots, 'live-desktop-chat.png'))
        b.screenshot(path=os.path.join(shots, 'live-mobile-chat.png'))

    r.section('2б. сервер честно говорит, что ты не через tor')
    r.ok('/q/tor: «нет»', a.evaluate("fetch('/q/tor',{cache:'no-store'}).then(r=>r.json()).then(j=>j.tor)") is False)

    r.section('2в. перенос на другое устройство по коду')
    if a.is_visible('#conv') and a.viewport_size['width'] < 900:
        a.click('#convBack')
    a.click('#t-settings')
    fp_a = a.inner_text('#myFp')
    sub(a, 'sec')
    a.click('#keysOut')
    a.wait_for_selector('#sheetBox .code-big.tx', timeout=60000)
    tx = a.inner_text('#sheetBox .code-big.tx')
    a.click('#sheetBox .btn:has-text("закрыть")')
    cn, n = new_client(br, url, problems, 'новый телефон')
    open_app(n, url)
    n.click('#t-settings')
    sub(n, 'sec')
    n.click('#keysRecv')
    n.fill('#sheetBox input.code-in', tx)
    n.click('#sheetBox .btn.primary:has-text("принять")')
    n.wait_for_selector('#askModal:not([hidden])', timeout=60000)
    n.click('#askOk')
    n.wait_for_timeout(1500)
    wait_js(n, "document.getElementById('boot')?.hidden && document.getElementById('talkBox')?.childElementCount > 0", 60000)
    n.click('#t-settings')
    r.ok('на новом устройстве тот же отпечаток', n.inner_text('#myFp') == fp_a)
    n.click('#t-chats')
    n.click('#panicTop')
    n.click('#panicLocal')                                  # только это устройство: ключи те же, что у «а»
    n.wait_for_selector('.wiped h1:has-text("всё стёрто")', timeout=15000)
    cn.close()

    r.section('3. сессия через свой ретранслятор: ip скрыт')
    cc, c = new_client(br, url, problems, 'с1')
    cd, d = new_client(br, url, problems, 'с2')
    for pg in (c, d):
        pg.goto(url + '/session.html')
        pg.wait_for_selector('#screen-start:not([hidden])', timeout=30000)
        r.ok('ретранслятор включён всегда: галочки, чтобы его снять, нет', pg.query_selector('#relayOn') is None and 'ip скрыт' in pg.inner_text('#relayRow') and pg.query_selector('#coverOn') is None)
    c.click('#btnCreate')
    try:
        wait_js(c, "document.getElementById('offerOut').value.length > 500", 90000)
    except TimeoutError:
        raise SystemExit('сессия: приглашение не создалось — ' + c.inner_text('#status') + ' | ' + c.inner_text('#errA'))
    offer = c.input_value('#offerOut')
    d.click('#btnJoin')
    d.fill('#offerIn', offer)
    d.click('#makeAnswer')
    wait_js(d, "document.getElementById('answerOut').value.length > 500", 40000)
    c.fill('#answerIn', d.input_value('#answerOut'))
    c.click('#connectA')
    c.wait_for_selector('#screen-sas:not([hidden])', timeout=40000)
    d.wait_for_selector('#screen-sas:not([hidden])', timeout=40000)
    c.click('#sasOk')
    d.click('#sasOk')
    c.wait_for_selector('#chat:not([hidden])')
    r.ok('соединение через ретранслятор', 'ретранслятор' in c.inner_text('#pillText'), c.inner_text('#pillText'))
    r.ok('в предложении только адрес ретранслятора', ' typ host' not in offer and offer)
    d.wait_for_selector('#chat:not([hidden])')
    wait_js(d, "!document.getElementById('msg').disabled", 20000)
    c.fill('#msg', 'через coturn')
    c.click('#send')
    d.wait_for_selector('#log .bub.them', timeout=15000)
    r.ok('сообщение прошло', d.inner_text('#log .bub.them') == 'через coturn')
    c.click('#endNow')
    cc.close()
    cd.close()

    r.section('4. уборка аварийной кнопкой: профили и очереди стёрты')
    for pg in (a, b):
        if pg.is_visible('#conv') and pg.viewport_size['width'] < 900:
            pg.click('#convBack')
        pg.click('#t-chats')
        pg.click('#panicTop')
        pg.click('#panicConfirm')
        pg.wait_for_selector('.wiped h1:has-text("всё стёрто")', timeout=15000)
    r.ok('стёрто', True)
    ca.close()
    cb.close()
    br.close()

r.section('5. консоль')
real = [x for x in problems if 'Failed to load resource' not in x]
r.ok('ошибок нет', not real, '; '.join(real[:4]))
r.finish()
