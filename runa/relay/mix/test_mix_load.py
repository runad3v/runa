#!/usr/bin/env python3
"""Вход не падает, когда один человек открывает много больших недосланных запросов (аудит, выпуск 78)."""
import http.client
import os
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mix_server  # noqa: E402

fails = 0


def ok(name, cond, extra=''):
    global fails
    print(('  ok   ' if cond else '  FAIL ') + name + ((' — ' + extra) if extra else ''))
    fails += 0 if cond else 1


class Mail(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def do_POST(self):
        body = self.rfile.read(int(self.headers['Content-Length']))
        if self.path == '/q/obb':
            n = int.from_bytes(body[:4], 'big')
            out = (200).to_bytes(2, 'big') + n.to_bytes(4, 'big') + body[4:4 + n]
        else:
            out = body[:100]
        self.send_response(200)
        self.send_header('Content-Length', str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def log_message(self, *a):
        pass


mail = ThreadingHTTPServer(('127.0.0.1', 0), Mail)
threading.Thread(target=mail.serve_forever, daemon=True).start()
srv, _ = mix_server.serve('http://127.0.0.1:%d/q' % mail.server_address[1], 'k', 0, [], ob_round=0.05)
threading.Thread(target=srv.serve_forever, daemon=True).start()
port = srv.server_address[1]


def post(size, ip):
    c = http.client.HTTPConnection('127.0.0.1', port, timeout=20)
    try:
        c.request('POST', '/r/o', body=bytes(size), headers={'X-Forwarded-For': ip})
        return c.getresponse().status
    except OSError as e:
        return str(e)


def hang(size, ip):
    """Заголовок и часть тела; остальное не шлём. Отказали — сервер отвечает сразу."""
    c = socket.create_connection(('127.0.0.1', port))
    c.sendall(f'POST /r/o HTTP/1.1\r\nHost: a\r\nX-Forwarded-For: {ip}\r\nContent-Length: {size}\r\n\r\n'.encode() + bytes(100))
    return c


def held(socks):
    time.sleep(1)
    n = 0
    for c in socks:
        c.settimeout(0.02)
        try:
            c.recv(100)
        except TimeoutError:
            n += 1
        except OSError:
            pass
    return n


print('=== один адрес не занимает всю память входа ===')
big = mix_server.OB_MAX
one = [hang(big, '10.0.0.1') for _ in range(40)]
n = held(one)
ok('больших запросов с одного адреса — не больше трёх сразу', n <= 3, f'держится {n} из 40')
many = [hang(big, f'10.0.1.{i}') for i in range(40)]
n += held(many)
ok('со всех адресов вместе — не больше 40 МБ', n * big <= 40e6, f'{n * big / 1e6:.0f} МБ')
ok('обычный опрос другого человека при этом проходит', post(5000, '10.0.2.1') == 200)
small = [hang(5000, '10.0.0.3') for _ in range(200)]
k = held(small)
ok('и мелких недосланных с одного адреса не сотни', k <= 32, f'держится {k} из 200')
ok('обычный опрос и теперь проходит', post(5000, '10.0.2.1') == 200)
for c in one + many + small:
    c.close()
time.sleep(1)
ok('места вернулись: большой перенос снова проходит', post(big - 10, '10.0.0.1') == 200)
print('=== молчащие большие запросы не держат места ===')
mix_server.BIG_GRACE = 2
stuck = [hang(big, f'10.0.3.{i}') for i in range(8)]
drip = [hang(big, f'10.0.4.{i}') for i in range(8)]
code, t = None, time.time()
while time.time() - t < 12 and code != 200:
    for c in drip:
        try:
            c.sendall(b'x')
        except OSError:
            pass
    time.sleep(0.5)
    code = post(big - 10, '10.0.5.1')
ok('через несколько секунд перенос другого человека проходит', code == 200, f'{code} через {time.time() - t:.0f} с')
srv.shutdown()
mail.shutdown()
print()
print('ЕСТЬ ПРОБЛЕМЫ ✗ (%d)' % fails if fails else 'ВСЁ ВЕРНО ✓')
sys.stdout.flush()
os._exit(1 if fails else 0)
