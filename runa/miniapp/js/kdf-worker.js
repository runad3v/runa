import { scryptAsync } from '../runa-crypto.js';

self.onmessage = async e => {
  const { id, pass, salt, logN, bytes } = e.data || {};
  try {
    const out = await scryptAsync(pass, salt, { N: 2 ** logN, r: 8, p: 1, dkLen: bytes, asyncTick: 500 });
    self.postMessage({ id, out }, [out.buffer]);
  } catch (err) {
    self.postMessage({ id, err: String((err && err.message) || err) });
  }
};
