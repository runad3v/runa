"""
Полный конвейер адаптивного стего: S-UNIWARD (куда прятать) + STC (как прятать).

Сравнение с наивным LSB показывает суть: наивный меняет пиксели подряд, в т.ч. в
гладких зонах (заметно, ломается стегоанализом). Адаптивный гонит почти все
изменения в текстуру и при той же ёмкости даёт в разы меньшую суммарную «цену»
(заметность), оставаясь извлекаемым.
"""
import numpy as np
from PIL import Image
from suniward import cost_map
from stc import stc_embed, stc_extract


def make_test_image(H=256, W=256, seed=7) -> np.ndarray:
    """Синтетическое фото: гладкое небо сверху, текстурная «трава» снизу, круг и край."""
    rng = np.random.default_rng(seed)
    img = np.zeros((H, W), np.float64)
    sky = np.linspace(210, 150, H // 2)[:, None] * np.ones((1, W))     # гладкий градиент
    img[:H // 2] = sky
    grass = 90 + rng.normal(0, 30, (H - H // 2, W))                    # шумная текстура
    img[H // 2:] = grass
    yy, xx = np.ogrid[:H, :W]                                          # гладкий круг (солнце)
    circle = (xx - W * 0.7) ** 2 + (yy - H * 0.25) ** 2 < (H * 0.12) ** 2
    img[circle] = 245
    return np.clip(img, 0, 255).astype(np.uint8)


def psnr(a: np.ndarray, b: np.ndarray) -> float:
    mse = np.mean((a.astype(float) - b.astype(float)) ** 2)
    return float("inf") if mse == 0 else 20 * np.log10(255.0 / np.sqrt(mse))


def embed_adaptive(cover: np.ndarray, message_bits: list[int], h=10):
    """Прячем биты в LSB пикселей, минимизируя S-UNIWARD-цену через STC."""
    H, W = cover.shape
    flat = cover.flatten()
    x = (flat & 1).tolist()
    rho = cost_map(cover).flatten()
    k = len(message_bits)
    w = len(x) // k                          # ёмкость: 1 бит на w пикселей
    n = w * k
    y, dist = stc_embed(x[:n], message_bits, rho[:n].tolist(), h=h)
    stego = flat.copy()
    for t in range(n):
        if y[t] != x[t]:
            # смена LSB = ±1; направление задаётся чётностью (255→254, 0→1 всегда в границах)
            stego[t] = stego[t] - 1 if (stego[t] & 1) else stego[t] + 1
    return stego.reshape(H, W), n, dist


def extract_adaptive(stego: np.ndarray, k: int, n: int, h=10):
    x = (stego.flatten()[:n] & 1).tolist()
    return stc_extract(x, k, h=h)


def embed_naive(cover: np.ndarray, message_bits: list[int]):
    """Наивный LSB: биты равномерно по всему изображению (шаг stride), без учёта цены."""
    flat = cover.flatten().copy()
    k = len(message_bits)
    stride = max(1, len(flat) // k)
    for t, b in enumerate(message_bits):
        p = t * stride
        if (flat[p] & 1) != b:
            flat[p] = flat[p] - 1 if (flat[p] & 1) else flat[p] + 1
    return flat.reshape(cover.shape)


def save_panel(cover, stego_ad, rho, changed_mask, path):
    """Панель 2×2: оригинал | стего | карта цены | где изменения."""
    H, W = cover.shape
    def norm(a):
        a = a.astype(float); a -= a.min()
        return (255 * a / (a.max() + 1e-9)).astype(np.uint8)
    cost_vis = 255 - norm(np.log1p(rho))                 # тёмное = дёшево прятать
    chg = np.zeros((H, W), np.uint8); chg[changed_mask] = 255
    top = np.hstack([cover, stego_ad])
    bot = np.hstack([cost_vis, chg])
    panel = np.vstack([top, bot])
    Image.fromarray(panel, "L").save(path)


if __name__ == "__main__":
    rng = np.random.default_rng(0)
    cover = make_test_image()
    H, W = cover.shape
    npx = H * W

    # сообщение ~0.1 бита на пиксель
    bpp = 0.1
    k = int(npx * bpp)
    msg = [int(b) for b in rng.integers(0, 2, k)]

    stego_ad, n, dist = embed_adaptive(cover, msg)
    rec = extract_adaptive(stego_ad, k, n)
    ok = rec == msg

    stego_nv = embed_naive(cover, msg)

    # где легли изменения
    chg_ad = (cover != stego_ad)
    chg_nv = (cover != stego_nv)
    rho = cost_map(cover)
    avg_img = rho.mean()                     # средняя цена по всему изображению (ориентир)
    avg_ad = rho[chg_ad].mean() if chg_ad.any() else 0.0
    avg_nv = rho[chg_nv].mean() if chg_nv.any() else 0.0

    print(f"Изображение {H}×{W}, сообщение {k} бит (~{bpp} бит/пиксель)")
    print(f"Средняя цена пикселя по изображению (ориентир): {avg_img:.3f}\n")
    print("Извлечение:", "✓ сообщение восстановлено точь-в-точь" if ok else "✗ ОШИБКА")
    print(f"\n{'':26}| адаптивный (S-UNIWARD+STC) | наивный LSB")
    print(f"{'изменено пикселей':26}| {chg_ad.sum():>26} | {chg_nv.sum()}")
    print(f"{'бит на одну правку':26}| {k / max(chg_ad.sum(),1):>26.2f} | {k / max(chg_nv.sum(),1):.2f}")
    print(f"{'средняя цена правки':26}| {avg_ad:>26.3f} | {avg_nv:.3f}")
    print(f"{'сумм. цена (заметность)':26}| {rho[chg_ad].sum():>26.1f} | {rho[chg_nv].sum():.1f}")
    print(f"{'PSNR, дБ':26}| {psnr(cover, stego_ad):>26.2f} | {psnr(cover, stego_nv):.2f}")
    print(f"\nАдаптивный выбирает пиксели ДЕШЕВЛЕ среднего ({avg_ad:.2f} < {avg_img:.2f}),")
    print(f"наивный — около среднего ({avg_nv:.2f}); суммарная заметность ниже в "
          f"{rho[chg_nv].sum()/max(rho[chg_ad].sum(),1e-9):.1f}× при той же ёмкости.")

    save_panel(cover, stego_ad, rho, chg_ad, "adaptive_stego_panel.png")
    print("\nПанель сохранена: adaptive_stego_panel.png")
    print("  (слева-направо, сверху-вниз: оригинал | стего | карта цены (тёмное=дёшево) | где правки)")
    print("\nИтог:", "ВСЁ ВЕРНО ✓" if ok else "ЕСТЬ ОШИБКИ")
