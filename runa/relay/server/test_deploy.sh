#!/bin/bash
# «Сухой прогон» deploy-site.sh без сервера: настоящий скрипт, но systemctl, caddy и curl подменены,
# а все пути ведут во временную папку. Запуск из любого места:  bash runa/relay/server/test_deploy.sh
# Для python3 скрипт берёт $RUNA_PY (на Windows голый python3 — заглушка).
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
SITE_SRC="$HERE/../../miniapp"
T="$(mktemp -d)" || exit 1
[ -d "$T" ] || exit 1
trap 'rm -rf "$T"' EXIT
fails=0
ok() { if [ "$2" = 0 ]; then echo "  ok   $1"; else echo "  FAIL $1"; fails=$((fails+1)); fi; }
has() { [ -e "$1" ]; echo $?; }
hasnt() { [ ! -e "$1" ]; echo $?; }

mkdir -p "$T/bin" "$T/site" "$T/www" "$T/caddy" "$T/units"
cat > "$T/bin/systemctl" <<'EOF'
#!/bin/bash
echo "systemctl $*" >> "$FAKE_LOG"
if [ "$1" = is-active ]; then
  [ "${FAKE_ACTIVE_RC:-0}" = 0 ] && echo active || echo failed
  exit "${FAKE_ACTIVE_RC:-0}"
fi
exit 0
EOF
# настоящий cp, но снимок сайта можно «уронить» (кончилось место на диске)
REAL_CP="$(command -v cp)"
cat > "$T/bin/cp" <<EOF
#!/bin/bash
if [ -n "\${FAKE_CP_FAIL:-}" ]; then
  for a in "\$@"; do case "\$a" in *"\$FAKE_CP_FAIL") exit 1 ;; esac; done
fi
exec "$REAL_CP" "\$@"
EOF
cat > "$T/bin/caddy" <<'EOF'
#!/bin/bash
echo "caddy $*" >> "$FAKE_LOG"
exit "${FAKE_CADDY_RC:-0}"
EOF
cat > "$T/bin/curl" <<'EOF'
#!/bin/bash
for a in "$@"; do last="$a"; done
echo "curl $1 $last" >> "$FAKE_LOG"
if [ "$1" = -sI ]; then
  [ -n "${FAKE_NO_CSP:-}" ] || echo "content-security-policy: default-src 'none'; frame-ancestors 'none'"
  exit 0
fi
case "$last" in
  *"${FAKE_HUP_PATH:-__none__}") kill -HUP "$(cat "$FAKE_PIDFILE")"; sleep 1; printf '200 text/html' ;;
  *"${FAKE_FAIL_PATH:-__none__}") printf '500 text/plain' ;;
  *) printf '200 text/html' ;;
