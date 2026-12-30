#!/usr/bin/env python3
"""runa: ретранслятор-микс. Только стандартная библиотека. Ставится на ОТДЕЛЬНЫЙ сервер, у другого хостера.

Зачем. Почтовый сервер видел сразу и адрес человека (IP), и то, в чьи очереди он пишет: по этому строится граф «кто с кем».
Ретранслятор делит это знание на двоих:
  • руна шлёт сюда записи, запечатанные открытым ключом ПОЧТЫ. Ретранслятор видит IP, но не может их прочитать;
  • раз в круг (около секунды) он перемешивает записи всех людей и отдаёт почте одной пачкой. Почта видит, в какую
    очередь легла запись, но не знает, от кого она: все записи приходят с ретранслятора.
Опрос и остальные запросы идут сквозь него запечатанными так же. Пока ретранслятор и почта не сговорились (разные хостеры,
лучше разные люди), ни один из них не знает, кто кому пишет. Честные границы — docs/10-mix-design.md.

Слушает 127.0.0.1, наружу его показывает Caddy по пути /r/. Журналов нет. Адреса людей — только в памяти, как HMAC со случайной
солью (для лимитов). Переменные: RUNA_MIX_UPSTREAM (адрес почты, например https://lowvisibility.net/q), RUNA_MIX_KEY (общий
секрет с почтой: у неё он в RUNA_MAILBOX_MIX_KEY), RUNA_MIX_ORIGINS (адреса сайта через запятую), RUNA_MIX_PORT, RUNA_MIX_ROUND.
"""
import bisect
import hashlib
import hmac
import http.client
import ipaddress
import json
import os
import secrets
import threading
import time
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

REC = 4215                               # запечатанная запись: 32 (ключ) + 12 + 43 (токен) + 16 (ключ ответа) + 4096 + 16
REC2 = REC + 1088                        # v2: плюс шифртекст ML-KEM-768
BATCH_MAX = 16                           # записей в одном запросе человека (за такт он шлёт ровно 5)
UP_MAX = 2048                            # записей в одной пачке для почты
OB_MAX = 4 * 1024 * 1024 + 16384 + 1088         # запечатанный запрос: самый большой — пакет переноса на другое устройство
TAG = 8
LIMITS = {'x': (240, 60), 'o': (480, 60)}   # на один адрес: записей-запросов и прочих запросов в минуту
TOR_LIMITS = {'x': (6000, 60), 'o': (12000, 60)}   # выход Tor: за одним адресом много людей, каждый — 40 тактов в минуту
WAIT = 25                                # секунд ждём круг и ответ почты
OBB_ITEM = 65536                         # запрос до этого размера едет к почте пачкой за круг, больше — отдельно
INFLIGHT, INFLIGHT_BIG, TOR_SCALE = 32, 2, 20   # запросов с одного адреса сразу: всего и больших; у выхода Tor — в 20 раз больше всего и вдвое больших
BIG_GRACE, BIG_SPEED = 20, 8192           # большое тело после первых 20 с должно идти не медленнее 8 КБ/с: мест для них мало
BIG_TOTAL = 32 * 1024 * 1024             # больших тел в памяти сразу, со всех адресов
OBB_ITEMS = 512                          # запросов в одной пачке
OB_WAIT = 200                            # секунд ждём ответ почты на запрос (пакет переноса бывает большим)
rng = secrets.SystemRandom()


class Limiter:
    """Счётчики по HMAC адреса со случайной солью процесса: сам адрес нигде не лежит."""

    def __init__(self, now=time.time):
        self.now, self.salt, self.hits, self.lock = now, secrets.token_bytes(32), {}, threading.Lock()

    def allow(self, ip, action, tor=False):
        limit, window = (TOR_LIMITS if tor else LIMITS)[action]
        key = (hmac.new(self.salt, ip.encode(), hashlib.sha256).digest()[:16], action)
        t = self.now()
        with self.lock:
            start, n = self.hits.get(key, (t, 0))
            if t - start >= window:
                start, n = t, 0
            if n >= limit:
                return False
            self.hits[key] = (start, n + 1)
            if len(self.hits) > 50000:
                self.hits = {k: v for k, v in self.hits.items() if t - v[0] < 3600}
        return True


