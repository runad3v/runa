(() => {
  for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCSessionDescription', 'RTCIceCandidate', 'WebSocket', 'WebTransport', 'EventSource'])
    try { Object.defineProperty(window, k, { value: undefined, configurable: false, writable: false }); } catch (e) {}
  if (window !== window.top || self.origin !== 'https://runa.invalid') return;
  try { delete Navigator.prototype.serviceWorker; } catch (e) {}

  const wait = new Map();
  let n = 0, hooked = null;
  const port = () => {
    const p = window.runaNet;
    if (p && hooked !== p) { hooked = p; p.onmessage = e => got(e.data); }
    return p;
  };
  const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
  const got = text => {
    let d; try { d = JSON.parse(text); } catch (e) { return; }
    const w = wait.get(d.id); if (!w) return;
    wait.delete(d.id); w.done();
    if (d.e) return w.no(new TypeError(d.e));
    w.ok(new Response(d.s === 204 || d.s === 304 ? null : unb64(d.b || ''), { status: d.s, headers: d.h || {} }));
  };
  const bodyOf = async b => {
    if (b == null) return null;
    if (typeof b === 'string') return new TextEncoder().encode(b);
    if (b instanceof Uint8Array) return b;
    if (b instanceof ArrayBuffer) return new Uint8Array(b);
    if (ArrayBuffer.isView(b)) return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    if (b instanceof Blob) return new Uint8Array(await b.arrayBuffer());
    throw new TypeError('тело запроса');
  };
  const viaTor = async (path, init) => {
    const p = port(); if (!p) throw new TypeError('нет связи');
    const h = {}; new Headers(init.headers || {}).forEach((v, k) => { h[k] = v; });
    const body = await bodyOf(init.body), id = ++n, sig = init.signal;
    if (sig && sig.aborted) throw new DOMException('прервано', 'AbortError');
    return new Promise((ok, no) => {
      const abort = () => { if (wait.delete(id)) { clearTimeout(t); no(new DOMException('прервано', 'AbortError')); } };
      const t = setTimeout(() => { if (wait.delete(id)) no(new TypeError('нет связи')); }, 120000);
      wait.set(id, { ok, no, done: () => { clearTimeout(t); if (sig) sig.removeEventListener('abort', abort); } });
      if (sig) sig.addEventListener('abort', abort);
      p.postMessage(JSON.stringify({ t: 'q', id, m: (init.method || 'GET').toUpperCase(), p: path, h, b: body ? b64(body) : null }));
    });
  };
  const real = window.fetch.bind(window);
  const runaFetch = function (input, init) {
    let u, i = init || {};
    try {
      if (input instanceof Request) { u = new URL(input.url); i = Object.assign({ method: input.method, headers: input.headers }, init || {}); }
      else u = new URL(String(input), location.href);
    } catch (e) { return real(input, init); }
    if (u.origin === location.origin && u.pathname.startsWith('/q/')) return viaTor(u.pathname + u.search, i);
    return real(input, init);
  };
  Object.defineProperty(window, 'fetch', { value: runaFetch, configurable: false, writable: false });

  const wipe = step => new Promise(ok => {
    const p = port(), id = ++n; if (!p) return ok(false);
    const t = setTimeout(() => { wait.delete(id); ok(false); }, 15000);
    wait.set(id, { ok: r => ok(r.ok), no: () => ok(false), done: () => clearTimeout(t) });
    p.postMessage(JSON.stringify({ t: 'wipe', id, step }));
  });
  window.runaNative = Object.freeze({
    wipe: step => wipe(step === 'finish' ? 'finish' : 'start'),
    note: () => { const p = port(); if (p) p.postMessage(JSON.stringify({ t: 'note' })); },
    save: (name, mime, u8) => { const p = port(); if (p) p.postMessage(JSON.stringify({ t: 'save', name: String(name || 'file'), mime: String(mime || 'application/octet-stream'), b: b64(u8) })); },
  });

  document.addEventListener('click', e => {
    const a = e.target && e.target.closest ? e.target.closest('a[download]') : null;
    if (!a || !/^(blob|data):/.test(a.href)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    real(a.href).then(r => r.blob()).then(async b => window.runaNative.save(a.getAttribute('download') || 'file', b.type, new Uint8Array(await b.arrayBuffer()))).catch(() => {});
  }, true);
})();
