import socket, threading, re
ALLOW = re.compile(r'^(dl\.google\.com|maven\.google\.com|repo\.maven\.apache\.org|repo1\.maven\.org|plugins\.gradle\.org|plugins-artifacts\.gradle\.org|services\.gradle\.org|downloads\.gradle\.org|[a-z0-9.-]+\.gvt1\.com|dl-ssl\.google\.com):443$')
def pipe(a, b):
    try:
        while True:
            d = a.recv(65536)
            if not d: break
            b.sendall(d)
    except OSError: pass
    finally:
        for s in (a, b):
            try: s.shutdown(socket.SHUT_RDWR)
            except OSError: pass
def handle(c):
    try:
        head = b''
        while b'\r\n\r\n' not in head:
            d = c.recv(4096)
            if not d: return
            head += d
        line = head.split(b'\r\n')[0].decode()
        m, target = line.split(' ')[:2]
        if m != 'CONNECT' or not ALLOW.match(target):
            c.sendall(b'HTTP/1.1 403 Forbidden\r\n\r\n'); c.close(); print('deny', line, flush=True); return
        h, p = target.rsplit(':', 1)
        u = socket.create_connection((h, int(p)), 30)
        c.sendall(b'HTTP/1.1 200 OK\r\n\r\n')
        threading.Thread(target=pipe, args=(u, c), daemon=True).start()
        pipe(c, u)
    except Exception as e:
        try: c.close()
        except OSError: pass
s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(('127.0.0.1', 8899)); s.listen(64)
print('ready', flush=True)
while True:
    c, _ = s.accept(); threading.Thread(target=handle, args=(c,), daemon=True).start()
