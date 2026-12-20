"""
√n-оптимизация односерверного PIR (приём Кушилевица–Островского).

Проблема плоского PIR: запрос = n шифртекстов. При большой базе это дорого.

Идея: разложить базу в МАТРИЦУ √n × √n. Запись i живёт в клетке
(строка r = i // C, столбец c = i % C).

Шаг:
  1. Клиент шлёт запрос только по СТОЛБЦУ: C шифртекстов, E(1) на нужном
     столбце c, E(0) на прочих. Это √n, а не n.
  2. Сервер для КАЖДОЙ строки k гомоморфно «вытягивает» элемент столбца c:
         a_k = prod_m  query[m] ^ M[k][m]  =  E(M[k][c]).
     Получается R шифртекстов — по одному на строку (весь столбец c).
  3. Сервер возвращает все R штук. Клиент расшифровывает строку r → запись i.

Приватность: столбец c скрыт шифрованием (сервер не видит c); строку r клиент
выбирает сам из присланного столбца (сервер не видит r). → индекс i не утекает.

Трафик: √n вверх + √n вниз  вместо  n вверх + 1 вниз.
"""
import math
import secrets
from paillier_pir import Paillier


class MatrixServer:
    def __init__(self, db: list[int], R: int, C: int, pk: Paillier):
        # раскладываем плоскую базу в матрицу R×C (хвост добиваем нулями)
        self.R, self.C, self.pk = R, C, pk
        self.M = [[db[k * C + m] if k * C + m < len(db) else 0 for m in range(C)] for k in range(R)]

    def answer(self, col_query: list[int]) -> list[int]:
        """col_query: C шифртекстов (E(1) на искомом столбце). Возвращает R шифртекстов = весь столбец."""
        out = []
        for k in range(self.R):
            acc = self.pk.encrypt(0)
            for cj, val in zip(col_query, self.M[k]):
                acc = self.pk.add(acc, self.pk.mul_const(cj, val))
            out.append(acc)                      # = E(M[k][c])
        return out


def fetch(server: MatrixServer, pk: Paillier, R: int, C: int, i: int) -> int:
    r, c = i // C, i % C
    col_query = [pk.encrypt(1 if m == c else 0) for m in range(C)]   # √n вверх
    column = server.answer(col_query)                               # √n вниз
    return pk.decrypt(column[r])                                    # берём свою строку


if __name__ == "__main__":
    print("Генерирую ключ Пайе…")
    pk = Paillier(bits=512)

    n = 64
    C = int(math.isqrt(n)); R = (n + C - 1) // C          # R×C ≥ n
    db = [secrets.randbelow(10**6) for _ in range(n)]
    server = MatrixServer(db, R, C, pk)
    print(f"База из {n} записей, разложена в матрицу {R}×{C}.\n")

    ok = all(fetch(server, pk, R, C, i) == db[i] for i in range(n))
    # покажем несколько
    for i in (0, 7, 30, 63):
        got = fetch(server, pk, R, C, i)
        print(f"  индекс {i:>2}: {got:>7}  {'✓' if got == db[i] else '✗'}")

    ctext_digits = len(str(pk.n2))                         # длина одного шифртекста в цифрах
    flat = n + 1                                           # шифртекстов в плоском PIR
    sqrt = C + R                                           # шифртекстов в √n-версии
    print(f"\nТрафик (в шифртекстах, n={n}):")
    print(f"  плоский PIR : {flat:>4}  (n вверх + 1 вниз)")
    print(f"  √n-версия   : {sqrt:>4}  ({C} вверх + {R} вниз)")
    print(f"  выигрыш     : в {flat / sqrt:.1f} раза меньше")
    print(f"\nПри n=1 000 000: плоский ~1 000 001 шт, √n ~2000 шт — в 500 раз меньше.")
    print("\nИтог:", "ВСЁ ВЕРНО ✓" if ok else "есть ошибки")
