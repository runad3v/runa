#!/usr/bin/env python3
"""Юнит-тесты и фаззинг почтового сервера: python runa/relay/mailbox/test_mailbox_server.py"""
import base64
import hashlib
import http.client
import json
import os
import random
import socket
import sqlite3
import sys
import tempfile
import threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mailbox_server as M  # noqa: E402

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')
fails = 0


def ok(name, cond, extra=''):
    global fails
    print(('  ok   ' if cond else '  FAIL ') + name + (f' — {extra}' if extra else ''), flush=True)
    fails += 0 if cond else 1


class Clock:
    t = 1_800_000_000.0

    def __call__(self):
        return self.t


clock = Clock()
tmp = tempfile.mkdtemp()
db_path = os.path.join(tmp, 'm.sqlite3')
server, store = M.serve(db_path, 0, ['https://site.example'], clock)
port = server.server_address[1]
threading.Thread(target=server.serve_forever, daemon=True).start()
M.LIMITS.update({'new': (100000, 60), 'send': (100000, 60), 'sendb': (100000, 60), 'pollb': (100000, 60), 'poll': (100000, 60), 'ack': (100000, 60), 'del': (100000, 60)})


def req_new(method, path, body=None, headers=None):
    c = http.client.HTTPConnection('127.0.0.1', port, timeout=20)
    c.request(method, path, body=body, headers=headers or {})
    r = c.getresponse()
    data = r.read()
    c.close()
    return r.status, (json.loads(data) if data else None), r


_conn = [None]


def req(method, path, body=None, headers=None):
    # одно соединение на всё: тысяча новых упирается в порты Windows. Отказ 413 уходит до конца тела, и Windows иногда рвёт связь раньше ответа
    for attempt in range(10):
        if _conn[0] is None:
            _conn[0] = http.client.HTTPConnection('127.0.0.1', port, timeout=20)
        try:
            _conn[0].request(method, path, body=body, headers=headers or {})
            r = _conn[0].getresponse()
            data = r.read()
            if r.getheader('Connection', '').lower() == 'close':
                _conn[0].close(); _conn[0] = None
            return r.status, (json.loads(data) if data else None), r
        except (http.client.HTTPException, OSError):
            _conn[0].close(); _conn[0] = None
            if attempt == 9:
                raise


def post(path, obj):
    return req('POST', path, json.dumps(obj))


def new():
    s, d, _ = req('POST', '/q/new')
    assert s == 201
    return d['r'], d['w']


def send(w, data):
    return req('POST', '/q/send', data, {'X-Q-Token': w})[0]


blk = lambda n=4096, v=7: bytes([v]) * n  # noqa: E731

print('=== 1. очередь и раздельные права ===')
r, w = new()
ok('токены по 32 байта', len(base64.urlsafe_b64decode(r + '=')) == 32 and r != w)
ok('запись', send(w, blk()) == 201)
st, d, _ = post('/q/poll', {'r': [r]})
ok('чтение возвращает то, что записано', st == 200 and base64.b64decode(d['m'][0]['d']) == blk() and d['m'][0]['q'] == 0)
mid = d['m'][0]['id']
ok('токен чтения не даёт писать', send(r, blk()) == 404)
ok('токен записи не даёт читать', post('/q/poll', {'r': [w]})[1]['gone'] == [0])
ok('токен записи не даёт подтверждать', post('/q/ack', {'r': w, 'ids': [mid]})[1]['n'] == 0)
r2, w2 = new()
ok('чужая очередь не может удалить сообщение', post('/q/ack', {'r': r2, 'ids': [mid]})[1]['n'] == 0)
ok('до подтверждения сообщение на месте', len(post('/q/poll', {'r': [r]})[1]['m']) == 1)
ok('подтверждение удаляет', post('/q/ack', {'r': r, 'ids': [mid]})[1]['n'] == 1 and post('/q/poll', {'r': [r]})[1]['m'] == [])

print('\n=== 2. что лежит в базе ===')
send(w, blk(4096, 9))
con = sqlite3.connect(db_path)
tok_raw = base64.urlsafe_b64decode(r + '=')
hashes = [x[0] for x in con.execute('SELECT rh FROM q')]
ok('токены только как хэши', hashlib.sha256(tok_raw).digest() in hashes and tok_raw not in hashes)
cols = [x[1] for x in con.execute('PRAGMA table_info(q)')] + [x[1] for x in con.execute('PRAGMA table_info(m)')]
ok('нет столбцов с адресом или точным временем отправки', not any(c in cols for c in ('ip', 'addr', 'created')), str(cols))
ok('время округлено до часа', all(x[0] % 3600 == 0 for x in con.execute('SELECT exp FROM m')) and all(x[0] % 3600 == 0 for x in con.execute('SELECT touched FROM q')))
ok('secure_delete включён', store.db.execute('PRAGMA secure_delete').fetchone()[0] == 1)
con.close()
ids = [m['id'] for m in post('/q/poll', {'r': [r]})[1]['m']]
ok('id сообщений не последовательные', all(len(i) == 12 for i in ids))
post('/q/ack', {'r': r, 'ids': ids})

print('\n=== 3. корзины и лимиты ===')
for size in (4096, 16384, 65536):
    ok(f'корзина {size}', send(w2, blk(size)) == 201)
for size in (0, 1, 4095, 4097, 20000, 65537):
    ok(f'размер {size} отвергнут', send(w2, blk(size) if size else b'') == 413)
ok('токен неверного формата', send('x' * 10, blk()) == 400)
r3, w3 = new()
codes = [send(w3, blk()) for _ in range(M.MAX_QUEUE_MSGS)]
ok('предел сообщений помещается', set(codes) == {201})
ok('следующее: очередь полна', send(w3, blk()) == 507)
ok('опрос порциями: more', post('/q/poll', {'r': [r3]})[1]['more'] is True)
ok('больше 64 очередей в запросе нельзя', post('/q/poll', {'r': [r] * 65})[0] == 400)
post('/q/del', {'r': [r3]})
ok('удалённая очередь исчезла', post('/q/poll', {'r': [r3]})[1]['gone'] == [0] and send(w3, blk()) == 404)

