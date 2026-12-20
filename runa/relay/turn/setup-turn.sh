#!/bin/bash
# runa: ретранслятор (coturn) + выдача паролей + https — одной командой на VPS (Ubuntu 22.04/24.04).
#   sudo bash setup-turn.sh
# Что делает: ставит coturn, caddy; создаёт общий секрет; настраивает coturn с защитой;
# запускает сервис паролей; получает https-сертификат; правит папку ../site; проверяет всё само.
# Можно запускать повторно: секрет и настройки сохраняются.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "запусти от root:  sudo bash setup-turn.sh"; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"
SITE="${SITE:-}"
if [ -z "$SITE" ]; then                                  # папка сайта: рядом (site) или в полном проекте (runa/miniapp)
  for d in "$HERE/../site" "$HERE/../../miniapp"; do [ -f "$d/session.html" ] && SITE="$d" && break; done
fi
ORIGIN="${RUNA_ORIGIN:-https://85-192-26-29.sslip.io}"
export DEBIAN_FRONTEND=noninteractive

echo "==> 1/8 определяю публичный ip"
IP="${RUNA_IP:-$(curl -4 -fsS --max-time 10 https://api.ipify.org || true)}"
[[ "$IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "не смог определить ip. запусти так:  RUNA_IP=1.2.3.4 bash setup-turn.sh"; exit 1; }
HOST="${RUNA_HOST:-${IP//./-}.sslip.io}"
echo "    ip: $IP   хост: $HOST   сайт: $ORIGIN"

echo "==> 2/8 ставлю пакеты (coturn, python3, curl)"
apt-get update -qq
apt-get install -y -qq coturn python3 curl ca-certificates gnupg apt-transport-https >/dev/null

if ! command -v caddy >/dev/null 2>&1; then
  echo "==> 3/8 ставлю caddy"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
else
  echo "==> 3/8 caddy уже стоит"
fi

echo "==> 4/8 общий секрет"
install -d -m 750 /etc/runa-turn
if [ ! -s /etc/runa-turn/secret ]; then head -c 48 /dev/urandom | base64 -w0 | tr -d '/+=' | head -c 48 > /etc/runa-turn/secret; fi
chmod 640 /etc/runa-turn/secret
SECRET="$(cat /etc/runa-turn/secret)"
if getent group turnserver >/dev/null; then chgrp turnserver /etc/runa-turn /etc/runa-turn/secret; fi

echo "==> 5/8 настраиваю coturn"
[ -f /etc/turnserver.conf.runa-orig ] || cp -n /etc/turnserver.conf /etc/turnserver.conf.runa-orig 2>/dev/null || true
cat > /etc/turnserver.conf <<CONF
# runa — ретранслятор. Не хранит и не логирует ничего о пользователях.
listening-port=3478
listening-ip=$IP
relay-ip=$IP
external-ip=$IP
min-port=49152
max-port=65535
realm=runa
use-auth-secret
static-auth-secret=$SECRET
fingerprint
no-cli
no-tls
no-dtls
no-tcp-relay
no-multicast-peers
no-loopback-peers
# в локальные и служебные сети через ретранслятор ходить нельзя
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.0.0.0-192.0.0.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=198.18.0.0-198.19.255.255
denied-peer-ip=240.0.0.0-255.255.255.255
denied-peer-ip=::1
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
# ограничения против злоупотреблений (свои сессии укладываются с запасом)
user-quota=8
total-quota=200
max-bps=3000000
# журналов нет
no-stdout-log
log-file=/dev/null
CONF
[ -f /etc/default/coturn ] && sed -i 's/^#\?TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn || true
systemctl enable coturn >/dev/null 2>&1
systemctl restart coturn

echo "==> 6/8 сервис паролей"
install -m 755 "$HERE/cred-server.py" /usr/local/bin/runa-cred-server
cat > /etc/systemd/system/runa-cred.service <<UNIT
[Unit]
Description=runa TURN credential service
After=network.target

[Service]
Environment=RUNA_ORIGIN=$ORIGIN
ExecStart=/usr/bin/python3 /usr/local/bin/runa-cred-server
Restart=always
DynamicUser=yes
SupplementaryGroups=turnserver
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable runa-cred >/dev/null 2>&1
systemctl restart runa-cred

echo "==> 7/8 https для выдачи паролей (caddy, сертификат Let's Encrypt)"
# С 2026-11-02 caddy ещё и раздаёт сам сайт из /var/www/runa (см. ../server/deploy-site.sh).
# Раньше этот шаг затирал Caddyfile до «только /cred» — и сайт пропадал. Теперь раздача сайта сохраняется.
WEBROOT="${RUNA_WEBROOT:-/var/www/runa}"
if [ -f "$WEBROOT/index.html" ]; then
  echo "    сайт найден в $WEBROOT — оставляю его раздачу"
  HDRS=""; [ -f /etc/caddy/runa-headers.conf ] && HDRS="import /etc/caddy/runa-headers.conf"
  SITE_HANDLE="handle {
    root * $WEBROOT
    encode zstd gzip
    @fresh path / /*.html /*.json /sw.js /manifest.webmanifest
    header @fresh Cache-Control \"no-cache\"
    @manifest path /manifest.webmanifest
    header @manifest Content-Type application/manifest+json
    header X-Content-Type-Options nosniff
    $HDRS
    file_server
  }"
else
  SITE_HANDLE="handle {
    respond 404
  }"
fi
# почтовый сервер (фаза 4) проксируем, только если он установлен: тот же блок, что в deploy-site.sh
Q_BLOCK=""
if [ -f /etc/systemd/system/runa-mailbox.service ]; then
  Q_BLOCK="handle /q/* {
    request_body {
      max_size 128KB
    }
    reverse_proxy 127.0.0.1:8788
  }"
fi
[ -f /etc/caddy/Caddyfile ] && cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-setup-turn
cat > /etc/caddy/Caddyfile <<CADDY
{
  admin off
}
$HOST {
  log {
    output discard
  }
  handle /cred {
    reverse_proxy 127.0.0.1:8787
  }
  $Q_BLOCK
  $SITE_HANDLE
}
CADDY
caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1 || {
  echo "    новый Caddyfile не прошёл проверку — возвращаю прежний"
  [ -f /etc/caddy/Caddyfile.before-setup-turn ] && cp /etc/caddy/Caddyfile.before-setup-turn /etc/caddy/Caddyfile
}
systemctl enable caddy >/dev/null 2>&1
systemctl restart caddy

echo "==> 8/8 правлю сайт и проверяю"
if [ -d "$SITE" ]; then python3 "$HERE/patch-site.py" "$SITE" "$HOST" "$IP"; else echo "    папки сайта нет ($SITE) — пропускаю; запусти patch-site.py позже"; fi

if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  echo "    ufw включён — открываю порты"
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
  ufw allow 3478/udp >/dev/null; ufw allow 3478/tcp >/dev/null
  ufw allow 49152:65535/udp >/dev/null
fi
echo
bash "$HERE/check-turn.sh" "$HOST" "$IP" || { echo; echo "проверка не прошла — смотри подсказки выше"; exit 1; }
echo
echo "ГОТОВО. Дальше: выложи сайт на свой сервер (bash ../server/deploy-site.sh) или, как запасной вариант, в Cloudflare (deploy.sh)."
