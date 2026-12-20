// runa: таймер ровного ритма в отдельном потоке. Обычный setTimeout в свёрнутой вкладке браузер замедляет до раза
// в минуту — поток пакетов проседал бы, и по трафику было бы видно, что ты ушёл из руны. Таймеры воркера так не тормозят.
// Сообщение: {id, ms} — через ms миллисекунд прислать обратно id; ms <= 0 — отменить.
const timers = new Map();
onmessage = e => {
  const { id, ms } = e.data || {};
  clearTimeout(timers.get(id)); timers.delete(id);
  if (ms > 0) timers.set(id, setTimeout(() => { timers.delete(id); postMessage(id); }, ms));
};