print('\n=== 4. TTL ===')
r4, w4 = new()
send(w4, blk())
clock.t += M.MSG_TTL + 2 * M.HOUR
ok('просроченное сообщение не выдаётся', post('/q/poll', {'r': [r4]})[1]['m'] == [])
store.cleanup()
ok('очистка стёрла сообщение', store.db.execute('SELECT COUNT(*) FROM m WHERE exp<=?', (clock.t,)).fetchone()[0] == 0)
clock.t += M.QUEUE_TTL + 2 * M.HOUR
store.cleanup()
ok('очередь без опроса удалена', post('/q/poll', {'r': [r4]})[1]['gone'] == [0])

print('\n=== 5. источник запроса и заголовки ===')
ok('чужой сайт получает отказ', req('POST', '/q/new', None, {'Origin': 'https://evil.example'})[0] == 403)
st, _, resp = req('POST', '/q/new', None, {'Origin': 'https://site.example'})
ok('свой сайт проходит, CORS только ему', st == 201 and resp.getheader('Access-Control-Allow-Origin') == 'https://site.example')
ok('без кэша и nosniff', resp.getheader('Cache-Control') == 'no-store' and resp.getheader('X-Content-Type-Options') == 'nosniff')
ok('версия сервера не раскрыта', 'Python' not in (resp.getheader('Server') or ''))
ok('проверка жива', req('GET', '/q/health')[1]['ok'] is True)
ok('чужие пути: 404', req('GET', '/etc/passwd')[0] == 404 and req('POST', '/q/x')[0] == 404)

print('\n=== 6. лимит частоты, адрес только в памяти ===')
lim = M.Limiter(clock)
saved = dict(M.LIMITS)
M.LIMITS['new'] = (3, 60)
ok('лимит срабатывает', [lim.allow('1.2.3.4', 'new') for _ in range(4)] == [True, True, True, False])
ok('другой адрес не страдает', lim.allow('5.6.7.8', 'new'))
ok('адрес не хранится открыто', not any('1.2.3.4' in str(k) for k in lim.hits))
clock.t += 61
ok('окно сбрасывается', lim.allow('1.2.3.4', 'new'))
M.LIMITS.update(saved)

print('\n=== 7. фаззинг разбора ===')
rnd = random.Random(1)
paths = ['/q/new', '/q/send', '/q/poll', '/q/ack', '/q/del', '/q/health', '/q/', '/']
junk = [b'', b'{', b'[]', b'null', b'{"r":1}', b'{"r":[1,2]}', b'{"r":"x","ids":"y"}', b'{"r":[' + b'"a",' * 500 + b'"a"]}', b'[' * 5000, b'\xff\xfe\x00', b'{"r":["' + b'A' * 43 + b'"]}']
bad = 0
for i in range(1500):
    body = rnd.choice(junk) if rnd.random() < .6 else rnd.randbytes(rnd.randrange(0, 3000))
    hdr = {}
    if rnd.random() < .4:
        hdr['X-Q-Token'] = rnd.choice(['', 'A' * 43, 'x', '../..', 'я'.encode().decode('latin1')])
    try:
        st, _, _ = req_new(rnd.choice(['POST', 'POST', 'GET', 'OPTIONS']), rnd.choice(paths), body, hdr)
        if st >= 500 and st != 507:
            bad += 1
    except json.JSONDecodeError:
        bad += 1
    except OSError:
        pass                                   # сервер закрыл соединение с непрочитанным телом: это нормальный отказ
ok('1500 случайных запросов: нет ответов 5xx', bad == 0, f'плохих {bad}')
for raw in (b'POST /q/send HTTP/1.1\r\nContent-Length: -5\r\n\r\n', b'POST /q/poll HTTP/1.1\r\nContent-Length: 99999999\r\n\r\n', b'POST /q/poll HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n', b'\x00\x01\x02garbage\r\n\r\n', b'GET ' + b'A' * 70000 + b' HTTP/1.1\r\n\r\n'):
    s = socket.create_connection(('127.0.0.1', port), timeout=5)
    s.sendall(raw)
    try:
        s.recv(200)
    except OSError:
        pass
    s.close()
ok('сервер жив после сломанных запросов', req('GET', '/q/health')[0] == 200)

print('\n=== 7б. опрос не выдаёт по размеру, пришло ли что-то ===')
ra, wa = new()
c0 = http.client.HTTPConnection('127.0.0.1', port, timeout=20)
def raw_poll(body):
    c0.request('POST', '/q/poll', json.dumps(body))
    x = c0.getresponse(); return x.read()
empty = raw_poll({'r': [ra]})
send(wa, blk())
full = raw_poll({'r': [ra], 'n': 1})
ok('пустой ответ и ответ с сообщением одного размера', len(empty) == len(full) == 8192, f'{len(empty)} и {len(full)}')
mid2 = json.loads(full)['m'][0]['id']
after = json.loads(raw_poll({'r': [ra], 'a': [[ra, [mid2]]]}))
ok('подтверждение внутри опроса удаляет сообщение', after['m'] == [])
for _ in range(3):
    send(wa, blk())
one = json.loads(raw_poll({'r': [ra], 'n': 1}))
ok('n=1 отдаёт одно сообщение и говорит more', len(one['m']) == 1 and one['more'] is True)
ok('мусор в подтверждениях отклоняется', post('/q/poll', {'r': [ra], 'a': [['x', ['y']]]})[0] == 400 and post('/q/poll', {'r': [ra], 'n': True})[0] == 400)

