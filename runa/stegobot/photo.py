"""Режим «Фото»: стеганография в DCT-коэффициентах, переживающая пересжатие JPEG.

Зачем отдельный режим: если отправить картинку обычным фото, Telegram пережмёт её
в JPEG (и может уменьшить). Простое встраивание в пиксели (режим «Файл») этого не
переживёт. Здесь данные прячутся в частотных коэффициентах, устойчивых к сжатию.

Как это работает:
1. Картинку уменьшаем до <= MAX_SIDE по длинной стороне, чтобы Telegram не менял
   её размер (при изменении размера DCT-встраивание разрушается). Обрезаем до
   кратного 8.
2. Берём Y-канал (яркость): в JPEG он не подвергается субдискретизации, поэтому
   самый надёжный. Делим на блоки 8x8 и в каждом считаем 2D-DCT.
3. В выбранный СРЕДНЕЧАСТОТНЫЙ коэффициент каждого блока пишем один бит методом
   QIM (quantization index modulation): значение притягивается к ближайшей точке
   одной из двух решёток с шагом 2Q, сдвинутых на Q. Расстояние между решётками Q,
   поэтому искажение меньше Q/2 не меняет прочитанный бит. Q выбран заведомо больше
   шага квантования JPEG на средних частотах.
4. Каждый бит пишется в R блоков (повторный код), а порядок блоков перемешивается
   ключом. При чтении берётся мнение большинства из R копий — так исправляются
   ошибки, а повторы разбросаны по всей картинке (интерливинг).
5. Заголовок из 16 бит хранит длину сообщения.

Формат логического потока бит: [16 бит длины в байтах][биты payload], каждый
логический бит -> R блоков.
"""

import io

import numpy as np
from PIL import Image, ImageOps

MAX_SIDE = 1280      # предел Telegram для «фото» по длинной стороне
BLOCK = 8
COEF = (3, 2)        # среднечастотный коэффициент 8x8-блока для встраивания
Q = 20               # шаг QIM (подобран под пересжатие JPEG вплоть до q~60 с запасом)
REPEAT = 9           # каждый бит дублируется в 9 блоков, читается по большинству
LEN_BITS = 16        # длина payload в байтах помещается в 16 бит (до 65535)
SEED_NS = b"StegoBot-photo-perm-v1"
SAVE_QUALITY = 95    # сохраняем с высоким качеством; сжимать будет Telegram


# --- ортонормированная матрица DCT-II 8x8: C = D @ block @ D.T ---
_u = np.arange(BLOCK)[:, None]
_x = np.arange(BLOCK)[None, :]
_D = np.cos(np.pi * (2 * _x + 1) * _u / (2 * BLOCK)) * np.sqrt(2 / BLOCK)
_D[0, :] *= np.sqrt(0.5)


class PhotoError(Exception):
    """Данные не найдены или не помещаются."""


def _prepare(image_bytes: bytes) -> Image.Image:
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(image_bytes))).convert("RGB")
    if max(img.size) > MAX_SIDE:
        img.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    w, h = img.size
    return img.crop((0, 0, w - w % BLOCK, h - h % BLOCK))