class Gate:
    """Сколько запросов держим сразу: у службы 128 МБ памяти, а тело переноса — 4 МБ, и слать его можно бесконечно долго."""

    def __init__(self):
        self.salt, self.n, self.big, self.total, self.lock = secrets.token_bytes(32), {}, {}, 0, threading.Lock()

    def enter(self, ip, size, tor=False):
        k = hmac.new(self.salt, ip.encode(), hashlib.sha256).digest()[:16]
        with self.lock:
            if self.n.get(k, 0) >= INFLIGHT * (TOR_SCALE if tor else 1):
                return None
            if size > OBB_ITEM:
                if self.big.get(k, 0) >= INFLIGHT_BIG * (2 if tor else 1) or self.total + size > BIG_TOTAL:
                    return None
                self.big[k] = self.big.get(k, 0) + 1
                self.total += size
            self.n[k] = self.n.get(k, 0) + 1
        return k, size

    def leave(self, ticket):
        k, size = ticket
        with self.lock:
            for box in (self.n, self.big) if size > OBB_ITEM else (self.n,):
                box[k] -= 1
                if not box[k]:
                    del box[k]
            if size > OBB_ITEM:
                self.total -= size


class Upstream:
    """Почта. На каждый запрос новое соединение: просто и без общего состояния между потоками."""

    def __init__(self, url, key):
        u = urllib.parse.urlsplit(url.rstrip('/'))
        self.tls, self.host, self.port, self.base, self.key = u.scheme == 'https', u.hostname, u.port, u.path, key

    def post(self, path, body, timeout=20):
        cls = http.client.HTTPSConnection if self.tls else http.client.HTTPConnection
        c = cls(self.host, self.port, timeout=timeout)
        try:
            c.request('POST', self.base + path, body=body, headers={'X-Mix-Key': self.key, 'Content-Type': 'application/octet-stream'})
            r = c.getresponse()
            return r.status, r.read()
        finally:
            c.close()


class Mixer:
    """Круг: всё, что люди прислали за это время, перемешивается и уходит почте одной пачкой. Порядок и то, какие записи
    пришли вместе в одном запросе, почта не видит."""

    def __init__(self, up, round_s=1.0):
        self.up, self.round, self.pending, self.lock, self.stop = up, round_s, [], threading.Lock(), False
        threading.Thread(target=self._loop, daemon=True).start()

    def submit(self, records):
        job = {'out': [None] * len(records), 'left': len(records), 'ev': threading.Event()}
        with self.lock:
            for i, rec in enumerate(records):
                self.pending.append((rec, job, i))
        return job['out'] if job['ev'].wait(WAIT) and all(x is not None for x in job['out']) else None

    def _loop(self):
        while not self.stop:
            time.sleep(self.round * (0.75 + rng.random() * 0.5))     # сам круг тоже не тикает ровно
            with self.lock:
                items, self.pending = self.pending, []
            rng.shuffle(items)
            groups = {}
            for it in items:
                groups.setdefault(len(it[0]), []).append(it)
            for part in (g[o:o + UP_MAX] for g in groups.values() for o in range(0, len(g), UP_MAX)):
                tags = None
                try:
                    st, data = self.up.post('/mix', b''.join(x[0] for x in part))
                    if st == 200 and len(data) == TAG * len(part):
                        tags = [data[i * TAG:(i + 1) * TAG] for i in range(len(part))]
                except (OSError, http.client.HTTPException):
                    tags = None
                for n, (_, job, i) in enumerate(part):
                    if tags:
                        job['out'][i] = tags[n]
                    job['left'] -= 1
                    if job['left'] == 0:
                        job['ev'].set()


class ObBatcher:
    """Опросы и прочие запечатанные запросы за круг (~0,25 с) уходят почте одной пачкой (/q/obb), перемешанными: одно
    соединение на всех вместо одного на человека. Почта старая и /q/obb не знает — шлём по одному, как раньше."""

    def __init__(self, up, round_s=0.25):
        self.up, self.round, self.pending, self.lock, self.stop, self.off_until = up, round_s, [], threading.Lock(), False, 0.0
        threading.Thread(target=self._loop, daemon=True).start()

    def submit(self, data):
        job = {'data': data, 'out': None, 'ev': threading.Event()}
        with self.lock:
            self.pending.append(job)
        return job['out'] if job['ev'].wait(OB_WAIT) else None

    def _loop(self):
        while not self.stop:
            time.sleep(self.round * (0.75 + rng.random() * 0.5))
            with self.lock:
                items, self.pending = self.pending, []
            rng.shuffle(items)
            for o in range(0, len(items), OBB_ITEMS):
                threading.Thread(target=self._flush, args=(items[o:o + OBB_ITEMS],), daemon=True).start()

    def _single(self, job):
        try:
            job['out'] = self.up.post('/ob', job['data'], timeout=OB_WAIT)
        except (OSError, http.client.HTTPException):
            job['out'] = None
        job['ev'].set()

    def _flush(self, part):
        if time.time() < self.off_until:            # почта не знает /q/obb: по одному, раз в 10 минут пробуем снова
            for job in part:
                threading.Thread(target=self._single, args=(job,), daemon=True).start()
            return
        res = None
        try:
            st, data = self.up.post('/obb', b''.join(len(j['data']).to_bytes(4, 'big') + j['data'] for j in part), timeout=OB_WAIT)
            if st == 404:
                self.off_until = time.time() + 600
                return self._flush(part)
            if st == 200:
                res, o = [], 0
                for _ in part:
                    if o + 6 > len(data):
                        res = None
                        break
                    code, n = int.from_bytes(data[o:o + 2], 'big'), int.from_bytes(data[o + 2:o + 6], 'big')
                    if o + 6 + n > len(data):
                        res = None
                        break
                    res.append((code, data[o + 6:o + 6 + n]))
                    o += 6 + n
                if res is not None and o != len(data):
                    res = None
        except (OSError, http.client.HTTPException):
            res = None
        for i, job in enumerate(part):
            job['out'] = res[i] if res else None
            job['ev'].set()


