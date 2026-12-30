// runa: подготовка файлов к отправке. Всё происходит на устройстве, до шифрования.
// Фото пересжимается (из картинки не переживает ничего, кроме пикселей). У остальных форматов метаданные вырезаются
// по структуре файла: место съёмки, устройство, программа, автор, даты, пути, миниатюры, хвосты после конца файла.
// Где формат знаком не до конца (pdf, архивы) или незнаком вовсе, это честно говорится до отправки.
// Чистые функции (без DOM) проверяет tests/test_media.mjs; работа с картинками и видео — только в браузере.

const te = new TextEncoder(), td = new TextDecoder();
const cat = (...a) => { let n = 0; for (const x of a) n += x.length; const o = new Uint8Array(n); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));
const be16 = (b, o) => (b[o] << 8) | b[o + 1];
const be32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const le16 = (b, o) => b[o] | (b[o + 1] << 8);
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216;
const put32le = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; };
const put32be = (b, o, v) => { b[o] = (v >>> 24) & 255; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; };
export class CleanError extends Error { constructor(m) { super(m); this.name = 'CleanError'; } }
const bad = what => { throw new CleanError('файл повреждён или необычный (' + what + ')'); };

// ---------- что это за файл: только по содержимому, не по имени и не по слову браузера ----------
const ISO_BRANDS = { heic: 'heic', heix: 'heic', hevc: 'heic', heim: 'heic', heis: 'heic', hevm: 'heic', hevs: 'heic', mif1: 'heif', msf1: 'heif', avif: 'avif', avis: 'avif', 'qt  ': 'mov', 'M4A ': 'm4a', 'M4B ': 'm4a', 'M4P ': 'm4a', 'f4a ': 'm4a' };
export const TYPES = {
  jpeg: ['image/jpeg', 'jpg', 'image'], png: ['image/png', 'png', 'image'], gif: ['image/gif', 'gif', 'image'], webp: ['image/webp', 'webp', 'image'],
  heic: ['image/heic', 'heic', 'image'], heif: ['image/heif', 'heif', 'image'], avif: ['image/avif', 'avif', 'image'], bmp: ['image/bmp', 'bmp', 'image'], tiff: ['image/tiff', 'tiff', 'image'],
  mp4: ['video/mp4', 'mp4', 'video'], mov: ['video/quicktime', 'mov', 'video'], '3gp': ['video/3gpp', '3gp', 'video'], webm: ['video/webm', 'webm', 'video'],
  m4a: ['audio/mp4', 'm4a', 'audio'], mp3: ['audio/mpeg', 'mp3', 'audio'], ogg: ['audio/ogg', 'ogg', 'audio'], flac: ['audio/flac', 'flac', 'audio'], wav: ['audio/wav', 'wav', 'audio'],
  pdf: ['application/pdf', 'pdf', 'doc'], docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx', 'doc'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx', 'doc'], pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx', 'doc'],
  odt: ['application/vnd.oasis.opendocument.text', 'odt', 'doc'], ods: ['application/vnd.oasis.opendocument.spreadsheet', 'ods', 'doc'], odp: ['application/vnd.oasis.opendocument.presentation', 'odp', 'doc'],
  epub: ['application/epub+zip', 'epub', 'doc'], svg: ['image/svg+xml', 'svg', 'doc'], zip: ['application/zip', 'zip', 'archive'], text: ['text/plain', 'txt', 'text'], bin: ['application/octet-stream', 'bin', 'other'],
};
// сколько пикселей развернёт декодер: килобайтный файл может оказаться картинкой в гигабайты и уронить вкладку. Читаем только заголовок
export function pixels(b) {
  const t = sniff(b).t, le24 = o => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
  if (t === 'png') return b.length < 24 ? 0 : be32(b, 16) * be32(b, 20);
  if (t === 'gif') {
    let p = 13 + (b[10] & 128 ? 3 << ((b[10] & 7) + 1) : 0), n = le16(b, 6) * le16(b, 8);
    while (b[p] === 0x21) { p += 2; while (b[p]) p += b[p] + 1; p++; }
    if (b[p] === 0x2c && p + 9 < b.length) n = Math.max(n, le16(b, p + 5) * le16(b, p + 7));   // первый кадр бывает больше объявленного экрана
    return n;
  }
  if (t === 'webp') {
    const c = ascii(b, 12, 4);
    if (b.length < 30) return 0;
    if (c === 'VP8X') return (le24(24) + 1) * (le24(27) + 1);
    if (c === 'VP8L') { const v = le32(b, 21); return ((v & 0x3fff) + 1) * (((v >>> 14) & 0x3fff) + 1); }
    return (le16(b, 26) & 0x3fff) * (le16(b, 28) & 0x3fff);
  }
  if (t === 'jpeg') for (let p = 2; p + 9 < b.length;) {
    if (b[p] !== 0xff) { p++; continue; }
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0 || m === 1 || (m >= 0xd0 && m <= 0xd9)) { p += 2; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return be16(b, p + 5) * be16(b, p + 7);
    p += 2 + Math.max(2, be16(b, p + 2));
  }
  return 0;
}
export const PIC_MAX = 50e6, THUMB_MAX = 4e6;
const unb = s => { try { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); } catch { return new Uint8Array(0); } };
export const smallPic = uri => { const b = unb(uri.slice(uri.indexOf(',') + 1)); return sniff(b).t === 'jpeg' && pixels(b) <= THUMB_MAX; };   // браузер смотрит на содержимое, а не на подпись image/jpeg
function zipKind(b) {
  const names = zipNames(b);
  if (!names) return 'zip';
  if (names.includes('[Content_Types].xml')) return names.some(n => n.startsWith('word/')) ? 'docx' : names.some(n => n.startsWith('xl/')) ? 'xlsx' : names.some(n => n.startsWith('ppt/')) ? 'pptx' : 'zip';
  if (names[0] === 'mimetype') {
    const m = ascii(b, 30 + le16(b, 26) + le16(b, 28), 60);
    for (const [k, v] of [['odt', 'opendocument.text'], ['ods', 'opendocument.spreadsheet'], ['odp', 'opendocument.presentation'], ['epub', 'epub+zip']]) if (m.includes(v)) return k;
  }
  return 'zip';
}
function looksText(b) {
  const n = Math.min(b.length, 65536);
  for (let i = 0; i < n; i++) { const c = b[i]; if (c === 0 || (c < 9) || (c > 13 && c < 32 && c !== 27)) return false; }
  try { new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(0, n - (n === b.length ? 0 : 4))); return true; } catch { return false; }
}
// конец всех ID3v2 подряд от начала файла
function id3End(b) {
  let s = 0;
  while (b.length - s > 10 && ascii(b, s, 3) === 'ID3') s += 10 + ((b[s + 6] & 127) << 21 | (b[s + 7] & 127) << 14 | (b[s + 8] & 127) << 7 | (b[s + 9] & 127)) + (b[s + 5] & 0x10 ? 10 : 0);
  return Math.min(s, b.length);
}
export function sniff(b) {
  let t = 'bin';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) t = 'jpeg';
  else if (b.length >= 8 && be32(b, 0) === 0x89504e47 && be32(b, 4) === 0x0d0a1a0a) t = 'png';
  else if (b.length >= 6 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) t = 'gif';
  else if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF') t = { WEBP: 'webp', WAVE: 'wav' }[ascii(b, 8, 4)] || 'bin';
  else if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp') {
    const brand = ascii(b, 8, 4), compat = ascii(b, 16, Math.max(0, Math.min(be32(b, 0), 64) - 16));
    t = ISO_BRANDS[brand] || (brand.startsWith('3g') ? '3gp' : 'mp4');
    if (t === 'heif' && compat.includes('avif')) t = 'avif';
    if (t === 'heif' && compat.includes('heic')) t = 'heic';
  }
  else if (b.length >= 4 && be32(b, 0) === 0x1a45dfa3) t = 'webm';
  else if (b.length >= 4 && ascii(b, 0, 4) === 'fLaC') t = 'flac';
  else if (b.length >= 4 && ascii(b, 0, 4) === 'OggS') t = 'ogg';
  else if (b.length >= 10 && ascii(b, 0, 3) === 'ID3') { const e = id3End(b); t = ascii(b, e, Math.max(0, Math.min(4, b.length - e))) === 'fLaC' ? 'flac' : 'mp3'; }
  else if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe6) === 0xe2) t = 'mp3';
  else if (b.length >= 5 && ascii(b, 0, 5) === '%PDF-') t = 'pdf';
  else if (b.length >= 4 && be32(b, 0) === 0x504b0304) t = zipKind(b);
  else if (b.length >= 2 && ascii(b, 0, 2) === 'BM') t = 'bmp';
  else if (b.length >= 4 && (be32(b, 0) === 0x49492a00 || be32(b, 0) === 0x4d4d002a)) t = 'tiff';
  else if (looksText(b)) t = /<svg[\s>]/i.test(td.decode(b.subarray(0, 4096))) ? 'svg' : 'text';
  const [mime, ext, group] = TYPES[t];
  return { t, mime, ext, group };
}

