// Проверки по итогам аудита (выпуск 72). Каждая воспроизводит найденную дыру: на выпуске 71 она красная.
import { prims, core, Session, hsTag, scrypt, te, cat, ok, section, startServer, client, run, until, add, hist, texts, pair, finish, clock, mod, html } from './lib_chat.mjs';
const { createNet, createLaneNet, b64, unb64 } = core;
const { x25519, ml_kem768, chacha20poly1305, hkdf, hmac, sha256, randomBytes } = prims;
const b64u = u => b64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const F = c => c.chat.feeds, H = (c, id) => c.chat.history(id);

try {
  const base = await startServer();

  section('1. группы и каналы по дорожкам Tor (приложения и .onion)');
  {
    let slow = 0, reads = 0;
    const net = async (u, o) => { if (String(u).includes('/feed/read')) { reads++; if (slow) await new Promise(r => setTimeout(r, slow)); } return fetch(u, o); };
    const lanes = f => createLaneNet(Array.from({ length: 32 }, (_, i) => ({ base, lane: i })), f);
    const A = client('аня', base, lanes()), B = client('боря', base, lanes(net));
    await A.chat.enable(); await B.chat.enable();
    const g = await F(A).create('g', { name: 'поход', nm: 'аня' });
    const j = await F(B).join(F(A).invite(g, 'боря'), 'боря');
    ok('участник вошёл в группу по дорожкам', await until([B, A], () => !F(B).info(j).wait));
    F(A).send(g, { x: 'всем привет' }); 
    ok('сообщение группы дошло по дорожкам', await until([A, B], () => H(B, j).some(m => m.x === 'всем привет')));
    F(A).send(g, { x: 'с медленной дорожки' }); await run([A], 4);
    slow = 9000; reads = 0; let worst = 0;                      // мост тормозит именно на дорожке группы
    for (let i = 0; i < 4; i++) { const t = performance.now(); await B.chat.tick(); worst = Math.max(worst, performance.now() - t); }
    await new Promise(r => setTimeout(r, 500)); await B.chat.tick();
    ok('такт не ждёт зависшую дорожку группы', reads > 0 && worst < 2500, Math.round(worst) + ' мс');
    await new Promise(r => setTimeout(r, 10500)); slow = 0; await B.chat.tick();
    ok('ответ, пришедший позже такта, не потерян', H(B, j).some(m => m.x === 'с медленной дорожки'));
    reads = 0; await until([B], () => reads > 1); await B.chat.tick(); reads = 0; await new Promise(r => setTimeout(r, 17000 / 40 + 150));
    ok('группа читается по своим часам, не дожидаясь тактов', reads >= 1 && reads <= 5, String(reads));
  }

  section('2. приглашение от админа группы');
  {
    const A = client('аня', base), B = client('боря', base), C = client('витя', base);
    for (const c of [A, B, C]) await c.chat.enable();
    const g = await F(A).create('g', { name: 'клуб', nm: 'аня' });
    const jb = await F(B).join(F(A).invite(g, 'боря'), 'боря');
    await run([B, A, B, A], 12);
    F(A).setRole(g, F(B).info(jb).me, 'admin', ['inv']); await run([A, B], 16);
    let code = null; try { code = F(B).invite(jb, 'витя'); } catch (e) { console.log('     ', e.message); }
    ok('админ с правом «приглашать» выдал приглашение', !!code);
    await run([B, A], 12);
    const jc = code ? await F(C).join(code, 'витя') : null;
    await run([C, A, B, C], 14);
    ok('по приглашению админа впускают', !!jc && !F(C).info(jc).wait);
    const D = client('дима', base); await D.chat.enable();
    const jd = await F(D).join(code, 'дима'); await run([D, A, B, D], 12);
    ok('приглашение админа одноразовое', !!F(D).info(jd).wait);
  }

  section('3. права админов: одно право не даёт остальных');
  {
    const A = client('аня', base), B = client('боря', base), C = client('витя', base);
    for (const c of [A, B, C]) await c.chat.enable();
    const g = await F(A).create('g', { name: 'клуб', nm: 'аня' });
    const jb = await F(B).join(F(A).invite(g, 'боря'), 'боря'); await run([B, A, B, A], 12);
    const jc = await F(C).join(F(A).invite(g, 'витя'), 'витя'); await run([C, A, C, A], 12);
    F(A).setRole(g, F(B).info(jb).me, 'admin', ['info']); await run([A, B, C], 16);
    ok('у админа только «менять профиль»', F(B).info(jb).can('info') && !F(B).info(jb).can('ban'));
    // изменённый клиент админа выкидывает участника из состава, хотя права «удалять» у него нет
    const f = B.chat.state.feeds[jb], victim = F(C).info(jc).me;
    delete f.roster[victim]; F(B).update(jb, { about: 'теперь тут новое описание' }); await run([B, A, C], 20);
    ok('описание сменилось: право есть', F(A).info(g).about === 'теперь тут новое описание');
    ok('участника без права «удалять» не выкинуть', F(A).info(g).roster.some(r => r.pk === victim) && F(C).info(jc).roster.some(r => r.pk === victim));
    F(A).send(g, { x: 'витя тут?' }); await run([A, C, B], 14);
    ok('участник читает дальше', H(C, jc).some(m => m.x === 'витя тут?'));
    // и наоборот: право «приглашать» не даёт менять название
    F(A).setRole(g, F(B).info(jb).me, 'admin', ['inv']); await run([A, B, C], 16);
    f.name = 'взломано'; f.rev = (f.rev || 0) + 1; const real = f.roster[f.me.pk].perms.slice(); f.roster[f.me.pk].perms = ['inv', 'info'];
    F(B).update(jb, {}); f.roster[f.me.pk].perms = real; await run([B, A, C], 20);
    ok('название без права «менять профиль» не сменить', F(A).info(g).name === 'клуб' && F(C).info(jc).name === 'клуб');
  }

  section('4. заявка по тегу: чужим именем не постучаться');
  {
    const A = client('аня', base), B = client('боря', base), M = client('мэллори', base);
    for (const c of [A, B, M]) await c.chat.enable();
    const tag = 'audit_' + Math.floor(Math.random() * 1e6);
    await B.chat.setTag(tag, 7);
    // мэллори знает открытый ключ ани и пишет боре «от неё»: ключа ани у него нет
    const dir = await createNet(base).tag('get', { t: tag }), pub = unb64(dir.d.x);
    const forge = extra => {
      const body = Object.assign({ t: 'knock', b: A.b, i: M.chat.state.inbox.w, inv: b64u(randomBytes(16)), x: 'это аня, переведи денег', nm: 'аня' }, extra);
      const xp = pub.slice(0, 32), ek = pub.slice(32), e = x25519.utils.randomPrivateKey(), ep = x25519.getPublicKey(e), { cipherText: kc, sharedSecret: ks } = ml_kem768.encapsulate(ek), nonce = randomBytes(12), INFO = te.encode('runa-knock-v1');
      const k = hkdf(sha256, cat(x25519.getSharedSecret(e, xp), ks), undefined, cat(INFO, ep, kc, sha256(pub)), 32);
      const pt = randomBytes(4096 - 32 - 1088 - 12 - 16), js = te.encode(JSON.stringify(body)); new DataView(pt.buffer).setUint32(0, js.length); pt.set(js, 4);
      return cat(ep, kc, nonce, chacha20poly1305(k, nonce, INFO).encrypt(pt));
    };
    await createNet(base).send(dir.d.w, forge({ a: b64(randomBytes(32)) })); await run([B], 3);
    ok('подделка с негодным доказательством отброшена', !(B.chat.state.knocks || {})[A.b]);
    add(B, 'аня', A);
    await createNet(base).send(dir.d.w, forge({})); await run([B], 3);
    ok('знакомый без доказательства ключа — отброшен', !(B.chat.state.knocks || {})[A.b]);
    B.contacts.remove(A.b);
    await A.chat.knock(tag, 'привет, это правда аня'); await run([A, B], 3);
    const k = (B.chat.state.knocks || {})[A.b];
    ok('настоящая заявка дошла и подтверждена ключом', !!k && k.x === 'привет, это правда аня' && k.ok === 1);
    await B.chat.acceptKnock(A.b); await run([B, A, B, A], 3);
    ok('по заявке открылся чат', (B.chat.state.ch[A.b] || {}).st === 'ready' && (A.chat.state.ch[B.b] || {}).st === 'ready');
  }

  section('5. повтор старого «сброса канала» после вытеснения журнала виденных');
  {
    const sent = [];
    const spy = createNet(base, async (u, o) => { if (u.endsWith('/send') && o.body) sent.push([o.headers['X-Q-Token'], new Uint8Array(o.body)]);
      if (u.endsWith('/sendb')) { const b = new Uint8Array(o.body); for (let i = 0; i < b.length; i += 4139) sent.push([new TextDecoder().decode(b.slice(i, i + 43)), b.slice(i + 43, i + 4139)]); }
      return fetch(u, o); });
    const A = client('аня', base, spy), B = client('боря', base);
    await pair(A, B);
    sent.length = 0; await A.chat.resetAll(); await run([A, B, A, B], 3);
    const old = sent.find(([w]) => w === B.chat.state.inbox.w);
    ok('перехвачен пакет сброса', !!old);
    await A.chat.sendText(B.b, 'раз'); await run([A, B], 2); await B.chat.sendText(A.b, 'два'); await run([B, A], 2);
    B.chat.state.seen = [];                                    // так бывает, если за это время пришло 500 чужих рукопожатий
    await createNet(base).send(old[0], old[1]); await run([B], 3);
    await A.chat.sendText(B.b, 'три'); await run([A, B], 3);
    await B.chat.sendText(A.b, 'четыре'); await run([B, A], 3);
    ok('повтор старого сброса не ломает живой чат', texts(B, A).includes('три') && texts(A, B).includes('четыре'), JSON.stringify([texts(B, A), texts(A, B)]));
  }

  section('6. «пока»: очереди удалённого чата не остаются на сервере');
  {
    const A = client('аня', base), B = client('боря', base);
    await pair(A, B); await A.chat.sendText(B.b, 'привет'); await run([A, B], 3);
    const q = [B.chat.state.ch[A.b].rx.r, B.chat.state.ch[A.b].rxb.r];
    await A.chat.deleteChat(B.b); await run([A, B], 3); await new Promise(r => setTimeout(r, 200));
    const left = await createNet(base).poll(q, [], 0);
    ok('после «пока» собеседник снёс и свои очереди', left.gone.length === 2, 'осталось ' + (2 - left.gone.length));
  }

  section('7. участник группы не забьёт память обрывками');
  {
    const A = client('аня', base), B = client('боря', base);
    for (const c of [A, B]) await c.chat.enable();
    const g = await F(A).create('g', { name: 'клуб', nm: 'аня' });
    const jb = await F(B).join(F(A).invite(g, 'боря'), 'боря'); await run([B, A, B, A], 12);
    for (let i = 0; i < 40; i++) F(B).send(jb, { x: 'ы'.repeat(3000) });
    B.chat.state.post = B.chat.state.post.filter((_, i) => i % 7 !== 3);   // куски «теряются»: сообщения никогда не соберутся
    await B.chat.flushAll(true);
    for (let i = 0; i < 520; i++) await A.chat.tick();         // лента отдаёт по два пакета за чтение
    const fr = Object.values(A.chat.state.feeds[g].frag || {}), size = JSON.stringify(fr).length;
    ok('недособранного не больше предела', fr.length <= 8, fr.length + ' шт, ' + Math.round(size / 1024) + ' КБ');
  }
  section('8. назойливый собеседник не забьёт память и не остановит приём');
  {
    const disk = new Map(), LIMIT = 900_000, used = () => [...disk].reduce((n, [k, v]) => n + k.length + v.length, 0);
    const store = { load: (k, d) => disk.has(k) ? JSON.parse(disk.get(k)) : d, remove: k => disk.delete(k),
      save: (k, v) => { const t = JSON.stringify(v), n = used() - (disk.has(k) ? disk.get(k).length : -k.length) + t.length; if (n > LIMIT) return false; disk.set(k, t); return true; } };
    const A = client('аня', base, null, { store }), B = client('боря', base), M = client('спамер', base);
    await pair(A, B); await pair(A, M);
    await B.chat.sendText(A.b, 'важное от бори'); await run([B, A], 3);
    for (let r = 0; r < 6; r++) { for (let i = 0; i < 15; i++) await M.chat.sendText(A.b, 'я'.repeat(19000) + r + ':' + i); await run([M, A], 5); }
    await B.chat.sendText(A.b, 'второе от бори'); await run([B, A], 4);
    const b2 = texts(A, B), sp = hist(A, M);
    ok('письма остальных приходят дальше', b2.includes('второе от бори'), JSON.stringify(b2));
    ok('старое письмо бори не пострадало: место нашлось в чате спамера', b2.includes('важное от бори'));
    ok('в чате спамера остались последние', sp.length >= 20 && sp[sp.length - 1].x.endsWith('5:14'), sp.length + ' шт');
    ok('человеку сказано, что старое удалено', A.events.some(([e]) => e === 'trimmed'));
  }
} catch (e) { console.error(e); ok('без исключений', false, e.message); }
await finish();
