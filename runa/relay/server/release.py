#!/usr/bin/env python3
"""runa: подписанные выпуски сайта.

Зачем. Код руны приходит с сервера, и тот, кто управляет сервером (хостер, взломщик), мог бы молча отдать изменённый.
Теперь у каждого выпуска есть список хэшей всех файлов, подписанный ключом автора. Ключ лежит ТОЛЬКО на компьютере автора
(по умолчанию ~/.runa-sign/release-key.pem), на сервер не попадает. Сервис-воркер (sw.js) держит открытый ключ и отдаёт
странице только файлы из подписанного списка. Подменить файл на сервере незаметно нельзя; подмена самого sw.js вызывает
тревогу у открытой руны (js/loader.js). Границы честно — в verification/THREAT_MODEL.md.

Команды (python runa/relay/server/release.py ...):
  keygen                      создать ключ подписи (один раз) и напечатать открытый ключ
  pub                         напечатать открытый ключ из файла ключа
  csp   <папка сайта>         пересчитать хэши встроенных скриптов и записать CSP в страницы и _headers
  connect <папка сайта> <адрес>   разрешить страницам ходить на этот адрес (connect-src): нужно для ретранслятора-микса
  sign  <папка сайта>         записать release.json: список хэшей + подпись (версия берётся из ?v=NN в index.html)
  verify <папка сайта|адрес>  проверить подпись и хэши (папка на диске или живой сайт https://...)
  protect                     закрыть файл ключа паролем (спросит дважды); дальше sign и publish.py будут его спрашивать
  unprotect                   снять пароль с файла ключа
  rotate <папка сайта>        новая пара ключей в ~/.runa-sign/next (тем же паролем) и их открытые части в sw.js;
                              переходный выпуск выкладывает publish.py с RUNA_SIGN_PREV (docs/14-pq-signatures.md, «Смена ключей»)
Пароль ключа берётся из переменной RUNA_SIGN_PASS, а если её нет — спрашивается в терминале (не печатается).

Подпись двойная: ECDSA P-256 / SHA-256 (её проверяет WebCrypto) и ML-DSA-65 (FIPS 204, постквантовая; её проверяет
sw-pq.js из сборки). Выпуск принимается, только если сошлись обе. Ключ ML-DSA — отдельный случайный: выводить его из
ECDSA нельзя, квантовый компьютер восстановил бы ECDSA по открытому ключу и вместе с ним второй. Он лежит в
~/.runa-sign/release-key-pq.json (или RUNA_SIGN_PQ), зашифрованный ключом ECDSA, и создаётся сам при первой подписи;
его открытая часть вписывается в sw.js (const PQPUB). Файл нужно хранить на флешке рядом с ключом ECDSA.
Нужен пакет cryptography 46+.
"""
import base64
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request

KEY_DEFAULT = os.path.join(os.path.expanduser('~'), '.runa-sign', 'release-key.pem')
ROOT_EXT = ('.html', '.js', '.json', '.css', '.webmanifest')       # что deploy-site.sh выкладывает из корня
DIRS = ('fonts', 'icons', 'stickers', 'js', 'shots', '.well-known')  # и какие папки целиком
SKIP = {'release.json', 'sw.js', 'sw-pq.js'}                       # список сам себя не описывает; загрузчик — отдельным полем
PAGES = ('index.html', 'en.html', 'app.html', 'session.html')
LANDINGS = PAGES[:2]
SHOWN_RE = re.compile(r'(<b id="relV">|id="relLine">(?:выпуск|release) )(\d+)')   # номер, который видит человек на главной
SCRIPT_RE = re.compile(r'<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>', re.S | re.I)
META_RE = re.compile(r'(<meta http-equiv="Content-Security-Policy" content=")([^"]*)(")')
PUB_RE = re.compile(r"const PUB = '([A-Za-z0-9+/=]*)'")
PQPUB_RE = re.compile(r"const PQPUB = '([A-Za-z0-9+/=]*)'")
PQ_DEFAULT = os.path.join(os.path.dirname(KEY_DEFAULT), 'release-key-pq.json')
NEXT_DIR = os.path.join(os.path.dirname(KEY_DEFAULT), 'next')
PQ_AAD, PQ_WRAP = b'runa-release-pq-v1', b'runa-release-pq-wrap-v1'


