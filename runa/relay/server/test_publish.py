#!/usr/bin/env python3
"""Выкладка с компьютера автора: ключ сервера запоминается, подменённый turn-config.json под подпись не попадает.

Настоящие серверы и ключи не трогаются: SSH-сервер поднимается здесь же, на 127.0.0.1. Нужен paramiko.
"""
import contextlib
import hashlib
import io
import json
import os
import socket
import sys
import tempfile
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import paramiko  # noqa: E402
import publish  # noqa: E402
import release  # noqa: E402

fails, PASSWORDS = 0, []


def ok(name, cond, extra=''):
    global fails
    print(('  ok   ' if cond else '  FAIL ') + name + ((' — ' + extra) if extra else ''))
    if not cond:
        fails += 1


class Srv(paramiko.ServerInterface):
    def get_allowed_auths(self, username):
        return 'password,publickey'

    def check_auth_password(self, username, password):
        PASSWORDS.append(password)
        return paramiko.AUTH_SUCCESSFUL

    def check_auth_publickey(self, username, key):
        return paramiko.AUTH_SUCCESSFUL


def serve(host_key):
    """Одно соединение с «сервером», у которого такой ключ. Возвращает порт."""
    ls = socket.create_server(('127.0.0.1', 0))

    def work():
        s, _ = ls.accept()
        t = paramiko.Transport(s)
        t.add_server_key(host_key)
        with contextlib.suppress(Exception):
            t.start_server(server=Srv())
            t.join(5)
        t.close()
        ls.close()
    threading.Thread(target=work, daemon=True).start()
    return ls.getsockname()[1]


def attempt(host_key, key_file=None):
    """Вход через publish.connect. Ответ: '' — вошли, иначе текст отказа."""
    port = serve(host_key)
    publish.socks_sock = lambda host, p, proxy: socket.create_connection(('127.0.0.1', port), timeout=10)
    os.environ['RUNA_SSH_SOCKS'] = '127.0.0.1:1'
    with contextlib.redirect_stdout(io.StringIO()):
        try:
            publish.connect('pochta.test', 'vela', key_file or os.path.join(tmp, 'нет такого ключа')).close()
            return ''
        except SystemExit as e:
            return str(e)


tmp = tempfile.mkdtemp(prefix='runa-publish-')
os.environ['RUNA_KNOWN_HOSTS'] = os.path.join(tmp, 'known_hosts')
os.environ.pop('RUNA_SSH_FP', None)
true_key, evil_key = paramiko.ECDSAKey.generate(), paramiko.ECDSAKey.generate()
client = os.path.join(tmp, 'id')
paramiko.ECDSAKey.generate().write_private_key_file(client)

print('=== ключ сервера ===')
os.environ['RUNA_SSH_PASS'] = 'пароль автора'
why = attempt(true_key)
ok('незнакомому серверу пароль не отдаём', 'незнаком' in why and not PASSWORDS, why[:60])
os.environ['RUNA_SSH_FP'] = publish.ssh_fp(evil_key)
ok('отпечаток не тот, что задан, — стоп', 'RUNA_SSH_FP' in attempt(true_key) and not PASSWORDS)
os.environ['RUNA_SSH_FP'] = publish.ssh_fp(true_key)
ok('отпечаток сверен — входим и запоминаем', attempt(true_key) == '' and PASSWORDS == ['пароль автора'] and 'pochta.test' in open(os.environ['RUNA_KNOWN_HOSTS']).read())
del os.environ['RUNA_SSH_FP'], os.environ['RUNA_SSH_PASS']
PASSWORDS.clear()
ok('второй раз — без вопросов', attempt(true_key, client) == '')
why = attempt(evil_key, client)
ok('у сервера сменился ключ (или нас перехватили) — стоп', 'другой ключ' in why, why[:60])
os.environ['RUNA_SSH_PASS'] = 'пароль автора'
ok('и пароля перехватчик не увидел', 'другой ключ' in attempt(evil_key) and not PASSWORDS)
os.remove(os.environ['RUNA_KNOWN_HOSTS'])
ok('первый вход по ключу: запоминаем', attempt(true_key, client) == '' and 'другой ключ' in attempt(evil_key, client))

print('=== turn-config.json с сервера ===')
key, pq = release.new_key(), release.new_pq(release.new_key(), os.path.join(tmp, 'pq.json'))
pair = (release.pub_b64(key), release.pq_pub_b64(pq))
good, evil = b'{"mailbox":"https://api.example/q"}', b'{"mailbox":"https://evil.example/q"}'
live = release.make_release(key, json.dumps({'v': 71, 'files': {'turn-config.json': hashlib.sha256(good).hexdigest()}}), pq)
ok('тот же, что в живом подписанном выпуске, — проходит', publish.config_signed(live, good, [pair]))
ok('изменённый на сервере — нет', not publish.config_signed(live, evil, [pair]))
forged = json.loads(live)
forged['m'] = forged['m'].replace(hashlib.sha256(good).hexdigest(), hashlib.sha256(evil).hexdigest())
ok('поправленный вместе со списком — нет: подпись не сходится', not publish.config_signed(json.dumps(forged), evil, [pair]))
other = release.new_key()
ok('список, подписанный чужим ключом, — нет', not publish.config_signed(release.make_release(other, json.loads(live)['m'], pq), good, [pair]))
ok('смена ключей: живой выпуск подписан прежними — проходит', publish.config_signed(live, good, [(release.pub_b64(other), pair[1]), pair]))
ok('выпуска на сервере нет — спросим человека', not publish.config_signed('', good, [pair]))

print('\nВСЁ ЗЕЛЁНОЕ' if not fails else '\nКРАСНЫХ: %d' % fails)
sys.exit(1 if fails else 0)