class TorExits:
    """Открытый список выходов Tor (его публикует Tor Project). Только чтобы честно сказать человеку «ты пришёл через tor»:
    при включённом миксе почта его адреса не видит, а вход видит. Ни адрес, ни ответ нигде не сохраняются."""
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

    def check(self, ip):
        return (ip in self.ips) if self.ok else None


class RuNets:
    """Российские диапазоны адресов (ru-nets.txt, база DB-IP). Только чтобы руна честно показала «ip открыт»
    или «за vpn»: ответ — одно да/нет, адрес нигде не сохраняется."""

    def __init__(self, path=None):
        self.v4, self.v6 = ([], []), ([], [])
        path = path or os.environ.get('RUNA_MIX_RU_NETS') or os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ru-nets.txt')
        try:
            rows = []
            for line in open(path, encoding='ascii'):
                if line.strip() and not line.startswith('#'):
                    a, b = (ipaddress.ip_address(x) for x in line.split())
                    rows.append((a.version, int(a), int(b)))
        except (OSError, ValueError):
            rows = []
        for ver, a, b in sorted(rows):
            box = self.v4 if ver == 4 else self.v6
            box[0].append(a)
            box[1].append(b)
        self.ok = bool(rows)

    def check(self, ip):
        if not self.ok:
            return None
        try:
            a = ipaddress.ip_address(ip)
        except ValueError:
            return None
        if a.version == 6 and a.ipv4_mapped:
            a = a.ipv4_mapped
        starts, ends = self.v4 if a.version == 4 else self.v6
        i = bisect.bisect_right(starts, int(a)) - 1
        return i >= 0 and int(a) <= ends[i]


