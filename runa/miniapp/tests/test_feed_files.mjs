// Файлы в группах и каналах: свой ключ и своя лента на каждый файл, скачивание по желанию, удаление, сбои, чужие уловки.
import { startServer, client, core, run, until, ok, section, finish, pair, clock, te } from './lib_chat.mjs';

const { b64 } = core, randomBytes = n => { const o = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(o.subarray(i, i + 65536)); return o; }, base = await startServer(), F = c => c.chat.feeds, same = (a, b) => !!a && Buffer.from(a).equals(Buffer.from(b));
const lanes = () => core.createLaneNet(Array.from({ length: 32 }, (_, i) => ({ base, lane: i })));
const item = (c, id, n = -1) => c.chat.history(id).filter(x => x.f).at(n), by = (c, id, mid) => c.chat.history(id).find(x => x.id === mid), have = (id, mid, who, from) => () => !by(from, id, mid).up && who.every(c => by(c, id, mid) && by(c, id, mid).f.ok), wait = ms => new Promise(r => setTimeout(r, ms));
const pic = (n, o = {}) => Object.assign({ bytes: randomBytes(n), kd: 'photo', m: 'image/jpeg', w: 4, hh: 3 }, o);
async function group(owner, ...cs) {
  if (!owner.chat.state.enabled) await owner.chat.enable();
  const id = await F(owner).create('g', { name: 'группа' });
  for (const c of cs) { await F(c).join(F(owner).invite(id, c.name), c.name); await until([owner, c], () => (F(c).info(id).roster || []).length > 1 && F(c).info(id).canPost, 20000); }
  await until([owner, ...cs], () => [owner, ...cs].every(c => (F(c).info(id).roster || []).length === cs.length + 1), 20000);
  return id;
}

