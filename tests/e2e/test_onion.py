#!/usr/bin/env python3
"""Руна по http, как через адрес .onion в Onion Browser на iPhone: «небезопасная» страница, где браузер отключает
crypto.subtle, Web Locks, буфер обмена и service worker. Всё должно работать и так.

    python tests/e2e/test_onion.py
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from devserver import DevServer  # noqa: E402
from harness import sub, ROOT, Report, make_invite, new_client, open_app, open_chat, say, use_code, wait_js, go_contacts  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

r = Report()
problems = []
tmp = tempfile.mkdtemp()
MB = 18792
HOST = 'runa-onion.test'                                     # не localhost: для браузера это обычный http, как .onion
srv = DevServer(mailbox=f'http://127.0.0.1:{MB}')
srv.behaviour['turn_config'] = json.dumps({'mailbox': '/q'}).encode()
origins = f'http://127.0.0.1:{srv.port},http://{HOST}:{srv.port}'
env = dict(os.environ, RUNA_MAILBOX_PORT=str(MB), RUNA_MAILBOX_DB=os.path.join(tmp, 'm.db'), RUNA_MAILBOX_ORIGINS=origins,
           RUNA_MAILBOX_LIMIT_SCALE='100', RUNA_MAILBOX_TOR_LIST='0')
mb = subprocess.Popen([sys.executable, os.path.join(ROOT, 'runa', 'relay', 'mailbox', 'mailbox_server.py')], env=env)
for _ in range(50):
    try:
        urllib.request.urlopen(f'http://127.0.0.1:{MB}/q/health', timeout=1)
        break
    except OSError:
        time.sleep(.1)
ARGS = ['--disable-features=WebRtcHideLocalIpsWithMdns,HttpsUpgrades,HttpsFirstBalancedModeAutoEnable', '--no-proxy-server', f'--host-resolver-rules=MAP {HOST} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']

try:
    with srv as url, sync_playwright() as p:
        onion = url.replace('127.0.0.1', HOST)
        br = p.chromium.launch(args=ARGS, proxy={'server': 'http://127.0.0.1:9', 'bypass': f'{HOST},127.0.0.1'})
        co, o = new_client(br, onion, problems, 'через tor')
        cn, n = new_client(br, url, problems, 'обычный')
        open_app(o, onion)
        open_app(n, url)

        r.section('1. страница действительно «небезопасная», как .onion по http')
        r.ok('не безопасный контекст', o.evaluate('window.isSecureContext') is False)
        r.ok('crypto.subtle нет', o.evaluate('typeof crypto.subtle') == 'undefined')
        r.ok('web locks нет', o.evaluate("typeof navigator.locks") == 'undefined')
        r.ok('случайные числа есть (без них нельзя)', o.evaluate('typeof crypto.getRandomValues') == 'function')

        r.section('2. приглашение: через tor зовёт обычного')
        code = make_invite(o)
        r.ok('код создан без crypto.subtle', len(code) == 10 and code.isdigit(), code)
        use_code(n, code)
        say(n, 'привет, я с обычного адреса')
        o.click('#invClose') if o.is_visible('#invModal') else None
        open_chat(o, 'контакт')
        wait_js(o, "document.getElementById('convLog').innerText.includes('привет, я с обычного адреса')", 120000)
        r.ok('сообщение дошло до страницы через tor', True)
        say(o, 'и я тебя слышу через tor')
        wait_js(n, "document.getElementById('convLog').innerText.includes('и я тебя слышу через tor')", 120000)
        r.ok('ответ дошёл обратно', True)

        r.section('3. приглашение: обычный зовёт того, кто через tor')
        n.click('#convBack')
        code2 = make_invite(n)
        o.click('#convBack')
        use_code(o, code2)
        r.ok('код открылся без crypto.subtle', o.is_visible('#conv'))
        n.click('#invClose') if n.is_visible('#invModal') else None

        r.section('4. пароль на вход без crypto.subtle')
        o.click('#convBack')
        o.click('#t-settings')
        fp = o.inner_text('#myFp')
        sub(o, 'sec')
        o.click('#lockBtn')
        o.fill('#pass1', 'пароль через tor')
        o.fill('#pass2', 'пароль через tor')
        o.click('#passSave')
        wait_js(o, "JSON.parse(localStorage.getItem('runa_identity_v4')).e === 1", 60000)
        r.ok('пароль поставлен, ключи зашифрованы', True)
        o.reload()
        o.wait_for_selector('#lockModal:not([hidden])', timeout=30000)
        o.fill('#lockPass', 'пароль через tor')
        o.press('#lockPass', 'Enter')
        wait_js(o, "document.getElementById('lockModal')?.hidden && document.getElementById('talkBox')?.childElementCount > 0", 60000)
        o.click('#t-settings')
        r.ok('вход по паролю: те же ключи', o.inner_text('#myFp') == fp)

        r.section('5. вторая вкладка не ведёт чаты параллельно (замена web locks)')
        o2 = co.new_page()
        o2.on('pageerror', lambda e: problems.append(f'[вкладка 2] {e}'))
        o2.goto(onion + '/app.html')
        o2.wait_for_selector('#lockModal:not([hidden])', timeout=30000)
        o2.fill('#lockPass', 'пароль через tor')
        o2.press('#lockPass', 'Enter')
        wait_js(o2, "document.getElementById('lockModal')?.hidden && document.getElementById('talkBox')?.childElementCount > 0", 60000)
        wait_js(o2, "document.getElementById('netState').textContent.includes('другой вкладке')", 20000)
        r.ok('вторая вкладка видит, что чаты ведёт первая', True)
        o2.close()

        r.section('6. копирование без navigator.clipboard')
        o.click('#t-chats')
        o.click('#plusTop')
        wait_js(o, "!!document.querySelector('#invBody .code-big')", 60000)
        o.click('#invBody .btn:has-text("копировать код")')
        o.wait_for_timeout(300)
        txt = o.evaluate("[...document.querySelectorAll('#invBody .btn')].map(b => b.textContent).join('|')")
        r.ok('кнопка честно говорит, получилось ли', 'скопировано' in txt or 'не вышло' in txt, txt)
        br.close()
finally:
    mb.terminate()

r.section('7. консоль')
real = [x for x in problems if 'Failed to load resource' not in x]
r.ok('ошибок нет', not real, '; '.join(real[:4]))
r.finish()
