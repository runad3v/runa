"""Проверка пост-квантового гибрида (v4) и конверта (envelope).

Запуск:  python test_pq.py    (нужен пакет kyber-py)
"""
import types

from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey

import crypto_pqhybrid as pq
import envelope
import keys


def ok(cond, label):
    print(("  OK  " if cond else "  FAIL ") + label)
    if not cond:
        raise SystemExit(1)


def main():
    secret = "Пост-квантовый секрет 🔐 test 123 ёЁ"

    print("1. Гибрид v4: генерация ключей")
    x_priv = X25519PrivateKey.generate()
    x_pub = pq.x_public_bytes(x_priv)
    ek, dk = pq.generate_kem()
    ok(len(ek) == pq.KEM_EK_LEN and len(dk) == pq.KEM_DK_LEN, f"ML-KEM ek={len(ek)} dk={len(dk)}")

    print("2. Шифрование под оба ключа и расшифровка")
    blob = pq.encrypt_for(secret, x_pub, ek)
    ok(blob[0] == pq.VERSION, "версия blob = 0x04")
    ok(pq.decrypt_with(blob, x_priv, dk) == secret, f"round-trip (blob {len(blob)} байт)")

    print("3. Гибрид-свойство: нужны ОБА ключа")
    other_x = X25519PrivateKey.generate()
    other_ek, other_dk = pq.generate_kem()
    try:
        pq.decrypt_with(blob, other_x, dk); ok(False, "чужой X25519 не должен расшифровать")
    except pq.DecryptError:
        ok(True, "неверный X25519 → отказ")
    try:
        pq.decrypt_with(blob, x_priv, other_dk); ok(False, "чужой ML-KEM не должен расшифровать")
    except pq.DecryptError:
        ok(True, "неверный ML-KEM → отказ")

    print("4. Целостность и скрытие длины")
    bad = bytearray(blob); bad[-1] ^= 1
    try:
        pq.decrypt_with(bytes(bad), x_priv, dk); ok(False, "подмену надо ловить")
    except pq.DecryptError:
        ok(True, "подмена одного бита обнаружена (Poly1305)")
    ok(len(pq.encrypt_for("a", x_pub, ek)) == len(pq.encrypt_for("b" * 180, x_pub, ek)),
       "длина сообщения скрыта")
    ok(pq.encrypt_for(secret, x_pub, ek) != blob, "каждое сообщение шифруется по-новому")

    print("5. Конверт (envelope): диспетчеризация v4 и v2")
    identity = types.SimpleNamespace(x_priv=x_priv, kem_dk=dk)
    bundle_pq = envelope.make_bundle(x_pub, ek)
    ok(len(bundle_pq) == envelope.BUNDLE_LEN, f"бандл {len(bundle_pq)} байт")
    b4 = envelope.encrypt_for_contact(secret, bundle_pq, 256)
    ok(b4[0] == envelope.PQ, "бандл с ML-KEM → схема v4")
    ok(envelope.decrypt_for_me(b4, identity) == secret, "envelope v4 round-trip")

    b2 = envelope.encrypt_for_contact(secret, x_pub, 256)   # legacy 32-байтный бандл
    ok(b2[0] == envelope.SEALED, "legacy-бандл (32 байта) → схема v2")
    ok(envelope.decrypt_for_me(b2, identity) == secret, "envelope v2 round-trip (обратная совместимость)")

    ok(envelope.fingerprint(bundle_pq) != envelope.fingerprint(x_pub), "отпечаток бандла ≠ отпечаток одного ключа")

    print("\nПОСТ-КВАНТОВЫЙ ГИБРИД РАБОТАЕТ")


if __name__ == "__main__":
    main()
