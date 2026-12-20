"""
Многосерверный XOR-PIR (информационно-теоретический, 2 сервера).

Идея: клиент забирает запись #i из базы так, что НИ ОДИН сервер
не узнаёт, какую именно запись он взял. Защита — не вычислительная
(не «долго ломать»), а абсолютная: каждый сервер видит просто
случайный набор бит. Единственное условие — серверы не сговариваются.
"""
import secrets

L = 16  # длина записи в байтах (для демо)

def xor_bytes(a: bytes, b: bytes) -> bytes:
    return bytes(x ^ y for x, y in zip(a, b))

class Server:
    """Оба сервера держат одинаковую копию базы."""
    def __init__(self, db: list[bytes]):
        self.db = db
    def answer(self, query_bits: list[int]) -> bytes:
        """XOR всех записей, где бит запроса = 1. Возвращает L байт."""
        acc = bytes(L)
        for j, bit in enumerate(query_bits):
            if bit:
                acc = xor_bytes(acc, self.db[j])
        return acc

def client_query(n: int, i: int):
    """Строим два запроса на запись #i. q2 отличается от q1 ровно в позиции i."""
    q1 = [secrets.randbelow(2) for _ in range(n)]   # полностью случайный
    q2 = q1.copy()
    q2[i] ^= 1                                       # переворачиваем бит i
    return q1, q2

def pir_fetch(s1: Server, s2: Server, n: int, i: int) -> bytes:
    q1, q2 = client_query(n, i)
    a1 = s1.answer(q1)        # сервер 1 видит случайный q1
    a2 = s2.answer(q2)        # сервер 2 видит случайный q2
    return xor_bytes(a1, a2)  # ответы XOR-ятся → ровно запись #i

# ---------- демонстрация ----------
if __name__ == "__main__":
    n = 8
    db = [secrets.token_bytes(L) for _ in range(n)]
    s1, s2 = Server(db), Server(db)

    print("База из", n, "записей. Проверяем, что PIR достаёт каждую верно:\n")
    ok = True
    for i in range(n):
        got = pir_fetch(s1, s2, n, i)
        match = (got == db[i])
        ok &= match
        print(f"  запись #{i}: {'✓ совпала' if match else '✗ ОШИБКА'}")

    print("\nЧто увидел бы каждый сервер (пример запроса на запись #3):")
    q1, q2 = client_query(n, 3)
    print("  сервер 1 получил:", q1)
    print("  сервер 2 получил:", q2)
    print("  → оба набора статистически случайны; по отдельности из них")
    print("    невозможно понять, что клиента интересовала именно запись #3.")
    print("\nИтог:", "ВСЁ ВЕРНО ✓" if ok else "есть ошибки")
