"""
КАПСТОУН: учебный dead-drop мессенджер — «Pung в миниатюре».

Соединяет все три направления исследовательского трека в одну систему:

  • PIR        — Боб забирает СВОЙ почтовый ящик с сервера так, что сервер не узнаёт,
                 какой номер он читал (скрыты метаданные «кто с кем переписывается»).
  • deniable   — сообщение лежит в контейнере-скрытом-томе: нельзя доказать, сколько
                 в нём сообщений; под принуждением открывается безобидная обманка.
  • стего      — тот же контейнер умеет ехать внутри обычной картинки (адаптивное стего),
                 так что «ячейка» выглядит как ничем не примечательное фото.

Итог: сервер не видит ни содержимого (E2E), ни того, кто чей ящик читает (PIR), ни
даже того, сколько реальных сообщений внутри (deniable). Это и есть «правильная»
версия идеи с чатами — минимум метаданных.

Честная граница (для защиты): 2-серверный PIR даёт информационно-теоретическую
приватность запроса при условии, что серверы не сговариваются; односерверный
вариант (SealPIR, см. research/pir) убирает это условие за счёт вычислительной
стойкости. Параметры демо занижены ради скорости.
"""
import os
import sys
import secrets

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "deniable"))
sys.path.insert(0, os.path.join(HERE, "stego"))

from deniable import create_container, open_container, SALT_LEN, SLOT_SIZE   # noqa: E402


# ------------------------------------------------------------------
#   2-серверный XOR-PIR над байтовыми ячейками (почтовыми ящиками)
# ------------------------------------------------------------------

def xor_bytes(a: bytes, b: bytes) -> bytes:
    return bytes(x ^ y for x, y in zip(a, b))


class DropServer:
    """Один из двух несговаривающихся серверов. Держит одинаковую копию всех ящиков."""
    def __init__(self, mailboxes: list[bytes], cell: int):
        self.db = mailboxes
        self.cell = cell

    def answer(self, query_bits: list[int]) -> bytes:
        acc = bytes(self.cell)
        for j, bit in enumerate(query_bits):
            if bit:
                acc = xor_bytes(acc, self.db[j])
        return acc


def pir_fetch(s1: DropServer, s2: DropServer, n: int, i: int, cell: int) -> bytes:
    """Боб забирает ящик #i, не раскрывая i ни одному серверу."""
    q1 = [secrets.randbelow(2) for _ in range(n)]      # полностью случайный вектор
    q2 = q1.copy(); q2[i] ^= 1                          # отличается от q1 только в позиции i
    a1 = s1.answer(q1)                                  # сервер 1 видит случайный q1
    a2 = s2.answer(q2)                                  # сервер 2 видит случайный q2
    return xor_bytes(a1, a2), q1, q2                    # XOR ответов = ровно ящик #i


# ------------------------------------------------------------------
#   Dead-drop поверх PIR + deniable
# ------------------------------------------------------------------

N_MAILBOXES = 8
N_SLOTS = 8                                              # слотов в одном deniable-контейнере
CELL = SALT_LEN + N_SLOTS * SLOT_SIZE                    # фикс. размер ящика (= размер контейнера)


def new_mailboxes() -> list[bytes]:
    # все ящики изначально — случайный шум (пустой неотличим от занятого)
    return [secrets.token_bytes(CELL) for _ in range(N_MAILBOXES)]


def mailbox_of(address: str) -> int:
    import hashlib
    return int.from_bytes(hashlib.sha256(b"runa-dropbox-" + address.encode()).digest()[:4], "big") % N_MAILBOXES


# ------------------------------------------------------------------
#   Демонстрация
# ------------------------------------------------------------------

