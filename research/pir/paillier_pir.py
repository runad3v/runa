"""
Односерверный PIR на гомоморфном шифровании (Пайе / Paillier).

Отличие от XOR-PIR: здесь НЕ нужно двух несговорчивых серверов. Сервер один,
и он держит данные. Клиент шлёт ЗАШИФРОВАННЫЙ запрос; сервер считает ответ,
не расшифровывая его и не понимая, какую запись взяли. Защита вычислительная
(semantic security Пайе), а не информационная — но зато один сервер.

Как это возможно: шифр Пайе аддитивно гомоморфен.
    E(a) * E(b)  = E(a + b)      (перемножил шифртексты — сложил открытые тексты)
    E(a) ^ k     = E(k * a)      (возвёл шифртекст в степень — умножил на скаляр)

PIR-трюк:
    клиент шлёт n шифртекстов q_j = E(1) на нужной позиции i и E(0) на всех прочих.
    сервер считает  prod_j q_j ^ db_j  =  E( sum_j db_j * [j==i] )  =  E(db_i).
    возвращает ОДИН шифртекст; клиент расшифровывает → db_i.
Сервер видел только шифртексты E(0)/E(1), неотличимые друг от друга. Он не знает i.
"""
import secrets
from math import gcd


# ---------------- Miller–Rabin + генерация простых (без зависимостей) ----------------

def _is_prime(n: int, rounds: int = 40) -> bool:
    if n < 2:
        return False
    for p in (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37):
        if n % p == 0:
            return n == p
    d, r = n - 1, 0
    while d % 2 == 0:
        d //= 2; r += 1
    for _ in range(rounds):
        a = 2 + secrets.randbelow(n - 3)
        x = pow(a, d, n)
        if x in (1, n - 1):
            continue
        for _ in range(r - 1):
            x = pow(x, 2, n)
            if x == n - 1:
                break
        else:
            return False
    return True


def _gen_prime(bits: int) -> int:
    while True:
        p = secrets.randbits(bits) | (1 << (bits - 1)) | 1   # старший и младший бит = 1
        if _is_prime(p):
            return p


# ---------------- криптосистема Пайе ----------------

class Paillier:
    def __init__(self, bits: int = 512):
        p = _gen_prime(bits)
        q = _gen_prime(bits)
        while q == p:
            q = _gen_prime(bits)
        self.n = p * q
        self.n2 = self.n * self.n
        self.g = self.n + 1                       # стандартный выбор g = n+1
        lam = (p - 1) * (q - 1) // gcd(p - 1, q - 1)   # λ = lcm(p-1, q-1)
        self.lam = lam
        self.mu = pow(lam, -1, self.n)            # μ = λ⁻¹ mod n (т.к. g = n+1)

    def encrypt(self, m: int) -> int:
        m %= self.n
        while True:
            r = 1 + secrets.randbelow(self.n - 1)
            if gcd(r, self.n) == 1:
                break
        # g^m = (1 + n)^m = 1 + m*n  (mod n²) — быстрая форма
        gm = (1 + m * self.n) % self.n2
        return (gm * pow(r, self.n, self.n2)) % self.n2

    def decrypt(self, c: int) -> int:
        u = pow(c, self.lam, self.n2)
        L = (u - 1) // self.n                     # L(x) = (x-1)/n
        return (L * self.mu) % self.n

    # гомоморфные операции
    def add(self, c1: int, c2: int) -> int:              # E(a)*E(b) = E(a+b)
        return (c1 * c2) % self.n2

    def mul_const(self, c: int, k: int) -> int:          # E(a)^k = E(k*a)
        return pow(c, k % self.n, self.n2)


# ---------------- односерверный PIR ----------------

class PaillierServer:
    """Сервер держит базу (список целых) и публичный ключ клиента."""
    def __init__(self, db: list[int], pk: Paillier):
        self.db = db
        self.pk = pk

    def answer(self, query: list[int]) -> int:
        """query[j] = E(1) для нужной записи, E(0) для прочих.
        Возвращает E(db_i), не зная i."""
        acc = self.pk.encrypt(0)                          # нейтральный шифртекст
        for cj, dj in zip(query, self.db):
            acc = self.pk.add(acc, self.pk.mul_const(cj, dj))   # += db_j * [позиция]
        return acc


def client_query(pk: Paillier, n: int, i: int) -> list[int]:
    return [pk.encrypt(1 if j == i else 0) for j in range(n)]


# ---------------- демонстрация ----------------

if __name__ == "__main__":
    print("Генерирую ключ Пайе (1024-битный n)…")
    pk = Paillier(bits=512)

    n = 8
    db = [secrets.randbelow(10**6) for _ in range(n)]
    server = PaillierServer(db, pk)
    print("База (сервер её знает открыто):", db, "\n")

    print("Клиент по одному запрашивает каждый индекс через зашифрованный запрос:")
    ok = True
    for i in range(n):
        q = client_query(pk, n, i)        # сервер увидит только шифртексты
        enc_answer = server.answer(q)     # сервер считает по шифртексту
        got = pk.decrypt(enc_answer)      # расшифровывает только клиент
        match = (got == db[i])
        ok &= match
        print(f"  индекс {i}: получено {got:>7}  {'✓' if match else '✗ ОШИБКА'}")

    q = client_query(pk, n, 3)
    print("\nЧто видит сервер (запрос на индекс 3), первые 40 цифр каждого шифртекста:")
    for j, c in enumerate(q):
        print(f"  поз {j}: {str(c)[:40]}…")
    print("  → все шифртексты выглядят случайно; какой из них E(1), а какой E(0),")
    print("    сервер отличить не может (semantic security). Значит i он не знает.")

    size_q = sum(len(str(c)) for c in q)
    print(f"\nТрафик: запрос ≈ {n} шифртекстов, ответ = 1 шифртекст.")
    print("Запрос пока линеен по n — это чиним √n-оптимизацией следующим шагом.")
    print("\nИтог:", "ВСЁ ВЕРНО ✓ (один сервер, сговор не нужен)" if ok else "есть ошибки")
