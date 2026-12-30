"""Асимметричное шифрование StegoBot: сообщение шифруется под ПУБЛИЧНЫЙ ключ
получателя. Пароль по чату передавать не нужно вообще.

Схема повторяет libsodium crypto_box_seal и логику Signal:

- У каждого пользователя есть постоянная пара ключей (identity):
  приватный ключ остаётся у него, публичный можно свободно показывать.
- Отправитель генерирует ОДНОРАЗОВУЮ пару (ephemeral) на каждое сообщение,
  вычисляет общий секрет X25519(ephemeral_priv, recipient_pub),
  прогоняет его через HKDF-SHA256 в 256-битный ключ и шифрует текст
  ChaCha20-Poly1305. Рядом кладётся только ephemeral_pub.
- Получатель вычисляет тот же секрет X25519(recipient_priv, ephemeral_pub)
  и расшифровывает своим приватным ключом.

Почему это сильнее пароля:
- по каналу связи не передаётся никакой секрет — только картинка;
- одноразовая пара на каждое сообщение: перехват и вскрытие одного
  сообщения не помогает с остальными;
- утечка публичного ключа безопасна — им можно только зашифровать.

Единственное, что нужно один раз, — обменяться публичными ключами и сверить
их отпечаток (fingerprint) вне Telegram, чтобы исключить подмену «человек
посередине».

Формат blob:  version(1) | ephemeral_pub(32) | nonce(12) | ciphertext+тег(16)
"""

import os
import struct
import zlib

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric.x25519 import (
    X25519PrivateKey,
    X25519PublicKey,
)
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.serialization import (
    Encoding,
    NoEncryption,
    PrivateFormat,
    PublicFormat,
)

VERSION = 2
PUB_LEN = 32
NONCE_LEN = 12
TAG_LEN = 16
PAD_BLOCK = 256
HKDF_INFO = b"StegoBot-v2-message-key"


class DecryptError(Exception):
    """Не тот приватный ключ или данные повреждены/подменены."""


# ---------- Пары ключей ----------

def generate_identity() -> X25519PrivateKey:
    """Создаёт новую постоянную пару ключей пользователя."""
    return X25519PrivateKey.generate()


def public_bytes(priv: X25519PrivateKey) -> bytes:
    """Публичный ключ в виде 32 сырых байт (можно показывать кому угодно)."""
    return priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)


def private_bytes(priv: X25519PrivateKey) -> bytes:
    """Приватный ключ в виде 32 сырых байт (хранить в секрете)."""
    return priv.private_bytes(Encoding.Raw, PrivateFormat.Raw, NoEncryption())


def load_private(raw: bytes) -> X25519PrivateKey:
    return X25519PrivateKey.from_private_bytes(raw)


def load_public(raw: bytes) -> X25519PublicKey:
    if len(raw) != PUB_LEN:
        raise ValueError("публичный ключ должен быть длиной 32 байта")
    return X25519PublicKey.from_public_bytes(raw)


def fingerprint(pub_raw: bytes) -> str:
    """Короткий отпечаток ключа для сверки вживую/голосом.

    Оба собеседника видят одинаковую строку, если у них подлинные ключи
    друг друга. Разные строки = ключ подменили, доверять нельзя."""
    digest = hashes.Hash(hashes.SHA256())
    digest.update(b"StegoBot-fp-v1" + pub_raw)
    head = digest.finalize()[:10].hex().upper()
    return "-".join(head[i:i + 4] for i in range(0, len(head), 4))


# ---------- Скрытие длины ----------

def _pad(data: bytes, block: int = PAD_BLOCK) -> bytes:
    body = struct.pack(">I", len(data)) + data
    return body + os.urandom((-len(body)) % block)


def _unpad(block: bytes) -> bytes:
    (length,) = struct.unpack(">I", block[:4])
    if length > len(block) - 4:
        raise DecryptError("повреждённые данные")
    return block[4:4 + length]


def _message_key(shared: bytes, eph_pub_raw: bytes, rcpt_pub_raw: bytes) -> bytes:
    """Из общего секрета X25519 получаем ключ шифрования сообщения.
    В HKDF подмешиваем оба публичных ключа, чтобы ключ был привязан к паре."""
    return HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=None,
        info=HKDF_INFO + eph_pub_raw + rcpt_pub_raw,
    ).derive(shared)


# ---------- Шифрование под публичный ключ ----------

def encrypt_for(plaintext: str, recipient_pub_raw: bytes, pad_block: int = PAD_BLOCK) -> bytes:
    rcpt_pub = load_public(recipient_pub_raw)
    eph = X25519PrivateKey.generate()
    eph_pub_raw = public_bytes(eph)
    shared = eph.exchange(rcpt_pub)
    key = _message_key(shared, eph_pub_raw, recipient_pub_raw)
    nonce = os.urandom(NONCE_LEN)
    block = _pad(zlib.compress(plaintext.encode("utf-8"), 9), pad_block)
    ciphertext = ChaCha20Poly1305(key).encrypt(nonce, block, None)
    return bytes([VERSION]) + eph_pub_raw + nonce + ciphertext


def decrypt_with(blob: bytes, recipient_priv: X25519PrivateKey) -> str:
    if len(blob) < 1 + PUB_LEN + NONCE_LEN + TAG_LEN:
        raise DecryptError("слишком мало данных")
    if blob[0] != VERSION:
        raise DecryptError("неизвестный формат")
    eph_pub_raw = blob[1:1 + PUB_LEN]
    nonce = blob[1 + PUB_LEN:1 + PUB_LEN + NONCE_LEN]
    ciphertext = blob[1 + PUB_LEN + NONCE_LEN:]
    rcpt_pub_raw = public_bytes(recipient_priv)
    try:
        shared = recipient_priv.exchange(load_public(eph_pub_raw))
        key = _message_key(shared, eph_pub_raw, rcpt_pub_raw)
        block = ChaCha20Poly1305(key).decrypt(nonce, ciphertext, None)
    except Exception as exc:
        raise DecryptError("не тот ключ или данные изменены") from exc
    try:
        return zlib.decompress(_unpad(block)).decode("utf-8")
    except Exception as exc:
        raise DecryptError("повреждённые данные") from exc
