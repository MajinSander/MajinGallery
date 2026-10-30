'use strict';
const { app, BrowserWindow, ipcMain, shell, screen, protocol, net, Menu, clipboard, ClipboardItem, nativeImage } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { pathToFileURL } = require('url');

const { createLogger, debounce, readJson, writeJsonAtomic, readFileRetry } = require('./lib/util');
const steam = require('./lib/steam');
const { scanAll } = require('./lib/indexer');
const { Covers } = require('./lib/covers');
const { SteamGuard } = require('./lib/guard');
const { SegmentServer, Exporter, extractFrame } = require('./lib/video');
const { Updater, RELEASES_URL } = require('./lib/updater');

const DEV = process.argv.includes('--dev');
const DEV_URL = process.env.MG_DEV_URL || 'http://127.0.0.1:3100';
const TITLEBAR_HEIGHT = 32;
const BAR = '#1e1f22';
const SYMBOL = '#b5bac1';
const INDEX_VERSION = 1;
const THUMB_SIZE = 640;
const MEDIA_NAME = /^(init-stream\d+|chunk-stream\d+-\d+)\.m4s$/;

// Carpeta de datos alternativa para pruebas.
if (process.env.MG_USER_DATA) app.setPath('userData', process.env.MG_USER_DATA);

protocol.registerSchemesAsPrivileged([
  { scheme: 'mg', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);
app.setAppUserModelId('com.majingallery.app');

let log;
let P;
let win = null;
let covers;
let guard;
let segServer;
let exporter;
let updater;
let index = null; // { scannedAt, games, items }
let byId = new Map();
let scanCache = {};
let names = {}; // appId -> nombre, persistente aunque el juego desaparezca de Steam
let ctx = { root: null, accounts: [] };
let scanning = false;
let scanQueued = false;
let lastError = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function start() {
  const userData = app.getPath('userData');
  log = createLogger(path.join(userData, 'majingallery.log'));
  log.info(`=== MajinGallery ${app.getVersion()}${DEV ? ' (dev)' : ''} ===`);
  process.on('uncaughtException', (e) => log.error('uncaughtException', e));
  process.on('unhandledRejection', (e) => log.error('unhandledRejection', e));

  P = {
    userData,
    index: path.join(userData, 'index.json'),
    names: path.join(userData, 'names.json'),
    window: path.join(userData, 'window-state.json'),
    covers: path.join(userData, 'covers'),
    thumbs: path.join(userData, 'thumbs'),
  };

  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.on('window-all-closed', () => app.quit());

  app.whenReady().then(async () => {
    covers = new Covers(P.covers, { log, fetchImpl: (url, opts) => net.fetch(url, opts) });
    names = (await readJson(P.names, {})) || {};
    const saved = await readJson(P.index, null);
    if (saved && saved.version === INDEX_VERSION && saved.index) {
      setIndex(saved.index);
      scanCache = saved.cache || {};
    }

    segServer = new SegmentServer(log);
    exporter = new Exporter({ server: segServer, log, outDir: path.join(app.getPath('videos'), 'MajinGallery') });
    exporter.on('update', (job) => send('export:update', job));

    updater = new Updater({
      log,
      version: app.getVersion(),
      // Solo la app empaquetada se actualiza; MG_NO_UPDATE lo desactiva para pruebas.
      enabled: app.isPackaged && !process.env.MG_NO_UPDATE,
      portable: !!process.env.PORTABLE_EXECUTABLE_FILE,
      fetchImpl: (url, opts) => net.fetch(url, opts),
    });
    updater.on('change', (st) => send('update:status', st));

    guard = new SteamGuard({ log });
    guard.on('change', (running, prev) => {
      sendStatus();
      // Al cerrarse, Steam termina de escribir screenshots.vdf y las grabaciones.
      if (prev === true && running === false) scheduleScan();
    });
    guard.start();

    Menu.setApplicationMenu(null);
    registerProtocol();
    registerIpc();
    createWindow();
    rescan('arranque');
    updater.start();
  });
}

// --- Ventana ----------------------------------------------------------------------

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function loadWindowState() {
  try {
    const s = JSON.parse(fs.readFileSync(P.window, 'utf8'));
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return s.x < a.x + a.width - 100 && s.x + s.width > a.x + 100 && s.y >= a.y - 10 && s.y < a.y + a.height - 100;
    });
    return visible ? s : null;
  } catch {
    return null;
  }
}

