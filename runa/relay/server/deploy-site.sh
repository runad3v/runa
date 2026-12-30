#!/bin/bash
# runa — выкладка сайта на СВОЙ сервер (Caddy раздаёт /var/www/runa) вместо Cloudflare.
# Первая версия проверена на живом сервере 2026-11-02. Эта версия (ноябрь 2026, PWA) пока проверена только
# на «сухом прогоне» (tests/test_deploy.sh): подмена systemctl/caddy/curl, настоящие файлы во временной папке.
#
# Лежит на сервере как /root/deploy-site.sh. Запуск:  bash /root/deploy-site.sh
# Берёт файлы из /root/runa-v4/site (туда их кладём по SFTP/scp), копирует в /var/www/runa,
# переносит заголовки безопасности из _headers в /etc/caddy/runa-headers.conf,
# переписывает Caddyfile (сайт + /cred + /q/, если стоит почтовый сервер), проверяет
# и при любой ошибке сам откатывает и конфиг, и файлы сайта.
#
# Переменные (необязательно): RUNA_SRC, RUNA_DST, RUNA_HOST, RUNA_CADDY_DIR, RUNA_DRY_RUN=1 (ничего не менять, только показать),
# RUNA_FORCE=1 (выложить выпуск с тем же или меньшим номером — только для отката самого сервера; у людей откат не примется).
# Выкладывается только ПОДПИСАННЫЙ выпуск: рядом с файлами должен лежать release.json, сделанный на компьютере автора
# (python runa/relay/server/release.py sign runa/miniapp). Ключа подписи на сервере нет и быть не должно.
# ВНИМАНИЕ: Caddyfile пишется целиком. Если поменялся хост (домен) — передай RUNA_HOST=новый.хост.
SRC=${RUNA_SRC:-/srv/runa/site}; DST=${RUNA_DST:-/var/www/runa}; HOST=${RUNA_HOST:-lowvisibility.net}
CADDY=${RUNA_CADDY_DIR:-/etc/caddy}; DRY=${RUNA_DRY_RUN:-0}; UNITS=${RUNA_UNIT_DIR:-/etc/systemd/system}

for f in index.html app.html session.html runa-crypto.js sw.js turn-config.json manifest.webmanifest theme.css theme.js skin.css _headers release.json; do
  [ -f "$SRC/$f" ] || { echo "НЕТ ФАЙЛА $f, стоп (должен лежать в $SRC)"; exit 1; }
done
for d in fonts icons stickers js shots .well-known; do
  [ -d "$SRC/$d" ] || { echo "НЕТ ПАПКИ $d, стоп (должна лежать в $SRC)"; exit 1; }
done

