"""
Интеграция в совокупности: deniable encryption + адаптивное стего.

Сценарий «вершины» проекта:
  1. Кладём в один deniable-контейнер ОБМАНКУ и СЕКРЕТ (два пароля).
  2. Прячем весь контейнер в обычную картинку адаптивным стего (S-UNIWARD + STC).
  3. Картинка выглядит обычной; достаём контейнер обратно из неё.
  4. Под принуждением открываем пароль-обманку → безобидный текст.
     Настоящий пароль → секрет. Доказать, что секрет существует, нельзя.
"""
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "stego"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "deniable"))

from adaptive_stego import make_test_image, embed_adaptive, extract_adaptive, psnr
from deniable import create_container, open_container


def bytes_to_bits(b: bytes):
    return [(byte >> (7 - i)) & 1 for byte in b for i in range(8)]


def bits_to_bytes(bits):
    return bytes(int("".join(map(str, bits[i:i + 8])), 2) for i in range(0, len(bits), 8))


if __name__ == "__main__":
    decoy_pw, secret_pw = "obmanka123", "nastoyashiy klyuch"
    decoy = b"vstrechaemsya v 5 u metro, nichego osobennogo"
    secret = b"zakladka 55.7512,37.6184; signal - dva korotkih migania"

    print("1) deniable-контейнер с обманкой и секретом…")
    cont = create_container([(decoy_pw, decoy), (secret_pw, secret)], n_slots=8)
    bits = bytes_to_bits(cont)
    print(f"   контейнер {len(cont)} байт = {len(bits)} бит")

    print("2) прячем контейнер в картинку адаптивным стего…")
    cover = make_test_image(256, 256)
    stego, n, dist = embed_adaptive(cover, bits)
    print(f"   спрятано в {n} пикселей, PSNR {psnr(cover, stego):.1f} дБ "
          f"(картинка на вид не изменилась)")

    print("3) достаём контейнер обратно из картинки…")
    rec = bits_to_bytes(extract_adaptive(stego, len(bits), n))
    ok_carry = (rec == cont)
    print(f"   контейнер извлечён байт-в-байт: {'✓' if ok_carry else '✗'}")

    print("4) открываем контейнер из картинки:")
    g_decoy = open_container(rec, decoy_pw)
    g_secret = open_container(rec, secret_pw)
    g_wrong = open_container(rec, "sluchayniy parol")
    print(f"   пароль-обманка  → {g_decoy}")
    print(f"   пароль-секрет   → {g_secret}")
    print(f"   неверный пароль → {g_wrong}")

    ok = ok_carry and g_decoy == decoy and g_secret == secret and g_wrong is None
    print("\nИтог:", "ВСЁ ВЕРНО ✓ — deniable и стего работают вместе" if ok else "ЕСТЬ ОШИБКИ")
    print("Под принуждением выдаёшь obmanka123 → безобидный текст; существование")
    print("секрета недоказуемо (остальное в картинке неотличимо от шума стего).")
