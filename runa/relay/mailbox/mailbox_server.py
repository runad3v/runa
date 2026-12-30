#!/usr/bin/env python3
"""runa: почтовый сервер. Анонимные очереди шифртекстов. Только стандартная библиотека и sqlite3.

Слушает 127.0.0.1, наружу его показывает Caddy по пути /q/. Журналов нет. Протокол: docs/08-mailbox-design.md.
Сервер хранит только SHA-256 токенов и шифртексты; адреса клиентов — только в памяти, как HMAC со случайной солью.

Ретранслятор-микс (docs/10-mix-design.md): если задан RUNA_MAILBOX_MIX_KEY, почта принимает от ретранслятора запечатанные
записи (/q/mix) и запечатанные запросы (/q/ob). Ретранслятор видит адрес человека, но не видит, куда он пишет; почта видит,
куда, но не видит, кто. Для этого (и только для этого) нужен пакет cryptography; без него остальное работает как раньше.
"""
import base64
import hashlib
import hmac
import json
import math
import os
import re
import secrets
import sys
import sqlite3
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BUCKETS = (4096, 16384, 65536)
HOUR = 3600
MSG_TTL = 7 * 24 * HOUR
QUEUE_TTL = 30 * 24 * HOUR
MAX_QUEUE_MSGS = 1024
MAX_QUEUE_BYTES = 8 * 1024 * 1024
QUIET_MSGS = 2048                       # молчащая очередь: запас больше, потому что об отказе отправитель не узнает
DEAD = 2                                # q.quiet у удалённой молчащей очереди
MAX_DB_BYTES = int(os.environ.get('RUNA_MAILBOX_MAX_DB', str(512 * 1024 * 1024)))
MAX_QUEUES = 200_000
MAX_POLL_TOKENS = 64
MAX_POLL_BYTES = 256 * 1024
MAX_ACK_IDS = 256
MAX_JSON = 64 * 1024
POLL_SIZES = (8192, 32768, 131072, 400000)   # ответ опроса всегда одного из этих размеров: по трафику не видно, пришло ли что-то
POLL_ITEM = 5500                        # сколько места в ответе занимает одно сообщение 4 КБ (base64 и поля)
SEND_BATCH_MAX = 16                     # пакетная запись: до 16 пакетов по 4 КБ одним запросом
TOKEN_LEN = 43
MIX_DELAY = int(os.environ.get('RUNA_MAILBOX_MIX', '0'))   # случайная задержка сообщения, секунд (задаётся при установке)
LOCAL_SCALE = 20                        # запросы через .onion приходят с 127.0.0.1: это много разных людей
BODY_DEADLINE = 20                      # секунд на всё тело запроса: медленный клиент не держит соединение
MAX_INFLIGHT_PER_IP = 8
LIMITS = {'tag': (30, HOUR), 'tagget': (120, 60), 'feed': (60, HOUR), 'feeddel': (1000, HOUR), 'feedr': (240, 60), 'dir': (120, 60), 'new': (120, HOUR), 'send': (240, 60), 'sendb': (240, 60), 'poll': (240, 60), 'pollb': (240, 60), 'ack': (480, 60), 'del': (60, 60), 'quiet': (120, 60), 'inv': (20, 60), 'txput': (4, HOUR), 'txtake': (60, HOUR)}
TX_TTL = 600                            # перенос на другое устройство: пакет живёт 10 минут и отдаётся один раз
TX_MAX = 4 * 1024 * 1024                # ключи, контакты и история одного человека (Caddy пропускает до 5 МБ)
TX_TOTAL = 64 * 1024 * 1024             # всего в памяти; на диск не попадает
TX_DEADLINE = 180                       # секунд на тело пакета: мобильная сеть бывает медленной
INV_TTL = 600                           # одноразовый код-приглашение живёт 10 минут
INV_SIZE = 2560                         # все приглашения одного размера (уже зашифрованы клиентом); запрос с ним — ровно 4 КБ
MAX_INVITES = 20_000
INV_MISS_LIMIT = 20000                  # промахов на весь сервер за INV_TTL: страховка от ботнета; одному клиенту хватает лимита 'inv'
# --- ретранслятор-микс: запечатанный ящик X25519 + HKDF-SHA256 + ChaCha20-Poly1305 (как seal() в js/chat-core.js) ---
OB_INFO, OB_AAD = b'runa-mix-v1', b'runa-mix-v1'
OB2_INFO = b'runa-mix-v2'               # v2: X25519 + ML-KEM-768, ключ из обоих секретов
KEM_CT = 1088
REC_PLAIN = TOKEN_LEN + 16 + BUCKETS[0]  # одна запись: токен очереди, ключ ответа, пакет 4 КБ
REC = 32 + 12 + REC_PLAIN + 16          # запечатанная: эфемерный ключ, nonce, шифр, метка
REC2 = REC + KEM_CT
MIX_MAX = 2048                          # записей в одной пачке от ретранслятора (все люди за один круг)
OB_MAX = TX_MAX + 16384                 # запечатанный запрос: самый большой — пакет переноса
OBB_ITEM = 65536                        # запрос в пачке опросов от входа (большие вход шлёт по одному)
OBB_ITEMS = 512                         # запросов в одной пачке
OB_PATHS = {'/q/feed/new': 'feed', '/q/feed/keep': 'feed', '/q/feed/del': 'feeddel', '/q/feed/read': 'feedr', '/q/dir/put': 'feed', '/q/dir/get': 'dir', '/q/dir/find': 'dir', '/q/dir/del': 'feed', '/q/tag/put': 'tag', '/q/tag/get': 'tagget', '/q/tag/del': 'tag', '/q/new': 'new', '/q/poll': 'poll', '/q/pollb': 'pollb', '/q/ack': 'ack', '/q/del': 'del', '/q/quiet': 'quiet', '/q/inv/put': 'inv', '/q/inv/take': 'inv',
            '/q/tx/put': 'txput', '/q/tx/take': 'txtake'}    # запись идёт только через /q/mix: иначе её не с чем перемешать
TOKEN_RE = re.compile(r'^[A-Za-z0-9_-]{43}\Z')
# Тег: только латиница, цифры и «_», с буквы, 3–24 знака. Русская «а» и латинская «a» выглядят одинаково — поэтому только латиница.
TAG_RE = re.compile(r'^[a-z][a-z0-9_]{2,23}\Z')
TAG_KEY_LEN = 32 + 1184                # открытый ключ двери: X25519 и ML-KEM-768 — заявку запечатывают обоими
TAG_RESERVED = frozenset({'runa', 'admin', 'support', 'official', 'news', 'help', 'security', 'system', 'root', 'moderator', 'mod', 'owner',
                          'lowvisibility', 'service', 'team', 'staff', 'info', 'bot', 'tor', 'mix'})
TAG_DAYS = (1, 7, 30)                   # сроки тега; «бессрочный» — тот же 30-дневный, клиент продлевает его сам, пока заходит
TAG_HOLD = 7 * 24 * HOUR                # освободившийся тег 7 дней никто не может занять: чтобы не выдать себя за прежнего владельца
MAX_TAGS = 200_000
# Ленты (каналы и группы, docs/11-tags-channels.md). Пакет — те же 4 КБ, пишут его тем же путём, что и в очередь
# (через микс почта не знает, кто писал); первый байт открыт: 3 — сообщение или кусок файла (различить их нельзя), живут 30 дней. Ключи и состав — пока жива лента.
FEED_MEDIA_TTL = 30 * 24 * HOUR
FEED_IDLE = 180 * 24 * HOUR             # ленту, которую 180 дней никто из админов не продлевал, удаляем
FEED_MAX = int(os.environ.get('RUNA_MAILBOX_FEED_MAX', str(300 * 1024 * 1024)))           # на одну ленту
FEEDS_TOTAL = int(os.environ.get('RUNA_MAILBOX_FEEDS_TOTAL', str(8 * 1024 * 1024 * 1024)))  # на все вместе
MAX_FEEDS = 50_000
FEED_PAGES = 1.2                        # пост с индексами занимает на диске больше, чем весит
QUEUE_FLOOR = 64 * 1024                 # столько очередь и лента могут занять, даже когда места почти нет
FEED_FLOOR = 256 * 1024
FEED_SLOTS = 6                          # чтение пачкой: всегда ровно 6 лент (настоящие и пустышки)
FEED_PER = 2                            # и по 2 пакета с каждой — ответ всегда одного размера
FEED_RE = re.compile(r'^[A-Za-z0-9_-]{22}\Z')
DIR_FIND = 20
SAME_NAME = 3                           # одинаковых названий в поиске без проверки — не больше трёх
CONFUSABLE = str.maketrans({'a': 'а', 'e': 'е', 'o': 'о', 'p': 'р', 'c': 'с', 'x': 'х', 'y': 'у', 'k': 'к', 'm': 'м', 't': 'т', 'h': 'н', 'b': 'в',
                            '0': 'о', '3': 'з', '6': 'б', 'r': 'г', 'u': 'и', 'n': 'п', 'ё': 'е', 'й': 'и'})