# Что выкладываем: страницы, скрипты и папки с данными. Сборочное и тесты на сайт не попадают.
FILES=""
for f in "$SRC"/*.html "$SRC"/*.js "$SRC"/*.json "$SRC"/*.css "$SRC"/*.webmanifest; do [ -f "$f" ] && FILES="$FILES $f"; done
DIRS=""
for d in fonts icons stickers js shots .well-known; do [ -d "$SRC/$d" ] && DIRS="$DIRS $SRC/$d"; done

# почтовый сервер (фаза 4) проксируем только если он установлен (см. ../mailbox/install-mailbox.sh)
Q_BLOCK=""
if [ -f "$UNITS/runa-mailbox.service" ]; then
  # пакет переноса на другое устройство больше обычных писем (до 4 МБ): ему свой предел, остальным — 128 КБ
  # от ретранслятора-микса приходят пачки записей всех людей за круг (/q/mix) и запечатанные запросы (/q/ob): им пределы больше
  Q_BLOCK="handle /q/tx/put {
		request_body {
			max_size 5MB
		}
		reverse_proxy 127.0.0.1:8788 {
			header_up -X-Runa-Lane
		}
	}
	handle /q/mix {
		request_body {
			max_size 16MB
		}
		reverse_proxy 127.0.0.1:8788 {
			header_up -X-Runa-Lane
		}
	}
	handle /q/ob {
		request_body {
			max_size 5MB
		}
		reverse_proxy 127.0.0.1:8788 {
			header_up -X-Runa-Lane
		}
	}
	handle /q/* {
		request_body {
			max_size 128KB
		}
		reverse_proxy 127.0.0.1:8788 {
			header_up -X-Runa-Lane
		}
	}"
fi

# адрес .onion (см. ../mailbox/install-tor.sh): тот же сайт, только для Tor, слушает локально
TOR_HOSTNAME=${RUNA_TOR_HOSTNAME:-/var/lib/tor/runa/hostname}
ONION=""; [ -s "$TOR_HOSTNAME" ] && ONION=$(cat "$TOR_HOSTNAME")
# главный адрес runa….onion (docs/18-plan-final.md) и служебные адреса только для /q — «дорожки» Tor Browser
MAIN_HOSTNAME=${RUNA_TOR_MAIN:-/var/lib/tor/runa-main/hostname}
MAIN=""; [ -s "$MAIN_HOSTNAME" ] && MAIN=$(cat "$MAIN_HOSTNAME")
LANES=$(ls ${RUNA_TOR_LANES:-/var/lib/tor}/runa-s*/hostname 2>/dev/null | wc -l)
ONION_HOSTS=""; for h in $ONION $MAIN; do ONION_HOSTS="${ONION_HOSTS:+$ONION_HOSTS, }http://$h:8090"; done
ONION_LOC=""; [ -n "${MAIN:-$ONION}" ] && ONION_LOC="header Onion-Location http://${MAIN:-$ONION}{uri}"
I2P_B32=${RUNA_I2P_B32:-/var/lib/i2pd/runa.b32}
B32=""; [ -s "$I2P_B32" ] && B32=$(cat "$I2P_B32")

