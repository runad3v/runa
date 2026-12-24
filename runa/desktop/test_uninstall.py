"""Обычное удаление руны в Windows не оставляет скачанных установщиков: python runa/desktop/test_uninstall.py dist/runa-setup-<версия>.exe
Ставит настоящий установщик в профиль, обновляет поверх, удаляет. Если руна уже стоит, ничего не делает."""
import glob
import os
import shutil
import subprocess
import sys
import time

LOCAL, ROAM = os.environ.get('LOCALAPPDATA', ''), os.environ.get('APPDATA', '')
OURS = [os.path.join(LOCAL, d) for d in ('runa-updater', 'runa-desktop-updater')]
ALIEN = os.path.join(LOCAL, 'runa-updater-чужое')
bad = []


def ok(name, cond):
    print('  %s %s' % ('ok  ' if cond else 'FAIL', name), flush=True)
    if not cond:
        bad.append(name)


def until(cond, sec=60):
    end = time.time() + sec
    while time.time() < end and not cond():
        time.sleep(0.5)
    return cond()


def main():
    setup = os.path.abspath(sys.argv[1])
    home = os.path.join(LOCAL, 'Programs', 'runa-desktop')
    if any(os.path.exists(p) for p in OURS + [ALIEN]) or glob.glob(os.path.join(LOCAL, 'Programs', 'runa*')) or glob.glob(os.path.join(ROAM, 'runa*')):
        sys.exit('СТОП: руна уже стоит или остались её папки, чужое не трогаю')
    un = lambda: glob.glob(os.path.join(LOCAL, 'Programs', 'runa*', 'Uninstall*.exe'))
    try:
        subprocess.run([setup, '/S'], check=True)
        ok('установилась', until(lambda: bool(un())))
        ok('установщик оставил свою копию', os.path.isfile(os.path.join(OURS[1], 'installer.exe')))
        os.makedirs(OURS[0]), os.makedirs(ALIEN)
        new = os.path.join(OURS[0], os.path.basename(setup))
        shutil.copyfile(setup, new)
        open(os.path.join(ALIEN, 'x'), 'w').close()
        subprocess.run([new, '/S', '--updated'], check=True)
        ok('обновление поверх: программа на месте, скачанное не тронуто', until(lambda: bool(un())) and os.path.isfile(new))
        home = os.path.dirname(un()[0])
        subprocess.run([un()[0], '/S'], check=True)
        ok('удалилась', until(lambda: not os.path.exists(home)))
        until(lambda: not any(os.path.exists(p) for p in OURS), 8)
        ok('скачанных установщиков не осталось', not any(os.path.exists(p) for p in OURS))
        ok('чужая папка цела', os.path.isfile(os.path.join(ALIEN, 'x')))
    finally:
        if un():
            subprocess.run([un()[0], '/S'])
            until(lambda: not os.path.exists(home))
        for p in OURS + [ALIEN]:
            shutil.rmtree(p, ignore_errors=True)
    return 1 if bad else 0


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    sys.exit(main())
