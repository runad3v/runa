"""
Решёточный PIR на RLWE (BFV-подобная схема) — практический потолок PIR.
Та же математика, что у ML-KEM в основном проекте: кольцо многочленов + малый шум.

Почему решётки «идеальнее» Пайе для PIR:
  1. Ответ — ВСЕГДА один шифртекст (2 многочлена), сколько бы записей ни сложили.
     У Пайе рекурсия раздувала ответ как 2^d; здесь умножение шифртекста на
     открытый коэффициент НЕ удлиняет шифртекст → даунло́уд не растёт.
  2. Запрос можно ужать до ОДНОГО шифртекста (oblivious expansion, SealPIR):
     клиент шлёт один ct, сервер «разворачивает» его в n выборочных шифртекстов
     автоморфизмами кольца. Здесь реализовано ядро (запрос = n ct); разворот
     запроса — задокументированный следующий шаг (см. низ файла).

Схема BFV (симметричная):
  кольцо R_q = Z_q[x]/(x^N + 1), открытый модуль t, Δ = ⌊q/t⌋, секрет s — малый.
  enc(m): a случайный, e малый → c0 = (-(a·s) + e + Δ·m) mod q,  c1 = a.
  dec:    (c0 + c1·s) = e + Δ·m → делим на Δ, округляем, mod t.
  ct × открытый скаляр p: (p·c0, p·c1) → dec = p·m. Сложение — покоэффициентно.
PIR: query_j = enc(1 на нужной позиции, иначе 0); answer = Σ_j db_j · query_j = enc(db_i).
"""
import secrets

# ---------------- параметры кольца ----------------
N = 8                     # степень кольца (степень двойки)
Q = 1 << 40               # модуль шифртекста
T = 257                   # открытый модуль (записи — числа в [0, T))
DELTA = Q // T


def _small() -> list[int]:
    return [secrets.randbelow(3) - 1 for _ in range(N)]          # коэффициенты в {-1,0,1}


def _rand() -> list[int]:
    return [secrets.randbelow(Q) for _ in range(N)]


def _polymul(a: list[int], b: list[int]) -> list[int]:
    """Умножение в Z_q[x]/(x^N+1): свёртка с негациклической редукцией x^N = -1."""
    res = [0] * (2 * N)
    for i in range(N):
        if a[i]:
            for j in range(N):
                res[i + j] += a[i] * b[j]
    for i in range(N, 2 * N):          # x^N = -1
        res[i - N] -= res[i]
    return [r % Q for r in res[:N]]


def _addp(a: list[int], b: list[int]) -> list[int]:
    return [(x + y) % Q for x, y in zip(a, b)]


class RLWE:
    def __init__(self):
        self.s = _small()

    def encrypt(self, m_scalar: int):
        m = [m_scalar % T] + [0] * (N - 1)                       # сообщение в коэф. 0
        a = _rand()
        e = _small()
        as_ = _polymul(a, self.s)
        c0 = [(-as_[i] + e[i] + DELTA * m[i]) % Q for i in range(N)]
        return (c0, a)

    def decrypt(self, ct) -> int:
        c0, c1 = ct
        tp = _addp(c0, _polymul(c1, self.s))                    # = e + Δ·m
        v = tp[0] % Q
        if v > Q // 2:
            v -= Q                                               # центрируем в [-q/2, q/2)
        return round(v / DELTA) % T


# гомоморфика, нужная для PIR
def ct_mul_scalar(ct, p: int):
    c0, c1 = ct
    return ([(p * x) % Q for x in c0], [(p * x) % Q for x in c1])


def ct_add(a, b):
    return (_addp(a[0], b[0]), _addp(a[1], b[1]))


class RLWEServer:
    def __init__(self, db: list[int]):
        self.db = db

    def answer(self, query: list):
        acc = ([0] * N, [0] * N)
        for ctj, dj in zip(query, self.db):
            acc = ct_add(acc, ct_mul_scalar(ctj, dj))           # += db_j · enc(bit_j)
        return acc                                               # один шифртекст = enc(db_i)


def client_query(rlwe: RLWE, n: int, i: int):
    return [rlwe.encrypt(1 if j == i else 0) for j in range(n)]


# ---------------- тест ----------------
if __name__ == "__main__":
    rlwe = RLWE()
    n = 16
    db = [secrets.randbelow(T) for _ in range(n)]
    srv = RLWEServer(db)
    print(f"Кольцо R_q, N={N}, q=2^40, t={T}. База из {n} записей: {db}\n")

    ok = True
    for i in range(n):
        got = rlwe.decrypt(srv.answer(client_query(rlwe, n, i)))
        ok &= (got == db[i])
        mark = "✓" if got == db[i] else "✗"
        print(f"  индекс {i:>2}: получено {got:>3}  {mark}")

    # остаточный «запас шума»: насколько ответ далёк от порога ошибки
    ct = srv.answer(client_query(rlwe, n, 0))
    tp = _addp(ct[0], _polymul(ct[1], rlwe.s))
    noise = tp[0] % Q
    if noise > Q // 2:
        noise -= Q
    noise -= DELTA * db[0]
    print(f"\nОстаточный шум в ответе: |e| ≈ 2^{abs(noise).bit_length()}, порог ошибки Δ/2 ≈ 2^{(DELTA//2).bit_length()}")
    print("→ шум на много порядков ниже порога: расшифровка надёжна.")

    coeff_bytes = (Q.bit_length() + 7) // 8
    ct_bytes = 2 * N * coeff_bytes
    print(f"\nРазмеры: один шифртекст = {ct_bytes} Б.")
    print(f"  ответ (download)      = {ct_bytes} Б  — ВСЕГДА один ct, не растёт с n и не раздувается рекурсией")
    print(f"  запрос (upload) сейчас= {n} ct = {n*ct_bytes} Б  (ядро; см. ниже про сжатие до 1 ct)")
    print("\nИтог:", "ВСЁ ВЕРНО ✓ (один сервер, решётки)" if ok else "ЕСТЬ ОШИБКИ")
    print("""
Следующий шаг до полного SealPIR (задокументировано, не реализовано здесь):
  • Oblivious expansion: клиент шлёт ОДИН шифртекст, кодирующий индекс i;
    сервер разворачивает его в n выборочных ct автоморфизмами x→x^k + key-switch.
    → запрос становится O(1) шифртекстов вместо n.
  • Modulus switching: перед отправкой ответа сервер снижает q → q', сжимая
    даунло́уд в несколько раз без потери корректности.
  • Упаковка N записей в коэффициенты одного многочлена → в N раз плотнее.
Это и есть практический потолок (SealPIR 2018, Spiral 2022).""")
