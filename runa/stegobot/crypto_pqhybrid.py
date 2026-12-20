"""Пост-квантовый гибрид (схема v4): X25519 + ML-KEM-768, затем ChaCha20-Poly1305.

Зачем гибрид: классический обмен ключами X25519 уязвим перед квантовым компьютером
(алгоритм Шора). ML-KEM (Kyber, FIPS 203) — пост-квантовый механизм инкапсуляции ключа.
Мы считаем ДВА общих секрета и смешиваем их через HKDF — итоговый ключ безопасен, пока
надёжна хотя бы одна из схем. Ровно так делают Signal (PQXDH) и TLS.

Симметрика та же, что и в v2 (ChaCha20-Poly1305, 256 бит) — её квантовый компьютер не ломает
(алгоритм Гровера лишь снижает 256→128 бит, что всё ещё непробиваемо).

Формат blob:
    version(1)=0x04 | ephemeral_X25519_pub(32) | ML-KEM_ciphertext(1088) | nonce(12) | ct+tag

Зависимость: pip install kyber-py  (чистая Python-реализация ML-KEM, FIPS 203).
Замечание для отчёта: kyber-py — эталонная, не константо-временная реализация; для учебного
проекта этого достаточно. Для продакшена берут liboqs.
"""

import os
import zlib

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.serialization import (
    Encoding, NoEncryption, PrivateFormat, PublicFormat,
)

from kyber_py.ml_kem import ML_KEM_768

VERSION = 0x04
X_PUB_LEN = 32
KEM_EK_LEN = 1184     # ML-KEM-768 encapsulation (public) key
KEM_DK_LEN = 2400     # ML-KEM-768 decapsulation (secret) key
KEM_CT_LEN = 1088     # ML-KEM-768 ciphertext
NONCE_LEN = 12
TAG_LEN = 16
PAD_BLOCK = 256
HKDF_INFO = b"StegoBot-v4-pq-hybrid-message-key"

_HEADER = 1 + X_PUB_LEN + KEM_CT_LEN + NONCE_LEN


class DecryptError(Exception):
    """Не тот ключ или данные повреждены/подменены."""


# ---------- пары ключей ----------

def generate_kem():
    """Возвращает (ek, dk) ML-KEM-768: публичный и приватный ключи в сырых байтах."""
    ek, dk = ML_KEM_768.keygen()
    return ek, dk


def x_public_bytes(priv: X25519PrivateKey) -> bytes:
    return priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)


# ---------- длина скрыта дополнением ----------

def _pad(data: bytes, block: int) -> bytes:
    import struct
    body = struct.pack(">I", len(data)) + data
    return body + os.urandom((-len(body)) % block)


def _unpad(block: bytes) -> bytes:
    import struct
    (length,) = struct.unpack(">I", block[:4])
    if length > len(block) - 4:
        raise DecryptError("повреждённые данные")
    return block[4:4 + length]


def _message_key(ss_x: bytes, ss_pq: bytes, eph_pub: bytes, rcpt_x_pub: bytes) -> bytes:
    """Смешиваем оба общих секрета в один 256-битный ключ.
    В info подмешиваем эфемерный и постоянный X25519-ключи, чтобы привязать ключ к паре."""
    return HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=None,
        info=HKDF_INFO + eph_pub + rcpt_x_pub,
    ).derive(ss_x + ss_pq)


# ---------- шифрование под публичные ключи получателя ----------

def encrypt_for(plaintext: str, rcpt_x_pub: bytes, rcpt_kem_ek: bytes,
                pad_block: int = PAD_BLOCK) -> bytes:
    if len(rcpt_x_pub) != X_PUB_LEN or len(rcpt_kem_ek) != KEM_EK_LEN:
        raise ValueError("некорректные ключи получателя")
    eph = X25519PrivateKey.generate()
    eph_pub = x_public_bytes(eph)
    ss_x = eph.exchange(X25519PublicKey.from_public_bytes(rcpt_x_pub))
    ss_pq, kem_ct = ML_KEM_768.encaps(rcpt_kem_ek)   # (общий секрет, шифротекст KEM)
    key = _message_key(ss_x, ss_pq, eph_pub, rcpt_x_pub)
    nonce = os.urandom(NONCE_LEN)
    block = _pad(zlib.compress(plaintext.encode("utf-8"), 9), pad_block)
    ct = ChaCha20Poly1305(key).encrypt(nonce, block, None)
    return bytes([VERSION]) + eph_pub + kem_ct + nonce + ct


def decrypt_with(blob: bytes, x_priv: X25519PrivateKey, kem_dk: bytes) -> str:
    if len(blob) < _HEADER + TAG_LEN or blob[0] != VERSION:
        raise DecryptError("не тот формат")
    o = 1
    eph_pub = blob[o:o + X_PUB_LEN]; o += X_PUB_LEN
    kem_ct = blob[o:o + KEM_CT_LEN]; o += KEM_CT_LEN
    nonce = blob[o:o + NONCE_LEN]; o += NONCE_LEN
    ct = blob[o:]
    rcpt_x_pub = x_public_bytes(x_priv)
    try:
        ss_x = x_priv.exchange(X25519PublicKey.from_public_bytes(eph_pub))
        ss_pq = ML_KEM_768.decaps(kem_dk, kem_ct)
        key = _message_key(ss_x, ss_pq, eph_pub, rcpt_x_pub)
        block = ChaCha20Poly1305(key).decrypt(nonce, ct, None)
    except Exception as exc:
        raise DecryptError("не тот ключ или данные изменены") from exc
    try:
        return zlib.decompress(_unpad(block)).decode("utf-8")
    except Exception as exc:
        raise DecryptError("повреждённые данные") from exc
