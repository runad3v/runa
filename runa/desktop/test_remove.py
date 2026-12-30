"""Удалялка в тестовой папке, без прав администратора и настоящего профиля: python runa/desktop/test_remove.py (только Windows)"""
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
CSC = r'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
OURS = [r'AppData\Roaming\runa\Local Storage\leveldb\1.log', r'AppData\Roaming\runa\tor\state', r'AppData\Local\runa-updater\runa-setup-9.9.9.exe',
        r'AppData\Local\runa-desktop-updater\installer.exe', r'Desktop\runa.lnk', r'Downloads\runa-setup-9.9.9.exe']
CV = r'HKCU\Software\runa-remove-test\Software\Microsoft\Windows\CurrentVersion'
VALUES = [(CV + r'\Run', 'electron.app.runa', r'"C:\x\runa.exe" --hidden'), (CV + r'\Run', 'странное имя', r'"%s\AppData\Local\Programs\runa\runa.exe" --hidden'),
          (CV + r'\Explorer\StartupApproved\Run', 'electron.app.runa', 'x'), (CV + r'\Explorer\FeatureUsage\AppSwitched', 'net.lowvisibility.runa', '1'),
          (CV + r'\Explorer\FeatureUsage\ShowJumpView', 'electron.app.runa', '1'), (CV + r'\Notifications\Settings\electron.app.runa', 'x', '1')]
KEEP = [(CV + r'\Run', 'OneDrive', r'"C:\x\OneDrive.exe"'), (CV + r'\Explorer\FeatureUsage\AppSwitched', 'other.app', '1')]
ALIEN = [r'AppData\Local\other-updater\installer.exe', r'AppData\Roaming\other\x', r'Downloads\other.exe', r'Desktop\other.lnk']


def main():
    if os.name != 'nt' or not os.path.exists(CSC):
        print('не Windows: пропускаю')
        return 0
    with tempfile.TemporaryDirectory() as t:
        exe, root = os.path.join(t, 'remove-test.exe'), os.path.join(t, 'user')
        subprocess.run([CSC, '-nologo', '-target:exe', '-define:TEST', r'-resource:remove\mz.png,mz.png', '-r:System.Windows.Forms.dll', '-r:System.Drawing.dll', '-out:' + exe, r'remove\Remove.cs'], cwd=HERE, check=True)
        for f in OURS + ALIEN:
            os.makedirs(os.path.dirname(os.path.join(root, f)), exist_ok=True)
            open(os.path.join(root, f), 'w').write('x')
        outside = os.path.join(t, 'чужая папка')
        os.makedirs(outside)
        open(os.path.join(outside, 'важное'), 'w').write('x')
        os.chmod(os.path.join(outside, 'важное'), 0o444)
        subprocess.run(['cmd', '/c', 'mklink', '/J', os.path.join(root, r'AppData\Roaming\runa\link'), outside], capture_output=True, check=True)
        for k, n, v in VALUES + KEEP:
            subprocess.run(['reg', 'add', k, '/v', n, '/d', v % root if '%s' in v else v, '/f'], capture_output=True, check=True)
        r = subprocess.run([exe, '/y'], env=dict(os.environ, RUNA_REMOVE_TEST_ROOT=root), capture_output=True, timeout=60)
        left = [f for f in OURS if os.path.exists(os.path.join(root, f))]
        lost = [f for f in ALIEN if not os.path.exists(os.path.join(root, f))]
        there = lambda k, n: subprocess.run(['reg', 'query', k, '/v', n], capture_output=True).returncode == 0
        left += [n for k, n, _ in VALUES if there(k, n)]
        lost += [n for k, n, _ in KEEP if not there(k, n)]
        try:
            open(os.path.join(outside, 'важное'), 'a').close()
            lost.append('снято «только чтение» по ссылке')
        except PermissionError:
            pass
        except FileNotFoundError:
            lost.append('стёрто по ссылке')
        os.chmod(os.path.join(outside, 'важное'), 0o666) if os.path.exists(os.path.join(outside, 'важное')) else None
        for name, bad in (('следов руны не осталось', left), ('чужие файлы целы', lost), ('код выхода 0', r.returncode)):
            print('  %s %s%s' % ('FAIL' if bad else 'ok  ', name, ' — %s' % bad if bad else ''))
        subprocess.run(['reg', 'delete', r'HKCU\Software\runa-remove-test', '/f'], capture_output=True)
        return 1 if left or lost or r.returncode else 0


if __name__ == '__main__':
    sys.exit(main())
