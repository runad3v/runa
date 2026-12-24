'use strict';
// Только для окна запуска: показать ход подключения и передать выбор мостов. Окну самой руны preload не даётся.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desk', {
  onStatus: cb => ipcRenderer.on('runa:status', (e, m) => cb(m)),
  prefs: () => ipcRenderer.invoke('runa:prefs'),
  guard: go => ipcRenderer.send('runa:guard', !!go),
  shield: on => ipcRenderer.send('runa:shield', !!on),
  autostart: on => ipcRenderer.send('runa:autostart', !!on),
  typing: () => ipcRenderer.send('runa:typing'),
  retry: (bridges, custom) => ipcRenderer.send('runa:retry', { bridges: String(bridges || 'auto'), custom: String(custom || '') })
});
