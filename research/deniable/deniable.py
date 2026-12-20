"""
Deniable encryption — правдоподобное отрицание (скрытый том, как VeraCrypt/Rubberhose).

Контейнер — блок СЛУЧАЙНЫХ байт. В него кладётся несколько сообщений, каждое под
своим паролем, в «слот» по адресу, выведенному из пароля. Содержимое слота
(ChaCha20-гамма + keyed-MAC) неотличимо от случайного без ключа. Поэтому:

  • с паролем А → достаётся обманка;
  • с паролем Б → настоящее сообщение;
  • без ключа любой участок = шум, и НЕЛЬЗЯ доказать, сколько сообщений внутри
    (может ноль, может три).

Под принуждением отдаёшь пароль-обманку: противник получает безобидный текст и не
может показать, что внутри есть что-то ещё.

Честная граница: это ПРАКТИЧЕСКОЕ отрицание (скрытый том). Теоретическое
coercion-resistant (Canetti et al. 1997, подделка самой случайности) — другой,
крайне неэффективный класс; здесь не реализуется. См. README.
"""
import hmac
import hashlib
import os
import secrets
import struct

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives import hashes

# --- параметры контейнера ---
SALT_LEN = 16
SLOT_DATA = 256                      # макс. длина сообщения (байт)
LEN_FIELD = 2
REC_LEN = LEN_FIELD + SLOT_DATA      # открытая запись до шифрования
TAG_LEN = 16
SLOT_SIZE = TAG_LEN + REC_LEN        # размер слота в контейнере
N_SLOTS = 64                         # число слотов (⇒ вместимость и «ширина» отрицания)
PROBES = 8                           # сколько слотов-кандидатов пробуем (разрешение коллизий)

# демо-параметры Argon2id (ради скорости; в бою — память ≥256 МБ, итераций больше)
_ARGON = dict(length=32, iterations=1, lanes=1, memory_cost=8192)


def _derive(passphrase: str, salt: bytes):
    """пароль+соль → (k_pos, k_enc, nonce, k_mac) через Argon2id + HKDF."""
    master = Argon2id(salt=salt, **_ARGON).derive(passphrase.encode("utf-8"))
    out = HKDF(algorithm=hashes.SHA256(), length=32 + 32 + 16 + 32,
               salt=None, info=b"runa-deniable-v1").derive(master)
    k_pos, k_enc, nonce, k_mac = out[:32], out[32:64], out[64:80], out[80:112]
    return k_pos, k_enc, nonce, k_mac


def _candidates(k_pos: bytes, n_slots: int = N_SLOTS):
    """Детерминированные слоты-кандидаты для этого ключа (open addressing)."""
    cand = []
    for i in range(PROBES):
        d = hmac.new(k_pos, struct.pack(">I", i), hashlib.sha256).digest()
        cand.append(int.from_bytes(d[:8], "big") % n_slots)
    return cand


def _seal(k_enc, nonce, k_mac, message: bytes) -> bytes:
    """Записываем сообщение в слот: гамма ChaCha20 + keyed-MAC (всё псевдослучайно)."""
    if len(message) > SLOT_DATA:
        raise ValueError(f"сообщение длиннее {SLOT_DATA} байт")
    rec = struct.pack(">H", len(message)) + message + os.urandom(SLOT_DATA - len(message))
    enc = Cipher(algorithms.ChaCha20(k_enc, nonce), mode=None).encryptor()
    ct = enc.update(rec) + enc.finalize()
    tag = hmac.new(k_mac, ct, hashlib.sha256).digest()[:TAG_LEN]
    return tag + ct


def _open_slot(k_enc, nonce, k_mac, blob: bytes):
    """Проверяем MAC и расшифровываем слот. None, если это не наш слот."""
    tag, ct = blob[:TAG_LEN], blob[TAG_LEN:]
    exp = hmac.new(k_mac, ct, hashlib.sha256).digest()[:TAG_LEN]
    if not hmac.compare_digest(tag, exp):
        return None
    dec = Cipher(algorithms.ChaCha20(k_enc, nonce), mode=None).decryptor()
    rec = dec.update(ct) + dec.finalize()
    (ln,) = struct.unpack(">H", rec[:LEN_FIELD])
    if ln > SLOT_DATA:
        return None
    return rec[LEN_FIELD:LEN_FIELD + ln]


def create_container(entries: list[tuple[str, bytes]], n_slots: int = N_SLOTS) -> bytes:
    """entries = [(пароль, сообщение), …]. Возвращает контейнер (весь — как случайный шум).
    n_slots задаёт размер контейнера (и «ширину» отрицания)."""
    salt = secrets.token_bytes(SALT_LEN)
    body = bytearray(secrets.token_bytes(n_slots * SLOT_SIZE))   # всё изначально случайно
    used = set()
    for passphrase, message in entries:
        k_pos, k_enc, nonce, k_mac = _derive(passphrase, salt)
        slot = next((c for c in _candidates(k_pos, n_slots) if c not in used), None)
        if slot is None:
            raise RuntimeError("слоты-кандидаты заняты — увеличь n_slots/PROBES")
        used.add(slot)
        blob = _seal(k_enc, nonce, k_mac, message if isinstance(message, bytes) else message.encode())
        body[slot * SLOT_SIZE:(slot + 1) * SLOT_SIZE] = blob
    return salt + bytes(body)


