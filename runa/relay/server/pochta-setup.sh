#!/bin/bash
# runa: сервер «почта». Почтовый сервер, адреса .onion и I2P, папки сайта. Снаружи доступен только «входу».
# sudo RUNA_DOMAIN=… RUNA_VHOD_IP=… RUNA_MIX_KEY=… RUNA_SITE_OWNER=vela bash pochta-setup.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "нужен root"; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"
DOMAIN="${RUNA_DOMAIN:?RUNA_DOMAIN}"
API="${RUNA_API:-api.$DOMAIN}"
VHOD="${RUNA_VHOD_IP:?RUNA_VHOD_IP}"
MIX_KEY="${RUNA_MIX_KEY:?RUNA_MIX_KEY}"
OWNER="${RUNA_SITE_OWNER:-${SUDO_USER:-root}}"
ROOT=/srv/runa
[ -f "$HERE/mailbox_server.py" ] || { echo "рядом нет mailbox_server.py"; exit 1; }
[ -f "$HERE/requirements-server.txt" ] || { echo "рядом нет requirements-server.txt"; exit 1; }
PY=/opt/runa-py/bin/python
export DEBIAN_FRONTEND=noninteractive
step() { echo "=== $*"; }

step "пакеты"
if [ ! -f /etc/apt/sources.list.d/purplei2p-ubuntu-i2pd-*.sources ]; then
  apt-get install -y -q software-properties-common >/dev/null
  add-apt-repository -y ppa:purplei2p/i2pd >/dev/null
fi
apt-get install -y -q -o Dpkg::Options::=--force-confold tor i2pd python3-venv >/dev/null

step "python для почты: cryptography с ML-KEM, версии и хэши закреплены"
[ -x "$PY" ] || python3 -m venv /opt/runa-py
"$PY" -m pip install -q --no-cache-dir --require-hashes --only-binary :all: -r "$HERE/requirements-server.txt"
"$PY" -c 'from cryptography.hazmat.primitives.asymmetric.mlkem import MLKEM768PrivateKey as K; K.generate()'

