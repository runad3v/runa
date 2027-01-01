#!/bin/bash
# Все проверки проекта одной командой (Git Bash):  bash tests/run_all.sh
# Нужны: собранный runa-crypto.js, .venv с requirements и Playwright, paramiko, node в PATH. Внешние адреса не используются.
cd "$(dirname "$0")/.." || exit 1
ROOT="$PWD"; PY="$ROOT/.venv/Scripts/python.exe"; [ -x "$PY" ] || PY="$ROOT/.venv/bin/python"
export RUNA_PY="$PY" PYTHONIOENCODING=utf-8 PYTHONUTF8=1
bad=0
run() { local d="$1"; shift; if (cd "$d" && "$@") > /tmp/runa_t.txt 2>&1; then echo "  зелёный  $*"; else echo "  КРАСНЫЙ  $*"; grep -E "FAIL|Error" /tmp/runa_t.txt | head -8; bad=$((bad+1)); fi; }
echo "--- сайт"; for t in session lock pwa tokens kdf pqsig chat_core lanes media media78 audit audit78 feed_files; do run runa/miniapp node "tests/test_$t.mjs"; done
echo "--- python-ядро"; for t in selftest test_keys test_pq test_ratchet test_photo; do run runa/stegobot "$PY" "$t.py"; done
echo "--- верификация"; for t in kat fuzz interop; do run verification "$PY" "$t.py"; done
run research "$PY" group.py
echo "--- сервер"; run . "$PY" runa/relay/mailbox/test_mailbox_server.py; run . "$PY" runa/relay/mailbox/test_audit_mailbox.py; run . bash runa/relay/server/test_deploy.sh; run . "$PY" runa/relay/server/test_release_key.py; run . "$PY" runa/relay/server/test_publish.py; run . "$PY" runa/relay/mix/test_mix_journal.py; run . "$PY" runa/relay/mix/test_mix_obb.py; run . "$PY" runa/relay/mix/test_mix_load.py; run . bash runa/relay/mailbox/test_install.sh; run . bash runa/relay/mailbox/test_update.sh
echo "--- windows"; DESK="$(mktemp -d)"; run . "$PY" tests/desk_fixture.py "$DESK"; export RUNA_DESK="$DESK"; run runa/desktop node test_desktop.js; run . "$PY" runa/desktop/test_remove.py; run . "$PY" tests/test_kit.py; run . "$PY" tests/test_prepare.py; rm -rf "$DESK"
EL=node_modules/electron/dist/electron.exe; [ -x "runa/desktop/$EL" ] && { run runa/desktop "./$EL" test_purge.js "$(cygpath -m "$(mktemp)")"; }
echo "--- браузер"; for t in landing pwa session ui chat mascot onion audit audit78; do run . "$PY" "tests/e2e/test_$t.py"; done
[ -f design/stickers/check.py ] && { echo "--- стикеры"; run . "$PY" design/stickers/check.py; }   # в открытой копии исходников этой папки нет
echo "--- синтаксис"; for f in $(git ls-files '*.sh'); do bash -n "$f" || bad=$((bad+1)); done
echo; [ $bad = 0 ] && echo "ВСЁ ЗЕЛЁНОЕ ✓" || echo "КРАСНЫХ: $bad"; exit $bad