// ---------- JPEG ----------
// Оставляем только то, без чего картинку не нарисовать: таблицы, кадр, скан. Всё APPn (EXIF с GPS и миниатюрой,
// XMP, ICC, MPF с «вторыми» картинками, IPTC, Photoshop), комментарии и всё после конца картинки (Motion Photo — целое
// видео, хвосты Samsung) — вон. Поворот из EXIF сохраняем отдельной крошечной записью, иначе фото ляжет на бок.
const JFIF = Uint8Array.of(0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0);
function exifOrientation(seg) {                               // seg: FF E1 len "Exif\0\0" TIFF…
  if (seg.length < 18 || ascii(seg, 4, 6) !== 'Exif\0\0') return 1;
  const t = seg.subarray(10), le = t[0] === 0x49;
  const g16 = o => (le ? le16(t, o) : be16(t, o)), g32 = o => (le ? le32(t, o) : be32(t, o));
  if (t.length < 8) return 1;
  const ifd = g32(4); if (ifd + 2 > t.length) return 1;
  const n = g16(ifd);
  for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (e + 12 > t.length) break; if (g16(e) === 0x0112) { const v = g16(e + 8); return v >= 1 && v <= 8 ? v : 1; } }
  return 1;
}
const orientSeg = v => Uint8Array.of(0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, v, 0, 0, 0, 0, 0, 0);
export function stripJpeg(b, keepOrientation = true) {
  if (b[0] !== 0xff || b[1] !== 0xd8) bad('jpeg');
  const out = [b.subarray(0, 2)]; let i = 2, orient = 1, end = false, jfif = false, adobe = false;
  while (i < b.length - 1) {
    if (b[i] !== 0xff) bad('jpeg: маркер');
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd9) { out.push(b.subarray(i, i + 2)); end = true; break; }
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) { out.push(b.subarray(i, i + 2)); i += 2; continue; }
    if (i + 4 > b.length) bad('jpeg: обрыв');
    const len = be16(b, i + 2), next = i + 2 + len;
    if (len < 2 || next > b.length) bad('jpeg: длина');
    if (m === 0xda) {                                         // скан: заголовок и сжатые данные до следующего маркера
      let j = next;
      while (j < b.length - 1 && !(b[j] === 0xff && b[j + 1] !== 0 && !(b[j + 1] >= 0xd0 && b[j + 1] <= 0xd7))) j++;
      if (j >= b.length - 1) j = b.length;
      out.push(b.subarray(i, j)); i = j; continue;
    }
    if (m === 0xe1) { const v = exifOrientation(b.subarray(i, next)); if (v > 1) orient = v; }
    const isAdobe = m === 0xee && ascii(b, i + 4, 5) === 'Adobe';
    if (isAdobe) adobe = true;
    if (m === 0xe0 && ascii(b, i + 4, 4) === 'JFIF') jfif = true;
    const keep = (m >= 0xc0 && m <= 0xcf && m !== 0xc8) || m === 0xdb || m === 0xdd || isAdobe;
    if (keep) out.push(b.subarray(i, next));
    i = next;
  }
  if (!end) out.push(Uint8Array.of(0xff, 0xd9));              // обрезанный файл: закрываем сами
  // Заголовок JFIF (без миниатюры) ставим всегда, кроме одного случая: у картинки метка Adobe, а своего JFIF не было.
  // Там цвета задаёт метка Adobe, и с добавленным JFIF часть программ прочла бы её иначе (RGB как YCbCr): цвета бы поплыли.
  const head = jfif || !adobe ? [JFIF] : [];
  if (keepOrientation && orient > 1) head.push(orientSeg(orient));
  out.splice(1, 0, ...head);
  return cat(...out);
}

// ---------- PNG: только чанки, нужные для картинки и анимации; текст, время, eXIf, ICC и хвост после IEND — вон ----------
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'bKGD', 'acTL', 'fcTL', 'fdAT', 'CgBI']);
// r.partial — в файле осталось что-то, чего руна не знает: «чисто» про него говорить нельзя
export function stripPng(b, r = {}) {
  const out = [b.subarray(0, 8)]; let i = 8, end = false;
  while (i + 12 <= b.length) {
    const n = be32(b, i), type = ascii(b, i + 4, 4), next = i + 12 + n;
    if (next > b.length || !/^[A-Za-z]{4}$/.test(type)) bad('png');
    if (type === 'IEND') { out.push(b.subarray(i, next)); end = true; break; }
    if (PNG_KEEP.has(type)) out.push(b.subarray(i, next));
    else if (type.charCodeAt(0) < 97) { out.push(b.subarray(i, next)); r.partial = true; }   // неизвестный обязательный чанк: без него не нарисовать
    i = next;
  }
  if (!end) bad('png: нет конца');
  return cat(...out);
}

// ---------- WebP (RIFF): без EXIF, XMP и ICC, флаги VP8X поправлены ----------
function webpFrame(c, n) {                                    // кадр анимации — тоже набор блоков: чужие вон
  const keep = [c.slice(0, 24)], end = Math.min(8 + n, c.length);
  for (let i = 24; i + 8 <= end;) {
    const len = le32(c, i + 4), next = i + 8 + len + (len & 1);
    if (i + 8 + len > end) bad('webp: кадр');
    if (['VP8 ', 'VP8L', 'ALPH'].includes(ascii(c, i, 4))) keep.push(c.slice(i, Math.min(next, c.length)));
    i = next;
  }
  const o = cat(...keep); put32le(o, 4, o.length - 8); return o;
}
export function stripWebp(b) {
  const keep = []; let i = 12;
  while (i + 8 <= b.length) {
    const id = ascii(b, i, 4), n = le32(b, i + 4), next = i + 8 + n + (n & 1);
    if (i + 8 + n > b.length) bad('webp');
    if (['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF'].includes(id)) {
      let c = b.slice(i, Math.min(next, b.length));
      if (id === 'VP8X') c[8] &= ~(0x20 | 0x08 | 0x04);        // ICC, EXIF, XMP
      if (id === 'ANMF') c = webpFrame(c, n);
      keep.push(c);
    }
    i = next;
  }
  const body = cat(te.encode('WEBP'), ...keep), head = cat(te.encode('RIFF'), new Uint8Array(4));
  put32le(head, 4, body.length);
  return cat(head, body);
}

// ---------- GIF: без комментариев и чужих блоков приложений (XMP), только кадры и повтор анимации ----------
export function stripGif(b) {
  if (b.length < 13) bad('gif');
  const out = []; let i = 13;
  if (b[10] & 0x80) i += 3 * (1 << ((b[10] & 7) + 1));
  out.push(b.subarray(0, i));
  const blocks = j => { while (j < b.length && b[j]) j += b[j] + 1; return j + 1; };
  while (i < b.length) {
    const c = b[i];
    if (c === 0x3b) { out.push(Uint8Array.of(0x3b)); return cat(...out); }
    if (c === 0x2c) {
      let j = i + 10; if (j > b.length) bad('gif');
      if (b[i + 9] & 0x80) j += 3 * (1 << ((b[i + 9] & 7) + 1));
      j = blocks(j + 1);
      out.push(b.subarray(i, j)); i = j; continue;
    }
    if (c === 0x21) {
      const label = b[i + 1], j = blocks(i + 2);
      const app = label === 0xff && b[i + 2] === 11 ? ascii(b, i + 3, 11) : '';
      if (label === 0xf9 || label === 0x01 || app === 'NETSCAPE2.0' || app === 'ANIMEXTS1.0') out.push(b.subarray(i, j));
      i = j; continue;
    }
    bad('gif: блок');
  }
  out.push(Uint8Array.of(0x3b));
  return cat(...out);
}

