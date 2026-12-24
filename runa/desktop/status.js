'use strict';
(function () {
  const log = document.getElementById('log'), bar = document.getElementById('bar');
  const NAMES = { direct: 'напрямую', snowflake: 'snowflake', obfs4: 'obfs4', meek: 'meek', custom: 'свои мосты', fresh: 'свежие мосты' };
  let lastRow = null;
  function line(text, cls, keep) {
    if (lastRow && lastRow.classList.contains('cur')) lastRow.classList.remove('cur');
    const d = document.createElement('div');
    d.textContent = '> ' + text;
    if (cls) d.className = cls;
    if (!keep) d.classList.add('cur');
    log.append(d); lastRow = d;
    while (log.childElementCount > 14) log.firstChild.remove();
  }
  const show = id => { for (const b of document.querySelectorAll('.box')) b.classList.toggle('on', b.id === id); };
  window.desk.onStatus(m => {
    if (m.step === 'release') line(m.text, '', true);
    else if (m.step === 'tor') {
      show('');
      if (typeof m.pct === 'number') bar.style.width = m.pct + '%';
      line((m.mode ? '[' + (NAMES[m.mode] || m.mode) + '] ' : '') + (m.pct ? m.pct + '% ' : '') + (m.text || ''), m.failed ? 'bad' : '');
    } else if (m.step === 'guard') {
      document.getElementById('guardText').textContent = 'на компьютере запущена программа удалённого доступа: ' + m.found.join(', ') + '. если ставил её не ты — кто-то может видеть экран и всё, что ты пишешь.';
      line('найдена программа удалённого доступа', 'bad', true);
      show('guardBox');
    } else if (m.step === 'fail') { line(m.text, 'bad', true); show('failBox'); }
    else if (m.step === 'fatal') { line('ошибка: ' + m.text, 'bad', true); }
  });
  document.getElementById('guardGo').onclick = () => { show(''); window.desk.guard(true); };
  document.getElementById('guardQuit').onclick = () => window.desk.guard(false);
  for (const b of document.querySelectorAll('#failBox [data-b]')) b.onclick = () => { show(''); bar.style.width = '0'; window.desk.retry(b.dataset.b, ''); };
  document.getElementById('customGo').onclick = () => { const v = document.getElementById('custom').value; show(''); bar.style.width = '0'; window.desk.retry('custom', v); };
  document.getElementById('custom').oninput = () => window.desk.typing();   // человек вписывает мосты: сама пока не повторяет
  const shield = document.getElementById('shield');
  shield.onchange = () => window.desk.shield(shield.checked);
  const auto = document.getElementById('autostart');
  auto.onchange = () => window.desk.autostart(auto.checked);
  window.desk.prefs().then(p => { if (p && p.custom) document.getElementById('custom').value = p.custom; shield.checked = !p || p.shield !== false; auto.checked = !!(p && p.autostart); });
})();
