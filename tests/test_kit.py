"""runa-kit не оставляет ключей серверов на чужом компьютере: python tests/test_kit.py (только Windows)
Настоящий RunaKit.cs, коробка с выдуманными ключами и подставной tor."""
import hashlib
import hmac
import io
import os
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import time

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
CSC = r'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
TOR = r'''using System.IO;using System.Linq;using System.Threading;class T{static void Main(string[] a){
var l=File.ReadAllLines(a[1]).First(x=>x.StartsWith("Log notice file ")).Substring(16);File.WriteAllText(l,"[notice] Bootstrapped 100% (done): Done\n");Thread.Sleep(60000);}}'''
PASS = 'проба'
fails = 0


def ok(name, bad):
    global fails
    print('  %s %s%s' % ('FAIL' if bad else 'ok  ', name, ' — %s' % bad if bad else ''), flush=True)
    fails += bool(bad)


def box(path):
    b = io.BytesIO()
    with tarfile.open(fileobj=b, mode='w', format=tarfile.USTAR_FORMAT) as t:
        for n in ('runa_pochta', 'runa_vhod'):
            d = b'FAKE KEY ' + n.encode()
            i = tarfile.TarInfo(n)
            i.size = len(d)
            t.addfile(i, io.BytesIO(d))
    plain, salt, nonce = b.getvalue(), os.urandom(16), os.urandom(16)
    k = hashlib.scrypt(PASS.encode(), salt=salt, n=1 << 17, r=8, p=1, dklen=64, maxmem=1 << 28)
    ct = b''.join(bytes(x ^ y for x, y in zip(plain[i:i + 32], hmac.new(k[:32], nonce + (i // 32).to_bytes(8, 'big'), 'sha256').digest())) for i in range(0, len(plain), 32))
    body = b'RUNA-BOX2' + salt + nonce + ct
    open(path, 'wb').write(body + hmac.new(k[32:], body, 'sha256').digest())


def files(d):
    return [f for _, _, fs in os.walk(d) for f in fs]


def main():
    if os.name != 'nt' or not os.path.exists(CSC):
        print('не Windows: пропускаю')
        return 0
    t = tempfile.mkdtemp(prefix='runa-kit-test')
    kit, tmp = os.path.join(t, 'runa-kit'), os.path.join(t, 'tmp')
    os.makedirs(os.path.join(kit, 'tor')), os.makedirs(tmp)
    try:
        src = os.path.join(t, 'tor.cs')
        open(src, 'w').write(TOR)
        subprocess.run([CSC, '-nologo', '-out:' + os.path.join(kit, 'tor', 'tor.exe'), src], check=True, stdout=subprocess.DEVNULL)
        exe = os.path.join(kit, 'runa-kit.exe')
        subprocess.run([CSC, '-nologo', '-out:' + exe, os.path.join(ROOT, 'tools', 'kit', 'RunaKit.cs')], check=True, stdout=subprocess.DEVNULL)
        box(os.path.join(kit, 'секреты-серверов.box'))
        env = dict(os.environ, TMP=tmp, TEMP=tmp, RUNA_BOX_PASS=PASS)

        def start():
            p = subprocess.Popen([exe], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
            end = time.time() + 40
            while time.time() < end and 'torrc' not in files(tmp):
                time.sleep(0.3)
            time.sleep(2)
            return p

        old = os.path.join(tmp, 'runa-kit-0badc0de')
        os.makedirs(old)
        open(os.path.join(old, 'runa_vhod'), 'w').write('KEY')
        p = start()
        ok('ключи прошлого, оборванного запуска стёрты при старте', os.path.exists(old))
        ok('ключи на месте, пока программа открыта', not {'runa_pochta', 'runa_vhod'} <= set(files(tmp)))
        twin = subprocess.run([exe], env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=60)
        ok('второе окно не открывается и не стирает ключи первого', twin.returncode != 1 or 'runa_vhod' not in files(tmp))
        p.stdin.write(b'0\n')
        p.stdin.flush()
        p.communicate(timeout=30)
        ok('обычный выход: ничего не осталось', files(tmp))
        p = start()
        p.send_signal(signal.CTRL_BREAK_EVENT)
        p.communicate(timeout=30)
        ok('окно закрыли посреди работы: ничего не осталось', files(tmp))
    finally:
        time.sleep(1)
        shutil.rmtree(t, ignore_errors=True)
    return 1 if fails else 0


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    sys.exit(main())
