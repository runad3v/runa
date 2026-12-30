'use strict';
// Tor внутри приложения: свой tor.exe, свой каталог данных, SOCKS только на 127.0.0.1.
// Режим «авто»: напрямую; если Tor не продвигается — snowflake, потом obfs4, потом meek.
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');

const MODES = ['direct', 'snowflake', 'obfs4', 'meek'], LANES = 32;
const STALL_MS = { direct: 20000 }, stallOf = mode => STALL_MS[mode] || 45000;

// Свободные порты: занимаем все сразу и отпускаем вместе. По одному система иногда выдавала один и тот же порт дважды, Tor на
// повторе не запускался, и руна зря уходила пробовать мосты.
async function freePorts(n) {
  const open = [];
  try {
    for (let i = 0; i < n; i++) open.push(await new Promise((ok, no) => { const s = net.createServer(); s.once('error', no); s.listen(0, '127.0.0.1', () => ok(s)); }));
    return open.map(s => s.address().port);
  } finally { await Promise.all(open.map(s => new Promise(ok => s.close(ok)))); }
}

// Tor на Windows читает пути из настройки и аргументов в кодировке системы (cp1251), а мы пишем utf-8: при имени пользователя
// «Мария» каталог данных уезжал в папку с кракозябрами, руна не находила cookie и не подключалась. Поэтому tor получает пути
// от своей рабочей папки — между папкой программы и папкой данных обычно только латиница (..\..\Roaming\runa\tor).
const ascii = s => /^[\x20-\x7e]*$/.test(s);
function shortPath(p) {
  try {
    const out = require('child_process').execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:RUNA_DIR).ShortPath'],
      { env: Object.assign({}, process.env, { RUNA_DIR: p }), windowsHide: true, timeout: 15000 }).toString().trim();
    return out && ascii(out) ? out : null;
  } catch { return null; }
}
function torPath(cwd, p) {
  const r = path.relative(cwd, p);
  if (r && ascii(r) && !path.isAbsolute(r)) return r;
  if (ascii(p)) return p;
  return shortPath(p) || p;
}

// data — путь для tor от рабочей папки dir (torPath)
function torrc(dir, data, port, ctl, mode, custom, lanes = []) {
  const pt = path.join(dir, 'pt'), cfg = JSON.parse(fs.readFileSync(path.join(pt, 'pt_config.json'), 'utf8'));
  const lines = [
    'DataDirectory ' + data,
    'SocksPort 127.0.0.1:' + port + ' IsolateDestAddr',
    ...lanes.map(p => 'SocksPort 127.0.0.1:' + p),          // дорожки: потоки с разных портов Tor никогда не сводит в одну цепочку
    'ControlPort 127.0.0.1:' + ctl,
    'CookieAuthentication 1',
    'CookieAuthFile ' + path.join(data, 'control_auth_cookie'),
    'ClientOnly 1',
    '__OwningControllerProcess ' + process.pid,
    'AvoidDiskWrites 1',
    'SafeLogging 1',
    'GeoIPFile ' + path.join('data', 'geoip'),
    'GeoIPv6File ' + path.join('data', 'geoip6'),
    'Log notice file ' + path.join(data, 'tor.log')
  ];
  // Tor режет эту строку по пробелам и кавычек не понимает (gitlab.torproject.org/tpo/core/tor/-/issues/40606): путь от рабочей папки.
  const lyre = path.join('pt', 'lyrebird.exe');
  const bridges = mode === 'custom' || mode === 'fresh' ? custom : mode === 'direct' ? [] : Array.isArray(cfg.bridges[mode]) ? cfg.bridges[mode] : [];
  if (bridges.length) {
    lines.push('UseBridges 1');
    lines.push('ClientTransportPlugin meek_lite,obfs4,webtunnel exec ' + lyre);
    lines.push('ClientTransportPlugin snowflake exec ' + lyre);
    for (const b of bridges) lines.push('Bridge ' + b);
  }
  return lines.join('\n') + '\n';
}

// Управляющий порт: сколько процентов прошёл Tor. Вывод в канал на Windows копится в буфере, поэтому спрашиваем сами.
function control(port, cookie) {
  let sock = null, buf = '', wait = null;
  const send = cmd => new Promise((ok, no) => {
    wait = { ok, no }; buf = '';
    sock.write(cmd + '\r\n');
  });
  return {
    async open() {
      sock = net.connect(port, '127.0.0.1');
      await new Promise((ok, no) => { sock.once('connect', ok); sock.once('error', no); });
      sock.on('data', d => {
        buf += d.toString();
        if (/^\d{3} [^\r\n]*\r\n$/m.test(buf.split(/\r\n(?=\d{3}[ -])/).pop() || '') && wait) { const w = wait; wait = null; w.ok(buf); }
      });
      sock.on('error', () => { if (wait) { const w = wait; wait = null; w.no(new Error('control')); } });
      const r = await send('AUTHENTICATE ' + fs.readFileSync(cookie).toString('hex'));
      if (!/^250/.test(r)) throw new Error('control: авторизация');
    },
    async phase() {
      const r = await send('GETINFO status/bootstrap-phase');
      const m = /PROGRESS=(\d+)[^\r\n]*SUMMARY="([^"]*)"/.exec(r);
      return m ? { pct: +m[1], text: m[2] } : null;
    },
    close() { try { sock.destroy(); } catch {} }
  };
}