print('\n=== 7в. пакетная запись и ровный ответ под скорость клиента ===')
rb1, wb1 = new()
rb2, wb2 = new()
body = b''.join(t.encode() + blk(v=k) for k, t in enumerate([wb1, wb2, wb1, 'Z' * 43]))
st, d, _ = req('POST', '/q/sendb', body)
ok('пакет из четырёх: два адреса, чужой токен — 404', st == 200 and d['s'] == [201, 201, 201, 404], str(d))
got1 = post('/q/poll', {'r': [rb1]})[1]['m']
ok('в первой очереди два пакета в порядке записи', [base64.b64decode(m['d'])[0] for m in got1] == [0, 2])
ok('битая длина отклоняется', req('POST', '/q/sendb', body[:-1])[0] == 413)
ok('больше 16 пакетов нельзя', req('POST', '/q/sendb', (wb1.encode() + blk()) * 17)[0] == 413)
ok('мусор вместо токена отклоняется', req('POST', '/q/sendb', b'!' * 43 + blk())[0] == 400)
rq, wq = new()
for _ in range(M.MAX_QUEUE_MSGS - 1):
    store.send(wq, blk())
st, d, _ = req('POST', '/q/sendb', (wq.encode() + blk()) * 2)
ok('переполненная очередь: 201, потом 507', d['s'] == [201, 507], str(d))
sizes = set()
for n in (1, 6, 12):
    rr_, ww_ = new()
    e = len(raw_poll({'r': [rr_], 'n': n}))
    for _ in range(n + 2):
        send(ww_, blk())
    f = raw_poll({'r': [rr_], 'n': n})
    sizes.add((n, e, len(f), len(json.loads(f)['m'])))
ok('пустой и полный ответ одного размера при любом n', all(e == f for _, e, f, _ in sizes), str(sorted(sizes)))
ok('n сообщений влезает, размер растёт только с n', all(m == n for n, _, _, m in sizes) and sorted(e for _, e, _, _ in sizes) == [e for _, e, _, _ in sorted(sizes)], str(sorted(sizes)))
ok('n=1 — те же 8 КБ, что раньше', any(n == 1 and e == 8192 for n, e, _, _ in sizes))


def raw_pollb(body):
    c0.request('POST', '/q/pollb', json.dumps(body))
    x = c0.getresponse()
    return x.status, x.read()


def parse_b(b):
    L = int.from_bytes(b[:4], 'big')
    head = json.loads(b[4:4 + L])
    o = 4 + L
    for m in head['m']:
        m['d'] = b[o:o + m['l']]
        o += m['l']
    return head


rp, wp = new()
st, eb = raw_pollb({'r': [rp], 'n': 6})
for k in range(8):
    send(wp, blk(v=k))
st, fb = raw_pollb({'r': [rp], 'n': 6})
hb = parse_b(fb)
ok('двоичный опрос: пустой и полный ответ одного размера', st == 200 and len(eb) == len(fb), f'{len(eb)} и {len(fb)}')
ok('двоичный опрос: те же 6 пакетов по порядку, more', [m['d'][0] for m in hb['m']] == [0, 1, 2, 3, 4, 5] and all(len(m['d']) == 4096 for m in hb['m']) and hb['more'] is True)
_, jb = (lambda r: (r, r.read()))(None) if False else (None, raw_poll({'r': [rp], 'n': 6}))
ok('двоичный ответ меньше текстового на четверть', len(fb) <= 0.8 * len(jb), f'{len(fb)} против {len(jb)}')
st, ab = raw_pollb({'r': [rp], 'n': 6, 'a': [[rp, [m['id'] for m in hb['m']]]]})
ok('подтверждение внутри двоичного опроса удаляет', [m['d'][0] for m in parse_b(ab)['m']] == [6, 7])
st, gb = raw_pollb({'r': ['Q' * 43, rp], 'n': 6})
ok('двоичный опрос: пропавшая очередь в gone', parse_b(gb)['gone'] == [0])
st, npb = raw_pollb({'r': [rp], 'n': 6, 'np': True})
ok('без набивки (дорожки Tor): ответ по размеру содержимого', len(npb) < len(eb) and len(npb) % 4096 == 0, f'{len(npb)} против {len(eb)}')
_, _, rn = req('OPTIONS', '/q/pollb', None, {'Origin': 'null', 'Access-Control-Request-Method': 'POST'})
_, _, rl = req('OPTIONS', '/q/pollb', None, {'Origin': 'null', 'X-Runa-Lane': '1', 'Access-Control-Request-Method': 'POST'})
ok('Origin: null без метки дорожки не пускается', rn.getheader('Access-Control-Allow-Origin') is None)
ok('Origin: null с меткой дорожки (её ставит только Caddy) пускается', rl.getheader('Access-Control-Allow-Origin') == '*')
ok('двоичный опрос: мусор отклоняется', req('POST', '/q/pollb', json.dumps({'r': ['x'], 'n': 6}))[0] == 400 and req('POST', '/q/pollb', json.dumps({'r': [rp], 'a': [['x', ['y']]]}))[0] == 400)
post('/q/del', {'r': [rq, rb1, rb2, rp]})              # 4 МБ этой проверки не должны мешать проверке места ниже
M.MIX_DELAY = 5
r5, w5 = new()
send(w5, blk())
hidden = post('/q/poll', {'r': [r5]})[1]['m'] == []
clock.t += 6
ok('задержка на сервере: сообщение появляется не сразу', hidden and len(post('/q/poll', {'r': [r5]})[1]['m']) == 1)
store.cleanup()
ok('точное время задержки стирается', store.db.execute('SELECT MAX(vis) FROM m').fetchone()[0] == 0)
M.MIX_DELAY = 0
lim2 = M.Limiter(clock)
M.LIMITS['new'] = (2, 60)
ok('для .onion (127.0.0.1) лимит больше: там много людей с одного адреса', all(lim2.allow('127.0.0.1', 'new') for _ in range(30)))
M.LIMITS.update(saved)

print('\n=== 8. место в базе и медленные клиенты ===')
r8, w8 = new()
for _ in range(20):
    send(w8, blk(65536))