def sha256_hex(data):
    return hashlib.sha256(data).hexdigest()


def loader_hash(sw, swpq):
    """Отпечаток загрузчика: sw.js вместе с sw-pq.js. Сменился любой из них — подписанный выпуск обязан это объявить."""
    if swpq is None:
        return sha256_hex(sw)
    return sha256_hex(b'runa-loader-v2\n' + hashlib.sha256(sw).digest() + hashlib.sha256(swpq).digest())


def read_opt(path):
    return open(path, 'rb').read() if os.path.isfile(path) else None


def site_files(root):
    """Относительные пути всех файлов выпуска, отсортированные. Те же правила, что у deploy-site.sh."""
    out = []
    for name in sorted(os.listdir(root)):
        if name in SKIP or not name.endswith(ROOT_EXT) or not os.path.isfile(os.path.join(root, name)):
            continue
        out.append(name)
    for d in DIRS:
        base = os.path.join(root, d)
        for cur, _, files in os.walk(base):
            for f in sorted(files):
                out.append(os.path.relpath(os.path.join(cur, f), root).replace(os.sep, '/'))
    return sorted(out)


def page_version(root):
    """Номер выпуска — число из ?v=NN в адресах стилей и скриптов страниц. Во всех страницах и на самой главной оно должно совпадать."""
    v = asset_version(root)
    for page in LANDINGS:
        shown = [int(n) for _, n in SHOWN_RE.findall(open(os.path.join(root, page), encoding='utf-8').read())]
        if shown != [v, v]:
            raise SystemExit('%s показывает выпуск %s, а ?v=%d (запусти release.py csp)' % (page, shown, v))
    return v


def stamp_version(root):
    """Вписать номер выпуска в шапку и подвал главной: иначе до ответа сервера там виден прошлый."""
    v = asset_version(root)
    for page in LANDINGS:
        p = os.path.join(root, page)
        old = open(p, encoding='utf-8', newline='').read()
        new = SHOWN_RE.sub(lambda m: m.group(1) + str(v), old)
        if new != old:
            open(p, 'w', encoding='utf-8', newline='').write(new)
            print('%s: номер выпуска %d' % (page, v))


def asset_version(root):
    seen = set()
    for page in PAGES + ('js/chat-ui.js',):
        text = open(os.path.join(root, page), encoding='utf-8').read()
        seen |= {m for m in re.findall(r'\.(?:css|js)\?v=(\d+)', text) if m != '2'}      # fonts.css?v=2 — отдельная история
    if len(seen) != 1:
        raise SystemExit('в страницах разные номера версий ?v=: %s' % sorted(seen))
    return int(seen.pop())


def global_headers(root):
    """Заголовки безопасности из блока «/*» файла _headers: сервис-воркер ставит их сам, из подписанного списка."""
    out, active = {}, False
    for line in open(os.path.join(root, '_headers'), encoding='utf-8').read().splitlines():
        if not line.strip() or line.lstrip().startswith('#'):
            continue
        if not line[0].isspace():
            active = line.strip() == '/*'
            continue
        if active and ':' in line:
            k, v = line.strip().split(':', 1)
            if k.strip().lower() not in ('cache-control', 'strict-transport-security'):
                out[k.strip()] = v.strip()
    return out


# ---------- CSP: хэши встроенных скриптов вместо 'unsafe-inline' ----------
def inline_hashes(html):
    """sha256 каждого встроенного <script>. Браузер считает хэш по тексту после разбора HTML: переводы строк — только \\n."""
    out = []
    for m in SCRIPT_RE.finditer(html):
        text = m.group(1).replace('\r\n', '\n').replace('\r', '\n')
        out.append("'sha256-%s'" % base64.b64encode(hashlib.sha256(text.encode('utf-8')).digest()).decode())
    return out


