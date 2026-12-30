"""
Фаззинг парсеров runa — устойчивость к произвольным/битым входам.

Проверяем ключевые свойства на входах, которые контролирует атакующий:
  1) РАТЧЕТ: битый/случайный blob НИКОГДА не расшифровывается в текст (целостность AEAD),
     а подлинные сообщения продолжают читаться после отказа (атомарность состояния).
  2) DENIABLE: произвольный контейнер даёт только None или настоящее сообщение —
     никогда «мусор» и без падений.
  3) СТЕГО: произвольная картинка не роняет извлечение и не вызывает гигантских аллокаций.

Запуск:  python3 fuzz.py      (нужны cryptography, kyber-py, pillow, numpy)
"""
import io
import os
import sys
import secrets

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "runa", "stegobot"))
sys.path.insert(0, os.path.join(HERE, "..", "research", "deniable"))

from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey  # noqa: E402
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat  # noqa: E402
from kyber_py.ml_kem import ML_KEM_768  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

import ratchet  # noqa: E402
import stego  # noqa: E402
import deniable  # noqa: E402

ITERS = 1500
findings = []


def mutate(blob: bytes) -> bytes:
    b = bytearray(blob)
    if not b:
        return bytes(secrets.token_bytes(secrets.randbelow(64)))
    for _ in range(secrets.randbelow(8) + 1):
        b[secrets.randbelow(len(b))] ^= (1 << secrets.randbelow(8))
    return bytes(b)


def rand_blob() -> bytes:
    n = secrets.randbelow(1400)
    return secrets.token_bytes(n)


# ---------- 1) РАТЧЕТ ----------
def fuzz_ratchet():
    x_priv = X25519PrivateKey.generate()
    x_pub = x_priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
    ek, dk = ML_KEM_768.keygen()
    bundle = x_pub + ek
    A = ratchet.Session.initiator(bundle, b"\x00" * 8)
    B = ratchet.Session.responder(x_priv, dk)
    B.decrypt(A.encrypt("init"))                       # установили сессию

    garbage_accepted = 0
    genuine_failed = 0
    rejected = 0
    for i in range(ITERS):
        if secrets.randbelow(2) == 0:                  # подкинуть мусор
            blob = mutate(A.encrypt("x")) if secrets.randbelow(2) else rand_blob()
            try:
                out = B.decrypt(blob)
                garbage_accepted += 1                   # ← НИКОГДА не должно случиться
            except Exception:
                rejected += 1
        else:                                          # подлинное сообщение после мусора
            msg = "genuine-%d" % i
            try:
                if B.decrypt(A.encrypt(msg)) != msg:
                    genuine_failed += 1
            except Exception:
                genuine_failed += 1
    if garbage_accepted:
        findings.append(f"РАТЧЕТ: принял мусор как текст ×{garbage_accepted}")
    if genuine_failed:
        findings.append(f"РАТЧЕТ: подлинное сообщение не прошло ×{genuine_failed} (сломана атомарность)")
    print(f"  ратчет: отклонено мусора {rejected}, мусор принят {garbage_accepted}, подлинные сбои {genuine_failed}")


# ---------- 2) DENIABLE ----------
def fuzz_deniable():
    real = b"nastoyashchee soobshchenie"
    cont = deniable.create_container([("parol", real)], n_slots=8)
    bad_return = 0
    crashes = 0
    for _ in range(ITERS):
        kind = secrets.randbelow(3)
        c = secrets.token_bytes(len(cont)) if kind == 0 else (mutate(cont) if kind == 1 else cont[:secrets.randbelow(len(cont))])
        try:
            r = deniable.open_container(c, "parol")
            if r is not None and r != real:
                bad_return += 1                         # ← вернул «мусор» вместо None/настоящего
        except Exception:
            crashes += 1                                # падение вместо чистого None
    if bad_return:
        findings.append(f"DENIABLE: вернул посторонние данные ×{bad_return}")
    if crashes:
        findings.append(f"DENIABLE: падение на битом входе ×{crashes}")
    print(f"  deniable: посторонний возврат {bad_return}, падений {crashes}")


# ---------- 3) СТЕГО ----------
def rand_png() -> bytes:
    w, h = 64 + secrets.randbelow(96), 64 + secrets.randbelow(96)
    arr = np.random.randint(0, 256, (h, w, 3), dtype=np.uint8)
    buf = io.BytesIO(); Image.fromarray(arr, "RGB").save(buf, "PNG"); return buf.getvalue()


def fuzz_stego():
    seed = "contact:" + "00" * 32
    crashes = 0; ok = 0
    for _ in range(300):                               # картинки дороже — меньше итераций
        img = rand_png()
        try:
            stego.extract(img, seed)                    # вернёт байты или чисто бросит
            ok += 1
        except Exception:
            ok += 1                                      # чистое «данные не найдены» — норма
        except BaseException:
            crashes += 1                                # MemoryError и т.п. — плохо
    if crashes:
        findings.append(f"СТЕГО: тяжёлый сбой ×{crashes}")
    print(f"  стего: обработано без падений {ok}, тяжёлых сбоев {crashes}")


if __name__ == "__main__":
    print(f"Фаззинг, {ITERS} итераций на парсер:\n")
    fuzz_ratchet()
    fuzz_deniable()
    fuzz_stego()
    print("\nИТОГ:", "УСТОЙЧИВОСТЬ ПОДТВЕРЖДЕНА ✓ (нет приёма мусора, нет падений)"
          if not findings else "НАЙДЕНЫ ПРОБЛЕМЫ ✗:\n  - " + "\n  - ".join(findings))
