# Тесты мини-приложения

Проверяют код прямо из `index.html` / `session.html` (функции вытаскиваются из файла,
noble подменяется встроенным в Node `crypto`). ML-KEM в тесте сессии — заглушка тех же
размеров: проверяется протокол и размеры кадров, а сами примитивы — в `verification/kat.py`.

```bash
node tests/test_stego.mjs     # стего v3: позиции тела из общего секрета
node tests/test_photo.mjs     # фото-режим (DCT), ёмкость не упала
node tests/test_session.mjs   # рэтчет, равный размер ВСЕХ кадров, сборка файла
node tests/test_lock.mjs      # пароль на вход: PBKDF2 -> scrypt -> запертый ключ данных, обманка, переход со старого замка;
                              # имена записей (HMAC), длина «в корзину», переезд старых имён, старые файлы
node tests/test_kdf.mjs       # PBKDF2 и scrypt: RFC 7914 и сверка с Python (hashlib)
node tests/test_pwa.mjs       # манифест, иконки, CSP, service worker, стикеры, следы Telegram
```

Поведение в настоящем браузере (два клиента, WebRTC, офлайн, сбои сервера) проверяют тесты из `tests/e2e/` в корне репозитория:

```bash
python tests/e2e/test_pwa.py      # манифест и установка в Chromium, CSP, офлайн, сервис-воркер при сбоях и редиректах
python tests/e2e/test_flow.py     # спрятать и достать двумя браузерами, подсказки установки, совместимость со старой версией
python tests/e2e/test_spoof.py    # подделка отправителя: посторонний не может выдать себя за контакт
python tests/e2e/test_session.py  # живая сессия по WebRTC: SAS, текст, стикеры, файл, стоп-слово
```
