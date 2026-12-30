"""Общие помощники e2e-тестов: контексты браузера, вход в приложение, сбор ошибок консоли."""
import os
import sys
from playwright.sync_api import TimeoutError as PwTimeout  # noqa: E402

sys.path.insert(0, os.path.dirname(__file__))
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')   # на Windows вывод в pipe идёт в cp1251, и «✓» ронял бы скрипт
ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), '..', '..'))

# WebRTC между контекстами на этой же машине. Ни один внешний адрес не резолвится: тесты не должны ходить
# ни на продакшн-сервер, ни на чужие STUN.
CHROMIUM_ARGS = ['--disable-features=WebRtcHideLocalIpsWithMdns', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']


def wait_js(page, expr, timeout=30000):
    """Как page.wait_for_function, но работает под строгой CSP: Playwright внутри использует eval,
    а наша CSP его запрещает (и правильно). page.evaluate идёт через CDP, CSP его не касается."""
    import time
    deadline = time.time() + timeout / 1000
    while True:
        try:
            value = page.evaluate(expr)
        except Exception as e:                       # страница перезагружается
            if 'Execution context was destroyed' not in str(e) and 'navigation' not in str(e):
                raise
            value = None
        if value:
            return value
        if time.time() > deadline:
            raise TimeoutError(f'не дождался: {expr}')
        page.wait_for_timeout(40)


class Report:
    def __init__(self):
        self.fails = 0

    def ok(self, name, cond, extra=''):
        print(('  ok   ' if cond else '  FAIL ') + name + (f' — {extra}' if extra else ''), flush=True)
        if not cond:
            self.fails += 1

    def section(self, title):
        print(f'\n=== {title} ===', flush=True)

    def finish(self):
        print('\n' + (f'ЕСТЬ ПРОБЛЕМЫ ✗ ({self.fails})' if self.fails else 'ВСЁ ВЕРНО ✓'), flush=True)
        sys.exit(1 if self.fails else 0)


def new_client(browser, url, problems=None, name='', viewport=(390, 844), storage=None, **ctx_kw):
    """Новый «браузер пользователя». storage — словарь localStorage, который надо положить до старта."""
    ctx = browser.new_context(viewport={'width': viewport[0], 'height': viewport[1]}, color_scheme='dark', locale='ru-RU',
                              accept_downloads=True, **ctx_kw)
    if storage is None:
        storage = {'runa_onboarded_v2': '1'}
    import json
    ctx.add_init_script('(() => { const s = ' + json.dumps(storage) + '; if (!sessionStorage.getItem("__seeded")) {'
                        'for (const k in s) localStorage.setItem(k, s[k]); sessionStorage.setItem("__seeded", "1"); } })();')
    page = ctx.new_page()
    page.set_default_navigation_timeout(90000)
    if problems is not None:
        page.on('console', lambda m: problems.append(f'[{name}] console.{m.type}: {m.text}') if m.type == 'error' else None)
        page.on('pageerror', lambda e: problems.append(f'[{name}] pageerror: {e}'))
    return ctx, page


def open_app(page, url, path='/app.html'):
    """Открыть приложение и дождаться, пока список чатов отрисуется (почта подключена или сказано, что её нет)."""
    page.goto(url + path, timeout=90000)
    try:
        wait_js(page, "document.getElementById('boot')?.hidden", 30000)
    except Exception:
        raise SystemExit('страница не открылась: %s | %s' % (page.url, page.content()[:300]))
    wait_js(page, "document.getElementById('talkBox').childElementCount > 0", 30000)


def my_key(page):
    """Открытый ключ личности: по нему видно, что ключи те же самые."""
    return page.evaluate("(() => { const v = JSON.parse(localStorage.getItem('runa_identity_v4') || 'null'); return v && (v.xPub || v.c); })()")


def go_contacts(page):
    """Контакты живут в настройках (вкладки: новости, соединение, чаты, настройки)."""
    if page.is_visible('#conv'):
        page.click('#convBack')
    page.click('#t-settings')
    page.click('#setNav [data-go="contacts"]')
    page.wait_for_selector('#tab-contacts:not([hidden])')


def sub(page, key):
    """Раздел настроек (безопасность, оформление, звук…) открывается отдельным экраном."""
    if page.evaluate(f"!document.getElementById('tab-sub').hidden && !!document.querySelector('#subBody [data-sp=\"{key}\"]')"):
        return
    if page.is_visible('#conv'):
        page.click('#convBack')
    page.click('#t-settings')
    page.click(f'#setNav [data-go="{key}"]')
    page.wait_for_selector('#tab-sub:not([hidden])')


def make_invite(page):
    """Пригласить: вернуть 8 цифр. Окно приглашения остаётся открытым."""
    if page.is_visible('#conv'):
        page.click('#convBack')
    page.click('#t-chats')
    page.click('#plusTop')
    wait_js(page, "!!document.querySelector('#invBody .code-big')", 60000)
    return page.inner_text('#invBody .code-big').replace(' ', '')


def enter_code(page, code):
    """Карандаш → поле «у меня есть код»: на десятой цифре код уходит сам."""
    if page.is_visible('#conv'):
        page.click('#convBack')
    page.click('#t-chats')
    page.click('#plusTop')
    page.wait_for_selector('#invBody .nc-ins input')
    page.fill('#invBody .nc-ins input[inputmode="numeric"]', code)


def use_code(page, code):
    """Ввести чужой код и дождаться открытого чата."""
    enter_code(page, code)
    page.wait_for_selector('#conv:not([hidden])', timeout=60000)


def connect(a, b):
    """a приглашает b одноразовым кодом. После этого у b открыт чат с a."""
    code = make_invite(a)
    use_code(b, code)
    try:                                                    # окно закрывается само, как только собеседник вошёл
        a.wait_for_selector('#invModal', state='hidden', timeout=4000)
    except PwTimeout:
        a.click('#invClose')
    return code


def open_chat(page, name):
    if page.is_visible('#conv'):
        page.click('#convBack')
    page.click('#t-chats')
    page.wait_for_selector(f'#talkBox .chat-row:has-text("{name}")', timeout=90000)
    page.click(f'#talkBox .chat-row:has-text("{name}")')
    page.wait_for_selector('#conv:not([hidden])')


def say(page, text):
    page.fill('#convMsg', text)
    page.click('#convSend')


def picture(path, w=800, h=600, seed=1):
    """Картинка-шум как у обычного фото (для отправки фото в живой сессии)."""
    import random
    from PIL import Image
    rnd = random.Random(seed)
    im = Image.new('RGB', (w, h))
    im.putdata([(min(255, 40 + x * 180 // w + rnd.randrange(5)), min(255, 70 + y * 140 // h + rnd.randrange(5)), 120 + rnd.randrange(5))
                for y in range(h) for x in range(w)])
    im.save(path)
    return path
