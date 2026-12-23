#!/usr/bin/env python3
"""Проверки по итогам аудита (выпуск 72) в настоящем браузере: python tests/e2e/test_audit.py
Каждая воспроизводит найденную дыру: на выпуске 71 она красная."""
import json
import mimetypes
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.request
from urllib.parse import urlsplit

sys.path.insert(0, os.path.dirname(__file__))
from devserver import DevServer  # noqa: E402
from harness import CHROMIUM_ARGS, ROOT, Report, connect, new_client, open_app, open_chat, say, sub, wait_js  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

r = Report()
problems = []
tmp = tempfile.mkdtemp()
MB_PORT = 18795
srv = DevServer(mailbox=f'http://127.0.0.1:{MB_PORT}')
srv.behaviour['turn_config'] = json.dumps({'mailbox': '/q'}).encode()
env = dict(os.environ, RUNA_MAILBOX_PORT=str(MB_PORT), RUNA_MAILBOX_DB=os.path.join(tmp, 'm.db'), RUNA_MAILBOX_ORIGINS=f'http://127.0.0.1:{srv.port}',
           RUNA_MAILBOX_LIMIT_SCALE='100', RUNA_MAILBOX_TOR_LIST='0')
mb = subprocess.Popen([sys.executable, os.path.join(ROOT, 'runa', 'relay', 'mailbox', 'mailbox_server.py')], env=env)
for _ in range(50):
    try:
        urllib.request.urlopen(f'http://127.0.0.1:{MB_PORT}/q/health', timeout=1)
        break
    except OSError:
        time.sleep(.1)

EVIL = '<!doctype html><title>evil</title><body><pre id="x"></pre><script>document.getElementById("x").textContent = "УКРАДЕНО " + (localStorage.getItem("runa_identity_v4") || "");</script>'.encode()


def gps_jpeg(path):
    from PIL import Image
    im = Image.new('RGB', (64, 48), (200, 120, 40))
    ex = Image.Exif()
    ex[0x0110] = 'iPhone 16 Pro'                                # модель телефона
    ex[0x8825] = {1: 'N', 2: (59.0, 56.0, 19.0), 3: 'E', 4: (30.0, 18.0, 53.0)}   # координаты снимка
    im.save(path, exif=ex)
    return path