function saveWindowState() {
  if (!win || win.isDestroyed()) return;
  const b = win.getNormalBounds();
  try {
    fs.writeFileSync(P.window, JSON.stringify({ ...b, maximized: win.isMaximized() }));
  } catch { /* no es crítico */ }
}

function createWindow() {
  const saved = loadWindowState();
  const wa = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: saved ? saved.width : Math.min(1680, Math.round(wa.width * 0.82)),
    height: saved ? saved.height : Math.min(1050, Math.round(wa.height * 0.86)),
    x: saved ? saved.x : undefined,
    y: saved ? saved.y : undefined,
    minWidth: 900,
    minHeight: 580,
    show: false,
    title: 'MajinGallery',
    icon: path.join(__dirname, '../build/icon.png'),
    backgroundColor: BAR,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: BAR, symbolColor: SYMBOL, height: TITLEBAR_HEIGHT },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  if (saved && saved.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (!url.startsWith(DEV ? DEV_URL : 'file://')) e.preventDefault();
  });
  // Al poner el visor a pantalla completa, la barra de controles de Windows debe desaparecer.
  win.on('enter-full-screen', () => win.setTitleBarOverlay({ height: 0 }));
  win.on('leave-full-screen', () => win.setTitleBarOverlay({ color: BAR, symbolColor: SYMBOL, height: TITLEBAR_HEIGHT }));

  const persist = debounce(saveWindowState, 500);
  win.on('resize', persist);
  win.on('move', persist);
  win.on('close', saveWindowState);
  win.on('closed', () => (win = null));

  if (DEV) win.loadURL(DEV_URL);
  else win.loadFile(path.join(__dirname, '../dist/index.html'));
}

// --- Índice -----------------------------------------------------------------------

function setIndex(next) {
  index = next;
  byId = new Map(next.items.map((i) => [i.id, i]));
}

function status() {
  return {
    steamRunning: guard ? guard.running : null,
    steamRoot: ctx.root,
    accounts: ctx.accounts.map((a) => ({ id: a.id, name: a.name })),
    recordingDirs: [...new Set(ctx.accounts.flatMap((a) => a.recordingDirs))],
    uncompressedDirs: [...new Set(ctx.accounts.map((a) => a.uncompressedDir).filter(Boolean))],
    scanning,
    scannedAt: index ? index.scannedAt : null,
    error: lastError,
  };
}

const sendStatus = () => send('status:changed', status());

async function buildGames(items) {
  const ids = [...new Set(items.map((i) => i.appId))];
  const installed = ctx.root ? steam.installedGames(ctx.root) : new Map();
  const unknown = ids.filter((id) => !installed.has(id));
  const fromAppInfo = ctx.root && unknown.length ? steam.appInfoNames(ctx.root, unknown, log) : new Map();
  const fromClips = new Map(items.filter((i) => i.kind === 'clip' && i.title).map((i) => [i.appId, i.title]));

  const games = {};
  for (const id of ids) {
    const name = installed.get(id) || fromAppInfo.get(id) || names[id] || fromClips.get(id) || null;
    if (name) names[id] = name;
    const own = items.filter((i) => i.appId === id);
    const count = (k) => own.filter((i) => i.kind === k).length;
    games[id] = {
      appId: id,
      name: name || `App ${id}`,
      named: !!name,
      installed: installed.has(id),
      counts: { shot: count('shot'), clip: count('clip'), rec: count('rec') },
      hdr: own.filter((i) => (i.kind === 'shot' ? i.original && i.original.hdr : i.hdr)).length,
      size: own.reduce((a, i) => a + (i.size || 0), 0),
      last: Math.max(...own.map((i) => i.date)),
      ...(ctx.root ? await covers.ensure(id, steam.images(ctx.root, id)) : {}),
    };
  }
  return games;
}

