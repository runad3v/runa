'use strict';
// Запросы к почте по адресу .onion. Chromium не умеет входить в SOCKS с паролем, а порты Tor на 127.0.0.1 открыты любой программе
// этого компьютера: без входа её соединение могло попасть в ту же цепочку, что и чат. Поэтому ходим сами: у каждой дорожки свой
// случайный логин и пароль на один запуск, а Tor никогда не сводит в одну цепочку соединения с разными логинами.
const crypto = require('crypto');
const http = require('http');
const net = require('net');

const WAIT_MS = 100000, MAX_REPLY = 8 * 1024 * 1024;

function socks(port, user, pass, host, hostPort) {
  return new Promise((ok, no) => {
    const s = net.connect(port, '127.0.0.1');
    let buf = Buffer.alloc(0), step = 0;
    const fail = e => { s.destroy(); no(e instanceof Error ? e : new Error(e)); };
    s.setTimeout(WAIT_MS, () => fail('tor не ответил'));
    s.once('error', fail); s.once('close', () => fail('tor закрыл соединение'));
    s.once('connect', () => s.write(Buffer.from([5, 1, 2])));
    const onData = d => {
      buf = Buffer.concat([buf, d]);
      if (step === 0 && buf.length >= 2) {
        if (buf[0] !== 5 || buf[1] !== 2) return fail('tor не принял вход с паролем');
        buf = buf.subarray(2); step = 1;
        const u = Buffer.from(user), p = Buffer.from(pass);
        s.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([p.length]), p]));
      }
      if (step === 1 && buf.length >= 2) {
        if (buf[1] !== 0) return fail('tor не принял пароль');
        buf = buf.subarray(2); step = 2;
        const h = Buffer.from(host);
        s.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([hostPort >> 8, hostPort & 255])]));
      }
      if (step === 2 && buf.length >= 5) {
        if (buf[1] !== 0) return fail('tor: нет пути к почте (' + buf[1] + ')');
        const need = 6 + (buf[3] === 1 ? 4 : buf[3] === 4 ? 16 : 1 + buf[4]);
        if (buf.length < need) return;
        s.removeListener('data', onData); s.removeAllListeners('close'); s.removeListener('error', fail); s.setTimeout(0);
        if (buf.length > need) s.unshift(buf.subarray(need));
        ok(s);
      }
    };
    s.on('data', onData);
  });
}

class Lanes {
  constructor(ports) {
    this.agents = ports.map(port => {
      const user = crypto.randomBytes(16).toString('hex'), pass = crypto.randomBytes(16).toString('hex');
      const agent = new http.Agent({ keepAlive: true, maxSockets: 6 });
      agent.createConnection = (o, done) => { socks(port, user, pass, o.host, +o.port || 80).then(s => done(null, s), done); };
      return agent;
    });
  }

  // headers — уже очищенный набор (headers.js). Почта могла закрыть простаивавшее соединение: тогда один раз повторяем по новому
  fetch(lane, url, o) { return this.once(lane, url, o).catch(e => { if (e.stale) return this.once(lane, url, o); throw e; }); }

  once(lane, url, { method = 'GET', headers, body, agentName }) {
    const agent = this.agents[lane];
    return new Promise((ok, no) => {
      let answered = false;
      const h = { 'user-agent': agentName, accept: '*/*' };
      for (const [k, v] of headers) h[k] = v;
      if (body) h['content-length'] = body.byteLength;
      const req = http.request(url, { method, headers: h, agent, timeout: WAIT_MS }, res => {
        answered = true;
        const parts = []; let size = 0;
        res.on('data', d => { size += d.length; if (size > MAX_REPLY) req.destroy(new Error('слишком большой ответ почты')); else parts.push(d); });
        res.on('end', () => ok({ status: res.statusCode, headers: new Headers(Object.entries(res.headers).map(([k, v]) => [k, String(v)])), body: Buffer.concat(parts) }));
        res.on('error', no);
      });
      req.on('timeout', () => req.destroy(new Error('почта не ответила')));
      const whole = setTimeout(() => req.destroy(new Error('почта отвечает слишком долго')), Lanes.WHOLE_MS);
      req.on('close', () => clearTimeout(whole));
      req.on('upgrade', (res, s) => { s.destroy(); no(new Error('странный ответ почты')); });
      req.on('error', e => { e.stale = !answered && req.reusedSocket && !this.closed && e.code === 'ECONNRESET'; no(e); });
      req.end(body ? Buffer.from(body) : undefined);
    });
  }

  close() { this.closed = true; for (const a of this.agents) a.destroy(); }
}

Lanes.WHOLE_MS = 180000;

module.exports = { Lanes, socks, MAX_REPLY };
