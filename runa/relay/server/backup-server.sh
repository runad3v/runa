#!/bin/bash
# Бэкап настроек сервера и собранных файлов. Запуск на VPS:  bash backup-server.sh
# Секреты (токен бота, секрет ретранслятора) в архив НЕ кладутся — они восстанавливаются заново.
# Обновлено 2026-11: добавлены живой сайт (/var/www/runa), заголовки caddy и deploy-site.sh.
# Amnezia VPN (docker) сюда НЕ входит — её настройки живут в приложении Amnezia на ПК.
set -e
OUT="/root/runa-server-backup-$(date +%Y%m%d-%H%M).tar.gz"
FILES="/etc/caddy/Caddyfile /etc/caddy/runa-headers.conf /etc/systemd/system/runa-cred.service /etc/systemd/system/runa-bot.service /usr/local/bin/runa-cred-server /opt/runa/bot.py /opt/runa/requirements.txt /root/deploy-site.sh /var/www/runa"
SITE="/root/runa-v4/site"
LIST=""
for f in $FILES; do [ -e "$f" ] && LIST="$LIST $f"; done
for f in runa-crypto.js turn-config.json fonts session.html _headers; do [ -e "$SITE/$f" ] && LIST="$LIST $SITE/$f"; done
# в turnserver.conf лежит секрет — кладём копию без него
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
if [ -f /etc/turnserver.conf ]; then
  sed 's/^static-auth-secret=.*/static-auth-secret=<СГЕНЕРИРУЕТСЯ-ЗАНОВО-setup-turn.sh>/' /etc/turnserver.conf > "$TMP/turnserver.conf.nosecret"
else
  : > "$TMP/turnserver.conf.nosecret"
fi
tar -czf "$OUT" $LIST -C "$TMP" turnserver.conf.nosecret 2>/dev/null
echo "готово: $OUT"
echo "скачай его через SFTP (Termius) и положи к проекту. Токен бота и секрет ретранслятора храни отдельно (менеджер паролей)."
