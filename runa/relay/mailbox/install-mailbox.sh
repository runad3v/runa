#!/bin/bash
# runa: установка почтового сервера на VPS. Запускает пользователь, с его «да». Можно запускать повторно.
#   bash /root/runa-v4/mailbox/install-mailbox.sh            — установить
#   RUNA_DRY_RUN=1 bash .../install-mailbox.sh               — только показать, что будет
#   bash .../install-mailbox.sh --rollback                   — убрать службу и путь /q/ (очереди останутся в базе)
# Трогает только: службу runa-mailbox, /usr/local/bin/runa-mailbox, turn-config.json сайта и Caddyfile (через deploy-site.sh).
# НЕ трогает: docker, iptables, ufw, coturn, runa-cred, бота, Amnezia. Порты наружу не открывает: слушает 127.0.0.1.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
HOST=${RUNA_HOST:-85-192-26-29.sslip.io}; SITE=${RUNA_SRC:-/root/runa-v4/site}; DST=${RUNA_DST:-/var/www/runa}
PORT=8788; UNIT=${RUNA_UNIT_DIR:-/etc/systemd/system}/runa-mailbox.service; BIN=${RUNA_BIN:-/usr/local/bin/runa-mailbox}
DEPLOY=${RUNA_DEPLOY:-/root/deploy-site.sh}; DRY=${RUNA_DRY_RUN:-0}
ORIGINS="https://$HOST"
[ -s /var/lib/tor/runa/hostname ] && ORIGINS="$ORIGINS,http://$(cat /var/lib/tor/runa/hostname)"   # повторная установка не должна отрезать .onion

set_mailbox() {   # $1 — папка, $2 — адрес или пусто, чтобы убрать
  python3 - "$1/turn-config.json" "$2" <<'PY'
import json, sys
p, url = sys.argv[1], sys.argv[2]
c = json.load(open(p))
if url: c['mailbox'] = url
else: c.pop('mailbox', None)
import os
json.dump(c, open(p + '.new', 'w'), indent=1)
os.replace(p + '.new', p)
PY
}
remove_all() {
  systemctl disable --now runa-mailbox >/dev/null 2>&1
  rm -f "$UNIT" "$BIN"; systemctl daemon-reload
  [ -f "$SITE/turn-config.json" ] && set_mailbox "$SITE" ""
  [ -f "$DST/turn-config.json" ] && set_mailbox "$DST" ""
  RUNA_FORCE=1 bash "$DEPLOY"
}
if [ "${1:-}" = "--rollback" ]; then
  if remove_all; then echo "ОТКАТ: почта убрана, сайт и /cred работают как раньше"; exit 0; fi
  echo "АВАРИЯ: служба убрана, но выкладка сайта не прошла. Смотри вывод выше"; exit 1
fi

[ -f "$HERE/mailbox_server.py" ] || { echo "СТОП: рядом нет mailbox_server.py"; exit 1; }
[ -f "$DEPLOY" ] || { echo "СТОП: нет $DEPLOY. Сначала обнови deploy-site.sh"; exit 1; }
grep -q 'runa-mailbox.service' "$DEPLOY" || { echo "СТОП: $DEPLOY старый, он не знает про /q/. Сначала обнови его"; exit 1; }
python3 -c 'import sqlite3' || { echo "СТОП: в python3 нет sqlite3"; exit 1; }
if ss -ltn 2>/dev/null | grep -q "127.0.0.1:$PORT " && ! systemctl is-active --quiet runa-mailbox; then
  echo "СТОП: порт $PORT занят чем-то другим"; exit 1
fi
if [ "$DRY" = 1 ]; then
  echo "СУХОЙ ПРОГОН: поставил бы $BIN и $UNIT, порт 127.0.0.1:$PORT, адрес /q на https://$HOST, затем $DEPLOY"
  exit 0
fi

install -m 755 "$HERE/mailbox_server.py" "$BIN" || exit 1
cat > "$UNIT" <<UNITFILE
[Unit]
Description=runa mailbox (анонимные очереди шифртекстов)
After=network.target

[Service]
Environment=RUNA_MAILBOX_PORT=$PORT
Environment=RUNA_MAILBOX_ORIGINS=$ORIGINS
Environment=RUNA_MAILBOX_MIX=8
ExecStart=/usr/bin/python3 $BIN
Restart=always
DynamicUser=yes
StateDirectory=runa-mailbox
StateDirectoryMode=0700
StandardOutput=null
StandardError=null
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_INET AF_UNIX
RestrictNamespaces=yes
LockPersonality=yes
MemoryMax=256M

[Install]
WantedBy=multi-user.target
UNITFILE
systemctl daemon-reload && systemctl enable --now runa-mailbox >/dev/null 2>&1
systemctl restart runa-mailbox; sleep "${RUNA_WAIT:-2}"
fail() { echo "ОТКАТ: $1"; remove_all; exit 1; }
systemctl is-active --quiet runa-mailbox || fail "служба не запустилась"
[ "$(curl -s -m 5 "http://127.0.0.1:$PORT/q/health")" = '{"ok":true,"v":1}' ] || fail "служба не отвечает"
set_mailbox "$SITE" "/q" || fail "не смог записать адрес в настройки сайта"
RUNA_FORCE=1 bash "$DEPLOY" || fail "выкладка сайта не прошла"
[ "$(curl -s -m 10 "https://$HOST/q/health")" = '{"ok":true,"v":1}' ] || fail "снаружи /q/ не отвечает"
Q=$(curl -s -m 10 -X POST "https://$HOST/q/new")
R=$(printf '%s' "$Q" | python3 -c 'import json,sys;print(json.load(sys.stdin)["r"])') || fail "очередь не создаётся"
curl -s -m 10 -X POST -d "{\"r\":[\"$R\"]}" "https://$HOST/q/del" >/dev/null
echo "ГОТОВО: почта работает на https://$HOST/q"
