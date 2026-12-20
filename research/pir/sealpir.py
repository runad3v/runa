"""
SealPIR: односерверный PIR, где ЗАПРОС — один шифртекст.

Клиент шлёт один RLWE-шифртекст, кодирующий индекс i как многочлен x^i.
Сервер разворачивает его в n выборочных шифртекстов (Enc(1) на позиции i,
Enc(0) на прочих) с помощью АВТОМОРФИЗМОВ кольца x → x^k и key-switching,
не узнавая i. Дальше — обычный RLWE-PIR.

Это практический потолок: запрос O(1) шифртекстов, ответ — один шифртекст.
Здесь всё реализовано с нуля и проверено поэтапно:
  (A) автоморфизм + key-switch,  (B) разворот в one-hot,  (C) полный PIR.
"""
import secrets

N = 16              # степень кольца (должна быть ≥ n)
Q = 1 << 60         # модуль шифртекста
T = 257             # открытый модуль
DELTA = Q // T
W = 1 << 15         # основание гаджета для key-switch
L = 4               # число цифр: W^L = 2^60 ≥ Q


def _small():
    return [secrets.randbelow(3) - 1 for _ in range(N)]


def _rand():
    return [secrets.randbelow(Q) for _ in range(N)]


def polymul(a, b):
    """Z_q[x]/(x^N+1): свёртка + негациклическая редукция."""
    res = [0] * (2 * N)
    for i in range(N):
        if a[i]:
            ai = a[i]
            for j in range(N):
                res[i + j] += ai * b[j]
    for i in range(N, 2 * N):
        res[i - N] -= res[i]
    return [r % Q for r in res[:N]]


def addp(a, b):
    return [(x + y) % Q for x, y in zip(a, b)]


def mul_x(poly, e):
    """Умножение многочлена на x^e в кольце (e любой знак), с учётом x^N=-1."""
    e %= 2 * N
    out = [0] * N
    for j in range(N):
        tgt = (j + e) % (2 * N)
        c = poly[j]
        if tgt < N:
            out[tgt] = (out[tgt] + c) % Q
        else:
            out[tgt - N] = (out[tgt - N] - c) % Q
    return out


def galois(poly, k):
    """Автоморфизм σ_k: x → x^k (k нечётное). x^{jk} с учётом x^N=-1."""
    out = [0] * N
    for j in range(N):
        tgt = (j * k) % (2 * N)
        c = poly[j]
        if tgt < N:
            out[tgt] = (out[tgt] + c) % Q
        else:
            out[tgt - N] = (out[tgt - N] - c) % Q
    return out


# ---------------- RLWE ----------------

class RLWE:
    def __init__(self):
        self.s = _small()

    def enc_poly(self, mpoly):
        a = _rand()
        e = _small()
        as_ = polymul(a, self.s)
        c0 = [(-as_[i] + e[i] + DELTA * mpoly[i]) % Q for i in range(N)]
        return (c0, a)

    def enc_scalar(self, m):
        mp = [m % T] + [0] * (N - 1)
        return self.enc_poly(mp)

    def dec_poly(self, ct):
        c0, c1 = ct
        tp = addp(c0, polymul(c1, self.s))
        out = []
        for v in tp:
            v %= Q
            if v > Q // 2:
                v -= Q
            out.append(round(v / DELTA) % T)
        return out

    def dec_scalar(self, ct):
        return self.dec_poly(ct)[0]

    # ---- key-switch инфраструктура ----
    def make_ksk(self, k):
        """Ключ переключения с s'(=σ_k(s)) обратно на s. Шифрует w^l·s' под s (без Δ)."""
        sp = galois(self.s, k)
        ksk = []
        for l in range(L):
            a = _rand()
            e = _small()
            msg = [(pow(W, l) * sp[i]) % Q for i in range(N)]
            as_ = polymul(a, self.s)
            k0 = [(-as_[i] + e[i] + msg[i]) % Q for i in range(N)]
            ksk.append((k0, a))
        return ksk


