#!/usr/bin/env python3
# runa: выдача короткоживущих паролей для coturn (схема TURN REST API).
# Слушает только 127.0.0.1; наружу его показывает Caddy по https. Только стандартная библиотека.
# Пароль живёт 1 час и подписан общим секретом (HMAC-SHA1) — сам секрет клиенту не отдаётся.
import base64, hashlib, hmac, json, os, secrets, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SECRET = open(os.environ.get('RUNA_SECRET_FILE', '/etc/runa-turn/secret'), 'rb').read().strip()
ORIGINS = {o.strip().rstrip('/') for o in os.environ['RUNA_ORIGIN'].split(',') if o.strip()}
TTL = 3600
LIMIT, WINDOW = 20, 60                                  # не больше 20 выдач в минуту с одного адреса
SALT, hits, LOCK = secrets.token_bytes(32), {}, threading.Lock()   # адрес лежит только как HMAC со случайной солью процесса, как у почты и микса


def allowed(ip):
    now, key = time.time(), hmac.new(SALT, ip.encode(), hashlib.sha256).digest()[:16]
    with LOCK:
        for k in [k for k, v in hits.items() if not v or now - v[-1] > WINDOW]:   # отжившее убираем сразу: ничего не копится
            hits.pop(k, None)
        arr = [t for t in hits.get(key, []) if now - t < WINDOW]
        if len(arr) >= LIMIT:
            hits[key] = arr
            return False
        arr.append(now)
        hits[key] = arr
    return True


def make_cred():
    user = f'{int(time.time()) + TTL}:{secrets.token_hex(6)}'
    pw = base64.b64encode(hmac.new(SECRET, user.encode(), hashlib.sha1).digest()).decode()
    return {'username': user, 'credential': pw, 'ttl': TTL}


class H(BaseHTTPRequestHandler):
    server_version = 'runa'
    sys_version = ''

    def _send(self, code, body=b'', ctype='application/json', extra=None):
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        origin = self.headers.get('Origin')
        if origin in ORIGINS:
            self.send_header('Access-Control-Allow-Origin', origin)
        self.send_header('Vary', 'Origin')
        self.send_header('X-Content-Type-Options', 'nosniff')
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._send(204, b'', extra={'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '600'})

    def do_GET(self):
        if self.path.split('?')[0] != '/cred':
            return self._send(404, b'{}')
        origin = self.headers.get('Origin')
        if origin is not None and origin not in ORIGINS:     # браузер всегда присылает Origin; чужой сайт не получит пароль
            return self._send(403, b'{}')
        xff = (self.headers.get('X-Forwarded-For') or self.client_address[0]).split(',')[-1].strip()
        if not allowed(xff):
            return self._send(429, b'{}', extra={'Retry-After': '30'})
        self._send(200, json.dumps(make_cred()).encode())

    def log_message(self, *a):                          # журнал отключён: адреса пользователей не пишем
        pass


if __name__ == '__main__':
    ThreadingHTTPServer(('127.0.0.1', int(os.environ.get('RUNA_CRED_PORT', '8787'))), H).serve_forever()