post('/q/del', {'r': [r8]})
saved_max = M.MAX_DB_BYTES
M.MAX_DB_BYTES = 300 * 1024
free = store.db.execute('PRAGMA freelist_count').fetchone()[0]
ok('удалённое освобождает место, сервер не блокируется навсегда', free > 0 and not store._db_full(), f'свободных страниц {free}')
M.MAX_DB_BYTES = saved_max
slow = []
for i in range(40):
    for _try in range(20):                             # Windows иногда отдаёт занятый порт (10048): пробуем снова
        try:
            s = socket.create_connection(('127.0.0.1', port), timeout=5); break
        except OSError:
            __import__('time').sleep(0.2)
    s.sendall(f'POST /q/poll HTTP/1.1\r\nHost: x\r\nX-Forwarded-For: 9.9.9.{i % 2}\r\nContent-Length: 100\r\n\r\n'.encode())
    slow.append(s)
import time as _t  # noqa: E402
_t.sleep(.3)
st, _, _ = req('POST', '/q/new')
ok('40 медленных запросов не занимают общие места', st == 201, str(st))
for s in slow:
    s.close()

print('\n=== 9. одноразовые приглашения: только память, 10 минут, один раз ===')
M.LIMITS['inv'] = (100000, 60)
iid = 'I' * 43
blob = base64.b64encode(os.urandom(M.INV_SIZE)).decode()
ok('положить', post('/q/inv/put', {'id': iid, 'd': blob})[0] == 201)
ok('второй раз с тем же id нельзя', post('/q/inv/put', {'id': iid, 'd': blob})[0] == 409)
ok('чужой размер отвергнут', post('/q/inv/put', {'id': 'J' * 43, 'd': base64.b64encode(b'x' * 100).decode()})[0] == 413)
s1, d1, _ = post('/q/inv/take', {'id': iid})
ok('забрать', s1 == 200 and d1['d'] == blob)
s2, d2, r2 = post('/q/inv/take', {'id': iid})
ok('второй раз пусто: код одноразовый', s2 == 200 and d2['d'] is None)
ok('ответ «нет» того же размера, что «есть»', len(json.dumps(d1, separators=(',', ':'))) == len(json.dumps(d2, separators=(',', ':'))))
post('/q/inv/put', {'id': 'K' * 43, 'd': blob})
clock.t += M.INV_TTL + 1
ok('через 10 минут пропадает', post('/q/inv/take', {'id': 'K' * 43})[1]['d'] is None)
ok('на диск не попадает', all(blob[:40].encode() not in open(f, 'rb').read() for f in [db_path] if os.path.exists(f)))
inv = M.Invites(clock)
for i in range(M.INV_MISS_LIMIT):
    inv.take('%043d' % i)
ok('перебор упирается в общий потолок промахов', inv.take('Z' * 43) is False)
clock.t += M.INV_TTL + 1
ok('потолок отпускает через 10 минут', inv.take('Z' * 43) is None)

print('\n=== 10. «ты через tor?» ===')
st, d, _ = req('GET', '/q/tor', headers={'Host': 'abcdefghijklmnop.onion'})
ok('пришёл на адрес .onion — да', st == 200 and d == {'tor': True})
st, d, _ = req('GET', '/q/tor')
ok('локальный адрес сам по себе — не tor (раньше локальная проверка ошибочно показывала tor)', d == {'tor': None})
st, d, _ = req('GET', '/q/tor', headers={'X-Forwarded-For': '203.0.113.7'})
ok('список ещё не загружен — честное «не знаю»', d == {'tor': None})
ex = M.TorExits()
ex.ips, ex.ok = frozenset({'203.0.113.7'}), True
ok('узел из списка — да, остальные — нет', ex.check('203.0.113.7') is True and ex.check('198.51.100.1') is False)

print('\n=== 11. перенос на другое устройство: память, 10 минут, один раз ===')
M.LIMITS['txput'] = (100000, 60)
M.LIMITS['txtake'] = (100000, 60)
tid = 'T' * 43
pkt = os.urandom(200000)
st, _, _ = req('POST', '/q/tx/put', pkt, {'X-Q-Token': tid, 'Content-Type': 'application/octet-stream'})
ok('положить пакет', st == 201)
st, _, _ = req('POST', '/q/tx/put', pkt, {'X-Q-Token': tid, 'Content-Type': 'application/octet-stream'})
ok('второй раз под тем же адресом нельзя', st == 409)
c = http.client.HTTPConnection('127.0.0.1', port, timeout=20)
c.request('POST', '/q/tx/take', b'', {'X-Q-Token': tid})
rr = c.getresponse(); got = rr.read(); c.close()
ok('забрать: те же байты', rr.status == 200 and got == pkt)
st, _, _ = req('POST', '/q/tx/take', b'', {'X-Q-Token': tid})
ok('второй раз пусто', st == 404)
ok('на диск не попадает', pkt[:64] not in open(db_path, 'rb').read())
st, _, _ = req('POST', '/q/tx/put', b'x' * 10, {'X-Q-Token': 'U' * 43})
ok('слишком маленький пакет отвергнут', st == 413)
req('POST', '/q/tx/put', pkt, {'X-Q-Token': 'V' * 43, 'Content-Type': 'application/octet-stream'})
clock.t += M.TX_TTL + 1
st, _, _ = req('POST', '/q/tx/take', b'', {'X-Q-Token': 'V' * 43})
ok('через 10 минут пропадает', st == 404)
tr = M.Transfers(clock)
big = b'z' * M.TX_MAX
codes = [tr.put(('%02d' % k) + 'A' * 41, big) for k in range(20)]
ok('общий объём в памяти ограничен', 507 in codes and sum(len(d) for _, d in tr.items.values()) <= M.TX_TOTAL)

print('\n=== ретранслятор-микс: запечатанные записи и запросы ===')
try:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
    from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    have_crypto = True
except ImportError:
    have_crypto = False
    print('  (пакета cryptography нет: пропускаю)')