/** Nombres que Steam no tiene en local: se piden una vez a la tienda y se guardan. */
async function resolveUnknownNames() {
  const unknown = Object.values(index.games).filter((g) => !g.named);
  let changed = false;
  for (const g of unknown) {
    try {
      const res = await net.fetch(`https://store.steampowered.com/api/appdetails?appids=${g.appId}&filters=basic`);
      const json = await res.json();
      const name = json && json[g.appId] && json[g.appId].success && json[g.appId].data && json[g.appId].data.name;
      if (!name) continue;
      names[g.appId] = name;
      g.name = name;
      g.named = true;
      changed = true;
    } catch { /* sin conexión: se queda "App <id>" */ }
  }
  if (changed) {
    await writeJsonAtomic(P.names, names);
    send('index:updated', index);
  }
}

async function rescan(reason) {
  if (scanning) {
    scanQueued = true;
    return;
  }
  scanning = true;
  sendStatus();
  const t0 = Date.now();
  try {
    ctx.root = await steam.findSteamRoot();
    if (!ctx.root) throw new Error('No se encuentra la carpeta de Steam.');
    ctx.accounts = await steam.listAccounts(ctx.root);
    const { items, cache } = await scanAll(ctx.accounts, scanCache, log);
    scanCache = cache;
    setIndex({ scannedAt: Date.now(), games: await buildGames(items), items });
    lastError = null;
    send('index:updated', index);
    log.info(`Escaneo (${reason}): ${items.length} elementos en ${Date.now() - t0} ms`);
    await writeJsonAtomic(P.index, { version: INDEX_VERSION, index, cache: scanCache });
    await writeJsonAtomic(P.names, names);
    setupWatchers();
    resolveUnknownNames();
    warmThumbs();
    // Mientras Steam grabe, el tamaño y la duración de la grabación en curso cambian.
    if (items.some((i) => i.live)) setTimeout(() => rescan('grabación en curso'), 30000);
  } catch (e) {
    lastError = e.message;
    log.error('Escaneo fallido:', e);
  } finally {
    scanning = false;
    sendStatus();
    if (scanQueued) {
      scanQueued = false;
      rescan('pendiente');
    }
  }
}

const scheduleScan = debounce(() => rescan('cambios en disco'), 2500);

// --- Vigilancia de carpetas ---------------------------------------------------------

let watchers = [];
let watchKey = '';

function setupWatchers() {
  const specs = [];
  for (const a of ctx.accounts) {
    specs.push({ dir: path.join(a.dir, '760'), recursive: true });
    if (a.uncompressedDir) specs.push({ dir: a.uncompressedDir, recursive: false });
    for (const r of a.recordingDirs) {
      specs.push({ dir: path.join(r, 'clips'), recursive: true });
      // Solo nos interesa que aparezca o desaparezca una grabación, no cada fragmento.
      specs.push({ dir: path.join(r, 'video'), recursive: false });
    }
  }
  const key = specs.map((s) => `${s.dir}|${s.recursive}`).join(';').toLowerCase();
  if (key === watchKey) return;
  watchKey = key;
  for (const w of watchers) w.close();
  watchers = [];
  for (const s of specs) {
    if (!fs.existsSync(s.dir)) continue;
    try {
      const w = fs.watch(s.dir, { recursive: s.recursive }, (event, file) => {
        if (file && /chunk-stream|\.tmp$/i.test(file)) return;
        if (!s.recursive && event === 'change') return;
        scheduleScan();
      });
      w.on('error', () => {});
      watchers.push(w);
    } catch (e) {
      log.warn(`No se puede vigilar ${s.dir}: ${e.message}`);
    }
  }
}

// --- Miniaturas ---------------------------------------------------------------------

const thumbJobs = new Map();

function thumbSource(it) {
  if (it.kind === 'shot') return it.file || (it.original && it.original.file);
  return it.thumb || null;
}

