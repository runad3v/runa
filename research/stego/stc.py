"""
STC — Syndrome-Trellis Codes (Filler, Judas, Fridrich, 2011).

Задача адаптивного стего: внедрить k бит сообщения в n бит-носителей (LSB пикселей),
изменив как можно меньше «дорогих» пикселей. «Дорогой/дешёвый» задаёт карта цены
(S-UNIWARD, см. suniward.py): менять в гладких зонах дорого, в текстуре — дёшево.

STC решает это ОПТИМАЛЬНО: находит стего y, минимизирующее Σ cost_i·[y_i≠x_i]
при условии H·y = сообщение. Приём — обычный синдром H·y, без согласования позиций:
получатель просто считает синдром из LSB, поэтому ±1-изменения не ломают извлечение.

Реализация: прямой Витерби по решётке с регистром-состоянием высоты h.
Матрица H строится тайлингом подматрицы Ĥ (h×w) по диагонали; сдвиг состояния
на каждый блок реализует диагональное размещение.
"""
import secrets

BIG = 1e13          # «мокрый» пиксель: менять нельзя (конечная, но огромная цена)


def _columns(h: int, w: int, seed: int = 20260101) -> list[int]:
    """w столбцов Ĥ: h-битные числа со старшим и младшим битом = 1 (связность решётки)."""
    rnd = __import__("random").Random(seed)
    top = 1 << (h - 1)
    cols = []
    for _ in range(w):
        mid = rnd.getrandbits(h - 2) << 1          # средние биты произвольны, бит0 обнулён
        cols.append(top | mid | 1)                 # ставим старший и младший бит
    return cols


def stc_embed(x: list[int], msg: list[int], cost: list[float], h: int = 10):
    """x — LSB носителя (n бит), msg — сообщение (k бит), cost — цена смены каждого бита.
    Возвращает (y, distortion). Требует n кратно k; w = n//k."""
    n, k = len(x), len(msg)
    assert n % k == 0, "длина носителя должна делиться на длину сообщения"
    w = n // k
    cols = _columns(h, w)
    S = 1 << h
    INF = float("inf")
    wght = [INF] * S
    wght[0] = 0.0

    yb = [[0] * S for _ in range(n)]          # выбранный бит y при переходе в состояние (для backtrack)
    pred = [[0] * S for _ in range(n)]        # предыдущее состояние
    shift_from = [[-1] * S for _ in range(k)] # для разворота сдвигов блоков

    indx = 0
    for i in range(k):
        for j in range(w):
            col = cols[j]
            c = cost[indx]
            xb = x[indx]
            nw = [INF] * S
            for st in range(S):
                cur = wght[st]
                if cur == INF:
                    continue
                # y = 0  → состояние не меняется
                cand = cur + (c if xb == 1 else 0.0)
                if cand < nw[st]:
                    nw[st] = cand; yb[indx][st] = 0; pred[indx][st] = st
                # y = 1  → состояние ^= col
                t = st ^ col
                cand = cur + (0.0 if xb == 1 else c)
                if cand < nw[t]:
                    nw[t] = cand; yb[indx][t] = 1; pred[indx][t] = st
            wght = nw
            indx += 1
        # конец блока: младший бит состояния обязан равняться msg[i], затем сдвиг окна
        nb = [INF] * S
        mi = msg[i]
        for st in range(S):
            if wght[st] == INF:
                continue
            if (st & 1) == mi:
                ns = st >> 1
                if wght[st] < nb[ns]:
                    nb[ns] = wght[st]; shift_from[i][ns] = st
        wght = nb

    # хвостовые h-1 бит регистра не кодируют биты сообщения → финал может быть любым
    st = min(range(S), key=lambda s: wght[s])
    if wght[st] == INF:
        raise RuntimeError("STC: нет решения (увеличь h)")
    dist = wght[st]

    # ---- backtrack ----
    y = [0] * n
    indx = n
    for i in reversed(range(k)):
        st = shift_from[i][st]                 # разворот сдвига блока
        for j in reversed(range(w)):
            indx -= 1
            b = yb[indx][st]
            y[indx] = b
            st = pred[indx][st]
    return y, dist


def stc_extract(y: list[int], k: int, h: int = 10) -> list[int]:
    """Синдром: msg[i] = соответствующий бит H·y. Воспроизводим регистром-состоянием."""
    n = len(y)
    w = n // k
    cols = _columns(h, w)
    msg = []
    state = 0
    indx = 0
    for i in range(k):
        for j in range(w):
            if y[indx]:
                state ^= cols[j]
            indx += 1
        msg.append(state & 1)
        state >>= 1
    return msg


# ---------------- тесты ----------------

def _brute_min_cost(x, msg, cost, h):
    """Эталон: перебором находим минимальную цену среди всех y с H·y=msg."""
    n, k = len(x), len(msg)
    best = None
    for mask in range(1 << n):
        y = [(mask >> t) & 1 for t in range(n)]
        if stc_extract(y, k, h) == msg:
            d = sum(cost[t] for t in range(n) if y[t] != x[t])
            if best is None or d < best:
                best = d
    return best


if __name__ == "__main__":
    rnd = secrets.SystemRandom()

    print("Тест 1 — извлекаемость (круг-трип) на больших случайных входах:")
    ok = True
    for _ in range(20):
        k = rnd.randrange(4, 12)
        w = rnd.randrange(2, 6)
        n = k * w
        x = [rnd.randrange(2) for _ in range(n)]
        msg = [rnd.randrange(2) for _ in range(k)]
        cost = [rnd.uniform(0.1, 5.0) for _ in range(n)]
        y, dist = stc_embed(x, msg, cost, h=10)
        if stc_extract(y, k, h=10) != msg:
            ok = False; print("  ✗ извлечение не совпало"); break
    print("  ✓ сообщение всегда извлекается из стего" if ok else "  ✗ провал")

    print("\nТест 2 — ОПТИМАЛЬНОСТЬ (STC против полного перебора) на малых n:")
    opt_ok = True
    for _ in range(40):
        k = rnd.randrange(2, 4)
        w = rnd.randrange(2, 4)
        n = k * w
        if n > 12:
            continue
        x = [rnd.randrange(2) for _ in range(n)]
        msg = [rnd.randrange(2) for _ in range(k)]
        cost = [rnd.uniform(0.1, 5.0) for _ in range(n)]
        h = 7
        y, dist = stc_embed(x, msg, cost, h=h)
        best = _brute_min_cost(x, msg, cost, h=h)
        if abs(dist - best) > 1e-6:
            opt_ok = False
            print(f"  ✗ STC={dist:.3f} ≠ перебор={best:.3f}")
            break
    print("  ✓ STC достигает минимальной цены (совпадает с перебором)" if opt_ok else "  ✗ не оптимален")

    print("\nИтог:", "ВСЁ ВЕРНО ✓" if (ok and opt_ok) else "ЕСТЬ ОШИБКИ")
