'use strict';
// Свежие мосты у Tor Project (moat/circumvention/settings — как Tor Browser), через уже подключённый Tor.
// Страна ru: руна делается для России. Берём webtunnel и obfs4, новые сверху, до 8, раз в сутки.
const { parseBridges } = require('./tor');

const API = 'https://bridges.torproject.org/moat/circumvention/settings';
const DAY = 24 * 3600e3, KEEP = 8;

async function fetchFresh(fetch, old) {
  const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/vnd.api+json' }, body: JSON.stringify({ country: 'ru', transports: ['webtunnel', 'obfs4'] }) });
  if (!r.ok) throw new Error('мосты: ' + r.status);
  const d = await r.json(), got = [];
  for (const s of (d && d.settings) || []) for (const b of (s && s.bridges && s.bridges.bridge_strings) || []) got.push(b);
  const fresh = parseBridges(got.join('\n'));
  fresh.sort((a, b) => (a.startsWith('webtunnel') ? 0 : 1) - (b.startsWith('webtunnel') ? 0 : 1));
  if (!fresh.length) throw new Error('мосты: пустой ответ');
  return [...new Set([...fresh, ...(old || [])])].slice(0, KEEP);
}

const due = f => !f || !Array.isArray(f.list) || !f.list.length || Date.now() - (f.at || 0) > DAY;

module.exports = { fetchFresh, due, DAY };
