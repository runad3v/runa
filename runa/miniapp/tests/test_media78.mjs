// Аудит, выпуск 78: руна не говорит «чисто», если в файле что-то осталось. На выпуске 77 красных строк 36.
// Файлы собраны вручную по устройству форматов. Уровень «partial» с остатком — честно, «clean» с остатком — дыра.
import * as M from '../js/media.js';
const te = new TextEncoder(), L = b => Buffer.from(b).toString('latin1');
const cat = (...a) => new Uint8Array(Buffer.concat(a.map(x => Buffer.from(typeof x === 'string' ? te.encode(x) : x))));
const be = (v, n = 4) => { const o = Buffer.alloc(n); o.writeUIntBE(v, 0, n); return o; };
const S = 'SECRET-59.9386N-30.3141E';
let leaks = 0, held = 0;
async function t(name, bytes, look = [S]) {
  let r; try { r = await M.cleanBytes(bytes); } catch (e) { held++; console.log('  ok   ' + name + ': отказ — ' + e.message); return null; }
  let blob = L(r.bytes); if (r.bytes[0] === 0x50 && r.bytes[1] === 0x4b) blob += await unzipAll(r.bytes);
  const left = look.filter(s => blob.includes(s)), hole = left.length && r.level === 'clean';
  if (hole) leaks++; else held++;
  console.log((hole ? '  FAIL ' : '  ok   ') + name + ': ' + r.level + (left.length ? ', осталось ' + left.join(', ') : ''));
  return { level: r.level, left: left.length };
}
async function inflate(raw) { return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()); }
async function unzipAll(b, d = 0) {
  let s = '', i = 0; b = Buffer.from(b);
  while (i + 30 < b.length && b.readUInt32BE(i) === 0x504b0304) {
    const m = b.readUInt16LE(i + 8), n = b.readUInt32LE(i + 18), nl = b.readUInt16LE(i + 26), x = b.readUInt16LE(i + 28), raw = b.subarray(i + 30 + nl + x, i + 30 + nl + x + n);
    const u = m === 8 ? await inflate(raw) : raw; s += L(u); if (u[0] === 0x50 && u[1] === 0x4b && d < 3) s += await unzipAll(u, d + 1); i += 30 + nl + x + n;
  }
  return s;
}
function zip(files) {                                       // stored
  const lo = [], cd = []; let off = 0;
  for (const [n, d0] of files) {
    const d = Buffer.from(typeof d0 === 'string' ? te.encode(d0) : d0), nm = Buffer.from(n), c = M.crc32(d);
    const h = Buffer.alloc(30); h.writeUInt32BE(0x504b0304, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(c, 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(nm.length, 26);
    const e = Buffer.alloc(46); e.writeUInt32BE(0x504b0102, 0); e.writeUInt32LE(c, 16); e.writeUInt32LE(d.length, 20); e.writeUInt32LE(d.length, 24); e.writeUInt16LE(nm.length, 28); e.writeUInt32LE(off, 42);
    lo.push(h, nm, d); cd.push(e, nm); off += 30 + nm.length + d.length;
  }
  const c = Buffer.concat(cd), z = Buffer.alloc(22); z.writeUInt32BE(0x504b0506, 0); z.writeUInt16LE(files.length, 8); z.writeUInt16LE(files.length, 10); z.writeUInt32LE(c.length, 12); z.writeUInt32LE(off, 16);
  return new Uint8Array(Buffer.concat([...lo, c, z]));
}
const box = (type, ...b) => { const d = cat(...b); return cat(be(d.length + 8), type, d); }, full = (type, ...b) => box(type, be(0), ...b);
const ftyp = (br = 'isom') => box('ftyp', br, be(0), br);
function trak(handler, data, at, entry = 'text', extra = []) {
  return box('trak', full('tkhd', new Uint8Array(80)), box('mdia', full('mdhd', new Uint8Array(20)), full('hdlr', be(0), handler, new Uint8Array(12), 'SubtitleHandler\0'),
    box('minf', box('stbl', full('stsd', be(1), box(entry, new Uint8Array(8), ...extra)), full('stts', be(1), be(1), be(1)), full('stsc', be(1), be(1), be(1), be(1)), full('stsz', be(0), be(1), be(data.length)), full('stco', be(1), be(at))))));
}
function mp4(handler, data, entry, extra, tail = [], inMoov = [], brand) { const f = ftyp(brand); return cat(f, box('mdat', data), box('moov', full('mvhd', new Uint8Array(96)), trak(handler, te.encode(data), f.length + 8, entry, extra), ...inMoov), ...tail); }

console.log('--- mp4/mov');
for (const h of ['meta', 'gpmd', 'camm', 'text', 'sbtl', 'subt', 'fdsc', 'gps ']) await t('mp4: дорожка handler=' + h, mp4(h, S, 'tx3g'));
const comp = Buffer.alloc(32); comp[0] = 17; comp.write('GoPro AVC encoder', 1);
await t('mp4: имя кодера камеры в avc1', mp4('vide', 'videodata', 'avc1', [new Uint8Array(34), comp, new Uint8Array(4)]), ['GoPro AVC encoder']);
await t('mp4: udta в moov', mp4('vide', 'v', 'avc1', [], [], [box('udta', S)]));
await t('mp4: незнакомая коробка в moov (gps )', mp4('vide', 'v', 'avc1', [], [], [box('gps ', S)]));
await t('mp4: незнакомая коробка на верхнем уровне (sefd/thmb)', mp4('vide', 'v', 'avc1', [], [box('sefd', S)]));
await t('mov: старый QuickTime без ftyp (начинается с moov/wide)', cat(box('wide'), mp4('vide', 'v', 'avc1', [], [], [box('udta', S)], 'qt  ').subarray(20)));
{ const f = ftyp(), d = te.encode(S);                        // фрагментированный mp4: дорожка-метаданные в moof/traf
  const init = box('moov', full('mvhd', new Uint8Array(96)), box('trak', full('tkhd', new Uint8Array(80)), box('mdia', full('hdlr', be(0), 'meta', new Uint8Array(12), '\0'), box('minf', box('stbl', full('stsz', be(0), be(0)), full('stsc', be(0)), full('stco', be(0)))))));
  await t('mp4: фрагментированный, дорожка meta', cat(f, init, box('moof', box('traf', full('tfhd', be(1)), full('trun', be(1), be(d.length)))), box('mdat', d))); }
await t('heic', cat(ftyp('heic'), box('meta', S))); await t('avif', cat(ftyp('avif'), box('meta', S)));

console.log('--- jpeg/png/webp/gif');
const seg = (m, d) => { d = cat(d); return cat([0xff, m], be(d.length + 2, 2), d); };
const jpg = cat([0xff, 0xd8], seg(0xe1, 'Exif\0\0' + S), seg(0xe1, 'http://ns.adobe.com/xap/1.0/\0' + S), seg(0xe2, 'ICC_PROFILE\0' + S), seg(0xe2, 'MPF\0' + S), seg(0xed, S), seg(0xfe, S), seg(0xdb, new Uint8Array(65)), seg(0xc0, new Uint8Array(15)), seg(0xda, new Uint8Array(10)), [1, 2, 3, 0xff, 0xd9], S);
await t('jpeg: EXIF+XMP+ICC+MPF+IPTC+COM+хвост', jpg);
const ch = (ty, d) => { const x = cat(ty, d); return cat(be(x.length - 4), x, be(M.crc32(x))); };
await t('png: tEXt/iTXt/eXIf/iCCP + хвост', cat([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10], ch('IHDR', new Uint8Array(13)), ch('tEXt', S), ch('iTXt', S), ch('eXIf', S), ch('iCCP', S), ch('tIME', S), ch('IDAT', [1]), ch('IEND', []), S));
await t('png: частный обязательный чанк', cat([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10], ch('IHDR', new Uint8Array(13)), ch('PRVt', S), ch('IEND', [])));
const le = v => { const o = Buffer.alloc(4); o.writeUInt32LE(v); return o; };
const pad = s => cat(s, s.length & 1 ? [0] : []);
{ const body = cat('WEBP', 'VP8X', le(10), [0x2c, 0, 0, 0, 0, 0, 0, 0, 0, 0], 'VP8L', le(2), [1, 2], 'EXIF', le(S.length), pad(S), 'XMP ', le(S.length), pad(S)); await t('webp: EXIF+XMP+хвост', cat('RIFF', le(body.length), body, S)); 
  const inner = cat(new Uint8Array(16), 'VP8L', le(2), [1, 2], 'EXIF', le(S.length), pad(S)); const b2 = cat('WEBP', 'VP8X', le(10), new Uint8Array(10), 'ANMF', le(inner.length), inner); await t('webp: чужой блок внутри кадра ANMF', cat('RIFF', le(b2.length), b2)); }
await t('gif: комментарий+XMP+хвост', cat('GIF89a', [1, 0, 1, 0, 0, 0, 0, 0x21, 0xfe, S.length], S, [0, 0x21, 0xff, 11], 'XMP DataXMP', [S.length], S, [0, 0x3b], S));

console.log('--- svg/text');
await t('svg: metadata, комментарий, inkscape', te.encode(`<svg><metadata>${S}</metadata><!-- ${S} --><g inkscape:label="${S}"/></svg>`));
await t('svg: inkscape-атрибут в одинарных кавычках', te.encode(`<svg><g inkscape:export-filename='${S}'/></svg>`));
await t('svg: встроенное фото с EXIF (data:image/jpeg)', te.encode(`<svg><image href="data:image/jpeg;base64,${Buffer.from(jpg).toString('base64')}"/></svg>`), [Buffer.from(jpg).toString('base64').slice(0, 60)]);
await t('svg: xlink:href с полным путём', te.encode(`<svg><image xlink:href="file:///C:/Users/IvanPetrov/x.png" sodipodi:absref="C:\\Users\\IvanPetrov"/></svg>`), ['IvanPetrov']);
await t('rtf: {\\info{\\author}}', te.encode(`{\\rtf1{\\info{\\author ${S}}{\\company X}}text}`));
await t('html: meta author', te.encode(`<html><meta name="author" content="${S}"></html>`));
await t('gpx: трек', te.encode(`<gpx creator="${S}"></gpx>`));

console.log('--- звук');
const id3 = (d, fl = 0) => cat('ID3', [4, 0, fl, 0, 0, d.length >> 7, d.length & 127], d);
const fr = cat([0xff, 0xfb, 0x90, 0], new Uint8Array(100));
await t('mp3: ID3v2+APE+ID3v1', cat(id3(S), fr, 'TAG', S.padEnd(125, ' ')));
await t('mp3: ID3v2.4 в конце файла (подвал 3DI)', cat(fr, id3(S, 0x10), '3DI', [4, 0, 0x10, 0, 0, 0, S.length]));
await t('flac с ID3 впереди', cat(id3('x'), 'fLaC', [0, 0, 0, 34], new Uint8Array(34), [0x84, 0, 0, S.length], S, fr));
await t('flac: VORBIS_COMMENT, PICTURE', cat('fLaC', [0, 0, 0, 34], new Uint8Array(34), [4, 0, 0, S.length], S, [0x86, 0, 0, S.length], S, fr));
await t('flac: ID3v1 в хвосте', cat('fLaC', [0x80, 0, 0, 34], new Uint8Array(34), fr, 'TAG', S.padEnd(125, ' ')));
await t('aac (ADTS) с ID3', cat(id3(S), [0xff, 0xf1, 0x50, 0x80], new Uint8Array(100)));
await t('wav: LIST/bext/id3', cat('RIFF', le(200), 'WAVE', 'fmt ', le(16), new Uint8Array(16), 'bext', le(S.length), pad(S), 'data', le(4), [1, 2, 3, 4], 'LIST', le(S.length), pad(S)));
const page = (seq, d, fl = 0) => { d = cat(d); const s = []; let n = d.length; while (n >= 255) { s.push(255); n -= 255; } s.push(n); return cat('OggS', [0, fl], new Uint8Array(12), le(seq), le(0), [s.length], s, d); };
const tags = (p, v) => cat(p, le(3), 'enc', le(1), le(v.length), v);
await t('ogg opus: теги', cat(page(0, 'OpusHead' + '\0'.repeat(11), 2), page(1, tags('OpusTags', 'ARTIST=' + S)), page(2, 'audio')));
await t('ogg speex: теги', cat(page(0, 'Speex   ' + '\0'.repeat(72), 2), page(1, tags('', 'ARTIST=' + S))));
await t('ogg flac: теги', cat(page(0, cat([0x7f], 'FLAC', [1, 0, 0, 1], 'fLaC', [0, 0, 0, 34], new Uint8Array(34)), 2), page(1, cat([0x84, 0, 0, 60], tags('', 'ARTIST=' + S)))));
await t('ogg theora: теги', cat(page(0, cat([0x80], 'theora', new Uint8Array(30)), 2), page(1, cat([0x81], 'theora', tags('', 'ARTIST=' + S)))));
await t('ogg opus: тег после обложки больше 16 страниц', (() => { const v = 'METADATA_BLOCK_PICTURE=' + 'A'.repeat(65025 * 17), w = 'ARTIST=' + S; let d = cat('OpusTags', le(3), 'enc', le(2), le(v.length), v, le(w.length), w); const ps = [page(0, 'OpusHead' + '\0'.repeat(11), 2)]; for (let i = 0, q = 1; i < d.length; i += 65025, q++) { const c = d.subarray(i, i + 65025); ps.push(c.length === 65025 ? cat('OggS', new Uint8Array(14), le(q), le(0), [255], new Uint8Array(255).fill(255), c) : page(q, c)); } return cat(...ps); })());

console.log('--- webm/mkv');
const el = (id, d, unk) => { d = cat(d); const i = Buffer.from(id, 'hex'); return cat(i, unk ? [0x01, 255, 255, 255, 255, 255, 255, 255] : cat([0x40 | d.length >> 8], [d.length & 255]), d); };
const eb = el('1a45dfa3', el('4282', 'webm')), tg = el('1254c367', el('7373', S));
await t('webm: Tags и Title', cat(eb, el('18538067', cat(el('1549a966', el('7ba9', S)), tg))));
await t('mkv: SegmentFilename', cat(eb, el('18538067', el('1549a966', el('7384', S)))), );
await t('mkv: главы (ChapString)', cat(eb, el('18538067', el('1043a770', el('45b9', el('b6', el('80', el('85', S))))))));
await t('webm: Tags после Cluster неизвестной длины (MediaRecorder)', cat(eb, el('18538067', cat(el('1549a966', el('4d80', 'x')), el('1f43b675', el('e7', [0]), true), tg), true)));

console.log('--- office');
const ct = ['[Content_Types].xml', '<Types/>'], doc = ['word/document.xml', '<w:document/>'];
const xl = zip([ct, ['docProps/core.xml', `<dc:creator>${S}</dc:creator>`], ['xl/workbook.xml', '<workbook/>']]);
await t('docx: core/app/комментарии', zip([ct, doc, ['docProps/core.xml', S], ['docProps/app.xml', S], ['word/comments.xml', `<w:comment w:author="${S}" w:initials="${S}"/>`]]));
await t('docx: вложенная таблица word/embeddings/*.xlsx', zip([ct, doc, ['word/embeddings/t.xlsx', xl]]));
await t('docx: атрибут в одинарных кавычках', zip([ct, ['word/document.xml', `<w:ins w:author='${S}'/>`]]));
await t('docx: customXml', zip([ct, doc, ['customXml/item1.xml', `<a>${S}</a>`]]));
await t('docx: картинка tiff/heic/svg в media', zip([ct, doc, ['word/media/a.svg', `<svg><metadata>${S}</metadata></svg>`]]));
await t('pptx: ppt/authors.xml (новые комментарии)', zip([ct, ['ppt/presentation.xml', '<p/>'], ['ppt/authors.xml', `<p188:author id="{1}" name="${S}" initials="IP" userId="ivan@example.com" providerId="AD"/>`]]));
await t('xlsx: workbook fileSharing userName', zip([ct, ['xl/workbook.xml', `<workbook><fileSharing userName="${S}"/></workbook>`]]));
await t('xlsx: xl/persons + threadedComments', zip([ct, ['xl/workbook.xml', '<workbook/>'], ['xl/persons/person.xml', `<person displayName="${S}" userId="${S}"/>`]]));
await t('xlsx: xl/connections, внешняя книга по пути', zip([ct, ['xl/workbook.xml', '<workbook/>'], ['xl/externalLinks/_rels/externalLink1.xml.rels', `<Relationship Target="/Users/${S}/b.xlsx" TargetMode="External"/>`]]));
await t('xlsx: printerSettings (имя принтера)', zip([ct, ['xl/workbook.xml', '<workbook/>'], ['xl/printerSettings/printerSettings1.bin', S]]));
await t('odt: meta.xml, dc:creator', zip([['mimetype', 'application/vnd.oasis.opendocument.text'], ['meta.xml', S], ['content.xml', `<dc:creator>${S}</dc:creator>`]]));
await t('odt: meta:initial-creator у пометки, loext:sender-initials', zip([['mimetype', 'application/vnd.oasis.opendocument.text'], ['content.xml', `<office:annotation><meta:creator-initials>${S}</meta:creator-initials></office:annotation>`]]));
await t('zip: имена файлов и вложенный docx', zip([['a.docx', zip([ct, doc, ['docProps/core.xml', S]])]]));
console.log('--- и то, что руна умеет, она стирает полностью');
const must = async (name, bytes, level = 'clean') => { const r = await t(name, bytes); if (!r || r.left || r.level !== level) { leaks++; console.log('  FAIL ' + name + ': должно быть стёрто, уровень ' + level); } };
await must('mp4 с субтитрами дрона', mp4('sbtl', S, 'tx3g'));
await must('docx с таблицей внутри', zip([ct, doc, ['word/embeddings/t.xlsx', xl]]));
await must('pptx с авторами комментариев', zip([ct, ['ppt/presentation.xml', '<p/>'], ['ppt/authors.xml', `<p188:author name='${S}' initials="IP"/>`]]));
await must('xlsx с принтером', zip([ct, ['xl/workbook.xml', '<workbook/>'], ['xl/printerSettings/printerSettings1.bin', S]]));
await must('docx с пустым списком источников', zip([ct, doc, ['customXml/item1.xml', '<b:Sources xmlns:b="x"/>'], ['docProps/core.xml', S]]));
await must('flac с ID3 впереди', cat(id3('x'), 'fLaC', [0, 0, 0, 34], new Uint8Array(34), [0x84, 0, 0, S.length], S, fr));
await must('webm с тегами после записи «на лету»', cat(eb, el('18538067', cat(el('1549a966', el('4d80', 'x')), el('1f43b675', el('e7', [0]), true), tg), true)));
await must('svg с фото внутри', te.encode(`<svg><image href="data:image/jpeg;base64,${Buffer.from(jpg).toString('base64')}"/></svg>`), 'partial');
console.log('--- размер картинки в пикселях виден до показа');
{
  const M = await import('../js/media.js'), be = v => [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255], le = v => [v & 255, v >> 8], W = 60000, H = 50000;
  const sof = (w, h, m = 0xc2) => [0xff, m, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0], pad = new Array(20).fill(0);
  const x = {
    png: cat([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13], 'IHDR', be(W), be(H), pad),
    'gif, экран': cat('GIF89a', le(W), le(H), [0, 0, 0], pad),
    'gif, первый кадр больше экрана': cat('GIF89a', le(1), le(1), [0x80, 0, 0], [0, 0, 0, 255, 255, 255], [0x21, 0xf9, 4, 0, 0, 0, 0, 0], [0x2c, 0, 0, 0, 0], le(W), le(H), pad),
    'jpeg, кадр после чужих сегментов': cat([255, 216, 255, 0xe1, 0, 8], [255, 0xc0, 0, 11, 8, 0], sof(W, H), pad),
    'jpeg, мусор и заполнители перед кадром': cat([255, 216, 255, 0xdb, 0, 4, 1, 2, 7, 7, 255, 255], sof(W, H), pad),
    'webp vp8x': cat('RIFF', [0, 0, 0, 0], 'WEBPVP8X', [10, 0, 0, 0, 0, 0, 0, 0], [0x5f, 0xea, 0, 0x4f, 0xc3, 0], pad),
  };
  for (const [name, b] of Object.entries(x)) { const n = M.pixels(b), good = n === W * H && n > M.PIC_MAX; if (!good) leaks++; console.log((good ? '  ok   ' : '  FAIL ') + name + ': ' + n); }
  const uri = b => 'data:image/jpeg;base64,' + Buffer.from(b).toString('base64');
  const good = !M.smallPic(uri(cat([255, 216], sof(W, H), pad))) && M.smallPic(uri(cat([255, 216], sof(320, 240), pad))) && M.pixels(jpg) <= M.PIC_MAX;
  if (!good) leaks++; console.log((good ? '  ok   ' : '  FAIL ') + 'превью и аватары: крошечный файл с огромной картинкой не принимается');
  const bmp = Buffer.alloc(1080); bmp.write('BM'); bmp.writeUInt32LE(40, 14); bmp.writeInt32LE(30000, 18); bmp.writeInt32LE(30000, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(8, 28); bmp.writeUInt32LE(1, 30);
  const other = !M.smallPic(uri(bmp)) && !M.smallPic(uri(cat('GIF89a', le(9), le(9), pad)));
  if (!other) leaks++; console.log((other ? '  ok   ' : '  FAIL ') + 'превью и аватары: не jpeg под видом jpeg не принимается');
}
console.log('\n' + (leaks ? 'ЕСТЬ ПРОБЛЕМЫ ✗ (' + leaks + ')' : 'ВСЁ ВЕРНО ✓'));
process.exitCode = leaks ? 1 : 0;