async function thumbFor(it) {
  // Las grabaciones en segundo plano no traen miniatura: se saca un fotograma.
  if (it.kind !== 'shot' && !it.thumb) return frameThumb(it);
  const src = thumbSource(it);
  if (!src) return null;
  const out = path.join(P.thumbs, `${it.id}-${THUMB_SIZE}.jpg`);
  try {
    const [o, s] = await Promise.all([fsp.stat(out), fsp.stat(src)]);
    if (o.mtimeMs >= s.mtimeMs) return out;
  } catch { /* hay que generarla */ }
  if (thumbJobs.has(it.id)) return thumbJobs.get(it.id);
  const job = (async () => {
    let img = null;
    try {
      // Usa el generador de miniaturas de Windows: es asíncrono y entiende AVIF.
      img = await nativeImage.createThumbnailFromPath(src, { width: THUMB_SIZE, height: THUMB_SIZE });
    } catch { /* probamos con nativeImage */ }
    if (!img || img.isEmpty()) {
      const full = nativeImage.createFromPath(src);
      img = full.isEmpty() ? null : full.resize({ width: THUMB_SIZE, quality: 'good' });
    }
    if (!img) return src;
    await fsp.mkdir(P.thumbs, { recursive: true });
    await fsp.writeFile(out, img.toJPEG(85));
    return out;
  })()
    .catch(() => src)
    .finally(() => thumbJobs.delete(it.id));
  thumbJobs.set(it.id, job);
  return job;
}

async function frameThumb(it) {
  const out = path.join(P.thumbs, `${it.id}-frame-${THUMB_SIZE}.jpg`);
  if (fs.existsSync(out)) return out;
  if (thumbJobs.has(it.id)) return thumbJobs.get(it.id);
  const job = (async () => {
    await fsp.mkdir(P.thumbs, { recursive: true });
    return extractFrame(segServer, it, out, THUMB_SIZE);
  })()
    .catch(async (e) => {
      log.warn(`Fotograma de ${it.dir}: ${e.message}`);
      await fsp.rm(out, { force: true }).catch(() => {});
      return null;
    })
    .finally(() => thumbJobs.delete(it.id));
  thumbJobs.set(it.id, job);
  return job;
}

let warming = false;
async function warmThumbs() {
  if (warming || !index) return;
  warming = true;
  try {
    for (const it of index.items) {
      if (!byId.has(it.id)) continue;
      await thumbFor(it);
      await new Promise((r) => setTimeout(r, 15));
    }
  } finally {
    warming = false;
  }
}

// --- Protocolo mg:// ------------------------------------------------------------------

const notFound = () => new Response('', { status: 404 });
const fileResponse = (file) => net.fetch(pathToFileURL(file).toString());

function registerProtocol() {
  protocol.handle('mg', async (req) => {
    const u = new URL(req.url);
    const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    try {
      if (u.hostname === 'cover') {
        const f = covers.fileFor(parts[0]);
        return f && fs.existsSync(f) ? fileResponse(f) : notFound();
      }
      const it = byId.get(parts[0]);
      if (!it) return notFound();
      switch (u.hostname) {
        case 'thumb': {
          const f = await thumbFor(it);
          return f ? fileResponse(f) : notFound();
        }
        case 'full': {
          const f = it.file || (it.original && it.original.file);
          return f ? fileResponse(f) : notFound();
        }
        case 'orig': {
          const f = (it.original && it.original.file) || it.file;
          return f ? fileResponse(f) : notFound();
        }
        case 'media': {
          // Fragmentos DASH de clips y grabaciones. Solo nombres de fragmento válidos
          // y siempre dentro de la carpeta del elemento indexado.
          if (!it.videoDir || !MEDIA_NAME.test(parts[1] || '')) return notFound();
          const buf = await readFileRetry(path.join(it.videoDir, parts[1]));
          return new Response(buf, {
            headers: { 'content-type': 'video/mp4', 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
          });
        }
        default:
          return notFound();
      }
    } catch (e) {
      // Lo normal aquí es que Steam haya borrado el fragmento de su búfer de grabación.
      if (e.code !== 'ENOENT') log.warn(`mg:// ${req.url}: ${e.message}`);
      return notFound();
    }
  });
}

// --- IPC ----------------------------------------------------------------------------------

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (e) {
      log.warn(`${channel}: ${e.message}`);
      return { ok: false, error: e.message };
    }
  });
}