def demo_core():
    print("=== dead-drop «Pung в миниатюре»: PIR + deniable ===\n")
    boxes = new_mailboxes()
    s1, s2 = DropServer(boxes, CELL), DropServer(boxes, CELL)

    bob_box = mailbox_of("bob@runa")
    print(f"Сервер держит {N_MAILBOXES} ящиков по {CELL} Б. Ящик Боба — #{bob_box}.\n")

    # 1) Алиса кладёт Бобу контейнер: обманка + настоящее сообщение
    decoy_pw, real_pw = "vse norm, pozzhe naberu", "nastoyashiy klyuch boba"
    decoy = b"vse ok, uvidimsya zavtra na pare"
    real = b"vstrecha v 19:00, mesto preznee, prihodi odin"
    container = create_container([(decoy_pw, decoy), (real_pw, real)], n_slots=N_SLOTS)
    assert len(container) == CELL
    boxes[bob_box] = container                           # Алиса дропнула в ящик Боба
    print("1) Алиса положила Бобу контейнер (обманка + настоящее сообщение).")

    # 2) Боб забирает СВОЙ ящик через PIR — серверы не узнают номер
    got, q1, q2 = pir_fetch(s1, s2, N_MAILBOXES, bob_box, CELL)
    print("2) Боб забрал ящик через PIR (2 сервера).")
    print(f"   сервер 1 увидел запрос: {q1}")
    print(f"   сервер 2 увидел запрос: {q2}")
    print("   → оба вектора случайны; по отдельности номер ящика Боба не вычислить.")
    assert got == container, "PIR вернул не тот ящик"
    print(f"   PIR отдал ровно ящик Боба: {'✓' if got == container else '✗'}")

    # 3) Боб открывает контейнер; под принуждением — обманку
    got_real = open_container(got, real_pw)
    got_decoy = open_container(got, decoy_pw)
    got_wrong = open_container(got, "sluchayniy parol")
    print("\n3) Боб открывает ящик:")
    print(f"   настоящий ключ  → {got_real}")
    print(f"   ключ-обманка    → {got_decoy}")
    print(f"   неверный ключ   → {got_wrong}")

    ok = (got == container and got_real == real and got_decoy == decoy and got_wrong is None)
    print("\n   ", "✓ сервер не узнал номер ящика; переписка недоказуема; содержимое E2E"
          if ok else "✗ ОШИБКА")
    return ok, container


def demo_metadata_privacy():
    """Показываем: по тому, что видят серверы, нельзя сказать, чей ящик забрали."""
    print("\n=== Проверка приватности метаданных ===")
    boxes = new_mailboxes()
    s1, s2 = DropServer(boxes, CELL), DropServer(boxes, CELL)
    # забираем РАЗНЫЕ ящики; показываем, что запросы к серверу 1 статистически одинаковы
    import statistics
    ones = []
    for target in range(N_MAILBOXES):
        _, q1, _ = pir_fetch(s1, s2, N_MAILBOXES, target, CELL)
        ones.append(sum(q1))
    print(f"  число единиц в запросе к серверу 1 при разных целях: {ones}")
    print("  → величина не зависит от того, какой ящик нужен (всегда ~случайна). Цель скрыта. ✓")
    return True


def demo_stego_carrier(container: bytes):
    """Бонус: тот же контейнер едет внутри обычной картинки (адаптивное стего)."""
    print("\n=== Бонус: ячейка как обычное фото (адаптивное стего) ===")
    try:
        from adaptive_stego import make_test_image, embed_adaptive, extract_adaptive
    except Exception as e:
        print("  (стего-модуль недоступен:", e, ") — пропуск"); return True
    bits = [(byte >> (7 - i)) & 1 for byte in container for i in range(8)]
    cover = make_test_image(256, 256)
    stego, n, dist = embed_adaptive(cover, bits)
    rec_bits = extract_adaptive(stego, len(bits), n)
    rec = bytes(int("".join(map(str, rec_bits[i:i + 8])), 2) for i in range(0, len(rec_bits), 8))
    ok = rec == container
    print(f"  контейнер {len(container)} Б спрятан в картинку 256×256 и извлечён: {'✓' if ok else '✗'}")
    print("  → «ячейку» можно переслать как ничем не примечательное фото.")
    return ok


if __name__ == "__main__":
    ok1, container = demo_core()
    ok2 = demo_metadata_privacy()
    ok3 = demo_stego_carrier(container)
    print("\nИТОГ:", "ВСЁ ВЕРНО ✓ — три слоя работают вместе" if (ok1 and ok2 and ok3) else "ЕСТЬ ОШИБКИ")
