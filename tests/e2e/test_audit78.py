#!/usr/bin/env python3
"""Проверки по итогам аудита (выпуск 78) в настоящем браузере: python tests/e2e/test_audit78.py
Каждая воспроизводит найденную дыру: на выпуске 77 она красная."""
import http.server
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from devserver import DevServer  # noqa: E402
from harness import ROOT, Report, connect, open_app, say, sub, wait_js  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

r = Report()
tmp = tempfile.mkdtemp()
MB = 18797
srv = DevServer(mailbox=f'http://127.0.0.1:{MB}')
srv.behaviour['turn_config'] = json.dumps({'mailbox': '/q', 'direct': True}).encode()
A, B = f'http://127.0.0.1:{srv.port}', f'http://localhost:{srv.port}'      # два адреса — два хранилища в одном браузере
env = dict(os.environ, RUNA_MAILBOX_PORT=str(MB), RUNA_MAILBOX_DB=os.path.join(tmp, 'm.db'), RUNA_MAILBOX_ORIGINS=A + ',' + B,
           RUNA_MAILBOX_LIMIT_SCALE='100', RUNA_MAILBOX_TOR_LIST='0')
mb = subprocess.Popen([sys.executable, os.path.join(ROOT, 'runa', 'relay', 'mailbox', 'mailbox_server.py')], env=env)
goto = {'u': 'about:blank'}
MY_ID = """async () => { const v = JSON.parse(localStorage.getItem('runa_identity_v4')), u = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const h = await crypto.subtle.digest('SHA-256', new Uint8Array([...u(v.xPub), ...u(v.kemEk)]));
  return [...new Uint8Array(h)].slice(0, 8).map(y => y.toString(16).padStart(2, '0')).join(''); }"""
PREFS = "JSON.parse(localStorage.getItem('runa_prefs_v1') || '{}').wall"


