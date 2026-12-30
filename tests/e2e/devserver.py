#!/usr/bin/env python3
"""Локальный сервер для проверок в браузере: отдаёт runa/miniapp так же, как Caddy на VPS.

Отличие от `python -m http.server`: применяет заголовки из _headers (CSP, nosniff и т.д.),
поэтому тесты видят настоящую CSP, а не только meta-тег. Только стандартная библиотека.

Запуск:  python tests/e2e/devserver.py [--port 8080] [--root runa/miniapp] [--mailbox http://127.0.0.1:8788]
С --mailbox проксирует /q/* на локальный почтовый сервер, как это делает Caddy.
"""
import argparse
import http.client
import mimetypes
import os
import sys
import threading
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT_DEFAULT = os.path.normpath(os.path.join(os.path.dirname(__file__), '..', '..', 'runa', 'miniapp'))
sys.path.insert(0, os.path.normpath(os.path.join(os.path.dirname(__file__), '..', '..', 'runa', 'relay', 'server')))
import release as rel_tool  # noqa: E402  (тот же код, которым подписываются настоящие выпуски)
mimetypes.add_type('application/manifest+json', '.webmanifest')
mimetypes.add_type('text/javascript', '.js')
mimetypes.add_type('image/svg+xml', '.svg')
mimetypes.add_type('image/webp', '.webp')
mimetypes.add_type('font/woff2', '.woff2')


def parse_global_headers(path):
    """Берёт из _headers блок «/*» — ровно то, что deploy-site.sh переносит в Caddy."""
    out, active = [], False
    try:
        lines = open(path, encoding='utf-8').read().splitlines()
    except OSError:
        return out
    for line in lines:
        if not line.strip() or line.lstrip().startswith('#'):
            continue
        if not line[0].isspace():
            active = line.strip() == '/*'
            continue
        if active and ':' in line:
            k, v = line.strip().split(':', 1)
            if k.strip().lower() != 'cache-control':
                out.append((k.strip(), v.strip()))
    return out


class Signer:
    """Подписанный выпуск для тестов. Ключ тестовый, создаётся на запуск; в отдаваемый sw.js вместо настоящего открытого
    ключа подставляется тестовый. Так сервис-воркер в тестах проверяет подпись по-настоящему, а настоящий ключ не нужен.

    keys: 'dual' — загрузчик с новыми ключами и переходный выпуск (подписи прежними и новыми), 'new' — только новыми,
    'old_only' — загрузчик новый, а выпуск подписан только прежними.
    Поведение (словарь behaviour): published — {путь: байты} «выложили и подписали новый файл»; bump — на сколько поднять
    номер выпуска; sw_signed_suffix — «новый загрузчик, объявленный подписанным выпуском»; sw_suffix — загрузчик подменён
    без подписи; append — файл подменён без подписи; release_raw — отдать вместо выпуска эти байты."""

    def __init__(self, root, behaviour):
        from cryptography.hazmat.primitives.asymmetric import mldsa
        self.root, self.b, self.key, self.cache = root, behaviour, rel_tool.new_key(), {}
        self.pq = mldsa.MLDSA65PrivateKey.generate()
        self.pub, self.pqpub = rel_tool.pub_b64(self.key), rel_tool.pq_pub_b64(self.pq)
        self.key2, self.pq2 = rel_tool.new_key(), mldsa.MLDSA65PrivateKey.generate()   # ключи после смены (behaviour keys)

    def sw(self, tampered=True):
        data = open(os.path.join(self.root, 'sw.js'), 'rb').read().decode('utf-8')
        rotated = self.b.get('keys') in ('dual', 'new', 'old_only')
        data = rel_tool.PUB_RE.sub("const PUB = '%s'" % rel_tool.pub_b64(self.key2 if rotated else self.key), data, count=1)
        data = rel_tool.PQPUB_RE.sub("const PQPUB = '%s'" % rel_tool.pq_pub_b64(self.pq2 if rotated else self.pq), data, count=1) + (self.b.get('sw_signed_suffix') or '')
        if tampered:
            data += self.b.get('sw_suffix') or ''
        return data.encode('utf-8')

    def release(self):
        if self.b.get('release_raw') is not None:
            return self.b['release_raw']
        over = {k.lstrip('/'): v for k, v in (self.b.get('published') or {}).items()}
        if self.b.get('turn_config') is not None:
            over['turn-config.json'] = self.b['turn_config']
        text = rel_tool.build_manifest(self.root, rel_tool.page_version(self.root) + int(self.b.get('bump') or 0), over, self.sw(tampered=False), self.b.get('journal_url') or '')
        mode, no_pq = self.b.get('keys'), bool(self.b.get('no_pq'))
        if (text, mode, no_pq) not in self.cache:        # подпись каждый раз новая: один и тот же выпуск отдаём теми же байтами
            pq = None if no_pq else self.pq
            if mode == 'dual':
                rel = rel_tool.make_release(self.key, text, pq, (self.key2, self.pq2))
            elif mode == 'new':
                rel = rel_tool.make_release(self.key2, text, self.pq2)
            else:
                rel = rel_tool.make_release(self.key, text, pq)
            self.cache[(text, mode, no_pq)] = rel.encode('utf-8')
        return self.cache[(text, mode, no_pq)]