// ---------- MP4 / MOV / M4A / 3GP / HEIF-контейнер: метаданные «гасим» на месте ----------
// Размер файла и все смещения не меняются: ненужная коробка становится 'free' с нулями внутри. Так гаснут
// udta (место ©xyz, телефон, программа), meta (ключи Apple: location, make, model, software, creationdate), uuid (XMP),
// дорожки-метаданные (GPS GoPro, движение камеры, Apple mebx) — и их данные в mdat тоже зануляются.
// Даты создания в mvhd/tkhd/mdhd — нули. Имена обработчиков (hdlr) — нули.
// Оставляем только то, что знаем: видео и звук. Субтитры тоже гаснут: дроны пишут в них координаты.
const AV_HANDLERS = new Set(['vide', 'soun']);
const ISO_KEEP = {
  '': ['ftyp', 'styp', 'moov', 'moof', 'mdat', 'sidx', 'ssix', 'mfra', 'wide', 'pdin'],
  moov: ['mvhd', 'trak', 'mvex'], trak: ['tkhd', 'mdia', 'edts', 'tref', 'tapt'], mdia: ['mdhd', 'hdlr', 'minf', 'elng'], minf: ['vmhd', 'smhd', 'hdlr', 'dinf', 'stbl'], dinf: ['dref'], edts: ['elst'],
  stbl: ['stsd', 'stts', 'ctts', 'cslg', 'stsc', 'stsz', 'stz2', 'stco', 'co64', 'stss', 'stsh', 'stps', 'sdtp', 'sgpd', 'sbgp', 'subs', 'padb', 'stdp', 'saiz', 'saio'],
  mvex: ['mehd', 'trex', 'leva'], moof: ['mfhd', 'traf'], traf: ['tfhd', 'tfdt', 'trun', 'sdtp', 'sgpd', 'sbgp', 'subs', 'saiz', 'saio'],
};
const VIDEO_KIDS = new Set(['avcC', 'hvcC', 'av1C', 'vpcC', 'dvcC', 'dvvC', 'dvwC', 'esds', 'colr', 'pasp', 'btrt', 'clap', 'fiel', 'mdcv', 'clli', 'SmDm', 'CoLL', 'gama', 'st3d', 'sv3d', 'amve', 'd263', 'glbl', 'sinf']);
function boxes(b, from, to) {
  const out = [];
  for (let i = from; i + 8 <= to;) {
    let size = be32(b, i), head = 8; const type = ascii(b, i + 4, 4);
    if (size === 1) { if (i + 16 > to) bad('mp4'); size = be32(b, i + 8) * 4294967296 + be32(b, i + 12); head = 16; }
    else if (size === 0) size = to - i;
    if (size < head || i + size > to) bad('mp4: коробка ' + type);
    out.push({ type, at: i, head, size, body: i + head, end: i + size });
    i += size;
  }
  return out;
}
function kill(o, box) { o.set(te.encode('free'), box.at + 4); o.fill(0, box.body, box.end); }
function zeroDates(o, box) {                                  // mvhd/tkhd/mdhd: версия 0 — два поля по 4 байта, версия 1 — по 8
  const v = o[box.body], n = v === 1 ? 16 : 8;
  if (box.body + 4 + n <= box.end) o.fill(0, box.body + 4, box.body + 4 + n);
}
function handlerOf(o, trak) {
  const mdia = boxes(o, trak.body, trak.end).find(x => x.type === 'mdia'); if (!mdia) return '';
  const h = boxes(o, mdia.body, mdia.end).find(x => x.type === 'hdlr');
  return h && h.body + 12 <= h.end ? ascii(o, h.body + 8, 4) : '';
}
function sampleRanges(o, trak) {                              // где лежат данные дорожки в mdat: stsc + stsz + stco/co64
  const find = (parent, path) => { let cur = parent; for (const t of path) { cur = boxes(o, cur.body, cur.end).find(x => x.type === t); if (!cur) return null; } return cur; };
  const stbl = find(trak, ['mdia', 'minf', 'stbl']); if (!stbl) return [];
  const kids = boxes(o, stbl.body, stbl.end), get = t => kids.find(x => x.type === t);
  const stsz = get('stsz'), stsc = get('stsc'), stco = get('stco'), co64 = get('co64');
  if (!stsz || !stsc || !(stco || co64)) return [];
  const fixed = be32(o, stsz.body + 4), count = be32(o, stsz.body + 8), size = k => (fixed || be32(o, stsz.body + 12 + 4 * k));
  const cb = stco || co64, nChunks = be32(o, cb.body + 4), off = k => (stco ? be32(o, cb.body + 8 + 4 * k) : be32(o, cb.body + 8 + 8 * k) * 4294967296 + be32(o, cb.body + 12 + 8 * k));
  const entries = be32(o, stsc.body + 4), runs = [];
  for (let e = 0; e < entries; e++) runs.push([be32(o, stsc.body + 8 + 12 * e) - 1, be32(o, stsc.body + 12 + 12 * e)]);
  const out = []; let s = 0;
  for (let c = 0; c < nChunks && s < count; c++) {
    let per = 0; for (const [first, n] of runs) if (c >= first) per = n;
    let p = off(c);
    for (let k = 0; k < per && s < count; k++, s++) { const n = size(s); out.push([p, p + n]); p += n; }
  }
  return out;
}
// имя кодера («GoPro AVC encoder») и марка программы — в описании видео; ссылки на файлы с путями — в dref
function wipeEntry(o, stsd, r) {
  if (stsd.body + 8 > stsd.end) return;
  for (const e of boxes(o, stsd.body + 8, stsd.end)) {
    if (e.body + 78 > e.end) continue;
    o.fill(0, e.body + 12, e.body + 16); o.fill(0, e.body + 42, e.body + 74);
    let kids = []; try { kids = boxes(o, e.body + 78, e.end); } catch { r.partial = true; }
    for (const k of kids) if (['udta', 'meta', 'uuid'].includes(k.type)) kill(o, k); else if (!VIDEO_KIDS.has(k.type)) r.partial = true;
  }
}
export function stripIso(b, r = {}) {
  const o = b.slice(); let moof = false, cutTrack = false;
  const walk = (from, to, parent, handler) => {
    for (const x of boxes(o, from, to)) {
      if (!ISO_KEEP[parent].includes(x.type)) { kill(o, x); continue; }
      if (x.type === 'moof') moof = true;
      if (x.type === 'mvhd' || x.type === 'tkhd' || x.type === 'mdhd') zeroDates(o, x);
      if (x.type === 'hdlr' && x.body + 24 < x.end) o.fill(0, x.body + 24, x.end);   // имя обработчика: «Core Media Video» и т. п.
      if (x.type === 'dref' && x.body + 8 <= x.end) for (const d of boxes(o, x.body + 8, x.end)) o.fill(0, Math.min(d.body + 4, d.end), d.end);
      if (x.type === 'stsd' && handler === 'vide') wipeEntry(o, x, r);
      if (x.type === 'trak') {
        const h = handlerOf(o, x);
        if (!AV_HANDLERS.has(h)) {
          const list = sampleRanges(o, x);
          for (const [a, z] of list) if (a >= 0 && z <= o.length && a < z) o.fill(0, a, z);
          kill(o, x); cutTrack = true; r.tracks = (r.tracks || 0) + 1; if (!list.length) r.empty = true;
          continue;
        }
        walk(x.body, x.end, 'trak', h); continue;
      }
      if (ISO_KEEP[x.type]) walk(x.body, x.end, x.type, handler);
    }
  };
  walk(0, o.length, '', '');
  if (cutTrack && (moof || r.empty)) r.partial = true;        // где лежат данные этой дорожки, узнать не вышло
  return o;
}

