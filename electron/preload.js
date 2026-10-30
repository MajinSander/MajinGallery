'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// main.js devuelve { ok, data | error }: aquí lo convertimos en promesas normales
// con mensajes de error limpios (sin el prefijo "Error invoking remote method").
async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r || r.ok !== true) throw new Error((r && r.error) || 'Error desconocido');
  return r.data;
}

const EVENTS = new Set(['index:updated', 'status:changed', 'export:update', 'update:status']);

contextBridge.exposeInMainWorld('gallery', {
  index: {
    get: () => call('index:get'),
    rescan: () => call('index:rescan'),
  },
  status: () => call('status:get'),
  item: {
    reveal: (id, which) => call('item:reveal', id, which),
    copyImage: (id) => call('item:copyImage', id),
    copyPath: (id, which) => call('item:copyPath', id, which),
    startDrag: (id, which) => ipcRenderer.send('item:startDrag', id, which),
  },
  exports: {
    start: (id, from, to) => call('export:start', id, from, to),
    list: () => call('export:list'),
    cancel: (id) => call('export:cancel', id),
    dismiss: (id) => call('export:dismiss', id),
    reveal: (id) => call('export:reveal', id),
    openFolder: () => call('export:openFolder'),
    startDrag: (id) => ipcRenderer.send('export:startDrag', id),
  },
  updates: {
    get: () => call('update:get'),
    check: () => call('update:check'),
    install: () => call('update:install'),
    open: () => call('update:open'),
  },
  app: {
    openLogs: () => call('app:openLogs'),
    openDataFolder: () => call('app:openDataFolder'),
  },
  on: (channel, cb) => {
    if (!EVENTS.has(channel)) throw new Error(`Evento no permitido: ${channel}`);
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});