def open_container(container: bytes, passphrase: str):
    """Достаёт сообщение по паролю. None, если для этого пароля ничего нет.
    Число слотов выводится из размера контейнера (он всё равно публичен)."""
    if len(container) < SALT_LEN + SLOT_SIZE:          # слишком мал, чтобы хоть что-то содержать
        return None
    salt, body = container[:SALT_LEN], container[SALT_LEN:]
    n_slots = len(body) // SLOT_SIZE
    k_pos, k_enc, nonce, k_mac = _derive(passphrase, salt)
    for slot in _candidates(k_pos, n_slots):  # фиксированное число проб → равномерно по времени
        blob = body[slot * SLOT_SIZE:(slot + 1) * SLOT_SIZE]
        msg = _open_slot(k_enc, nonce, k_mac, blob)
        if msg is not None:
            return msg
    return None


# ------------------------------------------------------------------
#                            ТЕСТЫ
# ------------------------------------------------------------------

def _entropy(data: bytes) -> float:
    from math import log2
    freq = [0] * 256
    for b in data:
        freq[b] += 1
    n = len(data)
    return -sum((c / n) * log2(c / n) for c in freq if c)


def _chi2_uniform(data: bytes) -> float:
    freq = [0] * 256
    for b in data:
        freq[b] += 1
    exp = len(data) / 256
    return sum((f - exp) ** 2 / exp for f in freq)


if __name__ == "__main__":
    print("=== 1. Базовый сценарий: обманка + секрет в одном контейнере ===")
    decoy_pw, secret_pw = "common passphrase", "correct horse battery staple"
    decoy = b"ok, uvidimsya v 5 u metro"
    secret = b"tochka zakladki: 55.75,37.61; signal: dva korotkih"
    cont = create_container([(decoy_pw, decoy), (secret_pw, secret)])

    g_decoy = open_container(cont, decoy_pw)
    g_secret = open_container(cont, secret_pw)
    g_wrong = open_container(cont, "navernoe takoy parol")
    print(f"  пароль-обманка  → {g_decoy}")
    print(f"  пароль-секрет   → {g_secret}")
    print(f"  неверный пароль → {g_wrong}  (None = «тут ничего нет»)")
    ok1 = (g_decoy == decoy and g_secret == secret and g_wrong is None)
    print("  ", "✓ каждый пароль достаёт своё, чужой — ничего" if ok1 else "✗ ОШИБКА")

    print("\n=== 2. Массовый круг-трип (случайные пароли и сообщения) ===")
    ok2 = True
    for _ in range(50):
        n = secrets.randbelow(4) + 1
        entries = [(f"pw{secrets.token_hex(4)}", secrets.token_bytes(secrets.randbelow(200) + 1))
                   for _ in range(n)]
        c = create_container(entries)
        for pw, m in entries:
            if open_container(c, pw) != m:
                ok2 = False; break
        if not ok2:
            break
    print("  ", "✓ все сообщения восстанавливаются точь-в-точь" if ok2 else "✗ ОШИБКА")

    print("\n=== 3. ОТРИЦАНИЕ: контейнер неотличим от случайного ===")
    pure_random = secrets.token_bytes(len(cont))
    cont_one = create_container([(decoy_pw, decoy)])                    # 1 сообщение
    cont_two = create_container([(decoy_pw, decoy), (secret_pw, secret)])  # 2 сообщения
    print(f"  энтропия (бит/байт, идеал 8.0):")
    print(f"    чистый шум        : {_entropy(pure_random):.4f}")
    print(f"    1 сообщение       : {_entropy(cont_one):.4f}")
    print(f"    2 сообщения       : {_entropy(cont_two):.4f}")
    print(f"  χ² к равномерному (df=255, норма ≈ 255 ± 23):")
    print(f"    чистый шум        : {_chi2_uniform(pure_random):.1f}")
    print(f"    1 сообщение       : {_chi2_uniform(cont_one):.1f}")
    print(f"    2 сообщения       : {_chi2_uniform(cont_two):.1f}")
    # все три статистики в одном диапазоне → по виду контейнера число сообщений не определить
    vals = [_chi2_uniform(pure_random), _chi2_uniform(cont_one), _chi2_uniform(cont_two)]
    ok3 = all(150 < v < 360 for v in vals)
    print("  ", "✓ 0/1/2 сообщения статистически неразличимы — число скрыто"
          if ok3 else "✗ подозрительное отклонение")

    print("\n=== 4. Длина сообщения скрыта (слот фиксированного размера) ===")
    c_short = create_container([("p", b"hi")])
    c_long = create_container([("p", b"x" * 200)])
    ok4 = (len(c_short) == len(c_long) == SALT_LEN + N_SLOTS * SLOT_SIZE)
    print(f"  размер контейнера с 2-байтным и с 200-байтным сообщением: "
          f"{len(c_short)} == {len(c_long)}")
    print("  ", "✓ по размеру длину сообщения не узнать" if ok4 else "✗ ОШИБКА")

    print("\nИтог:", "ВСЁ ВЕРНО ✓" if (ok1 and ok2 and ok3 and ok4) else "ЕСТЬ ОШИБКИ")
