"""Double Ratchet с пост-квантовой инициализацией (схема v5) — референс-реализация.

Даёт forward secrecy и «future secrecy»: ключи проворачиваются на каждом сообщении, так что
утечка одного ключа не раскрывает ни прошлые, ни будущие сообщения. Это следующий уровень после
одноразовых ключей v4.

Устройство (по спецификации Signal Double Ratchet):
- Симметричный ратчет: цепочка ключей CK → на каждое сообщение новый message key (HMAC).
- DH-ратчет: при смене направления генерируется новая пара X25519, корневой ключ RK обновляется.
- Пропущенные ключи: если сообщения приходят не по порядку (тут доставка ручная — пересылка
  картинок), недостающие message keys сохраняются и применяются позже.

Инициализация корня — PQXDH (пост-квантовый): X25519 + ML-KEM-768 между эфемерным ключом
инициатора и постоянными ключами получателя. Первое сообщение несёт handshake (eph_pub, kem_ct),
получатель по нему выводит тот же корневой ключ.

Где это должно жить: на устройстве (mini-app), т.к. ратчет хранит меняющееся секретное состояние.
Эта Python-версия — эталон и спецификация для JS-порта; она же полностью покрыта тестами.

Текст перед шифрованием дополняется до кратного 64 байтам (4 байта длины + текст + случайный хвост),
поэтому длина сообщения не видна.

Формат сообщения (blob v5):
    0x05 | flags(1) | [eph_pub(32)+kem_ct(1088) если flags&1] | dh_pub(32) | PN(4) | N(4) | nonce(12) | ct+tag
AAD аутентифицирует всё от версии до N включительно.
"""

import hashlib
import hmac
import os
import struct

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.serialization import (
    Encoding, NoEncryption, PrivateFormat, PublicFormat,
)

from kyber_py.ml_kem import ML_KEM_768

VERSION = 0x05
FLAG_HANDSHAKE = 0x01
X_PUB = 32
KEM_CT = 1088
FP_LEN = 8               # отпечаток инициатора в handshake — чтобы получатель понял, от кого сессия
NONCE = 12
MAX_SKIP = 1000          # предел числа пропущенных ключей (защита от DoS)
PAD_BLOCK = 64           # длина текста скрыта дополнением до кратного 64 байтам
PQXDH_INFO = b"runa-pqxdh-v1"
RK_INFO = b"runa-ratchet-rk-v1"


class RatchetError(Exception):
    pass


# ---------- низкоуровневые примитивы ----------

def _gen_dh():
    return X25519PrivateKey.generate()

def _dh_pub(priv):
    return priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)

def _dh_priv_bytes(priv):
    return priv.private_bytes(Encoding.Raw, PrivateFormat.Raw, NoEncryption())

def _dh(priv, pub_bytes):
    return priv.exchange(X25519PublicKey.from_public_bytes(pub_bytes))

def _pad(data: bytes) -> bytes:
    body = struct.pack(">I", len(data)) + data
    return body + os.urandom((-len(body)) % PAD_BLOCK)

def _unpad(block: bytes) -> bytes:
    if len(block) < 4:
        raise RatchetError("повреждённые данные")
    (n,) = struct.unpack(">I", block[:4])
    if n > len(block) - 4:
        raise RatchetError("повреждённые данные")
    return block[4:4 + n]

def _kdf_rk(rk, dh_out):
    """Корневой KDF: (rk, dh_out) -> (новый rk, chain key)."""
    out = HKDF(algorithm=hashes.SHA256(), length=64, salt=rk, info=RK_INFO).derive(dh_out)
    return out[:32], out[32:]

def _kdf_ck(ck):
    """Цепочечный KDF: ck -> (message key, новый ck)."""
    mk = hmac.new(ck, b"\x01", hashlib.sha256).digest()
    ck2 = hmac.new(ck, b"\x02", hashlib.sha256).digest()
    return mk, ck2


# ---------- PQXDH: общий корневой ключ ----------

def pqxdh_initiator(rcpt_x_pub: bytes, rcpt_kem_ek: bytes):
    """Инициатор -> (SK, handshake=eph_pub||kem_ct)."""
    eph = _gen_dh()
    eph_pub = _dh_pub(eph)
    ss_pq, kem_ct = ML_KEM_768.encaps(rcpt_kem_ek)
    dh = _dh(eph, rcpt_x_pub)
    sk = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=PQXDH_INFO).derive(ss_pq + dh)
    return sk, eph_pub + kem_ct

def pqxdh_responder(x_priv, kem_dk: bytes, handshake: bytes):
    """Получатель по handshake восстанавливает тот же SK."""
    if len(handshake) != X_PUB + KEM_CT:
        raise RatchetError("плохой handshake")
    eph_pub, kem_ct = handshake[:X_PUB], handshake[X_PUB:]
    ss_pq = ML_KEM_768.decaps(kem_dk, kem_ct)
    dh = _dh(x_priv, eph_pub)
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=PQXDH_INFO).derive(ss_pq + dh)


# ---------- состояние ратчета ----------

