"""Проверка обмена ключами X25519 + полный сценарий «контакт» без пароля.

Запуск:  python test_keys.py
"""

import io
import numpy as np
from PIL import Image

import keys
import stego


def make_photo(w=1280, h=960) -> bytes:
    rng = np.random.default_rng(7)
    y, x = np.mgrid[0:h, 0:w]
    arr = np.clip(np.stack([x / 5, y / 4, (x + y) / 9], -1) + rng.normal(0, 15, (h, w, 3)), 0, 255).astype(np.uint8)
    b = io.BytesIO(); Image.fromarray(arr).save(b, "JPEG"); return b.getvalue()


def ok(cond, label):
    print(("  OK  " if cond else "  FAIL ") + label)
    if not cond:
        raise SystemExit(1)


def main():
    print("1. Пары ключей и отпечатки")
    alice = keys.generate_identity()
    bob = keys.generate_identity()
    bob_pub = keys.public_bytes(bob)

    # Отпечаток одинаков у обоих, если ключ подлинный, и стабилен.
    ok(keys.fingerprint(bob_pub) == keys.fingerprint(keys.public_bytes(bob)), "отпечаток стабилен")
    ok(keys.fingerprint(bob_pub) != keys.fingerprint(keys.public_bytes(alice)), "у разных ключей разные отпечатки")
    print(f"      отпечаток ключа Бори: {keys.fingerprint(bob_pub)}")

    # Ключи можно сохранить и загрузить (как это делал бы файл на устройстве).
    bob_reloaded = keys.load_private(keys.private_bytes(bob))
    ok(keys.public_bytes(bob_reloaded) == bob_pub, "приватный ключ сохраняется и загружается")

    print("2. Шифрование под публичный ключ (пароль не нужен)")
    secret = "Координаты тайника: 55.75, 37.62. Приходи один. 🔑 ёЁ test"
    blob = keys.encrypt_for(secret, bob_pub)  # знает только публичный ключ Бори
    ok(keys.decrypt_with(blob, bob) == secret, "Боря расшифровал своим приватным ключом")

    print("3. Что не должно работать")
    try:
        keys.decrypt_with(blob, alice)  # чужой приватный ключ
        ok(False, "чужой ключ не должен расшифровывать")
    except keys.DecryptError:
        ok(True, "чужим приватным ключом не расшифровать")

    tampered = bytearray(blob); tampered[-1] ^= 1
    try:
        keys.decrypt_with(bytes(tampered), bob)
        ok(False, "подмена должна обнаруживаться")
    except keys.DecryptError:
        ok(True, "подмена одного бита обнаружена")

    ok(keys.encrypt_for(secret, bob_pub) != blob, "каждое сообщение шифруется одноразовым ключом")
    ok(len(keys.encrypt_for("a", bob_pub)) == len(keys.encrypt_for("b" * 180, bob_pub)),
       "длина сообщения скрыта")

    print("4. Полный сценарий: Аня прячет для Бори в картинку, Боря достаёт")
    img = make_photo()
    # Позиции битов в картинке заякорены на публичный ключ получателя:
    # оба собеседника знают этот ключ, посторонний без него даже не найдёт данные.
    seed = "contact:" + bob_pub.hex()

    blob = keys.encrypt_for(secret, bob_pub)          # Аня: шифрует под ключ Бори
    png = stego.embed(img, blob, seed)                # Аня: прячет в картинку
    got_blob = stego.extract(png, seed)               # Боря: достаёт из картинки
    got = keys.decrypt_with(got_blob, bob)            # Боря: расшифровывает
    ok(got == secret, "сообщение прошло весь путь без единого пароля")

    # Посторонний со своим ключом ничего не находит.
    stranger = keys.generate_identity()
    try:
        wrong_seed = "contact:" + keys.public_bytes(stranger).hex()
        keys.decrypt_with(stego.extract(png, wrong_seed), stranger)
        ok(False, "посторонний не должен ничего достать")
    except (stego.ExtractError, keys.DecryptError):
        ok(True, "у постороннего: «данные не найдены»")

    print("\nОБМЕН КЛЮЧАМИ РАБОТАЕТ")


if __name__ == "__main__":
    main()
