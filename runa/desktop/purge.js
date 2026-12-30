'use strict';
// «Стереть всё» до диска. Страница стирает хранилище сама, но движок ещё держит стёртое в своих файлах: чистим и их. Пометка на диске
// переживает убитую программу. Пока она есть, страница руны не открывается, иначе следующая чистка задела бы уже новый профиль.
const fs = require('fs');
const path = require('path');

module.exports = (dir, session, after = () => {}) => {
  const flag = path.join(dir, 'wipe.flag');
  let going = null;
  const pending = () => fs.existsSync(flag);
  const mark = () => fs.writeFileSync(flag, '1');
  async function clean() {
    const s = session();
    await s.clearStorageData();
    await s.clearCache();
    await s.clearCodeCaches({});
    fs.rmSync(flag, { force: true });
    await after();
  }
  const run = () => going || (going = clean().finally(() => { going = null; }));
  return { pending, mark, run };
};
