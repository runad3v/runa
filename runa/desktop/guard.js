'use strict';
// Программы удалённого доступа и известные трояны: если что-то из них запущено, человек увидит предупреждение до входа.
// Это не антивирус: другое название или скрытый процесс так не поймать. Цель — не пропустить очевидное.
const { execFile } = require('child_process');

const KNOWN = {
  'anydesk': 'AnyDesk', 'teamviewer': 'TeamViewer', 'teamviewer_service': 'TeamViewer', 'rustdesk': 'RustDesk',
  'rutserv': 'Remote Utilities', 'rfusclient': 'Remote Utilities', 'ammyy_admin': 'Ammyy Admin', 'aa_v3': 'Ammyy Admin',
  'radmin': 'Radmin', 'rserver3': 'Radmin', 'winvnc': 'VNC', 'tvnserver': 'TightVNC', 'vncserver': 'VNC', 'uvnc_service': 'UltraVNC',
  'screenconnect.clientservice': 'ScreenConnect', 'screenconnect.windowsclient': 'ScreenConnect', 'connectwisecontrol.client': 'ScreenConnect',
  'srservice': 'Splashtop', 'srmanager': 'Splashtop', 'lmiguardiansvc': 'LogMeIn', 'logmein': 'LogMeIn', 'dwagent': 'DWService',
  'supremo': 'Supremo', 'supremoservice': 'Supremo', 'remotepcservice': 'RemotePC', 'zaservice': 'Zoho Assist', 'aeroadmin': 'AeroAdmin',
  'litemanager': 'LiteManager', 'romserver': 'LiteManager', 'romviewer': 'LiteManager', 'getscreen': 'Getscreen',
  'quasar': 'Quasar RAT', 'remcos': 'Remcos RAT', 'xworm': 'XWorm', 'asyncrat': 'AsyncRAT', 'njrat': 'njRAT', 'darkcomet': 'DarkComet',
  'nanocore': 'NanoCore', 'dcrat': 'DCRat', 'venomrat': 'VenomRAT', 'netwire': 'NetWire', 'orcus': 'Orcus RAT'
};

function scan() {
  return new Promise(ok => {
    execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 15000, maxBuffer: 8 << 20 }, (err, out) => {
      if (err) return ok([]);
      const found = new Set();
      for (const line of String(out).split(/\r?\n/)) {
        const name = (line.split('","')[0] || '').replace(/^"/, '').toLowerCase().replace(/\.exe$/, '');
        if (KNOWN[name]) found.add(KNOWN[name]);
      }
      ok([...found]);
    });
  });
}

module.exports = { scan, KNOWN };
