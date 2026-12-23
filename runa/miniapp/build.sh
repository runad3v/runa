#!/bin/sh
# Сборка локальных зависимостей runa: после неё приложение не ходит ни на один чужой сайт.
# Запускается ОДИН раз на машине с интернетом (нужен node 18+ и npm).
#   sh build.sh
# Результат: runa-crypto.js (вся крипта + qr) и fonts/ (шрифты). Их кладём рядом с index.html.
set -e
cd "$(dirname "$0")"
OUT="$PWD"
echo "==> рабочая папка: $OUT"

command -v node >/dev/null 2>&1 || { echo "нужен node (nodejs.org)"; exit 1; }
command -v npm  >/dev/null 2>&1 || { echo "нужен npm"; exit 1; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cd "$TMP"

echo "==> качаю библиотеки (версии и хэши всех пакетов, включая вложенные, — в build-lock/package-lock.json)"
# npm ci ставит ровно то, что в списке, и сверяет sha512 каждого пакета. Скрипты установки выключены: чужой код при сборке не запускается
cp "$OUT/build-lock/package.json" "$OUT/build-lock/package-lock.json" "$TMP/"
npm ci --ignore-scripts --silent --no-audit --no-fund

cat > entry.js <<'EOF'
export { x25519, ed25519 } from '@noble/curves/ed25519';
export { ml_kem768 } from '@noble/post-quantum/ml-kem';
export { ml_dsa44, ml_dsa65 } from './pure-dsa.js';
export { chacha20poly1305 } from '@noble/ciphers/chacha';
export { hkdf } from '@noble/hashes/hkdf';
export { hmac } from '@noble/hashes/hmac';
export { sha256 } from '@noble/hashes/sha2';
export { scryptAsync } from '@noble/hashes/scrypt';
export { randomBytes } from '@noble/hashes/utils';
import QRCode from 'qrcode';
export { QRCode };
export { default as jsQR } from 'jsqr';
EOF

# ML-DSA в @noble/post-quantum 0.2.0 — это внутренняя функция FIPS 204 без префикса контекста. Чистая ML-DSA по стандарту
# подписывает 00 00 || сообщение (пустой контекст): с ним подписи сходятся с OpenSSL и Python cryptography.
cat > pure-dsa.js <<'EOF2'
import { ml_dsa44 as d44, ml_dsa65 as d65 } from '@noble/post-quantum/ml-dsa';
import { randomBytes } from '@noble/hashes/utils';
const pre = x => { const o = new Uint8Array(x.length + 2); o.set(x, 2); return o; };
const pure = d => ({
  keygen: seed => d.keygen(seed || randomBytes(32)),
  sign: (sk, msg) => d.sign(sk, pre(msg)),
  verify: (pk, msg, sig) => { try { return d.verify(pk, pre(msg), sig); } catch { return false; } },
});
export const ml_dsa44 = pure(d44), ml_dsa65 = pure(d65);
EOF2
cat > sw-entry.js <<'EOF2'
import { ml_dsa65 } from './pure-dsa.js';
self.RunaPQ = Object.freeze({ verify: ml_dsa65.verify });
EOF2

echo "==> собираю один файл runa-crypto.js"
./node_modules/.bin/esbuild entry.js --bundle --format=esm --minify --target=es2020 --outfile="$OUT/runa-crypto.js"
echo "==> собираю sw-pq.js: проверка постквантовой подписи выпуска для загрузчика"
./node_modules/.bin/esbuild sw-entry.js --bundle --format=iife --minify --target=es2020 --outfile="$OUT/sw-pq.js"

echo "==> контрольная сумма (запиши её, чтобы сверять сборки)"
if command -v sha256sum >/dev/null 2>&1; then sha256sum "$OUT/runa-crypto.js" "$OUT/sw-pq.js"; else shasum -a 256 "$OUT/runa-crypto.js" "$OUT/sw-pq.js"; fi

# ---- шрифты: кладём локально, чтобы не ходить к Google ----
# RUNA_SKIP_FONTS=1 — пересобрать только библиотеку, а шрифты оставить как есть (их файлы входят в подписанный выпуск)
if [ -n "$RUNA_SKIP_FONTS" ]; then
  echo "==> шрифты не трогаю (RUNA_SKIP_FONTS)"
else
echo "==> качаю шрифты (необязательно; без них будет системный шрифт)"
mkdir -p "$OUT/fonts"
UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"
CSS_URL="https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600;700;800&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap"
if curl -fsSL -A "$UA" "$CSS_URL" -o gf.css 2>/dev/null; then
  rm -f "$OUT"/fonts/*.woff2      # прежние убираем, только когда новые точно скачаются: сбой сети не оставит сайт без шрифтов
  : > "$OUT/fonts/fonts.css"
  # Нумерация файлов и подстановка в CSS обязаны идти в ОДНОМ порядке (порядок появления в CSS).
  # Раньше здесь стоял sort -u, а node брал порядок из CSS: файлы шрифтов попадали не на те
  # диапазоны символов, и буквы рисовались вперемешку разными начертаниями.
  # Префикс r3- — чтобы браузер не взял из кэша старый файл с тем же именем, но другим шрифтом.
  i=0
  grep -o 'https://fonts.gstatic.com/[^)]*' gf.css | awk '!seen[$0]++' | while read -r u; do
    i=$((i+1)); f="r4-$i.woff2"
    curl -fsSL "$u" -o "$OUT/fonts/$f" || continue
  done
  # собираем правила @font-face с локальными путями
  node -e '
    const fs=require("fs");
    const css=fs.readFileSync("gf.css","utf8");
    const urls=[...new Set([...css.matchAll(/https:\/\/fonts\.gstatic\.com\/[^)]*/g)].map(m=>m[0]))];
    const map=new Map(urls.map((u,i)=>[u,"r4-"+(i+1)+".woff2"]));
    const out=css.replace(/https:\/\/fonts\.gstatic\.com\/[^)]*/g,u=>"./"+map.get(u));
    fs.writeFileSync(process.argv[1]+"/fonts/fonts.css",out);
  ' "$OUT"
  echo "    шрифты сохранены в fonts/"
else
  if ls "$OUT"/fonts/*.woff2 >/dev/null 2>&1; then echo "    не вышло скачать шрифты — оставляю прежние"
  else
    echo "    не вышло скачать шрифты — не страшно, будет системный шрифт"
    echo "/* шрифты не скачались — используется системный шрифт */" > "$OUT/fonts/fonts.css"
  fi
fi
fi

cd "$OUT"
echo "==> проверяю сборку"
node verify-build.mjs
echo
echo "ГОТОВО. В папку с сайтом должны лечь: index.html, session.html, runa-crypto.js, sw.js, _headers, fonts/"