class Evil(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        d = ('<script>location.href=%s</script>' % json.dumps(goto['u'])).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/html')
        self.send_header('Content-Length', str(len(d)))
        self.end_headers()
        self.wfile.write(d)


evil = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Evil)
threading.Thread(target=evil.serve_forever, daemon=True).start()
prof = os.path.join(tmp, 'prof')
try:
    for _ in range(50):
        try:
            urllib.request.urlopen(f'http://127.0.0.1:{MB}/q/health', timeout=1)
            break
        except OSError:
            time.sleep(.1)
    with srv, sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(prof, channel='chromium', viewport={'width': 390, 'height': 844}, locale='ru-RU',
                                                   args=['--disable-features=WebRtcHideLocalIpsWithMdns', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'])
        ctx.add_init_script("try { if (location.hostname !== '' && !localStorage.getItem('runa_onboarded_v2')) localStorage.setItem('runa_onboarded_v2', '1'); } catch (e) {}")
        a, b = ctx.pages[0], ctx.new_page()
        open_app(a, A)
        open_app(b, B)
        connect(a, b)
        b.wait_for_timeout(1500)
        say(b, 'привет')
        wait_js(a, "document.getElementById('talkBox').innerText.includes('привет')", 60000)
        bid = b.evaluate(MY_ID)

        r.section('1. чужая страница не отправит ничего от имени человека')
        for what, h in (('старая ссылка на создание', f'go=create&via={bid}'), ('выдуманная метка', 's=' + 'ab' * 16)):
            before = b.inner_text('#convLog')
            goto['u'] = f'{A}/session.html#{h}'
            c = ctx.new_page()
            c.goto(f'http://127.0.0.1:{evil.server_address[1]}/')
            c.wait_for_selector('#screen-start:not([hidden]), #screen-create:not([hidden])', timeout=30000)
            c.wait_for_timeout(4000)
            b.wait_for_timeout(5000)
            r.ok(f'{what}: в чат ничего не ушло', b.inner_text('#convLog') == before, b.inner_text('#convLog')[len(before):][:60])
            c.close()

        r.section('2. своя кнопка работает: приглашение и ответ ходят через чат сами')
        a.bring_to_front()                                      # в фоновой вкладке браузер не рисует кадры, и нажатия ждут вечно
        if not a.is_visible('#conv'):
            a.click('#t-chats')
            a.click('#talkBox .chat-row')
        a.click('#convMore')
        a.wait_for_timeout(600)
        with ctx.expect_page() as pop:
            a.click('#sheetBox button:has-text("живая сессия")')
        sa = pop.value
        b.bring_to_front()
        b.wait_for_selector('#convLog button:has-text("присоединиться")', timeout=60000)
        r.ok('приглашение дошло в чат', True)
        with ctx.expect_page() as pop:
            b.click('#convLog button:has-text("присоединиться")')
        sb = pop.value
        try:
            for s in (sa, sb):
                s.wait_for_selector('#screen-sas:not([hidden])', timeout=60000)
        except Exception:
            for s in (sa, sb):
                print('   ', s.url, '|', s.inner_text('#status'))
            print('   чат ани:', a.inner_text('#convLog')[-200:], '| чат бори:', b.inner_text('#convLog')[-200:])
            raise
        r.ok('канал открылся сам, коды совпали', sa.inner_text('#sasCode') == sb.inner_text('#sasCode'))
        for s in (sa, sb):
            s.bring_to_front()
            s.click('#sasOk')
            s.wait_for_selector('#chat:not([hidden])', timeout=10000)

        r.section('3. имя файла в сессии не перевернуть')
        sb.set_input_files('#file', {'name': 'фото\u202egpj.exe', 'mimeType': 'application/octet-stream', 'buffer': b'MZ' + bytes(64)})
        sb.click('#log button:has-text("отправить как есть")')
        sa.wait_for_selector('#log .bub.file.them', timeout=20000)
        name = sa.evaluate("document.querySelector('#log .bub.file.them a').download")
        r.ok('разворот текста вырезан', '\u202e' not in name, ascii(name))

        r.section('4. «стереть всё» закрывает и живую сессию')
        sb.fill('#msg', 'тайна-сессии')
        sb.keyboard.press('Enter')
        wait_js(sa, "document.body.innerText.includes('тайна-сессии')", 10000)
        a.bring_to_front()
        if a.is_visible('#convBack'):
            a.click('#convBack')
        a.click('#t-chats')
        a.click('#panicTop')
        a.click('#panicConfirm')
        a.wait_for_selector('.wiped p:has-text("кэш приложения удалены")', timeout=30000)
        sa.wait_for_timeout(1500)
        r.ok('переписка сессии убрана с экрана', not sa.evaluate("document.body.innerText.includes('тайна-сессии')"))
        wait_js(sb, "document.getElementById('chat').hidden || document.body.innerText.includes('завершил')", 20000)
        r.ok('и канал закрыт', True)
        sa.close()
        sb.close()

        r.section('5. пароль-обманка не оставляет следа в настройках')
        c = ctx.new_page()
        a.close()                                               # стёртая вкладка ещё держит право вести чаты
        open_app(c, A)
        wait_js(c, "!!JSON.parse(localStorage.getItem('runa_chats_v1') || '{}').inbox", 30000)
        c.evaluate("() => { RunaTheme.set('look', 'classic'); localStorage.setItem('runa_wall_v1', JSON.stringify('data:image/jpeg;base64,AAAA')); RunaTheme.set('wall', 'photo'); }")
        c.reload()
        c.wait_for_timeout(2500)
        c.click('#t-settings')
        for btn, pw in (('#lockBtn', 'настоящий пароль 1'), ('#duressBtn', 'обманка-обманка 2')):
            sub(c, 'sec')
            c.click(btn)
            c.fill('#pass1', pw)
            c.fill('#pass2', pw)
            c.click('#passSave')
            c.wait_for_timeout(9000)
        r.ok('до обманки стоит своё фото', c.evaluate(PREFS) == 'photo', str(c.evaluate(PREFS)))
        c.reload()
        c.wait_for_selector('#lockModal:not([hidden])')
        c.fill('#lockPass', 'обманка-обманка 2')
        c.press('#lockPass', 'Enter')
        wait_js(c, "document.getElementById('lockModal').hidden && document.getElementById('talkBox').childElementCount > 0", 60000)
        r.ok('после обманки в настройках нет «своего фото» без фото', c.evaluate(PREFS) != 'photo', str(c.evaluate(PREFS)))
        ctx.close()

    r.section('6. история браузера не хранит номер собеседника')
    urls = []
    for root, _, fs in os.walk(prof):
        if 'History' in fs:
            db = sqlite3.connect(os.path.join(root, 'History'))
            urls += [u for u, in db.execute('select url from urls') if 'session.html' in u and u.startswith((A, B))]
            db.close()
    mine = [u for u in urls if 'go=create&via=' not in u]          # ту ссылку открывала злая страница, а не руна
    r.ok('в адресах сессии нет ни номера, ни приглашения', mine and not any('via=' in u or 'j=' in u for u in mine), '; '.join(u[-60:] for u in mine))
finally:
    mb.terminate()
    evil.shutdown()
    time.sleep(.5)
    shutil.rmtree(tmp, ignore_errors=True)
r.finish()
