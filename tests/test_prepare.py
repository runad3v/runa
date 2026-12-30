"""В установщик не попадает старый выпуск: python tests/test_prepare.py (без сети)"""
import os
import sys

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, os.path.join(ROOT, 'runa', 'desktop'))
import prepare  # noqa: E402

A, B = 'a' * 64, 'b' * 64
fails = 0


class Reply:
    def __init__(self, text):
        self.text = text

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self):
        return self.text.encode()


def case(name, want, v, digest, journal, before=0, j='https://x/journal'):
    global fails
    prepare.urllib.request.urlopen = lambda *a, **k: Reply(journal)
    try:
        prepare.newest({'v': v, 'j': j}, digest, before)
        got = ''
    except SystemExit as e:
        got = str(e)
    good = (want in got) if want else not got
    print('  %s %s%s' % ('ok  ' if good else 'FAIL', name, '' if good else ' — ' + got))
    fails += not good


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    case('последний выпуск проходит', '', 78, B, '77 %s\n78 %s\n' % (A, B), 77)
    case('старый выпуск при новом в журнале не проходит', 'уже есть 78', 77, A, '77 %s\n78 %s\n' % (A, B))
    case('выпуска нет в журнале', 'нет в журнале', 78, B, '77 %s\n' % A)
    case('в журнале другой отпечаток', 'нет в журнале', 78, B, '78 %s\n' % A)
    case('журнал тоже отдали старый: прошлая сборка была новее', 'в прошлой сборке', 73, A, '73 %s\n' % A, 77)
    case('пустой журнал', 'нет в журнале', 78, B, '')
    case('журнал без адреса', 'нет адреса', 78, B, '', j='')
    sys.exit(1 if fails else 0)
