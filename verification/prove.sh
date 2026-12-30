#!/bin/bash
# Формальные модели протокола в Verifpal (https://verifpal.com): bash verification/prove.sh
# Нужен verifpal в PATH или переменная VERIFPAL=<путь>. Сборка из исходников: git clone https://github.com/symbolicsoft/verifpal && cargo build --release
# Код результата: c0/a0 — тайна/подлинность держится, c1/a1 — найдена атака. Для границ протокола атака ОЖИДАЕТСЯ.
cd "$(dirname "$0")" || exit 1
V="${VERIFPAL:-verifpal}"; command -v "$V" >/dev/null 2>&1 || { echo "нет verifpal: см. начало файла"; exit 2; }
bad=0
check() {   # модель, сессий, ожидаемый код, что это значит
  local got; got=$("$V" verify --sessions "$2" --result-code "$1" 2>/dev/null | tail -1)
  if [ "$got" = "$3" ]; then echo "  ok   $4 ($1, сессий: $2, $got)"; else echo "  FAIL $4 ($1, сессий: $2): ждали $3, вышло $got"; bad=1; fi
}
check runa.vp         2 c0c0a0a0   "переписка закрыта и подлинна, даже если потом украли все постоянные ключи"
check runa_harvest.vp 2 c0c0c0a0a0 "переписка закрыта, даже если потом сломали весь X25519"
check runa_hello.vp   1 a0         "чужому не выдать себя за отправителя рукопожатия"
check runa_hello.vp   2 a1         "известная граница: повтор рукопожатия (его отсекает журнал виденных)"
check runa_limits.vp  2 c1         "известная граница: у самого рукопожатия нет прямой секретности"
check runa_kci.vp     1 a1         "известная граница: с украденным заранее ключом Боба к нему придут от чужого имени"
[ $bad = 0 ] && echo "ВСЁ ВЕРНО ✓" || echo "ЕСТЬ ПРОБЛЕМЫ ✗"; exit $bad