def with_scripts(csp, hashes):
    parts = [p.strip() for p in csp.split(';') if p.strip()]
    out = []
    for p in parts:
        if p.startswith('script-src'):
            p = "script-src 'self' " + ' '.join(hashes) if hashes else "script-src 'self'"
        out.append(p)
    return '; '.join(out)


def update_csp(root):
    stamp_version(root)
    union = []
    for page in PAGES:
        path = os.path.join(root, page)
        html = open(path, encoding='utf-8', newline='').read()
        hashes = inline_hashes(html)
        m = META_RE.search(html)
        if not m:
            raise SystemExit('%s: нет meta-CSP' % page)
        new = html[:m.start(2)] + with_scripts(m.group(2), hashes) + html[m.end(2):]
        if new != html:
            open(path, 'w', encoding='utf-8', newline='').write(new)
        union += [h for h in hashes if h not in union]
    hp = os.path.join(root, '_headers')
    text = open(hp, encoding='utf-8', newline='').read()
    lines = text.split('\n')
    for i, line in enumerate(lines):
        if line.strip().startswith('Content-Security-Policy:'):
            k, v = line.split(':', 1)
            lines[i] = k + ': ' + with_scripts(v.strip(), union)
    new = '\n'.join(lines)
    if new != text:
        open(hp, 'w', encoding='utf-8', newline='').write(new)
    return union


def add_connect(root, origin):
    """Дописать адрес в connect-src обеих страниц и _headers (например, https://1-2-3-4.sslip.io — ретранслятор)."""
    if not re.match(r'^https://[A-Za-z0-9.-]+(:\d+)?$', origin):
        raise SystemExit('адрес должен быть вида https://хост')

    def fix(csp):
        parts = [p.strip() for p in csp.split(';') if p.strip()]
        return '; '.join((p if origin in p.split() else p + ' ' + origin) if p.startswith('connect-src') else p for p in parts)
    for page in PAGES:
        path = os.path.join(root, page)
        html = open(path, encoding='utf-8', newline='').read()
        m = META_RE.search(html)
        open(path, 'w', encoding='utf-8', newline='').write(html[:m.start(2)] + fix(m.group(2)) + html[m.end(2):])
    hp = os.path.join(root, '_headers')
    lines = open(hp, encoding='utf-8', newline='').read().split('\n')
    for i, line in enumerate(lines):
        if line.strip().startswith('Content-Security-Policy:'):
            k, v = line.split(':', 1)
            lines[i] = k + ': ' + fix(v.strip())
    open(hp, 'w', encoding='utf-8', newline='').write('\n'.join(lines))


def csp_problems(root):
    """Что не так с CSP (пусто — всё в порядке): проверяют тесты и sign."""
    bad, union = [], []
    for page in PAGES:
        html = open(os.path.join(root, page), encoding='utf-8', newline='').read()
        hashes = inline_hashes(html)
        m = META_RE.search(html)
        csp = m.group(2) if m else ''
        if "'unsafe-inline'" in (re.search(r'script-src[^;]*', csp) or [''])[0] if csp else True:
            bad.append("%s: в script-src остался 'unsafe-inline'" % page)
        for h in hashes:
            if h not in csp:
                bad.append('%s: встроенный скрипт без хэша в meta-CSP (запусти release.py csp)' % page)
                break
        union += hashes
    hdr = open(os.path.join(root, '_headers'), encoding='utf-8').read()
    if any(h not in hdr for h in union):
        bad.append('_headers: не все хэши встроенных скриптов (запусти release.py csp)')
    return bad


# ---------- список выпуска и подпись ----------
def journal_url(root, overrides=None):
    """Журнал выпусков лежит на входе, рядом с миксом: адрес микса берём из turn-config.json (его пишет сервер)."""
    try:
        raw = (overrides or {}).get('turn-config.json') or open(os.path.join(root, 'turn-config.json'), 'rb').read()
        url = json.loads(raw).get('mix', {}).get('url', '')
    except (OSError, ValueError, AttributeError):
        return ''
    return url.rstrip('/') + '/journal' if isinstance(url, str) and url.startswith('https://') else ''


def journal_line(manifest_text):
    return '%d %s' % (json.loads(manifest_text)['v'], sha256_hex(manifest_text.encode('utf-8')))


