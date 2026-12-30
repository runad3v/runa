#!/usr/bin/env python3
"""Скриншоты интерфейса для записки и README: python tests/e2e/shots.py [папка]
Поднимает локальный сайт и почтовый сервер, проходит путь «пригласить → написать» двумя браузерами."""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from devserver import DevServer  # noqa: E402
from harness import CHROMIUM_ARGS, ROOT, connect, new_client, open_app, open_chat, say, wait_js, go_contacts  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'design', 'screenshots', 'v6')
os.makedirs(OUT, exist_ok=True)
tmp = tempfile.mkdtemp()
MB = 18791
srv = DevServer(mailbox=f'http://127.0.0.1:{MB}')
srv.behaviour['turn_config'] = json.dumps({'mailbox': '/q', 'onion': 'http://example2xyzexample2xyz.onion'}).encode()
env = dict(os.environ, RUNA_MAILBOX_PORT=str(MB), RUNA_MAILBOX_DB=os.path.join(tmp, 'm.db'), RUNA_MAILBOX_ORIGINS=f'http://127.0.0.1:{srv.port}', RUNA_MAILBOX_LIMIT_SCALE='100', RUNA_MAILBOX_TOR_LIST='0')
mb = subprocess.Popen([sys.executable, os.path.join(ROOT, 'runa', 'relay', 'mailbox', 'mailbox_server.py')], env=env)
for _ in range(50):
    try:
        urllib.request.urlopen(f'http://127.0.0.1:{MB}/q/health', timeout=1)
        break
    except OSError:
        time.sleep(.1)


def shot(page, name):
    page.wait_for_timeout(450)                 # окна и пузыри успевают доехать
    page.screenshot(path=os.path.join(OUT, name + '.png'))


try:
    with srv as url, sync_playwright() as p:
        br = p.chromium.launch(args=CHROMIUM_ARGS)
        seed = {'runa_onboarded_v2': '1', **({'runa_prefs_v1': os.environ['RUNA_SHOT_PREFS']} if os.environ.get('RUNA_SHOT_PREFS') else {})}
        ca, a = new_client(br, url, None, 'аня', storage=seed)
        cb, b = new_client(br, url, None, 'боря', viewport=(1280, 800), storage=seed)
        open_app(a, url)
        open_app(b, url)
        wait_js(a, "!!document.querySelector('#talkBox .empty-cta')", 20000)
        shot(a, '01-empty')
        a.click('#t-settings')
        a.fill('#meName', 'аня')
        a.press('#meName', 'Tab')
        shot(a, '02-settings')
        a.click('#setNav [data-go="look"]')
        shot(a, '02a-look')
        a.click('#subBack')
        a.click('#t-conn')
        shot(a, '02b-conn')
        a.click('#t-news')
        shot(a, '02c-news')
        a.click('#t-chats')
        a.click('#chatSearch')
        shot(a, '02d-search')
        a.click('#plusTop')
        wait_js(a, "!!document.querySelector('#invBody .code-big')", 60000)
        shot(a, '04-invite')
        a.click('#invClose')
        b.click('#t-settings')
        b.fill('#meName', 'боря')
        b.press('#meName', 'Tab')
        connect(a, b)
        say(b, 'привет! открыл по ссылке')
        open_chat(a, 'боря')
        say(a, 'привет. сервер не знает, кто мы')
        a.click('#convStkBtn')
        a.click('#convStk button:nth-child(2)')
        wait_js(b, "!!document.querySelector('#convLog .bub.sticker svg.rig')", 120000)
        say(b, 'и не узнает 🙂')
        wait_js(a, "document.getElementById('convLog').innerText.includes('не узнает')", 120000)
        shot(a, '05-chat')
        shot(b, '06-desktop')
        a.click('#convMore')
        shot(a, '07-verify')
        a.keyboard.press('Escape')
        a.click('#convBack')
        go_contacts(a)
        shot(a, '08-contacts')
        a.click('#t-chats')
        a.click('#panicTop')
        shot(a, '09-panic')
        br.close()
finally:
    mb.terminate()
print('скриншоты:', OUT)
