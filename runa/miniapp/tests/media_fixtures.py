#!/usr/bin/env python3
"""Образцы файлов с метаданными для tests/test_media.mjs и проверка того, что очищенные файлы открываются.

  python media_fixtures.py make <папка>     — создать образцы
  python media_fixtures.py check <папка>    — открыть очищенные (*.clean.*) и сравнить с исходными
"""
import io
import json
import os
import struct
import sys
import wave
import zipfile
import zlib

from PIL import Image, ImageDraw, PngImagePlugin

SECRET = 'SECRET-Ivan-Petrov'   # эта строка не должна пережить очистку ни в одном файле
GPS = {1: 'N', 2: (55.0, 45.0, 21.0), 3: 'E', 4: (37.0, 37.0, 2.0)}


def picture(w=320, h=200):
    im = Image.new('RGB', (w, h), (30, 120, 200))
    d = ImageDraw.Draw(im)
    d.rectangle([20, 20, 140, 120], fill=(250, 200, 40))
    d.ellipse([160, 40, 300, 180], fill=(200, 30, 60))
    return im


def exif(orientation=6):
    e = Image.Exif()
    e[0x010F] = 'Apple ' + SECRET          # Make
    e[0x0110] = 'iPhone 15 Pro'           # Model
    e[0x0131] = 'Photoshop ' + SECRET     # Software
    e[0x0132] = '2026:11:10 14:22:33'     # DateTime
    e[0x013B] = SECRET                    # Artist
    e[0x0112] = orientation
    e.get_ifd(0x8825).update(GPS)
    return e.tobytes()


def ogg_crc(data):
    t = []
    for i in range(256):
        r = i << 24
        for _ in range(8):
            r = ((r << 1) ^ 0x04C11DB7) if r & 0x80000000 else (r << 1)
        t.append(r & 0xFFFFFFFF)
    c = 0
    for x in data:
        c = ((c << 8) ^ t[((c >> 24) ^ x) & 255]) & 0xFFFFFFFF
    return c


def ogg_page(seq, payload, flags=0):
    lace = []
    n = len(payload)
    while n >= 255:
        lace.append(255)
        n -= 255
    lace.append(n)
    head = b'OggS' + bytes([0, flags]) + struct.pack('<qII', 0, 1234, seq) + b'\0\0\0\0' + bytes([len(lace)]) + bytes(lace)
    page = bytearray(head + payload)
    struct.pack_into('<I', page, 22, ogg_crc(page))
    return bytes(page)


def box(t, body):
    return struct.pack('>I', 8 + len(body)) + t.encode('latin1') + body


def full(t, body, v=0):
    return box(t, bytes([v, 0, 0, 0]) + body)


def mp4():
    vid = b'\x11' * 600                      # «кадры видео» — должны остаться как есть
    gps = ('+55.7558+037.6173/' + SECRET).encode()   # дорожка-метаданные с координатами в mdat
    ftyp = box('ftyp', b'isom\0\0\x02\0isomiso2mp41')
    date = struct.pack('>II', 3_900_000_000, 3_900_000_001)

    def trak(handler, name, off, size):
        stbl = box('stbl', full('stsd', struct.pack('>I', 0)) + full('stts', struct.pack('>I', 0))
                   + full('stsc', struct.pack('>IIII', 1, 1, 1, 1)) + full('stsz', struct.pack('>III', size, 1, 0))
                   + full('stco', struct.pack('>II', 1, off)))
        hdlr = full('hdlr', struct.pack('>I', 0) + handler.encode() + b'\0' * 12 + name.encode() + b'\0')
        mdia = box('mdia', full('mdhd', date + struct.pack('>IIHH', 600, 600, 0, 0)) + hdlr + box('minf', stbl))
        return box('trak', full('tkhd', date + b'\0' * 72) + mdia)

    def build(off_v, off_g):
        udta = box('udta', box('\xa9xyz', struct.pack('>HH', 18, 0) + ('+55.7558+037.6173/' + SECRET).encode()))
        meta = full('meta', box('hdlr', b'\0' * 8 + b'mdta' + b'\0' * 13) + box('keys', ('com.apple.quicktime.model' + SECRET).encode()))
        moov = box('moov', full('mvhd', date + b'\0' * 88) + trak('vide', 'Core Media Video ' + SECRET, off_v, len(vid))
                   + trak('meta', 'Core Media Metadata', off_g, len(gps)) + udta + meta)
        return moov
    moov = build(0, 0)
    base = len(ftyp) + len(moov) + 8
    moov = build(base, base + len(vid))
    return ftyp + moov + box('mdat', vid + gps), base, len(vid)