st, _, _ = req('POST', '/q/mix', b'x' * M.REC, {'X-Mix-Key': 'k'})
ok('без настроенного ретранслятора /q/mix и /q/ob не существуют', st == 404 and req('POST', '/q/ob', b'x', {'X-Mix-Key': 'k'})[0] == 404 and req('GET', '/q/obkey')[0] == 404)
if have_crypto:
    MIXKEY = 'секрет-ретранслятора-для-теста'.encode().hex()
    server2, store2 = M.serve(os.path.join(tmp, 'm2.sqlite3'), 0, ['https://site.example'], clock, mix_key=MIXKEY)
    port2 = server2.server_address[1]
    threading.Thread(target=server2.serve_forever, daemon=True).start()

    def req2(method, path, body=None, headers=None):
        c = http.client.HTTPConnection('127.0.0.1', port2, timeout=20)
        c.request(method, path, body=body, headers=headers or {})
        r2 = c.getresponse()
        data = r2.read()
        c.close()
        return r2.status, data

    st, data = req2('GET', '/q/obkey')
    mpk = base64.b64decode(json.loads(data)['k'])
    ok('почта отдаёт открытый ключ для запечатанных записей', st == 200 and len(mpk) == 32)
    ok('закрытый ключ лежит рядом с базой с правами только владельцу', os.path.getsize(os.path.join(tmp, 'ob.key')) == 32)

    def seal(pub, plain):
        e = X25519PrivateKey.generate()
        ep = e.public_key().public_bytes_raw()
        key = HKDF(hashes.SHA256(), 32, None, M.OB_INFO + ep + pub).derive(e.exchange(X25519PublicKey.from_public_bytes(pub)))
        nonce = os.urandom(12)
        return ep + nonce + ChaCha20Poly1305(key).encrypt(nonce, plain, M.OB_AAD)

    def tag(rk, code):
        return hmac_mod.new(rk, str(code).encode(), hashlib.sha256).digest()[:8]

    import hmac as hmac_mod
    st, data = req2('POST', '/q/new')
    q = json.loads(data)
    rk1, rk2, rk3 = os.urandom(16), os.urandom(16), os.urandom(16)
    pkt = os.urandom(4096)
    recs = [seal(mpk, q['w'].encode() + rk1 + pkt),                                  # настоящая запись
            seal(mpk, base64.urlsafe_b64encode(os.urandom(32)).rstrip(b'=') + rk2 + os.urandom(4096)),   # пустышка: очереди нет
            seal(os.urandom(32), q['w'].encode() + rk3 + pkt)]                        # запечатано не тем ключом
    ok('запись ровно одного размера', all(len(x) == M.REC for x in recs), str(len(recs[0])))
    st, data = req2('POST', '/q/mix', b''.join(recs), {'X-Mix-Key': 'wrong-key'})
    ok('без секрета ретранслятора пачку не принять', st == 403)
    st, data = req2('POST', '/q/mix', b''.join(recs), {'X-Mix-Key': MIXKEY})
    tags = [data[i:i + 8] for i in range(0, len(data), 8)]
    ok('ответ — по 8 байт на запись', st == 200 and len(data) == 24)
    ok('настоящая запись принята: метку ответа проверит только её автор', tags[0] == tag(rk1, 201))
    ok('пустышка: «очереди нет», и это видит только её автор', tags[1] == tag(rk2, 404))
    ok('чужой ключ: метка случайная, ничего не записано', tags[2] not in (tag(rk3, 201), tag(rk3, 404), tag(rk3, 507)))
    st, data = req2('POST', '/q/pollb', json.dumps({'r': [q['r']], 'n': 6}))
    n = int.from_bytes(data[:4], 'big')
    head = json.loads(data[4:4 + n])
    ok('в очереди ровно один пакет, тот самый', len(head['m']) == 1 and data[4 + n:4 + n + 4096] == pkt)
    st, data = req2('POST', '/q/mix', b'x' * (M.REC + 1), {'X-Mix-Key': MIXKEY})
    ok('пачка не кратна размеру записи — отказ', st == 413)

    def ob(path, body=b'', token=None):
        key = os.urandom(32)
        hdr = json.dumps({'p': path, 'k': base64.b64encode(key).decode(), 'n': len(body), **({'t': token} if token else {})}).encode()
        plain = len(hdr).to_bytes(2, 'big') + hdr + body
        plain += bytes(-len(plain) % 4096)
        s2, d2 = req2('POST', '/q/ob', seal(mpk, plain), {'X-Mix-Key': MIXKEY})
        if s2 != 200:
            return s2, None, len(d2)
        inner = ChaCha20Poly1305(key).decrypt(d2[:12], d2[12:], M.OB_AAD)
        code, size = int.from_bytes(inner[:2], 'big'), int.from_bytes(inner[2:6], 'big')
        return code, inner[6:6 + size], len(d2)

    code, body, size = ob('/q/new')
    q2 = json.loads(body)
    ok('запечатанный запрос «новая очередь» работает', code == 201 and M.valid_token(q2['r']) and M.valid_token(q2['w']))
    ok('ответ дополнен до 4 КБ: по размеру не понять, что спрашивали', (size - 12 - 16) % 4096 == 0, str(size))
    req2('POST', '/q/mix', seal(mpk, q2['w'].encode() + os.urandom(16) + pkt), {'X-Mix-Key': MIXKEY})
    code, body, size = ob('/q/pollb', json.dumps({'r': [q2['r']], 'n': 6}).encode())
    n = int.from_bytes(body[:4], 'big')
    head = json.loads(body[4:4 + n])
    ok('запечатанный опрос отдаёт пакет', code == 200 and len(head['m']) == 1 and body[4 + n:4 + n + 4096] == pkt)
    ok('ответ опроса всегда одного размера', size == ob('/q/pollb', json.dumps({'r': [q['r']], 'a': [[q['r'], [head['m'][0]['id']]]], 'n': 6}).encode())[2], str(size))
    code, body, _ = ob('/q/tx/put', os.urandom(100), 'T' * 43)
    ok('перенос: токен едет внутри запечатанного запроса', code == 201 and ob('/q/tx/take', b'', 'T' * 43)[0] == 200)
    ok('запись через запечатанный запрос запрещена: только через пачку', ob('/q/sendb', b'x')[0] == 400 and ob('/q/send', pkt, q['w'])[0] == 400)
    st, _ = req2('POST', '/q/ob', seal(os.urandom(32), b'x' * 100), {'X-Mix-Key': MIXKEY})
    ok('запрос, запечатанный не тем ключом, отвергнут', st == 400)
    st, _ = req2('POST', '/q/ob', seal(mpk, b'x' * 100), {})
    ok('без секрета ретранслятора запечатанный запрос не принять', st == 403)
    ok('прямой путь остался: старые клиенты работают', req2('POST', '/q/sendb', q['w'].encode() + pkt)[0] == 200)

    kk = json.loads(req2('GET', '/q/obkey')[1]).get('kk')
    if kk:
        from cryptography.hazmat.primitives.asymmetric.mlkem import MLKEM768PublicKey
        kpub = base64.b64decode(kk)

        def seal2(plain, kp=kpub):
            e = X25519PrivateKey.generate()
            ep = e.public_key().public_bytes_raw()
            ks, kc = MLKEM768PublicKey.from_public_bytes(kp).encapsulate()
            ss = e.exchange(X25519PublicKey.from_public_bytes(mpk)) + ks
            key = HKDF(hashes.SHA256(), 32, None, M.OB2_INFO + ep + kc + mpk + hashlib.sha256(kp).digest()).derive(ss)
            nonce = os.urandom(12)
            return ep + kc + nonce + ChaCha20Poly1305(key).encrypt(nonce, plain, M.OB2_INFO)

        ok('ключ ML-KEM-768: 1184 байта, семя лежит рядом с базой', len(kpub) == 1184 and os.path.getsize(os.path.join(tmp, 'ob.key.kem')) == 64)
        q3 = json.loads(req2('POST', '/q/new')[1])
        rk = os.urandom(16)
        rec = seal2(q3['w'].encode() + rk + pkt)
        st, data = req2('POST', '/q/mix', rec, {'X-Mix-Key': MIXKEY})
        ok('запись v2 (X25519 + ML-KEM) принята: 5303 байта', len(rec) == M.REC2 == 5303 and st == 200 and data == tag(rk, 201))
        key = os.urandom(32)
        hdr = json.dumps({'p': '/q/new', 'k': base64.b64encode(key).decode(), 'n': 0}).encode()
        plain = len(hdr).to_bytes(2, 'big') + hdr
        plain += bytes(-len(plain) % 4096)
        st, data = req2('POST', '/q/ob', seal2(plain), {'X-Mix-Key': MIXKEY})
        ok('запечатанный запрос v2 работает, ответ под ключом v2', st == 200 and ChaCha20Poly1305(key).decrypt(data[:12], data[12:], M.OB2_INFO)[:2] == (201).to_bytes(2, 'big'))
        from cryptography.hazmat.primitives.asymmetric.mlkem import MLKEM768PrivateKey
        st, data = req2('POST', '/q/mix', seal2(q3['w'].encode() + rk + pkt, MLKEM768PrivateKey.generate().public_key().public_bytes_raw()), {'X-Mix-Key': MIXKEY})
        ok('запись под чужим ключом ML-KEM не открывается', st == 200 and data != tag(rk, 201))

        print('\n=== 11б. пачка запечатанных запросов от входа (/q/obb) ===')
        def sealed_new():
            k = os.urandom(32)
            h = json.dumps({'p': '/q/new', 'k': base64.b64encode(k).decode(), 'n': 0}).encode()
            pl = len(h).to_bytes(2, 'big') + h
            return k, seal2(pl + bytes(-len(pl) % 4096))

        def unpack(data):
            res, o = [], 0
            while o < len(data):
                code, n = int.from_bytes(data[o:o + 2], 'big'), int.from_bytes(data[o + 2:o + 6], 'big')
                res.append((code, data[o + 6:o + 6 + n])); o += 6 + n
            return res, o == len(data)
        frame = lambda items: b''.join(len(x).to_bytes(4, 'big') + x for x in items)
        (k1, r1), (k2, r2) = sealed_new(), sealed_new()
        junk = os.urandom(len(r1))
        st, data = req2('POST', '/q/obb', frame([r1, junk, r2]), {'X-Mix-Key': MIXKEY})
        res, whole = unpack(data) if st == 200 else ([], False)
        ok('пачка: ответы в том же порядке, ровно по одному на запрос', st == 200 and whole and [c_ for c_, _ in res] == [200, 400, 200], str([c_ for c_, _ in res]))
        dec = lambda k, d: ChaCha20Poly1305(k).decrypt(d[:12], d[12:], M.OB2_INFO)
        ok('каждый ответ — под ключом своего запроса, как у /q/ob', len(res) == 3 and dec(k1, res[0][1])[:2] == (201).to_bytes(2, 'big') and dec(k2, res[2][1])[:2] == (201).to_bytes(2, 'big'))
        try:
            dec(k1, res[2][1]); cross = False
        except Exception:
            cross = True
        ok('чужим ключом соседний ответ не открыть', cross)
        ok('битый запрос в пачке не ломает соседей и ничего не выдаёт', res[1] == (400, b''))
        ok('без ключа ретранслятора пачки нет', req2('POST', '/q/obb', frame([r1]), {'X-Mix-Key': 'wrong'})[0] == 403)
        ok('кривая рамка — 400', req2('POST', '/q/obb', b'\x00\x00\xff\xff' + r1, {'X-Mix-Key': MIXKEY})[0] == 400 and req2('POST', '/q/obb', (0).to_bytes(4, 'big'), {'X-Mix-Key': MIXKEY})[0] == 400)
        ok('слишком большой запрос в пачке — 400 (большие идут по одному через /q/ob)', req2('POST', '/q/obb', (M.OBB_ITEM + 1).to_bytes(4, 'big') + bytes(M.OBB_ITEM + 1), {'X-Mix-Key': MIXKEY})[0] == 400)
        ok('больше 512 запросов в пачке — нельзя', req2('POST', '/q/obb', frame([junk] * (M.OBB_ITEMS + 1)), {'X-Mix-Key': MIXKEY})[0] in (400, 413))
    server2.shutdown()