def build_manifest(root, version=None, overrides=None, sw_bytes=None, journal=None):
    """Каноническая строка списка. overrides: {путь: байты} — для тестов («выложили изменённый файл»).
    journal — адрес журнала выпусков (по умолчанию из turn-config.json; '' — без журнала)."""
    overrides = overrides or {}
    files = {}
    for rel in site_files(root):
        data = overrides[rel] if rel in overrides else open(os.path.join(root, rel), 'rb').read()
        files[rel] = sha256_hex(data)
    for rel, data in overrides.items():
        if rel not in SKIP:
            files[rel] = sha256_hex(data)
    sw = sw_bytes if sw_bytes is not None else open(os.path.join(root, 'sw.js'), 'rb').read()
    swpq = read_opt(os.path.join(root, 'sw-pq.js'))
    man = {'v': int(version if version is not None else page_version(root)), 'sw': loader_hash(sw, swpq), 'files': files, 'h': global_headers(root)}
    j = journal_url(root, overrides) if journal is None else journal
    if j:
        man['j'] = j
    return json.dumps(man, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def key_encrypted(path=KEY_DEFAULT):
    return b'ENCRYPTED' in open(path, 'rb').read(200).split(bytes([10]), 1)[0]


def ask_password(prompt, twice=False):
    """Пароль ключа: из RUNA_SIGN_PASS (тесты, выкладка скриптом) или с клавиатуры, без показа на экране."""
    pw = os.environ.get('RUNA_SIGN_PASS')
    if pw is None:
        import getpass
        pw = getpass.getpass(prompt)
        if twice and getpass.getpass('ещё раз: ') != pw:
            raise SystemExit('пароли не совпали, ничего не менял')
    return pw


def load_key(path=KEY_DEFAULT, password=None):
    """Ключ подписи. Если файл закрыт паролем — спросит его (или возьмёт из RUNA_SIGN_PASS)."""
    from cryptography.hazmat.primitives import serialization
    data = open(path, 'rb').read()
    if not key_encrypted(path):
        return serialization.load_pem_private_key(data, password=None)
    pw = password if password is not None else ask_password('пароль ключа подписи: ')
    try:
        return serialization.load_pem_private_key(data, password=pw.encode('utf-8'))
    except ValueError:
        raise SystemExit('пароль ключа подписи не подошёл') from None


def write_key(path, key, password=None):
    """Записать ключ рядом, перечитать, сверить открытый ключ и только потом заменить файл: потерять ключ нельзя."""
    from cryptography.hazmat.primitives import serialization
    enc = serialization.BestAvailableEncryption(password.encode('utf-8')) if password else serialization.NoEncryption()
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, enc)
    tmp = path + '.new'
    with open(tmp, 'wb') as f:
        f.write(pem)
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    back = serialization.load_pem_private_key(pem, password=password.encode('utf-8') if password else None)
    if pub_b64(back) != pub_b64(key):
        os.remove(tmp)
        raise SystemExit('записанный ключ не сошёлся с исходным, файл не тронут')
    os.replace(tmp, path)


def new_key():
    from cryptography.hazmat.primitives.asymmetric import ec
    return ec.generate_private_key(ec.SECP256R1())


def pub_b64(key):
    from cryptography.hazmat.primitives import serialization
    raw = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return base64.b64encode(raw).decode()


