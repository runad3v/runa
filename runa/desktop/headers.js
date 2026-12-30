'use strict';
// Наружу не уходит ничего, что отличает этот компьютер: ни язык windows, ни версия программы.
function cleanHeaders(from, site) {
  const h = new Headers(from);
  for (const k of [...h.keys()]) if (/^(referer|user-agent|x-runa-lane|sec-.*)$/.test(k)) h.delete(k);
  if (h.has('origin')) h.set('origin', site);
  h.set('accept-language', 'en-US,en;q=0.5');
  return h;
}
const plainAgent = ua => ua.replace(/ (runa(-desktop)?|Electron)\/\S+/g, '');

module.exports = { cleanHeaders, plainAgent };