def _blocks_yx(h: int, w: int) -> int:
    return (h // BLOCK) * (w // BLOCK)


def _permutation(seed: str, n: int) -> np.ndarray:
    import hashlib
    digest = hashlib.sha256(SEED_NS + seed.encode("utf-8")).digest()
    rng = np.random.default_rng(int.from_bytes(digest[:8], "big"))
    idx = np.arange(n, dtype=np.uint32)
    rng.shuffle(idx)
    return idx


def capacity_bytes(image_bytes: bytes) -> int:
    img = _prepare(image_bytes)
    w, h = img.size
    logical = _blocks_yx(h, w) // REPEAT
    return max(0, (logical - LEN_BITS) // 8)


def _dct2(block: np.ndarray) -> np.ndarray:
    return _D @ block @ _D.T


def _idct2(coef: np.ndarray) -> np.ndarray:
    return _D.T @ coef @ _D


def _qim_write(value: float, bit: int) -> float:
    # ближайшая точка решётки для нужного бита: кратные 2Q со сдвигом bit*Q
    return np.round((value - bit * Q) / (2 * Q)) * (2 * Q) + bit * Q


def _qim_read(value: float) -> int:
    p0 = np.round(value / (2 * Q)) * (2 * Q)
    p1 = np.round((value - Q) / (2 * Q)) * (2 * Q) + Q
    return 0 if abs(value - p0) < abs(value - p1) else 1


def embed(image_bytes: bytes, payload: bytes, seed: str) -> bytes:
    img = _prepare(image_bytes)
    w, h = img.size
    ycbcr = img.convert("YCbCr")
    y, cb, cr = ycbcr.split()
    Y = np.asarray(y, dtype=np.float64)

    nblocks = _blocks_yx(h, w)
    logical = LEN_BITS + len(payload) * 8
    if logical * REPEAT > nblocks:
        raise ValueError(
            f"сообщение не помещается в режиме «Фото»: вмещается {capacity_bytes(image_bytes)} байт, "
            f"нужно {len(payload)}. Возьми картинку побольше или текст покороче."
        )

    header = np.array([(len(payload) >> (LEN_BITS - 1 - i)) & 1 for i in range(LEN_BITS)], dtype=np.uint8)
    payload_bits = np.unpackbits(np.frombuffer(payload, dtype=np.uint8))
    bits = np.concatenate([header, payload_bits])

    perm = _permutation(seed, nblocks)
    bx = w // BLOCK
    for i, bit in enumerate(bits):
        for r in range(REPEAT):
            b = perm[i * REPEAT + r]
            r0, c0 = (b // bx) * BLOCK, (b % bx) * BLOCK
            block = Y[r0:r0 + BLOCK, c0:c0 + BLOCK]
            coef = _dct2(block)
            coef[COEF] = _qim_write(coef[COEF], int(bit))
            Y[r0:r0 + BLOCK, c0:c0 + BLOCK] = _idct2(coef)

    y2 = Image.fromarray(np.clip(np.round(Y), 0, 255).astype(np.uint8), "L")
    out = Image.merge("YCbCr", (y2, cb, cr)).convert("RGB")
    buf = io.BytesIO()
    out.save(buf, format="JPEG", quality=SAVE_QUALITY, subsampling=0)
    return buf.getvalue()


def _read_logical(Y: np.ndarray, perm: np.ndarray, bx: int, start: int, count: int) -> np.ndarray:
    out = np.empty(count, dtype=np.uint8)
    for i in range(count):
        votes = 0
        for r in range(REPEAT):
            b = perm[(start + i) * REPEAT + r]
            r0, c0 = (b // bx) * BLOCK, (b % bx) * BLOCK
            coef = _dct2(Y[r0:r0 + BLOCK, c0:c0 + BLOCK])
            votes += _qim_read(coef[COEF])
        out[i] = 1 if votes * 2 > REPEAT else 0
    return out


def extract(image_bytes: bytes, seed: str) -> bytes:
    img = _prepare(image_bytes)
    w, h = img.size
    Y = np.asarray(img.convert("YCbCr").split()[0], dtype=np.float64)
    nblocks = _blocks_yx(h, w)
    perm = _permutation(seed, nblocks)
    bx = w // BLOCK

    if (LEN_BITS) * REPEAT > nblocks:
        raise PhotoError("картинка слишком маленькая")
    header = _read_logical(Y, perm, bx, 0, LEN_BITS)
    length = int("".join(map(str, header)), 2)
    if length == 0 or (LEN_BITS + length * 8) * REPEAT > nblocks:
        raise PhotoError("данные не найдены")

    body = _read_logical(Y, perm, bx, LEN_BITS, length * 8)
    return np.packbits(body).tobytes()
