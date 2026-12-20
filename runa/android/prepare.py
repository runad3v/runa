#!/usr/bin/env python3
"""Собрать то, что ляжет внутрь руны для Android.

    python prepare.py --tor <папка с tor-expert-bundle-android-*.tar.gz и .asc> --gnupg <каталог gpg с ключом Tor Browser>
    python prepare.py --web-only        только новый выпуск, Tor уже в jniLibs

1. Выпуск — как у руны для Windows: release.json с сайта, обе подписи ключами из своего sw.js, файлы сверяются с хэшами.
2. Tor — официальные сборки Tor Project для Android: подпись .asc проверяется gpg (ключ Tor Browser Developers
   EF6E286DDA85EA2A4BA7DE684E2C6E8793298290), затем tor и lyrebird ложатся в jniLibs (на Android запускать можно только
   файлы из каталога библиотек приложения), geoip и pt_config.json — в assets/tor.
"""
import argparse
import os
import shutil
import subprocess
import sys
import tarfile

HERE = os.path.dirname(os.path.abspath(__file__))
DESK = os.path.normpath(os.path.join(HERE, '..', 'desktop'))
sys.path.insert(0, DESK)
sys.path.insert(0, os.path.normpath(os.path.join(HERE, '..', 'relay', 'server')))
import prepare as desk  # noqa: E402
import release  # noqa: E402

MAIN = os.path.join(HERE, 'app', 'src', 'main')
ABIS = {'aarch64': 'arm64-v8a', 'armv7': 'armeabi-v7a', 'x86_64': 'x86_64'}
TOR_KEY = 'EF6E286DDA85EA2A4BA7DE684E2C6E8793298290'


def web():
    import json
    rel_text = desk.get('release.json').decode('utf-8')
    man = release.check_signature(release.embedded_pub(desk.SITE_DIR), rel_text, release.embedded_pqpub(desk.SITE_DIR))
    out = os.path.join(MAIN, 'assets', 'web')
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)
    for rel, want in sorted(man['files'].items()):
        src = os.path.join(desk.SITE_DIR, rel)
        data = open(src, 'rb').read() if os.path.isfile(src) else b''
        if release.sha256_hex(data) != want:
            data = desk.get(rel)
            if release.sha256_hex(data) != want:
                raise SystemExit('%s не сходится с подписанным списком' % rel)
        dst = os.path.join(out, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        open(dst, 'wb').write(data)
    loader = {f: open(os.path.join(desk.SITE_DIR, f), 'rb').read() for f in desk.LOADER}
    if release.loader_hash(loader['sw.js'], loader['sw-pq.js']) != man['sw']:
        raise SystemExit('свой sw.js/sw-pq.js не тот, что объявлен в выпуске')
    for f, data in loader.items():
        open(os.path.join(out, f), 'wb').write(data)
    open(os.path.join(out, 'release.json'), 'w', encoding='utf-8', newline='').write(rel_text)
    print('выпуск %d, отпечаток %s: %d файлов' % (man['v'], release.fingerprint(json.loads(rel_text)['m']), len(man['files'])))


def gpg_ok(gnupg, tgz):
    r = subprocess.run(['gpg', '--homedir', os.path.relpath(gnupg, os.path.dirname(tgz)).replace(os.sep, '/'), '--status-fd', '1', '--verify', os.path.basename(tgz) + '.asc', os.path.basename(tgz)],
                       cwd=os.path.dirname(tgz), capture_output=True, text=True)
    return r.returncode == 0 and ('VALIDSIG' in r.stdout and TOR_KEY in r.stdout)


def tor(src, gnupg):
    libs = os.path.join(MAIN, 'jniLibs')
    shutil.rmtree(libs, ignore_errors=True)
    assets = os.path.join(MAIN, 'assets', 'tor')
    shutil.rmtree(assets, ignore_errors=True)
    os.makedirs(assets)
    for arch, abi in ABIS.items():
        tgz = next((os.path.join(src, f) for f in sorted(os.listdir(src)) if f.startswith('tor-expert-bundle-android-%s-' % arch) and f.endswith('.tar.gz')), None)
        if not tgz:
            raise SystemExit('нет сборки Tor для ' + arch)
        if not gpg_ok(gnupg, tgz):
            raise SystemExit('подпись Tor Project не сошлась: ' + tgz)
        os.makedirs(os.path.join(libs, abi))
        with tarfile.open(tgz) as t:
            for name, dst in (('tor/libTor.so', os.path.join(libs, abi, 'libtor.so')),
                              ('tor/pluggable_transports/lyrebird', os.path.join(libs, abi, 'liblyrebird.so'))):
                open(dst, 'wb').write(t.extractfile(name).read())
            if arch == 'aarch64':
                for name, dst in (('data/geoip', 'geoip'), ('data/geoip6', 'geoip6'), ('tor/pluggable_transports/pt_config.json', 'pt_config.json')):
                    open(os.path.join(assets, dst), 'wb').write(t.extractfile(name).read())
                lic = [m for m in t.getmembers() if m.name.startswith('docs/') and m.isfile()]
                with open(os.path.join(assets, 'LICENSES.txt'), 'wb') as out:
                    for m in lic:
                        out.write(('==== %s ====\n' % m.name[5:]).encode())
                        out.write(t.extractfile(m).read() + b'\n')
        print('tor %s: подпись Tor Project верна, %s' % (arch, os.path.basename(tgz)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--tor')
    ap.add_argument('--gnupg')
    ap.add_argument('--web-only', action='store_true', help='обновить только выпуск, Tor в jniLibs оставить')
    a = ap.parse_args()
    web()
    if a.web_only:
        if not os.path.isfile(os.path.join(MAIN, 'jniLibs', 'arm64-v8a', 'libtor.so')):
            raise SystemExit('нет Tor в jniLibs: запусти с --tor и --gnupg')
        return
    if not (a.tor and a.gnupg):
        raise SystemExit('нужны --tor и --gnupg (или --web-only)')
    tor(a.tor, a.gnupg)


if __name__ == '__main__':
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    main()
