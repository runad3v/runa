"""Проверка режима «Фото»: выживаемость при пересжатии JPEG + невидимость."""
import io
import numpy as np
from PIL import Image

import photo
import keys


def make_photo(w=1280, h=854, seed=11) -> bytes:
    """Реалистичное фото: плавный фон + шум (текстуры)."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:h, 0:w]
    base = np.stack([128 + 60*np.sin(x/90), 128 + 60*np.cos(y/70), 120 + 40*np.sin((x+y)/110)], -1)
    arr = np.clip(base + rng.normal(0, 12, (h, w, 3)), 0, 255).astype(np.uint8)
    b = io.BytesIO(); Image.fromarray(arr).save(b, "PNG"); return b.getvalue()


def telegram_recompress(jpeg_bytes: bytes, quality: int) -> bytes:
    """Имитация того, что Telegram пережимает фото в JPEG."""
    img = Image.open(io.BytesIO(jpeg_bytes)).convert("RGB")
    b = io.BytesIO(); img.save(b, "JPEG", quality=quality); return b.getvalue()


def psnr(a_bytes, b_bytes):
    a = np.asarray(Image.open(io.BytesIO(a_bytes)).convert("RGB"), float)
    b = np.asarray(Image.open(io.BytesIO(b_bytes)).convert("RGB"), float)
    h = min(a.shape[0], b.shape[0]); w = min(a.shape[1], b.shape[1])
    mse = np.mean((a[:h, :w] - b[:h, :w]) ** 2)
    return 99.0 if mse == 0 else 10 * np.log10(255**2 / mse)


def main():
    img = make_photo()
    seed = "contact:demo"
    cap = photo.capacity_bytes(img)
    print(f"Ёмкость режима «Фото» для этой картинки: {cap} байт payload")

    secret = b"Meet at 18:00 near the library. coords 55.75,37.62 test"
    print(f"Прячем {len(secret)} байт\n")

    stego_jpeg = photo.embed(img, secret, seed)
    print(f"PSNR встраивания: {psnr(img, stego_jpeg):.1f} дБ (выше ~40 — глазом не видно)\n")

    print("Выживаемость при пересжатии Telegram (что важнее всего):")
    ok_from = None
    for q in [95, 90, 85, 80, 75, 70, 65, 60, 55, 50]:
        recompressed = telegram_recompress(stego_jpeg, q)
        try:
            got = photo.extract(recompressed, seed)
            status = "OK " if got == secret else f"ОШИБКА ({sum(a!=b for a,b in zip(got,secret))} б.)"
            if got == secret and ok_from is None:
                pass
        except Exception as e:
            status = f"не найдено ({e})"
            got = None
        mark = "✓" if got == secret else "✗"
        print(f"  качество {q}: {mark} {status}")
        if got == secret:
            ok_from = q

    print()
    # Основная гарантия: при типичном качестве Telegram (>=70) достаём точно.
    for q in [90, 80, 75, 70]:
        got = photo.extract(telegram_recompress(stego_jpeg, q), seed)
        assert got == secret, f"на качестве {q} не совпало"
    print("  OK  на качестве 70..90 сообщение достаётся без ошибок")

    # Неверный ключ (перестановка) ничего осмысленного не даёт.
    try:
        wrong = photo.extract(telegram_recompress(stego_jpeg, 80), "contact:other")
        assert wrong != secret, "чужой ключ не должен давать текст"
        print("  OK  с чужим ключом текст не извлекается")
    except photo.PhotoError:
        print("  OK  с чужим ключом: данные не найдены")

    # Полный стек: шифрование под ключ + фото-встраивание + пересжатие.
    print("\nПолный стек (X25519 + фото + пересжатие q80):")
    bob = keys.generate_identity()
    bob_pub = keys.public_bytes(bob)
    ks = "contact:" + bob_pub.hex()
    blob = keys.encrypt_for("Секрет через фото 🔑 ёЁ", bob_pub, pad_block=16)
    jpeg = photo.embed(img, blob, ks)
    out = keys.decrypt_with(photo.extract(telegram_recompress(jpeg, 80), ks), bob)
    assert out == "Секрет через фото 🔑 ёЁ", out
    print("  OK  зашифровано под ключ Бори, спрятано в фото, пережато, расшифровано\n")

    print("РЕЖИМ ФОТО РАБОТАЕТ")


if __name__ == "__main__":
    main()