esac
EOF
if [ -n "${RUNA_PY:-}" ]; then printf '#!/bin/bash\nexec "%s" "$@"\n' "$RUNA_PY" > "$T/bin/python3"; fi
chmod +x "$T"/bin/*
export RUNA_CERT_WAIT=1 PATH="$T/bin:$PATH" FAKE_LOG="$T/log" RUNA_SRC="$T/site" RUNA_DST="$T/www" RUNA_CADDY_DIR="$T/caddy" RUNA_UNIT_DIR="$T/units" RUNA_WAIT=0

# набор файлов как на сервере в /root/runa-v4/site, плюс то, что выкладывать нельзя
cp "$SITE_SRC/index.html" "$SITE_SRC/app.html" "$SITE_SRC/session.html" "$SITE_SRC/sw.js" "$SITE_SRC/turn-config.json" "$SITE_SRC/manifest.webmanifest" "$SITE_SRC/_headers" "$SITE_SRC/build.sh" "$SITE_SRC/theme.css" "$SITE_SRC/theme.js" "$SITE_SRC/skin.css" "$T/site/"
echo "// бандл" > "$T/site/runa-crypto.js"
cp -r "$SITE_SRC/icons" "$T/site/icons"; cp -r "$SITE_SRC/stickers" "$T/site/stickers"; cp -r "$SITE_SRC/js" "$T/site/js"; cp -r "$SITE_SRC/shots" "$T/site/shots"; cp -r "$SITE_SRC/.well-known" "$T/site/.well-known"; mkdir -p "$T/site/fonts" "$T/site/tests" "$T/site/legacy"
echo "/* шрифты */" > "$T/site/fonts/fonts.css"; echo x > "$T/site/tests/secret-test.mjs"; echo x > "$T/site/legacy/old.html"
# список выпуска для этого набора файлов. Подпись здесь не нужна: её проверяют устройства людей, а deploy-site.sh — только хэши
mkrelease() { ( cd "$HERE" && "${RUNA_PY:-python3}" -c "
import json, sys, release
root = sys.argv[1]
open(root + '/release.json', 'w', encoding='utf-8').write(json.dumps({'m': release.build_manifest(root, int(sys.argv[2])), 's': 'AA=='}))" "$T/site" "$1" ); }
mkrelease 26
echo "старый конфиг" > "$T/caddy/Caddyfile"; echo "старые заголовки" > "$T/caddy/runa-headers.conf"
echo "старая страница" > "$T/www/index.html"

SCRIPT="$HERE/deploy-site.sh"

echo "=== 1. RUNA_DRY_RUN=1 ничего не меняет ==="
RUNA_DRY_RUN=1 bash "$SCRIPT" > "$T/dry.txt" 2>&1; ok "выход 0" $?
grep -q "СУХОЙ ПРОГОН" "$T/dry.txt"; ok "сказал, что это сухой прогон" $?
grep -q "manifest.webmanifest" "$T/dry.txt"; ok "manifest в списке" $?
grep -q "^  icons$" "$T/dry.txt"; ok "папка icons в списке" $?
[ "$(cat "$T/www/index.html")" = "старая страница" ]; ok "сайт не тронут" $?
[ "$(cat "$T/caddy/Caddyfile")" = "старый конфиг" ]; ok "Caddyfile не тронут" $?
[ ! -e "$T/log" ]; ok "службы не трогал" $?

echo; echo "=== 2. нормальная выкладка ==="
bash "$SCRIPT" > "$T/run.txt" 2>&1; rc=$?; ok "выход 0" $rc; [ $rc = 0 ] || cat "$T/run.txt"
grep -q "ГОТОВО" "$T/run.txt"; ok "написал ГОТОВО" $?
ok "manifest выложен" "$(has "$T/www/manifest.webmanifest")"
ok "иконки выложены" "$(has "$T/www/icons/icon-192.png")"
ok "стикеры выложены" "$(has "$T/www/stickers/still/16-poka.svg")"
ok "build.sh не выложен" "$(hasnt "$T/www/build.sh")"
ok "tests не выложены" "$(hasnt "$T/www/tests")"
ok "legacy не выложен" "$(hasnt "$T/www/legacy")"
ok "_headers не выложен" "$(hasnt "$T/www/_headers")"
ok "снимок для отката убран" "$(hasnt "$T/www.prev")"
grep -q "frame-ancestors 'none'" "$T/caddy/runa-headers.conf"; ok "заголовки перенесены, frame-ancestors 'none'" $?
! grep -q "handle /cred" "$T/caddy/Caddyfile"; ok "Caddyfile: /cred нет (пароли TURN выдаёт вход)" $?
grep -q "protocols h1 h2" "$T/caddy/Caddyfile"; ok "Caddyfile: без HTTP/3 (UDP через вход не идёт)" $?
if grep -q "handle /q/" "$T/caddy/Caddyfile"; then ok "Caddyfile: /q/ нет, пока почта не установлена" 1; else ok "Caddyfile: /q/ нет, пока почта не установлена" 0; fi
grep -q "admin off" "$T/caddy/Caddyfile"; ok "Caddyfile: admin off" $?
! grep -qE "^[[:space:]]*log \{|output discard" "$T/caddy/Caddyfile"; ok "Caddyfile: журнал доступа не включается ни в одном блоке" $?
grep -q "exclude http.log.access" "$T/caddy/Caddyfile"; ok "Caddyfile: журнал доступа исключён и из общего журнала" $?
grep -q "manifest+json" "$T/caddy/Caddyfile"; ok "Caddyfile: тип манифеста" $?
grep -q "@manifest path /\*.webmanifest" "$T/caddy/Caddyfile"; ok "Caddyfile: тип задан всем манифестам (и маскам)" $?
grep -q "https://lowvisibility.net/manifest.webmanifest" "$T/log"; ok "проверил адрес манифеста" $?
grep -q "curl -sI https://lowvisibility.net/" "$T/log"; ok "проверил заголовки в ответе" $?

echo; echo "=== 3. с установленной почтой появляется /q/ ==="
touch "$T/units/runa-mailbox.service"
RUNA_FORCE=1 bash "$SCRIPT" > "$T/run2.txt" 2>&1; ok "выход 0" $?
grep -q "handle /q/\*" "$T/caddy/Caddyfile"; ok "Caddyfile: /q/ проксируется" $?
grep -q "127.0.0.1:8788" "$T/caddy/Caddyfile"; ok "Caddyfile: порт 8788" $?
grep -q "handle /q/tx/put" "$T/caddy/Caddyfile" && grep -q "max_size 5MB" "$T/caddy/Caddyfile"; ok "Caddyfile: свой предел для пакета переноса" $?
rm -f "$T/units/runa-mailbox.service"

echo; echo "=== 3б. есть tor: появляется .onion ==="
echo "abc.onion" > "$T/onion"
RUNA_TOR_HOSTNAME="$T/onion" RUNA_FORCE=1 bash "$SCRIPT" > "$T/run2b.txt" 2>&1; ok "выход 0" $?
grep -q "http://abc.onion:8090" "$T/caddy/Caddyfile"; ok "блок для tor" $?
grep -q "bind 127.0.0.1" "$T/caddy/Caddyfile"; ok "слушает только локально" $?
grep -q "Onion-Location http://abc.onion" "$T/caddy/Caddyfile"; ok "заголовок Onion-Location" $?
! grep -qE "^[[:space:]]*log \{|output discard" "$T/caddy/Caddyfile" && [ "$(grep -c 'exclude http.log.access' "$T/caddy/Caddyfile")" = 1 ]; ok "с .onion тоже нет журнала доступа" $?
grep -q "Cross-Origin-Opener-Policy" "$T/caddy/runa-headers.conf" && ! grep -q "Cross-Origin-Opener-Policy\|Strict-Transport-Security" "$T/caddy/runa-headers-onion.conf"; ok "для .onion (http) нет HSTS и COOP, для https есть" $?
RUNA_FORCE=1 bash "$SCRIPT" > "$T/run2c.txt" 2>&1

echo; echo "=== 4. откат, если адрес не отвечает ==="
cp "$T/caddy/Caddyfile" "$T/before-caddy"; cp "$T/www/index.html" "$T/before-index"
echo "новая страница с ошибкой" > "$T/site/index.html"
mkrelease 26
export RUNA_FORCE=1
FAKE_FAIL_PATH=/sw.js bash "$SCRIPT" > "$T/run3.txt" 2>&1; rc=$?
[ $rc != 0 ]; ok "выход не 0" $?
grep -q "ОТКАТ" "$T/run3.txt"; ok "написал ОТКАТ" $?
cmp -s "$T/www/index.html" "$T/before-index"; ok "файлы сайта вернулись" $?
cmp -s "$T/caddy/Caddyfile" "$T/before-caddy"; ok "Caddyfile вернулся" $?

echo; echo "=== 5. откат, если caddy не принял конфиг ==="
FAKE_CADDY_RC=1 bash "$SCRIPT" > "$T/run4.txt" 2>&1; rc=$?
[ $rc != 0 ]; ok "выход не 0" $?
cmp -s "$T/caddy/Caddyfile" "$T/before-caddy"; ok "Caddyfile вернулся" $?
cmp -s "$T/www/index.html" "$T/before-index"; ok "файлы сайта вернулись" $?

echo; echo "=== 6. нет заголовка CSP в ответе — откат ==="
FAKE_NO_CSP=1 bash "$SCRIPT" > "$T/run6.txt" 2>&1; rc=$?
[ $rc != 0 ]; ok "выход не 0" $?
grep -q "ОТКАТ" "$T/run6.txt"; ok "написал ОТКАТ" $?
cmp -s "$T/www/index.html" "$T/before-index"; ok "файлы сайта вернулись" $?

echo; echo "=== 7. снимок не снялся — ничего не меняем ==="
FAKE_CP_FAIL=www.prev bash "$SCRIPT" > "$T/run7.txt" 2>&1; rc=$?
[ $rc != 0 ]; ok "выход не 0" $?
grep -q "снимок для отката не снялся" "$T/run7.txt"; ok "объяснил причину" $?
cmp -s "$T/www/index.html" "$T/before-index"; ok "сайт не тронут" $?
cmp -s "$T/caddy/Caddyfile" "$T/before-caddy"; ok "Caddyfile не тронут" $?
ok "снимка не осталось" "$(hasnt "$T/www.prev")"

echo; echo "=== 8. caddy не поднялся и в откате — честная АВАРИЯ ==="
FAKE_FAIL_PATH=/sw.js FAKE_ACTIVE_RC=1 bash "$SCRIPT" > "$T/run8.txt" 2>&1; rc=$?
[ $rc != 0 ]; ok "выход не 0" $?
grep -q "АВАРИЯ" "$T/run8.txt"; ok "написал АВАРИЯ" $?
if grep -q "ОТКАТ: вернул" "$T/run8.txt"; then ok "не обещает, что всё вернул" 1; else ok "не обещает, что всё вернул" 0; fi

echo; echo "=== 9. оборвался SSH посреди проверки — откат ==="
export FAKE_PIDFILE="$T/pid"
FAKE_HUP_PATH=/sw.js bash -c 'echo $$ > "$FAKE_PIDFILE"; exec bash "$0"' "$SCRIPT" > "$T/run9.txt" 2>&1; rc=$?
[ $rc != 0 ]; ok "выход не 0" $?
grep -q "ОТКАТ" "$T/run9.txt"; ok "написал ОТКАТ" $?
cmp -s "$T/www/index.html" "$T/before-index"; ok "файлы сайта вернулись" $?
cmp -s "$T/caddy/Caddyfile" "$T/before-caddy"; ok "Caddyfile вернулся" $?

echo; echo "=== 10. прошлая выкладка оборвалась (остался снимок) — стоп ==="
mkdir -p "$T/www.prev"; echo "последний хороший" > "$T/www.prev/index.html"
bash "$SCRIPT" > "$T/run10.txt" 2>&1; rc=$?
[ $rc != 0 ]; ok "выход не 0" $?
grep -q "оборвалась" "$T/run10.txt"; ok "объяснил и подсказал команды" $?
[ "$(cat "$T/www.prev/index.html")" = "последний хороший" ]; ok "хороший снимок не затёрт" $?
rm -rf "$T/www.prev"

echo; echo "=== 11. только подписанный выпуск: номер должен расти, файлы — совпадать со списком ==="
unset RUNA_FORCE
cp "$T/www/index.html" "$T/before-index11"
bash "$SCRIPT" > "$T/run11a.txt" 2>&1; rc=$?
[ $rc != 0 ] && grep -q "не больше выложенного" "$T/run11a.txt"; ok "тот же номер выпуска — стоп" $?
mkrelease 27
echo "<!-- поправили после подписи -->" >> "$T/site/index.html"
bash "$SCRIPT" > "$T/run11b.txt" 2>&1; rc=$?
[ $rc != 0 ] && grep -q "не сходятся с подписанным списком: index.html" "$T/run11b.txt"; ok "файл изменён после подписи — стоп, назван файл" $?
cmp -s "$T/www/index.html" "$T/before-index11"; ok "сайт не тронут" $?
mkrelease 27
bash "$SCRIPT" > "$T/run11c.txt" 2>&1; rc=$?; ok "подписали заново с новым номером — выложилось" $rc
ok "список выпуска выложен" "$(has "$T/www/release.json")"
rm -f "$T/site/release.json"
bash "$SCRIPT" > "$T/run11d.txt" 2>&1; rc=$?
[ $rc != 0 ] && grep -q "НЕТ ФАЙЛА release.json" "$T/run11d.txt"; ok "без release.json не выкладывает" $?
mkrelease 28

echo; echo "=== 12. нет обязательного файла — останавливается сразу ==="
rm -f "$T/site/_headers"
bash "$SCRIPT" > "$T/run5.txt" 2>&1; rc=$?
[ $rc != 0 ]; ok "нет _headers: выход не 0" $?
grep -q "НЕТ ФАЙЛА _headers" "$T/run5.txt"; ok "назвал, чего нет" $?
cp "$SITE_SRC/_headers" "$T/site/_headers"
rm -f "$T/site/manifest.webmanifest"
bash "$SCRIPT" > "$T/run5b.txt" 2>&1; rc=$?
[ $rc != 0 ]; ok "нет манифеста: выход не 0" $?
grep -q "НЕТ ФАЙЛА manifest.webmanifest" "$T/run5b.txt"; ok "назвал, чего нет" $?

echo
[ $fails = 0 ] && { echo "ВСЁ ВЕРНО ✓"; exit 0; }
echo "ЕСТЬ ПРОБЛЕМЫ ✗ ($fails)"; exit 1
