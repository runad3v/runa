#!/usr/bin/env python3
"""Вход шлёт запечатанные запросы почте пачкой за круг: каждый получает свой ответ, старая почта — по одному."""
import http.client
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import mix_server  # noqa: E402

fails = 0


def ok(name, cond, extra=''):
    global fails
    print(('  ok   ' if cond else '  FAIL ') + name + ((' — ' + extra) if extra else ''))
    fails += 0 if cond else 1


def answer(item):
    return b'R' + item[::-1]


class FakeUp:
    def __init__(self, mode='batch'):
        self.mode, self.calls, self.lock = mode, [], threading.Lock()

    def post(self, path, body, timeout=20):
        with self.lock:
            self.calls.append((path, len(body)))
        if self.mode == 'down':
            raise OSError('нет связи')
        if path == '/ob':
            return 200, answer(body)
        if self.mode == 'old':
            return 404, b''
        items, o = [], 0
        while o < len(body):
            n = int.from_bytes(body[o:o + 4], 'big'); items.append(body[o + 4:o + 4 + n]); o += 4 + n
        if self.mode == 'garbled':
            return 200, b'\x00\xc8\x00\x00\xff\xff'
        return 200, b''.join((200).to_bytes(2, 'big') + len(answer(x)).to_bytes(4, 'big') + answer(x) for x in items)


def burst(b, n):
    out = [None] * n
    reqs = [os.urandom(4096 + i) for i in range(n)]

    def go(i):
        out[i] = b.submit(reqs[i])
    ts = [threading.Thread(target=go, args=(i,)) for i in range(n)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    return reqs, out


print('=== вход: запросы к почте пачкой за круг ===')
up = FakeUp()
b = mix_server.ObBatcher(up, 0.2)
reqs, out = burst(b, 60)
ok('60 одновременных запросов — каждый получил ровно свой ответ', all(o == (200, answer(r)) for r, o in zip(reqs, out)))
ok('к почте ушла одна-две пачки вместо 60 соединений', 1 <= len(up.calls) <= 2 and all(p == '/obb' for p, _ in up.calls), str(up.calls))

old = FakeUp('old')
bo = mix_server.ObBatcher(old, 0.2)
reqs, out = burst(bo, 8)
ok('старая почта без /q/obb — запросы уходят по одному и доходят', all(o == (200, answer(r)) for r, o in zip(reqs, out)) and sum(p == '/ob' for p, _ in old.calls) == 8)
reqs, out = burst(bo, 3)
ok('и дальше вход сразу шлёт по одному, не стучась в /q/obb', all(o == (200, answer(r)) for r, o in zip(reqs, out)) and [p for p, _ in old.calls].count('/obb') == 1)

for mode, what in (('down', 'почта недоступна'), ('garbled', 'ответ почты кривой')):
    bd = mix_server.ObBatcher(FakeUp(mode), 0.2)
    _, out = burst(bd, 5)
    ok(what + ' — всем ошибка, никому не достаётся чужой ответ', all(o is None for o in out))
for x in (b, bo):
    x.stop = True

print('=== вход: большие запросы идут мимо пачки ===')
seen = []


class Mail(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def do_POST(self):
        body = self.rfile.read(int(self.headers['Content-Length']))
        seen.append(self.path)
        if self.path == '/q/ob':
            data = answer(body)
        else:
            items, o = [], 0
            while o < len(body):
                n = int.from_bytes(body[o:o + 4], 'big'); items.append(body[o + 4:o + 4 + n]); o += 4 + n
            data = b''.join((200).to_bytes(2, 'big') + len(answer(x)).to_bytes(4, 'big') + answer(x) for x in items)
        self.send_response(200); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data)

    def log_message(self, *a):
        pass


mail = ThreadingHTTPServer(('127.0.0.1', 0), Mail)
threading.Thread(target=mail.serve_forever, daemon=True).start()
srv, _ = mix_server.serve('http://127.0.0.1:%d/q' % mail.server_address[1], 'k', 0, ['https://site.example'], ob_round=0.1)
threading.Thread(target=srv.serve_forever, daemon=True).start()


def post(body):
    c = http.client.HTTPConnection('127.0.0.1', srv.server_address[1], timeout=30)
    c.request('POST', '/r/o', body=body, headers={'Origin': 'https://site.example'})
    r = c.getresponse()
    return r.status, r.read()


small, big = os.urandom(5000), os.urandom(mix_server.OBB_ITEM + 1)
ok('обычный опрос — через пачку, ответ свой', post(small) == (200, answer(small)) and seen[-1] == '/q/obb')
ok('большой запрос (перенос) — отдельно, ответ свой', post(big) == (200, answer(big)) and seen[-1] == '/q/ob')
srv.shutdown(); mail.shutdown()
print()
print('ЕСТЬ ПРОБЛЕМЫ ✗ (%d)' % fails if fails else 'ВСЁ ВЕРНО ✓')
sys.exit(1 if fails else 0)