const filePathOf = (it, which) =>
  which === 'orig' && it.original ? it.original.file : it.file || (it.original && it.original.file) || it.dir;

function itemOrThrow(id) {
  const it = byId.get(id);
  if (!it) throw new Error('Ese elemento ya no está en el índice.');
  return it;
}

function registerIpc() {
  handle('index:get', () => ({ index, status: status() }));
  handle('index:rescan', () => rescan('manual'));
  handle('status:get', () => status());

  handle('item:reveal', (id, which) => {
    const it = itemOrThrow(id);
    const target = filePathOf(it, which);
    if (!target || !fs.existsSync(target)) throw new Error('El archivo ya no existe en disco.');
    shell.showItemInFolder(target);
  });

  handle('item:copyImage', async (id) => {
    const it = itemOrThrow(id);
    // Se copia la JPG de Steam (SDR): es lo que Discord y compañía saben pegar y mostrar bien.
    const src = it.file || it.thumb;
    const img = src ? nativeImage.createFromPath(src) : null;
    if (!img || img.isEmpty()) throw new Error('No se puede copiar esta imagen.');
    // Electron 45 sustituyó clipboard.writeImage por la API asíncrona tipo W3C.
    const png = new Blob([img.toPNG()], { type: 'image/png' });
    await clipboard.write([new ClipboardItem({ 'image/png': png })]);
  });

  handle('item:copyPath', async (id, which) => {
    const it = itemOrThrow(id);
    await clipboard.writeText(filePathOf(it, which) || '');
  });

  ipcMain.on('item:startDrag', async (e, id, which) => {
    const it = byId.get(id);
    const file = it && filePathOf(it, which);
    if (!file || !fs.existsSync(file)) return;
    let icon = nativeImage.createEmpty();
    try {
      const t = await thumbFor(it);
      if (t) icon = nativeImage.createFromPath(t).resize({ width: 160 });
    } catch { /* sin icono */ }
    e.sender.startDrag({ file, icon });
  });

  // --- Exportar tramos de vídeo a MP4 ---
  const jobOrThrow = (id) => {
    const j = exporter.get(id);
    if (!j) throw new Error('Esa exportación ya no existe.');
    return j.pub;
  };
  handle('export:start', (id, a, b) => {
    const it = itemOrThrow(id);
    if (it.kind === 'shot') throw new Error('Solo se pueden exportar vídeos.');
    const game = index.games[it.appId];
    return exporter.start(it, game ? game.name : `App ${it.appId}`, a, b);
  });
  handle('export:list', () => exporter.list());
  handle('export:cancel', (id) => exporter.cancel(id));
  handle('export:dismiss', (id) => exporter.dismiss(id));
  handle('export:reveal', (id) => {
    const j = jobOrThrow(id);
    if (!fs.existsSync(j.file)) throw new Error('El archivo ya no existe.');
    shell.showItemInFolder(j.file);
  });
  handle('export:openFolder', async () => {
    await fsp.mkdir(exporter.outDir, { recursive: true });
    shell.openPath(exporter.outDir);
  });
  ipcMain.on('export:startDrag', (e, id) => {
    const j = exporter.get(id);
    if (!j || j.pub.state !== 'done' || !fs.existsSync(j.pub.file)) return;
    const thumb = path.join(P.thumbs, `${j.pub.itemId}-frame-${THUMB_SIZE}.jpg`);
    const it = byId.get(j.pub.itemId);
    const iconFile = [thumb, it && it.thumb && path.join(P.thumbs, `${it.id}-${THUMB_SIZE}.jpg`)].find((f) => f && fs.existsSync(f));
    const icon = iconFile ? nativeImage.createFromPath(iconFile).resize({ width: 160 }) : nativeImage.createEmpty();
    e.sender.startDrag({ file: j.pub.file, icon });
  });

  handle('update:get', () => updater.status);
  handle('update:check', () => updater.check());
  handle('update:install', () => updater.install());
  handle('update:open', () => shell.openExternal(updater.status.url || RELEASES_URL));

  handle('app:openLogs', () => shell.openPath(log.path));
  handle('app:openDataFolder', () => shell.openPath(P.userData));
}
