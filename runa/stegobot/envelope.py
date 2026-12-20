"""Версионированный конверт: единая точка шифрования/расшифровки для бота.

Каждый blob начинается с байта версии → по нему выбирается схема:
    0x02 — sealed box: X25519 + ChaCha20-Poly1305           (keys.py, legacy-совместимость)
    0x04 — PQ-гибрид:  X25519 + ML-KEM-768 + ChaCha20-Poly1305 (crypto_pqhybrid.py)

Стего-слой (stego.py/photo.py) несёт этот blob как непрозрачные байты и схему не знает —
поэтому добавление новых схем не трогает стеганографию.

Контакт хранится как «бандл» публичных ключей:
    bundle = X25519_pub(32) + ML-KEM_ek(1184) = 1216 байт   (полный, поддерживает v4)
    либо  = X25519_pub(32)                    = 32 байта     (legacy-контакт, только v2)
"""

import keys
import crypto_pqhybrid as pq

SEALED = 0x02
PQ = 0x04

BUNDLE_LEN = keys.PUB_LEN + pq.KEM_EK_LEN   # 1216
LEGACY_LEN = keys.PUB_LEN                    # 32


class DecryptError(Exception):
    pass


def make_bundle(x_pub: bytes, kem_ek: bytes) -> bytes:
    return x_pub + kem_ek


def parse_bundle(bundle: bytes):
    """-> (x25519_pub, kem_ek|None). None во втором поле = legacy-контакт (только v2)."""
    if len(bundle) == BUNDLE_LEN:
        return bundle[:keys.PUB_LEN], bundle[keys.PUB_LEN:]
    if len(bundle) == LEGACY_LEN:
        return bundle, None
    raise ValueError("некорректный ключ-бандл")


def is_pq(bundle: bytes) -> bool:
    return len(bundle) == BUNDLE_LEN


def fingerprint(bundle: bytes) -> str:
    """Отпечаток по всему бандлу — сверяется вслух/лично, ловит подмену любого из ключей."""
    return keys.fingerprint(bundle)


def encrypt_for_contact(plaintext: str, bundle: bytes, pad_block: int) -> bytes:
    x_pub, kem_ek = parse_bundle(bundle)
    if kem_ek is None:               # legacy-контакт без ML-KEM → v2
        return keys.encrypt_for(plaintext, x_pub, pad_block)
    return pq.encrypt_for(plaintext, x_pub, kem_ek, pad_block)


def decrypt_for_me(blob: bytes, identity) -> str:
    """identity — объект store.Identity (x_priv, kem_dk)."""
    if not blob:
        raise DecryptError("пусто")
    v = blob[0]
    if v == SEALED:
        return keys.decrypt_with(blob, identity.x_priv)
    if v == PQ:
        return pq.decrypt_with(blob, identity.x_priv, identity.kem_dk)
    raise DecryptError("неизвестная схема")
