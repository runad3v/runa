"""
Групповое шифрование runa — полносвязный меш попарных пост-квантовых рэтчетов.

Зачем так, а не «один групповой ключ»: максимум безопасности при НУЛЕ нового
криптографического риска. Каждая ПАРА участников держит независимый Double Ratchet
(тот же оттестированный ratchet.py). Сообщение в группу шифруется отдельно под каждого
получателя его парной сессией.

Свойства (наследуются от попарного рэтчета, доказаны в test_ratchet):
  • пост-квант X25519 + ML-KEM-768 в корне каждой пары;
  • forward + future secrecy на каждое сообщение;
  • компрометация одной пары не раскрывает другие пары;
  • доставка вне порядка и отклонение подмены — как в 1:1.

Цена: O(n) шифрований на сообщение и n−1 каналов у каждого — нормально для небольших
эфемерных групп (3–6). Для больших групп индустрия берёт MLS/Sender Keys; здесь
осознанно выбран меш ради максимальной стойкости без новых примитивов.

Транспорт (кто кому физически шлёт) — отдельно: в mini-app это WebRTC-меш/звезда.
Здесь — чистый криптографический слой + сетевой симулятор для тестов.
"""
import hashlib
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "runa", "stegobot"))   # ratchet.py самодостаточен

from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey  # noqa: E402
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat  # noqa: E402
from kyber_py.ml_kem import ML_KEM_768  # noqa: E402
import ratchet  # noqa: E402

CTRL_HELLO = "\x00runa-grp-hello"      # служебное первое сообщение (bootstrap пары)


def _fp(bundle: bytes) -> bytes:
    return hashlib.sha256(b"StegoBot-fp-v1" + bundle).digest()[:8]


class Member:
    """Участник группы: эфемерная личность + по рэтчет-сессии на каждого собеседника."""

    def __init__(self, name: str):
        self.name = name
        self.x_priv = X25519PrivateKey.generate()
        self.x_pub = self.x_priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
        self.kem_ek, self.kem_dk = ML_KEM_768.keygen()
        self.bundle = self.x_pub + self.kem_ek
        self.sessions = {}      # peer_bundle(bytes) -> ratchet.Session
        self._init_role = {}    # peer_bundle -> True если я инициатор пары

    # --- установка пары ---
    def add_peer(self, peer_bundle: bytes):
        if peer_bundle in self.sessions:
            return
        if self.bundle < peer_bundle:          # детерминированно: меньший бандл — инициатор
            self.sessions[peer_bundle] = ratchet.Session.initiator(peer_bundle, _fp(self.bundle))
            self._init_role[peer_bundle] = True
        else:
            self.sessions[peer_bundle] = ratchet.Session.responder(self.x_priv, self.kem_dk)
            self._init_role[peer_bundle] = False

    # --- bootstrap: инициатор каждой пары шлёт служебное сообщение, чтобы открыть оба направления ---
    def bootstrap(self):
        out = []
        for pb, sess in self.sessions.items():
            if self._init_role.get(pb):
                out.append((self.bundle, pb, sess.encrypt(CTRL_HELLO)))
        return out

    # --- отправка в группу: отдельный blob под каждого получателя ---
    def send(self, text: str):
        out = []
        for pb, sess in self.sessions.items():
            if sess.CKs is None:               # пара ещё не готова к отправке (ждём bootstrap)
                continue
            out.append((self.bundle, pb, sess.encrypt(text)))
        return out

    # --- приём ---
    def receive(self, from_bundle: bytes, blob: bytes):
        sess = self.sessions.get(from_bundle)
        if sess is None:
            raise KeyError("нет сессии с этим отправителем")
        text = sess.decrypt(blob)              # бросит RatchetError на подмену/не нам
        return None if text == CTRL_HELLO else text


# ------------------------------------------------------------------
#   Сетевой симулятор для тестов (в mini-app его роль играет WebRTC-меш)
# ------------------------------------------------------------------

