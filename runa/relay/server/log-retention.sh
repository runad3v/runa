#!/bin/bash
# runa: журналы сервера хранятся не дольше двух суток (находка A8 аудита, docs/09-audit-v26.md).
#
# Зачем. В журналах входа (journald, auth.log, wtmp) месяцами лежит, кто и с какого адреса управлял сервером.
# Если сервер изымут или взломают, по ним видно владельца. Двух суток хватает, чтобы разобраться со сбоем и чтобы
# fail2ban видел подбор пароля; дольше хранить незачем.
#
# Что делает: journald — не дольше 2 суток и не больше 200 МБ; auth.log, syslog и соседи — раз в сутки, две копии;
# wtmp и btmp (успешные и неудачные входы) — раз в сутки, одна копия. Старые архивы, которые новые правила сами уже
# не уберут, удаляет. Службы руны, docker, сеть и Amnezia не трогает.
# Особенность journald: он удаляет журнал файлами. Файл, в котором есть записи старше двух суток, уходит целиком,
# поэтому при первом запуске пропадает и недавнее (на сервере руны 2026-11-15 журнал начался заново с момента запуска).
# Запускать от root:
#   bash log-retention.sh          применить
#   bash log-retention.sh --check  только показать, что есть сейчас
# Откат: вернуть файлы из папки /root/log-retention-before-<дата> на место и удалить
# /etc/systemd/journald.conf.d/runa-retention.conf, затем systemctl restart systemd-journald.
set -u

show() {
  echo "--- journald: $(journalctl --disk-usage 2>/dev/null | tail -1)"
  echo "--- самая старая запись journald: $(journalctl -o short-iso 2>/dev/null | head -1 | cut -c1-25)"
  echo "--- файлы входов и системные:"
  ls -la /var/log 2>/dev/null | awk '$9 ~ /^(auth\.log|syslog|kern\.log|wtmp|btmp)/ {printf "    %10d  %s %s  %s\n", $5, $6, $7, $9}'
}

if [ "${1:-}" = "--check" ]; then show; exit 0; fi
[ "$(id -u)" = 0 ] || { echo "нужен root"; exit 1; }

STAMP=$(date +%Y%m%d-%H%M%S)
BK=/root/log-retention-before-$STAMP
mkdir -p "$BK" || exit 1
for f in rsyslog wtmp btmp; do [ -f /etc/logrotate.d/$f ] && cp -a /etc/logrotate.d/$f "$BK/"; done
[ -d /etc/systemd/journald.conf.d ] && cp -a /etc/systemd/journald.conf.d "$BK/journald.conf.d"
echo "прежние настройки сохранены: $BK"

echo "=== было ==="; show

# 1. journald
mkdir -p /etc/systemd/journald.conf.d
printf '%s\n' '# runa: журнал не дольше двух суток (log-retention.sh)' '[Journal]' 'MaxRetentionSec=2day' 'MaxFileSec=1day' 'SystemMaxUse=200M' \
  > /etc/systemd/journald.conf.d/runa-retention.conf

# 2. logrotate: чаще и меньше копий
restore() { for f in rsyslog wtmp btmp; do [ -f "$BK/$f" ] && cp -a "$BK/$f" /etc/logrotate.d/$f; done; }
if [ -f /etc/logrotate.d/rsyslog ]; then
  sed -i -E 's/^([[:space:]]*)rotate [0-9]+$/\1rotate 2/; s/^([[:space:]]*)(weekly|monthly)$/\1daily/' /etc/logrotate.d/rsyslog
fi
if [ -f /etc/logrotate.d/wtmp ]; then
  sed -i -E 's/^([[:space:]]*)(weekly|monthly)$/\1daily/; s/^([[:space:]]*)rotate [0-9]+$/\1rotate 1/; /^[[:space:]]*minsize/d' /etc/logrotate.d/wtmp
fi
if [ -f /etc/logrotate.d/btmp ]; then
  sed -i -E 's/^([[:space:]]*)(weekly|monthly)$/\1daily/; s/^([[:space:]]*)rotate [0-9]+$/\1rotate 1/' /etc/logrotate.d/btmp
fi
if logrotate -d /etc/logrotate.conf 2>&1 | grep -qi '^error:'; then
  echo "logrotate не принял настройки — возвращаю прежние, ничего не удалял"; restore
  rm -f /etc/systemd/journald.conf.d/runa-retention.conf; exit 1
fi

# 3. применить сейчас
systemctl restart systemd-journald
journalctl --rotate >/dev/null 2>&1
journalctl --vacuum-time=2d >/dev/null 2>&1
# Каталог /var/log в Ubuntu доступен на запись группе syslog, и logrotate без строки «su root adm» из общего конфига
# такие журналы пропускает. Поэтому крутим через временный конфиг с этой строкой, а не файлом из logrotate.d напрямую.
SU=$(grep -E '^[[:space:]]*su[[:space:]]' /etc/logrotate.conf | head -1)
TMPCONF=$(mktemp)
for f in rsyslog wtmp btmp; do
  [ -f /etc/logrotate.d/$f ] || continue
  printf '%s\ninclude /etc/logrotate.d/%s\n' "$SU" "$f" > "$TMPCONF"
  logrotate -f "$TMPCONF" 2>&1 | grep -i '^error' && echo "    ($f: logrotate пропустил, уйдёт при ночной ротации)"
done
rm -f "$TMPCONF"
# архивы с номерами, до которых новые правила уже не дотянутся (остались бы навсегда)
rm -f /var/log/auth.log.[3-9]* /var/log/syslog.[3-9]* /var/log/kern.log.[3-9]* /var/log/mail.log.[3-9]* /var/log/user.log.[3-9]* /var/log/cron.log.[3-9]*
rm -f /var/log/wtmp.[2-9]* /var/log/btmp.[2-9]*

echo "=== стало ==="; show
bad=0
for s in systemd-journald rsyslog; do
  st=$(systemctl is-active $s 2>/dev/null); echo "    $s: $st"; [ "$st" = active ] || bad=1
done
[ $bad = 0 ] && echo "ГОТОВО: журналы хранятся не дольше двух суток (старое уйдёт само за 1-2 дня)" || { echo "ВНИМАНИЕ: служба журналов не активна, см. выше"; exit 1; }