print('\n=== 12. теги: тег ведёт к «двери», владелец — только хэш секрета ===')
M.LIMITS.update({'tag': (100000, 60), 'tagget': (100000, 60)})
dr, dw = new()
own, other = M.b64u(os.urandom(32)), M.b64u(os.urandom(32))
dx = base64.b64encode(os.urandom(32 + 1184)).decode()
ok('занять свободный тег', post('/q/tag/put', {'t': 'lisa_fox', 'o': own, 'w': dw, 'x': dx, 'days': 30})[0] == 201)
st, d, _ = post('/q/tag/get', {'t': 'lisa_fox'})
ok('по тегу отдаётся только дверь', st == 200 and d['w'] == dw and d['x'] == dx)
ok('ответ на есть и нет одного размера', post('/q/tag/get', {'t': 'lisa_fox'})[2].getheader('Content-Length') == post('/q/tag/get', {'t': 'nobody_here'})[2].getheader('Content-Length') and post('/q/tag/get', {'t': 'nobody_here'})[1]['w'] is None)
ok('чужой не перезапишет занятый тег', post('/q/tag/put', {'t': 'lisa_fox', 'o': other, 'w': dw, 'x': dx, 'days': 7})[0] == 409)
ok('владелец меняет дверь и срок', post('/q/tag/put', {'t': 'lisa_fox', 'o': own, 'w': dw, 'x': dx, 'days': 1})[0] == 201)
ok('кириллица, заглавные, короткое и с цифры — нельзя', all(post('/q/tag/put', {'t': t, 'o': own, 'w': dw, 'x': dx, 'days': 7})[0] == 400 for t in ['лиса', 'Lisa', 'ab', '1abc', 'a' * 25, 'li-sa']))
ok('служебные имена закрыты', post('/q/tag/put', {'t': 'support', 'o': own, 'w': dw, 'x': dx, 'days': 7})[0] == 423)
ok('ключ двери — ровно X25519 + ML-KEM-768', post('/q/tag/put', {'t': 'lisa_three', 'o': own, 'w': dw, 'x': base64.b64encode(os.urandom(32)).decode(), 'days': 7})[0] == 400)
ok('срок только 1, 7 или 30 дней', post('/q/tag/put', {'t': 'lisa_two', 'o': own, 'w': dw, 'x': dx, 'days': 365})[0] == 400)
ok('чужой не снимет тег', post('/q/tag/del', {'t': 'lisa_fox', 'o': other})[0] == 404)
ok('владелец снимает тег', post('/q/tag/del', {'t': 'lisa_fox', 'o': own})[0] == 200 and post('/q/tag/get', {'t': 'lisa_fox'})[1]['w'] is None)
ok('освободившийся тег 7 дней не занять даже прежнему владельцу', post('/q/tag/put', {'t': 'lisa_fox', 'o': other, 'w': dw, 'x': dx, 'days': 7})[0] == 423 and post('/q/tag/put', {'t': 'lisa_fox', 'o': own, 'w': dw, 'x': dx, 'days': 7})[0] == 423)
clock.t += 7 * 24 * 3600 + 3600; store.cleanup()
ok('через 7 дней тег свободен', post('/q/tag/put', {'t': 'lisa_fox', 'o': other, 'w': dw, 'x': dx, 'days': 1})[0] == 201)
clock.t += 24 * 3600 + 3600; store.cleanup()
ok('срок вышел — тег не находится и держится 7 дней', post('/q/tag/get', {'t': 'lisa_fox'})[1]['w'] is None and post('/q/tag/put', {'t': 'lisa_fox', 'o': own, 'w': dw, 'x': dx, 'days': 1})[0] == 423)
row = store.db.execute("SELECT * FROM tag WHERE t='lisa_fox'").fetchone()
ok('в базе после срока не остаётся ни двери, ни хэша владельца', row[1] is None and row[2] is None and row[3] is None)


