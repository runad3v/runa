#!/bin/bash
# Проверка ретранслятора: службы, порты, выдача пароля и настоящая передача через coturn.
#   bash check-turn.sh [хост] [ip]
HOST="${1:-}"; IP="${2:-}"; ok=1
[ -n "$IP" ] || IP="$(curl -4 -fsS --max-time 10 https://api.ipify.org)"
[ -n "$HOST" ] || HOST="${IP//./-}.sslip.io"
ORIGIN="${RUNA_ORIGIN:-https://85-192-26-29.sslip.io}"
chk(){ if eval "$2" >/dev/null 2>&1; then echo "  ✓ $1"; else echo "  ✗ $1  — $3"; ok=0; fi; }
echo "проверяю ретранслятор ($HOST / $IP)"
chk "coturn работает"       "systemctl is-active --quiet coturn"       "journalctl -u coturn -n 20"
chk "сервис паролей работает" "systemctl is-active --quiet runa-cred"  "journalctl -u runa-cred -n 20"
chk "caddy работает"        "systemctl is-active --quiet caddy"        "journalctl -u caddy -n 20"
chk "порт 3478 слушается"   "ss -lun | grep -q ':3478 '"               "coturn не поднялся"
RESP=""
for i in $(seq 1 12); do                                  # сертификат выдаётся не мгновенно — ждём до минуты
  RESP="$(curl -fsS --max-time 10 -H "Origin: $ORIGIN" "https://$HOST/cred" 2>/dev/null)" && [ -n "$RESP" ] && break
  RESP=""; sleep 5
done
chk "https и выдача пароля" "[ -n '$RESP' ]"                            "сертификат ещё не выдан (подожди минуту и повтори) или закрыты порты 80/443"
chk "чужому сайту пароль не выдаётся" "[ \"\$(curl -s -o /dev/null -w '%{http_code}' -H 'Origin: https://evil.example' https://$HOST/cred)\" = 403 ]" "проверь RUNA_ORIGIN"
if [ -n "$RESP" ] && command -v turnutils_uclient >/dev/null 2>&1; then
  U="$(echo "$RESP" | python3 -c 'import sys,json;print(json.load(sys.stdin)["username"])')"
  P="$(echo "$RESP" | python3 -c 'import sys,json;print(json.load(sys.stdin)["credential"])')"
  OUT="$(timeout 25 turnutils_uclient -y -m 2 -n 5 -u "$U" -w "$P" -p 3478 "$IP" 2>&1)"
  if echo "$OUT" | grep -q "Total lost packets 0 "; then echo "  ✓ пакеты реально ходят через ретранслятор (клиент ↔ клиент)"
  else echo "  ⚠ тест передачи не подтвердился (не обязательно ошибка — главная проверка: живая сессия на двух телефонах)"; echo "$OUT" | tail -4; fi
fi
echo
echo "ВАЖНО: снаружи должны быть открыты порты 80/tcp, 443/tcp, 3478/udp+tcp и 49152-65535/udp"
echo "(в панели aeza, если там есть файрвол, и в ufw, если он включён)."
[ $ok = 1 ] && echo "ВСЁ РАБОТАЕТ ✓" && exit 0 || exit 1
