"""Хранилище ключей, контактов и приглашений StegoBot (прототип — на диске рядом с ботом).

ВАЖНО про безопасность: приватные ключи лежат в data/keystore.json на машине с ботом.
Это осознанное упрощение прототипа; «ключ только на устройстве» будет в mini-app.
Папка data/ в .gitignore.

Идентичность теперь двойная: X25519 (классика) + ML-KEM-768 (пост-квант). Публичная часть
отдаётся контактам как «бандл» = X25519_pub(32) + ML-KEM_ek(1184).
"""

import json
import os
import secrets
import threading
from dataclasses import dataclass
from pathlib import Path

import keys
import crypto_pqhybrid as pq
import envelope

DATA_DIR = Path(__file__).with_name("data")
DATA_DIR.mkdir(exist_ok=True)
KEYSTORE = DATA_DIR / "keystore.json"
CONTACTS = DATA_DIR / "contacts.json"
INVITES = DATA_DIR / "invites.json"

_lock = threading.Lock()


def _load(path: Path) -> dict:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def _save(path: Path, obj: dict) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


# ---------- личная идентичность ----------

@dataclass
class Identity:
    x_priv: object          # X25519PrivateKey
    x_pub: bytes            # 32
    kem_ek: bytes           # 1184 (публичный)
    kem_dk: bytes           # 2400 (секретный)

    @property
    def bundle(self) -> bytes:
        return envelope.make_bundle(self.x_pub, self.kem_ek)


def get_identity(user_id: int) -> Identity:
    """Возвращает двойную идентичность пользователя, создавая/мигрируя при необходимости."""
    with _lock:
        ks = _load(KEYSTORE)
        key = str(user_id)
        entry = ks.get(key)

        if entry is None:
            # новый пользователь — создаём обе пары
            x_priv = keys.generate_identity()
            ek, dk = pq.generate_kem()
            ks[key] = {"x": keys.private_bytes(x_priv).hex(), "kem_ek": ek.hex(), "kem_dk": dk.hex()}
            _save(KEYSTORE, ks)
        elif isinstance(entry, str):
            # миграция старого формата (только X25519) → добавляем ML-KEM
            x_priv = keys.load_private(bytes.fromhex(entry))
            ek, dk = pq.generate_kem()
            ks[key] = {"x": entry, "kem_ek": ek.hex(), "kem_dk": dk.hex()}
            _save(KEYSTORE, ks)
        else:
            x_priv = keys.load_private(bytes.fromhex(entry["x"]))
            ek = bytes.fromhex(entry["kem_ek"])
            dk = bytes.fromhex(entry["kem_dk"])

        return Identity(x_priv=x_priv, x_pub=keys.public_bytes(x_priv), kem_ek=ek, kem_dk=dk)


# ---------- контакты (хранят бандл публичных ключей) ----------

def add_contact(user_id: int, name: str, bundle: bytes) -> None:
    with _lock:
        contacts = _load(CONTACTS)
        user = contacts.setdefault(str(user_id), {})
        user[name] = {"bundle": bundle.hex(), "verified": False}
        _save(CONTACTS, contacts)


def set_verified(user_id: int, name: str, value: bool = True) -> None:
    with _lock:
        contacts = _load(CONTACTS)
        user = contacts.get(str(user_id), {})
        if name in user:
            user[name]["verified"] = value
            _save(CONTACTS, contacts)


def remove_contact(user_id: int, name: str) -> None:
    with _lock:
        contacts = _load(CONTACTS)
        user = contacts.get(str(user_id), {})
        if name in user:
            del user[name]
            _save(CONTACTS, contacts)


def _entry_bundle(v: dict) -> bytes:
    # поддержка и нового ("bundle"), и старого ("pub") формата контактов
    return bytes.fromhex(v["bundle"] if "bundle" in v else v["pub"])


def list_contacts(user_id: int):
    """Список (имя, bundle, verified) в стабильном порядке."""
    user = _load(CONTACTS).get(str(user_id), {})
    return [(name, _entry_bundle(v), v["verified"]) for name, v in user.items()]


def get_contact_bundle(user_id: int, name: str):
    v = _load(CONTACTS).get(str(user_id), {}).get(name)
    return _entry_bundle(v) if v else None


# ---------- одноразовые ссылки-приглашения ----------
# token (короткий) -> bundle приглашающего. Решает лимит deep-link Telegram (64 символа):
# полный бандл 1216 байт в ссылку не влезает, поэтому в ссылке только короткий токен.

def wipe_user(user_id: int) -> dict:
    """Экстренный сброс: стирает ключи и контакты пользователя и гасит ВСЕ пригласительные ссылки.
    После этого прежние картинки нельзя расшифровать ничем (ключи уничтожены). Возвращает, что удалено."""
    with _lock:
        key = str(user_id)
        ks = _load(KEYSTORE); had_keys = key in ks; ks.pop(key, None); _save(KEYSTORE, ks)
        cs = _load(CONTACTS); n_contacts = len(cs.get(key, {})); cs.pop(key, None); _save(CONTACTS, cs)
        inv = _load(INVITES); n_inv = len(inv); _save(INVITES, {})
    return {"keys": had_keys, "contacts": n_contacts, "invites": n_inv}


def create_invite(bundle: bytes) -> str:
    token = secrets.token_urlsafe(9)   # ~12 символов, влезает в start-параметр
    with _lock:
        inv = _load(INVITES)
        inv[token] = bundle.hex()
        _save(INVITES, inv)
    return token


def resolve_invite(token: str, consume: bool = True):
    """Возвращает bundle по токену. По умолчанию одноразово (удаляет после использования)."""
    with _lock:
        inv = _load(INVITES)
        hexb = inv.get(token)
        if hexb is None:
            return None
        if consume:
            del inv[token]
            _save(INVITES, inv)
        return bytes.fromhex(hexb)