class GroupNet:
    def __init__(self, members):
        self.by_bundle = {m.bundle: m for m in members}

    def form(self):
        ms = list(self.by_bundle.values())
        for a in ms:
            for b in ms:
                if a is not b:
                    a.add_peer(b.bundle)
        # bootstrap всех пар
        for m in ms:
            for frm, to, blob in m.bootstrap():
                self.by_bundle[to].receive(frm, blob)

    def deliver(self, packets):
        """packets = [(from_bundle, to_bundle, blob)] → доставляет, возвращает {to_name: text}."""
        got = {}
        for frm, to, blob in packets:
            t = self.by_bundle[to].receive(frm, blob)
            if t is not None:
                got[self.by_bundle[to].name] = t
        return got


# ------------------------------------------------------------------
#   ТЕСТЫ
# ------------------------------------------------------------------

if __name__ == "__main__":
    import ratchet as _r

    print("Группа из 3 участников (A, B, C), полносвязный меш попарных рэтчетов.\n")
    A, B, C = Member("A"), Member("B"), Member("C")
    net = GroupNet([A, B, C])
    net.form()
    print("1) Пары установлены и забутстраплены.")

    ok = True
    # каждый шлёт в группу — остальные получают
    for sender, text in [(A, "привет от A"), (B, "ответ от B"), (C, "и от C")]:
        got = net.deliver(sender.send(text))
        exp = {m.name: text for m in (A, B, C) if m is not sender}
        print(f"   {sender.name} → группа: {got}  {'✓' if got == exp else '✗ ОЖИД ' + str(exp)}")
        ok &= (got == exp)

    # доставка вне порядка (A→C две штуки, вторая раньше первой)
    print("\n2) Доставка вне порядка (A→C):")
    p1 = A.send("раз")  # сгенерим две подряд под C
    p2 = A.send("два")
    only_c = lambda ps: [(f, t, b) for (f, t, b) in ps if t == C.bundle]
    # отдать сначала «два», потом «раз»
    r2 = net.deliver(only_c(p2)); r1 = net.deliver(only_c(p1))
    oo = (r2.get("C") == "два" and r1.get("C") == "раз")
    print(f"   пришло 'два' затем 'раз': {'✓' if oo else '✗'}  ({r2}, {r1})"); ok &= oo

    # подмена отвергается и не ломает сессию
    print("\n3) Подмена отвергается:")
    pkt = B.send("важное")
    fb, tb, blob = [(f, t, b) for (f, t, b) in pkt if t == A.bundle][0]
    bad = bytearray(blob); bad[-1] ^= 1
    rejected = False
    try: A.receive(fb, bytes(bad))
    except _r.RatchetError: rejected = True
    # после отказа настоящая доставка всё ещё работает
    still = net.deliver([(fb, tb, blob)])
    tamper_ok = rejected and still.get("A") == "важное"
    print(f"   битое отклонено и сессия цела: {'✓' if tamper_ok else '✗'}"); ok &= tamper_ok

    # присоединение нового участника D
    print("\n4) Присоединяется D:")
    D = Member("D")
    net.by_bundle[D.bundle] = D
    for m in (A, B, C):
        D.add_peer(m.bundle); m.add_peer(D.bundle)
    for frm, to, blob in D.bootstrap():            # D инициатор там, где его бандл меньше
        net.by_bundle[to].receive(frm, blob)
    for m in (A, B, C):                            # и те, кто инициатор к D
        for frm, to, blob in m.bootstrap():
            if to == D.bundle:
                D.receive(frm, blob)
    gotD = net.deliver(D.send("всем привет, это D"))
    exp = {m.name: "всем привет, это D" for m in (A, B, C)}
    joined = (gotD == exp)
    print(f"   D → группа: {gotD}  {'✓' if joined else '✗ ОЖИД ' + str(exp)}"); ok &= joined
    gotA = net.deliver(A.send("привет, D теперь с нами"))
    exp = {m.name: "привет, D теперь с нами" for m in (B, C, D)}
    print(f"   A → группа (с D): {'✓' if gotA == exp else '✗ ' + str(gotA)}"); ok &= (gotA == exp)

    print("\nИтог:", "ВСЁ ВЕРНО ✓ — групповое шифрование работает" if ok else "ЕСТЬ ОШИБКИ")
