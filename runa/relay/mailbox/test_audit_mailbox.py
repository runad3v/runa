#!/usr/bin/env python3
"""Проверки почты по итогам аудита (выпуск 72). На выпуске 71 красные."""
import json
import os
import sys
import tempfile
import threading
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('RUNA_MAILBOX_TOR_LIST', '0')
import mailbox_server as ms  # noqa: E402

fails = 0


def ok(name, cond, extra=''):
    global fails
    print(('  ok   ' if cond else '  FAIL ') + name + (f' — {extra}' if extra else ''))
    fails += 0 if cond else 1


def main():
    tmp = tempfile.mkdtemp()
    pkt = bytes(4096)

    print('=== 1. чужая лента не страдает, когда переполняется другая ===')
    old = ms.FEED_MAX
    ms.FEED_MAX = 100 * 4096
    st = ms.Store(os.path.join(tmp, 'a.db'))
    victim, vw, _ = st.feed_new()
    evil, ew, _ = st.feed_new()
    for _ in range(20):
        st.feed_post(vw, pkt)
    for _ in range(300):
        st.feed_post(ew, pkt)
    n = st.db.execute('SELECT COUNT(*) FROM post WHERE f=?', (victim,)).fetchone()[0]
    ok('все 20 постов чужого канала на месте', n == 20, f'осталось {n}')
    m, b = st.db.execute('SELECT COUNT(*), (SELECT bytes FROM feed WHERE id=?) FROM post WHERE f=?', (evil, evil)).fetchone()
    ok('своя лента срезана до предела, счётчик места честный', m * 4096 == b <= ms.FEED_MAX, f'{m} постов, {b} байт')
    ms.FEED_MAX = old

    print('=== 2. чтение лент по одной (дорожки Tor) ===')
    for k, (lim, w) in list(ms.LIMITS.items()):
        ms.LIMITS[k] = (lim * 1000, w)
    server, store = ms.serve(os.path.join(tmp, 'b.db'))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = 'http://127.0.0.1:%d/q' % server.server_address[1]

    def post(path, obj):
        req = urllib.request.Request(url + path, data=json.dumps(obj).encode(), headers={'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, b''
    f, w, _ = store.feed_new()
    store.feed_post(w, pkt)
    code, body = post('/feed/read', {'s': [[f, 0]]})
    ok('одна лента — ответ с постом', code == 200 and len(json.loads(body)['r'][0]['p']) == 1, str(code))
    one = len(body)
    code, body = post('/feed/read', {'s': [[ms.b64u(os.urandom(16)), 0]]})
    ok('размер ответа не выдаёт, есть ли посты', len(body) == one, f'{one} и {len(body)}')
    ok('семь лент — отказ', post('/feed/read', {'s': [[f, 0]] * 7})[0] == 400)
    ok('ноль лент — отказ', post('/feed/read', {'s': []})[0] == 400)

    print('=== 3. ленты не вытесняют письма ===')
    ms.FEEDS_TOTAL, keep = 50 * 4096, ms.FEEDS_TOTAL
    st2 = ms.Store(os.path.join(tmp, 'c.db'))
    db_max, ms.MAX_DB_BYTES = ms.MAX_DB_BYTES, 120 * 4096
    _, fw, _ = st2.feed_new()
    full = False
    try:
        for _ in range(200):
            st2.feed_post(fw, pkt)
    except ms.Full:
        full = True
    ok('ленты упёрлись в свой предел', full)
    try:
        r, qw = st2.new_queue()
        sent = st2.send(qw, pkt)
    except ms.Full:
        sent = False
    ok('письма при этом ходят', sent)
    ms.FEEDS_TOTAL, ms.MAX_DB_BYTES = keep, db_max
    server.shutdown()

    print('=== 4. странный путь внутри запечатанного запроса ===')
    ok('путь-список не роняет обработчик', ms.ob_path_ok(['/q/new']) is False and ms.ob_path_ok('/q/new') is True)

    print('=== 5. перевод строки в конце тега и токена ===')
    ok('тег с переводом строки не принят', not ms.TAG_RE.match('runa\n') and bool(ms.TAG_RE.match('runa_x')))
    ok('токен с переводом строки не принят', not ms.valid_token('A' * 43 + '\n') and ms.valid_token('A' * 43))
    ok('номер ленты и сообщения — тоже', not ms.FEED_RE.match('A' * 22 + '\n') and not ms.MID_RE.match('a' * 12 + '\n'))

    print('=== 6. каталог каналов не вытесняет письма ===')
    st3 = ms.Store(os.path.join(tmp, 'd.db'))
    f3, _, o3 = st3.feed_new()
    ok('первая карточка принята', st3.dir_put('first', o3, f3, 'первый', 'x' * 8000, True) == 201)
    db_max, ms.MAX_DB_BYTES = ms.MAX_DB_BYTES, 120 * 4096
    full = False
    try:
        for i in range(400):
            st3.dir_put('t%03d' % i, o3, f3, 'n%03d' % i, 'x' * 8000, False)
    except ms.Full:
        full = True
    ok('каталог упёрся в предел', full)
    try:
        ok('свою карточку при этом можно обновить', st3.dir_put('first', o3, f3, 'первый', 'y' * 8000, True) == 201)
    except ms.Full:
        ok('свою карточку при этом можно обновить', False)
    try:
        r, qw = st3.new_queue()
        sent = st3.send(qw, pkt)
    except ms.Full:
        sent = False
    ok('письма при этом ходят', sent)
    ms.MAX_DB_BYTES = db_max
    tags_max, ms.MAX_TAGS = ms.MAX_TAGS, 1
    st4 = ms.Store(os.path.join(tmp, 'e.db'))
    f4, _, o4 = st4.feed_new()
    st4.dir_put('one', o4, f4, 'a', 'x', True)
    try:
        st4.dir_put('two', o4, f4, 'b', 'x', True)
        ok('число каналов в каталоге ограничено', False)
    except ms.Full:
        ok('число каналов в каталоге ограничено', True)
    ms.MAX_TAGS = tags_max

    print('=== 7. ретранслятор — это много людей, а не один ===')
    ok('с ключом ретранслятора мест больше', ms.inflight_max('10.0.0.1', True) == ms.MAX_INFLIGHT_PER_IP * ms.LOCAL_SCALE)
    ok('без ключа — как обычному адресу', ms.inflight_max('10.0.0.1', False) == ms.MAX_INFLIGHT_PER_IP and ms.inflight_max('127.0.0.1', False) == ms.MAX_INFLIGHT_PER_IP * ms.LOCAL_SCALE)

    print('\n' + ('ВСЁ ВЕРНО ✓' if not fails else f'ЕСТЬ ПРОБЛЕМЫ ✗ ({fails})'))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    main()