step "tor"
cat > /etc/tor/torrc <<'EOF'
SocksPort 0
ORPort 0
ExitRelay 0
Log err syslog
HiddenServiceDir /var/lib/tor/runa/
HiddenServiceVersion 3
HiddenServicePort 80 127.0.0.1:8090
HiddenServiceDir /var/lib/tor/runa-main/
HiddenServiceVersion 3
HiddenServicePort 80 127.0.0.1:8090
EOF
# 32 служебных адреса только для /q — «дорожки» для Tor Browser (docs/18-plan-final.md). Ключи главного runa….onion и дорожек —
# из коробки секретов бэкапа (ONION_KEYS=<папка с main/ и s00…s31/>); без неё Tor заведёт новые, и адреса сменятся.
for i in $(seq -w 0 31); do printf 'HiddenServiceDir /var/lib/tor/runa-s%s/\nHiddenServiceVersion 3\nHiddenServicePort 80 127.0.0.1:8092\n' "$i" >> /etc/tor/torrc; done
if [ -n "${ONION_KEYS:-}" ] && [ -d "$ONION_KEYS" ]; then
  for d in "$ONION_KEYS"/*/; do n=$(basename "$d"); dst=/var/lib/tor/runa-$n; mkdir -p "$dst"; cp "$d"hs_ed25519_* "$d"hostname "$dst"/; chown -R debian-tor:debian-tor "$dst"; chmod 700 "$dst"; chmod 600 "$dst"/*; done
fi
systemctl enable tor >/dev/null 2>&1; systemctl restart tor

step "i2p"
cat > /etc/i2pd/i2pd.conf <<'EOF'
log = none
ipv4 = true
ipv6 = false
bandwidth = L
notransit = true
port = 14072
tunconf = /etc/i2pd/tunnels.conf

[http]
enabled = true
address = 127.0.0.1
port = 7070

[httpproxy]
enabled = false

[socksproxy]
enabled = false

[sam]
enabled = false

[bob]
enabled = false

[i2cp]
enabled = false

[i2pcontrol]
enabled = false

[upnp]
enabled = false
EOF
cat > /etc/i2pd/tunnels.conf <<'EOF'
[runa]
type = http
host = 127.0.0.1
port = 8091
keys = runa.dat
EOF
systemctl enable i2pd >/dev/null 2>&1; systemctl restart i2pd

for _ in $(seq 1 60); do [ -s /var/lib/tor/runa/hostname ] && [ -s /var/lib/i2pd/runa.dat ] && break; sleep 2; done
ONION=$(cat /var/lib/tor/runa/hostname)
B32=$(python3 - <<'PY'
import base64, hashlib
k = open('/var/lib/i2pd/runa.dat', 'rb').read()
n = 387 + int.from_bytes(k[385:387], 'big')
print(base64.b32encode(hashlib.sha256(k[:n]).digest()).decode().lower().rstrip('=') + '.b32.i2p')
PY
)
echo "$B32" > /var/lib/i2pd/runa.b32
for _ in $(seq 1 60); do [ -s /var/lib/tor/runa-main/hostname ] && break; sleep 1; done
MAIN=$(cat /var/lib/tor/runa-main/hostname)
ORIGINS="https://$DOMAIN,http://$ONION,http://$MAIN,http://$B32"

step "почтовый сервер"
install -m 755 "$HERE/mailbox_server.py" /usr/local/bin/runa-mailbox
cat > /etc/systemd/system/runa-mailbox.service <<EOF
[Unit]
Description=runa mailbox
After=network.target

[Service]
Environment=RUNA_MAILBOX_PORT=8788
Environment=RUNA_MAILBOX_ORIGINS=$ORIGINS
Environment=RUNA_MAILBOX_MIX=8
# каналы и группы: всего до 4 ГБ лент (на одну — до 300 МБ), вся база — до 6 ГБ из 20 на диске
Environment=RUNA_MAILBOX_MAX_DB=6442450944
Environment=RUNA_MAILBOX_FEEDS_TOTAL=4294967296
ExecStart=$PY /usr/local/bin/runa-mailbox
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
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
RestrictNamespaces=yes
LockPersonality=yes
MemoryMax=256M

[Install]
WantedBy=multi-user.target
EOF
install -d -m 755 /etc/systemd/system/runa-mailbox.service.d
(umask 077; printf '[Service]\nEnvironment=RUNA_MAILBOX_MIX_KEY=%s\n' "$MIX_KEY" > /etc/systemd/system/runa-mailbox.service.d/mix.conf)
systemctl daemon-reload; systemctl enable runa-mailbox >/dev/null 2>&1; systemctl restart runa-mailbox
for _ in $(seq 1 20); do curl -fs -m 2 http://127.0.0.1:8788/q/health >/dev/null && break; sleep 1; done
OBKEY=$(curl -fs -m 5 http://127.0.0.1:8788/q/obkey)
MPK=$(printf '%s' "$OBKEY" | python3 -c 'import json,sys; print(json.load(sys.stdin)["k"])')
KPK=$(printf '%s' "$OBKEY" | python3 -c 'import json,sys; print(json.load(sys.stdin)["kk"])')

step "папки сайта"
install -d -m 755 -o "$OWNER" -g "$OWNER" "$ROOT" "$ROOT/site" "$ROOT/backups"
[ -f "$HERE/deploy-site.sh" ] && install -m 755 -o "$OWNER" -g "$OWNER" "$HERE/deploy-site.sh" "$ROOT/deploy-site.sh"
VHOD_IP="$VHOD" API="$API" ONION="$MAIN" MPK="$MPK" KPK="$KPK" OUT="$ROOT/site/turn-config.json" python3 - <<'PY'
import json, os
e = os.environ
cfg = {'cred': f"https://{e['API']}/cred",
       'urls': [f"turn:{e['VHOD_IP']}:3478?transport=udp", f"turn:{e['VHOD_IP']}:3478?transport=tcp"],
       'mailbox': '/q',
       'onion': f"http://{e['ONION']}",
       'mix': {'url': f"https://{e['API']}/r", 'mpk': e['MPK'], 'kpk': e['KPK']},
       'lanes': ['http://' + open(f'/var/lib/tor/runa-s{i:02d}/hostname').read().strip() for i in range(32)]}
json.dump(cfg, open(e['OUT'], 'w'), indent=1)
PY
chown "$OWNER:$OWNER" "$ROOT/site/turn-config.json"

step "файрвол: 80 и 443 только для входа"
ufw delete allow 80/tcp >/dev/null 2>&1 || true
ufw delete allow 443/tcp >/dev/null 2>&1 || true
ufw delete allow 443/udp >/dev/null 2>&1 || true
ufw allow proto tcp from "$VHOD" to any port 80,443 >/dev/null
ufw allow 14072 >/dev/null

step "итог"
for s in tor i2pd runa-mailbox; do echo "  $s: $(systemctl is-active "$s")"; done
echo "  почта: $(curl -s -m 5 http://127.0.0.1:8788/q/health)"
echo "  onion: $MAIN (старый: $ONION), дорожек: 32"
echo "  i2p:   $B32"
echo "  ключ почты для микса: $MPK"
[ -f "$HERE/harden.sh" ] && bash "$HERE/harden.sh"
echo "ГОТОВО"
