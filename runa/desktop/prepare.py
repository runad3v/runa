#!/usr/bin/env python3
"""Собрать то, что ляжет внутрь приложения: ровно выпуск, подписанный на сервере, и проверенный Tor.

    python prepare.py [--tor <tor-expert-bundle-windows-x86_64-….tar.gz, рядом .asc> --gnupg <каталог gpg с ключом Tor Browser>]

1. Скачивает release.json с сайта, проверяет обе подписи ключами из своего sw.js (не из скачанного).
   Номер обязан быть последним в журнале на втором сервере и не меньше того, что лежал в прошлой сборке: старый выпуск тоже подписан.
2. Каждый файл списка берёт из runa/miniapp, если хэш совпал, иначе скачивает с сайта и сверяет хэш.
3. Кладёт выпуск в app-web/, Tor — в app-tor/ (tor.exe, lyrebird, geoip, pt_config.json).
"""
import argparse
import hashlib
import json
import os
import shutil
import ssl
import subprocess
import sys
import tarfile
import time
import urllib.request

import certifi

HERE = os.path.dirname(os.path.abspath(__file__))
SITE_DIR = os.path.normpath(os.path.join(HERE, '..', 'miniapp'))
sys.path.insert(0, os.path.normpath(os.path.join(HERE, '..', 'relay', 'server')))
import release  # noqa: E402

URL = 'https://lowvisibility.net/'
LOADER = ('sw.js', 'sw-pq.js')
TOR_KEY = 'EF6E286DDA85EA2A4BA7DE684E2C6E8793298290'     # Tor Browser Developers (signing key)
TOR_FILES = os.path.join(HERE, 'tor-files.json')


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


def newest(man, digest, before):
    """Почта могла отдать старый, честно подписанный выпуск с уже закрытыми дырами: сверяем номер с журналом и с прошлой сборкой."""
    if not str(man.get('j', '')).startswith('https://'):
        raise SystemExit('в выпуске нет адреса журнала')
    with urllib.request.urlopen(urllib.request.Request(man['j'], headers={'User-Agent': 'runa-prepare'}), timeout=60, context=ssl.create_default_context(cafile=certifi.where())) as r:
        rows = [x.split() for x in r.read().decode('ascii', 'replace').splitlines()]
    seen = {int(x[0]): x[1] for x in rows if len(x) == 2 and x[0].isdigit()}
    if seen.get(man['v']) != digest:
        raise SystemExit('выпуска %d с этим отпечатком нет в журнале' % man['v'])
    if man['v'] != max(seen):
        raise SystemExit('сайт отдал выпуск %d, а в журнале уже есть %d: в установщик его класть нельзя' % (man['v'], max(seen)))
    if man['v'] < before:
        raise SystemExit('сайт отдал выпуск %d, а в прошлой сборке был %d' % (man['v'], before))


def built(folder):
    try:
        return json.loads(json.load(open(os.path.join(folder, 'release.json'), encoding='utf-8'))['m'])['v']
    except (OSError, ValueError, KeyError):
        return 0


def gpg_ok(gnupg, tgz):
    r = subprocess.run(['gpg', '--homedir', os.path.relpath(gnupg, os.path.dirname(tgz)).replace(os.sep, '/'), '--status-fd', '1', '--verify', os.path.basename(tgz) + '.asc', os.path.basename(tgz)],
                       cwd=os.path.dirname(tgz), capture_output=True, text=True)
    return r.returncode == 0 and any(x.startswith('[GNUPG:] VALIDSIG ') and TOR_KEY in x for x in r.stdout.splitlines())


def hashes(folder):
    return {os.path.relpath(os.path.join(d, f), folder).replace(os.sep, '/'): hashlib.sha256(open(os.path.join(d, f), 'rb').read()).hexdigest() for d, _, fs in os.walk(folder) for f in fs}


def tor_known(name, folder, save=False):
    """Хэши файлов Tor записываются, когда сошлась подпись Tor Project, и сверяются при каждой следующей сборке."""
    try:
        known = json.load(open(TOR_FILES, encoding='utf-8'))
    except OSError:
        known = {}
    if save:
        known[name] = hashes(folder)
        open(TOR_FILES, 'w', encoding='utf-8', newline='\n').write(json.dumps(known, indent=1, sort_keys=True) + '\n')
    elif not known.get(name) or known[name] != hashes(folder):
        raise SystemExit('%s: файлы Tor не те, что были проверены по подписи' % name)


def tor(tgz, gnupg, out):
    tgz = os.path.abspath(tgz)
    if not gpg_ok(os.path.abspath(gnupg), tgz):
        raise SystemExit('подпись Tor Project не сошлась: ' + tgz)
    want = {'tor/tor.exe': 'tor.exe', 'tor/pluggable_transports/lyrebird.exe': 'pt/lyrebird.exe', 'tor/pluggable_transports/pt_config.json': 'pt/pt_config.json',
            'data/geoip': 'data/geoip', 'data/geoip6': 'data/geoip6'}
    shutil.rmtree(out, ignore_errors=True)
    with tarfile.open(tgz) as t:
        want.update({m.name: 'LICENSE-' + os.path.basename(m.name) for m in t.getmembers() if m.isfile() and m.name.startswith('docs/')})
        for name, dst in want.items():
            dst = os.path.join(out, *dst.split('/'))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            open(dst, 'wb').write(t.extractfile(name).read())
    tor_known('windows', out, save=True)
    print('подпись Tor Project верна:', os.path.basename(tgz))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--tor', default='')
    ap.add_argument('--gnupg', default='')
    a = ap.parse_args()
    rel_text = get('release.json').decode('utf-8')
    man = release.check_signature(release.embedded_pub(SITE_DIR), rel_text, release.embedded_pqpub(SITE_DIR))
    print('выпуск %d на сайте, подпись верна, отпечаток %s' % (man['v'], release.fingerprint(json.loads(rel_text)['m'])))
    out = os.path.join(HERE, 'app-web')
    newest(man, release.sha256_hex(json.loads(rel_text)['m'].encode()), built(out))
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
        tor(a.tor, a.gnupg, tor_out)
    if not os.path.isfile(os.path.join(tor_out, 'tor.exe')):
        raise SystemExit('нет app-tor/tor.exe: укажи --tor и --gnupg')
    tor_known('windows', tor_out)
    print('app-tor: tor.exe %s' % hashlib.sha256(open(os.path.join(tor_out, 'tor.exe'), 'rb').read()).hexdigest()[:16])


if __name__ == '__main__':
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    main()