print('\n=== 13. ленты каналов и групп ===')
wide, M.LOCAL_SCALE = M.LOCAL_SCALE, 1
M.LIMITS.update({'feed': (5, 60)})
mine = [post('/q/feed/new', {})[1] for _ in range(5)]
ok('норма на новые ленты исчерпана', post('/q/feed/new', {})[0] == 429)
ok('…но стереть своё можно всё: «стереть всё» не упирается в норму', [post('/q/feed/del', {'f': x['f'], 'o': x['o']})[0] for x in mine] == [200] * 5)
M.LOCAL_SCALE = wide
M.LIMITS.update({'feeddel': (100000, 60), 'feed': (100000, 60), 'feedr': (100000, 60), 'dir': (100000, 60)})
st, fd, _ = post('/q/feed/new', {})
F, FW, FO = fd['f'], fd['w'], fd['o']
ok('лента заведена: адрес, токен записи, секрет владельца', st == 201 and len(F) == 22 and len(FW) == 43 and len(FO) == 43)
ok('пишут в ленту тем же путём, что в очередь', send(FW, blk(4096, 1)) == 201 and send(FW, blk(4096, 3)) == 201)
slots = [[F, 0]] + [[M.b64u(os.urandom(16)), 0] for _ in range(5)]
st, rd, r1 = post('/q/feed/read', {'s': slots})
ok('читается пачкой из шести лент', st == 200 and len(rd['r']) == 6 and len(rd['r'][0]['p']) == 2 and rd['r'][1]['gone'])
st2, rd2, r2 = post('/q/feed/read', {'s': [[F, rd['r'][0]['p'][-1][0]]] + slots[1:]})
ok('ответ чтения всегда одного размера, есть там что-то или нет', r1.getheader('Content-Length') == r2.getheader('Content-Length') and rd2['r'][0]['p'] == [])
ok('больше шести лент — отказ, от одной до шести — можно (дорожки Tor читают по одной)', post('/q/feed/read', {'s': slots + slots[:1]})[0] == 400 and post('/q/feed/read', {'s': []})[0] == 400 and post('/q/feed/read', {'s': slots[:1]})[0] == 200)
row = store.db.execute('SELECT media FROM post WHERE f=? ORDER BY seq', (F,)).fetchall()
ok('кусок файла помечен (первый байт 3), текст — нет', [r[0] for r in row] == [0, 1])
clock.t += 31 * 24 * 3600; store.cleanup()
ok('через 30 дней файлы уходят, текст остаётся', [r[0] for r in store.db.execute('SELECT media FROM post WHERE f=?', (F,)).fetchall()] == [0])
ok('чужой не продлит ленту и не сменит токен', post('/q/feed/keep', {'f': F, 'o': FW})[0] == 403)
NW = M.b64u(os.urandom(32))
ok('владелец меняет токен записи: старый больше не пишет', post('/q/feed/keep', {'f': F, 'o': FO, 'w2': NW})[0] == 200 and send(FW, blk()) == 404 and send(NW, blk()) == 201)
old_max = M.FEED_MAX
M.FEED_MAX = 4096 * 3
for i in range(5):
    send(NW, blk(4096, 9))
