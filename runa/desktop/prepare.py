#!/usr/bin/env python3
"""Собрать то, что ляжет внутрь приложения: ровно выпуск, подписанный на сервере, и проверенный Tor.

    python prepare.py [--tor <папка распакованного tor-expert-bundle>]

1. Скачивает release.json с сайта, проверяет обе подписи ключами из своего sw.js (не из скачанного).
2. Каждый файл списка берёт из runa/miniapp, если хэш совпал, иначе скачивает с сайта и сверяет хэш.
3. Кладёт выпуск в app-web/, Tor — в app-tor/ (tor.exe, lyrebird, geoip, pt_config.json).
"""
import argparse
import hashlib
import json
import os
import shutil
import ssl
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
SITE_DIR = os.path.normpath(os.path.join(HERE, '..', 'miniapp'))
sys.path.insert(0, os.path.normpath(os.path.join(HERE, '..', 'relay', 'server')))
import release  # noqa: E402

URL = 'https://lowvisibility.net/'
LOADER = ('sw.js', 'sw-pq.js')


def get(path, tries=6):
    ctx = ssl._create_unverified_context()          # подлинность проверяется подписью и хэшами, а не TLS этого компьютера
    for i in range(tries):
        try:
            req = urllib.request.Request(URL + path, headers={'User-Agent': 'runa-prepare', 'Cache-Control': 'no-cache'})
            with urllib.request.urlopen(req, timeout=60, context=ctx) as r:
                return r.read()
        except OSError as e:
            if i == tries - 1:
                raise SystemExit('не скачать %s: %s' % (path, e))
            time.sleep(3 + i * 3)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--tor', default=os.environ.get('RUNA_TOR_BUNDLE', ''))
    a = ap.parse_args()
    rel_text = get('release.json').decode('utf-8')
    man = release.check_signature(release.embedded_pub(SITE_DIR), rel_text, release.embedded_pqpub(SITE_DIR))
    print('выпуск %d на сайте, подпись верна, отпечаток %s' % (man['v'], release.fingerprint(json.loads(rel_text)['m'])))
    out = os.path.join(HERE, 'app-web')
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)
    fetched = 0
    for rel, want in sorted(man['files'].items()):
        src = os.path.join(SITE_DIR, rel)
        data = open(src, 'rb').read() if os.path.isfile(src) else b''
        if release.sha256_hex(data) != want:
            data = get(rel)
            fetched += 1
            if release.sha256_hex(data) != want:
                raise SystemExit('%s не сходится с подписанным списком' % rel)
        dst = os.path.join(out, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        open(dst, 'wb').write(data)
    loader = {f: open(os.path.join(SITE_DIR, f), 'rb').read() for f in LOADER}
    if release.loader_hash(loader['sw.js'], loader['sw-pq.js']) != man['sw']:
        raise SystemExit('свой sw.js/sw-pq.js не тот, что объявлен в выпуске')
    for f, data in loader.items():
        open(os.path.join(out, f), 'wb').write(data)
    open(os.path.join(out, 'release.json'), 'w', encoding='utf-8', newline='').write(rel_text)
    print('app-web: %d файлов (%d скачано с сайта)' % (len(man['files']), fetched))

    tor_out = os.path.join(HERE, 'app-tor')
    if a.tor:
        shutil.rmtree(tor_out, ignore_errors=True)
        os.makedirs(os.path.join(tor_out, 'pt'))
        os.makedirs(os.path.join(tor_out, 'data'))
        shutil.copy(os.path.join(a.tor, 'tor', 'tor.exe'), tor_out)
        for f in ('lyrebird.exe', 'pt_config.json'):
            shutil.copy(os.path.join(a.tor, 'tor', 'pluggable_transports', f), os.path.join(tor_out, 'pt'))
        for f in ('geoip', 'geoip6'):
            shutil.copy(os.path.join(a.tor, 'data', f), os.path.join(tor_out, 'data'))
        for d in os.listdir(os.path.join(a.tor, 'docs')):
            shutil.copy(os.path.join(a.tor, 'docs', d), os.path.join(tor_out, 'LICENSE-' + d))
    if not os.path.isfile(os.path.join(tor_out, 'tor.exe')):
        raise SystemExit('нет app-tor/tor.exe: укажи --tor <распакованный tor-expert-bundle>')
    print('app-tor: tor.exe %s' % hashlib.sha256(open(os.path.join(tor_out, 'tor.exe'), 'rb').read()).hexdigest()[:16])


if __name__ == '__main__':
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    main()
