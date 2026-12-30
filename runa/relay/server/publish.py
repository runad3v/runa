#!/usr/bin/env python3
"""runa: подписать выпуск и выложить его на сервер одной командой (с компьютера автора).

    python runa/relay/server/publish.py                 # проверить, подписать, выложить, сверить живой сайт
    python runa/relay/server/publish.py --dry           # только показать, что изменилось бы
    python runa/relay/server/publish.py --config-ok ОТПЕЧАТОК   # turn-config.json на сервере поменял ты сам

Что делает:
  1. проверяет CSP (хэши встроенных скриптов) и номер выпуска (?v=NN в страницах);
  2. заходит на сервер по SSH через Tor (RUNA_SSH_SOCKS, по умолчанию 127.0.0.1:9050; off — напрямую): ключ ~/.ssh/runa_pochta;
  3. сравнивает файлы сайта с /srv/runa/site и заливает изменённые;
  4. забирает с сервера файлы, которые делает сам сервер (turn-config.json), и собирает полный набор выпуска. Файл с сервера уходит
     под подпись автора, поэтому он обязан совпасть с тем, что уже подписан в живом выпуске; изменился — стоп, пока не подтвердишь;
  5. подписывает набор ключом автора (~/.runa-sign/release-key.pem) — ключ с компьютера не уходит;
  6. снимает бэкап /var/www/runa, кладёт release.json и запускает /srv/runa/deploy-site.sh;
  7. скачивает живой сайт и сверяет каждый файл с подписанным списком.
Ключ сервера запоминается при первом входе (~/.runa-sign/known_hosts): сменился — стоп. Вход идёт через Tor, и без этого выходной
узел мог бы выдать себя за сервер: забрать пароль и подсунуть под подпись свой turn-config.json.
Секреты не печатаются. docker и сеть сервера не трогаются. Нужны пакеты paramiko и cryptography.
"""
import argparse
import base64
import datetime
import hashlib
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import release  # noqa: E402

SITE = os.path.normpath(os.path.join(HERE, '..', '..', 'miniapp'))
REMOTE_ROOT, REMOTE_WWW = '/srv/runa', '/var/www/runa'
REMOTE_SRC = REMOTE_ROOT + '/site'
SERVER_OWNED = {'turn-config.json'}                     # делает сервер (адреса ретранслятора, почты, .onion): берём его версию
EXTRA = ('sw.js', 'sw-pq.js', '_headers')               # не входят в список файлов выпуска, но нужны на сервере
VHOD, JOURNAL = '65.20.114.31', '/usr/local/share/runa/journal.txt'   # журнал выпусков лежит на входе, отдаёт его микс (/r/journal)


def socks_sock(host, port, proxy):
    import socket
    import struct
    ph, _, pp = proxy.rpartition(':')
    s = socket.create_connection((ph, int(pp)), timeout=90)
    s.sendall(b'\x05\x01\x00')
    if s.recv(2) != b'\x05\x00':
        raise SystemExit('SOCKS %s не принял подключение' % proxy)
    s.sendall(b'\x05\x01\x00\x03' + bytes([len(host)]) + host.encode() + struct.pack('>H', port))
    r = s.recv(4)
    if len(r) < 4 or r[1] != 0:
        raise SystemExit('через SOCKS %s не подключиться к %s' % (proxy, host))
    s.recv(({1: 4, 4: 16}[r[3]] if r[3] in (1, 4) else s.recv(1)[0]) + 2)
    return s


def host_keys_file():
    return os.environ.get('RUNA_KNOWN_HOSTS') or os.path.join(os.path.dirname(release.KEY_DEFAULT), 'known_hosts')


def ssh_fp(key):
    return 'SHA256:' + base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode().rstrip('=')