# \$1 — файл с заголовками безопасности: у адреса .onion свой, без HSTS и COOP (на http они бессмысленны, а COOP браузер
# ещё и отмечает ошибкой в консоли)
# Журнала доступа нет вовсе. Директивы «log» в блоке сайта нет нарочно: «log { output discard }» не выключает журнал, а ВКЛЮЧАЕТ
# его для сервера. Запросы к адресу сайта при этом выбрасывались, а запросы с другим именем (голый IP, сканеры) уходили в общий
# журнал системы вместе с IP (так было до 2026-11-16). Глобальный «exclude http.log.access» — вторая страховка.
site_body() { cat <<EOF
	$Q_BLOCK
	handle {
		root * $DST
		encode zstd gzip
		@fresh path / /*.html /*.json /*.js /*.css /*.webmanifest
		header @fresh Cache-Control "no-cache"
		@manifest path /*.webmanifest
		header @manifest Content-Type application/manifest+json
		header X-Content-Type-Options nosniff
		import $1
		file_server
	}
EOF
}
caddyfile() {
  printf '{\n\tadmin off\n\tservers {\n\t\tprotocols h1 h2\n\t}\n\tlog default {\n\t\texclude http.log.access\n\t}\n}\n%s {\n\t%s\n' "$HOST" "$ONION_LOC"
  site_body "$CADDY/runa-headers.conf"
  printf '}\n'
  if [ -n "$ONION_HOSTS" ]; then
    printf '%s {\n\tbind 127.0.0.1\n' "$ONION_HOSTS"
    site_body "$CADDY/runa-headers-onion.conf"
    printf '}\n'
  fi
  if [ "$LANES" -gt 0 ]; then
    # дорожки: метка X-Runa-Lane пускает «Origin: null» от Tor Browser (см. _lane_null в mailbox_server.py); на остальных входах её стирают
    printf 'http://:8092 {\n\tbind 127.0.0.1\n\t%s\n\thandle {\n\t\trespond 404\n\t}\n}\n' "${Q_BLOCK//header_up -X-Runa-Lane/header_up X-Runa-Lane 1}"
  fi
  if [ -n "$B32" ]; then
    printf 'http://%s:8091 {\n\tbind 127.0.0.1\n' "$B32"
    site_body "$CADDY/runa-headers-onion.conf"
    printf '}\n'
  fi
}

if [ "$DRY" = 1 ]; then
  echo "СУХОЙ ПРОГОН: ничего не меняю."
  echo "--- скопировал бы в $DST:"
  for x in $FILES $DIRS; do echo "  $(basename "$x")"; done
  echo "--- Caddyfile был бы таким:"
  caddyfile
  echo "--- адреса проверки: / /session.html /runa-crypto.js /sw.js /turn-config.json /manifest.webmanifest /icons/icon-192.png /stickers/pack.js"
  exit 0
fi

# Файлы должны быть ровно те, что в подписанном списке: «чуть поправленный» после подписи файл у людей всё равно не
# откроется (сервис-воркер сверяет хэши), а изменённый sw.js поднимет у них тревогу о подмене. Номер выпуска должен расти.
SRC="$SRC" DST="$DST" FORCE="${RUNA_FORCE:-0}" python3 - <<'PY' || { echo "СТОП: выпуск не сходится с подписанным списком. Ничего не менял."; exit 1; }
import hashlib, json, os, sys
src, dst = os.environ['SRC'], os.environ['DST']
sha = lambda p: hashlib.sha256(open(p, 'rb').read()).hexdigest()
try:
    man = json.loads(json.load(open(os.path.join(src, 'release.json'), encoding='utf-8'))['m'])
except Exception as e:
    sys.exit('release.json не читается: %s' % e)
bad = [f for f, h in man['files'].items() if not os.path.isfile(os.path.join(src, f)) or sha(os.path.join(src, f)) != h]
sw, q = os.path.join(src, 'sw.js'), os.path.join(src, 'sw-pq.js')
if os.path.isfile(q):
    loader = hashlib.sha256(b'runa-loader-v2\n' + hashlib.sha256(open(sw, 'rb').read()).digest() + hashlib.sha256(open(q, 'rb').read()).digest()).hexdigest()
else:
    loader = sha(sw)
if loader != man['sw']:
    bad.append('sw.js')
if bad:
    sys.exit('не сходятся с подписанным списком: ' + ', '.join(bad[:10]) + ' (подпиши выпуск заново)')
try:
    old = json.loads(json.load(open(os.path.join(dst, 'release.json'), encoding='utf-8'))['m'])['v']
except Exception:
    old = 0
if man['v'] <= old and os.environ['FORCE'] != '1':
    sys.exit('номер выпуска %d не больше выложенного %d: подними ?v= в страницах и подпиши заново (или RUNA_FORCE=1)' % (man['v'], old))
print('выпуск %d: %d файлов сходятся с подписанным списком' % (man['v'], len(man['files'])))
PY

# снимок прежнего сайта и конфигов — для отката. Пока он не снят, ничего не меняем.
if [ -e "$DST.prev" ]; then
  echo "СТОП: есть $DST.prev, значит прошлая выкладка оборвалась. Ничего не менял."
  echo "  проверь сайт. Вернуть старое:  rm -rf $DST && mv $DST.prev $DST && systemctl restart caddy"
  echo "  оставить новое:                rm -rf $DST.prev"
  exit 1
fi
mkdir -p "$DST" || exit 1
stop_no_snapshot() { rm -rf "$DST.prev"; echo "СТОП: снимок для отката не снялся (место на диске?). Ничего не менял."; exit 1; }
cp -a "$DST" "$DST.prev" || stop_no_snapshot
HAD_CADDY=0; HAD_HDRS=0
if [ -f "$CADDY/Caddyfile" ]; then cp "$CADDY/Caddyfile" "$CADDY/Caddyfile.bak" || stop_no_snapshot; HAD_CADDY=1; fi
if [ -f "$CADDY/runa-headers.conf" ]; then cp "$CADDY/runa-headers.conf" "$CADDY/runa-headers.conf.bak" || stop_no_snapshot; HAD_HDRS=1; fi

rollback() {
  trap '' HUP INT TERM                 # откат не должны прервать
  restored=1
  if [ "$HAD_CADDY" = 1 ]; then cp "$CADDY/Caddyfile.bak" "$CADDY/Caddyfile" || restored=0; fi
  if [ "$HAD_HDRS" = 1 ]; then cp "$CADDY/runa-headers.conf.bak" "$CADDY/runa-headers.conf" || restored=0; fi
  if [ -d "$DST.prev" ]; then rm -rf "$DST" && mv "$DST.prev" "$DST" || restored=0; fi
  systemctl restart caddy; sleep "${RUNA_WAIT:-4}"
  if [ "$restored" = 1 ] && systemctl is-active --quiet caddy; then
    echo "ОТКАТ: вернул прежние файлы сайта и конфиг, caddy работает"
  else
    echo "АВАРИЯ: откат не завершился или caddy не поднялся. Смотри: systemctl status caddy; journalctl -u caddy -n 30"
  fi
  exit 1
}
trap rollback HUP INT TERM             # оборвался SSH (Termius на iPad) — тоже откатываем, а не бросаем на полпути

# shellcheck disable=SC2086  # списки файлов намеренно разбиваются по пробелам: пути без пробелов
cp "$SRC/release.json" "$DST/release.json" || rollback   # сначала список: новый sw.js без своего списка поднял бы у людей тревогу
cp -r $FILES $DIRS "$DST/" || rollback
chmod -R a+rX "$DST"
SRC="$SRC" OUT="$CADDY/runa-headers.conf" python3 - <<'PY' || rollback
import os, sys
out=[]; active=False
lines=open(os.environ['SRC']+'/_headers', encoding='utf-8').read().splitlines()
for l in lines:
    if not l.strip() or l.lstrip().startswith('#'): continue
    if not l[0].isspace():
        active = (l.strip()=='/*'); continue
    if active and ':' in l:
        k,v=l.strip().split(':',1); k=k.strip(); v=v.strip()
        if k.lower()=='cache-control' or '`' in v: continue
        out.append('header %s `%s`' % (k,v))
if not any('Content-Security-Policy' in x for x in out):
    sys.exit('в _headers нет Content-Security-Policy')
open(os.environ['OUT'],'w', encoding='utf-8').write('\n'.join(out)+'\n')
onion=[x for x in out if not x.lower().startswith(('header strict-transport-security', 'header cross-origin-opener-policy'))]
open(os.environ['OUT'].replace('runa-headers.conf', 'runa-headers-onion.conf'),'w', encoding='utf-8').write('\n'.join(onion)+'\n')
print('заголовков перенесено:', len(out), '(для .onion: %d)' % len(onion))
PY
caddyfile > "$CADDY/Caddyfile" || rollback
caddy validate --config "$CADDY/Caddyfile" || rollback
# admin off => reload невозможен, только restart
systemctl restart caddy; sleep "${RUNA_WAIT:-4}"
systemctl is-active caddy || rollback
for _ in $(seq 1 "${RUNA_CERT_WAIT:-40}"); do
  [ "$(curl -s -o /dev/null -m 5 --resolve "$HOST:443:127.0.0.1" -w '%{http_code}' "https://$HOST/")" = 200 ] && break
  sleep 3
done
for p in / /app.html /session.html /runa-crypto.js /sw.js /release.json /turn-config.json /manifest.webmanifest /skin.css /js/chat-core.js /js/loader.js /icons/icon-192.png /stickers/pack.js; do
  r=$(curl -s -o /dev/null -m 20 --resolve "$HOST:443:127.0.0.1" -w '%{http_code} %{content_type}' "https://$HOST$p")
  echo "$p -> $r"
  case "$r" in 200*) ;; *) rollback;; esac
done
# заголовки безопасности реально доехали: без них сайт открылся бы, но без CSP
hdr=$(curl -sI -m 10 --resolve "$HOST:443:127.0.0.1" "https://$HOST/")
case "$hdr" in *"default-src 'none'"*) echo "заголовки на месте" ;; *) echo "нет заголовка CSP в ответе"; rollback ;; esac
trap - HUP INT TERM
rm -rf "$DST.prev"
echo "ГОТОВО: https://$HOST/"
