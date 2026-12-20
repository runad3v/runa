#!/usr/bin/env python3
"""Ключ подписи выпусков под паролем: protect / unprotect и подпись закрытым ключом. Настоящий ключ автора не трогается."""
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import release  # noqa: E402

fails = 0


def ok(name, cond, extra=''):
    global fails
    print(('  ok   ' if cond else '  FAIL ') + name + ((' — ' + extra) if extra else ''))
    if not cond:
        fails += 1


def run(args, password=None):
    env = dict(os.environ, RUNA_SIGN_KEY=KEY, PYTHONIOENCODING='utf-8')
    env.pop('RUNA_SIGN_PASS', None)
    if password is not None:
        env['RUNA_SIGN_PASS'] = password
    r = subprocess.run([sys.executable, os.path.join(HERE, 'release.py')] + args, env=env, capture_output=True, text=True, encoding='utf-8', stdin=subprocess.DEVNULL)
    return r.returncode, r.stdout + r.stderr


tmp = tempfile.mkdtemp(prefix='runa-key-')
KEY = os.path.join(tmp, 'k', 'release-key.pem')
try:
    print('=== ключ подписи под паролем ===')
    code, out = run(['keygen'])
    ok('ключ создан', code == 0 and os.path.exists(KEY))
    pub = release.pub_b64(release.load_key(KEY))
    plain = open(KEY, 'rb').read()
    ok('новый ключ лежит без пароля', not release.key_encrypted(KEY))

    code, out = run(['protect'], 'короткий')
    ok('короткий пароль не принят, файл не тронут', code != 0 and open(KEY, 'rb').read() == plain, out.strip()[:60])
    code, out = run(['protect'], 'длинный пароль ключа')
    ok('protect закрыл ключ паролем', code == 0 and release.key_encrypted(KEY), out.strip()[:60])
    ok('закрытого ключа в файле в открытом виде нет', plain not in open(KEY, 'rb').read() and b'ENCRYPTED' in open(KEY, 'rb').read())
    ok('временного файла рядом не осталось', os.listdir(os.path.dirname(KEY)) == ['release-key.pem'])
    code, out = run(['pub'], 'длинный пароль ключа')
    ok('с верным паролем открытый ключ тот же', code == 0 and out.strip() == pub)
    code, out = run(['pub'], 'не тот пароль')
    ok('с неверным паролем ключ не открывается', code != 0 and 'не подошёл' in out, out.strip()[:60])
    ok('пароль в выводе не печатается', 'длинный пароль ключа' not in out)
    code, out = run(['protect'], 'длинный пароль ключа')
    ok('повторный protect ничего не делает', code != 0 and 'уже закрыт' in out)

    key = release.load_key(KEY, 'длинный пароль ключа')
    rel = release.make_release(key, '{"v":1}')
    ok('подпись закрытым ключом сходится с прежним открытым', release.check_signature(pub, rel) == {'v': 1})

    code, out = run(['unprotect'], 'не тот пароль')
    ok('unprotect с неверным паролем ничего не меняет', code != 0 and release.key_encrypted(KEY))
    code, out = run(['unprotect'], 'длинный пароль ключа')
    ok('unprotect снял пароль', code == 0 and not release.key_encrypted(KEY))
    ok('ключ после снятия тот же', release.pub_b64(release.load_key(KEY)) == pub)

    print('=== постквантовый ключ выпусков (ML-DSA-65) ===')
    import base64, json, shutil
    ec_key = release.load_key(KEY)
    site = os.path.join(tmp, 'site'); os.makedirs(site)
    src = os.path.join(HERE, '..', '..', 'miniapp')
    for f in ('sw.js', 'sw-pq.js'):
        shutil.copy(os.path.join(src, f), site)
    release.set_pqpub(site, '')
    PQ = os.path.join(tmp, 'k', 'release-key-pq.json')
    pq = release.ensure_pq(site, ec_key, PQ)
    ok('первая подпись создаёт ключ ML-DSA-65 и вписывает его в sw.js', os.path.exists(PQ) and release.embedded_pqpub(site) == release.pq_pub_b64(pq) and len(base64.b64decode(release.embedded_pqpub(site))) == 1952)
    ok('в файле ключа нет зерна в открытом виде', 'seed' not in open(PQ, encoding='utf-8').read() and set(json.load(open(PQ, encoding='utf-8'))) == {'v', 'alg', 'pub', 'n', 'c'})
    ok('второй раз берётся тот же ключ', release.pq_pub_b64(release.ensure_pq(site, ec_key, PQ)) == release.pq_pub_b64(pq))
    other = release.new_key()
    try:
        release.load_pq(other, PQ); wrong = False
    except SystemExit:
        wrong = True
    ok('чужим ключом ECDSA постквантовый не открыть', wrong)
    try:
        release.ensure_pq(site, ec_key, os.path.join(tmp, 'нет.json')); lost = False
    except SystemExit as e:
        lost = 'флешки' in str(e)
    ok('файла нет, а в sw.js ключ уже вписан — подпись не идёт, просит вернуть файл', lost)
    text = '{"v":2}'
    rel = release.make_release(ec_key, text, pq)
    pqpub = release.embedded_pqpub(site)
    ok('двойная подпись проходит', release.check_signature(pub, rel, pqpub) == {'v': 2})
    for name, bad_rel in (('без второй подписи', release.make_release(ec_key, text)),
                          ('вторая подпись от другого ключа', json.dumps(dict(json.loads(rel), q=json.loads(release.make_release(ec_key, text, __import__('cryptography.hazmat.primitives.asymmetric.mldsa', fromlist=['x']).MLDSA65PrivateKey.generate()))['q']))),
                          ('вторая подпись под другим текстом', json.dumps(dict(json.loads(rel), m='{"v":3}')))):
        try:
            release.check_signature(pub, bad_rel, pqpub); bad = False
        except ValueError:
            bad = True
        ok('не проходит: ' + name, bad)
    sw, swpq = open(os.path.join(site, 'sw.js'), 'rb').read(), open(os.path.join(site, 'sw-pq.js'), 'rb').read()
    ok('отпечаток загрузчика меняется и от sw-pq.js', release.loader_hash(sw, swpq) != release.loader_hash(sw, swpq + b' ') and release.loader_hash(sw, None) == release.sha256_hex(sw))

    print('=== журнал выпусков: адрес в подписанном списке ===')
    site3 = os.path.join(tmp, 'site3'); os.makedirs(site3)
    for f in ('sw.js', 'sw-pq.js', 'index.html', 'app.html', 'session.html', '_headers'):
        shutil.copy(os.path.join(src, f), site3)
    open(os.path.join(site3, 'turn-config.json'), 'w').write(json.dumps({'mix': {'url': 'https://api.example/r'}}))
    m3 = json.loads(release.build_manifest(site3, 77))
    ok('адрес журнала берётся из адреса микса в turn-config.json', m3.get('j') == 'https://api.example/r/journal')
    open(os.path.join(site3, 'turn-config.json'), 'w').write(json.dumps({'mix': {'url': 'http://api.example/r'}}))
    ok('журнал только по https', 'j' not in json.loads(release.build_manifest(site3, 77)))
    ok('можно задать явно или выключить', json.loads(release.build_manifest(site3, 77, journal='https://x/j'))['j'] == 'https://x/j' and 'j' not in json.loads(release.build_manifest(site3, 77, journal='')))
    t3 = release.build_manifest(site3, 77, journal='https://x/j')
    ok('строка журнала: номер и полный sha256 списка', release.journal_line(t3) == '77 ' + release.sha256_hex(t3.encode()))

    print('=== смена ключей выпусков (rotate и переходный выпуск) ===')
    from cryptography.hazmat.primitives.asymmetric import mldsa
    PW = 'пароль-для-теста-ротации'
    R = os.path.join(tmp, 'r'); os.makedirs(R)
    old = release.new_key(); release.write_key(os.path.join(R, 'release-key.pem'), old, PW)
    old_pq = release.new_pq(old, os.path.join(R, 'release-key-pq.json'))
    site2 = os.path.join(tmp, 'site2'); os.makedirs(site2)
    for f in ('sw.js', 'sw-pq.js'):
        shutil.copy(os.path.join(src, f), site2)
    release.set_pub(site2, release.pub_b64(old)); release.set_pqpub(site2, release.pq_pub_b64(old_pq))
    NEXT = os.path.join(R, 'next')
    os.environ['RUNA_SIGN_PASS'] = PW
    try:
        new, new_pq = release.cmd_rotate(site2, os.path.join(R, 'release-key.pem'), NEXT)
        try:
            release.cmd_rotate(site2, os.path.join(R, 'release-key.pem'), NEXT); again = False
        except SystemExit:
            again = True
    finally:
        os.environ.pop('RUNA_SIGN_PASS', None)
    ok('rotate: новые ключи в next, в sw.js их открытые части', release.embedded_pub(site2) == release.pub_b64(new) and release.embedded_pqpub(site2) == release.pq_pub_b64(new_pq) and release.pub_b64(new) != release.pub_b64(old))
    ok('новый ключ закрыт тем же паролем, ML-DSA — новым ключом', release.key_encrypted(os.path.join(NEXT, 'release-key.pem')) and release.pq_pub_b64(release.load_pq(release.load_key(os.path.join(NEXT, 'release-key.pem'), PW), os.path.join(NEXT, 'release-key-pq.json'))) == release.pq_pub_b64(new_pq))
    ok('прежние ключи не тронуты', release.pub_b64(release.load_key(os.path.join(R, 'release-key.pem'), PW)) == release.pub_b64(old))
    ok('второй rotate не перезаписывает новые ключи', again)
    op, opq, np_, npq = release.pub_b64(old), release.pq_pub_b64(old_pq), release.pub_b64(new), release.pq_pub_b64(new_pq)
    text = '{"v":34}'
    tr = release.make_release(old, text, old_pq, (new, new_pq))
    ok('переходный выпуск принимает прежний загрузчик', release.check_signature(op, tr, opq) == {'v': 34})
    ok('и новый загрузчик', release.check_signature(np_, tr, npq) == {'v': 34})

    def rejects(pub, rel, pq):
        try:
            release.check_signature(pub, rel, pq); return False
        except ValueError:
            return True
    ok('выпуск только новыми ключами прежний загрузчик не примет', rejects(op, release.make_release(new, text, new_pq), opq))
    ok('выпуск только прежними ключами новый загрузчик не примет (утёкший ключ бесполезен)', rejects(np_, release.make_release(old, text, old_pq), npq))
    stranger = release.new_key(); spq = mldsa.MLDSA65PrivateKey.generate()
    forged = json.dumps(dict(json.loads(release.make_release(old, text, old_pq)), n=json.loads(release.make_release(stranger, text, spq))))
    ok('поле n с чужими подписями новый загрузчик не примет', rejects(np_, forged, npq))
    half = json.dumps(dict(json.loads(tr), n={'s': json.loads(tr)['n']['s'], 'q': json.loads(release.make_release(old, text, old_pq))['q']}))
    ok('в поле n своя ECDSA, но ML-DSA прежняя — не примет', rejects(np_, half, npq))
finally:
    import shutil
    shutil.rmtree(tmp, ignore_errors=True)

print()
print('ЕСТЬ ПРОБЛЕМЫ ✗ (%d)' % fails if fails else 'ВСЁ ВЕРНО ✓')
sys.exit(1 if fails else 0)
