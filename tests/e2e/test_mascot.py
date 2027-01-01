#!/usr/bin/env python3
"""Маскоты, аватары и подсветка выбора, в том числе на телефоне, где холст не работает: python tests/e2e/test_mascot.py"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from devserver import DevServer  # noqa: E402
from harness import CHROMIUM_ARGS, ROOT, Report, new_client, open_app, wait_js  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

r = Report()
MB_PORT = 18791
srv = DevServer(mailbox=f'http://127.0.0.1:{MB_PORT}')
srv.behaviour['turn_config'] = json.dumps({'mailbox': '/q'}).encode()
env = dict(os.environ, RUNA_MAILBOX_PORT=str(MB_PORT), RUNA_MAILBOX_DB=os.path.join(tempfile.mkdtemp(), 'm.db'),
           RUNA_MAILBOX_ORIGINS=f'http://127.0.0.1:{srv.port}', RUNA_MAILBOX_LIMIT_SCALE='100', RUNA_MAILBOX_TOR_LIST='0')
mb = subprocess.Popen([sys.executable, os.path.join(ROOT, 'runa', 'relay', 'mailbox', 'mailbox_server.py')], env=env)
for _ in range(50):
    try:
        urllib.request.urlopen(f'http://127.0.0.1:{MB_PORT}/q/health', timeout=1)
        break
    except OSError:
        time.sleep(.1)

# Safari на телефоне после обновления страницы может не дать холст: getContext возвращает null
NO_CANVAS = "HTMLCanvasElement.prototype.getContext = function () { return null; };"
# проверка «холст читается» ещё проходит, а дальше память кончилась
LATE_CANVAS = "(() => { const g = HTMLCanvasElement.prototype.getContext; let n = 0; HTMLCanvasElement.prototype.getContext = function (...a) { return n++ < 3 ? g.apply(this, a) : null; }; })();"
TAB = "(() => { const i = document.querySelector('#tabAva img'); return !!i && i.complete && i.naturalWidth > 0; })()"
GRID = "[...document.querySelectorAll('#sheetBox .ava-grid img')].map(i => ({ src: i.getAttribute('src') || '', ok: i.complete && i.naturalWidth > 0 }))"
CONTRAST = """() => {
  const px = c => { const d = document.createElement('canvas'); d.width = d.height = 1; const g = d.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data].map(v => v / 255); };
  const over = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const lum = c => { const f = v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const bgOf = e => { const up = []; for (let n = e; n; n = n.parentElement) up.unshift(px(getComputedStyle(n).backgroundColor)); return up.reduce((b, c) => over(c, b), [0, 0, 0, 1]); };
  return [...document.querySelectorAll('#lookBox .seg')].filter(s => s.offsetWidth && s.querySelector('[aria-pressed="true"]')).map(s => {
    const on = s.querySelector('[aria-pressed="true"]'), drop = s.querySelector('.drop'), track = bgOf(s);
    let fill = over(px(getComputedStyle(on).backgroundColor), track);
    if (drop && getComputedStyle(drop).display !== 'none') fill = over(px(getComputedStyle(on).backgroundColor), over(px(getComputedStyle(drop).backgroundColor), track));
    return { name: s.getAttribute('aria-label') || '', fill: ratio(fill, track), text: ratio(px(getComputedStyle(on).color), fill) };
  });
}"""


def picker(page):
    page.click('#t-settings')
    for _ in range(20):
        page.click('#meAva')
        page.wait_for_timeout(700)
        if page.locator('#sheetBox .ava-grid').count():
            return
    raise SystemExit('лист аватаров не открылся')


def reload(page):
    page.reload()
    wait_js(page, "document.getElementById('boot')?.hidden")
    wait_js(page, "document.getElementById('talkBox').childElementCount > 0")


try:
    with srv as url, sync_playwright() as p:
        br = p.chromium.launch(args=CHROMIUM_ARGS)
        for name, script in (('обычный телефон', ''), ('холст не работает', NO_CANVAS), ('холст отказал по ходу', LATE_CANVAS)):
            r.section(name)
            problems = []
            ctx, a = new_client(br, url, problems, name, device_scale_factor=3)
            if script:
                ctx.add_init_script(script)
            open_app(a, url)
            picker(a)
            a.evaluate("document.querySelectorAll('#sheetBox .ava-grid img').forEach(i => { i.loading = 'eager'; })")
            a.wait_for_timeout(1500)
            got = a.evaluate(GRID)
            r.ok('в выборе 56 аватаров, и все картинки загрузились', len(got) == 56 and all(g['ok'] for g in got), f"{sum(g['ok'] for g in got)} из {len(got)}")
            r.ok('все аватары — векторные портреты в одном стиле', all(g['src'].startswith('./stickers/ava/') and g['src'].endswith('.svg') for g in got))
            a.click('#sheetBox [data-ava="240"]')
            wait_js(a, TAB, 8000)
            reload(a)
            try:
                wait_js(a, TAB, 4000)
                seen = True
            except TimeoutError:
                seen = False
            r.ok('после обновления страницы аватар во вкладке виден сразу', seen)
            a.click('#t-conn')
            a.wait_for_timeout(1500)
            rigs = a.evaluate("[...document.querySelectorAll('svg.rig')].filter(s => s.getBoundingClientRect().width > 0).map(s => ({ dotted: s.classList.contains('dotted'), op: +getComputedStyle(s).opacity, drawn: !!(s.parentElement.querySelector('canvas.dots') || {}).dataset?.painted }))")
            r.ok('живой маскот виден: точками или сам', len(rigs) > 0 and all(g['op'] > 0 or g['drawn'] for g in rigs), json.dumps(rigs)[:200])
            r.ok('ошибок на странице нет', not problems, '; '.join(problems)[:300])
            ctx.close()

        r.section('аватары живые, а с «меньше движения» стоят')
        ctx, a = new_client(br, url, [], 'движение')
        open_app(a, url)
        MOVES = """async hash => {
          const im = new Image(); im.src = './stickers/ava/17-chay.svg' + hash; await im.decode();
          const shot = () => { const c = document.createElement('canvas'); c.width = c.height = 120; const g = c.getContext('2d'); g.drawImage(im, 0, 0, 120, 120); return c.toDataURL(); };
          im.style.cssText = 'position:fixed;left:0;top:0;width:120px;height:120px;z-index:99'; document.body.append(im);
          const seen = new Set(); for (let i = 0; i < 12; i++) { seen.add(shot()); await new Promise(r => setTimeout(r, 150)); } im.remove(); return seen.size;
        }"""
        moving, calm = a.evaluate(MOVES, ''), a.evaluate(MOVES, '#s')
        r.ok('портрет движется сам, а с #s стоит', moving > 4 and calm == 1, f'{moving} разных кадров против {calm}')
        plays = a.evaluate('''async () => { const t = await (await fetch('./stickers/ava/17-chay.svg')).text(), d = new DOMParser().parseFromString(t, 'image/svg+xml');
          const n = [...d.querySelector('style').textContent.matchAll(/#p:target \\.(\\w)\\{animation-iteration-count:(\\d+)\\}/g)].length; return n > 0 && n === (d.querySelector('style').textContent.match(/@keyframes/g) || []).length; }''')
        r.ok('в списках (#p) каждое движение конечное', plays)
        picker(a)
        r.ok('в выборе портреты живые', a.evaluate("[...document.querySelectorAll('.ava-grid img')].every(i => !i.src.includes('#'))"))
        a.click('#sheetBox [data-ava="17"]')
        r.ok('маленькая иконка во вкладке стоит: не тратит батарею', a.get_attribute('#tabAva img', 'src').endswith('17-chay.svg#s'))
        a.evaluate("RunaTheme.set('calm', true)")
        picker(a)
        r.ok('«меньше движения» останавливает все портреты', a.evaluate("[...document.querySelectorAll('.ava-grid img')].every(i => i.src.endsWith('.svg#s'))"))
        ctx.close()

        r.section('выбранный вариант заметен во всех видах')
        ctx, a = new_client(br, url, [], 'вид')
        open_app(a, url)
        a.click('#t-settings')
        a.evaluate("document.querySelector('[data-go=\"look\"]').click()")
        wait_js(a, "!!document.querySelector('#lookBox .seg')")
        for theme in ('night', 'black', 'light'):
            a.click(f'#themeSeg [data-theme="{theme}"]')
            for look in ('clean', 'term', 'classic'):
                a.click(f'#lookSeg [data-look="{look}"]')
                a.wait_for_timeout(700)
                segs = a.evaluate(CONTRAST)
                weak = [f"{s['name']} {s['fill']:.2f}/{s['text']:.1f}" for s in segs if s['fill'] < 3 or s['text'] < 4.5]
                r.ok(f'{look}, {theme}: выбор отличается от фона и читается', len(segs) >= 2 and not weak, ', '.join(weak))
        br.close()
finally:
    mb.terminate()
r.finish()
