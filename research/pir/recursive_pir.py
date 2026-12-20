"""
Рекурсивный d-мерный PIR (обобщение √n-приёма Кушилевица–Островского).

√n-версия раскладывала базу в матрицу (2 измерения). Здесь — в d-мерный КУБ
со стороной m = n^(1/d). Запрос идёт по одному измерению за раз:

  • на каждое измерение клиент шлёт m зашифрованных бит (выбор координаты);
  • сервер гомоморфно «схлопывает» это измерение; результат — Пайе-шифртекст;
  • шифртекст не влезает в одно открытое число (он ~2× длиннее модуля),
    поэтому его режем на 2 лимба по основанию B=n и подаём в следующее измерение;
  • так d раз; на выходе — один вложенный d раз шифртекст.

Клиент «снимает» d слоёв шифрования (peel) и получает запись.

Трафик:
  • вверх (запрос)  = d · m  шифртекстов = d · n^(1/d) · (2k бит)
  • вниз  (ответ)   = 2^d    лимбов      = 2^d · (k бит)
Апло́уд падает экспоненциально по d, но даунло́уд растёт как 2^d (каждый слой
≈ удваивает длину шифртекста). → Есть ОПТИМАЛЬНОЕ d. Это и есть честный предел
схемы на Пайе — и ровно причина, почему дальше переходят на решётки (см. rlwe_pir.py).
"""
import math
import secrets
from paillier_pir import Paillier


def _split2(x: int, B: int) -> list[int]:
    """Шифртекст x ∈ [0, B²) → два лимба [x mod B, x // B] (little-endian по основанию B)."""
    return [x % B, x // B]


def encode_query_digit(pk: Paillier, m: int, digit: int) -> list[int]:
    return [pk.encrypt(1 if col == digit else 0) for col in range(m)]


class CubeServer:
    def __init__(self, db: list[int], m: int, d: int, pk: Paillier):
        self.m, self.d, self.pk = m, d, pk
        self.B = pk.n
        size = m ** d
        # кладём записи в куб (как плоский массив), хвост — нули
        self.cur0 = [[db[p]] if p < len(db) else [0] for p in range(size)]

    def answer(self, queries: list[list[int]]) -> list[int]:
        """queries[k] — m шифртекстов для k-го измерения. Возвращает вложенный шифртекст (список лимбов)."""
        pk, B, m = self.pk, self.B, self.m
        cur = self.cur0
        for k in range(self.d):
            q = queries[k]
            size = len(cur)
            rows = size // m
            Lin = len(cur[0])                         # длина лимб-вектора на входе
            nxt = []
            for r in range(rows):
                row = cur[r * m:(r + 1) * m]          # m элементов этого измерения
                out_item = []
                for t in range(Lin):                  # по каждой лимб-позиции
                    acc = 1
                    for col in range(m):
                        acc = acc * pow(q[col], row[col][t], pk.n2) % pk.n2
                    out_item += _split2(acc, B)        # шифртекст → 2 лимба
                nxt.append(out_item)                  # длина удвоилась
            cur = nxt
        return cur[0]                                 # size == 1


def make_queries(pk: Paillier, m: int, d: int, i: int) -> list[list[int]]:
    qs, rem = [], i
    for _ in range(d):
        digit = rem % m
        qs.append(encode_query_digit(pk, m, digit))
        rem //= m
    return qs


def peel(limbs: list[int], d: int, pk: Paillier) -> int:
    """Снимаем d слоёв Пайе: каждый раунд — пары лимбов (l0 + l1·B) → decrypt → внутренний лимб."""
    B = pk.n
    cur = limbs
    for _ in range(d):
        out = []
        for j in range(0, len(cur), 2):
            c = cur[j] + cur[j + 1] * B               # собираем шифртекст из 2 лимбов
            out.append(pk.decrypt(c))                  # снимаем один слой
        cur = out
    assert len(cur) == 1
    return cur[0]


def pir_fetch(server: CubeServer, pk: Paillier, m: int, d: int, i: int) -> int:
    qs = make_queries(pk, m, d, i)
    nested = server.answer(qs)
    return peel(nested, d, pk)


# ---------------- тесты корректности ----------------

def _test_all(n: int, d: int, pk: Paillier, sample: int = 8) -> bool:
    m = math.ceil(n ** (1.0 / d))
    db = [secrets.randbelow(10**6) for _ in range(n)]      # небольшие записи (меньше степени → быстрее)
    srv = CubeServer(db, m, d, pk)
    idxs = list(range(n)) if n <= sample else [secrets.randbelow(n) for _ in range(sample)]
    idxs = sorted(set(idxs + [0, n - 1]))
    for i in idxs:
        if pir_fetch(srv, pk, m, d, i) != db[i]:
            print(f"  ✗ n={n} d={d}: ошибка на i={i}")
            return False
    print(f"  ✓ n={n:>3}, d={d}, куб {m}^{d}: проверено {len(idxs)} индексов — верно")
    return True


def _traffic(n: int, d: int, kbits: int) -> tuple[int, int]:
    """Оценка байт: вверх = d·m·(2k), вниз = 2^d·k (m = ceil(n^(1/d)))."""
    m = math.ceil(n ** (1.0 / d))
    up = d * m * (2 * kbits) // 8
    down = (2 ** d) * kbits // 8
    return up, down


if __name__ == "__main__":
    print("Генерирую ключ Пайе…")
    pk = Paillier(bits=256)                 # демо-размер ради скорости; боевой — ≥1024-битные простые
    kbits = pk.n.bit_length()

    print("\nКорректность (реальная крипта):")
    ok = True
    ok &= _test_all(16, 1, pk)     # d=1 ≈ плоский PIR
    ok &= _test_all(64, 2, pk)     # d=2 ≈ √n
    ok &= _test_all(64, 3, pk)     # d=3 — куб
    ok &= _test_all(81, 4, pk)     # d=4

    kbits = 2048                            # для оценки трафика берём боевой размер модуля Пайе
    print("\nТрафик и поиск оптимального d (боевой модуль n = %d бит):" % kbits)
    for n in (4096, 65536, 1_000_000, 100_000_000):
        best_d, best_tot = None, None
        print(f"\n  База n = {n:,}")
        for d in range(1, 9):
            up, down = _traffic(n, d, kbits)
            tot = up + down
            if best_tot is None or tot < best_tot:
                best_tot, best_d = tot, d
            print(f"    d={d}: вверх {up/1024:8.1f} КБ  вниз {down/1024:9.1f} КБ  всего {tot/1024:9.1f} КБ")
        print(f"    → оптимум: d = {best_d} (всего {best_tot/1024:.1f} КБ); "
              f"плоский (d=1) = {sum(_traffic(n,1,kbits))/1024:.0f} КБ → "
              f"выигрыш ×{sum(_traffic(n,1,kbits))/best_tot:.0f}")

    print("\nИтог:", "ВСЁ ВЕРНО ✓" if ok else "есть ошибки")
    print("Вывод: рекурсия режет апло́уд, но даунло́уд растёт как 2^d — поэтому оптимум")
    print("на малом d (обычно 2–4). Это потолок схемы на Пайе. Дальше — решётки.")
