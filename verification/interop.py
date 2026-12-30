#!/usr/bin/env python3
"""Совместимость Python-эталона и JS из app.html: рэтчет v5 (им шифруются чаты), в обе стороны.

    python verification/interop.py      (нужны node в PATH или RUNA_NODE, сборка runa-crypto.js, kyber-py)

Конверт v4 и стего (режим картинок) убраны из приложения 2026-11-09: сверять их с JS больше не с чем.
"""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'runa', 'stegobot'))
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey  # noqa: E402
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat  # noqa: E402
from kyber_py.ml_kem import ML_KEM_768  # noqa: E402
import ratchet  # noqa: E402

fails = 0


def ok(n, c, x=''):
    global fails
    print(('  ok   ' if c else '  FAIL ') + n + (f' — {x}' if x else ''), flush=True)
    fails += 0 if c else 1


node = subprocess.Popen([os.environ.get('RUNA_NODE', 'node'), os.path.join(HERE, 'interop_node.mjs')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding='utf-8')


def js(**c):
    node.stdin.write(json.dumps(c) + '\n')
    node.stdin.flush()
    return json.loads(node.stdout.readline())


js_bundle = bytes.fromhex(json.loads(node.stdout.readline())['bundle'])
x = X25519PrivateKey.generate()
x_pub = x.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
ek, dk = ML_KEM_768.keygen()
py_bundle = x_pub + ek

print('=== рэтчет v5: первым пишет JS ===')
s = ratchet.Session.responder(x, dk)
blob = bytes.fromhex(js(op='init', bundle=py_bundle.hex(), fp='00' * 8, text='привет из js 🦔')['blob'])
ok('Python читает первое сообщение JS', s.decrypt(blob) == 'привет из js 🦔')
ok('JS читает ответ Python', js(op='dec', blob=s.encrypt('ответ из python').hex()).get('text') == 'ответ из python')
ok('цепочка продолжается', s.decrypt(bytes.fromhex(js(op='enc', text='третье')['blob'])) == 'третье')

print('\n=== рэтчет v5: первым пишет Python ===')
p = ratchet.Session.initiator(js_bundle, b'\x01' * 8)
ok('JS читает первое сообщение Python', js(op='resp', blob=p.encrypt('из python').hex()).get('text') == 'из python')
ok('Python читает ответ JS', p.decrypt(bytes.fromhex(js(op='enc', text='из js')['blob'])) == 'из js')
a, b = p.encrypt('раз'), p.encrypt('два')
ok('вне порядка между языками', js(op='dec', blob=b.hex()).get('text') == 'два' and js(op='dec', blob=a.hex()).get('text') == 'раз')
bad = bytearray(p.encrypt('подмена')); bad[-1] ^= 1
ok('подмена отвергается в JS', 'err' in js(op='dec', blob=bytes(bad).hex()))

node.stdin.close()
node.wait(5)
print('\n' + (f'ЕСТЬ ПРОБЛЕМЫ ✗ ({fails})' if fails else 'ВСЁ ВЕРНО ✓'))
sys.exit(1 if fails else 0)