def make_handler(root, headers, mailbox=None, cred=None, behaviour=None, signer=None):
    behaviour = behaviour if behaviour is not None else {}

    class H(SimpleHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def __init__(self, *a, **kw):
            super().__init__(*a, directory=root, **kw)

        def end_headers(self):
            path = urllib.parse.urlsplit(self.path).path
            if not path.startswith('/q/') and path not in behaviour.get('raw', {}):   # злой сервер защитных заголовков к своей странице не добавит
                local = (self.headers.get('Host') or '').split(':')[0] in ('127.0.0.1', 'localhost')
                for k, v in headers:                     # как Caddy: на адресе по http (.onion) HSTS и COOP не шлются
                    if local or k.lower() not in ('strict-transport-security', 'cross-origin-opener-policy'):
                        self.send_header(k, v)
                if path == '/' or path.endswith(('.html', '.json')) or path == '/sw.js':
                    self.send_header('Cache-Control', 'no-cache')
            super().end_headers()

        def log_message(self, *a):
            pass

        def _proxy(self):
            length = int(self.headers.get('Content-Length') or 0)
            body = self.rfile.read(length) if length else None
            target = urllib.parse.urlsplit(mailbox)
            conn = http.client.HTTPConnection(target.hostname, target.port, timeout=30)
            fwd = {k: v for k, v in self.headers.items() if k.lower() not in ('host', 'connection', 'content-length')}
            fwd['X-Forwarded-For'] = self.client_address[0]
            try:
                conn.request(self.command, self.path, body=body, headers=fwd)
                r = conn.getresponse()
                data = r.read()
            except OSError:
                self.send_response(502)
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
            self.send_response(r.status)
            for k, v in r.getheaders():
                if k.lower() not in ('connection', 'transfer-encoding', 'server', 'date'):
                    self.send_header(k, v)
            self.end_headers()
            self.wfile.write(data)
            conn.close()

        def _is_q(self):
            return urllib.parse.urlsplit(self.path).path.startswith('/q/')

        def do_POST(self):
            if mailbox and self._is_q():
                return self._proxy()
            self.send_error(404)

        def do_OPTIONS(self):
            if mailbox and self._is_q():
                return self._proxy()
            self.send_error(404)

        def _plain(self, code, data=b'', **hdrs):
            self.send_response(code)
            for k, v in hdrs.items():
                self.send_header(k.replace('_', '-'), v)
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            path = urllib.parse.urlsplit(self.path).path
            # управляемые сбои для тестов сервис-воркера
            behaviour.setdefault('seen', []).append((path, self.headers.get('Cache-Control', '')))
            if path == '/r/journal':
                if behaviour.get('journal') is None:
                    return self._plain(404, b'')
                return self._plain(200, behaviour['journal'], Content_Type='text/plain; charset=utf-8', Cache_Control='no-store')
            if path == '/turn-config.json' and behaviour.get('turn_config') is not None:
                return self._plain(200, behaviour['turn_config'], Content_Type='application/json', Cache_Control='no-store')
            if path in behaviour.get('raw', {}):                  # сервер отдаёт на адресе руны что-то своё, мимо подписанного выпуска
                return self._plain(200, behaviour['raw'][path], Content_Type='text/html; charset=utf-8', Cache_Control='no-store')
            if path in behaviour.get('fail', ()):
                return self._plain(502, b'bad gateway')
            if path in behaviour.get('redirect', {}):
                return self._plain(307, Location=behaviour['redirect'][path])
            if path in behaviour.get('append', {}):              # «выложили новую версию файла»: отдаём файл с дописанным хвостом
                data = open(os.path.join(root, path.lstrip('/')), 'rb').read() + behaviour['append'][path]
                return self._plain(200, data, Content_Type='text/css' if path.endswith('.css') else 'text/javascript', Cache_Control='no-cache')
            if path in (behaviour.get('published') or {}):          # новая версия файла, вошедшая в подписанный выпуск
                return self._plain(200, behaviour['published'][path], Content_Type=mimetypes.guess_type(path)[0] or 'application/octet-stream', Cache_Control='no-cache')
            if path == '/sw.js' and signer:
                return self._plain(200, signer.sw(), Content_Type='text/javascript', Cache_Control='no-cache')
            if path == '/release.json' and signer:
                return self._plain(200, signer.release(), Content_Type='application/json', Cache_Control='no-cache')
            if path == '/sw.js' and behaviour.get('sw_suffix'):
                data = open(os.path.join(root, 'sw.js'), 'rb').read() + behaviour['sw_suffix'].encode()
                return self._plain(200, data, Content_Type='text/javascript', Cache_Control='no-cache')
            if self._is_q():
                if mailbox:
                    return self._proxy()
                if cred and path == '/q/ping':
                    return self._plain(200, cred(), Content_Type='application/json')
                return self._plain(502)
            if cred and urllib.parse.urlsplit(self.path).path == '/cred':
                data = cred()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            super().do_GET()

    return H


class DevServer:
    """Сервер в фоновом потоке — для e2e-тестов (`with DevServer(...) as url:`)."""

    def __init__(self, root=ROOT_DEFAULT, port=0, mailbox=None, cred=None, sign=True):
        self.root, self.mailbox = root, mailbox
        self.headers = parse_global_headers(os.path.join(root, '_headers'))
        self.behaviour = {}
        self.signer = Signer(root, self.behaviour) if sign else None
        self.httpd = ThreadingHTTPServer(('127.0.0.1', port), make_handler(root, self.headers, mailbox, cred, self.behaviour, self.signer))
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return f'http://127.0.0.1:{self.port}'

    def __exit__(self, *a):
        self.httpd.shutdown()
        self.httpd.server_close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8080)
    ap.add_argument('--root', default=ROOT_DEFAULT)
    ap.add_argument('--mailbox', default=None, help='адрес локального почтового сервера, например http://127.0.0.1:8788')
    a = ap.parse_args()
    s = DevServer(a.root, a.port, a.mailbox)
    print(f'runa dev: http://127.0.0.1:{s.port}/  (заголовков из _headers: {len(s.headers)})', flush=True)
    try:
        s.httpd.serve_forever()
    except KeyboardInterrupt:
        sys.exit(0)


if __name__ == '__main__':
    main()
