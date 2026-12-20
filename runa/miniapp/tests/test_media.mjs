// Очистка метаданных: настоящие файлы с метаданными (их делает tests/media_fixtures.py на Pillow, zipfile, wave)
// → js/media.js → проверка, что секрет исчез, а файл открывается и содержимое то же. Нужен Python с Pillow (RUNA_PY).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const M = await import(pathToFileURL(path.join(here, '..', 'js', 'media.js')).href);
const py = process.env.RUNA_PY || 'python3';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runa-media-'));
let fails = 0;
const ok = (n, c, x = '') => { console.log((c ? '  ok   ' : '  FAIL ') + n + (x ? ' — ' + x : '')); if (!c) fails++; };
const SECRET = 'SECRET-Ivan-Petrov';
const latin = b => new TextDecoder('windows-1252').decode(b);
const hasSecret = b => latin(b).includes(SECRET) || new TextDecoder().decode(b).includes(SECRET);
const read = n => new Uint8Array(fs.readFileSync(path.join(dir, n)));
const write = (n, b) => fs.writeFileSync(path.join(dir, n), b);
const clean = n => n.replace(/\.(\w+)$/, '.clean.$1');
const te = new TextEncoder();

try {
  execFileSync(py, [path.join(here, 'media_fixtures.py'), 'make', dir]);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  console.log('=== 1. распознаём по содержимому ===');
  const want = { 'photo.jpg': 'jpeg', 'shot.png': 'png', 'pic.webp': 'webp', 'anim.gif': 'gif', 'clip.mp4': 'mp4', 'rec.webm': 'webm', 'song.mp3': 'mp3',
    'track.flac': 'flac', 'voice.wav': 'wav', 'note.ogg': 'ogg', 'doc.pdf': 'pdf', 'report.docx': 'docx', 'table.xlsx': 'xlsx', 'pack.zip': 'zip', 'logo.svg': 'svg', 'notes.txt': 'text', 'raw.bin': 'bin', 'deep.pdf': 'pdf', 'bundle.zip': 'zip', 'mixed.zip': 'zip' };
  for (const [n, t] of Object.entries(want)) ok(n + ' → ' + t, M.sniff(read(n)).t === t, M.sniff(read(n)).t);

  console.log('\n=== 2. секрет не переживает очистку ===');
  const out = {};
  for (const n of Object.keys(want)) {
    const src = read(n);
    let r; try { r = await M.cleanBytes(src); } catch (e) { ok(n + ': очистка не упала', false, e.message); continue; }
    out[n] = r; write(clean(n), r.bytes);
    if (!['report.docx', 'table.xlsx', 'pack.zip', 'deep.pdf', 'bundle.zip', 'mixed.zip'].includes(n)) ok(n + ': ' + r.level, !hasSecret(r.bytes) || n === 'raw.bin', r.note);
  }
  ok('исходники и правда с секретом', ['photo.jpg', 'shot.png', 'pic.webp', 'anim.gif', 'clip.mp4', 'rec.webm', 'song.mp3', 'track.flac', 'voice.wav', 'note.ogg', 'doc.pdf', 'logo.svg'].every(n => hasSecret(read(n))));
  ok('уровни честные: pdf — «частично», незнакомое — «не чистили», архив с понятным содержимым — «чисто»', out['doc.pdf'].level === 'partial' && out['pack.zip'].level === 'clean' && out['raw.bin'].level === 'none' && out['photo.jpg'].level === 'clean' && out['report.docx'].level === 'clean');

  console.log('\n=== 2б. pdf: сжатые блоки и фото внутри ===');
  const dp = out['deep.pdf'], dp0 = read('deep.pdf');
  ok('в исходнике секрет не виден простым поиском (он в сжатых блоках и в фото)', latin(dp0).split(SECRET).length - 1 === 3, String(latin(dp0).split(SECRET).length - 1));
  ok('размер файла тот же: таблица смещений не сломана', dp.bytes.length === dp0.length);
  ok('секрета нет и в открытом виде', !hasSecret(dp.bytes));
  const deep = await M.stripPdf(dp0);
  ok('блок с длиной-ссылкой не тронут, и об этом сказано', deep.left === 1 && dp.level === 'partial' && /не поддалась/.test(dp.note), dp.note);
  ok('повторная очистка ничего не меняет', (await M.stripPdf(dp.bytes)).bytes.every((v, i) => v === dp.bytes[i]));
  const locked = await M.cleanBytes(te.encode('%PDF-1.6\n1 0 obj\n<< /Author (x) >>\nendobj\ntrailer\n<< /Encrypt 5 0 R /Root 1 0 R >>\n%%EOF\n'));
  ok('pdf под паролем: честно «частично» и сказано почему', locked.level === 'partial' && /под паролем/.test(locked.note));
  // JPEG с меткой Adobe (так хранят RGB и CMYK): заголовок JFIF не добавляется, иначе цвета прочлись бы неверно
  const soi = [0xff, 0xd8], adobe = [0xff, 0xee, 0, 14, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, 0], exifSeg = [0xff, 0xe1, 0, 10, 0x45, 0x78, 0x69, 0x66, 0, 0, 1, 2], eoi = [0xff, 0xd9];
  const aj = M.stripJpeg(Uint8Array.from([...soi, ...exifSeg, ...adobe, ...eoi]), false);
  ok('jpeg с меткой Adobe: exif убран, jfif не добавлен, метка на месте', aj.length === 2 + 16 + 2 && aj[3] === 0xee);
  const pj = M.stripJpeg(Uint8Array.from([...soi, ...exifSeg, ...eoi]), false);
  ok('обычный jpeg: jfif ставится, как раньше', pj[3] === 0xe0 && pj.length === 2 + 18 + 2);

  console.log('\n=== 2в. архив: вложенные файлы чистятся как отдельные ===');
  const bz = out['bundle.zip'], mz = out['mixed.zip'];
  ok('архив из понятных файлов — «чисто», с числом файлов', bz.level === 'clean' && /очищены \(5\)/.test(bz.note), bz.note);
  ok('архив с незнакомым файлом и pdf — «частично», по счёту', mz.level === 'partial' && /очищено 1, частично 1, не очищено 1/.test(mz.note), mz.note);
  // архив в архиве: чистим; глубже двух уровней не идём и говорим об этом
  async function mkzip(name, data) {                          // архив из одного файла без сжатия, руками
    const nm = te.encode(name), crc = M.crc32(data), lh = new Uint8Array(30 + nm.length), cd = new Uint8Array(46 + nm.length), end = new Uint8Array(22), dv = b => new DataView(b.buffer);
    dv(lh).setUint32(0, 0x504b0304); dv(lh).setUint16(4, 20, true); dv(lh).setUint32(14, crc, true); dv(lh).setUint32(18, data.length, true); dv(lh).setUint32(22, data.length, true); dv(lh).setUint16(26, nm.length, true); lh.set(nm, 30);
    dv(cd).setUint32(0, 0x504b0102); dv(cd).setUint16(6, 20, true); dv(cd).setUint32(16, crc, true); dv(cd).setUint32(20, data.length, true); dv(cd).setUint32(24, data.length, true); dv(cd).setUint16(28, nm.length, true); cd.set(nm, 46);
    dv(end).setUint32(0, 0x504b0506); dv(end).setUint16(8, 1, true); dv(end).setUint16(10, 1, true); dv(end).setUint32(12, cd.length, true); dv(end).setUint32(16, lh.length + data.length, true);
    const o = new Uint8Array(lh.length + data.length + cd.length + 22); o.set(lh, 0); o.set(data, lh.length); o.set(cd, lh.length + data.length); o.set(end, lh.length + data.length + cd.length); return o;
  }
  const jpgWithExif = read('photo.jpg');
  const l1 = await mkzip('a.jpg', jpgWithExif), l2 = await mkzip('l1.zip', l1), l3 = await mkzip('l2.zip', l2);
  ok('образец и правда с секретом', hasSecret(l2) && hasSecret(l3));
  const r2 = await M.cleanBytes(l2), r3 = await M.cleanBytes(l3);
  ok('архив в архиве: дошли до фото', r2.level === 'clean' && !hasSecret(r2.bytes), r2.note);
  ok('три архива друг в друге: глубже не идём, уровень «частично»', r3.level === 'partial' && hasSecret(r3.bytes), r3.note);


  console.log('\n=== 3. jpeg: хвост, миниатюра, поворот ===');
  const j = out['photo.jpg'].bytes;
  ok('после конца картинки ничего (Motion Photo отрезан)', j[j.length - 2] === 0xff && j[j.length - 1] === 0xd9 && !latin(j).includes('ftypmp42'));
  ok('ни ICC, ни XMP, ни комментария', !latin(j).includes('ICC ') && !latin(j).includes('http://ns.adobe.com'));
  ok('повторная очистка ничего не меняет', M.stripJpeg(j).length === j.length);

  console.log('\n=== 4. видео и звук: размер тот же, кадры целы ===');
  const v0 = read('clip.mp4'), v = out['clip.mp4'].bytes, { voff, vlen } = meta.mp4;
  ok('mp4: тот же размер (смещения целы)', v.length === v0.length);
  ok('mp4: кадры видео не тронуты', v.subarray(voff, voff + vlen).every(x => x === 0x11));
  ok('mp4: координаты в дорожке-метаданных занулены', !latin(v).includes('+55.7558'));
  ok('mp4: даты в mvhd — нули', (() => { const i = latin(v).indexOf('mvhd'); return v.subarray(i + 8, i + 16).every(x => x === 0); })());
  const w = out['rec.webm'].bytes;
  ok('webm: тот же размер и читается снова', w.length === read('rec.webm').length && M.stripWebm(w).length === w.length);
  ok('webm: кадры на месте', latin(w).includes(String.fromCharCode(0x22).repeat(300)));
  const mp3 = out['song.mp3'].bytes;
  ok('mp3: остались ровно кадры', Buffer.from(mp3).toString('hex') === meta.mp3.frames);
  const fl = out['track.flac'].bytes;
  ok('flac: STREAMINFO последний блок, кадры целы', fl[4] === 0x80 && Buffer.from(fl).subarray(42).every(x => x === 0xff || x === 0xf8 || x === 0x44));
  ok('ogg: тот же размер', out['note.ogg'].bytes.length === read('note.ogg').length);
  const pdf = out['doc.pdf'].bytes, pdf0 = read('doc.pdf');
  ok('pdf: тот же размер (xref цел)', pdf.length === pdf0.length && latin(pdf).indexOf('xref') === latin(pdf0).indexOf('xref'));
  ok('pdf: программа, дата, id затёрты', !latin(pdf).includes('Microsoft Word') && !latin(pdf).includes('D:2026') && !latin(pdf).includes('0123456789ABCDEF'));

  console.log('\n=== 5. открывается и выглядит так же (проверяет Python) ===');
  const res = JSON.parse(execFileSync(py, [path.join(here, 'media_fixtures.py'), 'check', dir]).toString());
  for (const [k, val] of Object.entries(res)) ok(k, val === true);

  console.log('\n=== 6. имена файлов ===');
  const jp = M.sniff(read('photo.jpg'));
  ok('имя камеры с датой → «фото.jpg»', M.niceName('IMG_20261110_142233.jpg', jp) === 'фото.jpg' && M.niceName('PXL_20261110_142233123.jpg', jp) === 'фото.jpg' && M.niceName('Screenshot 2026-11-10 at 14.22.33.png', M.sniff(read('shot.png'))) === 'фото.png');
  ok('обычное имя остаётся', M.niceName('отчёт по физике.pdf', M.sniff(read('doc.pdf'))) === 'отчёт по физике.pdf');
  let threw = false; try { await M.cleanBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x40, 1, 2])); } catch (e) { threw = e.name === 'CleanError'; }
  ok('битый jpeg: ошибка, а не «чистый» мусор', threw);
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log('\n' + (fails ? 'ЕСТЬ ПРОБЛЕМЫ ✗ (' + fails + ')' : 'ВСЁ ВЕРНО ✓'));
process.exit(fails ? 1 : 0);
