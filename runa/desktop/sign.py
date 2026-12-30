"""Подпись установщика теми же ключами выпусков (ECDSA P-256 + ML-DSA-65).

python runa/desktop/sign.py dist/runa-setup-0.1.0.exe  ->  рядом runa-setup-0.1.0.exe.sig.json
Пароль ключа — из RUNA_SIGN_PASS. Проверка: python runa/desktop/sign.py --check <exe>.
"""
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'relay', 'server'))
import release  # noqa: E402

MINIAPP = os.path.join(HERE, '..', 'miniapp')


KINDS = {'runa-setup-': 'windows', 'runa-remove': 'remove', 'runa-src': 'source'}


def describe(exe):
    data = open(exe, 'rb').read()
    pkg = json.load(open(os.path.join(HERE, 'package.json'), encoding='utf-8'))
    web = json.loads(json.load(open(os.path.join(HERE, 'app-web', 'release.json'), encoding='utf-8'))['m'])
    name = os.path.basename(exe)
    kind = next(k for p, k in KINDS.items() if name.startswith(p))
    return json.dumps({'kind': kind, 'file': name, 'size': len(data), 'sha256': hashlib.sha256(data).hexdigest(),
                       'version': pkg['version'], 'web': web['v']}, separators=(',', ':'), sort_keys=True)


def sign(exe):
    key = release.load_key(password=os.environ.get('RUNA_SIGN_PASS'))
    pq = release.load_pq(key)
    text = describe(exe)
    out = release.make_release(key, text, pq)
    path = exe + '.sig.json'
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(out)
    return path


def check(exe):
    path = exe + '.sig.json'
    text = open(path, encoding='utf-8').read()
    pub, pqpub = release.embedded_pub(MINIAPP), release.embedded_pqpub(MINIAPP)
    release.check_signature(pub, text, pqpub)
    m = json.loads(json.loads(text)['m'])
    data = open(exe, 'rb').read()
    if m['sha256'] != hashlib.sha256(data).hexdigest() or m['size'] != len(data):
        raise SystemExit('файл не совпадает с подписанным описанием')
    return m


if __name__ == '__main__':
    args = sys.argv[1:]
    if args[:1] == ['--check']:
        m = check(args[1])
        print('подпись верна:', m['file'], m['sha256'])
    else:
        print('подписано:', sign(args[0]))
        print('проверка:', check(args[0])['sha256'])