def keyswitch(c0, c1, ksk):
    """(c0,c1) расшифровывается под s'; возвращаем эквивалент под s."""
    d0 = list(c0)
    d1 = [0] * N
    for l in range(L):
        g = [(c1[i] // pow(W, l)) % W for i in range(N)]   # l-я цифра каждого коэффициента
        k0, k1 = ksk[l]
        d0 = addp(d0, polymul(g, k0))
        d1 = addp(d1, polymul(g, k1))
    return (d0, d1)


def subst(ct, k, ksk):
    """Применяем σ_k к шифртексту и возвращаем под исходный ключ s."""
    a0 = galois(ct[0], k)
    a1 = galois(ct[1], k)
    return keyswitch(a0, a1, ksk)


def ct_add(a, b):
    return (addp(a[0], b[0]), addp(a[1], b[1]))


def ct_mul_scalar(ct, p):
    return ([(p * x) % Q for x in ct[0]], [(p * x) % Q for x in ct[1]])


def ct_mul_x(ct, e):
    return (mul_x(ct[0], e), mul_x(ct[1], e))


# ---------------- oblivious expansion ----------------

def expand(ct, n, ksks):
    """Разворот одного ct (= Enc(x^i)) в n шифртекстов Enc([j==i])."""
    logn = n.bit_length() - 1
    cts = [ct]
    for a in range(logn):
        half = 1 << a
        k = (N >> a) + 1                     # N/2^a + 1
        ksk = ksks[k]
        new = [None] * (2 * half)
        for b in range(half):
            c = cts[b]
            c_shift = ct_mul_x(c, -half)     # умножить на x^{-2^a}
            new[b] = ct_add(c, subst(c, k, ksk))
            new[b + half] = ct_add(c_shift, subst(c_shift, k, ksk))
        cts = new
    inv_n = pow(n, -1, T)                     # убрать множитель n
    return [ct_mul_scalar(c, inv_n) for c in cts]


# ---------------- сервер ----------------

class SealServer:
    def __init__(self, db):
        self.db = db

    def answer(self, query_ct, n, ksks):
        selectors = expand(query_ct, n, ksks)            # сервер сам разворачивает
        acc = ([0] * N, [0] * N)
        for ctj, dj in zip(selectors, self.db):
            acc = ct_add(acc, ct_mul_scalar(ctj, dj))
        return acc


# ---------------- поэтапные тесты ----------------

def test_subst(rlwe, ksks):
    m = 123
    ct = rlwe.enc_scalar(m)
    for k in ksks:
        got = rlwe.dec_scalar(subst(ct, k, ksks[k]))     # σ_k(const)=const
        if got != m:
            print(f"  ✗ subst k={k}: {got} ≠ {m}")
            return False
    print("  ✓ (A) автоморфизм + key-switch: константа сохраняется при всех σ_k")
    return True


def test_expand(rlwe, ksks, n):
    i = 5
    onehot = [0] * N
    onehot[i] = 1
    q = rlwe.enc_poly(onehot)                             # Enc(x^i)
    sel = expand(q, n, ksks)
    got = [rlwe.dec_scalar(c) for c in sel]
    exp = [1 if j == i else 0 for j in range(n)]
    if got != exp:
        print(f"  ✗ (B) разворот: {got} ≠ {exp}")
        return False
    print(f"  ✓ (B) разворот одного ct в one-hot: позиция {i} = 1, остальные 0")
    return True


def test_pir(rlwe, ksks, n):
    db = [secrets.randbelow(T) for _ in range(n)]
    srv = SealServer(db)
    ok = True
    for i in range(n):
        onehot = [0] * N
        onehot[i] = 1
        q = rlwe.enc_poly(onehot)                        # ОДИН шифртекст-запрос
        got = rlwe.dec_scalar(srv.answer(q, n, ksks))
        ok &= (got == db[i])
    print(f"  {'✓' if ok else '✗'} (C) полный PIR одним запросом: все {n} индексов "
          f"{'верны' if ok else 'ОШИБКА'}")
    return ok, db


if __name__ == "__main__":
    print("Инициализация RLWE и ключей переключения…")
    rlwe = RLWE()
    n = 16
    ks_needed = {(N >> a) + 1 for a in range(n.bit_length() - 1)}
    ksks = {k: rlwe.make_ksk(k) for k in ks_needed}
    print(f"Автоморфизмы для разворота: k ∈ {sorted(ks_needed)}\n")

    ok = True
    ok &= test_subst(rlwe, ksks)
    ok &= test_expand(rlwe, ksks, n)
    pir_ok, db = test_pir(rlwe, ksks, n)
    ok &= pir_ok

    coeff_bytes = (Q.bit_length() + 7) // 8
    ct_bytes = 2 * N * coeff_bytes
    print(f"\nРазмеры при n={n}:")
    print(f"  запрос (upload)  = 1 шифртекст = {ct_bytes} Б   ← вот это и есть вершина")
    print(f"  ответ (download) = 1 шифртекст = {ct_bytes} Б")
    print("  (плоский RLWE слал бы n шифртекстов в запросе; здесь — один)")
    print("\nИтог:", "ВСЁ ВЕРНО ✓ — достигнут потолок: запрос и ответ по одному ct" if ok else "ЕСТЬ ОШИБКИ")
