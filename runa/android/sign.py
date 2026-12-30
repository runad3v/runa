"""Сборка и подпись руны для Android.

    RUNA_SIGN_PASS=… python runa/android/sign.py            ->  dist/runa-android-<версия>.apk и .sig.json рядом
    python runa/android/sign.py --check dist/runa-android-<версия>.apk

1. APK подписывается ключом ~/.runa-sign/android.p12 (RSA 4096, схемы v2+v3; создаётся при первом запуске под тем же паролем,
   что и ключ выпусков). Android ставит обновление только с тем же ключом — его копия должна лежать на флешке.
2. Описание APK (размер, sha256, версия, выпуск веб-части) подписывается ключами выпусков (ECDSA P-256 + ML-DSA-65),
   как установщик для Windows: подлинность можно проверить и без доверия сайту.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'relay', 'server'))
import release  # noqa: E402

MINIAPP = os.path.join(HERE, '..', 'miniapp')
SDK = os.environ.get('ANDROID_HOME', os.path.expanduser('~/.local/android/sdk'))
JDK = os.environ.get('JAVA_HOME', os.path.expanduser('~/.local/android/jdk17'))
TOOLS = os.path.join(SDK, 'build-tools', '35.0.0')
KS = os.path.expanduser('~/.runa-sign/android.p12')


def version():
    g = open(os.path.join(HERE, 'app', 'build.gradle'), encoding='utf-8').read()
    return re.search(r"versionName '([^']+)'", g).group(1)


def describe(apk):
    data = open(apk, 'rb').read()
    web = json.loads(json.load(open(os.path.join(HERE, 'app', 'src', 'main', 'assets', 'web', 'release.json'), encoding='utf-8'))['m'])
    return json.dumps({'kind': 'android', 'file': os.path.basename(apk), 'size': len(data), 'sha256': hashlib.sha256(data).hexdigest(),
                       'version': version(), 'web': web['v']}, separators=(',', ':'), sort_keys=True)


def keystore(pw):
    if os.path.exists(KS):
        return
    subprocess.run([os.path.join(JDK, 'bin', 'keytool'), '-genkeypair', '-keystore', KS, '-storetype', 'PKCS12', '-alias', 'runa',
                    '-keyalg', 'RSA', '-keysize', '4096', '-validity', '10950', '-dname', 'CN=runa', '-storepass:env', 'RUNA_SIGN_PASS'],
                   check=True, env=dict(os.environ, RUNA_SIGN_PASS=pw))
    print('создан ключ подписи APK:', KS)


def build():
    pw = os.environ.get('RUNA_SIGN_PASS')
    if not pw:
        raise SystemExit('нужен RUNA_SIGN_PASS')
    keystore(pw)
    unsigned = os.path.join(HERE, 'app', 'build', 'outputs', 'apk', 'release', 'app-release-unsigned.apk')
    if not os.path.exists(unsigned):
        raise SystemExit('сначала gradle assembleRelease')
    os.makedirs(os.path.join(HERE, 'dist'), exist_ok=True)
    out = os.path.join(HERE, 'dist', 'runa-android-%s.apk' % version())
    aligned = out + '.aligned'
    subprocess.run([os.path.join(TOOLS, 'zipalign.exe'), '-f', '-p', '4', unsigned, aligned], check=True)
    subprocess.run([os.path.join(TOOLS, 'apksigner.bat'), 'sign', '--ks', KS, '--ks-pass', 'env:RUNA_SIGN_PASS', '--ks-key-alias', 'runa',
                    '--v1-signing-enabled', 'false', '--v2-signing-enabled', 'true', '--v3-signing-enabled', 'true', '--v4-signing-enabled', 'false', '--out', out, aligned],
                   check=True, env=dict(os.environ, JAVA_HOME=JDK))
    os.remove(aligned)
    v = subprocess.run([os.path.join(TOOLS, 'apksigner.bat'), 'verify', '--print-certs', out], capture_output=True, text=True, env=dict(os.environ, JAVA_HOME=JDK))
    if v.returncode != 0:
        raise SystemExit('apksigner verify: ' + v.stderr)
    cert = re.search(r'certificate SHA-256 digest: ([0-9a-f]+)', v.stdout).group(1)
    key = release.load_key(password=pw)
    pq = release.load_pq(key)
    with open(out + '.sig.json', 'w', encoding='utf-8', newline='\n') as f:
        f.write(release.make_release(key, describe(out), pq))
    check(out)
    print('готово:', out)
    print('sha256:', hashlib.sha256(open(out, 'rb').read()).hexdigest())
    print('сертификат APK (sha256):', cert)


def check(apk):
    text = open(apk + '.sig.json', encoding='utf-8').read()
    release.check_signature(release.embedded_pub(MINIAPP), text, release.embedded_pqpub(MINIAPP))
    d = json.loads(json.loads(text)['m'])
    data = open(apk, 'rb').read()
    if d['sha256'] != hashlib.sha256(data).hexdigest() or d['size'] != len(data):
        raise SystemExit('APK не совпадает с подписанным описанием')
    print('подпись верна:', d)


if __name__ == '__main__':
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    if len(sys.argv) > 2 and sys.argv[1] == '--check':
        check(sys.argv[2])
    else:
        build()
