'use strict';
// Обновление веб-части приложения: только через Tor, только подписанный выпуск из журнала и только с большим номером.
// Файлы качаются в releases/<v>.part, каждый сверяется с хэшем, потом папка переименовывается и становится текущей
// со следующего запуска. Связь через Tor рвётся часто: скачанное остаётся в .part, и в следующий раз качается только недостающее.
// Новый установщик (сама программа) качается так же через Tor, сверяется с подписанным описанием и ставится поверх по согласию человека.
const fs = require('fs');
const path = require('path');
const verify = require('./verify');

const SITE = 'https://lowvisibility.net/';
const DL = 'https://api.lowvisibility.net/dl/';
const AT_ONCE = 6, PIECE = [1 << 18, 1 << 20, 8 << 20];   // кусок: наименьший, первый, наибольший

// Подпись закрывает список, а список — каждый файл. Папка обновлений лежит в профиле пользователя, и любая программа с его правами
// могла бы поправить в ней скрипт: одной проверки «файл есть» мало, сверяем хэш (так же делает руна для Android).
const intact = (dir, rel) => Object.entries(rel.files).every(([f, want]) => { try { return verify.sha256(fs.readFileSync(path.join(dir, f))) === want; } catch { return false; } });

function current(userDir, bundledDir, k) {
  let best = { dir: bundledDir, rel: verify.release(k, fs.readFileSync(path.join(bundledDir, 'release.json'), 'utf8')) };
  if (!intact(bundledDir, best.rel)) throw new Error('файлы руны на этом компьютере изменены. скачай установщик заново');
  try {
    const cur = JSON.parse(fs.readFileSync(path.join(userDir, 'current.json'), 'utf8'));
    const dir = path.join(userDir, 'releases', String(cur.v));
    const rel = verify.release(k, fs.readFileSync(path.join(dir, 'release.json'), 'utf8'));
    if (rel.v === cur.v && rel.v > best.rel.v && intact(dir, rel)) best = { dir, rel };
  } catch {}
  return best;
}

async function check(fetch, userDir, k, have) {
  const get = async (url, bin) => {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(url + ' ' + r.status);
    return bin ? Buffer.from(await r.arrayBuffer()) : r.text();
  };
  const text = await get(SITE + 'release.json');
  const rel = verify.release(k, text);
  if (rel.v <= have.v) return null;
  const done = path.join(userDir, 'releases', String(rel.v));
  try { if (JSON.parse(fs.readFileSync(path.join(userDir, 'current.json'), 'utf8')).v === rel.v && fs.readFileSync(path.join(done, 'release.json'), 'utf8') === text && intact(done, rel)) return rel.v; } catch {}
  if (!have.j) throw new Error('у текущего выпуска нет журнала: обновляйся новым установщиком');
  verify.listed(await get(have.j), rel);
  const part = path.join(userDir, 'releases', rel.v + '.part');
  const same = (f, want) => { try { return verify.sha256(fs.readFileSync(path.join(part, f))) === want; } catch { return false; } };
  const left = Object.entries(rel.files);
  if (left.some(([f]) => f.includes('..') || path.isAbsolute(f))) throw new Error('странное имя файла в выпуске');
  let bad = null;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (!bad && left.length) {
      const [f, want] = left.shift();
      if (same(f, want)) continue;
      try {
        const buf = await get(SITE + f, true);
        if (verify.sha256(buf) !== want) throw new Error(f + ' не сходится с подписанным списком');
        const dst = path.join(part, f);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.writeFileSync(dst, buf);
      } catch (e) { bad = bad || e; }
    }
  }));
  if (bad) throw bad;
  fs.writeFileSync(path.join(part, 'release.json'), text);
  fs.rmSync(done, { recursive: true, force: true });
  fs.renameSync(part, done);
  fs.writeFileSync(path.join(userDir, 'current.json'), JSON.stringify({ v: rel.v }));
  for (const d of fs.readdirSync(path.join(userDir, 'releases'))) {
    if (d !== String(rel.v) && d !== String(have.v)) fs.rmSync(path.join(userDir, 'releases', d), { recursive: true, force: true });
  }
  return rel.v;
}

const newer = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

// Большой файл — кусками, с места обрыва: связь хорошая — кусок растёт, рвётся — уменьшается, иначе на медленном мосту он не дойдёт никогда.
// Верим только sha256 целого файла из подписанного описания.
async function pull(fetch, url, size, sha, dst, wait = 5000) {
  const part = dst + '.part';
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const have = () => { try { return fs.statSync(part).size; } catch { return 0; } };
  if (have() > size) fs.rmSync(part, { force: true });
  let piece = PIECE[1];
  for (let at = have(), fail = 0; at < size; at = have()) {
    const t0 = Date.now();
    try {
      const r = await fetch(url, { cache: 'no-store', headers: { Range: `bytes=${at}-${Math.min(at + piece, size) - 1}` } });
      if (r.status !== 206 && r.status !== 200) throw new Error(path.basename(dst) + ' ' + r.status);
      const b = Buffer.from(await r.arrayBuffer());
      if (!b.length) throw new Error('обрыв');
      if (r.status === 200) fs.writeFileSync(part, b); else fs.appendFileSync(part, b);
      if (r.status === 200 && b.length !== size) { fs.rmSync(part, { force: true }); throw new Error('скачанный файл не сходится с подписью'); }
      fail = 0;
      if (Date.now() - t0 < 10000) piece = Math.min(piece * 2, PIECE[2]);
    } catch (e) {
      piece = Math.max(piece >> 2, PIECE[0]);
      if (++fail >= 4) throw e;
      await new Promise(ok => setTimeout(ok, wait * fail));
    }
  }
  if (have() !== size || verify.sha256(fs.readFileSync(part)) !== sha) { fs.rmSync(part, { force: true }); throw new Error('скачанный файл не сходится с подписью'); }
  fs.renameSync(part, dst);
}

async function installer(fetch, k, dir, have) {
  const r = await fetch(DL + 'latest.sig.json', { cache: 'no-store' });
  if (!r.ok) return null;
  const d = verify.signed(k, await r.text());
  if (typeof d.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(d.version) || !newer(d.version, have)) return null;
  if (!/^runa-setup-\d+\.\d+\.\d+\.exe$/.test(d.file || '') || !/^[0-9a-f]{64}$/.test(d.sha256 || '') || !(d.size > 0 && d.size < 400e6)) throw new Error('описание установщика: формат');
  const file = path.join(dir, d.file);
  try { if (fs.statSync(file).size === d.size && verify.sha256(fs.readFileSync(file)) === d.sha256) return { v: d.version, file, sha256: d.sha256 }; } catch {}
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (/^runa-setup-/.test(f) && f !== d.file + '.part') fs.rmSync(path.join(dir, f), { force: true });
  await pull(fetch, DL + d.file, d.size, d.sha256, file);
  return { v: d.version, file, sha256: d.sha256 };
}

module.exports = { current, check, installer, newer, pull };
