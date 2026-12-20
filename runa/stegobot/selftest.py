"""Самопроверка ядра StegoBot без Telegram.

Запуск:  python selftest.py
Если в конце написано «ВСЁ РАБОТАЕТ» — шифрование и стеганография в порядке.
"""

import io
import time

import numpy as np
from PIL import Image

import crypto
import stego


def make_photo_like(w: int, h: int, fmt: str = "PNG") -> bytes:
    """Картинка, похожая на фото: плавные градиенты + шум (как листва/асфальт)."""
    rng = np.random.default_rng(1)
    y, x = np.mgrid[0:h, 0:w]
    base = np.stack([(x * 255 / w), (y * 255 / h), ((x + y) * 127 / (w + h))], axis=-1)
    noise = rng.normal(0, 18, size=(h, w, 3))
    arr = np.clip(base + noise, 0, 255).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(arr, "RGB").save(buf, format=fmt)
    return buf.getvalue()


def chi_square_lsb(arr: np.ndarray) -> float:
    """Упрощённый тест хи-квадрат (Westfeld–Pfitzmann) по парам значений (2k, 2k+1).
    Чем БЛИЖЕ к 1.0, тем сильнее похоже на простую замену LSB (подозрительно)."""
    from math import erf, sqrt
    hist = np.bincount(arr.reshape(-1), minlength=256).astype(float)
    even, odd = hist[0::2], hist[1::2]
    expected = (even + odd) / 2
    mask = expected > 5
    chi = float((((even[mask] - expected[mask]) ** 2) / expected[mask]).sum())
    dof = int(mask.sum()) - 1
    # аппроксимация p-value через нормальное распределение
    z = ((chi / dof) ** (1 / 3) - (1 - 2 / (9 * dof))) / sqrt(2 / (9 * dof))
    return 1 - 0.5 * (1 + erf(z / sqrt(2)))


def check(cond: bool, msg: str):
    if not cond:
        raise SystemExit(f"ОШИБКА: {msg}")
    print(f"  OK  {msg}")


def main():
    secret = "Встречаемся в 18:00 у библиотеки. 🕵️ Test 123 — ёЁ"
    password = "correct horse battery staple"

    print("1. Шифрование")
    t = time.time()
    blob = crypto.encrypt(secret, password)
    check(crypto.decrypt(blob, password) == secret, f"туда-обратно ({time.time() - t:.2f} c)")
    check(crypto.encrypt(secret, password) != blob, "один и тот же текст каждый раз шифруется по-разному")
    check(len(crypto.encrypt("a", password)) == len(crypto.encrypt("b" * 150, password)),
          "короткий и длинный текст дают одинаковый размер (длина скрыта)")
    try:
        crypto.decrypt(blob, "wrong")
        check(False, "неверный пароль должен отклоняться")
    except crypto.DecryptError:
        check(True, "неверный пароль отклонён")
    tampered = bytearray(blob); tampered[-1] ^= 1
    try:
        crypto.decrypt(bytes(tampered), password)
        check(False, "подмена байта должна обнаруживаться")
    except crypto.DecryptError:
        check(True, "подмена одного бита обнаружена (Poly1305)")

    print("2. Стеганография (фото 1920x1080)")
    img = make_photo_like(1920, 1080)
    t = time.time()
    png = stego.embed(img, blob, password)
    t_embed = time.time() - t
    t = time.time()
    out = crypto.decrypt(stego.extract(png, password), password)
    t_extract = time.time() - t
    check(out == secret, f"спрятали и достали (встраивание {t_embed:.2f} c, извлечение {t_extract:.2f} c)")
    try:
        crypto.decrypt(stego.extract(png, "wrong"), "wrong")
        check(False, "неверный пароль не должен находить данные")
    except (stego.ExtractError, crypto.DecryptError):
        check(True, "с неверным паролем: «данные не найдены»")

    a = stego.load_rgb(img).astype(int)
    b = stego.load_rgb(png).astype(int)
    diff = np.abs(a - b)
    check(diff.max() <= 1, f"каждое значение изменено максимум на 1 (изменено {int((diff > 0).sum())} из {diff.size})")
    check(Image.open(io.BytesIO(png)).getexif() == {}, "в результате нет EXIF-метаданных")
    print(f"      ёмкость этой картинки: {stego.capacity_bytes(stego.load_rgb(img)):,} байт")

    print("3. Входная картинка JPEG и большая (4000x3000)")
    big = make_photo_like(4000, 3000, "JPEG")
    t = time.time()
    png_big = stego.embed(big, blob, password)
    out = crypto.decrypt(stego.extract(png_big, password), password)
    check(out == secret, f"JPEG-контейнер, уменьшен до {stego.MAX_SIDE}px ({time.time() - t:.2f} c)")

    print("4. Переполнение")
    tiny = make_photo_like(40, 40)
    try:
        stego.embed(tiny, b"x" * 5000, password)
        check(False, "переполнение должно ловиться")
    except ValueError:
        check(True, "слишком длинное сообщение для маленькой картинки — понятная ошибка")

    print("5. Стегоанализ (тест хи-квадрат, 0 = чисто, 1 = явное встраивание)")
    small = make_photo_like(640, 480)
    clean = stego.load_rgb(small)
    # Случайный текст почти не сжимается -> почти полная загрузка контейнера.
    rnd = np.random.default_rng(3)
    letters = np.array(list("абвгдежзиклмнопрстуфхцчшщэюя0123456789"))
    fill = "".join(rnd.choice(letters, size=stego.capacity_bytes(clean) // 3))
    ours = stego.load_rgb(stego.embed(small, crypto.encrypt(fill, password), password))
    changed = int((ours != clean).sum())
    # Для сравнения: наивная ЗАМЕНА младшего бита во всех значениях (учебный метод).
    naive = (clean & 0xFE) | rnd.integers(0, 2, size=clean.shape, dtype=np.uint8)
    print(f"      чистая картинка:                 {chi_square_lsb(clean):.3f}")
    print(f"      наивная замена LSB:              {chi_square_lsb(naive):.3f}  <- детектор срабатывает")
    print(f"      StegoBot ±1 (изменено {changed:,} знач.): {chi_square_lsb(ours):.3f}")
    check(chi_square_lsb(ours) < 0.5, "тест хи-квадрат НЕ обнаруживает встраивание StegoBot")

    print("\nВСЁ РАБОТАЕТ")


if __name__ == "__main__":
    main()