def ob_path_ok(path):
    return isinstance(path, str) and path in OB_PATHS


def norm_name(name):
    """Название для сравнения: строчные, без пробелов и знаков, похожие латинские буквы — как русские."""
    return ''.join(ch for ch in name.lower().translate(CONFUSABLE) if ch.isalnum())[:64]
MID_RE = re.compile(r'^[0-9a-f]{12}\Z')


def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b'=').decode()


def token_hash(tok):
    return hashlib.sha256(base64.urlsafe_b64decode(tok + '=')).digest()


def door_key_ok(x):
    if not isinstance(x, str) or len(x) != 1624:
        return False
    try:
        return len(base64.b64decode(x, validate=True)) == TAG_KEY_LEN
    except ValueError:
        return False


def valid_token(t):
    return isinstance(t, str) and bool(TOKEN_RE.match(t))


def round_up_hour(t):
    return int(math.ceil(t / HOUR) * HOUR)     # точное время в базе не храним


def inflight_max(ip, mix):
    return MAX_INFLIGHT_PER_IP * (LOCAL_SCALE if mix or ip == '127.0.0.1' else 1)


class Full(Exception):
    pass


class Store:
    def __init__(self, path, now=time.time):
        self.now, self.lock = now, threading.Lock()
        self.db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        for pragma in ('journal_mode=TRUNCATE', 'synchronous=NORMAL', 'secure_delete=ON', 'foreign_keys=ON'):
            self.db.execute('PRAGMA ' + pragma)
        self.db.executescript('''
          CREATE TABLE IF NOT EXISTS q(id INTEGER PRIMARY KEY, rh BLOB UNIQUE NOT NULL, wh BLOB UNIQUE NOT NULL, touched INTEGER NOT NULL);
          CREATE TABLE IF NOT EXISTS m(seq INTEGER PRIMARY KEY AUTOINCREMENT, mid TEXT UNIQUE NOT NULL,
            q INTEGER NOT NULL REFERENCES q(id) ON DELETE CASCADE, exp INTEGER NOT NULL, vis REAL NOT NULL DEFAULT 0, d BLOB NOT NULL);
          CREATE INDEX IF NOT EXISTS m_q ON m(q, seq);
          CREATE INDEX IF NOT EXISTS m_exp ON m(exp);
          CREATE INDEX IF NOT EXISTS q_t ON q(touched);
          CREATE TABLE IF NOT EXISTS tag(t TEXT PRIMARY KEY, oh BLOB, w TEXT, x TEXT, exp INTEGER NOT NULL, hold INTEGER NOT NULL DEFAULT 0);
          CREATE TABLE IF NOT EXISTS feed(id TEXT PRIMARY KEY, wh BLOB UNIQUE NOT NULL, oh BLOB NOT NULL, bytes INTEGER NOT NULL DEFAULT 0,
            last INTEGER NOT NULL, trim INTEGER NOT NULL DEFAULT 0);
          CREATE TABLE IF NOT EXISTS dir(t TEXT PRIMARY KEY, oh BLOB NOT NULL, f TEXT NOT NULL, name TEXT NOT NULL, norm TEXT NOT NULL, card TEXT NOT NULL,
            listed INTEGER NOT NULL, review INTEGER NOT NULL DEFAULT 0, exp INTEGER NOT NULL);
          CREATE INDEX IF NOT EXISTS dir_norm ON dir(norm);
          CREATE INDEX IF NOT EXISTS tag_w ON tag(w);
        ''')
        self._renumber()
        if 'bytes' not in [r[1] for r in self.db.execute('PRAGMA table_info(q)')]:
            self.db.execute('BEGIN IMMEDIATE')
            try:
                self.db.execute('ALTER TABLE q ADD COLUMN bytes INTEGER NOT NULL DEFAULT 0')
                self.db.execute('UPDATE q SET bytes=(SELECT COALESCE(SUM(LENGTH(d)),0) FROM m WHERE m.q=q.id)')
                self.db.execute('COMMIT')
            except BaseException:
                self.db.execute('ROLLBACK')
                raise
        if 'quiet' not in [r[1] for r in self.db.execute('PRAGMA table_info(q)')]:
            self.db.execute('ALTER TABLE q ADD COLUMN quiet INTEGER NOT NULL DEFAULT 0')
        self.db.executescript('''
          CREATE INDEX IF NOT EXISTS q_bytes ON q(bytes);
          CREATE TRIGGER IF NOT EXISTS m_add AFTER INSERT ON m BEGIN UPDATE q SET bytes=bytes+LENGTH(NEW.d) WHERE id=NEW.q; END;
          CREATE TRIGGER IF NOT EXISTS m_del AFTER DELETE ON m BEGIN UPDATE q SET bytes=bytes-LENGTH(OLD.d) WHERE id=OLD.q; END;
        ''')
        self._feeds_count()

    def _renumber(self):
        """Номера подряд выдавали бы по одному диску, какие очереди заведены вместе, то есть кто с кем знаком, а сквозные номера
        постов показывали бы читателю любой ленты общую активность. Номера очередей случайные, посты считает каждая лента своя."""
        post = '''CREATE TABLE IF NOT EXISTS post(id INTEGER PRIMARY KEY, f TEXT NOT NULL REFERENCES feed(id) ON DELETE CASCADE,
            seq INTEGER NOT NULL, ts INTEGER NOT NULL, media INTEGER NOT NULL, d BLOB NOT NULL)'''
        if 'next' not in [r[1] for r in self.db.execute('PRAGMA table_info(feed)')]:
            self.db.execute('PRAGMA foreign_keys=OFF')
            self.db.execute('BEGIN IMMEDIATE')
            try:
                self.db.execute('ALTER TABLE feed ADD COLUMN next INTEGER NOT NULL DEFAULT 0')
                for old, in self.db.execute('SELECT id FROM q').fetchall():
                    new = secrets.randbits(62)
                    self.db.execute('UPDATE q SET id=? WHERE id=?', (new, old))
                    self.db.execute('UPDATE m SET q=? WHERE q=?', (new, old))
                if self.db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='post'").fetchone():
                    # читатели помнят последний сквозной номер: каждая лента продолжает счёт с него
                    self.db.execute('UPDATE feed SET next=(SELECT COALESCE(MAX(seq),0) FROM sqlite_sequence WHERE name=?)', ('post',))
                    self.db.execute('DROP INDEX IF EXISTS post_f')
                    self.db.execute('ALTER TABLE post RENAME TO post_old')
                    self.db.execute(post)
                    for seq, in self.db.execute('SELECT seq FROM post_old').fetchall():
                        self.db.execute('INSERT INTO post(id, f, seq, ts, media, d) SELECT ?, f, seq, ts, media, d FROM post_old WHERE seq=?', (secrets.randbits(62), seq))
                    self.db.execute('DROP TABLE post_old')
                self.db.execute('COMMIT')
            except BaseException:
                self.db.execute('ROLLBACK')
                raise
            self.db.execute('PRAGMA foreign_keys=ON')
        self.db.execute(post)
        self.db.execute('CREATE UNIQUE INDEX IF NOT EXISTS post_f ON post(f, seq)')

    # Место. Чужого почта не стирает никогда. Письмам и лентам — своя доля базы, а когда доля кончается, перестают расти самые большие
    # очереди и ленты: залить базу можно, только заведя десятки тысяч мелких, и даже тогда уже принятое цело.
    def _used(self):
        # свободные страницы не считаем: файл sqlite не сжимается сам, иначе сервер заблокировался бы навсегда
        pages = self.db.execute('PRAGMA page_count').fetchone()[0] - self.db.execute('PRAGMA freelist_count').fetchone()[0]
        return pages * self.db.execute('PRAGMA page_size').fetchone()[0]

    def _db_full(self):
        return self._used() >= MAX_DB_BYTES

    def _feeds_count(self):
        self.feeds_used = self.db.execute('SELECT COALESCE(SUM(bytes),0) FROM feed').fetchone()[0]

    @staticmethod
    def _feeds_max():
        return min(FEEDS_TOTAL, MAX_DB_BYTES // 2)

    def _feeds_free(self):
        return 0 if self._db_full() else self._feeds_max() - self.feeds_used

    def _letters_max(self):
        return MAX_DB_BYTES - int(self._feeds_max() * FEED_PAGES)

    def _letters_free(self):
        return MAX_DB_BYTES - self._used() - max(0, int((self._feeds_max() - self.feeds_used) * FEED_PAGES))

    def _tight(self):
        """Последняя восьмая доли писем: новым тегам и каналам её не отдаём."""
        return self._letters_free() < self._letters_max() // 8

    @staticmethod
    def _cap(free, share, top, floor):
        """До скольких байт может вырасти одна очередь или лента: свободна четверть доли — до обычного предела, дальше всё меньше."""
        low, mid = max(1, share // 8), min(top, floor * 4)
        cap = mid + (top - mid) * (free - low) // low if free > low else floor + (mid - floor) * free // low
        return max(floor, min(top, cap))

    def _feed_trim(self, f, used, limit):
        while used > limit:
            last, cut = None, 0
            for seq, n in self.db.execute('SELECT seq, LENGTH(d) FROM post WHERE f=? ORDER BY seq LIMIT 64', (f,)).fetchall():
                if used - cut <= limit:
                    break
                last, cut = seq, cut + n
            if last is None:
                break
            self.db.execute('DELETE FROM post WHERE f=? AND seq<=?', (f, last))   # номера у лент свои: без f=? стёрлись бы и чужие посты
            used -= cut
            self.feeds_used -= cut
            self.db.execute('UPDATE feed SET trim=1, bytes=? WHERE id=?', (used, f))
        return used

    def _dir_drop(self, where, arg):
        """Канал уходит из каталога — его тег придержан, как и тег человека."""
        for t, in self.db.execute('SELECT t FROM dir WHERE ' + where, (arg,)).fetchall():
            self.db.execute('DELETE FROM dir WHERE t=?', (t,))
            self.db.execute('INSERT OR REPLACE INTO tag(t, oh, w, x, exp, hold) VALUES(?,NULL,NULL,NULL,?,?)', (t, round_up_hour(self.now()), round_up_hour(self.now() + TAG_HOLD)))

    def new_queue(self):
        r, w = secrets.token_bytes(32), secrets.token_bytes(32)
        with self.lock:
            if self.db.execute('SELECT COUNT(*) FROM q').fetchone()[0] >= MAX_QUEUES or self._letters_free() <= 0:
                raise Full()
            self.db.execute('INSERT INTO q(id, rh, wh, touched) VALUES(?,?,?,?)',
                            (secrets.randbits(62), hashlib.sha256(r).digest(), hashlib.sha256(w).digest(), round_up_hour(self.now())))
        return b64u(r), b64u(w)

    def _swallow(self, qid, data):
        """Письму нет места, но ответ «принято». Кладём и сразу убираем: без записи на диск полный ящик отвечал бы в пять раз быстрее."""
        self.db.execute('BEGIN')
        try:
            self.db.execute('DELETE FROM m WHERE seq=?', (self._put(qid, data),))
        finally:
            self.db.execute('COMMIT')
        return True

    def _put(self, qid, data):
        vis = self.now() + secrets.randbelow(MIX_DELAY * 1000 + 1) / 1000 if MIX_DELAY else 0
        return self.db.execute('INSERT INTO m(mid, q, exp, vis, d) VALUES(?,?,?,?,?)', (secrets.token_hex(6), qid, round_up_hour(self.now() + MSG_TTL), vis, data)).lastrowid

    def send(self, w_token, data):
        with self.lock:
            row = self.db.execute('SELECT id, quiet, bytes FROM q WHERE wh=?', (token_hash(w_token),)).fetchone()
            if not row:
                return False
            qid, quiet, total = row
            if quiet == DEAD:
                return self._swallow(qid, data)
            mute = quiet or self.db.execute('SELECT 1 FROM tag WHERE w=?', (w_token,)).fetchone()
            n = self.db.execute('SELECT COUNT(*) FROM m WHERE q=?', (qid,)).fetchone()[0]
            free = self._letters_free()
            if n >= (QUIET_MSGS if quiet else MAX_QUEUE_MSGS) or total + len(data) > self._cap(free, self._letters_max(), MAX_QUEUE_BYTES, QUEUE_FLOOR):
                # по отказу отправитель узнавал бы, забирает ли хозяин почту, то есть в сети ли он. Дверь тега знает кто угодно,
                # остальные такие очереди (открытый ящик, «осторожный» контакт) хозяин помечает сам
                if mute:
                    return self._swallow(qid, data)
                raise Full()
            if free <= 0:
                if mute:
                    return self._swallow(qid, data)
                raise Full()
            self._put(qid, data)
        return True

    def poll(self, tokens, limit=0):
        out, gone, more, size = [], [], False, 0
        now = self.now()
        with self.lock:
            for i, t in enumerate(tokens):
                row = self.db.execute('SELECT id, touched FROM q WHERE rh=?', (token_hash(t),)).fetchone()
                if not row:
                    gone.append(i)
                    continue
                if row[1] < round_up_hour(now):          # отметка часовая: пишем раз в час, а не на каждом опросе
                    self.db.execute('UPDATE q SET touched=? WHERE id=?', (round_up_hour(now), row[0]))
                if more:
                    continue
                for mid, d in self.db.execute('SELECT mid, d FROM m WHERE q=? AND exp>? AND vis<=? ORDER BY seq', (row[0], now, now)):
                    if (size + len(d) > MAX_POLL_BYTES or (limit and len(out) >= limit)) and out:
                        more = True
                        break
                    size += len(d)
                    out.append({'q': i, 'id': mid, 'd': bytes(d)})
        return out, gone, more

    def ack(self, r_token, ids):
        with self.lock:
            row = self.db.execute('SELECT id FROM q WHERE rh=?', (token_hash(r_token),)).fetchone()
            if not row:
                return 0
            n = 0
            for mid in ids:                    # чужое сообщение удалить нельзя: проверяем очередь
                n += self.db.execute('DELETE FROM m WHERE q=? AND mid=?', (row[0], mid)).rowcount
            return n

    def hush(self, tokens, on):
        with self.lock:
            return sum(self.db.execute('UPDATE q SET quiet=? WHERE rh=?', (int(on), token_hash(t))).rowcount for t in tokens)

    def delete(self, tokens):
        n = 0
        with self.lock:
            for t in tokens:
                rh = token_hash(t)
                row = self.db.execute('SELECT id FROM q WHERE rh=? AND quiet=1', (rh,)).fetchone()
                n += self._bury(row[0], self.now() + secrets.randbelow(QUEUE_TTL)) if row else self.db.execute('DELETE FROM q WHERE rh=?', (rh,)).rowcount
        return n

    def _bury(self, qid, until):
        """Молчащая очередь не исчезает сразу: по 404 отправитель увидел бы, когда хозяин зашёл. Писем и хозяина у неё больше нет,
        а «принято» она отвечает ещё случайный срок."""
        self.db.execute('DELETE FROM m WHERE q=?', (qid,))
        return self.db.execute('UPDATE q SET rh=?, quiet=?, touched=? WHERE id=?', (secrets.token_bytes(32), DEAD, round_up_hour(until), qid)).rowcount

    # ---------- теги: тег → «дверь» (адрес ящика для заявок и открытый ключ, которым их запечатывают). Кто владелец — не знаем:
    # хранится только хэш секрета владельца, им тег продлевают и снимают.
    def tag_put(self, t, o, w, x, days):
        now, oh = self.now(), hashlib.sha256(o.encode()).digest()
        with self.lock:
            if self.db.execute('SELECT 1 FROM dir WHERE t=?', (t,)).fetchone():   # у людей и каналов теги общие
                return 409
            row = self.db.execute('SELECT oh, exp, hold FROM tag WHERE t=?', (t,)).fetchone()
            if row:
                mine = row[0] is not None and hmac.compare_digest(row[0], oh)
                if row[0] is not None and not mine and row[1] > now:
                    return 409
                if not mine and (row[2] > now or (row[0] is not None and row[1] <= now)):   # срок вышел, а уборки ещё не было
                    return 423
            elif self.db.execute('SELECT COUNT(*) FROM tag').fetchone()[0] >= MAX_TAGS or self._tight():
                raise Full()
            self.db.execute('INSERT OR REPLACE INTO tag(t, oh, w, x, exp, hold) VALUES(?,?,?,?,?,0)', (t, oh, w, x, round_up_hour(now + days * 24 * HOUR)))
        return 201

    def tag_get(self, t):
        with self.lock:
            row = self.db.execute('SELECT w, x FROM tag WHERE t=? AND oh IS NOT NULL AND exp>?', (t, self.now())).fetchone()
        return row

    def tag_del(self, t, o):
        oh = hashlib.sha256(o.encode()).digest()
        with self.lock:
            row = self.db.execute('SELECT oh FROM tag WHERE t=?', (t,)).fetchone()
            if not row or row[0] is None or not hmac.compare_digest(row[0], oh):
                return False
            self.db.execute('UPDATE tag SET oh=NULL, w=NULL, x=NULL, hold=? WHERE t=?', (round_up_hour(self.now() + TAG_HOLD), t))
        return True

    # ---------- ленты ----------
    def feed_new(self):
        f, w, o = b64u(secrets.token_bytes(16)), b64u(secrets.token_bytes(32)), b64u(secrets.token_bytes(32))
        with self.lock:
            if self.db.execute('SELECT COUNT(*) FROM feed').fetchone()[0] >= MAX_FEEDS or self._feeds_free() <= 0:
                raise Full()
            self.db.execute('INSERT INTO feed(id, wh, oh, last) VALUES(?,?,?,?)', (f, hashlib.sha256(w.encode()).digest(), hashlib.sha256(o.encode()).digest(), round_up_hour(self.now())))
        return f, w, o

    def _feed_owned(self, f, o):
        row = self.db.execute('SELECT oh FROM feed WHERE id=?', (f,)).fetchone()
        return bool(row) and hmac.compare_digest(row[0], hashlib.sha256(o.encode()).digest())

    def feed_post(self, w, data):
        """Запись в ленту по токену записи. Нет такой ленты — False (как «нет очереди»). Места мало — старое уходит первым."""
        if len(data) != BUCKETS[0]:
            return False
        wh = hashlib.sha256(w.encode()).digest()
        with self.lock:
            row = self.db.execute('SELECT id, bytes FROM feed WHERE wh=?', (wh,)).fetchone()
            if not row:
                return False
            f, used = row
            free = self._feeds_free()
            cap = self._cap(free, self._feeds_max(), FEED_MAX, min(FEED_MAX, FEED_FLOOR))
            if used + len(data) > cap:              # расти нельзя, но писать можно: новый пост встаёт на место своего же старого
                used = self._feed_trim(f, used, max(min(used, FEED_MAX), cap) - len(data))
            elif free < len(data):
                raise Full()
            self.db.execute('UPDATE feed SET next=next+1 WHERE id=?', (f,))
            self.db.execute('INSERT INTO post(id, f, seq, ts, media, d) VALUES(?,?,(SELECT next FROM feed WHERE id=?),?,?,?)', (secrets.randbits(62), f, f, round_up_hour(self.now()), 1 if data[:1] == b'\x03' else 0, data))
            self.db.execute('UPDATE feed SET bytes=?, last=? WHERE id=?', (used + len(data), round_up_hour(self.now()), f))
            self.feeds_used += len(data)
        return True

    def feed_read(self, slots):
        """slots: [(лента, после какого номера)], от одной (дорожки Tor: каждая лента своей цепочкой) до FEED_SLOTS. На каждую — до FEED_PER пакетов; есть ли ещё; срезалось ли старое."""
        out = []
        with self.lock:
            for f, after in slots:
                live = self.db.execute('SELECT trim FROM feed WHERE id=?', (f,)).fetchone()
                rows = self.db.execute('SELECT seq, d FROM post WHERE f=? AND seq>? ORDER BY seq LIMIT ?', (f, after, FEED_PER + 1)).fetchall() if live else []
                out.append({'p': [[seq, d] for seq, d in rows[:FEED_PER]], 'more': len(rows) > FEED_PER, 'gone': not live, 'trim': bool(live and live[0])})
        return out

    def feed_keep(self, f, o, w2=None):
        """Владелец продлевает ленту; с w2 — меняет токен записи (удалил админа или участника группы)."""
        with self.lock:
            if not self._feed_owned(f, o):
                return False
            self.db.execute('UPDATE feed SET last=?, trim=0 WHERE id=?', (round_up_hour(self.now()), f))
            if w2:
                self.db.execute('UPDATE feed SET wh=? WHERE id=?', (hashlib.sha256(w2.encode()).digest(), f))
            self.db.execute('UPDATE dir SET exp=? WHERE f=?', (round_up_hour(self.now() + FEED_IDLE), f))
        return True

    def feed_del(self, f, o):
        with self.lock:
            if not self._feed_owned(f, o):
                return False
            self.db.execute('DELETE FROM feed WHERE id=?', (f,))
            self._feeds_count()
            self._dir_drop('f=?', f)
        return True

    # ---------- каталог публичных каналов: тег, название, карточка (в ней ключ — канал публичный, читать может любой) ----------
    def dir_put(self, t, o, f, name, card, listed):
        now, oh, nm = self.now(), hashlib.sha256(o.encode()).digest(), norm_name(name)
        with self.lock:
            if not self._feed_owned(f, o):
                return 403
            if self.db.execute('SELECT 1 FROM tag WHERE t=? AND (oh IS NOT NULL OR hold>?)', (t, now)).fetchone():
                return 409
            row = self.db.execute('SELECT oh, norm, review FROM dir WHERE t=?', (t,)).fetchone()
            if row and not hmac.compare_digest(row[0], oh):
                return 409
            if not row and (self.db.execute('SELECT COUNT(*) FROM dir').fetchone()[0] >= MAX_TAGS or self._tight()):
                raise Full()
            review = row[2] if row and row[1] == nm else 0
            if not review and listed and nm and self.db.execute('SELECT COUNT(*) FROM dir WHERE norm=? AND t<>? AND listed=1 AND review=0', (nm, t)).fetchone()[0] >= SAME_NAME:
                review = 1                       # четвёртый канал с тем же названием — в поиск только после проверки владельцем сервера
            self.db.execute('INSERT OR REPLACE INTO dir(t, oh, f, name, norm, card, listed, review, exp) VALUES(?,?,?,?,?,?,?,?,?)',
                            (t, oh, f, name, nm, card, 1 if listed else 0, review, round_up_hour(now + FEED_IDLE)))
        return 202 if review else 201

    def dir_get(self, t):
        with self.lock:
            row = self.db.execute('SELECT card FROM dir WHERE t=? AND exp>?', (t, self.now())).fetchone()
        return row[0] if row else None

    def dir_find(self, q):
        q = q.strip().lower().lstrip('@')
        nq = norm_name(q)
        if not nq and not TAG_RE.match(q or '-'):
            return []
        with self.lock:
            rows = self.db.execute("SELECT card FROM dir WHERE listed=1 AND review=0 AND exp>? AND (t=? OR (?<>'' AND norm LIKE ? ESCAPE '\\')) ORDER BY (t=?) DESC, LENGTH(norm) LIMIT ?",
                                   (self.now(), q, nq, nq.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%', q, DIR_FIND)).fetchall()
        return [r[0] for r in rows]

    def dir_del(self, t, o):
        with self.lock:
            row = self.db.execute('SELECT oh FROM dir WHERE t=?', (t,)).fetchone()
            if not row or not hmac.compare_digest(row[0], hashlib.sha256(o.encode()).digest()):
                return False
            self._dir_drop('t=?', t)
        return True

    def cleanup(self):
        now = self.now()
        with self.lock:
            for f, in self.db.execute('SELECT id FROM feed WHERE last<=?', (now - FEED_IDLE,)).fetchall():
                self.db.execute('DELETE FROM feed WHERE id=?', (f,))
                self._dir_drop('f=?', f)
            old = self.db.execute('SELECT f, SUM(LENGTH(d)) FROM post WHERE media=1 AND ts<=? GROUP BY f', (now - FEED_MEDIA_TTL,)).fetchall()
            self.db.execute('DELETE FROM post WHERE media=1 AND ts<=?', (now - FEED_MEDIA_TTL,))
            for f, n in old:
                self.db.execute('UPDATE feed SET bytes=MAX(0, bytes-?) WHERE id=?', (n, f))
            self._feeds_count()
            self._dir_drop('exp<=?', now)
            self.db.execute('UPDATE tag SET oh=NULL, w=NULL, x=NULL, hold=exp+? WHERE oh IS NOT NULL AND exp<=?', (TAG_HOLD, now))
            self.db.execute('DELETE FROM tag WHERE oh IS NULL AND hold<=?', (now,))
            self.db.execute('DELETE FROM m WHERE exp<=?', (now,))
            for qid, in self.db.execute('SELECT id FROM q WHERE touched<=? AND quiet=1', (now - QUEUE_TTL,)).fetchall():
                self._bury(qid, now - QUEUE_TTL + HOUR + secrets.randbelow(QUEUE_TTL))
            self.db.execute('DELETE FROM q WHERE touched<=?', (now - QUEUE_TTL,))
            self.db.execute('UPDATE m SET vis=0 WHERE vis>0 AND vis<=?', (now,))   # точное время задержки не храним


class Sealer:
    """Ключ почты для запечатанных записей. Закрытая часть лежит в папке состояния службы, открытая вшивается в сайт
    (turn-config.json, поле mix.mpk) и попадает под подпись выпуска: ретранслятор подменить её не может."""

    def __init__(self, path):
        from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey
        self.priv = X25519PrivateKey.from_private_bytes(self._secret(path, 32))
        self.pub = self.priv.public_key().public_bytes_raw()
        self.kem = self.kpub = None
        try:
            from cryptography.hazmat.primitives.asymmetric.mlkem import MLKEM768PrivateKey
            self.kem = MLKEM768PrivateKey.from_seed_bytes(self._secret(path + '.kem', 64))
            self.kpub = self.kem.public_key().public_bytes_raw()
            self.kpub_hash = hashlib.sha256(self.kpub).digest()
        except (ImportError, AttributeError):
            pass

    @staticmethod
    def _secret(path, n):
        if os.path.exists(path):
            return open(path, 'rb').read()
        raw = secrets.token_bytes(n)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'wb') as f:
            f.write(raw)
        return raw

    @staticmethod
    def version(n, rec=False):
        if rec:
            return 2 if n == REC2 else 1
        return 2 if n >= 32 + KEM_CT + 12 + 16 and (n - 32 - KEM_CT - 28) % 4096 == 0 else 1

    def open(self, blob, v=1):
        """Открытый текст или None. Чужое и битое неотличимо: ответ вызывающему одинаковый."""
        from cryptography.exceptions import InvalidTag
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PublicKey
        from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
        from cryptography.hazmat.primitives.kdf.hkdf import HKDF
        head = 32 + (KEM_CT if v == 2 else 0)
        if len(blob) < head + 12 + 16 or (v == 2 and not self.kem):
            return None
        ep, kc, nonce, ct = bytes(blob[:32]), bytes(blob[32:head]), bytes(blob[head:head + 12]), bytes(blob[head + 12:])
        try:
            ss = self.priv.exchange(X25519PublicKey.from_public_bytes(ep))
            if v == 2:
                ss += self.kem.decapsulate(kc)
                info = OB2_INFO + ep + kc + self.pub + self.kpub_hash
            else:
                info = OB_INFO + ep + self.pub
            key = HKDF(hashes.SHA256(), 32, None, info).derive(ss)
            return ChaCha20Poly1305(key).decrypt(nonce, ct, OB2_INFO if v == 2 else OB_AAD)
        except (InvalidTag, ValueError):
            return None

    @staticmethod
    def reply(key, plain, v=1):
        from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
        nonce = secrets.token_bytes(12)
        return nonce + ChaCha20Poly1305(key).encrypt(nonce, plain, OB2_INFO if v == 2 else OB_AAD)


class TorExits:
    """Открытый список выходных узлов Tor (его публикует сам Tor Project). Нужен только чтобы честно сказать клиенту
    «ты пришёл через tor» — например, через Orbot в режиме VPN. Ни ip, ни ответ нигде не сохраняются."""
    URL = 'https://check.torproject.org/torbulkexitlist'

    def __init__(self):
        self.ips, self.ok = frozenset(), False

    def refresh(self):
        try:
            with urllib.request.urlopen(self.URL, timeout=30) as r:
                text = r.read(4_000_000).decode('ascii', 'replace')
            ips = frozenset(x.strip() for x in text.splitlines() if x.strip() and not x.startswith('#'))
            if len(ips) > 100:
                self.ips, self.ok = ips, True
        except (OSError, ValueError):
            pass

    def check(self, ip, host=''):
        if host.split(':')[0].endswith('.onion'):
            return True
        return (ip in self.ips) if self.ok else None


class Invites:
    """Одноразовые приглашения: только в памяти, на диск не попадают и пропадают при перезапуске.
    Ключ — хэш от id, сам id выводится клиентом из кода медленной функцией: сервер кода не знает.
    Содержимое зашифровано ключом из того же кода, сервер видит только шум одного размера."""

    def __init__(self, now=time.time):
        self.now, self.items, self.misses, self.lock = now, {}, [], threading.Lock()

    def _sweep(self, now):
        for k in [k for k, (exp, _) in self.items.items() if exp <= now]:
            del self.items[k]
        self.misses = [t for t in self.misses if t > now - INV_TTL]

    def put(self, tok, data):
        now = self.now()
        with self.lock:
            self._sweep(now)
            k = token_hash(tok)
            if k in self.items or len(self.items) >= MAX_INVITES:
                return False
            self.items[k] = (now + INV_TTL, data)
            return True

    def take(self, tok):
        """None — нет такого; False — слишком много промахов (перебор), попробовать позже."""
        now = self.now()
        with self.lock:
            self._sweep(now)
            if len(self.misses) >= INV_MISS_LIMIT:
                return False
            item = self.items.pop(token_hash(tok), None)
            if item is None:
                self.misses.append(now)
                return None
            return item[1]


class Transfers:
    """Перенос на другое устройство: зашифрованный пакет лежит только в памяти, 10 минут, отдаётся один раз.
    Ключ — 120 случайных бит из кода на экране старого устройства. Сервер его не знает и подобрать не может,
    даже если сохранит пакет навсегда."""

    def __init__(self, now=time.time):
        self.now, self.items, self.lock = now, {}, threading.Lock()

    def _sweep(self, now):
        for k in [k for k, (exp, _) in self.items.items() if exp <= now]:
            del self.items[k]

    def put(self, tok, data):
        now = self.now()
        with self.lock:
            self._sweep(now)
            k = token_hash(tok)
            if k in self.items:
                return 409
            if sum(len(d) for _, d in self.items.values()) + len(data) > TX_TOTAL:
                return 507
            self.items[k] = (now + TX_TTL, data)
            return 201

    def take(self, tok):
        now = self.now()
        with self.lock:
            self._sweep(now)
            item = self.items.pop(token_hash(tok), None)
            return item[1] if item else None


class Limiter:
    """Счётчики в памяти по HMAC адреса со случайной солью процесса: сам адрес нигде не лежит."""

    def __init__(self, now=time.time):
        self.now, self.salt, self.hits, self.lock = now, secrets.token_bytes(32), {}, threading.Lock()

    def allow(self, ip, action):
        limit, window = LIMITS[action]
        if ip == '127.0.0.1':
            limit *= LOCAL_SCALE
        key = (hmac.new(self.salt, ip.encode(), hashlib.sha256).digest()[:16], action)
        t = self.now()
        with self.lock:
            start, n = self.hits.get(key, (t, 0))
            if t - start >= window:
                start, n = t, 0
            if n >= limit:
                self.hits[key] = (start, n)
                return False
            self.hits[key] = (start, n + 1)
            if len(self.hits) > 50000:
                self.hits = {k: v for k, v in self.hits.items() if t - v[0] < HOUR}
        return True


def make_handler(store, limiter, origins, busy, invites=None, exits=None, transfers=None, sealer=None, mix_key=None):
    invites = invites or Invites()
    transfers = transfers or Transfers()
    exits = exits or TorExits()
    inflight, inflight_lock = {}, threading.Lock()

    class H(BaseHTTPRequestHandler):
        _np = False
        protocol_version = 'HTTP/1.1'
        server_version = 'srv'                  # в заголовке Server не видно, что это руна
        sys_version = ''

        def version_string(self):
            return 'srv'
        timeout = 15
        _ob = None                             # идёт запрос, пришедший внутри запечатанного: {'body', 'token', 'out'}

        def log_message(self, *a):             # журнала нет намеренно
            pass

        def log_request(self, *a):
            pass

        def log_error(self, *a):
            pass

        def _send(self, code, obj=None, extra=None, raw=None):
            body = raw if raw is not None else b'' if obj is None else json.dumps(obj, separators=(',', ':')).encode()
            if self._ob is not None:           # ответ уйдёт запечатанным внутри /q/ob, а не в сеть
                self._ob['out'] = (code, body)
                return
            self.send_response(code)
            self.send_header('Content-Type', 'application/octet-stream' if raw is not None else 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            origin = self.headers.get('Origin')
            if self._lane_null():                      # Tor Browser прячет адрес страницы, а сверяет ответ с настоящим: только «*»
                self.send_header('Access-Control-Allow-Origin', '*')
            elif origin in origins:
                self.send_header('Access-Control-Allow-Origin', origin)
                self.send_header('Vary', 'Origin')
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def _fail(self, code):
            if self._ob is None:
                self.close_connection = True   # тело могло остаться непрочитанным
            self._send(code, {'e': code})

        def _tok(self):
            return self._ob['token'] if self._ob is not None else self.headers.get('X-Q-Token')

        def _ip(self):
            xff = self.headers.get('X-Forwarded-For')
            return xff.split(',')[-1].strip() if xff else self.client_address[0]

        def _body(self, limit, deadline=BODY_DEADLINE):
            if self._ob is not None:
                return self._ob['body'] if len(self._ob['body']) <= limit else None
            if self.headers.get('Transfer-Encoding'):
                return None
            try:
                n = int(self.headers.get('Content-Length', '0'))
            except ValueError:
                return None
            if n < 0 or n > limit:
                return None
            return self._read_body(n, deadline)

        def _read_body(self, n, seconds=BODY_DEADLINE):
            deadline, parts = time.monotonic() + seconds, []
            while n > 0:
                left = deadline - time.monotonic()
                if left <= 0:
                    return None
                self.connection.settimeout(min(left, self.timeout))
                chunk = self.rfile.read1(min(n, 65536))
                if not chunk:
                    return None
                parts.append(chunk)
                n -= len(chunk)
            return b''.join(parts)

        def _json(self):
            raw = self._body(MAX_JSON)
            if raw is None:
                return None
            try:
                d = json.loads(raw)
            except (ValueError, RecursionError):
                return None
            return d if isinstance(d, dict) else None

        def _lane_null(self):
            # Tor Browser при запросе с одного .onion на другой шлёт «Origin: null» — не раскрывает адрес страницы.
            # Пускаем его только с дорожек: метку X-Runa-Lane ставит Caddy почты на порту дорожек и стирает на всех остальных.
            return self.headers.get('Origin') == 'null' and self.headers.get('X-Runa-Lane') == '1'

        def _origin_ok(self):
            o = self.headers.get('Origin')
            return o is None or o in origins or self._lane_null()

        def do_OPTIONS(self):
            if not self.path.startswith('/q/') or not self._origin_ok():
                return self._fail(403)
            self._send(204, None, {'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'X-Q-Token, Content-Type', 'Access-Control-Max-Age': '600'})

        def do_GET(self):
            if self.path == '/q/tor':
                return self._send(200, {'tor': exits.check(self._ip(), self.headers.get('Host', ''))})
            if self.path == '/q/obkey' and sealer:  # открытый ключ почты для запечатанных записей (не секрет)
                return self._send(200, dict({'k': base64.b64encode(sealer.pub).decode()}, **({'kk': base64.b64encode(sealer.kpub).decode()} if sealer.kpub else {})))
            if self.path != '/q/health':
                return self._fail(404)
            self._send(200, {'ok': True, 'v': 1})

        def _from_mix(self):
            return bool(sealer and mix_key) and hmac.compare_digest((self.headers.get('X-Mix-Key') or '').encode(), mix_key.encode())

        def do_POST(self):
            ip, mix = self._ip(), self._from_mix()
            with inflight_lock:
                if inflight.get(ip, 0) >= inflight_max(ip, mix):
                    over = True
                else:
                    over = False
                    inflight[ip] = inflight.get(ip, 0) + 1
            if over:
                return self._fail(429)
            try:
                self._route()
            except Full:
                self._fail(507)
            except (sqlite3.Error, OSError):
                self.close_connection = True
            finally:
                with inflight_lock:
                    inflight[ip] -= 1
                    if not inflight[ip]:
                        del inflight[ip]

        def _store_slot(self):
            """Общие места занимаем только на работу с базой, когда тело уже прочитано."""
            if not busy.acquire(blocking=False):
                self._fail(503)
                return False
            return True

        def _route(self):
            if self.path in ('/q/mix', '/q/ob', '/q/obb'):     # только от ретранслятора: у него общий с почтой секрет
                if not self._from_mix():
                    return self._fail(404 if not (sealer and mix_key) else 403)
                return self._do_mix() if self.path == '/q/mix' else self._do_ob() if self.path == '/q/ob' else self._do_obb()
            action = {'/q/feed/new': 'feed', '/q/feed/keep': 'feed', '/q/feed/del': 'feeddel', '/q/feed/read': 'feedr', '/q/dir/put': 'feed', '/q/dir/get': 'dir', '/q/dir/find': 'dir', '/q/dir/del': 'feed', '/q/tag/put': 'tag', '/q/tag/get': 'tagget', '/q/tag/del': 'tag', '/q/new': 'new', '/q/send': 'send', '/q/sendb': 'sendb', '/q/poll': 'poll', '/q/pollb': 'pollb', '/q/ack': 'ack', '/q/del': 'del', '/q/quiet': 'quiet',
                      '/q/inv/put': 'inv', '/q/inv/take': 'inv', '/q/tx/put': 'txput', '/q/tx/take': 'txtake'}.get(self.path)
            if not action:
                return self._fail(404)
            if not self._origin_ok():
                return self._fail(403)
            if not limiter.allow(self._ip(), action):
                return self._fail(429)
            self._dispatch(action)

        def _dispatch(self, action):
            if action in ('tag', 'tagget'):
                return self._do_tag()
            if action in ('feed', 'feeddel', 'feedr', 'dir'):
                return self._do_feed()
            if action == 'inv':
                return self._do_inv_put() if self.path.endswith('/put') else self._do_inv_take()
            if action in ('txput', 'txtake'):           # раздельные лимиты: забрать пакет нельзя «выбрать» за всех
                return self._do_tx_put() if action == 'txput' else self._do_tx_take()
            getattr(self, '_do_' + action)()     # внутри: сначала чтение тела, потом база

        def _locked(self, fn):
            if not self._store_slot():
                return None
            try:
                return fn()
            finally:
                busy.release()

        def _do_new(self):
            if self._body(0) is None:
                return self._fail(413)
            res = self._locked(store.new_queue)
            if res:
                self._send(201, {'r': res[0], 'w': res[1]})

        def _do_mix(self):
            """Пачка запечатанных записей от ретранслятора: записи разных людей за один круг, перемешанные. Каждую открываем
            своим ключом и кладём в очередь. Ответ на запись — 8 байт HMAC(ключ ответа из записи, код): прочтёт только автор."""
            data = self._body(MIX_MAX * REC2)
            if data is None or not data:
                return self._fail(413)
            size = REC2 if len(data) % REC2 == 0 else REC
            if len(data) % size or len(data) > MIX_MAX * size:
                return self._fail(413)
            v = Sealer.version(size, rec=True)
            items = []
            for o in range(0, len(data), size):
                plain = sealer.open(data[o:o + size], v)
                if plain is None or len(plain) != REC_PLAIN:
                    items.append(None)
                    continue
                items.append((plain[:TOKEN_LEN].decode('ascii', 'replace'), plain[TOKEN_LEN:TOKEN_LEN + 16], plain[TOKEN_LEN + 16:]))

            def work():
                out = []
                for it in items:
                    if it is None:
                        out.append(secrets.token_bytes(8))
                        continue
                    tok, rk, pkt = it
                    try:
                        code = 201 if valid_token(tok) and (store.send(tok, pkt) or store.feed_post(tok, pkt)) else 404   # пустышка — запись в несуществующую очередь
                    except Full:
                        code = 507
                    out.append(hmac.new(rk, str(code).encode(), hashlib.sha256).digest()[:8])
                return out
            res = self._locked(work)
            if res is not None:
                self._send(200, raw=b''.join(res))

        def _do_ob(self):
            """Запечатанный запрос (опрос, новая очередь, приглашение…): внутри — путь, токен, тело и ключ для ответа.
            Ретранслятор видит только размер. Ответ шифруется ключом из запроса и дополняется до 4 КБ."""
            st, raw = self._ob_one(self._body(OB_MAX + KEM_CT))
            if st != 200:
                return self._fail(st)
            self._send(200, raw=raw)

        def _do_obb(self):
            """Пачка запечатанных запросов от входа за один круг: [длина 4][запрос]… → [код 2][длина 4][ответ]… в том же
            порядке. Одно соединение на всех вместо одного на человека; разбор каждого — как у /q/ob."""
            data = self._body(OBB_ITEMS * (OBB_ITEM + 4))
            if not data:
                return self._fail(413 if data is None else 400)
            items, o = [], 0
            while o < len(data):
                n = int.from_bytes(data[o:o + 4], 'big') if o + 4 <= len(data) else -1
                if not 0 < n <= OBB_ITEM or o + 4 + n > len(data) or len(items) >= OBB_ITEMS:
                    return self._fail(400)
                items.append(data[o + 4:o + 4 + n])
                o += 4 + n
            out = []
            for it in items:
                try:
                    st, raw = self._ob_one(it)
                except Exception:                 # один сломанный запрос не роняет пачку чужих
                    st, raw = 500, b''
                out.append(st.to_bytes(2, 'big') + len(raw).to_bytes(4, 'big') + raw)
            self._send(200, raw=b''.join(out))

        def _ob_one(self, data):
            if not data:
                return 400, b''
            v = Sealer.version(len(data))
            plain = sealer.open(data, v)
            if plain is None or len(plain) < 2:
                return 400, b''
            n = int.from_bytes(plain[:2], 'big')
            try:
                hdr = json.loads(plain[2:2 + n])
                key = base64.b64decode(hdr['k'])
                size = int(hdr.get('n', 0))
                path = hdr['p']
            except (ValueError, KeyError, TypeError, OverflowError):
                return 400, b''
            if len(key) != 32 or not ob_path_ok(path) or not 0 <= size <= len(plain) - 2 - n:
                return 400, b''
            self._ob = {'body': plain[2 + n:2 + n + size], 'token': hdr.get('t'), 'out': None}
            saved = self.path
            self.path = path
            try:
                try:
                    self._dispatch(OB_PATHS[path])
                except Full:
                    self._ob['out'] = (507, b'{"e":507}')
                code, body = self._ob['out'] or (500, b'')
            finally:
                self._ob, self.path = None, saved
            inner = code.to_bytes(2, 'big') + len(body).to_bytes(4, 'big') + body
            inner += bytes(-len(inner) % 4096)
            return 200, Sealer.reply(key, inner, v)

        def _do_send(self):
            tok = self.headers.get('X-Q-Token')
            if not valid_token(tok):
                return self._fail(400)
            data = self._body(BUCKETS[-1])
            if data is None or len(data) not in BUCKETS:
                return self._fail(413)
            res = self._locked(lambda: (store.send(tok, data) or store.feed_post(tok, data),))
            if res is None:
                return
            if not res[0]:
                return self._send(404, {'e': 404})
            self._send(201, {})

        def _do_sendb(self):
            """Пакетная запись: клиент шлёт ровно столько пакетов, сколько у него слотов в такте (настоящие и шум),
            поэтому размер запроса не зависит от того, пишет ли человек. Тело: [токен 43 байта][пакет 4096 байт] × n."""
            unit = TOKEN_LEN + BUCKETS[0]
            data = self._body(SEND_BATCH_MAX * unit)
            if data is None or not data or len(data) % unit:
                return self._fail(413)
            items = []
            for o in range(0, len(data), unit):
                tok = data[o:o + TOKEN_LEN].decode('ascii', 'replace')
                if not valid_token(tok):
                    return self._fail(400)
                items.append((tok, data[o + TOKEN_LEN:o + unit]))

            def work():
                out = []
                for tok, d in items:
                    try:
                        out.append(201 if store.send(tok, d) or store.feed_post(tok, d) else 404)
                    except Full:
                        out.append(507)
                return out
            res = self._locked(work)
            if res is not None:
                self._send(200, {'s': res})

        def _do_poll(self):
            res, limit = self._poll_work()
            if res:
                for m in res[0]:
                    m['d'] = base64.b64encode(m['d']).decode()
                self._send(200, self._padded({'m': res[0], 'gone': res[1], 'more': res[2]}, limit))

        def _do_pollb(self):
            """Тот же опрос, но ответ двоичный: [длина заголовка 4][заголовок JSON][пакеты подряд][нули до размера].
            Размер ответа зависит только от n (под n полных пакетов), а не от того, пришло ли что-то. Без base64 — на четверть меньше."""
            res, limit = self._poll_work()
            if not res:
                return
            head = json.dumps({'m': [{'q': m['q'], 'id': m['id'], 'l': len(m['d'])} for m in res[0]], 'gone': res[1], 'more': res[2]}, separators=(',', ':')).encode()
            body = len(head).to_bytes(4, 'big') + head + b''.join(m['d'] for m in res[0])
            room = -(-(limit * (BUCKETS[0] + 8) + 1024) // 4096) * 4096 if limit and not self._np else 0
            target = room if len(body) <= room else -(-len(body) // 4096) * 4096
            self._send(200, raw=body + bytes(target - len(body)))

        def _poll_work(self):
            d = self._json()
            toks = d.get('r') if d else None
            if not isinstance(toks, list) or not 1 <= len(toks) <= MAX_POLL_TOKENS or not all(valid_token(t) for t in toks):
                self._fail(400)
                return None, 0
            self._np = d.get('np') is True       # дорожки Tor: почта и так знает, что в её очередях, — набивка не нужна
            acks = d.get('a', [])                 # подтверждения едут внутри опроса: отдельного запроса «я что-то получил» нет
            limit = d.get('n', 0)
            if not isinstance(limit, int) or isinstance(limit, bool) or not 0 <= limit <= 1000 or not isinstance(acks, list) or len(acks) > MAX_POLL_TOKENS:
                self._fail(400)
                return None, 0
            total = 0
            for item in acks:
                if not isinstance(item, list) or len(item) != 2 or not valid_token(item[0]) or not isinstance(item[1], list) \
                        or not all(isinstance(i, str) and MID_RE.match(i) for i in item[1]):
                    self._fail(400)
                    return None, 0
                total += len(item[1])
            if total > 2 * MAX_ACK_IDS:
                self._fail(400)
                return None, 0

            def work():
                for t, ids in acks:
                    store.ack(t, ids)
                return store.poll(toks, limit)
            return self._locked(work), limit

        @staticmethod
        def _padded(obj, limit=0):
            # Клиент с лимитом n всегда получает ответ, в который влезли бы n полных сообщений: размер зависит только
            # от его настройки скорости, а не от того, пришло ли ему что-то. Без лимита — ближайшая из POLL_SIZES.
            n = len(json.dumps(obj, separators=(',', ':'))) + 7
            room = -(-(limit * POLL_ITEM + 300) // 4096) * 4096 if limit else 0
            target = room if n <= room else next((s for s in POLL_SIZES if s >= n), n)
            obj['_'] = 'x' * (target - n)
            return obj

        def _do_ack(self):
            d = self._json()
            ids = d.get('ids') if d else None
            if not d or not valid_token(d.get('r')) or not isinstance(ids, list) or not 1 <= len(ids) <= MAX_ACK_IDS \
                    or not all(isinstance(i, str) and MID_RE.match(i) for i in ids):
                return self._fail(400)
            res = self._locked(lambda: (store.ack(d['r'], ids),))
            if res:
                self._send(200, {'n': res[0]})

        def _do_tx_put(self):
            tok = self._tok()
            if not valid_token(tok):
                return self._fail(400)
            data = self._body(TX_MAX, TX_DEADLINE)
            if data is None or len(data) < 64:
                return self._fail(413)
            code = transfers.put(tok, data)
            if code != 201:
                return self._fail(code)
            self._send(201, {})

        def _do_tx_take(self):
            tok = self._tok()
            if not valid_token(tok) or self._body(0) is None:
                return self._fail(400)
            data = transfers.take(tok)
            if data is None:
                return self._send(404, {'e': 404})
            self._send(200, raw=data)

        def _do_tag(self):
            d = self._json()
            t = d.get('t') if d else None
            if not isinstance(t, str) or not TAG_RE.match(t):
                return self._fail(400)
            if self.path.endswith('/get'):
                row = self._locked(lambda: (store.tag_get(t),))
                if row is None:
                    return
                found = row[0]
                # ответ одного размера: по нему не видно, есть ли такой тег
                return self._send(200, self._padded({'w': found[0], 'x': found[1]} if found else {'w': None}))
            o = d.get('o')
            if not valid_token(o):
                return self._fail(400)
            if self.path.endswith('/del'):
                res = self._locked(lambda: (store.tag_del(t, o),))
                if res is None:
                    return
                return self._send(200 if res[0] else 404, {})
            w, x, days = d.get('w'), d.get('x'), d.get('days')
            if t in TAG_RESERVED:
                return self._send(423, {'e': 'reserved'})
            if not valid_token(w) or not door_key_ok(x) or days not in TAG_DAYS:
                return self._fail(400)
            res = self._locked(lambda: (store.tag_put(t, o, w, x, days),))
            if res is not None:
                self._send(res[0], {})

        def _do_feed(self):
            d = self._json()
            if d is None:
                return self._fail(400)
            op = self.path[2:]
            if op == '/feed/new':
                res = self._locked(store.feed_new)
                return res and self._send(201, {'f': res[0], 'w': res[1], 'o': res[2]})
            if op == '/feed/read':
                slots = d.get('s')
                if not isinstance(slots, list) or not 1 <= len(slots) <= FEED_SLOTS or not all(isinstance(x, list) and len(x) == 2 and isinstance(x[0], str) and FEED_RE.match(x[0]) and isinstance(x[1], int) and 0 <= x[1] < 2 ** 53 for x in slots):
                    return self._fail(400)
                res = self._locked(lambda: (store.feed_read([tuple(x) for x in slots]),))
                if res is None:
                    return
                for r in res[0]:
                    r['p'] = [[seq, base64.b64encode(blob).decode()] for seq, blob in r['p']]
                # размер зависит только от числа лент в запросе: место под FEED_PER полных пакетов на каждую
                return self._send(200, self._padded({'r': res[0]}, len(slots) * FEED_PER))
            if op == '/dir/get':
                t = d.get('t')
                if not isinstance(t, str) or not TAG_RE.match(t):
                    return self._fail(400)
                res = self._locked(lambda: (store.dir_get(t),))
                return res and self._send(200, self._padded({'c': res[0]}))
            if op == '/dir/find':
                q = d.get('q')
                if not isinstance(q, str) or not 1 <= len(q) <= 64:
                    return self._fail(400)
                res = self._locked(lambda: (store.dir_find(q),))
                return res and self._send(200, self._padded({'c': res[0]}, 8))
            f, o = d.get('f'), d.get('o')
            if not isinstance(f, str) or not FEED_RE.match(f) or not valid_token(o):
                return self._fail(400)
            if op == '/feed/keep':
                w2 = d.get('w2')
                if w2 is not None and not valid_token(w2):
                    return self._fail(400)
                res = self._locked(lambda: (store.feed_keep(f, o, w2),))
                return res and self._send(200 if res[0] else 403, {})
            if op == '/feed/del':
                res = self._locked(lambda: (store.feed_del(f, o),))
                return res and self._send(200 if res[0] else 403, {})
            t = d.get('t')
            if not isinstance(t, str) or not TAG_RE.match(t):
                return self._fail(400)
            if op == '/dir/del':
                res = self._locked(lambda: (store.dir_del(t, o),))
                return res and self._send(200 if res[0] else 403, {})
            name, card, listed = d.get('name'), d.get('card'), d.get('listed')
            if t in TAG_RESERVED:
                return self._send(423, {'e': 'reserved'})
            if not isinstance(name, str) or not 1 <= len(name) <= 64 or not isinstance(card, str) or len(card) > 8192 or not isinstance(listed, bool):
                return self._fail(400)
            res = self._locked(lambda: (store.dir_put(t, o, f, name.strip(), card, listed),))
            if res is not None:
                self._send(res[0], {})

        def _do_inv_put(self):
            d = self._json()
            if not d or not valid_token(d.get('id')) or not isinstance(d.get('d'), str):
                return self._fail(400)
            try:
                data = base64.b64decode(d['d'], validate=True)
            except ValueError:
                return self._fail(400)
            if len(data) != INV_SIZE:
                return self._fail(413)
            if not invites.put(d['id'], data):
                return self._fail(409)
            self._send(201, {})

        def _do_inv_take(self):
            d = self._json()
            if not d or not valid_token(d.get('id')):
                return self._fail(400)
            data = invites.take(d['id'])
            if data is False:
                return self._fail(429)
            # ответ одного размера: по трафику не видно, нашёлся код или нет
            self._send(200, self._padded({'d': base64.b64encode(data).decode() if data else None}))

        def _do_del(self):
            d = self._json()
            toks = d.get('r') if d else None
            if not isinstance(toks, list) or not 1 <= len(toks) <= MAX_POLL_TOKENS or not all(valid_token(t) for t in toks):
                return self._fail(400)
            res = self._locked(lambda: (store.delete(toks),))
            if res:
                self._send(200, {'n': res[0]})

        def _do_quiet(self):
            d = self._json()
            toks = d.get('r') if d else None
            if not isinstance(toks, list) or not 1 <= len(toks) <= MAX_POLL_TOKENS or not all(valid_token(t) for t in toks) or not isinstance(d.get('on'), bool):
                return self._fail(400)
            res = self._locked(lambda: (store.hush(toks, d['on']),))
            if res:
                self._send(200, {'n': res[0]})

    return H


def serve(db_path, port=0, origins=(), now=time.time, exits=None, mix_key=None, ob_key=None):
    store = Store(db_path, now)
    sealer = None
    if mix_key:                                # ретранслятор включён: нужен ключ почты (и пакет cryptography)
        sealer = Sealer(ob_key or os.path.join(os.path.dirname(os.path.abspath(db_path)), 'ob.key'))
    server = ThreadingHTTPServer(('127.0.0.1', port), make_handler(store, Limiter(now), set(origins), threading.BoundedSemaphore(32), Invites(now), exits, Transfers(now), sealer, mix_key))
    server.daemon_threads = True
    return server, store


def main():
    scale = int(os.environ.get('RUNA_MAILBOX_LIMIT_SCALE', '1'))   # только для тестов
    for k, (n, w) in list(LIMITS.items()):
        LIMITS[k] = (n * scale, w)
    state = os.environ.get('STATE_DIRECTORY', '.').split(':')[0]
    db = os.environ.get('RUNA_MAILBOX_DB', os.path.join(state, 'mailbox.sqlite3'))
    origins = [o.strip().rstrip('/') for o in os.environ.get('RUNA_MAILBOX_ORIGINS', '').split(',') if o.strip()]
    exits = TorExits()
    mix_key = os.environ.get('RUNA_MAILBOX_MIX_KEY', '').strip() or None   # общий секрет с ретранслятором; пусто — ретранслятор выключен
    server, store = serve(db, int(os.environ.get('RUNA_MAILBOX_PORT', '8788')), origins, exits=exits, mix_key=mix_key)

    def tor_list():                            # список узлов Tor обновляем раз в 3 часа (не вышло — через 10 минут); в тестах выключено
        while os.environ.get('RUNA_MAILBOX_TOR_LIST', '1') != '0':
            exits.refresh()
            time.sleep(3 * HOUR if exits.ok else 600)
    threading.Thread(target=tor_list, daemon=True).start()

    def sweep():
        while True:
            time.sleep(60)
            try:
                store.cleanup()
            except sqlite3.Error:
                pass
    threading.Thread(target=sweep, daemon=True).start()
    server.serve_forever()


def admin(argv):
    """Команды владельца сервера для публичных каналов. Посты частных каналов и групп прочитать нельзя — их можно только удалить.
      review                — каналы, ждущие проверки (больше трёх одинаковых названий)
      approve <тег>         — пустить в поиск
      delist <тег>          — убрать из поиска (по тегу и ссылке канал остаётся)
      delete <тег>          — удалить канал целиком: ленту, карточку и тег"""
    state = os.environ.get('STATE_DIRECTORY', '.').split(':')[0]
    store = Store(os.environ.get('RUNA_MAILBOX_DB', os.path.join(state, 'mailbox.sqlite3')))
    cmd, arg = (argv + [None, None])[:2]
    if cmd == 'review':
        for t, name in store.db.execute('SELECT t, name FROM dir WHERE review=1 ORDER BY t'):
            print(f'@{t}	{name}')
    elif cmd in ('approve', 'delist', 'delete') and arg:
        t = arg.lstrip('@')
        if cmd == 'approve':
            n = store.db.execute('UPDATE dir SET review=0 WHERE t=?', (t,)).rowcount
        elif cmd == 'delist':
            n = store.db.execute('UPDATE dir SET listed=0 WHERE t=?', (t,)).rowcount
        else:
            row = store.db.execute('SELECT f FROM dir WHERE t=?', (t,)).fetchone()
            n = 1 if row else 0
            store._dir_drop('t=?', t)
            if row:
                store.db.execute('DELETE FROM feed WHERE id=?', (row[0],))
        print('готово' if n else 'нет такого канала')
    else:
        print(admin.__doc__)


if __name__ == '__main__':
    if sys.argv[1:2] == ['admin']:
        admin(sys.argv[2:])
    else:
        main()
