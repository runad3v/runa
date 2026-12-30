#!/bin/bash
# runa: установка ретранслятора-микса на ОТДЕЛЬНЫЙ сервер (не тот, где почта и сайт). Ubuntu/Debian, от root.
# НЕ ПРОВЕРЕНО на живом сервере: второго сервера на момент написания не было. Проверен только синтаксис (bash -n).
#
#   RUNA_MIX_UPSTREAM=https://lowvisibility.net/q \
#   RUNA_MIX_ORIGINS=https://lowvisibility.net,http://АДРЕС.onion \
#   bash install-mix.sh
#
# Что делает: ставит caddy (если его нет), кладёт mix_server.py в /usr/local/bin/runa-mix, создаёт службу runa-mix
# (в песочнице, без журнала), создаёт общий с почтой секрет в /etc/runa-mix/env и пишет Caddyfile:
# https://<ip-через-дефисы>.sslip.io/r/* → 127.0.0.1:8789. В конце печатает адрес ретранслятора и что сделать дальше.
# Существующий Caddyfile не перезаписывает: если он уже есть и не наш, покажет блок, который надо добавить руками.
# Откат: systemctl disable --now runa-mix; rm /etc/systemd/system/runa-mix.service /usr/local/bin/runa-mix; rm -r /etc/runa-mix
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
UP="${RUNA_MIX_UPSTREAM:?нужен адрес почты, например https://lowvisibility.net/q}"
ORIGINS="${RUNA_MIX_ORIGINS:?нужны адреса сайта через запятую (https-адрес и адрес .onion)}"
IP="${RUNA_MIX_IP:-$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i <= NF; i++) if ($i == "src") print $(i + 1)}' | head -1)}"
[ -n "$IP" ] || { echo "не понял адрес сервера: задай RUNA_MIX_IP=1.2.3.4"; exit 1; }
HOST="${RUNA_MIX_HOST:-$(echo "$IP" | tr . -).sslip.io}"
[ -f "$HERE/mix_server.py" ] || { echo "рядом должен лежать mix_server.py"; exit 1; }
command -v python3 >/dev/null || { echo "нужен python3"; exit 1; }

echo "==> 1/5 секрет, общий с почтой"
mkdir -p /etc/runa-mix; chmod 700 /etc/runa-mix
if [ ! -s /etc/runa-mix/env ]; then
  (umask 077; printf 'RUNA_MIX_KEY=%s\n' "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" > /etc/runa-mix/env)
fi

echo "==> 2/5 служба"
install -m 755 "$HERE/mix_server.py" /usr/local/bin/runa-mix
install -d -m 755 /usr/local/share/runa
[ -f "$HERE/ru-nets.txt" ] && install -m 644 "$HERE/ru-nets.txt" /usr/local/share/runa/ru-nets.txt
cat > /etc/systemd/system/runa-mix.service <<UNIT
[Unit]
Description=runa mix relay
After=network-online.target
Wants=network-online.target

[Service]
Environment=RUNA_MIX_UPSTREAM=$UP
Environment=RUNA_MIX_ORIGINS=$ORIGINS
Environment=RUNA_MIX_PORT=8789
Environment=RUNA_MIX_RU_NETS=/usr/local/share/runa/ru-nets.txt
EnvironmentFile=/etc/runa-mix/env
ExecStart=/usr/bin/python3 /usr/local/bin/runa-mix
Restart=always
RestartSec=2
DynamicUser=yes
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
StandardOutput=null
StandardError=null

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable runa-mix >/dev/null 2>&1
systemctl restart runa-mix

echo "==> 3/5 caddy"
command -v caddy >/dev/null || { apt-get update -qq && apt-get install -y -qq caddy; }
BLOCK="$HOST {
	log {
		output discard
	}
	handle /r/* {
		request_body {
			max_size 5MB
		}
		reverse_proxy 127.0.0.1:8789
	}
	handle {
		respond 404
	}
}"
CF=/etc/caddy/Caddyfile
if [ ! -f "$CF" ] || grep -q "runa-mix" "$CF" || ! grep -qE '^[^#{[:space:]]' "$CF" || grep -q "Caddy works" "$CF" || grep -q "^:80 {" "$CF"; then
  [ -f "$CF" ] && cp -a "$CF" "$CF.before-runa-mix"
  printf '# runa-mix: ретранслятор руны. журнала нет.\n{\n\tadmin off\n}\n%s\n' "$BLOCK" > "$CF"
  caddy validate --config "$CF" >/dev/null
  systemctl restart caddy
else
  echo "В /etc/caddy/Caddyfile уже есть другие сайты: его не трогаю. Добавь этот блок сам и перезапусти caddy:"
  echo "$BLOCK"
fi

echo "==> 4/5 проверка"
sleep 3
systemctl is-active runa-mix
curl -fsS -m 20 "https://$HOST/r/health" && echo || echo "пока не отвечает по https (сертификат выдаётся до минуты): повтори curl https://$HOST/r/health"

echo "==> 5/5 дальше"
echo "адрес ретранслятора:  https://$HOST/r"
echo "общий секрет лежит в /etc/runa-mix/env (строка RUNA_MIX_KEY=…). Его нужно вписать на сервере ПОЧТЫ и больше нигде не хранить."
echo "Что делать на сервере почты и в сайте — docs/10-mix-design.md, раздел «Как включить»."
