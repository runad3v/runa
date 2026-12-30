#!/bin/bash
# Сухой прогон update-mailbox.sh: настоящий скрипт и настоящая проверка новой почты, systemctl и curl подменены. Сервер не нужен.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)" || exit 1
[ -d "$T" ] || exit 1
trap 'rm -rf "$T"' EXIT
fails=0
ok() { if [ "$2" = 0 ]; then echo "  ok   $1"; else echo "  FAIL $1"; fails=$((fails+1)); fi; }
mkdir -p "$T/bin" "$T/bak" "$T/state"
cat > "$T/bin/systemctl" <<'EOS'
#!/bin/bash
echo "$*" >> "$FAKE_LOG"
case "$1" in
  is-active) echo active ;;
  start) grep -q MAX_DB_BYTES "$RUNA_BIN" && echo "переехала" > "$RUNA_DB" ;;
esac
exit 0
EOS
cat > "$T/bin/curl" <<'EOS'
#!/bin/bash
[ -n "${FAKE_BAD:-}" ] && grep -q MAX_DB_BYTES "$RUNA_BIN" && { printf 'bad'; exit 0; }
printf '{"ok":true,"v":1}'
EOS
[ -n "${RUNA_PY:-}" ] && printf '#!/bin/bash\nexec "%s" "$@"\n' "$RUNA_PY" > "$T/bin/python3"
chmod +x "$T"/bin/*
export PATH="$T/bin:$PATH" FAKE_LOG="$T/log" RUNA_BIN="$T/runa-mailbox" RUNA_DB="$T/state/mailbox.sqlite3" RUNA_BAK_DIR="$T/bak" RUNA_WAIT=2 PYTHONIOENCODING=utf-8
fresh() { rm -f "$T"/bak/* "$T/log"; echo "прежняя программа" > "$RUNA_BIN"; echo "прежняя база" > "$RUNA_DB"; cp "$HERE/mailbox_server.py" "$T/new.py"; }

echo "=== 1. удачное обновление ==="
fresh; bash "$HERE/update-mailbox.sh" "$T/new.py" > "$T/o" 2>&1; rc=$?; ok "выход 0" $rc; [ $rc = 0 ] || tail -5 "$T/o"
grep -q "прежняя база" "$T"/bak/*.sqlite3; ok "копия базы снята" $?
[ "$(grep -nm1 '^stop' "$T/log" | cut -d: -f1)" -lt "$(grep -nm1 '^start' "$T/log" | cut -d: -f1)" ]; ok "копия снята при остановленной службе" $?
grep -q "MAX_DB_BYTES" "$RUNA_BIN"; ok "программа новая" $?

echo "=== 2. новая не поднялась: назад вместе с базой ==="
fresh; FAKE_BAD=1 bash "$HERE/update-mailbox.sh" "$T/new.py" > "$T/o" 2>&1; [ $? != 0 ]; ok "выход не 0" $?
grep -q "прежняя программа" "$RUNA_BIN"; ok "программа прежняя" $?
grep -q "прежняя база" "$RUNA_DB"; ok "база прежняя" $?
grep -q "^reset-failed" "$T/log"; ok "счётчик падений сброшен" $?

echo "=== 3. базы нет: ничего не менять ==="
fresh; rm -f "$RUNA_DB"; bash "$HERE/update-mailbox.sh" "$T/new.py" > "$T/o" 2>&1; [ $? != 0 ]; ok "выход не 0" $?
grep -q "прежняя программа" "$RUNA_BIN" && ! grep -q "^stop" "$T/log"; ok "служба не тронута" $?

echo; [ $fails = 0 ] && { echo "ВСЁ ВЕРНО ✓"; exit 0; }; echo "ЕСТЬ ПРОБЛЕМЫ ✗ ($fails)"; exit 1
