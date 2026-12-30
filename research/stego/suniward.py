"""
S-UNIWARD — Universal Wavelet Relative Distortion (Holub, Fridrich, Denemark, 2014).

Карта «цены» изменения каждого пикселя. Смысл: менять пиксель дорого там, где это
заметно (гладкие зоны, чистые края), и дёшево в текстуре/шуме, где ±1 тонет в деталях.

Как считается: раскладываем изображение направленным банком вейвлет-фильтров
Добеши-8 (горизонталь/вертикаль/диагональ). Где вейвлет-отклик большой (текстура) —
знаменатель большой — цена маленькая. Это и делает стего адаптивным.

    ρ(i,j) = Σ_направления Σ  |ξ| ,   ξ = (1/(|R_d|+σ)) ⊛ |F_d|
где R_d — отклик фильтра F_d на изображение.
"""
import numpy as np
from scipy.signal import convolve2d

# Высокочастотный фильтр Добеши-8 (16 отводов), как в референсе S-UNIWARD.
_HPDF = np.array([
    -0.0544158422, 0.3128715909, -0.6756307363, 0.5853546837,
     0.0158291053, -0.2840155430, -0.0004724846, 0.1287474266,
     0.0173693010, -0.0440882539, -0.0139810279, 0.0087460940,
     0.0048703530, -0.0003917404, -0.0006754494, -0.0001174768,
])
# Низкочастотный — квадратурное зеркало.
_LPDF = ((-1.0) ** np.arange(_HPDF.size)) * _HPDF[::-1]

SIGMA = 1.0
WET = 1e8


def _directional_filters():
    lp, hp = _LPDF[None, :], _HPDF[None, :]
    F1 = lp.T @ hp            # вертикаль
    F2 = hp.T @ lp            # горизонталь
    F3 = hp.T @ hp            # диагональ
    return [F1, F2, F3]


def cost_map(cover: np.ndarray) -> np.ndarray:
    """cover — 2D uint8. Возвращает ρ (float), цену ±1-изменения каждого пикселя."""
    C = cover.astype(np.float64)
    rho = np.zeros_like(C)
    for F in _directional_filters():
        R = convolve2d(C, F, mode="same", boundary="symm")             # вейвлет-отклик
        xi = convolve2d(1.0 / (np.abs(R) + SIGMA), np.abs(F[::-1, ::-1]),
                        mode="same", boundary="symm")                  # пригодность
        rho += xi
    rho[~np.isfinite(rho)] = WET
    rho = np.clip(rho, None, WET)
    return rho


def costs_pm1(cover: np.ndarray):
    """Цены для +1 и -1 с учётом границ диапазона (нельзя +1 из 255 и -1 из 0)."""
    rho = cost_map(cover)
    rp, rm = rho.copy(), rho.copy()
    rp[cover == 255] = WET
    rm[cover == 0] = WET
    return rp, rm


# ---------------- демонстрация: цена низкая на текстуре, высокая на гладком ----------------
if __name__ == "__main__":
    rng = np.random.default_rng(42)
    H = W = 128
    img = np.zeros((H, W), np.float64)
    # левая половина — гладкий градиент (здесь прятать ДОРОГО)
    img[:, :W // 2] = np.linspace(60, 180, W // 2)[None, :]
    # правая половина — шумная текстура (здесь прятать ДЁШЕВО)
    img[:, W // 2:] = 120 + rng.normal(0, 35, (H, W // 2))
    img = np.clip(img, 0, 255).astype(np.uint8)

    rho = cost_map(img)
    smooth = rho[:, :W // 2]
    texture = rho[:, W // 2:]
    print("Средняя цена ρ по зонам (меньше = прятать дешевле/незаметнее):")
    print(f"  гладкий градиент : {smooth.mean():.4f}")
    print(f"  шумная текстура  : {texture.mean():.4f}")
    ratio = smooth.mean() / texture.mean()
    print(f"  гладкое дороже текстуры в {ratio:.1f}×")
    ok = texture.mean() < smooth.mean()
    print("\nИтог:", "ВЕРНО ✓ — S-UNIWARD гонит изменения в текстуру" if ok else "ОШИБКА")