def make_handler(mixer, up, limiter, origins, exits=None, ru=None, obb=None):
    exits = exits or TorExits()
    ru, gate = ru or RuNets(), Gate()

    class H(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'
        timeout = 30

        def log_message(self, *a):             # журнала нет намеренно
            pass

        def log_request(self, *a):
            pass

        def log_error(self, *a):
            pass

        def version_string(self):
            return 'srv'

        def _send(self, code, body=b'', ctype='application/octet-stream', extra=None):
            self.send_response(code)
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            origin = self.headers.get('Origin')
            if origin in origins:
                self.send_header('Access-Control-Allow-Origin', origin)
                self.send_header('Vary', 'Origin')
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def _ip(self):
            xff = self.headers.get('X-Forwarded-For')
            return xff.split(',')[-1].strip() if xff else self.client_address[0]

        def _size(self, limit):
            if self.headers.get('Transfer-Encoding'):
                return None
            try:
                n = int(self.headers.get('Content-Length', '0'))
            except ValueError:
                return None
            return n if 0 < n <= limit else None

        def _body(self, n):
            start, big, got, parts, wait = time.monotonic(), n > OBB_ITEM, 0, [], self.connection.gettimeout()
            try:
                if big:
                    self.connection.settimeout(BIG_GRACE)
                while got < n:
                    t = time.monotonic() - start
                    if t > (180 if big else 60) or (big and t > BIG_GRACE and got < t * BIG_SPEED):
                        return None
                    chunk = self.rfile.read1(min(n - got, 65536))
                    if not chunk:
                        return None
                    parts.append(chunk)
                    got += len(chunk)
            except TimeoutError:
                return None
            finally:
                self.connection.settimeout(wait)
            return b''.join(parts)

        def _origin_ok(self):
            o = self.headers.get('Origin')
            return o is None or o in origins

        def do_OPTIONS(self):
            if not self.path.startswith('/r/') or not self._origin_ok():
                self.close_connection = True
                return self._send(403)
            self._send(204, extra={'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600'})

        def do_GET(self):
            if self.path == '/r/health':
                return self._send(200, b'{"ok":true}', 'application/json')
            if self.path == '/r/journal':                # журнал выпусков: открытый, его может скачать и проверить кто угодно
                if not limiter.allow(self._ip(), 'o'):
                    return self._send(429)
                try:
                    data = open(os.environ.get('RUNA_MIX_JOURNAL', '/usr/local/share/runa/journal.txt'), 'rb').read()
                except OSError:
                    return self._send(404)
                return self._send(200, data, 'text/plain; charset=utf-8')
            if self.path == '/r/tor':
                if not self._origin_ok() or not limiter.allow(self._ip(), 'o'):
                    return self._send(429)
                ip = self._ip()
                return self._send(200, json.dumps({'tor': exits.check(ip), 'ru': ru.check(ip)}).encode(), 'application/json')
            self._send(404)

        def do_POST(self):
            if self.path not in ('/r/x', '/r/o') or not self._origin_ok():
                self.close_connection = True
                return self._send(404 if self._origin_ok() else 403)
            action = self.path[-1]
            tor = exits.check(self._ip()) is True
            if not limiter.allow(self._ip(), action, tor=tor):
                self.close_connection = True
                return self._send(429)
            n = self._size(BATCH_MAX * REC2 if action == 'x' else OB_MAX)
            if n is None:
                self.close_connection = True
                return self._send(413)
            ticket = gate.enter(self._ip(), n, tor)
            if not ticket:
                self.close_connection = True
                return self._send(429)
            try:
                self._relay(action, n)
            finally:
                gate.leave(ticket)

        def _relay(self, action, n):
            data = self._body(n)
            size = (REC2 if len(data) % REC2 == 0 else REC) if data else 0
            if data is None or (action == 'x' and (not data or len(data) % size or len(data) > BATCH_MAX * size)):
                self.close_connection = True
                return self._send(413)
            if action == 'x':
                tags = mixer.submit([data[o:o + size] for o in range(0, len(data), size)])
                return self._send(200, b''.join(tags)) if tags else self._send(502)
            if len(data) <= OBB_ITEM and obb is not None:
                got = obb.submit(data)
                if got is None:
                    return self._send(502)
                st, out = got
            else:
                try:
                    st, out = up.post('/ob', data, timeout=OB_WAIT)
                except (OSError, http.client.HTTPException):
                    return self._send(502)
            self._send(200 if st == 200 else 502 if st >= 500 else 400, out if st == 200 else b'')

    return H


def serve(upstream, key, port=0, origins=(), round_s=1.0, exits=None, ob_round=None):
    up = Upstream(upstream, key)
    mixer = Mixer(up, round_s)
    obb = ObBatcher(up, ob_round if ob_round is not None else float(os.environ.get('RUNA_MIX_OB_ROUND', '0.25')))
    server = ThreadingHTTPServer(('127.0.0.1', port), make_handler(mixer, up, Limiter(), set(origins), exits, obb=obb))
    server.daemon_threads = True
    return server, mixer


def main():
    scale = int(os.environ.get('RUNA_MIX_LIMIT_SCALE', '1'))        # только для тестов
    for k, (n, w) in list(LIMITS.items()):
        LIMITS[k] = (n * scale, w)
    up, key = os.environ.get('RUNA_MIX_UPSTREAM', ''), os.environ.get('RUNA_MIX_KEY', '')
    if not up or not key:
        raise SystemExit('нужны RUNA_MIX_UPSTREAM (адрес почты) и RUNA_MIX_KEY (общий секрет с почтой)')
    origins = [o.strip().rstrip('/') for o in os.environ.get('RUNA_MIX_ORIGINS', '').split(',') if o.strip()]
    exits = TorExits()
    server, _ = serve(up, key, int(os.environ.get('RUNA_MIX_PORT', '8789')), origins, float(os.environ.get('RUNA_MIX_ROUND', '1')), exits)

    def tor_list():                              # раз в 3 часа (не вышло — через 10 минут); в тестах выключено
        while os.environ.get('RUNA_MIX_TOR_LIST', '1') != '0':
            exits.refresh()
            time.sleep(3 * 3600 if exits.ok else 600)
    threading.Thread(target=tor_list, daemon=True).start()
    server.serve_forever()


if __name__ == '__main__':
    main()
