#!/bin/bash
# runa: сервер «вход». Пропуск TLS к почте без расшифровки, микс, TURN и выдача паролей к нему.
# sudo RUNA_DOMAIN=… RUNA_POCHTA_IP=… RUNA_ORIGINS=https://…,http://….onion bash vhod-setup.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "нужен root"; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"
DOMAIN="${RUNA_DOMAIN:?RUNA_DOMAIN}"
API="${RUNA_API:-api.$DOMAIN}"
POCHTA="${RUNA_POCHTA_IP:?RUNA_POCHTA_IP}"
ORIGINS="${RUNA_ORIGINS:-https://$DOMAIN}"
IP="$(ip -4 route get 1.1.1.1 | awk '{for (i = 1; i <= NF; i++) if ($i == "src") print $(i + 1)}')"
for f in mix_server.py cred-server.py; do [ -f "$HERE/$f" ] || { echo "рядом нет $f"; exit 1; }; done
export DEBIAN_FRONTEND=noninteractive
step() { echo "=== $*"; }

step "пакеты"
if [ ! -f /usr/share/keyrings/caddy-stable-archive-keyring.gpg ]; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q >/dev/null
fi
apt-get install -y -q caddy haproxy coturn vnstat >/dev/null
systemctl stop testpage 2>/dev/null || true

step "секреты"
install -d -m 700 /etc/runa-turn /etc/runa-mix
[ -s /etc/runa-turn/secret ] || (umask 077; head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > /etc/runa-turn/secret)
[ -s /etc/runa-mix/env ] || (umask 077; printf 'RUNA_MIX_KEY=%s\n' "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" > /etc/runa-mix/env)

step "TURN"
cat > /etc/turnserver.conf <<EOF
listening-port=3478
listening-ip=$IP
relay-ip=$IP
external-ip=$IP
min-port=49152
max-port=65535
realm=runa
use-auth-secret
static-auth-secret=$(cat /etc/runa-turn/secret)
fingerprint
no-cli
no-tls
no-dtls
no-tcp-relay
no-multicast-peers
no-loopback-peers
denied-peer-ip=0.0.0.0-255.255.255.255
denied-peer-ip=::-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
allowed-peer-ip=$IP
user-quota=8
total-quota=200
max-bps=3000000
no-stdout-log
log-file=/dev/null
EOF
chmod 640 /etc/turnserver.conf; chown root:turnserver /etc/turnserver.conf 2>/dev/null || true
sed -i 's/^#\?TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn 2>/dev/null || true

step "службы руны"
install -m 755 "$HERE/cred-server.py" /usr/local/bin/runa-cred
install -m 755 "$HERE/mix_server.py" /usr/local/bin/runa-mix
install -d -m 755 /usr/local/share/runa
[ -f "$HERE/ru-nets.txt" ] && install -m 644 "$HERE/ru-nets.txt" /usr/local/share/runa/ru-nets.txt
unit() {
  cat > "/etc/systemd/system/$1.service" <<EOF
[Unit]
Description=$1
After=network-online.target
Wants=network-online.target

[Service]
$2
Restart=always
RestartSec=2
DynamicUser=yes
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
MemoryMax=128M
StandardOutput=null
StandardError=null

[Install]
WantedBy=multi-user.target
EOF
}
unit runa-cred "LoadCredential=secret:/etc/runa-turn/secret
Environment=RUNA_SECRET_FILE=%d/secret
Environment=RUNA_ORIGIN=$ORIGINS
Environment=RUNA_CRED_PORT=8787
ExecStart=/usr/bin/python3 /usr/local/bin/runa-cred"
unit runa-mix "EnvironmentFile=/etc/runa-mix/env
Environment=RUNA_MIX_UPSTREAM=https://$DOMAIN/q
Environment=RUNA_MIX_ORIGINS=$ORIGINS
Environment=RUNA_MIX_PORT=8789
Environment=RUNA_MIX_RU_NETS=/usr/local/share/runa/ru-nets.txt
ExecStart=/usr/bin/python3 /usr/local/bin/runa-mix"
grep -q " $DOMAIN\$" /etc/hosts || echo "$POCHTA $DOMAIN" >> /etc/hosts

step "caddy (только $API, за haproxy)"
cat > /etc/caddy/Caddyfile <<EOF
{
	admin off
	http_port 8080
	https_port 8443
	default_bind 127.0.0.1
	servers {
		listener_wrappers {
			proxy_protocol {
				allow 127.0.0.1/32
			}
			tls
		}
		protocols h1 h2
	}
	log default {
		exclude http.log.access
	}
}

$API {
	header -Server
	handle /cred {
		reverse_proxy 127.0.0.1:8787
	}
	handle /r/* {
		request_body {
			max_size 5MB
		}
		reverse_proxy 127.0.0.1:8789
	}
	handle_path /dl/* {
		root * /var/www/runa-dl
		header Content-Disposition attachment
		header X-Content-Type-Options nosniff
		header Cache-Control no-cache
		file_server
	}
	handle {
		respond 404
	}
}
EOF
install -d -m 755 /var/www/runa-dl
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1

step "haproxy: $DOMAIN → почта без расшифровки, $API → caddy"
cat > /etc/haproxy/haproxy.cfg <<EOF
global
	maxconn 4096
	user haproxy
	group haproxy
	daemon

defaults
	timeout connect 5s
	timeout client 15m
	timeout server 15m
	timeout tunnel 15m
	timeout http-request 10s

frontend tls
	mode tcp
	bind :443
	tcp-request connection track-sc0 src table per_ip
	tcp-request connection reject if { sc0_conn_cur(per_ip) gt 400 }
	tcp-request inspect-delay 5s
	tcp-request content accept if { req_ssl_hello_type 1 }
	use_backend api_tls if { req_ssl_sni -i $API }
	default_backend pochta_tls

frontend plain
	mode http
	bind :80
	tcp-request connection track-sc0 src table per_ip
	tcp-request connection reject if { sc0_conn_cur(per_ip) gt 400 }
	use_backend api_plain if { hdr(host),field(1,:) -i $API }
	default_backend pochta_plain

backend per_ip
	stick-table type ipv6 size 100k expire 1m store conn_cur

backend pochta_tls
	mode tcp
	server pochta $POCHTA:443

backend api_tls
	mode tcp
	server caddy 127.0.0.1:8443 send-proxy-v2

backend pochta_plain
	mode http
	server pochta $POCHTA:80

backend api_plain
	mode http
	server caddy 127.0.0.1:8080 send-proxy-v2
EOF
haproxy -c -q -f /etc/haproxy/haproxy.cfg

step "файрвол"
ufw delete allow 443/udp >/dev/null 2>&1 || true
ufw allow 3478 >/dev/null
ufw allow 49152:65535/udp >/dev/null

step "запуск"
systemctl daemon-reload
for s in coturn runa-cred runa-mix caddy haproxy; do systemctl enable "$s" >/dev/null 2>&1; systemctl restart "$s"; done
sleep 2
for s in coturn runa-cred runa-mix caddy haproxy; do echo "  $s: $(systemctl is-active "$s")"; done
echo "  cred: $(curl -s -m 5 -o /dev/null -w '%{http_code}' -H "Origin: https://$DOMAIN" http://127.0.0.1:8787/cred)"
echo "  mix:  $(curl -s -m 5 http://127.0.0.1:8789/r/health -H "Origin: https://$DOMAIN")"
[ -f "$HERE/harden.sh" ] && bash "$HERE/harden.sh"
echo "ГОТОВО"
