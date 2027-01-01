#!/usr/bin/env python3
"""Живая сессия двумя браузерами по настоящему WebRTC: коды, SAS, текст, стикеры, файл, стоп-слово, конец сессии.

    python tests/e2e/test_session.py

На одной машине, без внешних адресов. turn-config.json подменяется пустым, поэтому «скрыть ip» здесь не проверяется:
это можно проверить только на сервере (check-turn.sh) и на двух телефонах.
"""
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(__file__))
from devserver import DevServer  # noqa: E402
from harness import CHROMIUM_ARGS, Report, new_client, picture, wait_js  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

r = Report()
problems = []


def client(br, url, name):
    ctx, page = new_client(br, url, problems, name)
    # прямое соединение: ретранслятор не используем, на продакшн не ходим
    ctx.route('**/turn-config.json', lambda route: route.fulfill(status=200, content_type='application/json', body='{"direct": true}'))
    page.goto(url + '/session.html')
    page.wait_for_selector('#screen-start:not([hidden])', timeout=30000)
    return ctx, page


def connect(a, b, duress=''):
    if duress:
        a.fill('#duress', duress)
    a.click('#btnCreate')
    wait_js(a, "document.getElementById('offerOut').value.length > 500", 30000)
    offer = a.input_value('#offerOut')
    b.click('#btnJoin')
    b.fill('#offerIn', offer)
    b.click('#makeAnswer')
    wait_js(b, "document.getElementById('answerOut').value.length > 500", 30000)
    a.fill('#answerIn', b.input_value('#answerOut'))
    a.click('#connectA')
    a.wait_for_selector('#screen-sas:not([hidden])', timeout=30000)
    b.wait_for_selector('#screen-sas:not([hidden])', timeout=30000)


def open_chat(page):
    page.click('#sasOk')
    page.wait_for_selector('#chat:not([hidden])', timeout=5000)


with tempfile.TemporaryDirectory() as tmp, DevServer() as url, sync_playwright() as p:
    br = p.chromium.launch(args=CHROMIUM_ARGS)
    ca, a = client(br, url, 'аня')
    cb, b = client(br, url, 'боря')
    r.section('1. соединение и SAS')
    connect(a, b)
    sas_a, sas_b = a.inner_text('#sasCode'), b.inner_text('#sasCode')
    groups = a.evaluate("[...document.querySelectorAll('#sasCode .sg')].map(g => g.textContent)")
    r.ok('SAS совпал у обоих', sas_a == sas_b, ' '.join(groups))
    r.ok('12 цифр группами по 4', len(groups) == 3 and all(len(g) == 4 and g.isdigit() for g in groups))
    label = a.get_attribute('#sasCode', 'aria-label')
    r.ok('диктор читает код по цифрам', all(ch in label for ch in groups[0]) and ' ' in label, label)
    open_chat(a)
    open_chat(b)

    r.section('2. сообщения с маскировкой')
    wait_js(b, "!document.getElementById('msg').disabled", 15000)
    a.fill('#msg', 'привет от ани')
    a.click('#send')
    b.wait_for_selector('#log .bub.them', timeout=10000)
    r.ok('боря получил текст', b.inner_text('#log .bub.them') == 'привет от ани')
    b.fill('#msg', 'и тебе привет')
    b.press('#msg', 'Enter')
    a.wait_for_selector('#log .bub.them', timeout=10000)
    r.ok('аня получила ответ', a.inner_text('#log .bub.them') == 'и тебе привет')

    r.section('3. стикер по номеру')
    wait_js(a, "!document.getElementById('stkBtn').hidden && !document.getElementById('stkBtn').disabled", 5000)
    a.click('#stkBtn')
    r.ok('панель открылась, 40 стикеров', a.locator('#stkPanel button').count() == 40)
    r.ok('в панели живые стикеры, как в руне', a.locator('#stkPanel button svg.rig').count() == a.locator('#stkPanel button').count() > 0)
    a.click('#stkPanel button:nth-child(3)')
    r.ok('панель закрылась после выбора', not a.is_visible('#stkPanel'))
    r.ok('у отправителя появился живой стикер', a.locator('#log .bub.sticker.me svg.rig').count() == 1)
    b.wait_for_selector('#log .bub.sticker.them svg.rig', timeout=10000)
    r.ok('у получателя тот же стикер, с подписью для экранного диктора', 'люблю' in b.get_attribute('#log .bub.sticker.them .stk-host', 'aria-label'))
    for i in (5, 7, 9):
        a.click('#stkBtn')
        a.click(f'#stkPanel button:nth-child({i})')
    r.ok('все четыре стикера живые (вне экрана замирают сами)', a.locator('#log .bub.sticker.me svg.rig').count() == 4)

    r.section('4. файл')
    pic = picture(os.path.join(tmp, 'p.png'), 300, 200)
    a.set_input_files('#file', pic)
    b.wait_for_selector('#log .bub.file.them img', timeout=20000)
    wait_js(b, "(() => { const i = document.querySelector('#log .bub.file.them img'); return i.complete && i.naturalWidth === 300; })()", 5000)
    r.ok('картинка дошла целой', True)

    r.section('5. завершение')
    a.click('#endNow')
    a.wait_for_selector('#screen-end:not([hidden])')
    b.wait_for_selector('#screen-end:not([hidden])', timeout=15000)
    r.ok('оба увидели конец сессии', 'завершил' in b.inner_text('#endText'), b.inner_text('#endText')[:40])
    r.ok('на экране конца живой маскот', a.locator('#endStk svg.rig').count() == 1)
    r.ok('лента стёрта', a.locator('#log > *').count() == 0 and b.locator('#log > *').count() == 0)
    ca.close()
    cb.close()

    r.section('6. стоп-слово и разные коды')
    ca, a = client(br, url, 'аня2')
    cb, b = client(br, url, 'боря2')
    connect(a, b, duress='отмена')
    open_chat(a)
    open_chat(b)
    wait_js(a, "!document.getElementById('msg').disabled", 15000)
    a.fill('#msg', 'отмена')
    a.press('#msg', 'Enter')
    a.wait_for_selector('#screen-end:not([hidden])', timeout=5000)
    r.ok('стоп-слово стирает сессию', 'стёрта' in a.inner_text('#endText'))
    b.wait_for_selector('#screen-end:not([hidden])', timeout=15000)
    r.ok('слово не ушло собеседнику', 'отмена' not in b.inner_text('body'))
    ca.close()
    cb.close()

    ca, a = client(br, url, 'аня3')
    cb, b = client(br, url, 'боря3')
    connect(a, b)
    a.click('#sasBad')
    a.wait_for_selector('#screen-end:not([hidden])')
    r.ok('«коды не совпали» закрывает сессию', 'не совпали' in a.inner_text('#endText'))
    r.ok('живой маскот для этого случая', a.locator('#endStk svg.rig').count() == 1)
    ca.close()
    cb.close()
    br.close()

r.section('7. консоль')
r.ok('ошибок нет', not problems, '; '.join(problems[:4]))
r.finish()