def sign_text(key, text):
    """Подпись в «сыром» виде r||s (64 байта): такой её ждёт WebCrypto в браузере."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
    r, s = decode_dss_signature(key.sign(text.encode('utf-8'), ec.ECDSA(hashes.SHA256())))
    return base64.b64encode(r.to_bytes(32, 'big') + s.to_bytes(32, 'big')).decode()


def _pair(key, manifest_text, pq_key=None):
    out = {'s': sign_text(key, manifest_text)}
    if pq_key is not None:
        out['q'] = base64.b64encode(pq_key.sign(manifest_text.encode('utf-8'))).decode()
    return out


def make_release(key, manifest_text, pq_key=None, nxt=None):
    """nxt=(ключ, ключ ML-DSA): переходный выпуск. Сверху — подписи прежних ключей (их проверит загрузчик, который стоит
    у людей), в поле n — подписи новых (их проверит новый загрузчик из этого же выпуска)."""
    rel = {'m': manifest_text}
    rel.update(_pair(key, manifest_text, pq_key))
    if nxt is not None:
        rel['n'] = _pair(nxt[0], manifest_text, nxt[1])
    return json.dumps(rel, ensure_ascii=False, separators=(',', ':'))


def _check_pair(pub, pair, text, pqpub):
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec, mldsa
    from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
    if not isinstance(pair, dict) or not isinstance(pair.get('s'), str):
        raise ValueError('нет подписи')
    sig = base64.b64decode(pair['s'])
    if len(sig) != 64:
        raise ValueError('подпись не того размера')
    key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), base64.b64decode(pub))
    try:
        key.verify(encode_dss_signature(int.from_bytes(sig[:32], 'big'), int.from_bytes(sig[32:], 'big')), text.encode('utf-8'), ec.ECDSA(hashes.SHA256()))
    except InvalidSignature:
        raise ValueError('подпись не сходится') from None
    if pqpub:
        if not isinstance(pair.get('q'), str):
            raise ValueError('нет постквантовой подписи')
        try:
            mldsa.MLDSA65PublicKey.from_public_bytes(base64.b64decode(pqpub)).verify(base64.b64decode(pair['q']), text.encode('utf-8'))
        except (InvalidSignature, ValueError):
            raise ValueError('постквантовая подпись не сходится') from None


def check_signature(pub, release_text, pqpub=None):
    """Возвращает разобранный список или бросает ValueError. С pqpub обязательна и постквантовая подпись.
    Как загрузчик: годится пара подписей сверху или в поле n (переходный выпуск), но обе — этими же ключами."""
    rel = json.loads(release_text)
    try:
        _check_pair(pub, rel, rel['m'], pqpub)
    except ValueError:
        if not isinstance(rel.get('n'), dict):
            raise
        _check_pair(pub, rel['n'], rel['m'], pqpub)
    return json.loads(rel['m'])


# ---------- постквантовый ключ выпусков (ML-DSA-65) ----------
def _pq_wrap(ec_key):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    d = ec_key.private_numbers().private_value.to_bytes(32, 'big')
    return HKDF(hashes.SHA256(), 32, None, PQ_WRAP).derive(d)


def pq_pub_raw(pq_key):
    from cryptography.hazmat.primitives import serialization
    return pq_key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)


def pq_pub_b64(pq_key):
    return base64.b64encode(pq_pub_raw(pq_key)).decode()


def load_pq(ec_key, path=PQ_DEFAULT):
    from cryptography.exceptions import InvalidTag
    from cryptography.hazmat.primitives.asymmetric import mldsa
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    try:
        d = json.load(open(path, encoding='utf-8'))
        pub = base64.b64decode(d['pub'])
        if d.get('v') != 1 or d.get('alg') != 'ML-DSA-65':
            raise ValueError
    except (OSError, ValueError, KeyError, TypeError):
        raise SystemExit('файл постквантового ключа выпусков повреждён: %s' % path) from None
    try:
        seed = AESGCM(_pq_wrap(ec_key)).decrypt(base64.b64decode(d['n']), base64.b64decode(d['c']), PQ_AAD + pub)
    except (InvalidTag, ValueError, KeyError):
        raise SystemExit('постквантовый ключ выпусков закрыт другим ключом подписи: %s' % path) from None
    key = mldsa.MLDSA65PrivateKey.from_seed_bytes(seed)
    if pq_pub_raw(key) != pub:
        raise SystemExit('постквантовый ключ выпусков не сходится с записанным открытым: %s' % path)
    return key


def new_pq(ec_key, path=PQ_DEFAULT):
    """Новый ключ ML-DSA-65: случайное зерно, закрытое ключом ECDSA. Пишем рядом, перечитываем, сверяем, потом заменяем."""
    from cryptography.hazmat.primitives.asymmetric import mldsa
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    if os.path.exists(path):
        raise SystemExit('постквантовый ключ уже есть: %s (не перезаписываю)' % path)
    seed, n = os.urandom(32), os.urandom(12)
    key = mldsa.MLDSA65PrivateKey.from_seed_bytes(seed)
    pub = pq_pub_raw(key)
    body = {'v': 1, 'alg': 'ML-DSA-65', 'pub': base64.b64encode(pub).decode(), 'n': base64.b64encode(n).decode(),
            'c': base64.b64encode(AESGCM(_pq_wrap(ec_key)).encrypt(n, seed, PQ_AAD + pub)).decode()}
    os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
    tmp = path + '.new'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(body, f)
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    if pq_pub_raw(load_pq(ec_key, tmp)) != pub:
        os.remove(tmp)
        raise SystemExit('записанный постквантовый ключ не сошёлся, файл не создан')
    os.replace(tmp, path)
    return key


def embedded_pqpub(root):
    m = PQPUB_RE.search(open(os.path.join(root, 'sw.js'), encoding='utf-8').read())
    return m.group(1) if m else ''


def set_pqpub(root, pub):
    path = os.path.join(root, 'sw.js')
    text = open(path, encoding='utf-8', newline='').read()
    new, n = PQPUB_RE.subn("const PQPUB = '%s'" % pub, text, count=1)
    if n != 1:
        raise SystemExit('в sw.js нет места для постквантового ключа (const PQPUB)')
    open(path, 'w', encoding='utf-8', newline='').write(new)


def ensure_pq(root, ec_key, path=None):
    """Постквантовый ключ выпусков. Его ещё нет и в sw.js пусто — создаём и вписываем открытую часть в sw.js."""
    path = path or os.environ.get('RUNA_SIGN_PQ') or PQ_DEFAULT
    if not os.path.isfile(os.path.join(root, 'sw-pq.js')):
        raise SystemExit('нет sw-pq.js: собери библиотеку (RUNA_SKIP_FONTS=1 sh build.sh)')
    emb = embedded_pqpub(root)
    if os.path.exists(path):
        pq = load_pq(ec_key, path)
        if not emb:
            set_pqpub(root, pq_pub_b64(pq))
        elif emb != pq_pub_b64(pq):
            raise SystemExit('в sw.js другой постквантовый ключ, чем в %s' % path)
        return pq
    if emb:
        raise SystemExit('нет файла постквантового ключа выпусков %s: верни его с флешки (без него выпуск не подписать)' % path)
    pq = new_pq(ec_key, path)
    set_pqpub(root, pq_pub_b64(pq))
    print('создан постквантовый ключ выпусков:', path)
    print('СКОПИРУЙ ЭТОТ ФАЙЛ НА ФЛЕШКУ рядом с ключом подписи: без него следующий выпуск не подписать.')
    return pq


def embedded_pub(root):
    m = PUB_RE.search(open(os.path.join(root, 'sw.js'), encoding='utf-8').read())
    if not m or not m.group(1):
        raise SystemExit('в sw.js нет открытого ключа (const PUB)')
    return m.group(1)


def set_pub(root, pub):
    path = os.path.join(root, 'sw.js')
    text = open(path, encoding='utf-8', newline='').read()
    new, n = PUB_RE.subn("const PUB = '%s'" % pub, text, count=1)
    if n != 1:
        raise SystemExit('в sw.js нет места для открытого ключа (const PUB)')
    open(path, 'w', encoding='utf-8', newline='').write(new)


def key_fp(b64):
    h = sha256_hex(base64.b64decode(b64))
    return '-'.join(h[i:i + 4] for i in range(0, 16, 4))


def fingerprint(manifest_text):
    """Короткий отпечаток выпуска: его показывает руна в настройках, он же публикуется в docs/RELEASES.md."""
    h = sha256_hex(manifest_text.encode('utf-8'))
    return '-'.join(h[i:i + 4] for i in range(0, 16, 4))


# ---------- команды ----------
def cmd_keygen(path=KEY_DEFAULT):
    from cryptography.hazmat.primitives import serialization
    if os.path.exists(path):
        raise SystemExit('ключ уже есть: %s (не перезаписываю)' % path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    key = new_key()
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    with open(path, 'wb') as f:
        f.write(pem)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    print('ключ создан:', path)
    print('открытый ключ (вставить в sw.js, const PUB):', pub_b64(key))
    print('СДЕЛАЙ КОПИЮ ФАЙЛА КЛЮЧА на флешку: без него нельзя выпустить обновление.')


def cmd_protect(path=KEY_DEFAULT):
    if key_encrypted(path):
        raise SystemExit('ключ уже закрыт паролем (сменить: unprotect, затем protect)')
    key = load_key(path)
    pw = ask_password('новый пароль ключа подписи (не короче 12 знаков): ', twice=True)
    if len(pw) < 12:
        raise SystemExit('пароль короче 12 знаков, ничего не менял')
    write_key(path, key, pw)
    print('ключ закрыт паролем:', path)
    print('ЗАПОМНИ ПАРОЛЬ: без него ключ не открыть, а без ключа нельзя выпустить обновление без тревоги у всех.')
    print('копию ключа на флешке тоже замени на закрытую (или храни флешку отдельно от компьютера).')


def cmd_unprotect(path=KEY_DEFAULT):
    if not key_encrypted(path):
        raise SystemExit('ключ и так без пароля')
    write_key(path, load_key(path), None)
    print('пароль с ключа снят:', path)


def cmd_rotate(root, key_path=KEY_DEFAULT, next_dir=NEXT_DIR):
    """Новая пара ключей выпусков. Прежние остаются на месте до выкладки переходного выпуска."""
    old = load_key(key_path)
    if pub_b64(old) != embedded_pub(root):
        raise SystemExit('открытый ключ в sw.js не от текущего ключа подписи')
    old_pq = load_pq(old, os.environ.get('RUNA_SIGN_PQ') or os.path.join(os.path.dirname(key_path), 'release-key-pq.json'))
    if pq_pub_b64(old_pq) != embedded_pqpub(root):
        raise SystemExit('постквантовый ключ в sw.js не от текущего ключа')
    nk, npq = os.path.join(next_dir, 'release-key.pem'), os.path.join(next_dir, 'release-key-pq.json')
    if os.path.exists(nk) or os.path.exists(npq):
        raise SystemExit('новые ключи уже есть: %s (не перезаписываю)' % next_dir)
    pw = ask_password('пароль для новых ключей: ', twice=True) if key_encrypted(key_path) else None
    if pw is not None and len(pw) < 12:
        raise SystemExit('пароль короче 12 знаков, ничего не менял')
    os.makedirs(next_dir, exist_ok=True)
    key = new_key()
    write_key(nk, key, pw)
    pq = new_pq(load_key(nk, pw), npq)
    set_pub(root, pub_b64(key))
    set_pqpub(root, pq_pub_b64(pq))
    print('новые ключи:', next_dir)
    print('  ECDSA     %s' % key_fp(pub_b64(key)))
    print('  ML-DSA-65 %s' % key_fp(pq_pub_b64(pq)))
    print('в sw.js вписаны новые открытые ключи. переходный выпуск: RUNA_SIGN_KEY, RUNA_SIGN_PQ — новые, RUNA_SIGN_PREV — папка прежних')
    return key, pq


def cmd_sign(root, key_path=KEY_DEFAULT):
    bad = csp_problems(root)
    if bad:
        raise SystemExit('CSP не в порядке:\n  ' + '\n  '.join(bad))
    key = load_key(key_path)
    if pub_b64(key) != embedded_pub(root):
        raise SystemExit('открытый ключ в sw.js не от этого ключа подписи')
    pq = ensure_pq(root, key)
    text = build_manifest(root)
    rel = make_release(key, text, pq)
    check_signature(embedded_pub(root), rel, embedded_pqpub(root))
    open(os.path.join(root, 'release.json'), 'w', encoding='utf-8', newline='').write(rel)
    man = json.loads(text)
    print('выпуск %d подписан: файлов %d, отпечаток %s' % (man['v'], len(man['files']), fingerprint(text)))
    return man


def cmd_verify(target, pub=None, pqpub=None):
    live = target.startswith('http://') or target.startswith('https://')
    if live:
        import ssl
        base, loose = target.rstrip('/') + '/', []

        def get(rel):
            req = urllib.request.Request(base + rel, headers={'User-Agent': 'runa-verify', 'Cache-Control': 'no-cache'})
            try:
                with urllib.request.urlopen(req, timeout=30, context=loose[0] if loose else None) as r:
                    return r.read()
            except urllib.error.URLError as e:
                # Хранилище сертификатов этого компьютера не приняло цепочку. Если открытый ключ выпусков задан заранее,
                # подлинность всё равно проверяется подписью и хэшами, а не TLS: качаем без проверки сертификата.
                if not isinstance(getattr(e, 'reason', None), ssl.SSLCertVerificationError) or not pub or loose:
                    raise
                print('(сертификат сайта этим компьютером не проверен: %s. подлинность проверяю подписью)' % e.reason.verify_message)
                loose.append(ssl._create_unverified_context())
                with urllib.request.urlopen(req, timeout=30, context=loose[0]) as r:
                    return r.read()
    else:
        def get(rel):
            return open(os.path.join(target, rel), 'rb').read()
    sw = get('sw.js')
    pub = pub or PUB_RE.search(sw.decode('utf-8')).group(1)
    if pqpub is None:
        m = PQPUB_RE.search(sw.decode('utf-8'))
        pqpub = m.group(1) if m else ''
    try:
        swpq = get('sw-pq.js')
    except (OSError, urllib.error.URLError):
        swpq = None
    if pqpub and swpq is None:
        raise SystemExit('нет sw-pq.js, а загрузчик ждёт постквантовую подпись')
    rel_text = get('release.json').decode('utf-8')
    man = check_signature(pub, rel_text, pqpub)
    files = man.get('files') if isinstance(man, dict) else None
    if type(man.get('v')) is not int or man['v'] < 1 or not isinstance(files, dict) or not {'app.html', 'index.html'} <= set(files):
        raise SystemExit('подпись верна, но это не выпуск сайта: приложения его не поставят')
    bad = []
    if loader_hash(sw, swpq) != man['sw']:
        bad.append('sw.js')
    for rel, want in sorted(man['files'].items()):
        try:
            if sha256_hex(get(rel)) != want:
                bad.append(rel)
        except (OSError, ValueError):
            bad.append(rel + ' (нет)')
    if not live:
        extra = [f for f in site_files(target) if f not in man['files']]
        bad += [f + ' (нет в списке)' for f in extra]
    print('выпуск %d, отпечаток %s, файлов %d, открытый ключ %s…%s' % (man['v'], fingerprint(json.loads(rel_text)['m']), len(man['files']), pub[:16], ', подпись двойная (ECDSA + ML-DSA-65)' if pqpub else ''))
    if bad:
        print('НЕ СХОДИТСЯ:', ', '.join(bad[:20]))
        raise SystemExit(1)
    print('подпись верна, все файлы совпадают со списком')
    return man


def main(argv):
    if len(argv) < 2:
        raise SystemExit(__doc__)
    cmd, args = argv[1], argv[2:]
    key = os.environ.get('RUNA_SIGN_KEY', KEY_DEFAULT)
    if cmd == 'keygen':
        cmd_keygen(key)
    elif cmd == 'pub':
        print(pub_b64(load_key(key)))
    elif cmd == 'protect':
        cmd_protect(key)
    elif cmd == 'unprotect':
        cmd_unprotect(key)
    elif cmd == 'csp':
        print('хэшей встроенных скриптов:', len(update_csp(args[0])))
    elif cmd == 'connect':
        add_connect(args[0], args[1])
        print('connect-src дополнен:', args[1])
    elif cmd == 'sign':
        cmd_sign(args[0], key)
    elif cmd == 'rotate':
        cmd_rotate(args[0], key)
    elif cmd == 'verify':
        cmd_verify(args[0], args[1] if len(args) > 1 else None, args[2] if len(args) > 2 else None)
    else:
        raise SystemExit(__doc__)


if __name__ == '__main__':
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    main(sys.argv)
