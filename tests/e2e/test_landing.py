#!/usr/bin/env python3
"""Главная на двух языках: номер выпуска, выбор устройства, анимация текста, контраст, кадры, страница без javascript.

    python tests/e2e/test_landing.py [папка для скриншотов]
"""
import datetime
import hashlib
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
from devserver import DevServer  # noqa: E402
from harness import CHROMIUM_ARGS, ROOT, Report, wait_js  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

sys.path.insert(0, os.path.join(ROOT, 'runa', 'relay', 'server'))
import release  # noqa: E402

SITE = os.path.join(ROOT, 'runa', 'miniapp')
SHOTS = sys.argv[1] if len(sys.argv) > 1 else ''
r = Report()
UA = {
    'windows chrome': ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36', 'win'),
    'windows firefox': ('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0', 'win'),
    'android chrome': ('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36', 'android'),
    'android firefox': ('Mozilla/5.0 (Android 15; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0', 'android'),
    'iphone': ('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', 'iphone'),
    'mac safari': ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', 'web'),
    'linux chrome': ('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36', 'web'),
    'linux firefox': ('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'web'),
    'chromebook': ('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36', 'web'),
    'неизвестное': ('Mozilla/5.0', 'web'),
}
CHOSEN = "document.querySelector('.dtab[aria-selected=true]').dataset.d"
# контраст каждого видимого куска текста к ближайшему сплошному фону под ним
CONTRAST = r"""(() => {
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = c => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = '#000'; cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const lum = c => { const f = c.slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
  const bad = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n = 0;
  while (w.nextNode()) {
    const t = w.currentNode, e = t.parentElement;
    if (!t.data.trim() || /^(SCRIPT|STYLE)$/.test(e.tagName) || !e.checkVisibility()) continue;
    const chain = []; let op = 1;
    for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x); chain.push(rgba(x.matches('.dtab[aria-selected=true]') ? getComputedStyle(document.querySelector('.dcur')).backgroundColor : s.backgroundColor)); op *= +s.opacity; }
    if (op < .05) continue;
    let bg = [11, 11, 10, 1]; for (const c of chain.reverse()) bg = over(c, bg);
    const fg = rgba(getComputedStyle(e).color); fg[3] *= op;
    const a = lum(over(fg, bg)), b = lum(bg), k = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    n++;
    if (k < 4.5) bad.push(k.toFixed(2) + ' ' + t.data.trim().slice(0, 40));
  }
  return [n, bad];
})()"""
COLS = "new Set([...document.querySelectorAll('.shots figure')].map(f => Math.round(f.getBoundingClientRect().left))).size"
# на телефоне знак стоит над названием, на широком экране — правее текста: яркие символы холста не попадают под буквы
CLEAR = r"""(() => {
  const cv = document.getElementById('ascii'), c = cv.getBoundingClientRect(), k = cv.width / c.width, g = cv.getContext('2d');
  const boxes = e => { if (e.matches('li, a')) return [e.getBoundingClientRect()]; const t = document.createRange(); t.selectNodeContents(e); return [...t.getClientRects()]; };
  return [...document.querySelectorAll('.lead h1 span, .lead .tag, .lead .sub, .lead .tech li, .lead .acts a')].every(e => boxes(e).every(b => {
    const cut = e.closest('h1') ? b.height * .2 : 0;   // над буквами названия есть пустое место строки
    const d = g.getImageData((b.left - c.left) * k, (b.top + cut - c.top) * k, b.width * k, (b.height - cut) * k).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 90) return false;
    return true;
  }));
})()"""
VISIBLE = "s => { const e = document.querySelector(s); return !!e && e.checkVisibility(); }"


def static():
    r.section('1. файлы')
    v = release.page_version(SITE)
    for page in release.LANDINGS:
        s = open(os.path.join(SITE, page), encoding='utf-8').read()
        r.ok(f'{page}: в шапке и подвале выпуск {v}', [int(n) for _, n in release.SHOWN_RE.findall(s)] == [v, v])
    names = sorted(os.listdir(os.path.join(SITE, 'shots')))
    r.ok('кадров восемь, каждый webp до 80 КБ', len(names) == 8 and all(n.endswith('.webp') and os.path.getsize(os.path.join(SITE, 'shots', n)) <= 80 * 1024 for n in names))
    txt = open(os.path.join(SITE, '.well-known', 'security.txt'), encoding='utf-8').read()
    f = dict(x.split(': ', 1) for x in txt.strip().splitlines())
    left = datetime.datetime.fromisoformat(f['Expires'].replace('Z', '+00:00')) - datetime.datetime.now(datetime.timezone.utc)
    r.ok('security.txt: контакт и языки', f['Contact'] == 'mailto:runa-dev@tutamail.com' and f['Preferred-Languages'] == 'ru, en')
    r.ok('security.txt: срок не вышел и не дольше года', 30 <= left.days <= 366, f'осталось дней: {left.days}')
    r.ok('кадры и security.txt входят в подписанный выпуск', {'.well-known/security.txt', *('shots/' + n for n in names)} <= set(release.site_files(SITE)))
    return v


def page_of(br, **kw):
    kw.setdefault('viewport', {'width': 1280, 'height': 900})
    ctx = br.new_context(service_workers='block', color_scheme='dark', **kw)
    page = ctx.new_page()
    page.asked, page.errs = [], []
    page.on('request', lambda q: page.asked.append(q.url))
    page.on('pageerror', lambda e: page.errs.append(str(e)))
    return ctx, page


def shot(page, name, full=True):
    if SHOTS:
        page.screenshot(path=os.path.join(SHOTS, name + '.png'), full_page=full)


def number(br, url, path, v):
    """release.json на сервере: тот же выпуск, что у страницы, и следующий."""
    for live, note in ((v, 'тот же'), (v + 1, 'новее')):
        m = json.dumps({'v': live, 'files': {}, 'j': 'https://api.lowvisibility.net/r/journal'})
        h = hashlib.sha256(m.encode()).hexdigest()
        ctx, page = page_of(br)
        ctx.route('**/release.json', lambda route: route.fulfill(status=200, content_type='application/json', body=json.dumps({'m': m, 's': ''})))
        ctx.route('**/r/journal', lambda route: route.fulfill(status=200, headers={'Access-Control-Allow-Origin': '*'}, body=f'{live} {h}\n'))
        ctx.add_init_script("addEventListener('DOMContentLoaded', () => { window.__n = [relV.textContent]; new MutationObserver(() => __n.push(relV.textContent)).observe(relV, { childList: true, characterData: true, subtree: true }); });")
        page.goto(url + path)
        page.wait_for_timeout(700)
        r.ok(f'{path}: на сервере {note} — номер на глазах не меняется', page.evaluate('__n') == [str(v)], str(page.evaluate('__n')))
        fp = '-'.join(h[i:i + 4] for i in range(0, 16, 4))
        r.ok(f'{path}: отпечаток показан' if live == v else f'{path}: чужой отпечаток не показан', (fp in page.inner_text('#relLine')) == (live == v), page.inner_text('#relLine'))
        ctx.close()


def devices(br, url, path):
    got = {}
    for name, (ua, want) in UA.items():
        ctx, page = page_of(br, user_agent=ua)
        page.goto(url + path, wait_until='domcontentloaded')
        got[name] = page.evaluate(CHOSEN)
        ctx.close()
    r.ok(f'{path}: вкладка по устройству', all(got[n] == w for n, (_, w) in UA.items()), str({n: g for n, g in got.items() if g != UA[n][1]} or ''))
    ctx, page = page_of(br, user_agent=UA['mac safari'][0], has_touch=True)
    ctx.add_init_script("Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 })")
    page.goto(url + path, wait_until='domcontentloaded')
    r.ok(f'{path}: ipad под видом mac → ios', page.evaluate(CHOSEN) == 'iphone')
    ctx.close()


def motion(br, url, path):
    READ = """(() => { const own = e => [...e.childNodes].map(n => n.nodeType === 3 ? n.data : n.getAttribute('aria-hidden') === 'true' ? '' : own(n)).join('');
      return [...document.querySelectorAll('#p-tor .steps b')].map(own); })()"""
    for mode in ('no-preference', 'reduce'):
        ctx, page = page_of(br, reduced_motion=mode)
        page.goto(url + path)
        page.wait_for_timeout(600)
        want = page.evaluate(READ)
        seen = page.evaluate("""async () => { const own = e => [...e.childNodes].map(n => n.nodeType === 3 ? n.data : n.getAttribute('aria-hidden') === 'true' ? '' : own(n)).join('');
          const b = [...document.querySelectorAll('#p-tor .steps b')], out = []; let fx = 0;
          document.getElementById('t-tor').click();
          for (let i = 0; i < 40; i++) { out.push(b.map(own)); fx += b.some(x => x.querySelector('[aria-hidden=true]')); await new Promise(requestAnimationFrame); }
          return [out, fx, b.map(x => x.innerHTML)]; }""")
        r.ok(f'{path}: {mode}: доступный текст всегда обычный', all(x == want for x in seen[0]))
        r.ok(f'{path}: {mode}: эффект ' + ('идёт и убирает за собой' if mode != 'reduce' else 'выключен'), (seen[1] > 0) == (mode != 'reduce') and seen[2] == want)
        ctx.close()


def look(br, url, path, tag):
    for w, h, cols in ((1920, 1080, 4), (1280, 900, 4), (1024, 768, 4), (390, 844, 2), (360, 740, 2), (340, 700, 1)):
        ctx, page = page_of(br, viewport={'width': w, 'height': h}, reduced_motion='reduce')
        page.goto(url + path)
        r.ok(f'{path} {w}px: раздел свёрнут, кадры не грузятся', not page.evaluate("document.getElementById('show').open") and not any('/shots/' in x for x in page.asked))
        page.click('#show summary')
        page.wait_for_timeout(500)
        page.evaluate("document.querySelectorAll('.shots img').forEach(i => { i.loading = 'eager'; })")
        wait_js(page, "[...document.querySelectorAll('.shots img')].every(i => i.complete && i.naturalWidth === 780)")
        r.ok(f'{path} {w}px: кадров в строке {cols}', page.evaluate(COLS) == cols, str(page.evaluate(COLS)))
        r.ok(f'{path} {w}px: страница не шире экрана', page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        r.ok(f'{path} {w}px: первая строка описания вровень с остальными', page.evaluate("(() => { const x = s => { const c = document.createRange(); c.selectNodeContents(document.querySelector(s)); return [...c.getClientRects()].map(b => Math.round(b.left)); }; return new Set([...x('.lead .tag'), ...x('.lead .sub')]).size; })()") == 1)
        r.ok(f'{path} {w}px: за текстом и кнопками нет чёрной заливки', page.evaluate("[...document.querySelectorAll('.lead *:not(.main):not(.main *), .top *')].every(e => getComputedStyle(e).backgroundColor === 'rgba(0, 0, 0, 0)' || e.matches('.rel i'))"))
        r.ok(f'{path} {w}px: знак не лежит на тексте и кнопках', page.evaluate(CLEAR), str(page.evaluate(CLEAR)))
        if w in (1280, 390):
            page.evaluate("document.querySelectorAll('details.fold').forEach(d => { if (!d.open) d.querySelector('summary').click(); })")
            page.wait_for_timeout(500)
            shown = "[...document.querySelectorAll('.vhead [data-n]')].filter(e => e.checkVisibility()).map(e => e.dataset.n)"
            if w == 1280:
                r.ok(f'{path} {w}px: в сравнении сразу все соперники', page.evaluate(shown) == ['simplex', 'session', 'matrix'], str(page.evaluate(shown)))
            else:
                for c in ('session', 'matrix', 'simplex'):
                    page.click(f'.vpick [data-c={c}]')
                    r.ok(f'{path} {w}px: переключатель показывает {c}', page.evaluate(shown) == [c], str(page.evaluate(shown)))
            r.ok(f'{path} {w}px: логотипы соперников нарисованы и подписаны', page.evaluate("[...document.querySelectorAll('.vhead .lg')].filter(e => e.checkVisibility()).every(e => e.querySelector('svg').getBoundingClientRect().width > 10 && e.textContent.trim())"))
            for t in page.evaluate("[...document.querySelectorAll('.dtab')].map(t => t.id)"):
                page.click('#' + t)
                page.wait_for_timeout(400)
                n, bad = page.evaluate(CONTRAST)
                if bad or t == 't-win':
                    r.ok(f'{path} {w}px: контраст текста не ниже 4.5 ({t}, кусков {n})', not bad, '; '.join(bad[:5]))
            page.evaluate("Promise.all([...document.querySelectorAll('.shots img')].map(i => { i.decoding = 'sync'; return i.decode(); }))")
            shot(page, f'{tag}-{w}')
        ctx.close()
    ctx, page = page_of(br, reduced_motion='reduce')
    page.goto(url + path)
    caps = page.evaluate("[...document.querySelectorAll('.shots figure')].map(f => [f.querySelector('a').getAttribute('href'), f.querySelector('img').alt, f.querySelector('figcaption').textContent])")
    r.ok(f'{path}: у каждого кадра ссылка, alt и подпись строчными без точки', len(caps) == 8 and all(a.startswith('./shots/') and alt and c == c.lower() and not c.endswith('.') for a, alt, c in caps))
    order = page.evaluate("[...document.querySelectorAll('.p b')].map(b => b.textContent)")
    r.ok(f'{path}: порядок разделов', order == ['runa --compare', 'runa --show', 'runa --help', 'runa --inside', 'runa --install'], str(order))
    page.click('#show summary')
    page.wait_for_timeout(400)
    page.click('.shots a >> nth=1')
    r.ok(f'{path}: кадр открылся поверх страницы', page.evaluate("document.getElementById('zoom').open") and page.url.endswith(path))
    page.wait_for_timeout(300)
    shot(page, f'{tag}-zoom', False)
    page.keyboard.press('Escape')
    r.ok(f'{path}: esc закрывает и возвращает фокус', page.evaluate("!document.getElementById('zoom').open && document.activeElement.matches('.shots a')"))
    r.ok(f'{path}: запросы только к себе и своему журналу', all(re.match(re.escape(url) + r'/|https://api\.lowvisibility\.net/r/journal$|data:', x) for x in page.asked), str([x for x in page.asked if not x.startswith(url)][:3]))
    r.ok(f'{path}: ошибок в скриптах нет', not page.errs, str(page.errs[:2]))
    ctx.close()


def winter(br, url, path, tag):
    DRAWN = "s => { const c = document.querySelector(s), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i] > 0; return n; }"
    for day, motion_, want in (('2027-01-10', 'no-preference', True), ('2026-12-20', 'no-preference', True), ('2027-01-11', 'no-preference', False), ('2026-12-19', 'no-preference', False), ('2027-01-10', 'reduce', False)):
        ctx, page = page_of(br, reduced_motion=motion_)
        ctx.add_init_script("{ const D = Date, at = new D('%sT12:00:00').getTime(); window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(at); } }; }" % day)
        page.goto(url + path)
        page.wait_for_timeout(900)
        n = page.evaluate(DRAWN, '#snow')
        r.ok(f'{path} {day}, {motion_}: снег ' + ('идёт' if want else 'не идёт'), (n > 0) == want, str(n))
        if want:
            top = page.evaluate("document.elementFromPoint(640, 450).id")
            r.ok(f'{path} {day}: снег не мешает нажимать', top != 'snow', top)
        r.ok(f'{path} {day}: ошибок нет', not page.errs, str(page.errs[:2]))
        ctx.close()


def nojs(br, url, path, tag):
    for w, h in ((1000, 800), (390, 844)):
        ctx, page = page_of(br, viewport={'width': w, 'height': h}, java_script_enabled=False)
        ctx.route('**/*.svg', lambda route: route.abort())
        ctx.route('**/fonts/**', lambda route: route.abort())
        html = open(os.path.join(SITE, 'en.html' if 'en.html' in path else 'index.html'), encoding='utf-8').read()
        ctx.route(url + path, lambda route: route.fulfill(status=200, content_type='text/html; charset=utf-8', body=html.replace('</head>', '<style>svg{display:none!important}</style></head>')))   # tor browser на safest не рисует svg
        page.goto(url + path)
        vis = lambda s: page.evaluate(VISIBLE, s)
        r.ok(f'{path} без js {w}px: инструкции всех пяти устройств сразу, с названиями', all(vis('#p-' + d) and vis(f'#p-{d} .pname') for d in ('win', 'android', 'iphone', 'tor', 'web')))
        r.ok(f'{path} без js {w}px: мёртвых кнопок и вкладок нет', page.evaluate("[...document.querySelectorAll('button,[role=tab],a:not([href])')].filter(e => e.checkVisibility() && e.tagName !== 'A').length") == 0)
        r.ok(f'{path} без js {w}px: суммы sha256 целиком', page.evaluate("[...document.querySelectorAll('.fsub code')].filter(e => e.checkVisibility() && /^[0-9a-f]{64}$/.test(e.textContent)).length") == 2)
        r.ok(f'{path} без js {w}px: в сравнении видны все соперники', page.evaluate("(() => { const d = document.querySelector('details.fold'); d.open = true; const v = [...d.querySelectorAll('.vhead [data-n]')].every(e => e.checkVisibility()); d.open = false; return v; })()"))
        r.ok(f'{path} без js {w}px: про javascript сказано прямо', vis('.lead .nojs') and 'javascript' in page.inner_text('.lead .nojs') and 'safest' in page.inner_text('#p-tor'))
        r.ok(f'{path} без js {w}px: у каждой ссылки есть текст', page.evaluate("[...document.querySelectorAll('a')].filter(e => e.checkVisibility() && !e.innerText.trim() && !(e.querySelector('img') || {}).alt).length") == 0)
        for i in range(4):
            page.click(f'details.fold >> nth={i} >> summary')
        r.ok(f'{path} без js {w}px: все разделы раскрылись', all(page.evaluate("[...document.querySelectorAll('.fbody')].map(e => e.checkVisibility() && e.offsetHeight > 100)")))
        page.wait_for_timeout(700)
        n, bad = page.evaluate(CONTRAST)
        r.ok(f'{path} без js {w}px: контраст', not bad, '; '.join(bad[:5]))
        r.ok(f'{path} без js {w}px: страница не шире экрана', page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        r.ok(f'{path} без js {w}px: чужих адресов в запросах нет', all(x.startswith(url) for x in page.asked), str([x for x in page.asked if not x.startswith(url)][:3]))
        shot(page, f'{tag}-nojs-{w}')
        page.click('.shots a >> nth=0')
        r.ok(f'{path} без js {w}px: кадр открылся обычной ссылкой', page.url.endswith('/shots/chats.webp'))
        ctx.close()


def app_nojs(br, url):
    for path in ('/app.html', '/session.html'):
        ctx, page = page_of(br, viewport={'width': 390, 'height': 844}, java_script_enabled=False)
        page.goto(url + path)
        top = page.evaluate("document.elementFromPoint(195, 422).closest('.needjs')?.innerText || ''")
        r.ok(f'{path} без js: прямо сказано, что нужен javascript', 'нужен javascript' in top and 'safer' in top, top[:60])
        shot(page, 'app-nojs' if 'app' in path else 'session-nojs', False)
        ctx.close()
        ctx, page = page_of(br)
        page.goto(url + path)
        r.ok(f'{path} с js: этой надписи нет', not page.evaluate(VISIBLE, '.needjs'))
        ctx.close()


v = static()
with DevServer() as url, sync_playwright() as p:
    br = p.chromium.launch(args=CHROMIUM_ARGS)
    for path, tag in (('/?about', 'ru'), ('/en.html?about', 'en')):
        r.section(f'главная {tag}')
        number(br, url, path, v)
        devices(br, url, path)
        motion(br, url, path)
        look(br, url, path, tag)
        winter(br, url, path, tag)
        nojs(br, url, path, tag)
    r.section('приложение без javascript')
    app_nojs(br, url)
    br.close()
r.finish()
