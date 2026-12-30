#!/usr/bin/env python3
"""Проверки почты по итогам аудитов (выпуски 72 и 78). До исправлений красные."""
import json
import os
import sys
import tempfile
import threading
import time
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

    print('=== 8. освободившийся тег чужой сразу не займёт (выпуск 78) ===')
    clock, tok = [1_800_000_000], lambda: ms.b64u(os.urandom(32))
    key = ms.base64.b64encode(os.urandom(ms.TAG_KEY_LEN)).decode()
    st5 = ms.Store(os.path.join(tmp, 'f.db'), lambda: clock[0])
    mine = tok()
    st5.tag_put('alice', mine, tok(), key, 1)
    clock[0] += 26 * ms.HOUR
    ok('срок тега вышел, уборки ещё не было — чужому отказ', st5.tag_put('alice', tok(), tok(), key, 30) == 423)
    ok('а владелец продлевает', st5.tag_put('alice', mine, tok(), key, 1) == 201)
    f5, _, o5 = st5.feed_new()
    st5.dir_put('chan', o5, f5, 'канал', 'c', True)
    st5.feed_del(f5, o5)
    ok('канал удалён вместе с лентой — тег придержан', st5.tag_put('chan', tok(), tok(), key, 30) == 423)
    f6, _, o6 = st5.feed_new()
    ok('и другим каналом его не занять', st5.dir_put('chan', o6, f6, 'канал', 'c', True) == 409)
    st5.dir_put('idle', o6, f6, 'канал', 'c', True)
    clock[0] += ms.FEED_IDLE + 2 * ms.HOUR
    st5.cleanup()
    ok('канал забросили — тег придержан', st5.tag_put('idle', tok(), tok(), key, 30) == 423)
    clock[0] += ms.TAG_HOLD + 2 * ms.HOUR
    st5.cleanup()
    ok('через семь дней тег свободен', st5.tag_put('idle', tok(), tok(), key, 30) == 201)

    print('=== 9. забитая мусором база не останавливает почту (выпуск 78) ===')
    db_max, ms.MAX_DB_BYTES = ms.MAX_DB_BYTES, 24 * 1024 * 1024
    feeds_max, ms.FEEDS_TOTAL = ms.FEEDS_TOTAL, 12 * 1024 * 1024
    st6 = ms.Store(os.path.join(tmp, 'g.db'))
    vr, vw = st6.new_queue()
    for _ in range(20):
        st6.send(vw, pkt)
    lost = 0
    for _ in range(6):
        _, ew = st6.new_queue()
        for _ in range(ms.MAX_QUEUE_BYTES // 65536):
            try:
                st6.send(ew, bytes(65536))
            except ms.Full:
                lost += 1
    try:
        sent = st6.send(vw, pkt) and bool(st6.new_queue())
    except ms.Full:
        sent = False
    ok('человек пишет и заводит очередь дальше', sent, f'отказов атакующему {lost}')
    got = st6.db.execute('SELECT COUNT(*) FROM m JOIN q ON q.id=m.q WHERE q.wh=?', (ms.token_hash(vw),)).fetchone()[0]
    ok('его письма на месте: самые набитые очереди больше не растут', got == 21, f'{got} из 21')
    ok('база не выросла сверх предела', os.path.getsize(os.path.join(tmp, 'g.db')) < ms.MAX_DB_BYTES * 1.1)
    bad = st6.db.execute('SELECT COUNT(*) FROM q WHERE bytes<>(SELECT COALESCE(SUM(LENGTH(d)),0) FROM m WHERE q=q.id)').fetchone()[0]
    ok('счётчики места честные', bad == 0, f'неверных {bad}')
    ff, fw, _ = st6.feed_new()
    for _ in range(20):
        st6.feed_post(fw, pkt)
    for _ in range(3):
        _, ew, _ = st6.feed_new()
        for _ in range(1500):
            try:
                st6.feed_post(ew, pkt)
            except ms.Full:
                pass
    try:
        sent = st6.feed_post(fw, pkt)
    except ms.Full:
        sent = False
    n = st6.db.execute('SELECT COUNT(*) FROM post WHERE f=?', (ff,)).fetchone()[0]
    ok('маленькая группа пишет дальше и ничего не потеряла', sent and n == 21, f'{n} из 21')
    st8 = ms.Store(os.path.join(tmp, 'j.db'))
    ff, fw, _ = st8.feed_new()
    for _ in range(1000):
        st8.feed_post(fw, pkt)
    for _ in range(4):
        _, ew = st8.new_queue()
        for _ in range(80):
            try:
                st8.send(ew, bytes(65536))
            except ms.Full:
                pass
    try:
        sent = st8.feed_post(fw, pkt)
    except ms.Full:
        sent = False
    n = st8.db.execute('SELECT COUNT(*) FROM post WHERE f=?', (ff,)).fetchone()[0]
    ok('письмами нельзя вытеснить чужую группу', sent and n == 1001, f'{n} из 1001')
    ms.MAX_DB_BYTES, ms.FEEDS_TOTAL = db_max, feeds_max

    print('=== 10. старая база переезжает сама ===')
    path = os.path.join(tmp, 'h.db')
    old_db = ms.sqlite3.connect(path)
    old_db.executescript('''CREATE TABLE q(id INTEGER PRIMARY KEY, rh BLOB UNIQUE NOT NULL, wh BLOB UNIQUE NOT NULL, touched INTEGER NOT NULL);
      CREATE TABLE m(seq INTEGER PRIMARY KEY AUTOINCREMENT, mid TEXT UNIQUE NOT NULL, q INTEGER NOT NULL REFERENCES q(id) ON DELETE CASCADE,
        exp INTEGER NOT NULL, vis REAL NOT NULL DEFAULT 0, d BLOB NOT NULL);
      INSERT INTO q VALUES(1, x'01', x'02', 0); INSERT INTO m VALUES(1, 'aaaaaaaaaaaa', 1, 9999999999, 0, zeroblob(4096));''')
    old_db.commit()
    old_db.close()
    st7 = ms.Store(path)
    row = st7.db.execute('SELECT bytes FROM q').fetchone()
    ok('письма на месте, место посчитано', st7.db.execute('SELECT COUNT(*) FROM m').fetchone()[0] == 1 and row[0] == 4096, str(row[0]))

    print('=== 11. бесконечная длина в запечатанном запросе ===')
    try:
        import cryptography  # noqa: F401
        server2, _ = ms.serve(os.path.join(tmp, 'i.db'), mix_key='k', ob_key=os.path.join(tmp, 'ob.key'))
        threading.Thread(target=server2.serve_forever, daemon=True).start()
        hdr = b'{"k":"%s","n":Infinity,"p":"/q/new"}' % ms.base64.b64encode(bytes(32))
        real, ms.Sealer.open = ms.Sealer.open, lambda self, blob, v=1: len(hdr).to_bytes(2, 'big') + hdr
        req = urllib.request.Request('http://127.0.0.1:%d/q/ob' % server2.server_address[1], data=b'x' * 200, headers={'X-Mix-Key': 'k'})
        try:
            urllib.request.urlopen(req, timeout=10)
            code = 200
        except urllib.error.HTTPError as e:
            code = e.code
        except OSError as e:
            code = str(e)
        ms.Sealer.open = real
        ok('отказ 400, а не обрыв', code == 400, str(code))
        server2.shutdown()
    except ImportError:
        print('  пропуск: нет пакета cryptography')

    print('=== 12. по диску почты не видно, какие очереди заведены вместе ===')
    st8 = ms.Store(os.path.join(tmp, 'j.db'))
    toks = [st8.new_queue() for _ in range(40)]
    ids = [st8.db.execute('SELECT id FROM q WHERE rh=?', (ms.token_hash(r),)).fetchone()[0] for r, _ in toks]
    ok('номера очередей не идут подряд', ids != sorted(ids) and min(abs(a - b) for a, b in zip(ids, ids[1:])) > 1000)

    print('=== 13. номера постов у каждой ленты свои ===')
    (f1, w1, _), (f2, w2, _) = st8.feed_new(), st8.feed_new()
    st8.feed_post(w1, b'a' * 4096)
    for _ in range(5):
        st8.feed_post(w2, b'b' * 4096)
    st8.feed_post(w1, b'c' * 4096)
    ok('чужие посты в счёте не видны', [s for s, _ in st8.feed_read([(f1, 0)])[0]['p']] == [1, 2])

    print('=== 14. база выпуска 77 переезжает на новые номера ===')
    path = os.path.join(tmp, 'k.db')
    old_db = ms.sqlite3.connect(path)
    old_db.executescript('''CREATE TABLE q(id INTEGER PRIMARY KEY, rh BLOB UNIQUE NOT NULL, wh BLOB UNIQUE NOT NULL, touched INTEGER NOT NULL);
      CREATE TABLE m(seq INTEGER PRIMARY KEY AUTOINCREMENT, mid TEXT UNIQUE NOT NULL, q INTEGER NOT NULL REFERENCES q(id) ON DELETE CASCADE,
        exp INTEGER NOT NULL, vis REAL NOT NULL DEFAULT 0, d BLOB NOT NULL);
      CREATE TABLE feed(id TEXT PRIMARY KEY, wh BLOB UNIQUE NOT NULL, oh BLOB NOT NULL, bytes INTEGER NOT NULL DEFAULT 0, last INTEGER NOT NULL, trim INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE post(seq INTEGER PRIMARY KEY AUTOINCREMENT, f TEXT NOT NULL REFERENCES feed(id) ON DELETE CASCADE, ts INTEGER NOT NULL, media INTEGER NOT NULL, d BLOB NOT NULL);
      CREATE INDEX post_f ON post(f, seq);''')
    now = int(time.time())
    ra, rb = ms.b64u(b'A' * 32), ms.b64u(b'B' * 32)
    for i, r in ((1, b'A' * 32), (2, b'B' * 32)):
        old_db.execute('INSERT INTO q VALUES(?,?,?,?)', (i, ms.hashlib.sha256(r).digest(), ms.hashlib.sha256(b'w%d' % i).digest(), now))
        old_db.execute('INSERT INTO m(mid, q, exp, d) VALUES(?,?,?,?)', ('%012d' % i, i, now + 9999, bytes([i]) * 4096))
    for name in ('F1', 'F2'):
        old_db.execute('INSERT INTO feed(id, wh, oh, last) VALUES(?,?,?,?)', (name, ms.hashlib.sha256(name.encode()).digest(), ms.hashlib.sha256(b'o').digest(), now))
    for i, name in enumerate(('F1', 'F2', 'F2', 'F1')):
        old_db.execute('INSERT INTO post(f, ts, media, d) VALUES(?,?,0,?)', (name, now, bytes([65 + i]) * 4096))
    old_db.commit()
    old_db.close()
    for again in ('первый запуск', 'второй запуск'):
        st9 = ms.Store(path)
        got = [st9.poll([r])[0] for r in (ra, rb)]
        ok(again + ': каждое письмо у своей очереди', [g[0]['d'][:1] for g in got] == [b'\x01', b'\x02'] and max(st9.db.execute('SELECT id FROM q').fetchall())[0] > 1000)
        ok(again + ': посты на месте, номера прежние', [s for s, _ in st9.feed_read([('F1', 0)])[0]['p']] == [1, 4])
        if again == 'первый запуск':
            st9.db.close()
    st9.feed_post('F2', b'z' * 4096)
    ok('прочитавший всё увидит новый пост', [s for s, _ in st9.feed_read([('F2', 4)])[0]['p']] == [5])
    ok('удаление очереди и ленты уносит содержимое', st9.delete([ra]) == 1 and st9.db.execute('SELECT COUNT(*) FROM m').fetchone()[0] == 1 and st9.feed_del('F1', 'o') and st9.db.execute("SELECT COUNT(*) FROM post WHERE f='F1'").fetchone()[0] == 0)

    print('=== 15. по тегу не узнать, забирает ли хозяин почту ===')
    cap, ms.MAX_QUEUE_MSGS = ms.MAX_QUEUE_MSGS, 4
    (r1, door), (_, plain) = st8.new_queue(), st8.new_queue()
    st8.tag_put('oracle_test', 'o' * 43, door, 'x', 1)
    ok('полная дверь отвечает как обычная', all(st8.send(door, b'j' * 4096) for _ in range(9)) and len(st8.poll([r1])[0]) == 4)
    try:
        for _ in range(9):
            st8.send(plain, b'j' * 4096)
        full = False
    except ms.Full:
        full = True
    ok('в личной очереди отказ остался: отправитель повторит', full)
    ms.MAX_QUEUE_MSGS = cap

    print('=== 16. чужое не стирается, сколько бы ни залили (выпуск 78) ===')
    db_max, feeds_max, mb = ms.MAX_DB_BYTES, ms.FEEDS_TOTAL, 1 << 20

    def store(name, db, feeds):
        ms.MAX_DB_BYTES, ms.FEEDS_TOTAL = db * mb, feeds * mb
        s = ms.Store(os.path.join(tmp, name))
        s.db.execute('PRAGMA synchronous=OFF')
        return s

    def can(fn, *a):
        try:
            return bool(fn(*a))
        except ms.Full:
            return False

    def letters(s, w):
        return s.db.execute('SELECT COUNT(*) FROM m JOIN q ON q.id=m.q WHERE wh=?', (ms.token_hash(w),)).fetchone()[0]

    def posts(s, f):
        return s.db.execute('SELECT COUNT(*) FROM post WHERE f=?', (f,)).fetchone()[0]
    s16 = store('p1.db', 60, 40)                       # те же 6 к 4, что на сервере
    _, vw = s16.new_queue()
    for _ in range(300):
        s16.send(vw, pkt)
    ff, fw, _ = s16.feed_new()
    for _ in range(50):
        s16.feed_post(fw, pkt)
    evil = [s16.feed_new()[1] for _ in range(40)]
    for i in range(12000):
        can(s16.feed_post, evil[i % 40], pkt)
    ok('ленты залиты — все письма на месте, новые идут', letters(s16, vw) == 300 and can(s16.send, vw, pkt), f'{letters(s16, vw)} из 301')
    ok('маленькая группа пишет, новая заводится', can(s16.feed_post, fw, pkt) and can(s16.feed_new) and posts(s16, ff) == 51, f'{posts(s16, ff)} из 51')
    s16 = store('p2.db', 24, 16)
    _, vw = s16.new_queue()
    for _ in range(300):
        s16.send(vw, pkt)
    evil = []
    for _ in range(400):
        try:
            evil.append(s16.new_queue()[1])
            s16.send(evil[-1], bytes(65536))
        except ms.Full:
            break
    ok('много мелких очередей: чужие письма на месте', len(evil) > 50 and letters(s16, vw) == 300, f'{letters(s16, vw)} из 300')
    s16 = store('p3.db', 60, 20)
    ff, fw, _ = s16.feed_new()
    for _ in range(1500):
        s16.feed_post(fw, pkt)
    evil = [s16.feed_new()[1] for _ in range(12)]
    for i in range(8000):
        can(s16.feed_post, evil[i % 12], pkt)
    ok('много средних лент: история чужого канала цела', posts(s16, ff) == 1500, f'{posts(s16, ff)} из 1500')
    ok('канал пишет дальше, теряя по одному своему посту', can(s16.feed_post, fw, pkt) and posts(s16, ff) >= 1499)
    ok('ленты не вышли за свою долю', s16.db.execute('SELECT SUM(bytes) FROM feed').fetchone()[0] <= 20 * mb)
    ms.MAX_DB_BYTES, ms.FEEDS_TOTAL = db_max, feeds_max

    print('=== 17. обрыв посреди переезда не портит счётчик места ===')
    path = os.path.join(tmp, 'p4.db')
    s17 = ms.Store(path)
    _, w17 = s17.new_queue()
    s17.send(w17, pkt)
    s17.db.executescript('DROP TRIGGER m_add; DROP TRIGGER m_del; DROP INDEX q_bytes; ALTER TABLE q DROP COLUMN bytes;')
    s17.db.close()
    real = ms.sqlite3.connect

    class Cut(Exception):
        pass

    class Conn(ms.sqlite3.Connection):
        def execute(self, q, *a):
            if q.startswith('UPDATE q SET bytes=(SELECT'):
                raise Cut()
            return super().execute(q, *a)
    ms.sqlite3.connect = lambda *a, **k: real(*a, factory=Conn, **k)
    try:
        ms.Store(path)
    except Cut:
        pass
    ms.sqlite3.connect = real
    got = ms.Store(path).db.execute('SELECT bytes FROM q').fetchone()[0]
    ok('счётчик посчитан заново', got == 4096, str(got))

    print('=== 18. молчащая очередь не выдаёт, забирают ли из неё почту ===')
    s18 = ms.Store(os.path.join(tmp, 'q18.sqlite3'))
    s18.db.execute('PRAGMA synchronous=OFF')
    r18, w18 = s18.new_queue()
    keep = ms.QUIET_MSGS
    ms.QUIET_MSGS = 8
    ok('пометить может только читатель', s18.hush([w18], True) == 0 and s18.hush([r18], True) == 1)
    first = [s18.send(w18, bytes([i]) * 4096) for i in range(12)]
    kept = s18.poll([r18])[0]
    ok('полна — ответ прежний, принятое цело', all(first) and len(kept) == 8)
    s18.db.close()
    s18 = ms.Store(os.path.join(tmp, 'q18.sqlite3'))
    ok('пометка переживает перезапуск', s18.send(w18, pkt) is True)
    ms.QUIET_MSGS, cap = keep, ms.MAX_QUEUE_MSGS
    ms.MAX_QUEUE_MSGS = 4
    s18.hush([r18], False)
    try:
        s18.send(w18, pkt)
        ok('пометку сняли — отказ снова виден', False)
    except ms.Full:
        ok('пометку сняли — отказ снова виден', True)
    ms.MAX_QUEUE_MSGS = cap
    s18.db.close()
    srv18, _ = ms.serve(os.path.join(tmp, 'q18.sqlite3'), 0, [])
    threading.Thread(target=srv18.serve_forever, daemon=True).start()
    url = 'http://127.0.0.1:%d/q' % srv18.server_address[1]
    st, _ = post('/quiet', {'r': [r18], 'on': 1})
    ok('кривая просьба отвергается', st == 400, st)
    srv18.shutdown()

    print('=== 19. молчащая очередь не выдаёт хозяина ни отказом, ни пропажей, ни временем ===')
    clock = [1.8e9]
    s19 = ms.Store(':memory:', now=lambda: clock[0])

    def code(s, w):
        try:
            return 201 if s.send(w, pkt) else 404
        except ms.Full:
            return 507
    (r1, w1), (r2, w2), (r3, w3) = s19.new_queue(), s19.new_queue(), s19.new_queue()
    s19.hush([r1, r3], True)
    code(s19, w1)
    ok('хозяин удалил молчащую — ответ прежний', s19.delete([r1]) == 1 and code(s19, w1) == 201)
    ok('писем и хозяина у неё больше нет', s19.poll([r1])[1] == [0] and s19.db.execute('SELECT COUNT(*) FROM m').fetchone()[0] == 0)
    ok('обычная удаляется сразу', s19.delete([r2]) == 1 and code(s19, w2) == 404)
    ends = []
    for _ in range(12):
        s19.hush([s19.new_queue()[0]], True)
    marks = [q for q, in s19.db.execute('SELECT id FROM q WHERE quiet=1').fetchall()]
    start = clock[0]
    while marks:
        clock[0] += 12 * 3600
        s19.cleanup()
        left = {q for q, in s19.db.execute('SELECT id FROM q').fetchall()}
        ends += [(clock[0] - start) / 864e2 for q in marks if q not in left]
        marks = [q for q in marks if q in left]
    ok('забытые исчезают не ровно через 30 суток', min(ends) >= 30 and max(ends) <= 61 and len(set(ends)) > 6, sorted(ends))
    old_db, old_feeds = ms.MAX_DB_BYTES, ms.FEEDS_TOTAL
    ms.MAX_DB_BYTES, ms.FEEDS_TOTAL = 4 * 1024 * 1024, 1024 * 1024
    st = ms.Store(':memory:')
    (r1, w1), others = st.new_queue(), [st.new_queue()[1] for _ in range(200)]
    st.hush([r1], True)
    for w in others:
        for _ in range(16):
            if st._letters_free() > 0:
                code(st, w)
    ok('место кончилось — молчащая отвечает как всегда', st._letters_free() <= 0 and code(st, w1) == 201 and code(st, others[0]) == 507)
    ms.MAX_DB_BYTES, ms.FEEDS_TOTAL = old_db, old_feeds
    writes = []
    st = ms.Store(os.path.join(tmp, 'q19.sqlite3'))
    st.db.execute('PRAGMA synchronous=OFF')
    (r1, w1), (r2, w2) = st.new_queue(), st.new_queue()
    st.hush([r1, r2], True)
    keep, ms.QUIET_MSGS = ms.QUIET_MSGS, 64
    for _ in range(64):
        st.send(w1, pkt)
    st.db.set_trace_callback(lambda q: writes.append(q.split('(')[0]) if q.startswith('INSERT INTO m') else None)
    st.send(w1, pkt)
    full = len(writes)
    st.send(w2, pkt)
    ok('полный ящик пишет на диск, как и пустой', 0 < full == len(writes) - full and st.db.execute('SELECT COUNT(*) FROM m').fetchone()[0] == 65, (full, len(writes)))
    ms.QUIET_MSGS = keep

    print('\n' + ('ВСЁ ВЕРНО ✓' if not fails else f'ЕСТЬ ПРОБЛЕМЫ ✗ ({fails})'))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    main()
