#!/bin/bash
# Сухой прогон install-mailbox.sh: настоящий скрипт, но systemctl, curl, ss и deploy-site подменены. Сервер не нужен.
set -u
export MSYS2_ARG_CONV_EXCL="/q"   # Git Bash иначе превращает /q в путь Windows
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)" || exit 1
[ -d "$T" ] || exit 1
trap 'rm -rf "$T"' EXIT
fails=0
ok() { if [ "$2" = 0 ]; then echo "  ok   $1"; else echo "  FAIL $1"; fails=$((fails+1)); fi; }
mkdir -p "$T/bin" "$T/site" "$T/www" "$T/units"
cat > "$T/bin/systemctl" <<'EOF'
#!/bin/bash
echo "systemctl $*" >> "$FAKE_LOG"
[ "$1" = is-active ] && exit "${FAKE_ACTIVE_RC:-0}"
exit 0
EOF
cat > "$T/bin/curl" <<'EOF'
#!/bin/bash
for a in "$@"; do last="$a"; done
echo "curl $last" >> "$FAKE_LOG"
case "$last" in
  *127.0.0.1*/q/health) printf '{"ok":true,"v":1}' ;;
  *q/health) [ -n "${FAKE_OUT_FAIL:-}" ] && printf 'bad' || printf '{"ok":true,"v":1}' ;;
  *q/new) printf '{"r":"R","w":"W"}' ;;
  *) printf '{}' ;;
esac
EOF
printf '#!/bin/bash\nexit 0\n' > "$T/bin/ss"
[ -n "${RUNA_PY:-}" ] && printf '#!/bin/bash\nexec "%s" "$@"\n' "$RUNA_PY" > "$T/bin/python3"
chmod +x "$T"/bin/*
cat > "$T/deploy.sh" <<'EOF'
#!/bin/bash
# заглушка старого скрипта выкладки
echo "deploy" >> "$FAKE_LOG"
exit "${FAKE_DEPLOY_RC:-0}"
EOF
echo '{"cred":"x","urls":[]}' > "$T/site/turn-config.json"; cp "$T/site/turn-config.json" "$T/www/"
export PATH="$T/bin:$PATH" FAKE_LOG="$T/log" RUNA_SRC="$T/site" RUNA_DST="$T/www" RUNA_UNIT_DIR="$T/units" RUNA_BIN="$T/runa-mailbox" RUNA_DEPLOY="$T/deploy.sh" RUNA_WAIT=0
S="$HERE/install-mailbox.sh"

echo "=== 1. старый deploy-site: стоп ==="
bash "$S" > "$T/o" 2>&1; [ $? != 0 ]; ok "останавливается" $?
grep -q "старый" "$T/o"; ok "объяснил" $?
echo "# runa-mailbox.service" >> "$T/deploy.sh"

echo "=== 2. сухой прогон ничего не меняет ==="
RUNA_DRY_RUN=1 bash "$S" > "$T/o" 2>&1; ok "выход 0" $?
[ ! -e "$T/units/runa-mailbox.service" ]; ok "службы нет" $?

echo "=== 3. установка ==="
bash "$S" > "$T/o" 2>&1; rc=$?; ok "выход 0" $rc; [ $rc = 0 ] || cat "$T/o"
grep -q "ГОТОВО" "$T/o"; ok "ГОТОВО" $?
U="$T/units/runa-mailbox.service"
for w in DynamicUser=yes ProtectSystem=strict NoNewPrivileges=yes StandardOutput=null StandardError=null StateDirectory=runa-mailbox; do grep -q "^$w" "$U"; ok "в службе $w" $?; done
grep -q '"mailbox": "/q"' "$T/site/turn-config.json"; ok "адрес в настройках сайта" $?
if grep -Ei 'docker|iptables|ufw|coturn|runa-cred|runa-bot|apt' "$T/log" "$S" | grep -v '^.*# ' | grep -q .; then ok "не трогает docker, iptables, ufw, coturn, бота" 1; else ok "не трогает docker, iptables, ufw, coturn, бота" 0; fi

echo "=== 4. повторный запуск ==="
bash "$S" > "$T/o" 2>&1; ok "идемпотентно" $?

echo "=== 5. откат при сбое снаружи ==="
FAKE_OUT_FAIL=1 bash "$S" > "$T/o" 2>&1; [ $? != 0 ]; ok "выход не 0" $?
grep -q "ОТКАТ" "$T/o"; ok "ОТКАТ" $?
[ ! -e "$U" ] && [ ! -e "$T/runa-mailbox" ]; ok "служба убрана" $?
if grep -q mailbox "$T/site/turn-config.json"; then ok "адрес убран" 1; else ok "адрес убран" 0; fi

echo "=== 6. служба не поднялась ==="
FAKE_ACTIVE_RC=1 bash "$S" > "$T/o" 2>&1; [ $? != 0 ]; ok "выход не 0" $?
[ ! -e "$U" ]; ok "служба убрана" $?

echo; [ $fails = 0 ] && { echo "ВСЁ ВЕРНО ✓"; exit 0; }; echo "ЕСТЬ ПРОБЛЕМЫ ✗ ($fails)"; exit 1
