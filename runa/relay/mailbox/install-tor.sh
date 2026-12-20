#!/bin/bash
# runa: адрес .onion для сайта и почты. Тот, кто заходит через Tor, не показывает серверу свой IP.
# Трогает только: пакет tor, /etc/tor/torrc, настройки сайта и службу почты (список разрешённых адресов).
# НЕ трогает: docker, iptables, ufw, coturn, Amnezia. Порты наружу не открывает: Tor сам ходит наружу.
# Повторный запуск безопасен: адрес .onion сохраняется в /var/lib/tor/runa.   Откат: bash install-tor.sh --rollback
set -u
SITE=${RUNA_SRC:-/root/runa-v4/site}; UNIT=/etc/systemd/system/runa-mailbox.service; HS=/var/lib/tor/runa
if [ "${1:-}" = "--rollback" ]; then
  systemctl disable --now tor >/dev/null 2>&1
  [ -f /etc/tor/torrc.runa-orig ] && cp /etc/tor/torrc.runa-orig /etc/tor/torrc
  mv "$HS" "$HS.off.$(date +%s)" 2>/dev/null
  python3 - "$SITE/turn-config.json" <<'PY'
import json, sys
c = json.load(open(sys.argv[1])); c.pop('onion', None); json.dump(c, open(sys.argv[1], 'w'), indent=1)
PY
  if RUNA_FORCE=1 bash /root/deploy-site.sh; then echo "ОТКАТ: tor выключен, сайт работает как раньше"; exit 0; fi
  echo "АВАРИЯ: tor выключен, но выкладка сайта не прошла"; exit 1
fi
if [ ! -s "$HS/hostname" ] && ss -ltn | grep -q "127.0.0.1:8090 "; then echo "СТОП: порт 8090 занят"; exit 1; fi
grep -q 'TOR_HOSTNAME' /root/deploy-site.sh || { echo "СТОП: /root/deploy-site.sh старый, сначала обнови его"; exit 1; }
# needrestart в режиме «только показать»: иначе apt мог бы перезапустить docker вместе с Amnezia
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l NEEDRESTART_SUSPEND=1
command -v tor >/dev/null || { apt-get update -qq && apt-get install -y -qq --no-upgrade tor >/dev/null; } || { echo "СТОП: tor не поставился"; exit 1; }
[ -f /etc/tor/torrc.runa-orig ] || cp /etc/tor/torrc /etc/tor/torrc.runa-orig
cat > /etc/tor/torrc <<EOF
# runa: только скрытый сервис, не прокси и не ретранслятор. Журнал только об ошибках.
SocksPort ${RUNA_TOR_SOCKS:-0}
ORPort 0
ExitRelay 0
Log err syslog
HiddenServiceDir $HS/
HiddenServiceVersion 3
HiddenServicePort 80 127.0.0.1:8090
EOF
systemctl enable tor >/dev/null 2>&1; systemctl restart tor
for _ in $(seq 1 40); do [ -s "$HS/hostname" ] && break; sleep 2; done
[ -s "$HS/hostname" ] || { echo "СТОП: tor не создал адрес, смотри journalctl -u tor@default"; exit 1; }
ONION=$(cat "$HS/hostname")
python3 - "$SITE/turn-config.json" "$ONION" <<'PY'
import json, os, sys
p = sys.argv[1]; c = json.load(open(p)); c['onion'] = 'http://' + sys.argv[2]
json.dump(c, open(p + '.new', 'w'), indent=1); os.replace(p + '.new', p)
PY
if [ -f "$UNIT" ] && ! grep -q "$ONION" "$UNIT"; then
  sed -i "s|^Environment=RUNA_MAILBOX_ORIGINS=.*|&,http://$ONION|" "$UNIT"
  systemctl daemon-reload; systemctl restart runa-mailbox
fi
RUNA_FORCE=1 bash /root/deploy-site.sh || { echo "ОШИБКА: выкладка не прошла"; exit 1; }
[ "$(curl -s -o /dev/null -m 10 -w '%{http_code}' -H "Host: $ONION" http://127.0.0.1:8090/)" = 200 ] || { echo "ОШИБКА: блок .onion не отвечает"; exit 1; }
echo "ГОТОВО: http://$ONION/"