def trust_hosts(c, with_password):
    """Ключ сервера: известный обязан совпасть, новый запоминаем и показываем. Паролем на незнакомый сервер не входим."""
    import paramiko
    path = host_keys_file()
    os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
    if not os.path.exists(path):
        open(path, 'a').close()

    class FirstSeen(paramiko.MissingHostKeyPolicy):
        def missing_host_key(self, client, hostname, key):
            want, fp = os.environ.get('RUNA_SSH_FP'), ssh_fp(key)
            if want and want != fp:
                raise SystemExit('СТОП: ключ сервера %s — %s, а в RUNA_SSH_FP другой' % (hostname, fp))
            if with_password and not want:
                raise SystemExit('СТОП: сервер %s незнаком (%s), а вход по паролю отдал бы ему пароль. Сверь отпечаток в консоли хостера '
                                 '(ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub) и задай его в RUNA_SSH_FP' % (hostname, fp))
            print('новый сервер %s, ключ %s — запомнил. Сверь его в консоли хостера: ssh-keygen -lf /etc/ssh/ssh_host_*_key.pub' % (hostname, fp))
            client.get_host_keys().add(hostname, key.get_name(), key)
            client.save_host_keys(path)

    c.load_host_keys(path)
    c.set_missing_host_key_policy(FirstSeen())


def config_signed(live_release, data, keys):
    """turn-config.json с сервера — тот самый, что уже подписан автором в живом выпуске? keys: [(ECDSA, ML-DSA)] открытые."""
    for pub, pqpub in keys:
        try:
            man = release.check_signature(pub, live_release, pqpub)
        except (SystemExit, Exception):
            continue
        return man.get('files', {}).get('turn-config.json') == hashlib.sha256(data).hexdigest()
    return False


def connect(host, user, key=None):
    import paramiko
    c = paramiko.SSHClient()
    key = key or os.environ.get('RUNA_SSH_KEY') or os.path.join(os.path.expanduser('~'), '.ssh', 'runa_pochta')
    proxy = os.environ.get('RUNA_SSH_SOCKS', '127.0.0.1:9050')
    sock = socks_sock(host, 22, proxy) if proxy != 'off' else None
    auth = {'key_filename': key} if os.path.exists(key) else {'password': os.environ.get('RUNA_SSH_PASS')}
    if not auth.get('key_filename') and not auth.get('password'):
        raise SystemExit('нет ключа %s и не задан пароль в RUNA_SSH_PASS' % key)
    trust_hosts(c, 'password' in auth)
    try:
        c.connect(host, username=user, timeout=90, banner_timeout=90, auth_timeout=90, sock=sock,
                  allow_agent=False, look_for_keys=False, **auth)
    except paramiko.BadHostKeyException as e:
        raise SystemExit('СТОП: у сервера %s другой ключ (%s). Либо его переставили, либо соединение перехвачено. Переставлял сам — удали '
                         'строку про него из %s' % (host, ssh_fp(e.key), host_keys_file()))
    return c


def run(c, cmd, timeout=600):
    _, out, err = c.exec_command(cmd, timeout=timeout)
    o, e = out.read().decode('utf-8', 'replace'), err.read().decode('utf-8', 'replace')
    return out.channel.recv_exit_status(), o, e