// ---------- WebM / MKV: теги, вложения, название, программа, дата — в «пустышки» Void того же размера ----------
// Внутри Segment, Info и описания дорожки остаётся только перечисленное: теги, главы, вложения, имена файлов и программ — вон
const EBML_ALWAYS = [0xec, 0xbf], EBML_SEG = 0x18538067, EBML_CLUSTER = 0x1f43b675;
const EBML_KEEP = {
  0: [0x1a45dfa3, EBML_SEG], [EBML_SEG]: [0x114d9b74, 0x1549a966, 0x1654ae6b, EBML_CLUSTER, 0x1c53bb6b],
  0x1549a966: [0x2ad7b1, 0x4489], 0x1654ae6b: [0xae],
  0xae: [0xd7, 0x73c5, 0x83, 0xb9, 0x88, 0x55aa, 0x9c, 0x6de7, 0x6df8, 0x23e383, 0x55ee, 0x22b59c, 0x22b59d, 0x86, 0x63a2, 0x56aa, 0x56bb, 0xe0, 0xe1, 0x6d80, 0x41e4, 0xaa, 0x234e7a, 0x537f, 0x23314f],
};
function vint(b, i, keepMarker) {
  const f = b[i]; if (!f) bad('webm');
  let w = 1; while (!(f & (0x80 >> (w - 1)))) w++;
  let v = keepMarker ? f : f & (0xff >> w), all = (f & (0xff >> w)) === (0xff >> w);
  for (let k = 1; k < w; k++) { v = v * 256 + b[i + k]; if (b[i + k] !== 0xff) all = false; }
  return { v, w, unknown: !keepMarker && all };
}
export function stripWebm(b, r = {}) {
  const o = b.slice();
  const wipe = (i, end) => {                                  // Void (0xEC) с длиной, занимающей ровно то же место
    const T = end - i;
    for (let w = 1; w <= 8; w++) {
      const v = T - 1 - w; if (v < 0 || v >= 2 ** (7 * w) - 1) continue;
      o[i] = 0xec; let x = v;
      for (let k = w - 1; k >= 0; k--) { o[i + 1 + k] = x & 255; x = Math.floor(x / 256); }
      o[i + 1] |= 0x80 >> (w - 1);
      o.fill(0, i + 1 + w, end); return;
    }
    bad('webm: короткий элемент');
  };
  const walk = (from, to, parent) => {
    for (let i = from; i < to;) {
      const id = vint(o, i, true), sz = vint(o, i + id.w, false), body = i + id.w + sz.w;
      if (sz.unknown) {                                       // запись «на лету»: длины нет, содержимое идёт дальше тем же уровнем
        if (id.v === EBML_SEG) { walk(body, to, EBML_SEG); return; }
        if (id.v !== EBML_CLUSTER) bad('webm: длина');
        i = body;
        while (i < to) { const c = vint(o, i, true); if (c.w === 4) break; const n = vint(o, i + c.w, false); if (n.unknown) bad('webm: блок'); i += c.w + n.w + n.v; }
        if (i > to) bad('webm: размер');
        continue;
      }
      const end = body + sz.v;
      if (end > to) bad('webm: размер');
      if (id.v === 0x83 && parent === 0xae && ![1, 2].includes(o[end - 1])) r.partial = true;   // субтитры или дорожка данных
      if (!EBML_KEEP[parent].includes(id.v) && !EBML_ALWAYS.includes(id.v)) wipe(i, end);
      else if (EBML_KEEP[id.v] && id.v !== parent) walk(body, end, id.v);
      i = end;
    }
  };
  walk(0, o.length, 0);
  return o;
}

// ---------- MP3: ID3v2 в начале (обложка, исполнитель, программа), ID3v1, APE и Lyrics3 в конце ----------
function audioTail(b, s) {                                    // где кончается звук и начинаются теги в хвосте
  let e = b.length;
  for (let again = true; again;) {
    again = false;
    if (e - s >= 128 && ascii(b, e - 128, 3) === 'TAG') { e -= 128; again = true; }
    if (e - s >= 227 && ascii(b, e - 227, 4) === 'TAG+') { e -= 227; again = true; }
    if (e - s >= 32 && ascii(b, e - 32, 8) === 'APETAGEX') { const n = le32(b, e - 20), hdr = b[e - 9] & 0x80 ? 32 : 0; e -= Math.min(e - s, n + hdr); again = true; }
    if (e - s >= 15 && ascii(b, e - 9, 9) === 'LYRICS200') { const n = parseInt(ascii(b, e - 15, 6), 10); if (n > 0) { e -= Math.min(e - s, n + 15); again = true; } }
    if (e - s >= 20 && ascii(b, e - 10, 3) === '3DI') { e -= Math.min(e - s, 20 + ((b[e - 4] & 127) << 21 | (b[e - 3] & 127) << 14 | (b[e - 2] & 127) << 7 | (b[e - 1] & 127))); again = true; }
  }
  return e;
}
export function stripMp3(b, r = {}) {
  let s = id3End(b); const e = audioTail(b, s);
  if (s >= e) bad('mp3');
  while (s < e && !b[s]) s++;                                 // нули после тега
  if (b[s] !== 0xff) r.partial = true;                        // дальше не звук mp3/aac: что это, руна не знает
  return b.slice(s, e);
}

// ---------- FLAC: только STREAMINFO и SEEKTABLE ----------
export function stripFlac(b) {
  b = b.subarray(id3End(b));
  const keep = []; let i = 4, last = false;
  while (!last) {
    if (i + 4 > b.length) bad('flac');
    last = !!(b[i] & 0x80);
    const type = b[i] & 0x7f, n = (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3];
    if (type === 0 || type === 3) keep.push(b.slice(i, i + 4 + n));
    i += 4 + n;
  }
  if (!keep.length) bad('flac: нет STREAMINFO');
  keep.forEach((k, j) => { k[0] = (k[0] & 0x7f) | (j === keep.length - 1 ? 0x80 : 0); });
  return cat(b.subarray(0, 4), ...keep, b.subarray(i, audioTail(b, i)));
}

// ---------- WAV: только fmt, fact и data (без LIST/INFO, bext, iXML, id3, XMP) ----------
export function stripWav(b) {
  const keep = []; let i = 12;
  while (i + 8 <= b.length) {
    const id = ascii(b, i, 4), n = le32(b, i + 4), next = i + 8 + n + (n & 1);
    if (['fmt ', 'fact', 'data'].includes(id)) keep.push(b.subarray(i, Math.min(next, b.length)));
    if (i + 8 + n > b.length) break;
    i = next;
  }
  if (!keep.length) bad('wav');
  const body = cat(te.encode('WAVE'), ...keep), head = cat(te.encode('RIFF'), new Uint8Array(4));
  put32le(head, 4, body.length);
  return cat(head, body);
}

