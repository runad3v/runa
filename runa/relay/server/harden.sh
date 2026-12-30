#!/bin/bash
# runa: усиление обоих серверов по итогам аудита 2026-12-29 (docs/23-audit-r78.md). Повторный запуск безопасен.
#   sudo bash harden.sh          применить
#   sudo bash harden.sh --check  только показать
set -uo pipefail
[ "$(id -u)" = 0 ] || { echo "нужен root"; exit 1; }
bad=0
SERVICES="runa-mailbox runa-mix runa-cred coturn caddy haproxy tor@default i2pd"
have() { systemctl cat "$1.service" >/dev/null 2>&1; }

check() {
  echo "журнал файрвола: $(ufw status verbose | awk -F': ' '/Logging/{print $2}'), файлов: $(ls /var/log/ufw.log* 2>/dev/null | wc -l)"
  echo "журнал fail2ban: файлов $(ls /var/log/fail2ban.log* 2>/dev/null | wc -l)"
  echo "снимки памяти: core_pattern=$(cat /proc/sys/kernel/core_pattern) suid_dumpable=$(cat /proc/sys/fs/suid_dumpable)"
  for s in $SERVICES; do
    have "$s" || continue
    p=$(systemctl show -p MainPID --value "$s")
    echo "$s: $(systemctl is-active "$s"), в подкачке $(awk '/VmSwap/{print $2}' "/proc/$p/status" 2>/dev/null || echo '?') КБ, потолок подкачки $(systemctl show -p MemorySwapMax --value "$s")"
  done
}
if [ "${1:-}" = "--check" ]; then check; exit 0; fi

echo "=== журналы: файрвол молчит, fail2ban пишет в journald (двое суток)"
ufw logging off >/dev/null || bad=1
rm -f /var/log/ufw.log*
if [ -d /etc/fail2ban ]; then
  mkdir -p /etc/fail2ban/fail2ban.d
  printf '[Definition]\nlogtarget = SYSOUT\ndbpurgeage = 1d\n' > /etc/fail2ban/fail2ban.d/runa.conf
  systemctl restart fail2ban && rm -f /var/log/fail2ban.log* || bad=1
fi
systemctl kill -s HUP rsyslog 2>/dev/null

echo "=== снимки памяти выключены"
DEBIAN_FRONTEND=noninteractive apt-get purge -y -q apport apport-symptoms python3-apport >/dev/null 2>&1
printf 'kernel.core_pattern = |/bin/false\nfs.suid_dumpable = 0\n' > /etc/sysctl.d/99-runa-core.conf
sysctl -q -p /etc/sysctl.d/99-runa-core.conf || bad=1
rm -rf /var/crash/* /var/lib/systemd/coredump/*

echo "=== память служб не уходит на диск"
for s in $SERVICES; do
  have "$s" || continue
  mkdir -p "/etc/systemd/system/$s.service.d"
  { printf '[Service]\nMemorySwapMax=0\nLimitCORE=0\n'
    case "$s" in
      runa-*) printf '%s\n' 'CapabilityBoundingSet=' 'AmbientCapabilities=' 'ProtectKernelLogs=yes' 'ProtectClock=yes' 'ProtectHostname=yes' 'ProtectProc=invisible' 'RestrictSUIDSGID=yes' 'RestrictRealtime=yes' 'SystemCallArchitectures=native' 'SystemCallFilter=@system-service' 'SystemCallErrorNumber=EPERM' ;;
      coturn) printf '%s\n' 'NoNewPrivileges=yes' 'CapabilityBoundingSet=' 'ProtectSystem=strict' 'ProtectHome=yes' 'PrivateDevices=yes' 'ProtectKernelTunables=yes' 'ProtectKernelModules=yes' 'ProtectKernelLogs=yes' 'ProtectControlGroups=yes' 'ProtectClock=yes' 'ProtectProc=invisible' 'RestrictNamespaces=yes' 'RestrictSUIDSGID=yes' 'RestrictRealtime=yes' 'LockPersonality=yes' 'RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK' 'SystemCallArchitectures=native' 'SystemCallFilter=@system-service' 'MemoryMax=256M' ;;
    esac; } > "/etc/systemd/system/$s.service.d/runa-harden.conf"
done
systemctl daemon-reload
for s in $SERVICES; do
  have "$s" || continue
  systemctl restart "$s"; sleep 3
  if [ "$(systemctl is-active "$s")" != active ]; then
    echo "  $s не поднялась с усилением — возвращаю как было"; bad=1
    rm -f "/etc/systemd/system/$s.service.d/runa-harden.conf"; systemctl daemon-reload
    systemctl reset-failed "$s" 2>/dev/null          # иначе после нескольких падений подряд systemd откажется запускать и прежнюю
    systemctl restart "$s"; sleep 3
    [ "$(systemctl is-active "$s")" = active ] || echo "  !!! $s НЕ РАБОТАЕТ и без усиления: journalctl -u $s"
  fi
done

echo "=== стало"; check
[ $bad = 0 ] && echo "ГОТОВО" || { echo "ВНИМАНИЕ: не всё применилось, см. выше"; exit 1; }