def journal_append(line, user):
    """Дописать выпуск в журнал на входе раньше, чем он появится на сайте: иначе загрузчики его не примут."""
    v, h = line.split()
    c = connect(VHOD, user, os.path.join(os.path.expanduser('~'), '.ssh', 'runa_vhod'))
    try:
        _, cur, _ = run(c, 'cat %s 2>/dev/null' % JOURNAL)
        for old in cur.splitlines():
            ov, _, oh = old.strip().partition(' ')
            if ov == v and oh.strip() != h:
                raise SystemExit('в журнале уже есть выпуск %s с другим отпечатком: подними ?v= (журнал только дописывается)' % v)
            if ov == v:
                print('журнал: выпуск %s уже записан' % v)
                return
        body = (cur if not cur or cur.endswith('\n') else cur + '\n') + line + '\n'
        sftp = c.open_sftp()
        with sftp.open('/home/%s/journal.new' % user, 'w') as f:
            f.write(body)
        sftp.close()
        code, out, err = run(c, 'sudo install -D -m 644 /home/{u}/journal.new {j} && rm -f /home/{u}/journal.new && curl -s --max-time 10 http://127.0.0.1:8789/r/journal'.format(u=user, j=JOURNAL))
        if line not in out.splitlines():
            raise SystemExit('журнал на входе не обновился: ' + (err or out)[-200:])
        print('журнал: выпуск %s записан на входе (%d строк)' % (v, len(out.strip().splitlines())))
    finally:
        c.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--host', default='pochta.example')
    ap.add_argument('--user', default='vela')
    ap.add_argument('--url', default='https://lowvisibility.net')
    ap.add_argument('--dry', action='store_true', help='ничего не менять на сервере')
    ap.add_argument('--site', default=SITE)
    ap.add_argument('--config-ok', default='', metavar='ОТПЕЧАТОК', help='подтвердить изменившийся turn-config.json с сервера')
    a = ap.parse_args()

    bad = release.csp_problems(a.site)
    if bad:
        raise SystemExit('CSP не в порядке (python release.py csp ...):\n  ' + '\n  '.join(bad))
    version = release.page_version(a.site)
    key = release.load_key(os.environ.get('RUNA_SIGN_KEY', release.KEY_DEFAULT))
    if release.pub_b64(key) != release.embedded_pub(a.site):
        raise SystemExit('открытый ключ в sw.js не от ключа подписи')
    pq = release.ensure_pq(a.site, key)                    # первый раз: создаст ключ ML-DSA-65 и впишет его в sw.js
    prev = None
    if os.environ.get('RUNA_SIGN_PREV'):                   # переходный выпуск при смене ключей: подписываем и прежними
        d = os.environ['RUNA_SIGN_PREV']
        pk = release.load_key(os.path.join(d, 'release-key.pem'))
        prev = (pk, release.load_pq(pk, os.path.join(d, 'release-key-pq.json')))
        print('переходный выпуск: подпись прежними ключами %s и новыми %s' % (release.key_fp(release.pub_b64(pk)), release.key_fp(release.pub_b64(key))))
    local = {f: open(os.path.join(a.site, f), 'rb').read() for f in release.site_files(a.site) + list(EXTRA) if f not in SERVER_OWNED}
    print('выпуск %d: локально %d файлов' % (version, len(local)))

    c = connect(a.host, a.user)
    try:
        code, out, _ = run(c, "cd %s && { find . -maxdepth 1 -type f; find ./fonts ./icons ./stickers ./js ./shots ./.well-known -type f 2>/dev/null; } "
                              "| grep -v before | xargs -d '\\n' sha256sum 2>/dev/null" % REMOTE_SRC)
        remote = {}
        for line in out.splitlines():
            h, _, name = line.partition('  ')
            remote[name.strip()[2:] if name.strip().startswith('./') else name.strip()] = h.strip()
        changed = sorted(f for f, data in local.items() if remote.get(f) != hashlib.sha256(data).hexdigest())
        print('изменилось файлов: %d%s' % (len(changed), (' — ' + ', '.join(changed[:12]) + ('…' if len(changed) > 12 else '')) if changed else ''))
        code, out, _ = run(c, "python3 -c \"import json;print(json.loads(json.load(open('%s/release.json'))['m'])['v'])\" 2>/dev/null" % REMOTE_WWW)
        live_v = int(out.strip()) if out.strip().isdigit() else 0
        print('на сервере сейчас выпуск: %s' % (live_v or 'без подписи'))
        if live_v and version <= live_v:
            raise SystemExit('номер выпуска %d не больше выложенного %d: подними ?v= в страницах' % (version, live_v))

        stage = tempfile.mkdtemp(prefix='runa-release-')
        try:
            for f, data in local.items():
                os.makedirs(os.path.dirname(os.path.join(stage, f)) or stage, exist_ok=True)
                open(os.path.join(stage, f), 'wb').write(data)
            sftp = c.open_sftp()
            for f in sorted(SERVER_OWNED):
                sftp.get('%s/%s' % (REMOTE_SRC, f), os.path.join(stage, f))
                print('с сервера взят %s (%d байт)' % (f, os.path.getsize(os.path.join(stage, f))))
            cfg = open(os.path.join(stage, 'turn-config.json'), 'rb').read()
            _, live, _ = run(c, 'cat %s/release.json 2>/dev/null' % REMOTE_WWW)
            keys = [(release.pub_b64(key), release.pq_pub_b64(pq))] + ([(release.pub_b64(prev[0]), release.pq_pub_b64(prev[1]))] if prev else [])
            if not config_signed(live, cfg, keys):
                fp = hashlib.sha256(cfg).hexdigest()[:16]
                if a.config_ok != fp:
                    raise SystemExit('СТОП: turn-config.json на сервере не тот, что подписан в живом выпуске. Подпишешь — люди пойдут по этим '
                                     'адресам:\n%s\nЕсли поменял его ты сам, запусти с --config-ok %s' % (cfg.decode('utf-8', 'replace').strip()[:4000], fp))
                print('turn-config.json новый, подтверждён: %s' % fp)
            if release.pub_b64(key) != release.embedded_pub(stage) or release.pq_pub_b64(pq) != release.embedded_pqpub(stage):
                raise SystemExit('открытые ключи в sw.js не от ключей подписи')
            text = release.build_manifest(stage, version)
            rel = release.make_release(prev[0], text, prev[1], (key, pq)) if prev else release.make_release(key, text, pq)
            release.check_signature(release.embedded_pub(stage), rel, release.embedded_pqpub(stage))
            if prev:
                release.check_signature(release.pub_b64(prev[0]), rel, release.pq_pub_b64(prev[1]))
            man = json.loads(text)
            print('подписано: %d файлов, отпечаток %s' % (len(man['files']), release.fingerprint(text)))
            if a.dry:
                print('СУХОЙ ПРОГОН: на сервере ничего не менял')
                return
            if man.get('j'):
                journal_append(release.journal_line(text), a.user)
            else:
                print('ВНИМАНИЕ: в turn-config.json нет адреса микса — выпуск без журнала')
            stamp = datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
            backup = '%s/backups/www-before-r%d-%s' % (REMOTE_ROOT, version, stamp)
            code, out, err = run(c, 'sudo cp -a %s %s && echo ok' % (REMOTE_WWW, backup))
            if 'ok' not in out:
                raise SystemExit('бэкап не снялся: ' + err[:200])
            print('бэкап сайта:', backup)
            for f in changed:
                run(c, 'mkdir -p %s' % os.path.dirname('%s/%s' % (REMOTE_SRC, f)))
                sftp.put(os.path.join(stage, f), '%s/%s' % (REMOTE_SRC, f))
            open(os.path.join(stage, 'release.json'), 'w', encoding='utf-8', newline='').write(rel)
            sftp.put(os.path.join(stage, 'release.json'), REMOTE_SRC + '/release.json')
            d = REMOTE_ROOT + '/deploy-site.sh'
            sftp.put(os.path.join(HERE, 'deploy-site.sh'), d + '.new')
            run(c, "sed -i 's/\\r$//' {d}.new && bash -n {d}.new && {{ cmp -s {d}.new {d} || cp -a {d} {r}/backups/deploy-site.sh.before-r{v}-{s}; }} && mv {d}.new {d}"
                .format(d=d, r=REMOTE_ROOT, v=version, s=stamp))
            sftp.close()
            code, out, err = run(c, 'sudo bash %s/deploy-site.sh 2>&1' % REMOTE_ROOT)
            print('\n'.join('  ' + x for x in out.strip().splitlines()[-22:]))
            if code != 0 or 'ГОТОВО' not in out:
                raise SystemExit('выкладка не прошла (сайт откатился сам, см. вывод выше). бэкап: ' + backup)
        finally:
            shutil.rmtree(stage, ignore_errors=True)
    finally:
        c.close()
    print('--- сверяю живой сайт с подписанным списком')
    release.cmd_verify(a.url, release.embedded_pub(a.site), release.embedded_pqpub(a.site))   # ключи — из своей копии, а не из скачанного
    rel_path = os.path.normpath(os.path.join(HERE, '..', '..', '..', 'docs', 'RELEASES.md'))
    line = '| %d | %s | `%s` | %s |\n' % (version, datetime.date.today().isoformat(), release.fingerprint(text), backup)
    if os.path.exists(rel_path) and ('| %d |' % version) not in open(rel_path, encoding='utf-8').read():
        open(rel_path, 'a', encoding='utf-8', newline='').write(line)
    print('ГОТОВО: выпуск %d выложен и сверен. отпечаток %s' % (version, release.fingerprint(text)))


if __name__ == '__main__':
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    main()