try {
  for (const [how, net] of [['сайт', () => null], ['дорожки Tor', lanes]]) {
    section(`1. ${how}: фото и файл доходят всем, подпись и ответ на месте`);
    const A = client('а', base, net()), B = client('б', base, net()), C = client('в', base, net()), all = [A, B, C], id = await group(A, B, C);
    const p = pic(30000, { t: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z' });
    const mid = await F(A).sendFile(id, p, 'подпись');
    ok('у отправителя видно, что файл уходит', !!item(A, id).up && item(A, id).st === 'wait');
    ok('дошло всем само', await until(all, () => [B, C].every(c => item(c, id) && item(c, id).f.ok), 40000));
    ok('у отправителя «отправлено»', !item(A, id).up && item(A, id).st === 'sent');
    ok('байты те же', same(await B.chat.getFile(item(B, id).f.i), p.bytes) && same(await C.chat.getFile(item(C, id).f.i), p.bytes));
    ok('подпись, размеры, автор', item(B, id).x === 'подпись' && item(B, id).f.w === 4 && item(B, id).from === item(A, id).from && item(B, id).id === mid);
    F(B).send(id, { x: 'красиво', q: { id: mid } }); await F(C).sendFile(id, { bytes: te.encode('текст'), kd: 'file', nm: 'заметка.txt' }, undefined, { id: mid });
    ok('участник тоже шлёт файлы, ответ на фото виден', await until(all, () => A.chat.history(id).some(x => x.x === 'красиво' && x.q && x.q.id === mid) && [A, B].every(c => item(c, id).f.nm === 'заметка.txt' && item(c, id).f.ok), 40000));
    ok('ответ файлом', (item(A, id).q || {}).id === mid && item(A, id).x === undefined);

    section(`2. ${how}: большой файл ждёт нажатия и не держит сообщения`);
    const big = { bytes: randomBytes(1300000), kd: 'file', nm: 'большой.bin' };
    await F(A).sendFile(id, big); F(A).send(id, { x: 'пока файл идёт' });
    ok('сообщение обогнало файл', await until(all, () => B.chat.history(id).some(x => x.x === 'пока файл идёт'), 20000) && !!item(A, id).up);
    ok('файл объявлен, только когда загружен целиком', await until([A], () => { const x = item(A, id); return !x.up; }, 90000) && item(B, id).f.nm === 'заметка.txt');
    ok('сам не скачивается', await until([A, B], () => item(B, id).f.nm === 'большой.bin', 20000)); await run([B], 6); ok('…и потом тоже', !B.chat.incoming(item(B, id).f.i) && !item(B, id).f.ok);
    F(B).fetchFile(id, item(B, id).id, item(B, id).from); await until([B], () => (B.chat.incoming(item(B, id).f.i) || {}).got > 20, 20000);
    F(B).stopFile(id, item(B, id).id, item(B, id).from); await run([B], 2); ok('загрузку можно остановить', !B.chat.incoming(item(B, id).f.i) && !(await B.files.keys('p:')).length);
    F(B).fetchFile(id, item(B, id).id, item(B, id).from); await until([B], () => (B.chat.incoming(item(B, id).f.i) || {}).got > 20, 20000); B.chat.halt(); B.restart();
    ok('после перезапуска докачивается', (B.chat.incoming(item(B, id).f.i) || {}).got > 20 && await until([B], () => item(B, id).f.ok, 60000) && same(await B.chat.getFile(item(B, id).f.i), big.bytes));

    section(`3. ${how}: удаление и отмена`);
    const bigId = item(A, id).id, blob = item(A, id).f.src.b, there = async f => !(await core.createNet(base).feedRead([[f, 0]]))[0].gone;
    ok('файл лежит на почте', await there(blob)); F(A).remove(id, bigId);
    ok('удалил — нет ни у кого и на почте', await until(all, () => all.every(c => !c.chat.history(id).some(x => x.id === bigId)), 20000)); for (let i = 0; i < 80 && await there(blob); i++) { await run([A], 2); clock.shift += 1000; await wait(30); }
    ok('с почты стёрт', !(await there(blob))); ok('с устройства стёрт', (await B.files.keys('f:')).length === 2, String((await B.files.keys('f:')).length));
    const n = B.chat.history(id).length; await F(A).sendFile(id, { bytes: randomBytes(900000), kd: 'file', nm: 'отменю.bin' }); await until([A], () => item(A, id).up && item(A, id).up.done > 5, 20000);
    const own = Object.keys(A.chat.state.fown).at(-1); F(A).remove(id, item(A, id).id); await run(all, 6); for (let i = 0; i < 80 && await there(own); i++) { await run([A], 2); clock.shift += 1000; await wait(30); }
    ok('отменённый никто не увидел, на почте его нет', B.chat.history(id).length === n && !A.chat.state.fup.length && !(await there(own)));
    const m3 = await F(B).sendFile(id, pic(9000)); await until(all, have(id, m3, [A, C], B), 30000); const his = by(B, id, m3), hb = his.f.src.b; F(A).remove(id, his.id);
    await until(all, () => !B.chat.history(id).some(x => x.id === his.id), 20000); for (let i = 0; i < 80 && await there(hb); i++) { await run([B], 2); clock.shift += 1000; await wait(30); }
    ok('владелец удалил чужой файл — автор убрал его с почты', !(await there(hb)));

    section(`4. ${how}: «стереть всё» и уход`);
    const m4 = await F(B).sendFile(id, pic(9000)); await until(all, have(id, m4, [A, C], B), 30000); const mine = by(B, id, m4).f.src.b; await B.chat.wipeEverywhere(); B.chat.halt();
    ok('стёр всё — его файлов на почте нет', !(await there(mine)));
    const m5 = await F(A).sendFile(id, pic(9000)); await until([A, C], have(id, m5, [C], A), 30000); const a1 = by(A, id, m5).f.src.b; await F(A).leave(id); for (let i = 0; i < 120 && await there(a1); i++) { await run([A], 2); clock.shift += 1000; await wait(30); }
    ok('владелец снёс группу — его файлов нет', !(await there(a1))); for (const c of all) c.chat.halt();
  }

  section('5. публичный канал: подписчик скачивает, публиковать не может');
  {
    const O = client('автор', base), R = client('читатель', base); await O.chat.enable(); await R.chat.enable();
    const id = await F(O).create('c', { name: 'канал', pub: true, tag: 'filesfeed' }), p = pic(20000); await F(O).sendFile(id, p, 'из канала'); await until([O], () => !item(O, id).up, 20000);
    F(R).subscribe(await F(R).byTag('filesfeed')); ok('дошло', await until([R, O], () => item(R, id) && item(R, id).f.ok, 30000) && same(await R.chat.getFile(item(R, id).f.i), p.bytes));
    let no = ''; try { await F(R).sendFile(id, pic(100)); } catch (e) { no = e.message; } ok('читатель отправить не может', /админы/.test(no), no);
  }

  section('6. сбои: нет места, лента пропала, обрыв ответа, перезапуск посреди отправки');
  {
    const A = client('а', base), B = client('б', base), id = await group(A, B), keep = A.net.sendBatch;
    await F(A).sendFile(id, pic(200000)); await until([A], () => item(A, id).up.done > 4, 20000); const old = A.chat.state.fup[0].b.f; await core.createNet(base).feedDel({ f: old, o: A.chat.state.fown[old].o });
    ok('ленту файла потеряли — руна начала заново и довезла', await until([A, B], () => item(B, id) && item(B, id).f.ok, 60000) && same(await B.chat.getFile(item(B, id).f.i), await A.chat.getFile(item(A, id).f.i)));
    let k = 0; A.net.sendBatch = async its => { const r = await keep.call(A.net, its); return ++k % 3 ? r : r.map(() => 'err'); };
    const p2 = pic(150000); await F(A).sendFile(id, p2); ok('ответы терялись — файл всё равно целый', await until([A, B], () => item(B, id).f.ok && !item(A, id).up && item(B, id).id === item(A, id).id, 60000) && same(await B.chat.getFile(item(B, id).f.i), p2.bytes)); A.net.sendBatch = keep;
    const p3 = pic(250000); await F(A).sendFile(id, p3); await until([A], () => item(A, id).up.done > 6, 20000); A.chat.halt(); A.restart();
    ok('закрыли посреди отправки — продолжила', await until([A, B], () => item(B, id).id === item(A, id).id && item(B, id).f.ok, 60000) && same(await B.chat.getFile(item(B, id).f.i), p3.bytes));
    A.net.sendBatch = async its => its.map(() => 'full'); await F(A).sendFile(id, pic(5000)); await run([A], 4); const was = clock.shift; clock.shift += 11 * 60e3; await run([A], 8); clock.shift = was; A.net.sendBatch = keep;
    ok('на почте нет места — честно сказали и не держим', item(A, id).f.nofit === 1 && !item(A, id).up && !A.chat.state.fup.length); const n = B.chat.history(id).length; await run([A, B], 6); ok('другие её не видят', B.chat.history(id).length === n);
  }

  section('7. чужие уловки');
  {
    const A = client('а', base), B = client('злой', base), id = await group(A, B), net = core.createNet(base);
    const post = async (o, tail) => { const real = B.net.sendBatch, id0 = B.chat.history(id).length; await F(B).sendFile(id, pic(9000)); B.chat.state.fup.at(-1).h = Object.assign({}, B.chat.state.fup.at(-1).h, o); await until([B, A], () => A.chat.history(id).length > id0, 20000); if (tail) await tail(); await run([A, B], 14); return item(A, id); };
    let x = await post({ hs: b64(randomBytes(32)) }); ok('хэш не тот — файл не показан', x.f.bad === 1 && !x.f.ok && !(await A.chat.getFile(x.f.i)));
    x = await post({ s: 900000 }); ok('обещал больше, чем положил — «не докачался», опрос прекращён', !x.f.ok && !!x.f.gone && !A.chat.incoming(x.f.i));
    const real = await F(B).sendFile(id, pic(9000)); await until([A, B], have(id, real, [A], B), 20000); const his = by(B, id, real).f; const lure = (mid, o) => { const h = { b: his.src.b, k: his.src.k, hs: his.src.hs, s: his.s, kd: 'photo', m: 'image/jpeg' }; F(B).probePost(id, { t: 'p', id: mid, ts: Date.now(), x: 'файл', f: Object.assign(h, o) }); return until([A, B], () => !!by(A, id, mid), 10000).then(() => run([A], 14)); };
    await lure('wrongkey', { k: b64(randomBytes(32)) }); ok('ключ не тот — не показан', !by(A, id, 'wrongkey').f.ok && by(A, id, 'wrongkey').f.gone === 1);
    await lure('twin', {}); ok('ссылка на чужой файл — отдельная копия, удаление одной не трогает другую', by(A, id, 'twin').f.ok === 1 && by(A, id, 'twin').f.i !== by(A, id, real).f.i); F(B).remove(id, real); await until([A, B], () => !by(A, id, real), 10000); ok('…вторая цела', !!(await A.chat.getFile(by(A, id, 'twin').f.i)));
    const n = A.chat.history(id).length;
    for (const o of [{ kd: 'script' }, { s: -1 }, { s: 60 * 1024 * 1024 }, { t: 'data:image/svg+xml;base64,AAAA' }, { nm: 'я'.repeat(300) }, { m: 'text/html\r\nx' }]) { await F(B).sendFile(id, pic(500)); Object.assign(B.chat.state.fup.at(-1).h, o); await until([B], () => !B.chat.state.fup.length, 10000); await run([A, B], 6); }
    ok('кривые заголовки показаны текстом «обнови руну», а не файлом', A.chat.history(id).slice(n).every(y => !y.f), String(A.chat.history(id).slice(n).length));
    const one = await core.createNet(base).feedNew(); for (let i = 0; i < 60; i++) await net.send(one.w, randomBytes(4096)); let reads = 0; const kr = A.net.feedRead; A.net.feedRead = s => { if (s.some(y => y[0] === one.f)) reads++; return kr.call(A.net, s); };
    await F(B).sendFile(id, pic(500)); const u = B.chat.state.fup.at(-1); await until([B], () => u.b, 5000); await until([B], () => !B.chat.state.fup.length, 10000); await run([A, B], 6);
    const body = { t: 'p', id: 'lure', ts: Date.now(), x: 'файл', f: Object.assign({}, u.h, { b: one.f }) }; delete body.f.i; F(B).probePost(id, body); await until([A, B], () => A.chat.history(id).some(y => y.id === 'lure'), 10000); await run([A, B], 60);
    ok('лента с мусором не заставит качать её без конца', reads > 0 && reads < 20 && !A.chat.incoming(item(A, id).f.i), 'чтений ' + reads); A.net.feedRead = kr;
    const was = clock.shift, got = A.chat.state.fauto; A.chat.state.fauto = { d: got.d, b: 1e9 }; await F(B).sendFile(id, pic(9000)); await until([A, B], () => item(A, id).id === item(B, id).id && !item(B, id).up, 20000); await run([A], 10);
    ok('сверх дневной нормы само не качается, по нажатию — да', !item(A, id).f.ok && (F(A).fetchFile(id, item(A, id).id, item(A, id).from), await until([A], () => item(A, id).f.ok, 20000))); clock.shift = was;
    const raw = JSON.stringify([...A.disk.values()]).length; ok('состояние не распухло', raw < 3e6, String(raw));
  }

  section('8. на сайте число и размер запросов от файлов не зависят');
  {
    const shape = async (c, n) => { const log = [], keep = {}; for (const k of ['poll', 'feedRead', 'sendBatch', 'feedNew', 'feedDel', 'newQueue']) { keep[k] = c.net[k]; c.net[k] = function (a, ...r) { log.push(k === 'feedRead' ? 'f' + a.length : k === 'sendBatch' ? 's' + a.length : k === 'poll' ? 'p' : 'f3?'); return keep[k].call(c.net, a, ...r); }; } for (let i = 0; i < n; i++) await c.chat.tick(); Object.assign(c.net, keep); return log; };
    const cover = { deps: { coverP: 1, slots: 5 } }, A = client('а', base, null, cover), B = client('б', base, null, cover), Z = client('пусто', base, null, cover); await Z.chat.enable(); const id = await group(A, B);
    await run([A, B, Z], 6); const quiet = await shape(Z, 60); await F(A).sendFile(id, pic(120000)); const send = await shape(A, 60); await until([A, B], () => item(B, id), 40000); const load = await shape(B, 60);
    const sum = l => ({ чтений: l.filter(x => x[0] === 'f').length, отправок: l.filter(x => x[0] === 's').join(','), опросов: l.filter(x => x === 'p').length });
    ok('отправляю файл — как молчу', JSON.stringify(sum(send)) === JSON.stringify(sum(quiet)), JSON.stringify([sum(send).чтений, sum(quiet).чтений, sum(send).опросов, sum(quiet).опросов])); ok('скачиваю файл — как молчу', JSON.stringify(sum(load)) === JSON.stringify(sum(quiet)));
    ok('каждое чтение — на три места', load.filter(x => /^f\d/.test(x) && x !== 'f3').length === 0);
  }

  section('9. две группы и загрузка: сообщения не голодают');
  {
    const A = client('а', base), B = client('б', base), g1 = await group(A, B), g2 = await group(A, B); await F(A).sendFile(g1, { bytes: randomBytes(1500000), kd: 'video', nm: 'в.mp4' }); await until([A, B], () => item(B, g1), 90000);
    F(B).fetchFile(g1, item(B, g1).id, item(B, g1).from); await run([B], 4); F(A).send(g2, { x: 'срочно' }); await A.chat.flushAll(true); let n = 0; while (!B.chat.history(g2).some(x => x.x === 'срочно') && n < 60) { await B.chat.tick(); n++; }
    ok('сообщение пришло во время загрузки', n <= 16 && !item(B, g1).f.ok, 'тактов ' + n);
  }
  section('10. личный файл через ретранслятор: каждый кусок уходит один раз');
  {
    const net = core.createNet(base); net.mix = true; const A = client('а', base, net, { deps: { coverP: 1, slots: 5 } }), B = client('б', base); await pair(A, B); await run([A, B], 6); let n = 0; const keep = net.sendBatch, w = A.chat.state.ch[B.b].txb.w;
    net.sendBatch = its => { n += its.filter(x => x[0] === w).length; return keep.call(net, its); }; await A.chat.sendFile(B.b, { bytes: randomBytes(160000), kd: 'file', nm: 'a' });
    for (let i = 0; i < 60 && A.chat.history(A.chat.chatId(B.b)).some(x => x.up); i++) await A.chat.tick(); await A.chat.tick(); ok('повторов нет', n >= 40 && n <= 44, 'кусков 40, отправлено ' + n);
  }

  section('11. почта отвечает неполно или отказывает');
  {
    const A = client('а', base), B = client('б', base), id = await group(A, B); for (let i = 0; i < 9; i++) F(A).send(id, { x: 'n' + i }); await A.chat.flushAll(true); await A.chat.flushAll(true);
    const kr = B.net.feedRead; let k = 0; B.net.feedRead = async s => { const r = await kr.call(B.net, s), f = B.chat.state.feeds[id]; k++; const at = s.map((x, i) => [x, i]).filter(([x]) => x[0] === f.f).sort((x, y) => x[0][1] - y[0][1]).map(x => x[1]); if (at.length > 1) { if (k % 2) r[at[0]] = null; else r[at[0]] = Object.assign({}, r[at[0]], { p: r[at[0]].p.slice(0, 1), more: true }); } return r; };
    await run([A, B], 40); B.net.feedRead = kr; const nine = Array.from({ length: 9 }, (_, i) => 'n' + i).join(); ok('неполный ответ не теряет сообщений', B.chat.history(id).filter(x => /^n\d$/.test(x.x)).map(x => x.x).join() === nine, B.chat.history(id).map(x => x.x).join());
    const m = await F(A).sendFile(id, pic(60000)); await until([A], () => !by(A, id, m).up, 30000); await until([A, B], () => by(B, id, m), 20000); F(B).stopFile(id, m, by(B, id, m).from); await F(B).fetchFile(id, m, by(B, id, m).from);
    let j = 0; B.net.feedRead = async s => { const r = await kr.call(B.net, s), d = Object.values(B.chat.state.fdn)[0]; if (d && ++j % 2) { const at = s.map((x, i) => [x, i]).filter(([x]) => x[0] === d.b).sort((x, y) => x[0][1] - y[0][1]).map(x => x[1]); if (at.length > 1) r[at[0]] = Object.assign({}, r[at[0]], { p: r[at[0]].p.slice(0, 1), more: true }); } return r; };
    await until([B], () => by(B, id, m).f.ok || by(B, id, m).f.gone, 30000); B.net.feedRead = kr; ok('…и файл докачивается', by(B, id, m).f.ok === 1);
    for (const [how, c] of [['сайт', A], ['дорожки', client('т', base, lanes())]]) {
      const g = how === 'сайт' ? id : (await c.chat.enable(), F(c).create('g', { name: 'г' })), gid = await g; await run([c], 6); const nets = how === 'сайт' ? [c.net] : Array.from({ length: c.net.lanes }, (_, i) => c.net.at(i)), kn = nets.map(n => n.feedNew); let asked = 0, threw = 0; for (const n of nets) n.feedNew = async () => { asked++; throw new core.NetError('сервер: 429'); };
      const f1 = await F(c).sendFile(gid, pic(9000)); for (let i = 0; i < 30; i++) { try { await F(c).tick(); } catch { threw++; } await wait(60); } ok(how + ': отказ в новой ленте не роняет такт и не повторяется без паузы', !threw && asked >= 1 && asked <= 2, `ошибок ${threw}, просьб ${asked}`);
      nets.forEach((n, i) => { n.feedNew = kn[i]; }); const was = clock.shift; clock.shift += 120e3; await until([c], () => !by(c, gid, f1).up, 30000); ok(how + ': потом отправляется само', by(c, gid, f1).st === 'sent' && !by(c, gid, f1).f.nofit);
      const blob = by(c, gid, f1).f.src.b, there = async () => !(await core.createNet(base).feedRead([[blob, 0]]))[0].gone, kd = nets.map(n => n.feedDel); let tries = 0; for (const n of nets) n.feedDel = async () => { tries++; throw new core.NetError(tries % 2 ? 'сервер: 429' : 'нет связи'); };
      F(c).remove(gid, f1); for (let i = 0; i < 25; i++) { clock.shift += 40e3; await run([c], 2); await wait(20); } nets.forEach((n, i) => { n.feedDel = kd[i]; }); const kept = await there(); clock.shift += 40e5;
      let gone = false; for (let i = 0; i < 300 && !gone; i++) { await c.chat.tick(); await wait(10); gone = !(await there()); } ok(how + ': почта отказывала — файл всё равно стёрт, как только смогла', kept && tries > 2 && gone, 'попыток ' + tries); clock.shift = was;
    }
  }
} catch (e) { console.error(e); ok('без исключений', false, e.message); }
await finish();
