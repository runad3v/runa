#!/bin/bash
# Обновление почтового сервера runa на сервере: бэкап, проверка на месте, замена, перезапуск, откат при сбое.
#   bash update-mailbox.sh /путь/к/новому/mailbox_server.py
# Настройки службы (в том числе секрет ретранслятора) не меняет. docker и сеть не трогаются.
set -u
NEW=${1:-/root/runa-v4/mailbox/mailbox_server.py}   # новый файл: путь первым аргументом
BIN="${RUNA_BIN:-/usr/local/bin/runa-mailbox}"
SITE="${RUNA_SITE:-http://127.0.0.1:8788}"
STAMP=$(date +%Y%m%d-%H%M%S)
BAK="${RUNA_BAK_DIR:-/root}/runa-mailbox-before-$STAMP"
DB="${RUNA_DB:-/var/lib/private/runa-mailbox/mailbox.sqlite3}"
[ -s "$NEW" ] || { echo "нет нового файла"; exit 1; }
sed -i 's/\r$//' "$NEW"
python3 -m py_compile "$NEW" || { echo "СТОП: новый файл не компилируется. Ничего не менял."; exit 1; }
python3 - "$NEW" <<'PY' || { echo "СТОП: новый файл не прошёл проверку на этом сервере. Ничего не менял."; exit 1; }
import atexit, importlib.util, json, os, shutil, sys, tempfile, threading, http.client
spec = importlib.util.spec_from_file_location('m', sys.argv[1]); M = importlib.util.module_from_spec(spec); spec.loader.exec_module(M)
tmp = tempfile.mkdtemp()
atexit.register(shutil.rmtree, tmp, True)
server, store = M.serve(os.path.join(tmp, 't.sqlite3'), 0, [])
threading.Thread(target=server.serve_forever, daemon=True).start()
port = server.server_address[1]
def req(method, path, body=None, headers=None):
    c = http.client.HTTPConnection('127.0.0.1', port, timeout=10); c.request(method, path, body=body, headers=headers or {}); r = c.getresponse(); d = r.read(); c.close(); return r, d
r, d = req('POST', '/q/new'); q = json.loads(d); assert r.status == 201
pkt = os.urandom(4096)
r, d = req('POST', '/q/sendb', q['w'].encode() + pkt); assert r.status == 200 and json.loads(d)['s'] == [201]
r, d = req('POST', '/q/pollb', json.dumps({'r': [q['r']], 'n': 6})); n = int.from_bytes(d[:4], 'big'); assert pkt in d and len(json.loads(d[4:4 + n])['m']) == 1
r, d = req('GET', '/q/obkey'); assert r.status == 404
r, d = req('POST', '/q/mix', b'x' * 4215, {'X-Mix-Key': 'k'}); assert r.status == 404
assert r.getheader('Server') == 'srv'
server.shutdown()
# с секретом ретранслятора: ключ создаётся, запечатанные записи принимаются (пакет cryptography есть)
server, store = M.serve(os.path.join(tmp, 't2.sqlite3'), 0, [], mix_key='k' * 32)
threading.Thread(target=server.serve_forever, daemon=True).start(); port = server.server_address[1]
r, d = req('GET', '/q/obkey'); assert r.status == 200 and len(json.loads(d)['k']) == 44
server.shutdown()
print('проверка на сервере: запись, опрос, ретранслятор выключен по умолчанию и включается секретом — ок')
PY
cp -a "$BIN" "$BAK" || { echo "СТОП: бэкап не снялся"; exit 1; }
[ -s "$DB" ] || { echo "СТОП: не нашёл базу $DB. Ничего не менял."; exit 1; }
MB=$(( $(stat -c %s "$DB") / 1048576 ))
FREE=$(( $(df -Pk "$(dirname "$BAK")" | awk 'NR==2{print $4}') / 1024 ))
[ "$FREE" -gt $((MB * 3 + 200)) ] || { echo "СТОП: база $MB МБ, свободно $FREE МБ — для копии и переезда мало. Ничего не менял."; exit 1; }
# новая программа может переписать базу так, что прежняя с ней не заработает: копия снимается при остановленной службе
systemctl stop runa-mailbox
cp -a "$DB" "$BAK.sqlite3" || { echo "СТОП: копия базы не снялась"; rm -f "$BAK.sqlite3"; systemctl start runa-mailbox; exit 1; }
chmod 600 "$BAK.sqlite3"
install -m 755 "$NEW" "$BIN"
systemctl start runa-mailbox
ok=0
for _ in $(seq 1 "${RUNA_WAIT:-$((60 + MB / 2))}"); do                  # переезд базы: на ПК 20 МБ в секунду, на сервере закладываем вдесятеро дольше
  sleep 1
  [ "$(systemctl is-active runa-mailbox)" = active ] && [ "$(curl -s -m 10 "$SITE/q/health")" = '{"ok":true,"v":1}' ] && { ok=1; break; }
done
if [ "$ok" != 1 ]; then
  echo "СБОЙ: возвращаю прежнюю почту"
  systemctl stop runa-mailbox; install -m 755 "$BAK" "$BIN"
  rm -f "$DB-journal"; cp -a "$BAK.sqlite3" "$DB.old" && chown --reference="$DB" "$DB.old" && chmod --reference="$DB" "$DB.old" && mv -f "$DB.old" "$DB"
  systemctl reset-failed runa-mailbox 2>/dev/null; systemctl start runa-mailbox; sleep 2
  echo "почта после отката: $(systemctl is-active runa-mailbox), health: $(curl -s -m 10 "$SITE/q/health")"
  exit 1
fi
echo "бэкап прежней почты: $BAK"
echo "копия базы ($MB МБ, в ней недоставленные письма): $BAK.sqlite3 — удалить, как только новая проверена: rm -f $BAK.sqlite3"
echo "почта: $(systemctl is-active runa-mailbox), health: $(curl -s -m 10 "$SITE/q/health")"
echo "заголовок Server: $(curl -sI -m 10 "$SITE/q/health" | tr -d '\r' | grep -i '^server:' | head -1)"
echo "ретранслятор выключен: /q/obkey -> $(curl -s -m 10 -o /dev/null -w '%{http_code}' "$SITE/q/obkey")"
echo "cloudflare в разрешённых адресах: $(systemctl show runa-mailbox -p Environment | grep -c workers.dev)"
echo "очереди на месте: $(ls -la /var/lib/private/runa-mailbox/ 2>/dev/null | grep -c sqlite3) файл базы"
systemctl is-active caddy tor coturn runa-cred | tr '\n' ' '; echo
echo ГОТОВО