class Session:
    """Ратчет-сессия одного собеседника. Инициатор начинает разговор первым."""

    def __init__(self):
        self.DHs = None          # своя ratchet-пара (X25519PrivateKey)
        self.DHr = None          # их ratchet-pub (bytes|None)
        self.RK = None           # root key
        self.CKs = None          # sending chain key
        self.CKr = None          # receiving chain key
        self.Ns = 0
        self.Nr = 0
        self.PN = 0
        self.MKSKIPPED = {}      # (dhr_pub, n) -> mk
        self.peer_fp = None      # отпечаток собеседника из handshake (кто инициировал сессию)
        # служебное для setup/handshake
        self._role = None
        self._handshake = None       # инициатор: что слать в первом сообщении
        self._sender_fp = b"\x00" * FP_LEN   # инициатор: свой отпечаток в handshake
        self._send_handshake = False
        self._resp_x_priv = None     # получатель: свои постоянные ключи для PQXDH
        self._resp_kem_dk = None
        self._pending_ratchet_priv = None  # получатель: identity-пара как стартовый DHs

    # ----- создание -----
    @classmethod
    def initiator(cls, rcpt_bundle: bytes, sender_fp: bytes = b""):
        """rcpt_bundle = x25519_pub(32) + ml_kem_ek(1184). Начинает разговор.
        sender_fp — короткий отпечаток своего бандла (кладётся в handshake, чтобы получатель
        привязал сессию к нужному контакту); аутентифицируется в AAD."""
        x_pub = rcpt_bundle[:X_PUB]
        kem_ek = rcpt_bundle[X_PUB:]
        sk, handshake = pqxdh_initiator(x_pub, kem_ek)
        s = cls()
        s._role = "A"
        s._handshake = handshake
        s._sender_fp = (sender_fp or b"")[:FP_LEN].ljust(FP_LEN, b"\x00")
        s._send_handshake = True
        # RatchetInitAlice: их стартовый ratchet-pub = постоянный x_pub получателя
        s.DHs = _gen_dh()
        s.DHr = x_pub
        s.RK, s.CKs = _kdf_rk(sk, _dh(s.DHs, s.DHr))
        return s

    @classmethod
    def responder(cls, x_priv, kem_dk: bytes):
        """Получатель. Инициализируется лениво по первому входящему сообщению с handshake.
        x_priv — постоянный X25519PrivateKey (он же стартовый DHs), kem_dk — ML-KEM secret."""
        s = cls()
        s._role = "B"
        s._resp_x_priv = x_priv
        s._resp_kem_dk = kem_dk
        s._pending_ratchet_priv = x_priv   # RatchetInitBob: DHs = постоянная пара
        return s

    def _init_bob(self, sk):
        self.DHs = self._pending_ratchet_priv
        self.DHr = None
        self.RK = sk
        self.CKs = None
        self.CKr = None

    # ----- пропущенные ключи -----
    def _skip(self, until):
        if self.CKr is None:
            return
        if self.Nr + MAX_SKIP < until:
            raise RatchetError("слишком много пропущенных сообщений")
        while self.Nr < until:
            mk, self.CKr = _kdf_ck(self.CKr)
            self.MKSKIPPED[(self.DHr, self.Nr)] = mk
            self.Nr += 1

    def _dh_ratchet(self, header_dh):
        self.PN = self.Ns
        self.Ns = 0
        self.Nr = 0
        self.DHr = header_dh
        self.RK, self.CKr = _kdf_rk(self.RK, _dh(self.DHs, self.DHr))
        self.DHs = _gen_dh()
        self.RK, self.CKs = _kdf_rk(self.RK, _dh(self.DHs, self.DHr))
        if self._role == "A":
            self._send_handshake = False   # Боря ответил — handshake больше не нужен

    # ----- шифрование -----
    def encrypt(self, plaintext: str) -> bytes:
        if self.CKs is None:
            raise RatchetError("сессия не готова к отправке")
        self.CKs, extra = _kdf_ck_swap(self.CKs)   # mk, new ck
        mk = extra
        flags = FLAG_HANDSHAKE if self._send_handshake else 0
        head = bytes([VERSION, flags])
        if flags & FLAG_HANDSHAKE:
            head += self._sender_fp + self._handshake
        head += _dh_pub(self.DHs) + struct.pack(">II", self.PN, self.Ns)
        self.Ns += 1
        nonce = os.urandom(NONCE)
        ct = ChaCha20Poly1305(mk).encrypt(nonce, _pad(plaintext.encode("utf-8")), head)
        return head + nonce + ct

    # ----- снимок состояния (для атомарной расшифровки) -----
    def _snapshot(self):
        return (self.DHs, self.DHr, self.RK, self.CKs, self.CKr,
                self.Ns, self.Nr, self.PN, dict(self.MKSKIPPED), self._send_handshake)

    def _restore(self, s):
        (self.DHs, self.DHr, self.RK, self.CKs, self.CKr,
         self.Ns, self.Nr, self.PN, self.MKSKIPPED, self._send_handshake) = s

    # ----- расшифровка (атомарная: при ошибке состояние не меняется) -----
    def decrypt(self, blob: bytes) -> str:
        if len(blob) < 2 or blob[0] != VERSION:
            raise RatchetError("не тот формат")
        flags = blob[1]
        o = 2
        handshake = None
        hs_fp = None
        if flags & FLAG_HANDSHAKE:
            hs_fp = blob[o:o + FP_LEN]; o += FP_LEN
            handshake = blob[o:o + X_PUB + KEM_CT]; o += X_PUB + KEM_CT
        header_dh = blob[o:o + X_PUB]; o += X_PUB
        pn, n = struct.unpack(">II", blob[o:o + 8]); o += 8
        nonce = blob[o:o + NONCE]; o += NONCE
        ct = blob[o:]
        aad = blob[:o - NONCE]

        snap = self._snapshot()
        try:
            # ленивый init получателя
            if self.RK is None and self._role == "B":
                if handshake is None:
                    raise RatchetError("нет handshake для инициализации")
                sk = pqxdh_responder(self._resp_x_priv, self._resp_kem_dk, handshake)
                self._init_bob(sk)

            # 1) уже пропущенный ключ?
            skey = (header_dh, n)
            if skey in self.MKSKIPPED:
                pt = _aead_open(self.MKSKIPPED[skey], nonce, ct, aad)
                del self.MKSKIPPED[skey]
                return pt

            # 2) новый DH-ратчет?
            if header_dh != self.DHr:
                self._skip(pn)
                self._dh_ratchet(header_dh)

            # 3) добираем пропущенные в текущей цепочке
            self._skip(n)

            # 4) наш ключ
            new_ck, mk = _kdf_ck_swap(self.CKr)
            pt = _aead_open(mk, nonce, ct, aad)   # проверяем ДО фиксации продвижения
            self.CKr = new_ck
            self.Nr += 1
            if hs_fp is not None:
                self.peer_fp = hs_fp
            return pt
        except Exception:
            self._restore(snap)     # откат: битое сообщение не портит сессию
            raise

    # ----- сериализация состояния (для хранения на устройстве) -----
    def to_dict(self):
        def hx(b): return b.hex() if b else None
        return {
            "role": self._role,
            "DHs": hx(_dh_priv_bytes(self.DHs)) if self.DHs else None,
            "DHr": hx(self.DHr), "RK": hx(self.RK),
            "CKs": hx(self.CKs), "CKr": hx(self.CKr),
            "Ns": self.Ns, "Nr": self.Nr, "PN": self.PN,
            "skipped": [[dh.hex(), n, mk.hex()] for (dh, n), mk in self.MKSKIPPED.items()],
            "send_handshake": self._send_handshake,
            "handshake": hx(self._handshake),
            "sender_fp": hx(self._sender_fp),
            "peer_fp": hx(self.peer_fp),
            "resp_x": hx(_dh_priv_bytes(self._resp_x_priv)) if self._resp_x_priv else None,
            "resp_kem": hx(self._resp_kem_dk),
        }

    @classmethod
    def from_dict(cls, d):
        s = cls()
        ub = bytes.fromhex
        s._role = d["role"]
        s.DHs = X25519PrivateKey.from_private_bytes(ub(d["DHs"])) if d["DHs"] else None
        s.DHr = ub(d["DHr"]) if d["DHr"] else None
        s.RK = ub(d["RK"]) if d["RK"] else None
        s.CKs = ub(d["CKs"]) if d["CKs"] else None
        s.CKr = ub(d["CKr"]) if d["CKr"] else None
        s.Ns, s.Nr, s.PN = d["Ns"], d["Nr"], d["PN"]
        s.MKSKIPPED = {(ub(dh), n): ub(mk) for dh, n, mk in d["skipped"]}
        s._send_handshake = d["send_handshake"]
        s._handshake = ub(d["handshake"]) if d["handshake"] else None
        s._sender_fp = ub(d["sender_fp"]) if d.get("sender_fp") else b"\x00" * FP_LEN
        s.peer_fp = ub(d["peer_fp"]) if d.get("peer_fp") else None
        s._resp_x_priv = X25519PrivateKey.from_private_bytes(ub(d["resp_x"])) if d["resp_x"] else None
        s._resp_kem_dk = ub(d["resp_kem"]) if d["resp_kem"] else None
        s._pending_ratchet_priv = s._resp_x_priv
        return s


def _kdf_ck_swap(ck):
    """Возвращает (новый ck, mk) — удобный порядок для encrypt."""
    mk, ck2 = _kdf_ck(ck)
    return ck2, mk

def _aead_open(mk, nonce, ct, aad):
    try:
        block = ChaCha20Poly1305(mk).decrypt(nonce, ct, aad)
    except Exception as exc:
        raise RatchetError("не тот ключ или данные изменены") from exc
    try:
        return _unpad(block).decode("utf-8")
    except RatchetError:
        raise
    except Exception as exc:
        raise RatchetError("повреждённые данные") from exc
