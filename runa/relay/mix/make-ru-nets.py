#!/usr/bin/env python3
"""Собирает ru-nets.txt — диапазоны российских адресов для честного «ip российский: да/нет» на входе.

Источник: бесплатная база стран DB-IP (IP to Country Lite, https://db-ip.com, лицензия CC BY 4.0).
Запуск раз в несколько месяцев:  python make-ru-nets.py [файл dbip-country-lite-ГГГГ-ММ.csv.gz]
Без аргумента скачивает базу за текущий месяц."""
import datetime
import gzip
import io
import os
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))


def source():
    if len(sys.argv) > 1:
        return open(sys.argv[1], 'rb').read()
    month = datetime.date.today().strftime('%Y-%m')
    with urllib.request.urlopen(f'https://download.db-ip.com/free/dbip-country-lite-{month}.csv.gz', timeout=120) as r:
        return r.read()


def main():
    rows = []
    with gzip.open(io.BytesIO(source()), 'rt', encoding='ascii') as f:
        for line in f:
            start, end, cc = line.strip().split(',')
            if cc == 'RU':
                rows.append(f'{start} {end}')
    if len(rows) < 1000:
        raise SystemExit('подозрительно мало диапазонов — база не та?')
    out = os.path.join(HERE, 'ru-nets.txt')
    with open(out, 'w', encoding='ascii', newline='\n') as f:
        f.write('# RU ranges, source: DB-IP IP to Country Lite (https://db-ip.com), CC BY 4.0\n')
        f.write('\n'.join(rows) + '\n')
    print(f'{out}: {len(rows)}')


if __name__ == '__main__':
    main()
