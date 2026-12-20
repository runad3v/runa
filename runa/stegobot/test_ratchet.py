"""Проверка Double Ratchet (v5): все ключевые сценарии.

Запуск:  python test_ratchet.py   (нужен kyber-py)
"""
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

import ratchet
from kyber_py.ml_kem import ML_KEM_768


def make_bob():
    x = X25519PrivateKey.generate()
    x_pub = x.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
    ek, dk = ML_KEM_768.keygen()
    bundle = x_pub + ek
    return x, dk, bundle


def ok(cond, label):
    print(("  OK  " if cond else "  FAIL ") + label)
    if not cond:
        raise SystemExit(1)


def main():
    bob_x, bob_dk, bob_bundle = make_bob()

    print("1. Базовый диалог по очереди")
    A = ratchet.Session.initiator(bob_bundle)
    B = ratchet.Session.responder(bob_x, bob_dk)
    ok(B.decrypt(A.encrypt("a1")) == "a1", "A→B первое (с handshake)")
    ok(A.decrypt(B.encrypt("b1")) == "b1", "B→A ответ (DH-ратчет)")
    ok(B.decrypt(A.encrypt("a2")) == "a2", "A→B снова")
    ok(A.decrypt(B.encrypt("b2")) == "b2", "B→A снова")

    print("2. Несколько подряд в одну сторону")
    A2 = ratchet.Session.initiator(bob_bundle)
    B2 = ratchet.Session.responder(bob_x, bob_dk)
    msgs = [A2.encrypt(f"m{i}") for i in range(5)]
    ok(all(B2.decrypt(m) == f"m{i}" for i, m in enumerate(msgs)), "5 подряд A→B по порядку")

    print("3. Доставка НЕ по порядку (пропущенные ключи)")
    A3 = ratchet.Session.initiator(bob_bundle)
    B3 = ratchet.Session.responder(bob_x, bob_dk)
    x0, x1, x2, x3 = [A3.encrypt(f"x{i}") for i in range(4)]
    ok(B3.decrypt(x0) == "x0", "получили x0 (init)")
    ok(B3.decrypt(x3) == "x3", "получили x3 раньше x1,x2")
    ok(B3.decrypt(x1) == "x1", "догнали x1 из пропущенных")
    ok(B3.decrypt(x2) == "x2", "догнали x2 из пропущенных")

    print("4. Потерянное сообщение приходит позже")
    A4 = ratchet.Session.initiator(bob_bundle)
    B4 = ratchet.Session.responder(bob_x, bob_dk)
    B4.decrypt(A4.encrypt("hello"))
    lost = A4.encrypt("lost")
    nxt = A4.encrypt("next")
    ok(B4.decrypt(nxt) == "next", "получили next, lost пропущено")
    ok(B4.decrypt(lost) == "lost", "lost пришло позже — расшифровано")

    print("5. Сохранение/восстановление сессии в середине")
    A5 = ratchet.Session.initiator(bob_bundle)
    B5 = ratchet.Session.responder(bob_x, bob_dk)
    B5.decrypt(A5.encrypt("s1"))
    A5.decrypt(B5.encrypt("s2"))
    A5 = ratchet.Session.from_dict(A5.to_dict())     # сериализуем обе стороны
    B5 = ratchet.Session.from_dict(B5.to_dict())
    ok(B5.decrypt(A5.encrypt("s3")) == "s3", "после restore A→B работает")
    ok(A5.decrypt(B5.encrypt("s4")) == "s4", "после restore B→A работает")

    print("6. Целостность и неповторяемость ключей")
    A6 = ratchet.Session.initiator(bob_bundle)
    B6 = ratchet.Session.responder(bob_x, bob_dk)
    blob = A6.encrypt("secret")
    bad = bytearray(blob); bad[-1] ^= 1
    try:
        B6.decrypt(bytes(bad)); ok(False, "подмену надо ловить")
    except ratchet.RatchetError:
        ok(True, "подмена бита обнаружена")
    ok(B6.decrypt(blob) == "secret", "оригинал ещё расшифровывается")
    try:
        B6.decrypt(blob); ok(False, "повторное сообщение не должно расшифроваться")
    except ratchet.RatchetError:
        ok(True, "message key одноразовый (повтор отклонён) — forward secrecy")

    print("7. Чужой получатель не выведет корневой ключ")
    other_x, other_dk, _ = make_bob()
    A7 = ratchet.Session.initiator(bob_bundle)
    Bx = ratchet.Session.responder(other_x, other_dk)
    try:
        Bx.decrypt(A7.encrypt("nope")); ok(False, "чужой ключ не должен расшифровать")
    except ratchet.RatchetError:
        ok(True, "чужой получатель → отказ")

    print("\nDOUBLE RATCHET РАБОТАЕТ")


if __name__ == "__main__":
    main()
