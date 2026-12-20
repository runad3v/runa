"""Стеганографический модуль StegoBot (режим «Файл», PNG без потерь).

Что делаем, чтобы встраивание было трудно обнаружить:
1. Позиции — псевдослучайные и зависят от пароля. Без пароля неизвестно,
   какие из миллионов значений пикселей вообще несут данные.
   Порядок получаем из seed = Argon2id(пароль, фиксированная соль), поэтому
   даже подбор позиций требует дорогого перебора пароля.
2. Метод ±1 (LSB matching) вместо простой замены младшего бита. Замена бита
   оставляет характерный «ступенчатый» след в гистограмме, который ловит тест
   хи-квадрат. ±1 такого следа не оставляет.
3. Никаких меток и сигнатур: заголовок (длина) тоже зашифрован позициями,
   а сами данные — шифротекст, неотличимый от случайного шума.
4. Метаданные (EXIF, GPS, модель телефона) исходного фото не переносятся.
5. Загружаем не больше MAX_LOAD от ёмкости: чем меньше изменений, тем труднее
   их найти.

Формат внутри картинки: [4 байта длины][payload], биты разбросаны по позициям.
"""

import io
import struct

import numpy as np
from PIL import Image, ImageOps

from crypto import ARGON_ITERATIONS, ARGON_LANES, ARGON_MEMORY_KB
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id

HEADER_BITS = 32
MAX_SIDE = 2560      # большие фото уменьшаем: быстрее и меньше памяти
MAX_LOAD = 0.5       # используем не более половины младших бит
POS_SALT = b"StegoBot-positions-v1"


class ExtractError(Exception):
    """Данные не найдены (нет сообщения или неверный пароль)."""


def load_rgb(image_bytes: bytes) -> np.ndarray:
    """Открывает картинку любого формата, учитывает поворот, уменьшает до MAX_SIDE."""
    img = Image.open(io.BytesIO(image_bytes))
    img = ImageOps.exif_transpose(img)  # фото с телефона повёрнуто по EXIF
    img = img.convert("RGB")
    if max(img.size) > MAX_SIDE:
        img.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    return np.array(img, dtype=np.uint8)


def capacity_bytes(arr: np.ndarray) -> int:
    """Сколько байт payload можно спрятать в эту картинку."""
    return int(arr.size * MAX_LOAD) // 8 - HEADER_BITS // 8


def _positions(password: str, n_values: int, count: int) -> np.ndarray:
    """Первые count позиций псевдослучайной перестановки, зависящей от пароля."""
    kdf = Argon2id(
        salt=POS_SALT,
        length=32,
        iterations=ARGON_ITERATIONS,
        lanes=ARGON_LANES,
        memory_cost=ARGON_MEMORY_KB,
    )
    seed = int.from_bytes(kdf.derive(password.encode("utf-8")), "big")
    rng = np.random.default_rng(seed)
    # Перестановка всех индексов (uint32 — в 2 раза экономнее по памяти), берём первые count.
    idx = np.arange(n_values, dtype=np.uint32)
    rng.shuffle(idx)
    return idx[:count]


def embed(image_bytes: bytes, payload: bytes, password: str) -> bytes:
    arr = load_rgb(image_bytes)
    flat = arr.reshape(-1).copy()

    if len(payload) > capacity_bytes(arr):
        raise ValueError(
            f"сообщение не помещается: картинка вмещает {capacity_bytes(arr)} байт, "
            f"нужно {len(payload)}. Возьми картинку побольше или текст покороче."
        )

    data = struct.pack(">I", len(payload)) + payload
    bits = np.unpackbits(np.frombuffer(data, dtype=np.uint8))

    # Позиции для заголовка и данных: берём столько, сколько допускает MAX_LOAD,
    # и используем начало — так extract получит тот же порядок, не зная длину заранее.
    max_count = int(flat.size * MAX_LOAD)
    pos = _positions(password, flat.size, max_count)[:bits.size]

    values = flat[pos].astype(np.int16)
    need_change = (values & 1) != bits
    # ±1 со случайным знаком (не влияет на извлечение, только на статистику).
    delta = np.random.default_rng().choice(np.array([-1, 1], dtype=np.int16), size=int(need_change.sum()))
    changed = values[need_change] + delta
    changed[changed < 0] = 1       # 0 - 1 -> вместо этого 0 + 1
    changed[changed > 255] = 254   # 255 + 1 -> вместо этого 255 - 1
    values[need_change] = changed
    flat[pos] = values.astype(np.uint8)

    out = Image.fromarray(flat.reshape(arr.shape), "RGB")
    buf = io.BytesIO()
    out.save(buf, format="PNG", optimize=True)  # без EXIF и прочих метаданных
    return buf.getvalue()


def extract(image_bytes: bytes, password: str) -> bytes:
    arr = load_rgb(image_bytes)
    flat = arr.reshape(-1)
    max_count = int(flat.size * MAX_LOAD)
    if max_count <= HEADER_BITS:
        raise ExtractError("картинка слишком маленькая")

    pos = _positions(password, flat.size, max_count)

    header = np.packbits(flat[pos[:HEADER_BITS]] & 1).tobytes()
    (length,) = struct.unpack(">I", header)
    if length == 0 or HEADER_BITS + length * 8 > max_count:
        raise ExtractError("данные не найдены")

    bits = flat[pos[HEADER_BITS:HEADER_BITS + length * 8]] & 1
    return np.packbits(bits).tobytes()
