#!/usr/bin/env python3
"""Журнал выпусков на входе: микс отдаёт файл как есть, открыто и без кэша."""
import http.client
import os
import sys
import tempfile
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import mix_server  # noqa: E402

fails = 0


def ok(name, cond, extra=''):
    global fails
    print(('  ok   ' if cond else '  FAIL ') + name + ((' — ' + extra) if extra else ''))
    fails += 0 if cond else 1


tmp = tempfile.mkdtemp(prefix='runa-journal-')
path = os.path.join(tmp, 'journal.txt')
os.environ['RUNA_MIX_JOURNAL'] = path
server, _ = mix_server.serve('http://127.0.0.1:9', 'k', 0, ['https://site.example'])
threading.Thread(target=server.serve_forever, daemon=True).start()


def get(headers=None):
    c = http.client.HTTPConnection('127.0.0.1', server.server_address[1], timeout=10)
    c.request('GET', '/r/journal', headers=headers or {})
    r = c.getresponse()
    return r.status, r.read(), dict(r.getheaders())


print('=== журнал выпусков на входе ===')
ok('журнала ещё нет — 404', get()[0] == 404)
body = b'34 ' + b'a' * 64 + b'\n35 ' + b'b' * 64 + b'\n'
open(path, 'wb').write(body)
st, data, hd = get({'Origin': 'https://site.example'})
ok('отдаёт файл как есть', st == 200 and data == body)
ok('без кэша и с разрешением для сайта руны', hd.get('Cache-Control') == 'no-store' and hd.get('Access-Control-Allow-Origin') == 'https://site.example')
ok('открыт для всех: скачать и проверить может кто угодно', get()[0] == 200)
server.shutdown()
print()
print('ЕСТЬ ПРОБЛЕМЫ ✗ (%d)' % fails if fails else 'ВСЁ ВЕРНО ✓')
sys.exit(1 if fails else 0)