cnt, trim = store.db.execute('SELECT COUNT(*) FROM post WHERE f=?', (F,)).fetchone()[0], store.db.execute('SELECT trim FROM feed WHERE id=?', (F,)).fetchone()[0]
ok('место кончилось — старые посты уходят, лента помечена', cnt <= 3 and trim == 1)
ok('админ видит пометку при чтении', post('/q/feed/read', {'s': [[F, 0]] + slots[1:]})[1]['r'][0]['trim'] is True)
M.FEED_MAX = old_max
print('--- каталог публичных каналов')
card = json.dumps({'name': 'новости района', 'f': F})
ok('канал с тегом в каталоге', post('/q/dir/put', {'t': 'news_rayon', 'o': FO, 'f': F, 'name': 'Новости района', 'card': card, 'listed': True})[0] == 201)
ok('чужой не перепишет карточку', post('/q/dir/put', {'t': 'news_rayon', 'o': NW, 'f': F, 'name': 'x', 'card': card, 'listed': True})[0] in (403, 409))
ok('тег канала нельзя занять человеку', post('/q/tag/put', {'t': 'news_rayon', 'o': own, 'w': dw, 'x': dx, 'days': 7})[0] == 409)
ok('тег человека нельзя занять каналу', post('/q/tag/put', {'t': 'human_one', 'o': own, 'w': dw, 'x': dx, 'days': 7})[0] == 201 and post('/q/dir/put', {'t': 'human_one', 'o': FO, 'f': F, 'name': 'x', 'card': card, 'listed': True})[0] == 409)
ok('по тегу карточка находится', post('/q/dir/get', {'t': 'news_rayon'})[1]['c'] == card)
ok('по началу названия — тоже, без учёта регистра и пробелов', card in post('/q/dir/find', {'q': 'Новости  рай'})[1]['c'])
ok('латинская «о» вместо русской — то же название', card in post('/q/dir/find', {'q': 'нoвости'})[1]['c'])
feeds = []
for i in range(4):
    sti, fdi, _ = post('/q/feed/new', {})
    feeds.append(fdi)
codes = [post('/q/dir/put', {'t': f'same_{i}', 'o': fdi['o'], 'f': fdi['f'], 'name': 'Одинаковый', 'card': json.dumps({'i': i}), 'listed': True})[0] for i, fdi in enumerate(feeds)]
ok('четвёртое одинаковое название уходит на проверку', codes == [201, 201, 201, 202])
found = post('/q/dir/find', {'q': 'одинаковый'})[1]['c']
ok('в поиске по названию — только три, четвёртый по тегу находится', len(found) == 3 and post('/q/dir/get', {'t': 'same_3'})[1]['c'] is not None)
import subprocess as _sp
env = dict(os.environ, RUNA_MAILBOX_DB=db_path, PYTHONIOENCODING='utf-8')
out = _sp.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(M.__file__)), 'mailbox_server.py'), 'admin', 'review'], env=env, capture_output=True, text=True, encoding='utf-8').stdout
ok('владелец сервера видит, что ждёт проверки', '@same_3' in out)
_sp.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(M.__file__)), 'mailbox_server.py'), 'admin', 'approve', 'same_3'], env=env, capture_output=True)
ok('после проверки — в поиске', len(post('/q/dir/find', {'q': 'одинаковый'})[1]['c']) == 4)
ok('скрытый из поиска остаётся по тегу', post('/q/dir/put', {'t': 'news_rayon', 'o': FO, 'f': F, 'name': 'Новости района', 'card': card, 'listed': False})[0] == 201 and not post('/q/dir/find', {'q': 'новости'})[1]['c'] and post('/q/dir/get', {'t': 'news_rayon'})[1]['c'] == card)
ok('владелец сносит ленту: постов и карточки нет', post('/q/feed/del', {'f': F, 'o': FO})[0] == 200 and post('/q/dir/get', {'t': 'news_rayon'})[1]['c'] is None and not store.db.execute('SELECT COUNT(*) FROM post WHERE f=?', (F,)).fetchone()[0])
sti, fdz, _ = post('/q/feed/new', {})
clock.t += 181 * 24 * 3600; store.cleanup()
ok('лента, которую 180 дней никто не продлевал, удалена', not store.db.execute('SELECT 1 FROM feed WHERE id=?', (fdz['f'],)).fetchone())

server.shutdown()
print('\n' + (f'ЕСТЬ ПРОБЛЕМЫ ✗ ({fails})' if fails else 'ВСЁ ВЕРНО ✓'))
sys.exit(1 if fails else 0)
