"""Криптографический модуль StegoBot.

Схема:
    пароль --Argon2id(соль)--> ключ 256 бит
    текст --zlib--> сжатый --дополнение до 256 байт--> блок --ChaCha20-Poly1305--> шифротекст

Формат результата (blob):
    salt (16 байт) | nonce (12 байт) | ciphertext + тег Poly1305 (16 байт)

Почему так:
- Argon2id — современная функция получения ключа из пароля (победитель Password
  Hashing Competition). Она медленная и требует много памяти, поэтому перебор
  паролей на видеокартах становится очень дорогим.
- ChaCha20-Poly1305 — аутентифицированное шифрование (AEAD, RFC 8439): данные
  не только скрыты, но и защищены от подмены. Неверный пароль или изменённый
  байт = ошибка, а не «мусорный» текст.
- Дополнение до кратного 256 байт скрывает точную длину сообщения.
- Соль и nonce случайны для каждого сообщения: один и тот же текст с тем же
  паролем каждый раз даёт совершенно разный результат.
"""

import os
import struct
import zlib

from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id

SALT_LEN = 16
NONCE_LEN = 12
KEY_LEN = 32
TAG_LEN = 16
PAD_BLOCK = 256

# Параметры Argon2id (рекомендация OWASP — не ниже 19 МБ и 2 итераций).
ARGON_ITERATIONS = 3
ARGON_LANES = 4
ARGON_MEMORY_KB = 64 * 1024  # 64 МБ


class DecryptError(Exception):
    """Неверный пароль или повреждённые данные."""


def derive_key(password: str, salt: bytes) -> bytes:
    """Пароль + соль -> 32-байтный ключ (Argon2id)."""
    kdf = Argon2id(
        salt=salt,
        length=KEY_LEN,
        iterations=ARGON_ITERATIONS,
        lanes=ARGON_LANES,
        memory_cost=ARGON_MEMORY_KB,
    )
    return kdf.derive(password.encode("utf-8"))


def _pad(data: bytes, block: int = PAD_BLOCK) -> bytes:
    """[4 байта длины][данные][случайное дополнение] до кратного block."""
    body = struct.pack(">I", len(data)) + data
    pad_len = (-len(body)) % block
    return body + os.urandom(pad_len)


def _unpad(block: bytes) -> bytes:
    (length,) = struct.unpack(">I", block[:4])
    if length > len(block) - 4:
        raise DecryptError("повреждённые данные")
    return block[4:4 + length]


def encrypt(plaintext: str, password: str, pad_block: int = PAD_BLOCK) -> bytes:
    if not password:
        raise ValueError("пароль не может быть пустым")
    salt = os.urandom(SALT_LEN)
    nonce = os.urandom(NONCE_LEN)
    key = derive_key(password, salt)
    block = _pad(zlib.compress(plaintext.encode("utf-8"), 9), pad_block)
    ciphertext = ChaCha20Poly1305(key).encrypt(nonce, block, None)
    return salt + nonce + ciphertext


def decrypt(blob: bytes, password: str) -> str:
    if len(blob) < SALT_LEN + NONCE_LEN + TAG_LEN:
        raise DecryptError("слишком мало данных")
    salt = blob[:SALT_LEN]
    nonce = blob[SALT_LEN:SALT_LEN + NONCE_LEN]
    ciphertext = blob[SALT_LEN + NONCE_LEN:]
    key = derive_key(password, salt)
    try:
        block = ChaCha20Poly1305(key).decrypt(nonce, ciphertext, None)
    except Exception as exc:  # InvalidTag
        raise DecryptError("неверный пароль или данные изменены") from exc
    try:
        return zlib.decompress(_unpad(block)).decode("utf-8")
    except Exception as exc:
        raise DecryptError("повреждённые данные") from exc