function parseBridges(text) {
  return String(text || '').split(/[\r\n]+/).map(s => s.trim().replace(/^bridge\s+/i, '')).filter(s => /^[\x20-\x7e]+$/.test(s) && /^(obfs4|webtunnel|snowflake|meek_lite) \S/.test(s)).slice(0, 20);
}

function startOrder(pref, hasFresh, last) {
  if (pref === 'custom') return ['custom'];
  if (MODES.includes(pref)) return [pref];
  const all = hasFresh ? ['direct', 'fresh', 'snowflake', 'obfs4', 'meek'] : MODES;
  if (!last || !all.includes(last)) return all;
  const rest = all.filter(m => m !== last && m !== 'fresh');
  return [last, ...(hasFresh && last !== 'fresh' ? ['fresh'] : []), ...rest];
}

class Tor {
  constructor(dir, data, onStatus) { this.dir = dir; this.data = data; this.onStatus = onStatus || (() => {}); this.onLost = () => {}; this.proc = null; this.port = 0; this.lanePorts = []; }

  async startOne(mode, custom) {
    this.stop();
    fs.mkdirSync(this.data, { recursive: true });
    const [port, ctl, ...lanes] = await freePorts(LANES + 2);
    this.port = port; this.lanePorts = lanes;
    const cookie = path.join(this.data, 'control_auth_cookie'), rc = path.join(this.data, 'torrc');
    try { fs.unlinkSync(cookie); } catch {}
    if (!this.rel) this.rel = torPath(this.dir, this.data);
    fs.writeFileSync(rc, torrc(this.dir, this.rel, this.port, ctl, mode, custom, this.lanePorts));
    const proc = spawn(path.join(this.dir, 'tor.exe'), ['-f', path.join(this.rel, 'torrc')], { windowsHide: true, stdio: 'ignore', cwd: this.dir });
    this.proc = proc;
    return new Promise((ok, no) => {
      let last = Date.now(), pct = -1, done = false, c = null, busy = false;
      const fail = why => { if (done) return; done = true; clearInterval(t); if (c) c.close(); this.stop(); no(new Error(why)); };
      const t = setInterval(async () => {
        if (done) return;
        if (Date.now() - last > stallOf(mode)) return fail('нет продвижения');   // до проверки busy: управляющий порт мог замолчать посреди ответа
        if (busy) return;
        busy = true;
        try {
          if (!c) { if (!fs.existsSync(cookie)) return; c = control(ctl, cookie); await c.open(); }
          const ph = await c.phase();
          if (ph && ph.pct > pct) {
            pct = ph.pct; last = Date.now();
            this.onStatus({ mode, pct, text: ph.text });
            if (pct >= 100 && !done) { done = true; clearInterval(t); c.close(); this.watch(proc); ok(this.port); }
          }
        } catch { if (c) c.close(); c = null; }
        finally { busy = false; }
      }, 1000);
      proc.on('exit', code => fail('tor вышел (' + code + ')'));
      proc.on('error', e => fail(e.message));
    });
  }

  async start(pref, custom, fresh, last) {
    const order = startOrder(pref, (fresh || []).length > 0, last);
    let err = null;
    for (const mode of order) {
      try { const port = await this.startOne(mode, mode === 'fresh' ? fresh : custom); return { port, mode }; }
      catch (e) { err = e; this.onStatus({ mode, pct: 0, text: 'не вышло: ' + e.message, failed: true }); }
    }
    throw err || new Error('tor не запустился');
  }

  // Tor уже работал и упал сам (антивирус, нехватка памяти): stop() убирает this.proc раньше, поэтому нашу остановку не путаем
  watch(proc) {
    const gone = () => { if (this.proc !== proc) return; this.proc = null; this.port = 0; this.lanePorts = []; this.onLost(); };
    if (typeof proc.exitCode === 'number' || proc.signalCode) setImmediate(gone); else proc.once('exit', gone);
  }

  stop() { if (this.proc) { try { this.proc.kill(); } catch {} this.proc = null; } this.port = 0; this.lanePorts = []; }
}

const pause = fails => Math.min(60000 * 2 ** Math.min(fails, 4), 600000);

module.exports = { Tor, MODES, LANES, parseBridges, torrc, torPath, startOrder, stallOf, freePorts, pause };