try:
    with srv as url, sync_playwright() as p:
        br = p.chromium.launch(args=CHROMIUM_ARGS)
        ca, a = new_client(br, url, problems, 'аня')
        cb, b = new_client(br, url, problems, 'боря')
        open_app(a, url)
        open_app(b, url)
        connect(a, b)
        a.click('#t-chats')
        wait_js(a, "document.querySelectorAll('#talkBox .chat-row').length > 0", 90000)

        r.section('1. сервер не может отдать свою страницу на адресе руны')
        a.evaluate("navigator.serviceWorker.ready.then(() => 1)")
        wait_js(a, "!!navigator.serviceWorker.controller", 30000)
        for path in ('/r/evil', '/q/evil', '/release.json', '/cred'):
            srv.behaviour['raw'] = {path: EVIL}
            t = ca.new_page()
            t.goto(url + path)
            t.wait_for_timeout(400)
            r.ok(f'переход на {path}: чужой код не запустился', 'УКРАДЕНО' not in t.content())
            t.close()
        srv.behaviour['raw'] = {'/r/frame': EVIL}
        got = a.evaluate("fetch('/r/frame').then(r => r.text()).then(x => x.includes('evil'))")
        r.ok('а запросы данных с тех же адресов по-прежнему идут мимо кэша', got)
        srv.behaviour['raw'] = {}

        r.section('2. ссылка переноса не превращается в чужой тег')
        cn, n = new_client(br, url, problems, 'новый')
        sent = []
        n.on('request', lambda q: sent.append((q.url, q.post_data or '')) if '/q/tag' in q.url else None)
        link = 'abcdefgh' + '2' * 16                             # код переноса, начинающийся с буквы: таких 69 из 100
        for prefix, who in (('#x=', 'ссылка новой руны'), ('#t=', 'ссылка прежней руны')):
            n.goto(url + '/app.html?' + prefix[1] + prefix + link)
            n.wait_for_selector('#sheetBox input', timeout=30000)
            n.wait_for_timeout(700)
            r.ok(f'{who}: открылось «принять с другого устройства»', 'принять с другого устройства' in n.inner_text('#sheetBox'), n.inner_text('#sheetBox h3'))
        r.ok('код переноса не ушёл на сервер как тег', not any(link in d for _, d in sent), str(sent)[:120])
        n.goto(url + '/app.html?z#t=danatag')
        n.wait_for_selector('#sheetBox textarea', timeout=30000)
        r.ok('обычная ссылка на тег работает', 'написать по тегу' in n.inner_text('#sheetBox'))

        r.section('3. поиск по своим чатам не уходит на сервер')
        q = []
        a.on('request', lambda x: q.append(x.post_data or '') if '/q/dir/find' in x.url else None)
        a.click('#t-chats')
        a.fill('#chatSearch', 'мама и папа')
        a.wait_for_timeout(1500)
        r.ok('набранное осталось на устройстве', not q, str(q)[:100])
        a.click('#talkBox .req-banner:has-text("среди каналов")')
        a.wait_for_timeout(800)
        r.ok('на сервер — только по нажатию', len(q) == 1 and 'мама и папа' in json.loads(q[0])['q'])
        a.fill('#chatSearch', '')

        r.section('4. резервная копия')
        open_chat(b, 'контакт') if b.locator('#talkBox .chat-row:has-text("контакт")').count() else open_chat(b, '')
        say(b, 'до копии')
        open_chat(a, '')
        wait_js(a, "document.getElementById('convLog').innerText.includes('до копии')", 120000)
        a.click('#convBack')
        a.click('#t-settings')
        fp = a.inner_text('#myFp')
        sub(a, 'sec')
        a.click('#bakOut')
        code = a.inner_text('#sheetBox .code-big.tx')
        r.ok('код копии — 24 знака', len(code.replace('-', '')) == 24, code)
        r.ok('без проверки кода файл не скачать', a.is_disabled('#sheetBox .btn.primary'))
        a.check('#sheetBox input.switch', force=True)
        a.fill('#sheetBox input.code-in', code[-4:])
        with a.expect_download() as dl:
            a.click('#sheetBox .btn.primary')
        a.wait_for_selector('#bakDone:not([hidden])')
        r.ok('пока не сказал «у меня», копии как бы нет', a.evaluate("localStorage.getItem('runa_backup_at_v1')") is None)
        a.click('#bakDone')
        r.ok('подтвердил — дата копии записана', a.evaluate("+localStorage.getItem('runa_backup_at_v1')") > 0)
        path = os.path.join(tmp, 'copy.bin')
        dl.value.save_as(path)
        raw = open(path, 'rb').read()
        r.ok('файл кратен 64 КБ и не выдаёт, что это', (len(raw) - 28) % 65536 == 0 and b'runa' not in raw and b'xPriv' not in raw, f'{len(raw)} байт')
        ca.close()                                              # «очистил данные сайта»
        cr, x = new_client(br, url, problems, 'аня после очистки')
        open_app(x, url)
        x.click('#t-settings')
        r.ok('без копии это другой человек', x.inner_text('#myFp') != fp)
        sub(x, 'sec')
        x.click('#bakIn')
        x.set_input_files('#sheetBox input[type=file]', path)
        x.fill('#sheetBox input.code-in', '0' * 24)
        x.click('#sheetBox .btn.primary')
        x.wait_for_selector('#sheetBox .err:not([hidden])', timeout=20000)
        r.ok('чужой код не подходит', 'не подошёл' in x.inner_text('#sheetBox .err'))
        x.fill('#sheetBox input.code-in', code.upper())
        x.click('#sheetBox .btn.primary')
        x.wait_for_selector('#askModal:not([hidden])', timeout=20000)
        x.click('#askOk')
        x.wait_for_timeout(1500)
        wait_js(x, "document.getElementById('boot').hidden && document.querySelectorAll('#talkBox .chat-row').length > 0", 60000)
        x.click('#t-settings')
        r.ok('из копии — тот же отпечаток', x.inner_text('#myFp') == fp)
        open_chat(x, '')
        r.ok('переписка на месте', 'до копии' in x.inner_text('#convLog'))
        say(x, 'я вернулась')
        wait_js(b, "document.getElementById('convLog').innerText.includes('я вернулась')", 240000)
        say(b, 'с возвращением')
        wait_js(x, "document.getElementById('convLog').innerText.includes('с возвращением')", 240000)
        r.ok('чат ожил в обе стороны', True)

        r.section('5. пароль поставили во второй вкладке')
        t2 = cr.new_page()
        open_app(t2, url)
        sub(t2, 'sec')
        t2.click('#lockBtn')
        t2.fill('#pass1', 'четыре слова для пароля')
        t2.fill('#pass2', 'четыре слова для пароля')
        t2.click('#passSave')
        wait_js(t2, "document.getElementById('lockLabel').textContent.includes('снять')", 60000)
        x.wait_for_selector('#lockModal:not([hidden])', timeout=30000)
        r.ok('первая вкладка закрылась на пароль', True)
        t2.wait_for_timeout(6000)
        plain = t2.evaluate("Object.keys(localStorage).filter(k => /^runa_(identity|contacts|chats|hist)/.test(k) && JSON.parse(localStorage.getItem(k)).e !== 1)")
        r.ok('ни одна запись не легла открытым текстом', plain == [], str(plain))
        cr.close()

        r.section('6. живая сессия вырезает место съёмки')
        jpg = gps_jpeg(os.path.join(tmp, 'IMG_20261110_142233.jpg'))
        src = open(jpg, 'rb').read()
        r.ok('в исходнике есть модель телефона и координаты', b'iPhone 16 Pro' in src and b'\x88\x25' in src or b'\x25\x88' in src)
        sess = []
        for who in ('аня', 'боря'):
            c, pg = new_client(br, url, problems, who)
            c.route('**/turn-config.json', lambda route: route.fulfill(status=200, content_type='application/json', body='{"direct": true}'))
            pg.goto(url + '/session.html')
            pg.wait_for_selector('#screen-start:not([hidden])', timeout=30000)
            sess.append(pg)
        s1, s2 = sess
        s1.click('#btnCreate')
        wait_js(s1, "document.getElementById('offerOut').value.length > 500", 30000)
        s2.click('#btnJoin')
        s2.fill('#offerIn', s1.input_value('#offerOut'))
        s2.click('#makeAnswer')
        wait_js(s2, "document.getElementById('answerOut').value.length > 500", 30000)
        s1.fill('#answerIn', s2.input_value('#answerOut'))
        s1.click('#connectA')
        for pg in sess:
            pg.wait_for_selector('#screen-sas:not([hidden])', timeout=30000)
        r.ok('коды безопасности совпали', s1.inner_text('#sasCode') == s2.inner_text('#sasCode'))
        for pg in sess:
            pg.click('#sasOk')
            pg.wait_for_selector('#chat:not([hidden])', timeout=8000)
        s1.set_input_files('#file', jpg)
        s2.wait_for_selector('#log .bub.file.them img', timeout=30000)
        with s2.expect_download() as dl:                        # fetch к blob: запрещает CSP, поэтому — как человек, через «сохранить»
            s2.click('#log .bub.file.them a')
        dl.value.save_as(os.path.join(tmp, 'got.jpg'))
        got = open(os.path.join(tmp, 'got.jpg'), 'rb').read()
        r.ok('у собеседника картинка без модели и координат', got[:2] == b'\xff\xd8' and b'iPhone' not in got and b'Exif' not in got, f'{len(got)} байт')
        name = s2.evaluate("document.querySelector('#log .bub.file.them a').download")
        r.ok('имя файла с датой съёмки заменено', not re.search(r'2026', name), name)

        r.section('7. руна для android: файл доходит до приложения')
        # настоящий shell.js из приложения и настоящая политика страницы; вместо самого приложения — приёмник сообщений
        site, shell = os.path.join(ROOT, 'runa', 'miniapp'), os.path.join(ROOT, 'runa', 'android', 'app', 'src', 'main', 'assets', 'shell.js')

        def from_apk(route):
            f = os.path.join(site, *(urlsplit(route.request.url).path.strip('/') or 'app.html').split('/'))
            if os.path.isfile(f):
                route.fulfill(status=200, body=open(f, 'rb').read(), content_type=mimetypes.guess_type(f)[0] or 'application/octet-stream')
            else:
                route.fulfill(status=404, body='')
        cn = br.new_context()
        cn.route('https://runa.invalid/**', from_apk)
        cn.add_init_script("""try { localStorage.setItem('runa_onboarded_v2', '1'); } catch (e) {} window.__out = []; window.runaNet = { postMessage(t) { const d = JSON.parse(t);
            if (d.t === 'q') setTimeout(() => this.onmessage && this.onmessage({ data: JSON.stringify({ id: d.id, e: 'нет связи' }) }), 50); else window.__out.push(d); } };""")
        cn.add_init_script(path=shell)
        n = cn.new_page()
        open_app(n, 'https://runa.invalid')
        n.click('#t-settings')
        sub(n, 'sec')
        n.click('#bakOut')
        n.fill('#sheetBox input.code-in', n.inner_text('#sheetBox .code-big.tx')[-4:])
        n.click('#sheetBox .btn.primary')
        wait_js(n, "window.__out.some(x => x.t === 'save')", 10000)
        got = n.evaluate("(() => { const x = window.__out.find(x => x.t === 'save'); return [x.name, atob(x.b).length]; })()")
        r.ok('копия ушла в приложение целиком', got[0].endswith('.bin') and got[1] > 65536 and (got[1] - 28) % 65536 == 0, str(got))
        cn.close()
        br.close()
finally:
    mb.terminate()

r.section('8. консоль')
real = [x for x in problems if 'Failed to load resource' not in x]
r.ok('ошибок нет', not real, '; '.join(real[:4]))
r.finish()
