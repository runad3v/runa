#!/usr/bin/env python3
"""Чаты и группы в настоящих браузерах и с настоящим почтовым сервером: python tests/e2e/test_chat.py"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from devserver import DevServer  # noqa: E402
from harness import sub, enter_code, CHROMIUM_ARGS, ROOT, Report, connect, make_invite, new_client, open_app, open_chat, say, use_code, wait_js, go_contacts  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

r = Report()
problems = []
tmp = tempfile.mkdtemp()
MB_PORT = 18788
srv = DevServer(mailbox=f'http://127.0.0.1:{MB_PORT}')
srv.behaviour['turn_config'] = json.dumps({'mailbox': '/q'}).encode()
env = dict(os.environ, RUNA_MAILBOX_PORT=str(MB_PORT), RUNA_MAILBOX_DB=os.path.join(tmp, 'm.db'), RUNA_MAILBOX_ORIGINS=f'http://127.0.0.1:{srv.port}', RUNA_MAILBOX_LIMIT_SCALE='100', RUNA_MAILBOX_TOR_LIST='0')
mb = subprocess.Popen([sys.executable, os.path.join(ROOT, 'runa', 'relay', 'mailbox', 'mailbox_server.py')], env=env)
for _ in range(50):
    try:
        urllib.request.urlopen(f'http://127.0.0.1:{MB_PORT}/q/health', timeout=1)
        break
    except OSError:
        time.sleep(.1)


try:
    with srv as url, sync_playwright() as p:
        br = p.chromium.launch(args=CHROMIUM_ARGS)
        ca, a = new_client(br, url, problems, 'аня')
        cb, b = new_client(br, url, problems, 'боря')
        sizes, batches = [], []
        a.on('request', lambda q: sizes.append(len(q.post_data_buffer or b'')) if q.url.endswith('/q/send') else batches.append(len(q.post_data_buffer or b'')) if q.url.endswith('/q/sendb') else None)
        open_app(a, url)
        open_app(b, url)

        r.section('1. чаты включены сразу, без кнопок')
        wait_js(a, "!!document.querySelector('#talkBox .empty-cta')", 20000)
        r.ok('пустой список зовёт пригласить', 'пригласить' in a.inner_text('#talkBox'))
        wait_js(a, "!!JSON.parse(localStorage.getItem('runa_chats_v1') || '{}').inbox", 20000)
        r.ok('почта подключилась сама', True)
        r.ok('таймер ритма в воркере (свёрнутая вкладка не проседает)', a.evaluate("performance.getEntriesByType('resource').some(e => e.name.includes('/js/beat.js'))"))

        r.section('2. одноразовый код: имя, чат у обоих сам')
        a.click('#t-settings')
        a.fill('#meName', 'аня')
        a.press('#meName', 'Tab')
        code = make_invite(a)
        wait_js(a, "!!document.querySelector('#invBody .nc-qr img') && document.querySelector('#invBody .nc-qr img').complete", 20000)
        qr = a.evaluate("""async () => {
          const im = document.querySelector('#invBody .nc-qr img'), c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
          const g = c.getContext('2d'); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height);
          const { jsQR } = await import('./runa-crypto.js'); const r = jsQR(d.data, c.width, c.height);
          return { text: r ? r.data : null, w: c.width };
        }""")
        r.ok('qr со знаком руны считывается: в нём ссылка с этим кодом', bool(qr['text']) and qr['text'].endswith('#i=' + code), json.dumps(qr)[:160])
        r.ok('код — 10 цифр', len(code) == 10 and code.isdigit(), code)
        r.ok('идёт отсчёт 10 минут', 'действует' in a.inner_text('#invBody .timer'))
        use_code(b, code)
        # имени в приглашении больше нет (выпуск 28): оно приходит по защищённому каналу вместе с ответом на рукопожатие
        wait_js(b, "document.getElementById('convName').textContent === 'аня'", 90000)
        r.ok('у бори чат открылся, имя пришло по каналу и встало в заголовок само', b.inner_text('#convName') == 'аня')
        r.ok('личный чат на телефоне во всю ширину экрана', b.evaluate("document.getElementById('conv').getBoundingClientRect().width === innerWidth"))
        say(b, 'привет по коду')
        wait_js(a, "document.getElementById('invModal').hidden", 90000)
        r.ok('у ани окно приглашения закрылось само', True)
        a.click('#t-chats')
        wait_js(a, "document.getElementById('talkBox').innerText.includes('привет по коду')", 90000)
        r.ok('у ани чат появился без «принять»', 'запрос' not in a.inner_text('#talkBox'))
        cz, z = new_client(br, url, problems, 'третий')
        open_app(z, url)
        enter_code(z, code)
        wait_js(z, "!document.getElementById('codeErr').hidden", 60000)
        r.ok('второй раз код не работает', 'не найден' in z.inner_text('#codeErr'))
        cz.close()
        code2 = make_invite(a)
        a.click('#invClose')
        cl, l = new_client(br, url, problems, 'по ссылке', storage={})   # первый заход вообще, без онбординга
        l.goto(url + '/app.html#i=' + code2)
        wait_js(l, "!document.getElementById('codeModal').hidden", 60000)
        r.ok('холодный старт по ссылке: окно с кодом открылось', l.input_value('#codeIn').replace(' ', '') == code2 and l.evaluate('location.hash') == '')
        r.ok('онбординг не мешает', not l.is_visible('#intro'))
        l.click('#codeGo')
        l.wait_for_selector('#conv:not([hidden])', timeout=60000)
        wait_js(l, "document.getElementById('convName').textContent === 'аня'", 90000)
        r.ok('и чат открылся, имя пришло следом', l.inner_text('#convName') == 'аня')
        cl.close()

        r.section('3. переписка, статусы, длинное сообщение')
        open_chat(a, 'привет по коду')                       # чат бори: у гостя «по ссылке» тоже имя «контакт …», различаем по сообщению
        a.click('#convMore')
        a.click('#sheetBox .btn:has-text("переименовать")')
        a.fill('#textIn', 'боря')
        a.click('#textOk')
        r.ok('переименование', a.inner_text('#convName') == 'боря')
        say(a, 'как слышно?')
        b.wait_for_selector('#convLog .bub.them:has-text("как слышно?")', timeout=60000)
        r.ok('боря получил', True)
        wait_js(a, "document.querySelector('#convLog .bub.me:last-child .meta').title.startsWith('прочитано')", 120000)
        r.ok('боря открыл чат — у ани «прочитано» и две галочки', a.locator('#convLog .bub.me:last-child .meta svg.tick.read').count() == 1)
        long = 'очень длинное сообщение, ' * 400
        say(b, long)
        wait_js(a, "document.getElementById('convLog').innerText.includes('очень длинное сообщение, очень длинное сообщение')", 180000)
        r.ok('длинное сообщение дошло', long.strip() in a.inner_text('#convLog'))
        b.click('#convStkBtn')
        b.click('#convStk button:nth-child(5)')
        a.wait_for_selector('#convLog .bub.sticker .stk-host svg.rig', timeout=90000)
        r.ok('стикер пришёл живой куклой', a.get_attribute('#convLog .bub.sticker .stk-host', 'aria-label') == 'стикер: класс')
        b.click('#convLog .bub.them:has-text("как слышно?") .tx', button='right')   # меню сообщения: правой кнопкой (на телефоне — долгое нажатие)
        b.click('.ctx-mn button:has-text("ответить")')
        b.wait_for_selector('#replyBar:not([hidden])', timeout=5000)
        r.ok('над полем ввода — на что отвечаем', 'как слышно?' in b.inner_text('#replyBar'))
        say(b, 'отвечаю на это')
        a.wait_for_selector('#convLog .bub.them .quote', timeout=120000)
        r.ok('ответ с цитатой дошёл', 'как слышно?' in a.inner_text('#convLog .bub.them .quote'))
        say(a, 'удалю это')
        b.wait_for_selector('#convLog .bub.them:has-text("удалю это")', timeout=120000)
        a.click('#convLog .bub.me:has-text("удалю это") .tx', button='right')
        a.click('.ctx-mn button:has-text("удалить у обоих")')
        wait_js(b, "![...document.querySelectorAll('#convLog .bub .tx')].some(e => e.textContent === 'удалю это')", 120000)
        r.ok('удалено у обоих', 'удалю это' not in a.inner_text('#convLog'))
        a.click('#convBack')
        a.click('#t-settings')
        a.click('#meAva')
        a.click('#sheetBox .ava-grid:not(.mz) button:nth-child(5)')
        r.ok('аватар не рассылается всем сразу', b.locator('#convHead .ava.stk img').count() == 0)
        open_chat(a, 'боря')
        say(a, 'сменила аватар')                            # аватар уходит только вместе с сообщением этому собеседнику
        wait_js(b, "!!document.querySelector('#convHead .ava.stk img')", 120000)
        r.ok('аватар-стикер ани виден у бори', b.get_attribute('#convHead .ava.stk img', 'src').endswith('05-klass.svg'))
        open_chat(a, 'боря')
        r.ok('каждый пакет ровно 4096 байт', set(sizes) <= {4096}, str(sorted(set(sizes))))
        r.ok('ровный ритм: каждая запись — 5 пакетов по 4 кб', batches and set(batches) == {5 * (43 + 4096)}, str(sorted(set(batches))))

        r.section('3б. фото и файлы: метаданные не уходят')
        from PIL import Image
        import io
        import zipfile
        SECRET = 'SECRET-Ivan-Petrov'
        im = Image.new('RGB', (2400, 1600), (30, 120, 200))
        for x in range(0, 2400, 60):
            im.paste((250, 200, 40), (x, 400, x + 30, 1200))
        ex = Image.Exif()
        ex[0x010F] = 'Apple ' + SECRET
        ex[0x0110] = 'iPhone 15 Pro'
        ex[0x0132] = '2026:11:10 14:22:33'
        ex.get_ifd(0x8825).update({1: 'N', 2: (55.0, 45.0, 21.0), 3: 'E', 4: (37.0, 37.0, 2.0)})
        photo = os.path.join(tmp, 'IMG_20261110_142233.jpg')
        im.save(photo, 'JPEG', quality=90, exif=ex.tobytes())
        a.set_input_files('#pickMedia', photo)
        a.wait_for_selector('#sheetBox .att-notes li', timeout=30000)
        r.ok('перед отправкой видно, что сделано с фото', 'пересжато' in a.inner_text('#sheetBox .att-notes'))
        a.fill('#sheetBox .att-cap', 'море')
        a.click('#sheetBox .btn.primary:has-text("отправить")')
        a.wait_for_selector('#convLog .bub.me .media.vis', timeout=10000)
        r.ok('у ани фото сразу в переписке', a.locator('#convLog .bub.me:has-text("море") .media.vis').count() == 1)
        try:
            b.wait_for_selector('#convLog .bub.them .media.vis img.full.in', timeout=180000)
        except Exception:
            dbg = "JSON.stringify((() => { const S = JSON.parse(localStorage.getItem('runa_chats_v1')); return { speed: S.speed, rf: Object.values(S.rf || {}).map(r => [r.got, r.n, r.at]), ch: Object.values(S.ch).map(c => ({ st: c.st, tx: !!c.tx, txb: !!c.txb, rxb: !!c.rxb, out: c.out.length, upl: (c.upl || []).map(u => [u.st, u.nx, u.n]) })) }; })())"
            print('DBG A', a.evaluate(dbg))
            print('DBG B', b.evaluate(dbg))
            print('DBG B html', b.evaluate("(document.querySelector('#convLog .bub.them.has-file') || {}).outerHTML || 'нет пузыря'")[:600])
            raise
        r.ok('боря получил фото с подписью', 'море' in b.inner_text('#convLog .bub.them.has-media'))
        b.click('#convLog .bub.them .media.vis')
        b.wait_for_selector('.viewer .vw-body img', timeout=10000)
        with b.expect_download() as dl:
            b.click('.viewer .ibtn[aria-label="сохранить"]')
        got = os.path.join(tmp, 'got.jpg')
        dl.value.save_as(got)
        g = Image.open(got)
        gex = g.getexif()
        raw = open(got, 'rb').read()
        r.ok('у бори: 1280 по длинной стороне, ни exif, ни gps', g.size == (1280, 853) and not gex.get_ifd(0x8825) and not gex.get(0x010F) and SECRET.encode() not in raw, str(g.size))
        r.ok('имя камеры с датой не ушло', dl.value.suggested_filename.startswith('runa-'), dl.value.suggested_filename)
        b.keyboard.press('Escape')
        r.ok('просмотр закрывается', b.locator('.viewer').count() == 0)
        idb = b.evaluate('''() => new Promise(res => { const q = indexedDB.open('runa-files'); q.onsuccess = () => { const tx = q.result.transaction('b'), st = tx.objectStore('b'), all = st.getAll();
            all.onsuccess = () => res(all.result.map(v => Array.from(new Uint8Array(v).subarray(0, 600)))); }; })''')
        r.ok('на диске у бори фото зашифровано', idb and all(bytes(v[12:14]) != b'\xff\xd8' and b'JFIF' not in bytes(v) for v in idb), str(len(idb)))
        wait_js(a, "[...document.querySelectorAll('#convLog .bub.me.has-media .meta')].some(e => /доставлено|прочитано/.test(e.title))", 120000)
        r.ok('у ани «доставлено» — когда файл дошёл целиком', True)

        doc = os.path.join(tmp, 'отчёт.docx')
        with zipfile.ZipFile(doc, 'w', zipfile.ZIP_DEFLATED) as z:
            z.writestr('[Content_Types].xml', '<Types/>')
            z.writestr('docProps/core.xml', '<cp:coreProperties><dc:creator>' + SECRET + '</dc:creator></cp:coreProperties>')
            z.writestr('word/document.xml', '<w:document><w:p w:rsidR="00A1B2C3"><w:r><w:t>текст отчёта</w:t></w:r></w:p></w:document>')
        a.set_input_files('#pickFile', doc)
        a.wait_for_selector('#sheetBox .att-notes li', timeout=30000)
        r.ok('docx: автор и правки будут удалены', 'автор' in a.inner_text('#sheetBox .att-notes'))
        a.click('#sheetBox .btn.primary:has-text("отправить")')
        b.wait_for_selector('#convLog .bub.them .media.doc:has-text("отчёт.docx"):not(:has(.ring))', timeout=180000)
        with b.expect_download() as dl2:
            b.click('#convLog .bub.them .media.doc:has-text("отчёт.docx")')
        got2 = os.path.join(tmp, 'got.docx')
        dl2.value.save_as(got2)
        with zipfile.ZipFile(got2) as z:
            body = z.read('word/document.xml').decode()
            r.ok('docx дошёл: текст на месте, автора и rsid нет', z.testzip() is None and 'текст отчёта' in body and 'rsid' not in body and SECRET not in z.read('docProps/core.xml').decode())
        r.ok('имя файла то же', dl2.value.suggested_filename == 'отчёт.docx', dl2.value.suggested_filename)
        odd = os.path.join(tmp, 'данные.bin')
        open(odd, 'wb').write(bytes(range(256)) * 8)
        a.set_input_files('#pickFile', odd)
        a.wait_for_selector('#sheetBox .att-notes li', timeout=30000)
        r.ok('незнакомый формат: честное предупреждение', 'не знает этот формат' in a.inner_text('#sheetBox .att-notes') and a.inner_text('#sheetBox .stack .btn.danger') == 'отправить как есть')
        a.click('#sheetBox .btn:has-text("отмена")')
        r.ok('ровный ритм и с файлами: 5 пакетов за такт', set(batches) == {5 * (43 + 4096)}, str(sorted(set(batches))))

        if os.environ.get('RUNA_SHOTS'):
            a.screenshot(path=os.environ['RUNA_SHOTS'] + '/chat-m.png')
        r.section('3в. имена в хранилище не выдают собеседника (выпуск 29)')
        import base64
        import hashlib
        import hmac as hmac_

        def ident(p):
            return json.loads(p.evaluate("localStorage.getItem('runa_identity_v4')"))
        ia, ib = ident(a), ident(b)
        cid_a = hashlib.sha256(base64.b64decode(ia['xPub']) + base64.b64decode(ia['kemEk'])).hexdigest()[:16]   # номер переписки с аней
        prk = hmac_.new(b'\0' * 32, base64.b64decode(ib['xPriv']), hashlib.sha256).digest()
        nkey = hmac_.new(prk, b'runa-store-names-v1\x01', hashlib.sha256).digest()

        def hname(s):
            return hmac_.new(nkey, s.encode(), hashlib.sha256).hexdigest()[:32]
        IDB_KEYS = ("new Promise(res => { const r = indexedDB.open('runa-files', 1); r.onsuccess = () => { const db = r.result, q = db.transaction('b')"
                    ".objectStore('b').getAllKeys(); q.onsuccess = () => { res(q.result); db.close(); }; }; r.onerror = () => res(null); })")
        lsk = b.evaluate("Object.keys(localStorage)")
        r.ok('у бори в именах записей нет номера переписки', not any(k.startswith('runa_hist_v1:') or cid_a in k for k in lsk), str([k for k in lsk if 'hist' in k]))
        r.ok('переписка с аней — под скрытым именем, посчитанным по описанию (Python)', ('runa_hist_v2:' + hname(cid_a)) in lsk)
        ik = b.evaluate(IDB_KEYS) or []
        fids = b.evaluate("[...new Set([...document.querySelectorAll('[data-fid]')].map(e => e.dataset.fid))]")
        r.ok('в базе файлов нет ни одного номера файла', bool(ik) and not any(k[:2] in ('f:', 'p:') for k in ik) and not any(f in k for f in fids for k in ik), str(ik[:3]))
        done = [f for f in fids if 'f~' + hname(f) in ik]
        r.ok('полученные фото и документ лежат под скрытыми именами', len(done) >= 2, f'{len(done)} из {len(fids)}')
        # как было до выпуска 29: кладём переписку и файлы обратно под старые имена — руна должна перенести их сама
        b.evaluate("""([oldH, newH, moves]) => new Promise(res => {
          localStorage.setItem(oldH, localStorage.getItem(newH)); localStorage.removeItem(newH);
          const r = indexedDB.open('runa-files', 1);
          r.onsuccess = () => { const db = r.result, tx = db.transaction('b', 'readwrite'), st = tx.objectStore('b');
            for (const [from, to] of moves) { const g = st.get(from); g.onsuccess = () => { st.put(g.result, to); st.delete(from); }; }
            tx.oncomplete = () => { db.close(); res(true); }; };
        })""", ['runa_hist_v1:' + cid_a, 'runa_hist_v2:' + hname(cid_a), [['f~' + hname(f), 'f:' + f] for f in done]])
        ik_old = b.evaluate(IDB_KEYS) or []
        r.ok('образец «до выпуска 29» собран', all(('f:' + f) in ik_old for f in done))
        b.reload()
        wait_js(b, "!!document.getElementById('talkBox') && document.getElementById('talkBox').childElementCount > 0", 60000)
        lsk2, ik2 = b.evaluate("Object.keys(localStorage)"), (b.evaluate(IDB_KEYS) or [])
        r.ok('после запуска старые имена переехали сами',
             ('runa_hist_v2:' + hname(cid_a)) in lsk2 and not any(k.startswith('runa_hist_v1:') for k in lsk2)
             and not any(k[:2] in ('f:', 'p:') for k in ik2) and all(('f~' + hname(f)) in ik2 for f in done))
        open_chat(b, 'аня')
        r.ok('переписка на месте', 'море' in b.inner_text('#convLog'))
        b.wait_for_selector('#convLog .bub.them .media.vis img.full', timeout=30000)
        r.ok('и фото после переезда открывается', True)
        b.click('#convBack')

        r.section('4. перезагрузка и хранилище')
        a.reload()
        wait_js(a, "document.getElementById('talkBox').childElementCount > 0", 30000)
        open_chat(a, 'боря')
        r.ok('история на месте', 'как слышно?' in a.inner_text('#convLog'))
        a.wait_for_selector('#convLog .bub.me .media.vis img.full', timeout=15000)
        r.ok('своё фото после перезагрузки на месте', True)

        r.section('5. пароль покрывает чаты')
        a.click('#convBack')
        a.click('#t-settings')
        sub(a, 'sec')
        a.click('#lockBtn')
        a.fill('#pass1', 'длинный пароль')
        a.fill('#pass2', 'длинный пароль')
        a.click('#passSave')
        wait_js(a, "JSON.parse(localStorage.getItem('runa_identity_v4')).e === 1 && JSON.parse(localStorage.getItem('runa_chats_v1')).e === 1 && JSON.parse(localStorage.getItem('runa_mkey_v1')).e === 1", 30000)
        dump = a.evaluate("JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])))")
        r.ok('в хранилище нет текста, имён и токенов', 'как слышно' not in dump and '"inbox"' not in dump and 'боря' not in dump)
        a.reload()
        a.fill('#lockPass', 'длинный пароль')
        a.press('#lockPass', 'Enter')
        wait_js(a, "!!document.querySelector('#talkBox .chat-row')", 40000)
        open_chat(a, 'боря')
        r.ok('с паролем история читается', 'как слышно?' in a.inner_text('#convLog'))
        a.click('#convBack')

        r.section('6. группа из трёх')
        cc, c = new_client(br, url, problems, 'кора')
        open_app(c, url)
        connect(a, c)
        say(c, 'я кора')
        open_chat(a, 'я кора')
        a.click('#convMore')
        a.click('#sheetBox .btn:has-text("переименовать")')
        a.fill('#textIn', 'кора')
        a.click('#textOk')
        a.click('#convBack')
        a.click('#plusTop')
        a.click('#invBody .nc-make button:has-text("группа")')
        a.fill('#sheetBox input[aria-label="название"]', 'тайная')
        a.click('#sheetBox .btn.primary:has-text("создать")')
        a.wait_for_selector('#sheetBox h3:has-text("позвать")', timeout=20000)
        a.locator('#sheetBox label.chk:has-text("боря") input').check()
        a.locator('#sheetBox label.chk:has-text("кора") input').check()
        a.click('#sheetBox .btn.primary:has-text("позвать")')
        for page, nm in ((b, 'боря'), (c, 'кора')):
            if page.is_visible('#conv'):
                page.click('#convBack')
            page.click('#t-chats')
            wait_js(page, "document.getElementById('talkBox').innerText.includes('заявки')", 120000)
            page.click('#folderChips button[data-f="req"]')
            wait_js(page, "document.getElementById('talkBox').innerText.includes('тайная')", 60000)
            page.click('#talkBox .btn.primary:has-text("вступить")')
            page.fill('#sheetBox input[aria-label="имя в группе"]', nm)
            page.click('#sheetBox .btn.primary:has-text("вступить")')
            page.wait_for_selector('#conv:not([hidden])', timeout=20000)
            page.click('#convBack')
            page.click('#folderChips button[data-f="all"]')
        b.wait_for_selector('#talkBox .chat-row:has-text("тайная")', timeout=60000)
        b.click('#talkBox .chat-row:has-text("тайная")')
        wait_js(b, "document.getElementById('convSub').textContent.includes('3 из 100')", 240000)
        r.ok('в группе трое, предел указан', '3 из 100' in b.inner_text('#convSub'))
        r.ok('в группе нет скрепки: файлы там не отправляются', not b.is_visible('#convAttach') and b.is_visible('#convSend'))
        b.evaluate("""() => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'x.txt', { type: 'text/plain' }));
            document.getElementById('convMsg').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }""")
        wait_js(b, "!!document.querySelector('.toast') || !document.getElementById('sheetModal').hidden", 5000)
        r.ok('вставленный файл в группе — понятный ответ, а не ошибка', not b.is_visible('#sheetModal') and 'только в личных чатах' in b.inner_text('.toast'))
        say(b, 'всем привет от бори')
        wait_js(a, "document.getElementById('convLog').innerText.includes('всем привет от бори')", 240000)
        open_chat(c, 'тайная')
        wait_js(c, "document.getElementById('convLog').innerText.includes('всем привет от бори')", 240000)
        r.ok('все участники получили', True)
        r.ok('подписан автор', 'боря' in a.inner_text('#convLog .bub.them .who'))

        r.section('6б. заявка по тегу: принять, соединиться, переписка')
        cd_, d = new_client(br, url, problems, 'дана')
        ce_, e = new_client(br, url, problems, 'ева')
        open_app(d, url)
        open_app(e, url)
        d.click('#t-settings')
        d.click('#meTag')
        d.fill('#sheetBox input[aria-label="тег"]', 'danatag')
        d.click('#sheetBox .btn.primary')
        d.wait_for_selector('#sheetBox', state='hidden', timeout=60000)
        e.goto(url + '/app.html#t=danatag')
        e.wait_for_selector('#sheetBox textarea', timeout=30000)
        e.fill('#sheetBox textarea', 'привет, это ева')
        e.click('#sheetBox .btn.primary:has-text("постучаться")')
        e.wait_for_selector('#sheetBox', state='hidden', timeout=60000)
        d.click('#t-chats')
        d.click('#folderChips button[data-f="req"]')
        d.wait_for_selector('#talkBox .knock .btn.primary', timeout=180000)
        d.click('#talkBox .knock .btn.primary')
        d.wait_for_selector('#conv:not([hidden])', timeout=20000)
        r.ok('после «принять» сразу чат с текстом заявки', 'привет, это ева' in d.inner_text('#convLog'))
        r.ok('пока канал не подтверждён — понятно, что писать уже можно', 'можно писать' in d.inner_text('#convSub') or 'шифрование' in d.inner_text('#convSub'), d.inner_text('#convSub'))
        say(d, 'принято, пиши')
        wait_js(d, "document.getElementById('convSub').textContent.includes('шифрование')", 180000)
        r.ok('канал подтвердился сам, когда ева в сети', True)
        e.click('#t-chats')
        e.click('#folderChips button[data-f="all"]')
        e.wait_for_selector('#talkBox .chat-row', timeout=120000)
        e.click('#talkBox .chat-row')
        wait_js(e, "document.getElementById('convLog').innerText.includes('принято, пиши')", 180000)
        say(e, 'ответ еве')
        wait_js(d, "document.getElementById('convLog').innerText.includes('ответ еве')", 180000)
        r.ok('переписка в обе стороны после заявки', True)
        cd_.close()
        ce_.close()

        r.section('6в. живая сессия из чата: коды ходят по чату сами')
        cf_, f = new_client(br, url, problems, 'фил', viewport=(1400, 850))
        cg_, g = new_client(br, url, problems, 'галя')
        for cx in (cf_, cg_):
            cx.route('**/turn-config.json', lambda route: route.fulfill(status=200, content_type='application/json', body='{"direct": true, "mailbox": "/q"}'))
        open_app(f, url)
        open_app(g, url)
        connect(g, f)
        f.wait_for_selector('#conv:not([hidden])', timeout=90000)
        with cf_.expect_page() as pf:
            f.click('#peerAside .acts button:has-text("сессия")')
        sf = pf.value
        sf.wait_for_load_state()
        sf.wait_for_selector('#offerOut', state='attached', timeout=30000)
        wait_js(sf, "document.getElementById('offerOut').value.startsWith('UgIB')", 60000)
        r.ok('окно сессии само создало приглашение и отправило его в чат', 'ушло в чат руны' in sf.inner_text('#status'))
        g.click('#t-chats')
        g.wait_for_selector('#talkBox .chat-row', timeout=90000)
        wait_js(g, "document.getElementById('talkBox').innerText.includes('живая сессия')", 120000)
        r.ok('в списке чатов — «живая сессия», а не код', 'UgIB' not in g.inner_text('#talkBox'))
        g.click('#talkBox .chat-row')
        g.wait_for_selector('#convLog .sess-card button:has-text("присоединиться")', timeout=120000)
        with cg_.expect_page() as pg:
            g.click('#convLog .sess-card button:has-text("присоединиться")')
        sg = pg.value
        sg.wait_for_load_state()
        sg.wait_for_selector('#screen-sas:not([hidden])', timeout=180000)
        sf.wait_for_selector('#screen-sas:not([hidden])', timeout=180000)
        r.ok('ответ вернулся по чату и вставился сам: оба на сверке кодов', True)
        r.ok('код убран из адреса окна сессии', '#' not in sg.url and '#' not in sf.url, sg.url[:80])
        cf_.close()
        cg_.close()

        r.section('7. аварийная кнопка: стирает у себя, на сервере и у собеседников')
        token = c.evaluate("JSON.parse(localStorage.getItem('runa_chats_v1')).inbox.r")
        c_posts_after = []
        c.click('#convBack')
        c.click('#t-chats')
        c.click('#panicTop')
        c.click('#panicConfirm')
        c.wait_for_selector('.wiped h1:has-text("всё стёрто")', timeout=10000)
        c.wait_for_selector('.wiped p:has-text("кэш приложения удалены")', timeout=20000)   # дождались конца: просьбы ушли, сервер забыл очереди, файлы и кэш стёрты
        r.ok('просьба стереть ушла обоим: ане и (через группу) боре', '(2)' in c.inner_text('.wiped p'), c.inner_text('.wiped p'))
        c.on('request', lambda q: c_posts_after.append(q.url))
        left = c.evaluate("Object.keys(localStorage).filter(k => k.startsWith('runa_') && k !== 'runa_install_hint_v1')")
        r.ok('на устройстве ничего', not left, str(left))
        r.ok('кэш приложения тоже стёрт', c.evaluate("caches.keys().then(k => k.length)") == 0)
        r.ok('база файлов удалена', c.evaluate("indexedDB.databases().then(d => !d.some(x => x.name === 'runa-files'))"))
        r.ok('на экране не осталось переписки', 'всем привет' not in c.inner_text('body') and c.locator('#talkBox, #convLog').count() == 0)
        c.mouse.click(5, 5)
        r.ok('экран стирания не закрыть кликом мимо', c.is_visible('.wiped'))
        c.wait_for_timeout(4000)
        r.ok('после стирания ни одного запроса к почте', not [u for u in c_posts_after if '/q/' in u], str(c_posts_after[:3]))
        res = urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{MB_PORT}/q/poll', data=json.dumps({'r': [token]}).encode(), method='POST'))
        r.ok('очередь на сервере удалена', json.load(res)['gone'] == [0])
        if a.is_visible('#conv'):
            a.click('#convBack')
        a.click('#t-chats')
        wait_js(a, "!document.getElementById('talkBox').innerText.includes('кора')", 120000)
        r.ok('у ани чат с корой стёрт', True)
        go_contacts(a)
        r.ok('и контакт «кора» тоже', 'кора' not in a.inner_text('#tab-contacts'))
        a.click('#t-chats')
        open_chat(b, 'тайная')
        wait_js(b, "document.getElementById('convSub').textContent.includes('2 из 100')", 180000)
        r.ok('в группе у бори коры больше нет', True)
        r.section('8. перенос на другое устройство по коду, без файла')
        open_chat(a, 'боря')
        a.click('#convBack')
        a.click('#t-settings')
        fp_a = a.inner_text('#myFp')
        sub(a, 'sec')
        a.click('#keysOut')
        a.wait_for_selector('#sheetBox .code-big.tx', timeout=60000)
        tx = a.inner_text('#sheetBox .code-big.tx')
        r.ok('код переноса: 24 знака, не пароль человека', len(tx.replace('-', '')) == 24, tx)
        cn, n = new_client(br, url, problems, 'новый телефон')
        open_app(n, url)
        n.click('#t-settings')
        sub(n, 'sec')
        n.click('#keysRecv')
        n.fill('#sheetBox input.code-in', tx.upper())
        n.click('#sheetBox .btn.primary:has-text("принять")')
        n.wait_for_selector('#askModal:not([hidden])', timeout=60000)
        n.click('#askOk')
        n.wait_for_timeout(1500)
        wait_js(n, "document.getElementById('boot').hidden && document.getElementById('talkBox').childElementCount > 0", 60000)
        n.click('#t-settings')
        r.ok('на новом устройстве тот же отпечаток', n.inner_text('#myFp') == fp_a)
        open_chat(n, 'боря')
        r.ok('переписка переехала', 'как слышно?' in n.inner_text('#convLog'))
        say(n, 'пишу с нового телефона')
        open_chat(b, 'аня')
        wait_js(b, "document.getElementById('convLog').innerText.includes('пишу с нового телефона')", 240000)
        r.ok('собеседник получает с нового устройства', True)
        a.click('#sheetBox .btn.danger:has-text("перенёс")')
        a.wait_for_selector('#panicModal:not([hidden])', timeout=10000)
        r.ok('после переноса предлагается стереть только это устройство', a.inner_text('#panicConfirm') == 'стереть это устройство' and not a.is_visible('#panicLocal'))
        a.click('#panicConfirm')
        a.wait_for_selector('.wiped h1:has-text("всё стёрто")', timeout=15000)
        say(n, 'старый телефон стёрт, а я тут')
        wait_js(b, "document.getElementById('convLog').innerText.includes('старый телефон стёрт, а я тут')", 240000)
        r.ok('стирание старого устройства не тронуло переписку у собеседника', 'пишу с нового телефона' in b.inner_text('#convLog'))
        cz2, z2 = new_client(br, url, problems, 'вор')
        open_app(z2, url)
        z2.click('#t-settings')
        sub(z2, 'sec')
        z2.click('#keysRecv')
        z2.fill('#sheetBox input.code-in', tx)
        z2.click('#sheetBox .btn.primary:has-text("принять")')
        z2.wait_for_selector('#askModal:not([hidden])', timeout=30000)
        z2.click('#askOk')                                  # сначала «заменить всё?», только потом пакет забирается
        wait_js(z2, "!!document.querySelector('#sheetBox .err:not([hidden])')", 30000)
        r.ok('второй раз код не работает', 'нет такого' in z2.inner_text('#sheetBox .err'))
        br.close()
finally:
    mb.terminate()

r.section('8. консоль')
real = [x for x in problems if 'Failed to load resource' not in x]
r.ok('ошибок нет', not real, '; '.join(real[:4]))
r.finish()