// ---------- Ogg (Opus/Vorbis): теги и строка программы — пробелами той же длины, контрольные суммы страниц заново ----------
const OGG_CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; t[i] = r >>> 0; } return t; })();
function oggCrc(p) { let c = 0; for (const x of p) c = ((c << 8) ^ OGG_CRC[((c >>> 24) ^ x) & 255]) >>> 0; return c; }
export function stripOgg(b, r = {}) {
  const o = b.slice(), pages = []; let begins = 0, packs = 0, head = 0, size = 0;
  for (let i = 0; i + 27 <= o.length;) {
    if (ascii(o, i, 4) !== 'OggS') { if (!pages.length) bad('ogg'); r.partial = true; break; }
    if (o[i + 5] & 2) begins++;
    const segs = o[i + 26], lace = o.subarray(i + 27, i + 27 + segs); let n = 0; for (const x of lace) n += x;
    if (i + 27 + segs + n > o.length) bad('ogg: обрыв');
    pages.push({ at: i, data: i + 27 + segs, end: i + 27 + segs + n });
    if (packs < 3) { for (const x of lace) if (x < 255) packs++; head = pages.length; size += n; }   // теги — во втором пакете, с обложкой он бывает и в мегабайты
    i += 27 + segs + n;
  }
  const kind = ascii(o, pages[0].data, 8);
  if (begins !== 1 || size > 16e6 || !(kind === 'OpusHead' || kind.startsWith('\x01vorbis'))) r.partial = true;   // speex, flac, theora, несколько дорожек
  if (size > 16e6) return o;
  const touched = new Set();
  const flat = []; for (const p of pages.slice(0, head)) for (let k = p.data; k < p.end; k++) flat.push(k);   // байты пакетов подряд, через границы страниц
  const rd = k => o[flat[k]], rd32 = k => rd(k) | (rd(k + 1) << 8) | (rd(k + 2) << 16) | (rd(k + 3) * 16777216);
  const blank = (k, n) => { for (let j = 0; j < n && k + j < flat.length; j++) { o[flat[k + j]] = 0x20; touched.add(pages.findIndex(p => flat[k + j] >= p.data && flat[k + j] < p.end)); } };
  const s = flat.map(k => String.fromCharCode(o[k])).join('');
  for (const tag of ['OpusTags', '\x03vorbis']) {
    let k = s.indexOf(tag); if (k < 0) continue;
    k += tag.length;
    const vl = rd32(k); blank(k + 4, vl); k += 4 + vl;
    const cnt = rd32(k); k += 4;
    for (let c = 0; c < cnt && k < flat.length; c++) { const l = rd32(k); const eq = s.indexOf('=', k + 4); if (eq > 0 && eq < k + 4 + l) blank(eq + 1, k + 4 + l - eq - 1); k += 4 + l; }
  }
  for (const pi of touched) { if (pi < 0) continue; const p = pages[pi]; o.fill(0, p.at + 22, p.at + 26); put32le(o, p.at + 22, oggCrc(o.subarray(p.at, p.end))); }
  return o;
}

