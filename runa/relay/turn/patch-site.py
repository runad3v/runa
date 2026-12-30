#!/usr/bin/env python3
# Подключает сайт к ретранслятору: пишет turn-config.json и разрешает запрос паролей в CSP.
# Запуск: python3 patch-site.py <папка site> <хост https> <ip>   (идемпотентно)
import json, os, re, sys
site, host, ip = sys.argv[1:4]
assert os.path.isfile(os.path.join(site, 'session.html')), 'в папке нет session.html'
cfg = {'cred': f'https://{host}/cred',
       'urls': [f'turn:{ip}:3478?transport=udp', f'turn:{ip}:3478?transport=tcp']}
# адрес почты добавляет install-mailbox.sh; при перезаписи настроек его не теряем
try:
    old = json.load(open(os.path.join(site, 'turn-config.json')))
    if old.get('mailbox'):
        cfg['mailbox'] = old['mailbox']
except (OSError, ValueError):
    pass
json.dump(cfg, open(os.path.join(site, 'turn-config.json'), 'w'), indent=1)

pat = re.compile(r"connect-src 'self'[^;\"\n]*")
new = f"connect-src 'self' https://{host}"
for name in ('index.html', 'session.html', '_headers'):
    p = os.path.join(site, name)
    if not os.path.isfile(p):
        print('нет файла', name, '— пропускаю'); continue
    s = open(p, encoding='utf-8').read()
    s2, n = pat.subn(new, s)
    assert n >= 1, f'{name}: не нашёл connect-src'
    open(p, 'w', encoding='utf-8').write(s2)
    print(f'{name}: connect-src обновлён ({n})')
print('turn-config.json записан:', json.dumps(cfg))