def ebml_id(v):
    return v.to_bytes((v.bit_length() + 7) // 8, 'big')


def ebml_size(n):
    return bytes([0x08]) + n.to_bytes(4, 'big')      # 5 байт: 0x08 xx xx xx xx


def el(i, body):
    return ebml_id(i) + ebml_size(len(body)) + body


def webm():
    info = el(0x2AD7B1, (1000000).to_bytes(3, 'big')) + el(0x4D80, b'Lavf ' + SECRET.encode()) + el(0x5741, b'Chrome ' + SECRET.encode()) \
        + el(0x7BA9, SECRET.encode()) + el(0x4461, b'\x01' * 8) + el(0x73A4, b'\x07' * 16)
    tracks = el(0x1654AE6B, el(0xAE, el(0xD7, b'\x01') + el(0x536E, ('камера ' + SECRET).encode()) + el(0x86, b'V_VP8')))
    cluster = el(0x1F43B675, el(0xE7, b'\0') + el(0xA3, b'\x81\0\0\x80' + b'\x22' * 300))
    tags = el(0x1254C367, el(0x7373, el(0x67C8, el(0x45A3, b'COMMENT') + el(0x4487, SECRET.encode()))))
    seg = ebml_id(0x18538067) + bytes([0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]) + el(0x1549A966, info) + tracks + cluster + tags
    return el(0x1A45DFA3, el(0x4282, b'webm')) + seg


def make(d):
    os.makedirs(d, exist_ok=True)
    im = picture()
    meta = {}
    # JPEG: EXIF с GPS и поворотом, ICC, комментарий, хвост Motion Photo после конца
    b = io.BytesIO()
    im.save(b, 'JPEG', quality=90, exif=exif(6), icc_profile=b'ICC ' + SECRET.encode() * 4, comment=SECRET.encode())
    jpg = b.getvalue() + b'\0\0\0\x18ftypmp42' + SECRET.encode() * 10
    open(os.path.join(d, 'photo.jpg'), 'wb').write(jpg)
    # PNG: текст, iTXt, время, eXIf, ICC, хвост после IEND
    info = PngImagePlugin.PngInfo()
    info.add_text('Author', SECRET)
    info.add_itxt('Comment', SECRET + ' ünï')
    b = io.BytesIO()
    im.save(b, 'PNG', pnginfo=info, exif=exif(1), icc_profile=b'ICC ' + SECRET.encode() * 4)
    png = b.getvalue()
    png = png[:33] + struct.pack('>I', 7) + b'tIME' + b'\x07\xea\x0b\x0a\x0e\x16\x21' + struct.pack('>I', zlib.crc32(b'tIME\x07\xea\x0b\x0a\x0e\x16\x21')) + png[33:] + SECRET.encode()
    open(os.path.join(d, 'shot.png'), 'wb').write(png)
    # WebP с EXIF и XMP
    b = io.BytesIO()
    im.save(b, 'WEBP', quality=90, exif=exif(1), xmp=('<x:xmpmeta>' + SECRET + '</x:xmpmeta>').encode(), icc_profile=b'ICC ' + SECRET.encode() * 4)
    open(os.path.join(d, 'pic.webp'), 'wb').write(b.getvalue())
    # GIF: анимация из двух кадров, комментарий
    b = io.BytesIO()
    im.save(b, 'GIF', save_all=True, append_images=[im.rotate(90, expand=False)], loop=0, duration=200, comment=SECRET.encode())
    open(os.path.join(d, 'anim.gif'), 'wb').write(b.getvalue())
    # MP4 (собран вручную): udta ©xyz, meta Apple, дорожка-метаданные с координатами, даты
    m, voff, vlen = mp4()
    open(os.path.join(d, 'clip.mp4'), 'wb').write(m)
    meta['mp4'] = {'voff': voff, 'vlen': vlen}
    open(os.path.join(d, 'rec.webm'), 'wb').write(webm())
    # MP3: ID3v2 с обложкой, кадры, APE, ID3v1
    id3body = b'TPE1' + struct.pack('>I', len(SECRET) + 1) + b'\0\0\0' + SECRET.encode()
    sz = len(id3body)
    syncsafe = bytes([(sz >> 21) & 127, (sz >> 14) & 127, (sz >> 7) & 127, sz & 127])
    frames = (b'\xff\xfb\x90\x64' + b'\x33' * 413) * 5
    item = struct.pack('<II', len(SECRET), 0) + b'Artist\0' + SECRET.encode()
    ape = item + b'APETAGEX' + struct.pack('<IIII', 2000, len(item) + 32, 1, 0) + b'\0' * 8
    v1 = b'TAG' + SECRET.encode().ljust(125, b'\0')[:125]
    open(os.path.join(d, 'song.mp3'), 'wb').write(b'ID3\x03\0\0' + syncsafe + id3body + frames + ape + v1)
    meta['mp3'] = {'frames': frames.hex()}
    # FLAC: STREAMINFO, VORBIS_COMMENT, PICTURE, кадры
    si = b'\0' + (34).to_bytes(3, 'big') + b'\x10' * 34
    vc = b'\x04' + (len(SECRET) + 8).to_bytes(3, 'big') + struct.pack('<I', len(SECRET)) + SECRET.encode() + b'\0\0\0\0'
    pic = b'\x86' + (len(SECRET)).to_bytes(3, 'big') + SECRET.encode()
    open(os.path.join(d, 'track.flac'), 'wb').write(b'fLaC' + si + vc + pic + b'\xff\xf8' + b'\x44' * 200)
    # WAV: звук и LIST/INFO с автором и программой
    b = io.BytesIO()
    with wave.open(b, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000); w.writeframes(b'\x01\x02' * 4000)
    wav = bytearray(b.getvalue())
    info_chunk = b'LIST' + struct.pack('<I', 4 + 8 + len(SECRET) + 1 + 1) + b'INFO' + b'IART' + struct.pack('<I', len(SECRET) + 1) + SECRET.encode() + b'\0\0'
    wav += info_chunk
    struct.pack_into('<I', wav, 4, len(wav) - 8)
    open(os.path.join(d, 'voice.wav'), 'wb').write(bytes(wav))
    # Ogg Opus: OpusHead, OpusTags (программа и теги), «звук»
    head = b'OpusHead' + bytes([1, 1]) + struct.pack('<HIhB', 312, 48000, 0, 0)
    vendor = ('libopus ' + SECRET).encode()
    tags = b'OpusTags' + struct.pack('<I', len(vendor)) + vendor + struct.pack('<I', 2)
    for c in ('ENCODER=' + SECRET, 'ARTIST=' + SECRET):
        tags += struct.pack('<I', len(c.encode())) + c.encode()
    open(os.path.join(d, 'note.ogg'), 'wb').write(ogg_page(0, head, 2) + ogg_page(1, tags) + ogg_page(2, b'\x55' * 300, 4))
    # PDF: Info открытым текстом, ID, XMP
    pdf = ('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Metadata 4 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n'
           '3 0 obj\n<< /Author (' + SECRET + ' \\(home\\)) /Producer (Microsoft Word) /CreationDate (D:20261110142233+03\'00\') /Title <FEFF0041> >>\nendobj\n'
           '4 0 obj\n<< /Type /Metadata /Subtype /XML /Length 60 >>\nstream\n<x:xmpmeta xmlns:x="adobe:ns:meta/">' + SECRET + '</x:xmpmeta>\nendstream\nendobj\n'
           'xref\n0 5\ntrailer\n<< /Root 1 0 R /Info 3 0 R /ID [<0123456789ABCDEF0123456789ABCDEF><0123456789ABCDEF0123456789ABCDEF>] >>\nstartxref\n0\n%%EOF\n')
    open(os.path.join(d, 'doc.pdf'), 'wb').write(pdf.encode('latin1'))
    # DOCX: свойства, комментарии, rsid, путь к шаблону, миниатюра, картинка внутри с GPS
    b = io.BytesIO()
    im.save(b, 'JPEG', exif=exif(1))
    with zipfile.ZipFile(os.path.join(d, 'report.docx'), 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/docProps/thumbnail.jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="x"/></Types>')
        z.writestr('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="r"><Relationship Id="rId1" Type="t" Target="word/document.xml"/><Relationship Id="rId2" Type="th" Target="docProps/thumbnail.jpeg"/></Relationships>')
        z.writestr('docProps/core.xml', '<cp:coreProperties><dc:creator>' + SECRET + '</dc:creator><cp:lastModifiedBy>' + SECRET + '</cp:lastModifiedBy><dcterms:created>2026-11-10T14:22:33Z</dcterms:created></cp:coreProperties>')
        z.writestr('docProps/app.xml', '<Properties><Company>' + SECRET + '</Company><Template>Normal.dotm</Template><TotalTime>42</TotalTime></Properties>')
        z.writestr('docProps/thumbnail.jpeg', b.getvalue())
        z.writestr('word/document.xml', '<w:document><w:body><w:p w:rsidR="00A1B2C3" w:rsidRDefault="00D4E5F6"><w:r><w:t>привет</w:t></w:r><w:ins w:id="1" w:author="' + SECRET + '" w:date="2026-11-10T14:22:00Z"><w:r><w:t>правка</w:t></w:r></w:ins></w:p></w:body></w:document>')
        z.writestr('word/comments.xml', '<w:comments><w:comment w:id="0" w:author="' + SECRET + '" w:initials="MK" w:date="2026-11-10T14:22:00Z"><w:p><w:r><w:t>коммент</w:t></w:r></w:p></w:comment></w:comments>')
        z.writestr('word/settings.xml', '<w:settings><w:rsids><w:rsidRoot w:val="00A1B2C3"/></w:rsids><w:attachedTemplate r:id="rId1"/></w:settings>')
        z.writestr('word/_rels/settings.xml.rels', '<Relationships><Relationship Id="rId1" Type="t" Target="file:///C:\\Users\\' + SECRET + '\\Templates\\Normal.dotm" TargetMode="External"/></Relationships>')
        z.writestr('word/people.xml', '<w15:people><w15:person w15:author="' + SECRET + '"><w15:presenceInfo w15:providerId="AD" w15:userId="S::' + SECRET + '@corp.ru"/></w15:person></w15:people>')
        z.writestr('word/media/image1.jpeg', b.getvalue())
    with zipfile.ZipFile(os.path.join(d, 'table.xlsx'), 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<Types/>')
        z.writestr('xl/workbook.xml', '<workbook><mc:AlternateContent xmlns:mc="m"><mc:Choice Requires="x15"><x15ac:absPath url="C:\\Users\\' + SECRET + '\\Desktop\\" xmlns:x15ac="a"/></mc:Choice></mc:AlternateContent><sheets/></workbook>')
        z.writestr('xl/comments1.xml', '<comments><authors><author>' + SECRET + '</author></authors></comments>')
        z.writestr('xl/persons/person.xml', '<personList><person displayName="' + SECRET + '" id="{1}" userId="' + SECRET + '@x.ru" providerId="AD"/></personList>')
    # обычный архив: время, комментарий, «лишние поля»
    with zipfile.ZipFile(os.path.join(d, 'pack.zip'), 'w', zipfile.ZIP_DEFLATED) as z:
        z.comment = SECRET.encode()
        zi = zipfile.ZipInfo('readme.txt', date_time=(2026, 11, 10, 14, 22, 32))
        zi.extra = struct.pack('<HHBI', 0x5455, 5, 1, 1_800_000_000)
        zi.comment = SECRET.encode()
        z.writestr(zi, 'внутри архива')
    open(os.path.join(d, 'logo.svg'), 'w', encoding='utf-8').write(
        '<?xml version="1.0"?>\n<!-- Created by ' + SECRET + ' -->\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="i" xmlns:sodipodi="s" sodipodi:docname="' + SECRET + '.svg" inkscape:export-filename="C:\\Users\\' + SECRET + '\\a.png">'
        '<metadata><rdf:RDF><dc:creator>' + SECRET + '</dc:creator></rdf:RDF></metadata><sodipodi:namedview id="n" inkscape:zoom="1"/><circle r="5"/></svg>')
    open(os.path.join(d, 'notes.txt'), 'w', encoding='utf-8').write('просто текст\n')
    # PDF «поновее»: словарь с автором спрятан в сжатом потоке объектов, XMP сжат, внутри фото с EXIF (как у скана с телефона)
    b = io.BytesIO()
    im.save(b, 'JPEG', quality=90, exif=exif(1))
    photo = b.getvalue()
    info = '<< /Author (' + SECRET + ') /Creator (Acrobat ' + SECRET + ') /CreationDate (D:20261110142233) >>'
    head = ('3 0 1 %d ' % (len(info) + 1)).encode()
    objstm = zlib.compress(head + (info + ' << /Type /Catalog /Pages 2 0 R >>').encode('latin1'), 9)
    xmp = zlib.compress(('<x:xmpmeta xmlns:x="adobe:ns:meta/"><dc:creator>' + SECRET + '</dc:creator></x:xmpmeta>').encode() + b' ' * 2000, 9)
    page = zlib.compress(b'BT /F1 12 Tf (text of the page) Tj ET', 9)
    hard = zlib.compress(('5 0 << /Author (' + SECRET + ') >>').encode('latin1'), 9)
    parts, offs = [b'%PDF-1.5\n%\xe2\xe3\xcf\xd3\n'], []

    def obj(n, dic, data, length=None):
        offs.append(sum(len(x) for x in parts))
        parts.append(('%d 0 obj\n<< %s /Length %s >>\nstream\n' % (n, dic, length or len(data))).encode('latin1') + data + b'\nendstream\nendobj\n')
    obj(5, '/Type /ObjStm /N 2 /First %d /Filter /FlateDecode' % len(head), objstm)
    obj(6, '/Type /Metadata /Subtype /XML /Filter /FlateDecode', xmp)
    obj(7, '/Type /XObject /Subtype /Image /Width 320 /Height 200 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', photo)
    obj(8, '/Filter /FlateDecode', page)
    obj(9, '/Type /ObjStm /N 1 /First 4 /Filter /FlateDecode', hard, '10 0 R')   # длина ссылкой: такой блок руна не трогает и честно говорит
    offs.append(sum(len(x) for x in parts))
    parts.append(b'10 0 obj\n%d\nendobj\ntrailer\n<< /Root 1 0 R /Info 3 0 R /ID [<0123456789ABCDEF0123456789ABCDEF><0123456789ABCDEF0123456789ABCDEF>] >>\nstartxref\n0\n%%%%EOF\n' % len(hard))
    open(os.path.join(d, 'deep.pdf'), 'wb').write(b''.join(parts))
    meta['pdf'] = {'offs': offs, 'page': page.hex(), 'size': sum(len(x) for x in parts)}
    # архив с вложениями: фото с геометкой в папке, документ, архив в архиве, картинка без сжатия, текст
    with zipfile.ZipFile(os.path.join(d, 'bundle.zip'), 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('фото/отпуск.jpg', photo)
        z.writestr('doc/report.docx', open(os.path.join(d, 'report.docx'), 'rb').read())
        inner = io.BytesIO()
        with zipfile.ZipFile(inner, 'w', zipfile.ZIP_STORED) as z2:
            z2.writestr('deep.jpg', photo)
        z.writestr('nested.zip', inner.getvalue())
        z.writestr('readme.txt', 'просто текст')
        z.writestr('пустая папка/', '')
        z.writestr(zipfile.ZipInfo('stored.png'), png, zipfile.ZIP_STORED)
    # архив, где не всё поддаётся: незнакомый файл и pdf
    with zipfile.ZipFile(os.path.join(d, 'mixed.zip'), 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('a.jpg', photo)
        z.writestr('blob.bin', bytes(range(256)) * 4)
        z.writestr('doc.pdf', open(os.path.join(d, 'doc.pdf'), 'rb').read())
    open(os.path.join(d, 'raw.bin'), 'wb').write(bytes(range(256)) * 4)
    json.dump(meta, open(os.path.join(d, 'meta.json'), 'w'))


def check(d):
    res = {}
    src = picture()

    def same_pixels(a, b, tol=12):
        a, b = a.convert('RGB'), b.convert('RGB')
        if a.size != b.size:
            return False
        pa, pb = a.load(), b.load()
        for x in range(0, a.size[0], 17):
            for y in range(0, a.size[1], 13):
                if max(abs(i - j) for i, j in zip(pa[x, y], pb[x, y])) > tol:
                    return False
        return True
    j = Image.open(os.path.join(d, 'photo.clean.jpg'))
    j.load()
    ex = j.getexif()
    res['jpeg_opens'] = same_pixels(j, Image.open(os.path.join(d, 'photo.jpg')), 0)   # сжатые данные не тронуты: пиксели те же
    res['jpeg_orientation_kept'] = ex.get(0x0112) == 6 and len(ex) == 1 and not ex.get_ifd(0x8825)
    res['jpeg_no_icc'] = 'icc_profile' not in j.info
    p = Image.open(os.path.join(d, 'shot.clean.png'))
    p.load()
    res['png_opens'] = same_pixels(p, src, 0)
    res['png_no_text'] = not any(k in p.info for k in ('Author', 'Comment', 'exif', 'icc_profile'))
    w = Image.open(os.path.join(d, 'pic.clean.webp'))
    w.load()
    res['webp_opens'] = same_pixels(w, Image.open(os.path.join(d, 'pic.webp')), 0) and not w.info.get('exif') and not w.info.get('xmp') and not w.info.get('icc_profile')
    g = Image.open(os.path.join(d, 'anim.clean.gif'))
    res['gif_frames'] = getattr(g, 'n_frames', 1) == 2 and g.info.get('loop') == 0 and not g.info.get('comment')
    with wave.open(os.path.join(d, 'voice.clean.wav')) as wv:
        res['wav_opens'] = wv.readframes(4000) == b'\x01\x02' * 4000
    for name in ('report.clean.docx', 'table.clean.xlsx', 'pack.clean.zip'):
        with zipfile.ZipFile(os.path.join(d, name)) as z:
            res[name + '_crc_ok'] = z.testzip() is None
            res[name + '_no_secret'] = not any(SECRET in z.read(n).decode('utf-8', 'ignore') for n in z.namelist())
            res[name + '_dates'] = all(i.date_time == (1980, 1, 1, 0, 0, 0) and not i.extra and not i.comment for i in z.infolist()) and not z.comment
            if name.startswith('report'):
                im = Image.open(io.BytesIO(z.read('word/media/image1.jpeg')))
                res['docx_image_no_exif'] = not im.getexif().get_ifd(0x8825) and not im.getexif().get(0x010F)
                res['docx_no_thumbnail'] = 'docProps/thumbnail.jpeg' not in z.namelist()
                res['docx_text_kept'] = 'привет' in z.read('word/document.xml').decode() and 'правка' in z.read('word/document.xml').decode()
            if name.startswith('pack'):
                res['zip_content_kept'] = z.read('readme.txt').decode() == 'внутри архива'
    # глубокий PDF: разбираем сами — каждый блок на своём месте, длина в словаре верная, внутри нет секрета
    meta = json.load(open(os.path.join(d, 'meta.json')))['pdf']
    pdf = open(os.path.join(d, 'deep.clean.pdf'), 'rb').read()
    res['pdf_same_size'] = len(pdf) == meta['size']
    res['pdf_objects_in_place'] = all(pdf[o:o + 8].split(b' ')[0].isdigit() and b' 0 obj' in pdf[o:o + 10] for o in meta['offs'])
    streams, good = {}, True
    for n, o in zip((5, 6, 7, 8, 9), meta['offs']):
        s = pdf.index(b'stream\n', o) + 7
        dic = pdf[o:s]
        if b'0 R' in dic.split(b'/Length')[1]:
            streams[n] = None
            continue
        ln = int(dic.split(b'/Length')[1].split()[0])
        good = good and pdf[s + ln:s + ln + 10] == b'\nendstream' and pdf.index(b'endobj', s + ln) < pdf.index(b' 0 obj', s + ln)
        streams[n] = pdf[s:s + ln]
    res['pdf_lengths_and_endstream_ok'] = good
    objs = zlib.decompress(streams[5])
    res['pdf_objstm_no_secret'] = SECRET.encode() not in objs and b'Acrobat' not in objs and b'D:2026' not in objs
    res['pdf_objstm_structure_kept'] = objs.startswith(b'3 0 1 ') and b'/Type /Catalog /Pages 2 0 R' in objs and b'/Author (' in objs
    res['pdf_xmp_wiped'] = zlib.decompress(streams[6]).strip() == b''
    pim = Image.open(io.BytesIO(streams[7]))
    pim.load()
    res['pdf_photo_no_exif'] = len(pim.getexif()) == 0 and SECRET.encode() not in streams[7] and same_pixels(pim, Image.open(io.BytesIO(open(os.path.join(d, 'bundle.zip'), 'rb').read() and zipfile.ZipFile(os.path.join(d, 'bundle.zip')).read('фото/отпуск.jpg'))), 0)
    res['pdf_page_untouched'] = streams[8].hex() == meta['page']
    res['pdf_trailer_id_wiped'] = b'0123456789ABCDEF' not in pdf
    # архив с вложениями
    with zipfile.ZipFile(os.path.join(d, 'bundle.clean.zip')) as z:
        res['bundle_crc_ok'] = z.testzip() is None
        res['bundle_names_kept'] = sorted(z.namelist()) == sorted(['фото/отпуск.jpg', 'doc/report.docx', 'nested.zip', 'readme.txt', 'пустая папка/', 'stored.png'])
        ph = Image.open(io.BytesIO(z.read('фото/отпуск.jpg')))
        ph.load()
        res['bundle_photo_no_gps'] = not ph.getexif().get_ifd(0x8825) and SECRET.encode() not in z.read('фото/отпуск.jpg') and same_pixels(ph, Image.open(os.path.join(d, 'photo.jpg')), 40)
        with zipfile.ZipFile(io.BytesIO(z.read('doc/report.docx'))) as dz:
            res['bundle_docx_clean'] = dz.testzip() is None and not any(SECRET in dz.read(n).decode('utf-8', 'ignore') for n in dz.namelist()) and 'привет' in dz.read('word/document.xml').decode()
        with zipfile.ZipFile(io.BytesIO(z.read('nested.zip'))) as nz:
            res['bundle_nested_clean'] = nz.testzip() is None and SECRET.encode() not in nz.read('deep.jpg') and len(Image.open(io.BytesIO(nz.read('deep.jpg'))).getexif()) == 0
        sp = Image.open(io.BytesIO(z.read('stored.png')))
        sp.load()
        res['bundle_stored_png_clean'] = SECRET.encode() not in z.read('stored.png') and same_pixels(sp, src, 0) and z.getinfo('stored.png').compress_type == zipfile.ZIP_STORED
        res['bundle_text_kept'] = z.read('readme.txt').decode() == 'просто текст'
        res['bundle_dates'] = all(i.date_time == (1980, 1, 1, 0, 0, 0) and not i.extra and not i.comment for i in z.infolist())
    with zipfile.ZipFile(os.path.join(d, 'mixed.clean.zip')) as z:
        res['mixed_crc_ok'] = z.testzip() is None
        res['mixed_unknown_file_untouched'] = z.read('blob.bin') == bytes(range(256)) * 4
        res['mixed_photo_and_pdf_clean'] = SECRET.encode() not in z.read('a.jpg') and SECRET.encode() not in z.read('doc.pdf')
    ogg = open(os.path.join(d, 'note.clean.ogg'), 'rb').read()
    ok = True
    i = 0
    while i < len(ogg):
        segs = ogg[i + 26]
        n = sum(ogg[i + 27:i + 27 + segs])
        page = bytearray(ogg[i:i + 27 + segs + n])
        crc = struct.unpack_from('<I', page, 22)[0]
        page[22:26] = b'\0\0\0\0'
        ok = ok and ogg_crc(page) == crc
        i += 27 + segs + n
    res['ogg_crc_ok'] = ok
    print(json.dumps(res))


if __name__ == '__main__':
    {'make': make, 'check': check}[sys.argv[1]](sys.argv[2])
