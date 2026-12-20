#!/bin/bash
# runa: базовая защита чистого Ubuntu 24.04 (почта и вход). Запуск: sudo bash base-setup.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "нужен root"; exit 1; }
export DEBIAN_FRONTEND=noninteractive
APT=(-y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)

SSH_USER="${RUNA_SSH_USER:-${SUDO_USER:-}}"
PORTS="${RUNA_PORTS:-80/tcp 443/tcp 443/udp}"
[ -n "$SSH_USER" ] && id "$SSH_USER" >/dev/null || { echo "не знаю пользователя SSH (RUNA_SSH_USER)"; exit 1; }
[ -s "/home/$SSH_USER/.ssh/authorized_keys" ] || { echo "у $SSH_USER нет ключа SSH — стоп"; exit 1; }

step() { echo; echo "=== $*"; }

step "лишние службы"
systemctl disable --now multipathd.service multipathd.socket 2>/dev/null || true
apt-get purge "${APT[@]}" snapd modemmanager udisks2 packagekit >/dev/null 2>&1 || true
rm -rf /snap /var/snap /var/lib/snapd

step "обновления"
apt-get update -q
apt-get full-upgrade "${APT[@]}" -q
apt-get install "${APT[@]}" -q ufw fail2ban unattended-upgrades needrestart
apt-get autoremove --purge "${APT[@]}" -q
mkdir -p /etc/needrestart/conf.d
echo "\$nrconf{restart} = 'a';" > /etc/needrestart/conf.d/runa.conf
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
cat > /etc/apt/apt.conf.d/52runa-upgrades <<'EOF'
Unattended-Upgrade::Remove-Unused-Dependencies "true";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:30";
EOF

step "подкачка"
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap -q /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

step "ядро"
cat > /etc/sysctl.d/90-runa.conf <<'EOF'
vm.swappiness = 10
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
net.ipv4.tcp_mtu_probing = 1
kernel.kptr_restrict = 2
kernel.dmesg_restrict = 1
kernel.sysrq = 0
kernel.yama.ptrace_scope = 2
kernel.unprivileged_bpf_disabled = 1
net.core.bpf_jit_harden = 2
kernel.core_pattern = |/bin/false
fs.suid_dumpable = 0
fs.protected_fifos = 2
fs.protected_regular = 2
net.ipv4.tcp_syncookies = 1
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.default.rp_filter = 1
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.default.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
net.ipv6.conf.all.accept_redirects = 0
net.ipv6.conf.default.accept_redirects = 0
net.ipv6.conf.all.accept_source_route = 0
net.ipv4.icmp_echo_ignore_broadcasts = 1
EOF
sysctl -q --system
printf '* hard core 0\n' > /etc/security/limits.d/90-runa.conf

step "SSH"
cat > /etc/ssh/sshd_config.d/10-runa.conf <<EOF
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey
AllowUsers $SSH_USER
MaxAuthTries 3
MaxSessions 4
LoginGraceTime 20
X11Forwarding no
AllowAgentForwarding no
AllowTcpForwarding local
PermitTunnel no
ClientAliveInterval 300
ClientAliveCountMax 2
EOF
sshd -t
systemctl restart ssh

step "файрвол"
ufw --force reset >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow 22/tcp >/dev/null
for p in $PORTS; do ufw allow "$p" >/dev/null; done
ufw --force enable >/dev/null

step "fail2ban"
cat > /etc/fail2ban/jail.d/runa.conf <<'EOF'
[DEFAULT]
backend = systemd
bantime = 1h
findtime = 10m
maxretry = 5
dbpurgeage = 1d

[sshd]
enabled = true
mode = aggressive
EOF
systemctl enable --now fail2ban >/dev/null 2>&1
systemctl restart fail2ban

step "без лишних обращений к Canonical"
[ -f /etc/default/motd-news ] && sed -i 's/^ENABLED=1/ENABLED=0/' /etc/default/motd-news
command -v pro >/dev/null && pro config set apt_news=false >/dev/null 2>&1 || true
systemctl disable --now motd-news.timer 2>/dev/null || true

step "итог"
echo "память: $(free -h | awk '/Mem/{print $3"/"$2}')  подкачка: $(swapon --show --noheadings | awk '{print $3}')"
echo "SSH: $(sshd -T | grep -E '^(passwordauthentication|permitrootlogin|allowusers) ' | tr '\n' ' ')"
ufw status | sed -n '1p;5,$p'
echo "fail2ban: $(fail2ban-client status sshd 2>/dev/null | grep -c 'Currently banned') jail sshd"
[ -f /var/run/reboot-required ] && echo "нужна перезагрузка (новое ядро)"
echo "ГОТОВО"
