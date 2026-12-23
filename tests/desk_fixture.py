#!/usr/bin/env python3
"""Стенд для runa/desktop/test_desktop.js без настоящего ключа и без сети: python tests/desk_fixture.py <папка>
Кладёт туда app-web/ (выпуск из runa/miniapp, подписанный тестовым ключом) и app-tor/pt/pt_config.json."""
import json
import os
import shutil
import sys

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, os.path.join(ROOT, 'runa', 'relay', 'server'))
import release  # noqa: E402


def main(out):
    from cryptography.hazmat.primitives.asymmetric import mldsa
    src, web = os.path.join(ROOT, 'runa', 'miniapp'), os.path.join(out, 'app-web')
    shutil.rmtree(web, ignore_errors=True)
    for rel in release.site_files(src) + ['sw.js', 'sw-pq.js', '_headers']:
        dst = os.path.join(web, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy(os.path.join(src, rel), dst)
    key, pq = release.new_key(), mldsa.MLDSA65PrivateKey.generate()
    release.set_pub(web, release.pub_b64(key))
    release.set_pqpub(web, release.pq_pub_b64(pq))
    text = release.build_manifest(web, journal='https://api.lowvisibility.net/r/journal')
    open(os.path.join(web, 'release.json'), 'w', encoding='utf-8', newline='').write(release.make_release(key, text, pq))
    os.remove(os.path.join(web, '_headers'))
    pt = os.path.join(out, 'app-tor', 'pt')
    os.makedirs(pt, exist_ok=True)
    json.dump({'bridges': {m: ['%s 192.0.2.3:80 FP' % t] for m, t in (('snowflake', 'snowflake'), ('obfs4', 'obfs4'), ('meek', 'meek_lite'))}}, open(os.path.join(pt, 'pt_config.json'), 'w'))


if __name__ == '__main__':
    main(sys.argv[1])
