#!/usr/bin/env python3
"""Проверка PWA в настоящем Chromium: манифест, установка, CSP, офлайн и подписанные выпуски (сервис-воркер-загрузчик).

    python tests/e2e/test_pwa.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from devserver import DevServer  # noqa: E402
from harness import CHROMIUM_ARGS, Report, wait_js  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

r = Report()
counter = {'n': 0}


def cred():
    counter['n'] += 1
    return json.dumps({'username': f'u{counter["n"]}', 'credential': 'x', 'ttl': 3600}).encode()


def wait_sw(page):
    wait_js(page, "!!navigator.serviceWorker.controller", 30000)
    # выпуск скачан и проверен целиком: последний файл списка уже в кэше
    wait_js(page, "caches.match('./stickers/still/16-poka.svg').then(Boolean)", 20000)


def app_ready(page):
    wait_js(page, "document.getElementById('boot').hidden && document.getElementById('talkBox').childElementCount > 0", 30000)


def client(browser, **kw):
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, color_scheme='dark', locale='ru-RU', **kw)
    ctx.add_init_script("localStorage.setItem('runa_onboarded_v2','1')")
    return ctx, ctx.new_page()


def info(page):
    return page.evaluate("RunaLoader.info()") or {}


def probe(page):
    return page.evaluate("getComputedStyle(document.body).getPropertyValue('--fresh-probe').trim()")


SKIN = open(os.path.join(os.path.dirname(__file__), '..', '..', 'runa', 'miniapp', 'skin.css'), 'rb').read()

srv = DevServer(cred=cred)
with srv as url, sync_playwright() as p:
    # channel='chromium' — полноценный новый headless: в headless-shell установка не проверяется вообще (всегда пусто)
    browser = p.chromium.launch(channel='chromium', args=CHROMIUM_ARGS)
    ctx, page = client(browser)
    problems = []
    page.on('console', lambda m: problems.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: problems.append(str(e)))

    r.section('1. сервис-воркер: живые ответы сервера мимо кэша')
    page.goto(url + '/app.html')
    wait_sw(page)
    for path in ('/cred', '/q/ping'):
        fetch_it = f"fetch('{path}', {{cache:'no-store', credentials:'omit'}}).then(r => r.json()).then(j => j.username)"
        a, b = page.evaluate(fetch_it), page.evaluate(fetch_it)
        r.ok(f'{path} не берётся из кэша', a != b, f'{a} затем {b}')
    for path in ('/cred', '/q/ping'):
        has = page.evaluate("p => caches.keys().then(ks => Promise.all(ks.map(k => caches.open(k).then(c => c.match(p))))).then(rs => rs.some(Boolean))", path)
        r.ok(f'{path} нет в Cache Storage', not has)
    names = page.evaluate("caches.keys().then(ks => caches.open(ks.find(k => k.startsWith('runa-r')))).then(c => c.keys()).then(rs => rs.map(x => x.url))")
    r.ok('шрифты скачаны вместе с выпуском', sum(n.endswith('.woff2') for n in names) >= 10, f'{sum(n.endswith(".woff2") for n in names)} файлов')
    seen = [h for pth, h in srv.behaviour['seen'] if pth == '/runa-crypto.js']
    r.ok('установка идёт мимо HTTP-кэша браузера', any('no-cache' in h for h in seen), str(seen[:2]))
    i0 = info(page)
    r.ok('загрузчик отвечает: номер и отпечаток выпуска', i0.get('loader') == 1 and i0.get('v', 0) > 0 and len(i0.get('fp', '')) == 16, json.dumps(i0))

    r.section('1б. файл, изменённый на сервере без подписи, странице не отдаётся')
    app_ready(page)
    srv.behaviour['append'] = {'/skin.css': b' body{--fresh-probe:1}'}
    page.reload()
    app_ready(page)
    r.ok('страница получила прежний, подписанный файл', probe(page) == '')
    page.evaluate("RunaLoader.check()")
    page.reload()
    app_ready(page)
    r.ok('и после проверки обновлений — тоже', probe(page) == '' and info(page).get('v') == i0['v'])
    srv.behaviour['append'] = {}

    r.section('2. манифест и установка')
    cdp = ctx.new_cdp_session(page)
    man = cdp.send('Page.getAppManifest')
    data = json.loads(man.get('data') or '{}')
    r.ok('манифест подключён', man.get('url', '').endswith('manifest.webmanifest'), man.get('url', ''))
    r.ok('манифест без ошибок разбора', not man.get('errors'), json.dumps(man.get('errors')))
    r.ok('display: standalone', data.get('display') == 'standalone')
    icons = {i['src'] for i in data.get('icons', [])}
    r.ok('иконки объявлены', len(icons) == 4)
    for src in sorted(icons):
        resp = page.request.get(url + '/' + src.lstrip('./'))
        r.ok(f'иконка отдаётся: {src}', resp.ok and resp.headers.get('content-type', '').startswith('image/'))
    inst = [e for e in cdp.send('Page.getInstallabilityErrors').get('installabilityErrors', []) if e.get('errorId') != 'in-incognito']
    r.ok('Chrome считает сайт устанавливаемым', not inst, json.dumps(inst))

    r.section('3. CSP без встроенных скриптов ничего не блокирует')
    for path in ('/app.html', '/session.html'):
        before = len(problems)
        page.goto(url + path)
        page.wait_for_timeout(2500)
        new = problems[before:]
        r.ok(f'{path}: консоль чистая', not new, '; '.join(new[:3]))
    csp = page.request.get(url + '/app.html').headers.get('content-security-policy', '')
    r.ok("заголовок: frame-ancestors 'none'", "frame-ancestors 'none'" in csp, csp[-60:])
    script_src = [x for x in csp.split(';') if x.strip().startswith('script-src')][0]
    r.ok("заголовок: в script-src нет 'unsafe-inline', есть хэши", "'unsafe-inline'" not in script_src and "'sha256-" in script_src)
    page.goto(url + '/app.html')
    app_ready(page)
    served = page.evaluate("fetch('./app.html').then(r => r.headers.get('content-security-policy') || '')")
    r.ok('страница из загрузчика несёт CSP из подписанного списка', "default-src 'none'" in served and "'unsafe-inline'" not in served.split('style-src')[0])
    before = len(problems)
    blocked = page.evaluate("""() => new Promise(res => { const s = document.createElement('script'); s.textContent = 'window.__inl = 1'; document.head.append(s);
        const i = new Image(); i.setAttribute('onerror', 'window.__attr = 1'); i.src = 'data:image/png;base64,AAAA'; document.body.append(i);
        setTimeout(() => res(!window.__inl && !window.__attr), 600); })""")
    r.ok('вставленный в страницу скрипт и обработчик в атрибуте не выполняются', blocked)
    del problems[before:]                                   # браузер честно пишет в консоль, что заблокировал их

    r.section('4. офлайн')
    ctx.set_offline(True)
    page.reload()
    app_ready(page)
    r.ok('app.html открывается офлайн, крипта загружена', True)
    page.goto(url + '/session.html')
    page.wait_for_selector('#screen-start:not([hidden])', timeout=20000)
    r.ok('session.html открывается офлайн, крипта загружена', True)
    ctx.set_offline(False)

    r.section('5. сервер отвечает ошибкой: приложение всё равно открывается')
    srv.behaviour['fail'] = {'/app.html'}
    resp = page.goto(url + '/app.html')
    app_ready(page)
    r.ok('при 502 страница из проверенного кэша', resp.status == 200, f'status {resp.status}')
    srv.behaviour['fail'] = set()

    r.section('6. выпуск с поддельной подписью и недокачанный выпуск не принимаются')
    good = json.loads(srv.signer.release().decode())
    forged = json.loads(good['m']); forged['v'] += 5; forged['files']['skin.css'] = '0' * 64
    srv.behaviour['release_raw'] = json.dumps({'m': json.dumps(forged, sort_keys=True, separators=(',', ':')), 's': good['s']}).encode()
    page.evaluate("RunaLoader.check()")
    r.ok('список с чужой подписью отвергнут', info(page).get('pending') == 0 and info(page).get('v') == i0['v'], json.dumps(info(page)))
    srv.behaviour['release_raw'] = None
    srv.behaviour['published'] = {'/skin.css': SKIN + b' body{--fresh-probe:9}'}; srv.behaviour['bump'] = 4; srv.behaviour['no_pq'] = True
    page.evaluate("RunaLoader.check()")
    r.ok('выпуск с верной подписью ECDSA, но без постквантовой (ML-DSA-65), отвергнут', info(page).get('pending') == 0 and info(page).get('v') == i0['v'], json.dumps(info(page)))
    pqless = json.loads(srv.signer.release().decode()); srv.behaviour['no_pq'] = False
    srv.behaviour['release_raw'] = json.dumps({'m': pqless['m'], 's': pqless['s'], 'q': good['q']}).encode()
    page.evaluate("RunaLoader.check()")
    r.ok('постквантовая подпись от другого выпуска не подходит', info(page).get('pending') == 0 and info(page).get('v') == i0['v'], json.dumps(info(page)))
    srv.behaviour['release_raw'] = None; srv.behaviour['published'] = {}; srv.behaviour['bump'] = 0
    srv.behaviour['published'] = {'/skin.css': SKIN + b' body{--fresh-probe:2}'}
    srv.behaviour['bump'] = 1
    srv.behaviour['fail'] = {'/skin.css'}
    page.evaluate("RunaLoader.check()")
    r.ok('файл нового выпуска не скачался — выпуск не принят, работает прежний', info(page).get('pending') == 0, json.dumps(info(page)))
    ctx.set_offline(True)
    page.goto(url + '/app.html')
    app_ready(page)
    r.ok('офлайн работает и после неудачного обновления', probe(page) == '')
    ctx.set_offline(False)
    srv.behaviour['fail'] = set()

    r.section('7. подписанное обновление: скачивается в фоне, включается при следующем открытии')
    got = page.evaluate("RunaLoader.check()") or {}
    r.ok('новый выпуск проверен и ждёт', got.get('pending') == i0['v'] + 1 and got.get('v') == i0['v'], json.dumps(got))
    r.ok('открытая страница остаётся на своём выпуске', probe(page) == '')
    wait_js(page, "document.getElementById('verLine').textContent.includes('ждёт')", 10000)
    r.ok('в настройках сказано, что новая версия ждёт', True)
    page.reload()
    app_ready(page)
    i1 = info(page)
    r.ok('после перезапуска — новый выпуск', probe(page) == '2' and i1.get('v') == i0['v'] + 1 and i1.get('pending') == 0, json.dumps(i1))
    r.ok('отпечаток сменился', i1.get('fp') != i0.get('fp'))
    wait_js(page, "document.getElementById('verLine').textContent.includes('выпуск')", 10000)
    line = page.inner_text('#verLine') if page.is_visible('#verLine') else page.evaluate("document.getElementById('verLine').textContent")
    r.ok('номер и отпечаток выпуска видны в настройках', f"выпуск {i1['v']}" in line and 'отпечаток' in line, line)
    srv.behaviour['published'] = {}
    srv.behaviour['bump'] = 0                                # сервер «откатил» сайт на прошлый подписанный выпуск
    page.evaluate("RunaLoader.check()")
    page.reload()
    app_ready(page)
    r.ok('откат на прошлый выпуск не принимается', info(page).get('v') == i0['v'] + 1 and probe(page) == '2', json.dumps(info(page)))
    ctx.close()

    r.section('8. подмена самого загрузчика: тревога')
    srv.behaviour['published'] = {}; srv.behaviour['bump'] = 0
    ctx, page = client(browser)
    page.goto(url + '/app.html')
    wait_sw(page)
    page.reload()                                           # страница открыта уже под загрузчиком
    app_ready(page)
    r.ok('обычная работа — тревоги нет', not page.evaluate("RunaLoader.tampered") and page.query_selector('#tamperBox') is None)
    srv.behaviour['sw_suffix'] = '\n// чужой загрузчик\n'
    page.evaluate("navigator.serviceWorker.getRegistration().then(reg => reg.update()).catch(() => 0)")
    page.wait_for_selector('#tamperBox', timeout=30000)
    r.ok('сервер отдал другой sw.js без подписанного выпуска — руна остановлена и говорит об этом', 'подменили' in page.inner_text('#tamperBox'))
    r.ok('отметка о подмене сохранена', page.evaluate("!!localStorage.getItem('runa_tamper_v1')"))
    page.click('#tamperWipe')
    wait_js(page, "document.getElementById('tamperWipe').textContent.includes('стёрто')", 15000)
    r.ok('из тревоги можно стереть всё с устройства', page.evaluate("localStorage.length === 0"))
    srv.behaviour['sw_suffix'] = ''
    ctx.close()

    r.section('8б. подмену загрузчика видно и с лендинга')
    ctx, page = client(browser)
    page.goto(url + '/?about')
    page.wait_for_timeout(1500)
    r.ok('кто только читает описание, тому загрузчик не ставится', page.evaluate("navigator.serviceWorker.getRegistrations().then(x => x.length)") == 0)
    page.goto(url + '/app.html')
    wait_sw(page)
    wait_js(page, "caches.match('./stickers/still/16-poka.svg').then(Boolean)", 30000)
    page.close()
    srv.behaviour['sw_suffix'] = '\n// чужой загрузчик\nself.addEventListener("install", e => self.skipWaiting()); self.addEventListener("activate", e => e.waitUntil(clients.claim()));\n'
    page = ctx.new_page()
    page.goto(url + '/?about')
    page.wait_for_selector('#tamperBox', timeout=30000)
    r.ok('сначала открыли лендинг — тревога есть', True)
    srv.behaviour['sw_suffix'] = ''
    ctx.close()

    r.section('9. новый загрузчик, объявленный подписанным выпуском: без тревоги')
    ctx, page = client(browser)
    page.goto(url + '/app.html')
    wait_sw(page)
    page.reload()
    app_ready(page)
    srv.behaviour['sw_signed_suffix'] = '\n// загрузчик следующего поколения\n'
    srv.behaviour['bump'] = 3
    page.evaluate("navigator.serviceWorker.getRegistration().then(reg => reg.update()).catch(() => 0)")
    wait_js(page, "navigator.serviceWorker.getRegistration().then(reg => !!reg.waiting)", 30000)
    page.wait_for_timeout(1500)
    r.ok('подписанная замена загрузчика принята молча', not page.evaluate("RunaLoader.tampered") and page.query_selector('#tamperBox') is None)
    r.ok('новый загрузчик ждёт, пока руну закроют', page.evaluate("navigator.serviceWorker.getRegistration().then(reg => !!reg.waiting && !!reg.active)"))
    srv.behaviour['sw_signed_suffix'] = ''; srv.behaviour['bump'] = 0
    ctx.close()

    r.section('9б. смена ключей выпусков: переходный выпуск, потом только новые ключи')
    ctx, page = client(browser)
    page.goto(url + '/app.html')
    wait_sw(page)
    page.reload()
    app_ready(page)
    v0 = info(page).get('v')
    srv.behaviour['keys'] = 'dual'; srv.behaviour['bump'] = 5
    page.evaluate("navigator.serviceWorker.getRegistration().then(reg => reg.update()).catch(() => 0)")
    wait_js(page, "navigator.serviceWorker.getRegistration().then(reg => !!reg.waiting)", 30000)
    page.wait_for_timeout(1500)
    r.ok('загрузчик с новыми ключами из переходного выпуска принят без тревоги', not page.evaluate("RunaLoader.tampered") and page.query_selector('#tamperBox') is None)
    page.close()
    page = ctx.new_page()
    page.goto(url + '/app.html')
    wait_js(page, "navigator.serviceWorker.getRegistration().then(reg => !!reg && !reg.waiting && !!reg.active)", 30000)
    page.reload()
    app_ready(page)
    i5 = info(page)
    r.ok('после перезапуска работает новый загрузчик на переходном выпуске', i5.get('v') == v0 + 5 and not page.evaluate("RunaLoader.tampered"), json.dumps(i5))
    srv.behaviour['keys'] = 'new'; srv.behaviour['bump'] = 6
    got = page.evaluate("RunaLoader.check()") or {}
    r.ok('следующий выпуск, подписанный только новыми ключами, принят', got.get('pending') == v0 + 6, json.dumps(got))
    srv.behaviour['keys'] = 'old_only'; srv.behaviour['bump'] = 7
    got = page.evaluate("RunaLoader.check()") or {}
    r.ok('выпуск, подписанный только прежними ключами, отвергнут: утёкший ключ бесполезен', got.get('pending') == v0 + 6, json.dumps(got))
    r.ok('тревоги не было ни разу', not page.evaluate("RunaLoader.tampered") and page.query_selector('#tamperBox') is None)
    srv.behaviour['keys'] = None; srv.behaviour['bump'] = 0
    ctx.close()

    r.section('9в. журнал выпусков: обновление ставится, только если записано на втором сервере')
    import devserver as _ds
    jline = lambda: _ds.rel_tool.journal_line(json.loads(srv.signer.release().decode())['m'])
    srv.behaviour['journal_url'] = url + '/r/journal'
    srv.behaviour['journal'] = None
    ctx, page = client(browser)
    page.goto(url + '/app.html')
    wait_sw(page)
    page.reload()
    app_ready(page)
    jv0 = info(page).get('v')
    base = jline() + '\n'
    srv.behaviour['published'] = {'/skin.css': SKIN + b' body{--journal-probe:1}'}; srv.behaviour['bump'] = 1
    srv.behaviour['journal'] = base.encode()
    got = page.evaluate("RunaLoader.check()") or {}
    r.ok('подписанного выпуска нет в журнале — обновление не принято', got.get('pending') == 0, json.dumps(got))
    srv.behaviour['journal'] = None
    got = page.evaluate("RunaLoader.check()") or {}
    r.ok('журнал недоступен — обновление ждёт, ничего не ставится', got.get('pending') == 0, json.dumps(got))
    good = jline()
    fake = good.split()[0] + ' ' + 'ab' * 32
    srv.behaviour['journal'] = (base + fake + '\n' + good + '\n').encode()
    got = page.evaluate("RunaLoader.check()") or {}
    r.ok('в журнале два разных выпуска под одним номером — не принято', got.get('pending') == 0, json.dumps(got))
    srv.behaviour['journal'] = (base + good + '\n').encode()
    got = page.evaluate("RunaLoader.check()") or {}
    r.ok('выпуск записан в журнале — принят', got.get('pending') == jv0 + 1, json.dumps(got))
    r.ok('тревоги не было', not page.evaluate("RunaLoader.tampered") and page.query_selector('#tamperBox') is None)
    srv.behaviour.update({'journal_url': None, 'journal': None, 'published': {}, 'bump': 0})
    ctx.close()

    r.section('10. главная — сайт, приложение — app.html')
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, color_scheme='dark', locale='ru-RU')
    page = ctx.new_page()
    page.goto(url + '/')
    page.wait_for_selector('h1', timeout=15000)
    r.ok('на главной — сайт руны, а не приложение', page.inner_text('h1').strip() == 'runa' and page.query_selector('#intro') is None)
    r.ok('кнопка «веб-версия» ведёт в приложение', page.evaluate("[...document.querySelectorAll('a.btn')].filter(a => /веб-версия/.test(a.textContent)).every(a => a.getAttribute('href') === 'app.html') && [...document.querySelectorAll('a.btn')].some(a => /веб-версия/.test(a.textContent))"))
    # руна сразу убирает код из адресной строки, поэтому смотрим все адреса, через которые прошла страница, а не последний
    seen = []
    page.on('framenavigated', lambda f: seen.append(f.url))
    page.goto(url + '/#i=1234567890')
    for _ in range(150):
        if any(x.endswith('/app.html#i=1234567890') for x in seen) and page.url.endswith('/app.html'):
            break
        page.wait_for_timeout(100)
    r.ok('старая ссылка-приглашение с главной уходит в приложение вместе с кодом', any(x.endswith('/app.html#i=1234567890') for x in seen), str(seen))
    r.ok('и код не остаётся в адресной строке', page.url.endswith('/app.html'), page.url)
    page.goto(url + '/?m=weather')
    page.wait_for_url('**/app.html*', timeout=15000)
    wait_js(page, "localStorage.getItem('runa_mask_v1') === 'weather'", 15000)
    r.ok('ярлык с маскировкой (?m=) открывает приложение в маске', '/app.html' in page.url)
    page.evaluate("localStorage.removeItem('runa_mask_v1')")
    page.evaluate("localStorage.setItem('runa_onboarded_v2', '1')")
    page.goto(url + '/app.html')
    wait_sw(page)
    app_ready(page)
    page.goto(url + '/')
    page.wait_for_url('**/app.html', timeout=15000)
    r.ok('у кого уже есть профиль, главная сразу открывает приложение', True)
    page.goto(url + '/?about')
    page.wait_for_selector('h1', timeout=15000)
    r.ok('?about показывает сайт и тому, у кого есть профиль', page.inner_text('h1').strip() == 'runa')
    ctx.set_offline(True)
    page.goto(url + '/?about')
    page.wait_for_selector('h1', timeout=15000)
    r.ok('сайт открывается офлайн из подписанного выпуска', page.inner_text('h1').strip() == 'runa')
    page.goto(url + '/app.html')
    app_ready(page)
    r.ok('и приложение офлайн тоже', True)
    ctx.set_offline(False)
    ctx.close()

    r.section('11. prefers-reduced-motion')
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, reduced_motion='reduce', locale='ru-RU')
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(url + '/app.html')
    page.wait_for_selector('#intro:not([hidden])', timeout=20000)
    running = page.evaluate("document.getAnimations().filter(a => a.playState === 'running').length")
    r.ok('анимации отключены', running == 0, f'запущено: {running}')
    r.ok('нет ошибок страницы', not errs, '; '.join(errs[:2]))
    ctx.close()
    browser.close()

r.finish()