// ---------- PDF: затираем на месте той же длиной (смещения таблицы xref не ломаются) ----------
// Автор, программа, даты, ключевые слова, ID документа, пакет XMP. Сначала то, что лежит открыто. Потом сжатые блоки:
// «потоки объектов» (в них новые PDF прячут тот же словарь с автором), сжатый пакет XMP и вложенные фото (JPEG внутри PDF
// несёт свой EXIF: место съёмки и телефон). Блок распаковывается, чистится и сжимается обратно; он может стать только
// короче, поэтому встаёт на прежнее место: в словаре правится /Length, остаток добивается пробелами.
const PDF_KEYS = ['Author', 'Creator', 'Producer', 'CreationDate', 'ModDate', 'Keywords', 'Subject', 'Title', 'Company', 'SourceModified', 'Manager', 'AAPL:Keywords'];
function wipePdfPlain(o) {                                    // затирает в o на месте; возвращает, сколько мест нашёл
  const str = new TextDecoder('windows-1252').decode(o);     // один символ на байт: индексы строки = смещения в файле
  let hits = 0;
  const wipeString = k => {                                   // (…) с вложенными скобками и \-экранированием или <…>
    while (k < o.length && (o[k] === 0x20 || o[k] === 0x0a || o[k] === 0x0d || o[k] === 0x09)) k++;
    if (o[k] === 0x28) { let d = 0, j = k; for (; j < o.length; j++) { if (o[j] === 0x5c) { j++; continue; } if (o[j] === 0x28) d++; if (o[j] === 0x29 && --d === 0) break; } o.fill(0x20, k + 1, j); hits++; }
    else if (o[k] === 0x3c && o[k + 1] !== 0x3c) { let j = k + 1; while (j < o.length && o[j] !== 0x3e) j++; o.fill(0x30, k + 1, j); hits++; }
  };
  for (const key of PDF_KEYS) { const re = new RegExp('/' + key.replace(':', '\\:') + '(?=[\\s(<])', 'g'); let m; while ((m = re.exec(str))) wipeString(m.index + m[0].length); }
  { const re = /\/ID\s*\[\s*/g; let m; while ((m = re.exec(str))) { let k = m.index + m[0].length; for (let t = 0; t < 2; t++) { if (o[k] !== 0x3c) break; let j = k + 1; while (j < o.length && o[j] !== 0x3e) j++; o.fill(0x30, k + 1, j); k = j + 1; while (o[k] === 0x20) k++; hits++; } } }
  { const re = /<x:xmpmeta[\s\S]*?<\/x:xmpmeta>/g; let m; while ((m = re.exec(str))) { o.fill(0x20, m.index, m.index + m[0].length); hits++; } }
  return hits;
}
const PDF_INFLATE_MAX = 64 * 1024 * 1024;
export async function stripPdf(b) {
  const o = b.slice();
  let hits = wipePdfPlain(o), left = 0;                       // left — сжатые блоки, до которых добраться не вышло
  const str = new TextDecoder('windows-1252').decode(o);
  if (/\/Encrypt\s*(<<|\d+\s+\d+\s+R)/.test(str)) return { bytes: o, partial: true, locked: true, hits, left: 0 };   // под паролем: блоки зашифрованы
  const re = /\d+\s+\d+\s+obj\s*<<((?:(?!endobj)[\s\S])*?)>>\s*stream(\r\n|\n|\r)/g;
  let m;
  while ((m = re.exec(str))) {
    const dict = m[1], start = m.index + m[0].length;
    const isObj = /\/Type\s*\/ObjStm\b/.test(dict), isMeta = /\/Type\s*\/Metadata\b/.test(dict);
    const f = /\/Filter\s*(\/\w+|\[[^\]]*\])/.exec(dict), filters = f ? f[1].match(/\/\w+/g) || [] : [];
    const isJpeg = filters.length === 1 && filters[0] === '/DCTDecode';
    if (!isObj && !isMeta && !isJpeg) continue;
    if (!filters.length) continue;                            // не сжато: уже затёрто первым проходом
    const lm = /\/Length\s+(\d+)\b(?!\s+\d+\s+R\b)/.exec(dict);
    const flate = filters.length === 1 && filters[0] === '/FlateDecode' && !/\/DecodeParms\s*(<<|\[)/.test(dict);
    if (!lm || (!isJpeg && !flate)) { if (!isJpeg) left++; continue; }
    const len = +lm[1], end = start + len;
    let k = end; if (o[k] === 13) k++; if (o[k] === 10) k++;
    if (end > o.length || ascii(o, k, 9) !== 'endstream') { if (!isJpeg) left++; continue; }
    const tail = k + 9, data = o.subarray(start, end);
    let nb = null, found = 0;
    try {
      if (isJpeg) { nb = stripJpeg(data, false); found = nb.length < len ? 1 : 0; }
      else {
        const plain = await zinflate(data, PDF_INFLATE_MAX);
        if (isMeta) { plain.fill(0x20); found = 1; } else found = wipePdfPlain(plain);
        if (found) nb = await zdeflate(plain);
      }
    } catch { if (!isJpeg) left++; re.lastIndex = tail; continue; }
    re.lastIndex = tail;
    if (!found) continue;
    if (nb.length > len) { left++; continue; }               // сжалось хуже исходного: на место не встаёт
    o.set(nb, start);
    if (nb.length < len) {
      o.set(te.encode('\nendstream'), start + nb.length); o.fill(0x20, start + nb.length + 10, tail);
      const at = m.index + m[0].indexOf('<<') + 2 + lm.index + lm[0].length - lm[1].length;
      o.set(te.encode(String(nb.length).padEnd(lm[1].length, ' ')), at);
    }
    hits += found;
  }
  return { bytes: o, partial: left > 0, hits, left };
}

// ---------- ZIP: свой простой писатель. Даты — 1980-01-01, без лишних полей (uid/gid, точное время), без комментариев ----------
const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
export function crc32(b) { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zipEntries(b) {
  let e = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (be32(b, i) === 0x504b0506) { e = i; break; }
  if (e < 0) return null;
  const n = le16(b, e + 10), cdOff = le32(b, e + 16), out = [];
  for (let i = cdOff, k = 0; k < n; k++) {
    if (be32(b, i) !== 0x504b0102) return null;
    const flags = le16(b, i + 8), method = le16(b, i + 10), crc = le32(b, i + 16), csize = le32(b, i + 20), usize = le32(b, i + 24);
    const nl = le16(b, i + 28), xl = le16(b, i + 30), cl = le16(b, i + 32), lho = le32(b, i + 42);
    const name = new TextDecoder().decode(b.subarray(i + 46, i + 46 + nl));
    if (be32(b, lho) !== 0x504b0304) return null;
    const data = lho + 30 + le16(b, lho + 26) + le16(b, lho + 28);
    if (csize === 0xffffffff || data + csize > b.length) return null;   // zip64 не трогаем
    out.push({ name, flags, method, crc, csize, usize, raw: b.subarray(data, data + csize) });
    i += 46 + nl + xl + cl;
  }
  return out;
}
function zipNames(b) { try { const e = zipEntries(b); return e && e.map(x => x.name); } catch { return null; } }
async function pipe(bytes, stream) { const r = new Response(new Blob([bytes]).stream().pipeThrough(stream)); return new Uint8Array(await r.arrayBuffer()); }
const inflate = raw => pipe(raw, new DecompressionStream('deflate-raw'));
const deflate = raw => pipe(raw, new CompressionStream('deflate-raw'));
// распаковка с потолком: «архивная бомба» не съест память — больше max байт не читаем
async function pipeMax(bytes, stream, max) {
  const rd = new Blob([bytes]).stream().pipeThrough(stream).getReader(), parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    n += value.length;
    if (n > max) { try { await rd.cancel(); } catch { /* уже закрыт */ } throw new CleanError('слишком большой после распаковки'); }
    parts.push(value);
  }
  return cat(...parts);
}
const inflateMax = (raw, max) => pipeMax(raw, new DecompressionStream('deflate-raw'), max);
const zinflate = (raw, max) => pipeMax(raw, new DecompressionStream('deflate'), max);   // zlib-обёртка: так сжаты блоки PDF
const zdeflate = raw => pipe(raw, new CompressionStream('deflate'));
function zipWrite(entries) {                                 // entries: {name, method, crc, usize, raw}
  const locals = [], cds = []; let off = 0;
  for (const x of entries) {
    const nm = te.encode(x.name), utf = /[^\x00-\x7f]/.test(x.name) ? 0x800 : 0;
    const lh = new Uint8Array(30); put32be(lh, 0, 0x504b0304);
    lh[4] = 20; lh[6] = utf & 255; lh[7] = utf >> 8; lh[8] = x.method; lh[12] = 0x21;   // время 00:00, дата 1980-01-01
    put32le(lh, 14, x.crc); put32le(lh, 18, x.raw.length); put32le(lh, 22, x.usize); lh[26] = nm.length & 255; lh[27] = nm.length >> 8;
    const cd = new Uint8Array(46); put32be(cd, 0, 0x504b0102);
    cd[4] = 20; cd[6] = 20; cd[8] = utf & 255; cd[9] = utf >> 8; cd[10] = x.method; cd[14] = 0x21;
    put32le(cd, 16, x.crc); put32le(cd, 20, x.raw.length); put32le(cd, 24, x.usize); cd[28] = nm.length & 255; cd[29] = nm.length >> 8; put32le(cd, 42, off);
    locals.push(lh, nm, x.raw); cds.push(cd, nm); off += 30 + nm.length + x.raw.length;
  }
  const cdBytes = cat(...cds), end = new Uint8Array(22); put32be(end, 0, 0x504b0506);
  end[8] = end[10] = entries.length & 255; end[9] = end[11] = entries.length >> 8; put32le(end, 12, cdBytes.length); put32le(end, 16, off);
  return cat(...locals, cdBytes, end);
}
// офисные документы: свойства (автор, компания, правивший, шаблон, время правки), авторы комментариев и правок,
// идентификаторы сеансов правки (rsid), абсолютные пути и путь к шаблону, миниатюра, метаданные картинок внутри
const CORE_EMPTY = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"></cp:coreProperties>';
const APP_EMPTY = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"></Properties>';
const CUSTOM_EMPTY = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"></Properties>';
const ODF_META = '<?xml version="1.0" encoding="UTF-8"?>\n<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.2"><office:meta/></office:document-meta>';
const LOCAL_PATH = '(?:file:|/(?:Users|home|Volumes|var|private|mnt)/|[A-Za-z]:[\\\\/]|\\\\\\\\)[^"]*';
function scrubXml(name, x) {
  const base = name.split('/').pop();
  if (name === 'docProps/core.xml') return CORE_EMPTY;
  if (name === 'docProps/app.xml') return APP_EMPTY;
  if (name === 'docProps/custom.xml') return CUSTOM_EMPTY;
  if (base === 'meta.xml' && !/^(word|xl|ppt|customXml)\//.test(name)) return ODF_META;
  // атрибуты — к одному виду: в одинарных кавычках или с пробелом у «=» их не узнало бы ни одно правило ниже
  x = x.replace(/<[A-Za-z][^<>]*>/g, t => t.replace(/(\s[\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, (m, a, q, p) => a + '="' + (q !== undefined ? q : p.replace(/"/g, '&quot;')) + '"'));
  x = x.replace(/\s(w|w15|w16cid|w16du):(author|initials|userId|providerId|dateUtc)="[^"]*"/g, ' $1:$2=""')
    .replace(/\s(w:rsid[A-Za-z]*|w14:paraId|w14:textId)="[^"]*"/g, '')
    .replace(/<w:rsids>[\s\S]*?<\/w:rsids>/g, '').replace(/<w:docVars>[\s\S]*?<\/w:docVars>/g, '')
    .replace(/\s(w:date)="[^"]*"/g, ' $1="2000-01-01T00:00:00Z"')
    .replace(/<x15ac:absPath[^>]*\/>/g, '').replace(/<mc:AlternateContent[^>]*>(?:(?!<\/mc:AlternateContent>)[\s\S])*?x15ac:absPath[\s\S]*?<\/mc:AlternateContent>/g, '')
    .replace(/(<author>)[\s\S]*?(<\/author>)/g, '$1$2').replace(/\suserName="[^"]*"/g, ' userName=""')
    .replace(/\s(displayName|userId|providerId)="[^"]*"/g, (m, a) => (/person|authors/i.test(name) ? ` ${a}=""` : m))
    .replace(/\s(name|initials)="[^"]*"/g, (m, a) => (/authors\.xml$/i.test(name) ? ` ${a}=""` : m))
    .replace(/(<(dc:creator|dc:date|meta:creator-initials|meta:initial-creator|loext:sender-initials)(?:\s[^>]*)?>)[\s\S]*?(<\/\2>)/g, '$1$3')
    .replace(/<config:config-item config:name="(PrinterName|PrinterSetup|PrinterPaperFromSetup)"[^>]*>[\s\S]*?<\/config:config-item>/g, '')
    .replace(new RegExp('\\s(xlink:href|r:link|descr|title)="' + LOCAL_PATH + '"', 'g'), ' $1=""');
  if (/^xl\/(work|chart|dialog)sheets\/[^/]+\.xml$/.test(name)) x = x.replace(/<pageSetup\b[^>]*>/g, t => t.replace(/\sr:id="[^"]*"/, ''));
  if (name.endsWith('.rels')) x = x.replace(/<Relationship\b[^>]*Target="[^"]*(docProps\/thumbnail\.|printerSettings)[^"]*"[^>]*\/>/g, '').replace(new RegExp('Target="' + LOCAL_PATH + '"', 'g'), 'Target="file:///"');
  if (name === '[Content_Types].xml') x = x.replace(/<Override\b[^>]*PartName="[^"]*(docProps\/thumbnail\.|printerSettings)[^"]*"[^>]*\/>/g, '');
  return x;
}
// Части, в которых может лежать что угодно: чужие данные форм, подключения к базам, журнал правок общей книги
const officeOdd = (name, x) => /^xl\/(connections\.xml|revisions\/|queryTables\/)/.test(name) || /^_xmlsignatures\//.test(name)
  || (/^customXml\/item\d+\.xml$/.test(name) && !/^\s*(<\?xml[^>]*\?>\s*)?<(b:Sources|Sources)\b[^>]*(\/>|>\s*<\/(b:)?Sources>)\s*$/.test(x));
const FONT_PART = /\.(odttf|fntdata|ttf|otf)$/i;

// Обычный архив (deep): каждый файл внутри чистится так же, как если бы его отправляли отдельно — фото, видео, документы,
// pdf, архив в архиве (до двух уровней). inner считает, сколько файлов очищено полностью, частично и не очищено вовсе.
const ZIP_INFLATE_MAX = 256 * 1024 * 1024, ZIP_DEPTH = 2;
export async function stripZip(b, office, depth = 0, deep = false) {
  const list = zipEntries(b);
  if (!list) bad('zip');
  if (list.some(x => x.flags & 1)) return { bytes: b, partial: true, note: 'архив под паролем: его не трогаем' };
  const out = [], inner = { clean: 0, partial: 0, none: 0 }; let images = 0, odd = false, budget = ZIP_INFLATE_MAX;
  for (const x of list) {
    if (office && /^docProps\/thumbnail\.|^xl\/printerSettings\/|^Thumbnails\//.test(x.name)) continue;   // миниатюра первой страницы, имя и настройки принтера
    if (deep && !office) {
      if (x.name.endsWith('/')) { out.push(x); continue; }   // папка
      let data = null;
      if ((x.method === 0 || x.method === 8) && x.usize <= budget) { try { data = x.method === 8 ? await inflateMax(x.raw, budget) : x.raw; } catch { data = null; } }
      let r = null;
      if (data) { budget -= data.length; try { r = await cleanBytes(data, depth + 1); } catch { r = null; } }
      if (!r) { out.push(x); inner.none++; continue; }       // незнакомое сжатие, слишком большой или битый файл: оставляем как есть
      inner[r.level]++;
      if (r.bytes.length === data.length && r.bytes.every((v, i) => v === data[i])) { out.push(x); continue; }
      out.push({ name: x.name, method: x.method, crc: crc32(r.bytes), usize: r.bytes.length, raw: x.method === 8 ? await deflate(r.bytes) : r.bytes });
      continue;
    }
    if (!office || x.name.endsWith('/') || FONT_PART.test(x.name) || x.name === 'mimetype') { out.push(x); continue; }
    let data = null; try { data = x.method === 8 ? await inflateMax(x.raw, budget) : x.method === 0 ? x.raw : null; } catch { data = null; }
    if (!data) { odd = true; out.push(x); continue; }
    budget -= data.length;
    if (/\.(xml|rels|vml|rdf)$/i.test(x.name)) { const t = td.decode(data); if (officeOdd(x.name, t)) odd = true; data = te.encode(scrubXml(x.name, t)); }
    else if (data.length) {                                   // картинки, вложенные таблицы и документы, макросы: каждое — как отдельный файл
      let r = null; if (depth < ZIP_DEPTH) { try { r = await cleanBytes(data, depth + 1); } catch { r = null; } }
      if (r) { data = r.bytes; images++; }
      if (!r || r.level !== 'clean') odd = true;
    }
    out.push({ name: x.name, method: x.method, crc: crc32(data), usize: data.length, raw: x.method === 8 ? await deflate(data) : data });
  }
  return { bytes: zipWrite(out), partial: !office || odd, odd, images, inner: deep && !office ? inner : null };
}

// ---------- SVG: блок metadata, комментарии, служебные атрибуты Inkscape/Sodipodi (там имя файла и полный путь экспорта) ----------
export async function stripSvg(b, r = {}, depth = 0) {
  let x = td.decode(b).replace(/<metadata[\s\S]*?<\/metadata>/gi, '').replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<sodipodi:namedview[\s\S]*?(\/>|<\/sodipodi:namedview>)/g, '').replace(/\s(inkscape|sodipodi|serif|sketch|i):[\w-]+\s*=\s*("[^"]*"|'[^']*')/g, '')
    .replace(/(\s(?:xlink:)?href\s*=\s*)("|')(?:file:|\/(?:Users|home|Volumes)\/|[A-Za-z]:[\\/])[^"']*\2/g, '$1$2$2');
  const parts = x.split(/(data:[\w.+/-]*(?:;[\w=-]+)*;base64,[A-Za-z0-9+/=\s]+)/);
  for (let i = 1; i < parts.length; i += 2) {                 // картинка внутри рисунка несёт свои метаданные
    const at = parts[i].indexOf(',') + 1; let c = null;
    if (depth < ZIP_DEPTH) { try { c = await cleanBytes(Uint8Array.from(atob(parts[i].slice(at).replace(/\s/g, '')), y => y.charCodeAt(0)), depth + 1); } catch { c = null; } }
    if (!c || c.level === 'none') { r.dirty = true; continue; }
    let s = ''; for (const y of c.bytes) s += String.fromCharCode(y);
    parts[i] = parts[i].slice(0, at) + btoa(s);
  }
  return te.encode(parts.join(''));
}

// ---------- общий вход: байты → очищенные байты и честный отчёт ----------
// level: 'clean' — метаданных не осталось; 'partial' — часть могла остаться; 'none' — формат незнаком, ничего не чистили
export async function cleanBytes(b, depth = 0) {             // depth — глубина вложенности (файл внутри архива)
  const k = sniff(b), r0 = {};
  const done = (bytes, level, note) => ({ bytes, level, note, type: k });
  const honest = (bytes, note, rest) => (r0.partial ? done(bytes, 'partial', note + '. ' + rest) : done(bytes, 'clean', note));
  switch (k.t) {
    case 'jpeg': return done(stripJpeg(b), 'clean', 'место съёмки, телефон, дата и миниатюра удалены');
    case 'png': return honest(stripPng(b, r0), 'текстовые метки, дата и профиль удалены', 'в файле есть незнакомый блок, что в нём — неизвестно');
    case 'webp': return done(stripWebp(b), 'clean', 'exif, xmp и профиль удалены');
    case 'gif': return done(stripGif(b), 'clean', 'комментарии и служебные блоки удалены');
    case 'mp4': case 'mov': case '3gp': case 'm4a': { const o = stripIso(b, r0); return honest(o, 'место, устройство, программа и даты удалены' + (r0.tracks ? ', дорожки данных и субтитры — тоже' : ''), 'внутри есть незнакомые данные, они могли остаться'); }
    case 'webm': return honest(stripWebm(b, r0), 'название, программа, дата, главы и теги удалены', 'субтитры и дорожки данных остались как есть');
    case 'mp3': return honest(stripMp3(b, r0), 'теги и обложка удалены', 'звук необычного вида: внутри могло что-то остаться');
    case 'flac': return done(stripFlac(b), 'clean', 'теги и обложка удалены');
    case 'wav': return done(stripWav(b), 'clean', 'служебные блоки удалены');
    case 'ogg': return honest(stripOgg(b, r0), 'теги и программа затёрты там, где руна знает формат', 'в этой записи незнакомый кодек или несколько дорожек: теги могли остаться');
    case 'pdf': {
      const r = await stripPdf(b);
      if (r.locked) return done(r.bytes, 'partial', 'pdf под паролем: затёрто только то, что лежало открыто, внутрь не заглянуть');
      return done(r.bytes, 'partial', 'автор, программа, даты и id затёрты, в том числе в сжатых частях, и метаданные фото внутри' + (r.left ? '. часть сжатых блоков не поддалась' : '') + '. подписи к комментариям и вложенные файлы могут остаться');
    }
    case 'docx': case 'xlsx': case 'pptx': case 'odt': case 'ods': case 'odp': {
      const r = await stripZip(b, true, depth);
      return done(r.bytes, r.partial ? 'partial' : 'clean', r.note || 'автор, правки, комментаторы, пути, шаблон, даты' + (r.images ? ' и метаданные вложений' : '') + ' удалены' + (r.odd ? '. внутри есть части, которые руна не умеет чистить: в них могло что-то остаться' : ''));
    }
    case 'epub': { const r = await stripZip(b, false); return done(r.bytes, 'partial', r.note || 'даты и служебные поля архива удалены. сведения об авторе внутри книги могут остаться'); }
    case 'zip': {
      const r = await stripZip(b, false, depth, depth < ZIP_DEPTH);
      if (r.note) return done(r.bytes, 'partial', r.note);
      if (!r.inner) return done(r.bytes, 'partial', 'даты и служебные поля архива удалены. файлы внутри не чистились: слишком глубокая вложенность');
      const s = r.inner, head = 'даты и служебные поля архива удалены. ';
      if (!s.partial && !s.none) return done(r.bytes, 'clean', head + 'файлы внутри очищены' + (s.clean ? ' (' + s.clean + ')' : ''));
      return done(r.bytes, 'partial', head + 'файлы внутри: очищено ' + s.clean + (s.partial ? ', частично ' + s.partial : '') + (s.none ? ', не очищено ' + s.none + ' (незнакомый формат)' : ''));
    }
    case 'text': return /^\ufeff?\s*(<|\{\\rtf)/.test(td.decode(b.subarray(0, 512)))   // rtf, html, xml, gpx: обычная программа показывает не всё, что внутри
      ? done(b, 'partial', 'это текст с разметкой: руна его не меняла. внутри могут быть автор, программа и координаты')
      : done(b, 'clean', 'обычный текст: уходит ровно то, что в нём написано');
    case 'svg': { const o = await stripSvg(b, r0, depth); return done(o, 'partial', 'метки редактора, пути, комментарии и метаданные картинок внутри удалены. названия слоёв и подписи могли остаться' + (r0.dirty ? ', как и вложение незнакомого вида' : '')); }
    case 'heic': case 'heif': case 'avif': case 'tiff': case 'bmp': return done(b, 'none', 'этот формат не очистить как файл. отправь как фото: руна пересожмёт и уберёт всё');
    default: return done(b, 'none', 'руна не знает этот формат: внутри могут быть скрытые данные (автор, программа, место)');
  }
}

// ---------- браузер: пересжатие фото, превью, видео ----------
let readbackOk = null;
// Tor Browser и строгий Firefox не отдают пиксели холста (защита от отпечатка): тогда пересжать нельзя, честно чистим файл
export function canvasWorks() {
  if (readbackOk !== null) return readbackOk;
  try {
    const c = document.createElement('canvas'); c.width = c.height = 4;
    const x = c.getContext('2d'); x.fillStyle = 'rgb(200,30,60)'; x.fillRect(0, 0, 4, 4);
    const d = x.getImageData(0, 0, 4, 4).data;
    readbackOk = Math.abs(d[0] - 200) < 12 && Math.abs(d[1] - 30) < 12 && Math.abs(d[2] - 60) < 12;
  } catch { readbackOk = false; }
  return readbackOk;
}
async function decodeImage(blob) {
  if (typeof createImageBitmap === 'function') { try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch {} }
  const url = URL.createObjectURL(blob);
  try { return await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new CleanError('картинка не открылась')); i.src = url; }); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
const dims = im => [im.naturalWidth || im.width, im.naturalHeight || im.height];
function toJpeg(src, w, h, q) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(src, 0, 0, w, h);
  return new Promise((res, rej) => c.toBlob(b => (b ? b.arrayBuffer().then(a => res(new Uint8Array(a))) : rej(new CleanError('не вышло сжать'))), 'image/jpeg', q));
}
async function thumbOf(src, w, h) {                          // крошечное размытое превью: его видно, пока идёт сам файл
  const k = 40 / Math.max(w, h), tw = Math.max(1, Math.round(w * k)), th = Math.max(1, Math.round(h * k));
  const j = stripJpeg(await toJpeg(src, tw, th, 0.5), false);
  let s = ''; for (const x of j) s += String.fromCharCode(x);
  return 'data:image/jpeg;base64,' + btoa(s);
}
// фото: пересжатие до 1280 по длинной стороне (как «сжатое» в telegram), jpeg 0.72; на выходе ещё раз чистим байты
export async function preparePhoto(file, maxSide = 1280) {
  const im = await decodeImage(file), [w0, h0] = dims(im);
  if (!w0 || !h0) throw new CleanError('картинка не открылась');
  const k = Math.min(1, maxSide / Math.max(w0, h0)), w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
  const bytes = stripJpeg(await toJpeg(im, w, h, 0.72), false);
  const t = await thumbOf(im, w, h).catch(() => undefined);
  if (im.close) im.close();
  if (sniff(bytes).t !== 'jpeg') throw new CleanError('не вышло сжать');
  return { bytes, kd: 'photo', m: 'image/jpeg', w, hh: h, t, level: 'clean', note: 'пересжато на устройстве: от снимка остались только пиксели' };
}
export async function imageInfo(blob) {                       // размеры и превью картинки, которая уходит файлом
  try { const im = await decodeImage(blob), [w, h] = dims(im); const t = canvasWorks() ? await thumbOf(im, w, h).catch(() => undefined) : undefined; if (im.close) im.close(); return { w, hh: h, t }; } catch { return {}; }
}
export function videoInfo(blob) {                             // размеры, длительность и кадр для превью
  return new Promise(res => {
    const v = document.createElement('video'), url = URL.createObjectURL(blob);
    const end = r => { clearTimeout(tm); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); res(r); };
    const tm = setTimeout(() => end({}), 8000);
    v.muted = true; v.preload = 'metadata'; v.playsInline = true;
    v.onloadedmetadata = () => { if (!v.videoWidth) return end({ d: isFinite(v.duration) ? v.duration : undefined }); v.currentTime = Math.min(0.2, (v.duration || 1) / 2); };
    v.onseeked = async () => { const r = { w: v.videoWidth, hh: v.videoHeight, d: isFinite(v.duration) ? v.duration : undefined }; if (canvasWorks()) r.t = await thumbOf(v, v.videoWidth, v.videoHeight).catch(() => undefined); end(r); };
    v.onerror = () => end({});
    v.src = url;
  });
}
// один выбранный файл → готовый к отправке. photo: сжимать картинки и брать видео как видео (кнопка «фото или видео»)
export async function prepareFile(file, photo) {
  const raw = new Uint8Array(await file.arrayBuffer()), k = sniff(raw);
  if (photo && k.group === 'image' && k.t !== 'gif' && canvasWorks()) {
    try { return Object.assign(await preparePhoto(file), { nm: undefined, src: file.name }); } catch (e) { if (!['heic', 'heif', 'avif', 'tiff', 'bmp'].includes(k.t)) throw e; }
  }
  const c = await cleanBytes(raw);
  const out = { bytes: c.bytes, m: k.mime, nm: niceName(file.name, k), level: c.level, note: c.note, src: file.name };
  if (k.group === 'image' && c.level !== 'none') Object.assign(out, await imageInfo(new Blob([c.bytes], { type: k.mime })), { kd: photo ? 'photo' : 'file' });
  else if (k.group === 'video' && c.level !== 'none') Object.assign(out, await videoInfo(new Blob([c.bytes], { type: k.mime })), { kd: photo ? 'video' : 'file' });
  else if (k.group === 'audio') { Object.assign(out, await videoInfo(new Blob([c.bytes], { type: k.mime }))); out.kd = 'audio'; delete out.w; delete out.hh; delete out.t; }
  else out.kd = 'file';
  if (photo && k.group === 'image' && c.level !== 'none' && !canvasWorks()) out.note = 'этот браузер не даёт пересжать фото: уходит оригинал, метаданные вырезаны из файла';
  return out;
}
// имя файла видит собеседник. Имена камер с датой и временем (IMG_20261110_142233, PXL_…, Screenshot_…) заменяем нейтральным
export function niceName(name, k) {
  const n = String(name || '').trim();
  if (!n || /^(img|dsc|dscn|pxl|vid|mvimg|mov|photo|video|image|screenshot|screen recording|снимок экрана|запись экрана|signal|telegram|whatsapp|wp|scan)[ _-]*\d/i.test(n) || /\d{8}[_-]?\d{6}/.test(n))
    return (k.group === 'image' ? 'фото' : k.group === 'video' ? 'видео' : k.group === 'audio' ? 'аудио' : 'файл') + '.' + k.ext;
  return n;
}
