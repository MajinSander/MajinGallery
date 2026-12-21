'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// main.js devuelve { ok, data | error }: aquí lo convertimos en promesas normales
// con mensajes de error limpios (sin el prefijo "Error invoking remote method").
async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r || r.ok !== true) throw new Error((r && r.error) || 'Error desconocido');
  return r.data;
}

const EVENTS = new Set([
  'index:updated',
  'status:changed',
  'export:update',
  'archive:update',
  'update:status',
  'settings:updated',
  'library:updated',
  'nav:game',
  'tv:toggle',
  'win:fullscreen',
  'phone:status',
]);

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
    saveFrame: (id, t, bytes) => call('frame:save', id, t, bytes),
    revealFile: (file) => call('file:reveal', file),
    exportSdr: (id) => call('shot:exportSdr', id),
    exportHdr: (id) => call('shot:exportHdr', id),
    trash: (ids) => call('shots:trash', ids),
    bursts: () => call('bursts:get'),
  },
  exports: {
    start: (id, from, to, opts) => call('export:start', id, from, to, opts),
    list: () => call('export:list'),
    cancel: (id) => call('export:cancel', id),
    dismiss: (id) => call('export:dismiss', id),
    reveal: (id) => call('export:reveal', id),
    openFolder: () => call('export:openFolder'),
    startDrag: (id) => ipcRenderer.send('export:startDrag', id),
  },
  archive: {
    plan: (sel, mode) => call('archive:plan', sel, mode),
    start: (sel, mode) => call('archive:start', sel, mode),
    list: () => call('archive:list'),
    cancel: (id) => call('archive:cancel', id),
    dismiss: (id) => call('archive:dismiss', id),
    openFolder: () => call('archive:openFolder'),
  },
  settings: {
    get: () => call('settings:get'),
    set: (patch) => call('settings:set', patch),
    chooseArchiveDir: () => call('settings:chooseArchiveDir'),
  },
  library: {
    get: () => call('lib:get'),
    toggleFavorite: (id) => call('lib:toggleFavorite', id),
    createAlbum: (name, ids) => call('lib:createAlbum', name, ids),
    renameAlbum: (id, name) => call('lib:renameAlbum', id, name),
    deleteAlbum: (id) => call('lib:deleteAlbum', id),
    addToAlbum: (id, ids) => call('lib:addToAlbum', id, ids),
    removeFromAlbum: (id, ids) => call('lib:removeFromAlbum', id, ids),
    setNote: (id, text) => call('lib:setNote', id, text),
    addMark: (id, t, label) => call('lib:addMark', id, t, label),
    removeMark: (id, markId) => call('lib:removeMark', id, markId),
  },
  phone: {
    get: () => call('phone:get'),
    forget: (id) => call('phone:forget', id),
  },
  storage: {
    get: () => call('storage:get'),
    clearCache: () => call('storage:clearCache'),
  },
  win: {
    setFullScreen: (on) => call('win:setFullScreen', on),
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
