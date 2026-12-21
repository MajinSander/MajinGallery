'use strict';
const {
  app,
  BrowserWindow,
  ipcMain,
  shell,
  screen,
  protocol,
  net,
  Menu,
  Tray,
  Notification,
  dialog,
  clipboard,
  ClipboardItem,
  nativeImage,
} = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { Readable } = require('stream');
const { pathToFileURL } = require('url');

const { createLogger, debounce, readJson, writeJsonAtomic, readFileRetry } = require('./lib/util');
const steam = require('./lib/steam');
const { scanAll } = require('./lib/indexer');
const { Covers } = require('./lib/covers');
const { SteamGuard } = require('./lib/guard');
const { SegmentServer, Exporter, extractFrame, frameAt, hdrToSdr, safeName, stamp } = require('./lib/video');
const { dhash, findBursts } = require('./lib/bursts');
const { Updater, RELEASES_URL } = require('./lib/updater');
const { Settings, Library } = require('./lib/store');
const { Archiver, detectDriveRoots } = require('./lib/archive');
const { PhoneServer } = require('./lib/phone');

const DEV = process.argv.includes('--dev');
const HIDDEN = process.argv.includes('--hidden');
const DEV_URL = process.env.MG_DEV_URL || 'http://127.0.0.1:3100';
const TITLEBAR_HEIGHT = 32;
const BAR = '#1e1f22';
const SYMBOL = '#b5bac1';
const INDEX_VERSION = 1;
const THUMB_SIZE = 640;
const PREVIEW_WIDTH = 320;
const MEDIA_NAME = /^(init-stream\d+|chunk-stream\d+-\d+)\.m4s$/;
const ICON = path.join(__dirname, '../build/icon.png');
const PORTABLE = process.env.PORTABLE_EXECUTABLE_FILE || null;

// Carpeta de datos alternativa para pruebas.
if (process.env.MG_USER_DATA) app.setPath('userData', process.env.MG_USER_DATA);

protocol.registerSchemesAsPrivileged([
  { scheme: 'mg', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);
// La versión sin empaquetar usa otra identidad: si comparte la de la app instalada,
// Windows asocia a esa identidad el icono de electron.exe y lo enseña en la barra de tareas.
app.setAppUserModelId(app.isPackaged ? 'com.majingallery.app' : 'com.majingallery.app.dev');

let log;
let P;
let win = null;
let tray = null;
let quitting = false;
let covers;
let guard;
let segServer;
let exporter;
let updater;
let settings;
let library;
let archiver;
let phone;
let index = null; // { scannedAt, games, items }
let byId = new Map();
let scanCache = {};
let names = {}; // appId -> nombre, persistente aunque el juego desaparezca de Steam
let ctx = { root: null, accounts: [] };
let scanning = false;
let scanQueued = false;
let lastError = null;
let seenThisSession = null; // ids vistos desde que se abrió la app, para avisar de lo nuevo

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function start() {
  const userData = app.getPath('userData');
  log = createLogger(path.join(userData, 'majingallery.log'));
  log.info(`=== MajinGallery ${app.getVersion()}${DEV ? ' (dev)' : ''}${PORTABLE ? ' (portable)' : ''} ===`);
  process.on('uncaughtException', (e) => log.error('uncaughtException', e));
  process.on('unhandledRejection', (e) => log.error('unhandledRejection', e));

  P = {
    userData,
    index: path.join(userData, 'index.json'),
    names: path.join(userData, 'names.json'),
    window: path.join(userData, 'window-state.json'),
    settings: path.join(userData, 'settings.json'),
    library: path.join(userData, 'library.json'),
    archive: path.join(userData, 'archive.json'),
    hashes: path.join(userData, 'hashes.json'),
    phone: path.join(userData, 'phone.json'),
    phoneCache: path.join(userData, 'phone-sdr'),
    covers: path.join(userData, 'covers'),
    thumbs: path.join(userData, 'thumbs'),
    frames: path.join(userData, 'frames'),
    exports: path.join(app.getPath('videos'), 'MajinGallery'),
    stills: path.join(app.getPath('pictures'), 'MajinGallery'),
  };

  app.on('second-instance', () => showWindow());
  app.on('before-quit', () => (quitting = true));
  app.on('window-all-closed', () => app.quit());

  app.whenReady().then(async () => {
    covers = new Covers(P.covers, { log, fetchImpl: (url, opts) => net.fetch(url, opts) });
    names = (await readJson(P.names, {})) || {};
    settings = new Settings(P.settings);
    library = new Library(P.library);
    await Promise.all([settings.load(), library.load()]);
    settings.on('change', (s) => send('settings:updated', publicSettings(s)));
    library.on('change', (l) => {
      send('library:updated', l);
      if (phone) phone.touch();
    });

    const saved = await readJson(P.index, null);
    if (saved && saved.version === INDEX_VERSION && saved.index) {
      setIndex(saved.index);
      scanCache = saved.cache || {};
    }

    segServer = new SegmentServer(log);
    exporter = new Exporter({ server: segServer, log, outDir: P.exports });
    exporter.on('update', (job) => send('export:update', job));

    updater = new Updater({
      log,
      version: app.getVersion(),
      // Solo la app empaquetada se actualiza; MG_NO_UPDATE lo desactiva para pruebas.
      enabled: app.isPackaged && !process.env.MG_NO_UPDATE,
      portable: !!PORTABLE,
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

    archiver = new Archiver({ log, server: segServer, guard, file: P.archive, getRoot: () => settings.data.archiveDir });
    await archiver.load();
    archiver.on('update', (job) => send('archive:update', job));
    archiver.on('finished', () => rescan('archivo'));

    phone = new PhoneServer({
      log,
      file: P.phone,
      cacheDir: P.phoneCache,
      version: app.getVersion(),
      getIndex: () => index,
      getItem: (id) => byId.get(id),
      getLibrary: () => library.data,
      toggleFavorite: (id) => library.toggleFavorite(id),
      thumbFor: (it) => thumbFor(it),
      coverFile: (name) => covers.fileFor(name),
      hdrToSdr,
    });
    await phone.load();
    phone.on('change', (st) => send('phone:status', st));
    phone.on('pairing', ({ code, device }) => notify(`Código para ${device}`, `Escribe ${code} en el móvil para vincularlo con MajinGallery.`));
    phone.on('paired', ({ device }) => notify('Móvil vinculado', `${device} ya puede ver tus capturas.`));
    if (settings.data.phoneEnabled) phone.start();

    Menu.setApplicationMenu(null);
    registerProtocol();
    registerIpc();
    createWindow();
    createTray();
    applyLoginItem(settings.data.startWithWindows);
    rescan('arranque');
    updater.start();
  });
}

// --- Ventana y bandeja --------------------------------------------------------------

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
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
  if (!win || win.isDestroyed() || win.isFullScreen()) return;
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
    icon: ICON,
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
  // Al arrancar con Windows se abre escondida en la bandeja.
  win.once('ready-to-show', () => {
    if (!HIDDEN) win.show();
  });

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (!url.startsWith(DEV ? DEV_URL : 'file://')) e.preventDefault();
  });
  // A pantalla completa (visor o modo TV), la barra de controles de Windows debe desaparecer.
  win.on('enter-full-screen', () => {
    win.setTitleBarOverlay({ height: 0 });
    send('win:fullscreen', true);
  });
  win.on('leave-full-screen', () => {
    win.setTitleBarOverlay({ color: BAR, symbolColor: SYMBOL, height: TITLEBAR_HEIGHT });
    send('win:fullscreen', false);
  });

  const persist = debounce(saveWindowState, 500);
  win.on('resize', persist);
  win.on('move', persist);
  win.on('close', (e) => {
    saveWindowState();
    // Cerrar la ventana la deja en la bandeja (si está activado); "Salir" en la bandeja la cierra de verdad.
    if (!quitting && tray && settings.data.closeToTray) {
      e.preventDefault();
      if (win.isFullScreen()) win.setFullScreen(false);
      win.hide();
      if (!settings.data.trayHintShown) {
        notify('MajinGallery sigue en la bandeja', 'Te avisará de las capturas nuevas. Para cerrarla del todo: clic derecho en el icono > Salir.');
        settings.set({ trayHintShown: true });
      }
    }
  });
  win.on('closed', () => (win = null));

  if (DEV) win.loadURL(DEV_URL);
  else win.loadFile(path.join(__dirname, '../dist/index.html'));
}

function createTray() {
  try {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 32, height: 32 }));
  } catch (e) {
    log.warn(`Sin icono en la bandeja: ${e.message}`);
    return;
  }
  tray.setToolTip('MajinGallery');
  tray.on('click', showWindow);
  updateTrayMenu();
}

function updateTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir MajinGallery', click: showWindow },
      {
        label: 'Modo TV',
        click: () => {
          showWindow();
          send('tv:toggle', true);
        },
      },
      { label: 'Buscar capturas nuevas', click: () => rescan('bandeja') },
      { type: 'separator' },
      {
        label: 'Iniciar con Windows',
        type: 'checkbox',
        checked: !!settings.data.startWithWindows,
        enabled: app.isPackaged,
        click: (mi) => setSettings({ startWithWindows: mi.checked }),
      },
      { type: 'separator' },
      {
        label: 'Salir',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
}

function applyLoginItem(on) {
  // En desarrollo no: registraría electron.exe en el arranque de Windows.
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: !!on, path: PORTABLE || process.execPath, args: ['--hidden'] });
}

function notify(title, body, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: ICON });
  n.on('click', () => {
    showWindow();
    if (onClick) onClick();
  });
  n.show();
}

/** Avisa de capturas y clips que aparecen mientras la app está en segundo plano. */
function notifyNew(items) {
  if (!seenThisSession) {
    seenThisSession = new Set(items.map((i) => i.id));
    return;
  }
  const fresh = items.filter((i) => !seenThisSession.has(i.id) && i.kind !== 'rec' && !(i.archive && i.archive.state === 'moved'));
  for (const i of items) seenThisSession.add(i.id);
  if (!fresh.length || !settings.data.notifyNew) return;
  if (win && win.isVisible() && win.isFocused()) return;
  const byGame = new Map();
  for (const i of fresh) byGame.set(i.appId, [...(byGame.get(i.appId) || []), i]);
  for (const [appId, list] of byGame) {
    const g = index.games[appId];
    const shots = list.filter((i) => i.kind === 'shot').length;
    const clips = list.length - shots;
    const parts = [shots && `${shots} ${shots === 1 ? 'captura nueva' : 'capturas nuevas'}`, clips && `${clips} ${clips === 1 ? 'clip nuevo' : 'clips nuevos'}`].filter(Boolean);
    log.info(`Aviso: ${g ? g.name : appId}: ${parts.join(' y ')}`);
    notify(g ? g.name : 'MajinGallery', parts.join(' y '), () => send('nav:game', appId));
  }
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

const isMoved = (i) => !!(i.archive && i.archive.state === 'moved');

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
      // size: lo que ocupa en este PC; drive: lo que hay en la copia de Drive.
      size: own.filter((i) => !isMoved(i)).reduce((a, i) => a + (i.size || 0), 0),
      drive: own.reduce((a, i) => a + (i.archive ? i.archive.bytes || 0 : 0), 0),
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
    const scanned = await scanAll(ctx.accounts, scanCache, log);
    scanCache = scanned.cache;
    // Lo que ya está en Drive se marca, y lo que se movió allí sigue apareciendo.
    const items = archiver.merge(scanned.items).sort((a, b) => b.date - a.date);
    setIndex({ scannedAt: Date.now(), games: await buildGames(items), items });
    if (phone) phone.touch();
    lastError = null;
    send('index:updated', index);
    log.info(`Escaneo (${reason}): ${items.length} elementos en ${Date.now() - t0} ms`);
    notifyNew(items);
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

// --- Miniaturas y fotogramas -----------------------------------------------------------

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
  // "-sdr": miniaturas de originales HDR adaptadas con ffmpeg (antes las hacía Windows).
  const hdrOnly = it.kind === 'shot' && !it.file && it.original && it.original.hdr;
  const out = path.join(P.thumbs, `${it.id}-${THUMB_SIZE}${hdrOnly ? '-sdr' : ''}.jpg`);
  try {
    const [o, s] = await Promise.all([fsp.stat(out), fsp.stat(src)]);
    if (o.mtimeMs >= s.mtimeMs) return out;
  } catch {
    // Lo que está en Drive puede no estar descargado: si ya hay miniatura, vale esa.
    if (isMoved(it) && fs.existsSync(out)) return out;
  }
  if (thumbJobs.has(it.id)) return thumbJobs.get(it.id);
  const job = (async () => {
    // Original HDR sin JPG de Steam: el generador de Windows lo recorta o lo deja
    // lavado; se adapta igual que al exportar a SDR.
    const o = hdrOnly ? it.original : null;
    if (o && o.viewable !== false) {
      try {
        await fsp.mkdir(P.thumbs, { recursive: true });
        await hdrToSdr(src, out, o, { width: THUMB_SIZE });
        return out;
      } catch { /* probamos con Windows */ }
    }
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

// Vista previa al pasar el ratón por la barra del vídeo: un fotograma por fragmento de 3 s,
// guardado en caché. Como mucho 2 ffmpeg a la vez y, si el ratón sigue moviéndose, se
// descartan las peticiones viejas de ese vídeo.
const previewQueue = [];
const previewJobs = new Map();
let previewRunning = 0;

function previewFrame(it, t) {
  const seg = (it.stream && it.stream.segDur) || 3;
  const n = Math.max(0, Math.floor(t / seg));
  const out = path.join(P.frames, it.id, `${n}.jpg`);
  if (fs.existsSync(out)) return Promise.resolve(out);
  const key = `${it.id}:${n}`;
  if (previewJobs.has(key)) return previewJobs.get(key);
  for (let i = previewQueue.length - 1; i >= 0; i--) {
    if (previewQueue[i].it.id === it.id) previewQueue.splice(i, 1)[0].resolve(null);
  }
  const p = new Promise((resolve) => {
    previewQueue.push({ it, t: n * seg + 0.01, out, resolve });
    pumpPreviews();
  }).finally(() => previewJobs.delete(key));
  previewJobs.set(key, p);
  return p;
}

function pumpPreviews() {
  while (previewRunning < 2 && previewQueue.length) {
    const job = previewQueue.pop(); // la más reciente primero
    previewRunning++;
    fsp
      .mkdir(path.dirname(job.out), { recursive: true })
      .then(() => frameAt(segServer, job.it, job.t, job.out, PREVIEW_WIDTH))
      .catch(() => null)
      .then((r) => job.resolve(r))
      .finally(() => {
        previewRunning--;
        pumpPreviews();
      });
  }
}

// --- Protocolo mg:// ------------------------------------------------------------------

const notFound = () => new Response('', { status: 404 });
const fileResponse = (file) => net.fetch(pathToFileURL(file).toString());

/** Archivo con soporte de Range (el <video> pide trozos al saltar). */
async function rangeResponse(req, file, type) {
  const { size } = await fsp.stat(file);
  const base = { 'content-type': type, 'accept-ranges': 'bytes', 'access-control-allow-origin': '*' };
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
  if (!m || (!m[1] && !m[2])) {
    return new Response(Readable.toWeb(fs.createReadStream(file)), { headers: { ...base, 'content-length': String(size) } });
  }
  let start = m[1] ? +m[1] : Math.max(0, size - +m[2]);
  let end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (start >= size) return new Response('', { status: 416, headers: { 'content-range': `bytes */${size}` } });
  return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
    status: 206,
    headers: { ...base, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) },
  });
}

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
        case 'file': {
          // Vídeos que ya están en Drive como MP4.
          return it.mp4 && fs.existsSync(it.mp4) ? rangeResponse(req, it.mp4, 'video/mp4') : notFound();
        }
        case 'frame': {
          if (it.kind === 'shot') return notFound();
          const f = await previewFrame(it, Number(parts[1]) || 0);
          if (!f) return notFound();
          const res = await fileResponse(f);
          return new Response(res.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'max-age=86400' } });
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

// --- Ajustes ------------------------------------------------------------------------------

function publicSettings(s = settings.data) {
  return {
    ...s,
    driveRoots: detectDriveRoots(),
    packaged: app.isPackaged,
    portable: !!PORTABLE,
    version: app.getVersion(),
    exportsDir: P.exports,
    stillsDir: P.stills,
  };
}

async function setSettings(patch) {
  const prev = { ...settings.data };
  if ('archiveDir' in patch && patch.archiveDir) {
    const dir = path.normalize(patch.archiveDir);
    await fsp.mkdir(dir, { recursive: true });
    patch.archiveDir = dir;
  }
  await settings.set(patch);
  if ('startWithWindows' in patch) {
    applyLoginItem(patch.startWithWindows);
    updateTrayMenu();
  }
  if ('phoneEnabled' in patch && !!patch.phoneEnabled !== !!prev.phoneEnabled) {
    if (patch.phoneEnabled) await phone.start();
    else await phone.stop();
  }
  if ('archiveDir' in patch && patch.archiveDir !== prev.archiveDir) {
    if (patch.archiveDir) {
      const added = await archiver.importFrom(patch.archiveDir);
      if (added) log.info(`Diario de ${patch.archiveDir}: ${added} elementos recuperados`);
    }
    rescan('carpeta de Drive');
  }
  return publicSettings();
}

// --- Almacenamiento -----------------------------------------------------------------------

async function storageInfo() {
  const roots = new Map();
  const addRoot = (dir, purpose) => {
    if (!dir) return;
    const root = path.parse(path.resolve(dir)).root.toUpperCase();
    if (!roots.has(root)) roots.set(root, { root, purposes: new Set(), probe: dir });
    roots.get(root).purposes.add(purpose);
  };
  for (const a of ctx.accounts) {
    addRoot(a.dir, 'Capturas de Steam');
    addRoot(a.uncompressedDir, 'Capturas HDR');
    for (const r of a.recordingDirs) if (fs.existsSync(r)) addRoot(r, 'Grabaciones y clips');
  }
  if (settings.data.archiveDir) addRoot(settings.data.archiveDir, 'Copia en Drive');
  addRoot(P.exports, 'Exportaciones');

  const drives = [];
  for (const r of roots.values()) {
    try {
      const st = await fsp.statfs(fs.existsSync(r.probe) ? r.probe : r.root);
      drives.push({ root: r.root, purposes: [...r.purposes], total: st.blocks * st.bsize, free: st.bavail * st.bsize });
    } catch {
      drives.push({ root: r.root, purposes: [...r.purposes], total: 0, free: 0, offline: true });
    }
  }
  return {
    drives,
    recording: ctx.accounts
      .filter((a) => a.recordingKeepMin)
      .map((a) => ({ account: a.name, dirs: a.recordingDirs, keepMin: a.recordingKeepMin })),
    archiveDir: settings.data.archiveDir,
    cache: await dirSize(P.frames),
  };
}

async function dirSize(dir) {
  let total = 0;
  const walk = async (d) => {
    for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else total += (await fsp.stat(p).catch(() => ({ size: 0 }))).size;
    }
  };
  await walk(dir);
  return total;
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
  which === 'orig' && it.original ? it.original.file : it.mp4 || it.file || (it.original && it.original.file) || it.dir;

function itemOrThrow(id) {
  const it = byId.get(id);
  if (!it) throw new Error('Ese elemento ya no está en el índice.');
  return it;
}

const gameName = (appId) => (index && index.games[appId] ? index.games[appId].name : `App ${appId}`);

/** Elementos para copiar o mover: de un juego, de unos ids o de todo, filtrados por tipo. */
function archiveSelection({ appId, ids, kinds }) {
  const want = new Set(kinds && kinds.length ? kinds : ['shot', 'clip', 'rec']);
  const pick = ids ? new Set(ids) : null;
  return index.items.filter((i) => want.has(i.kind) && (!appId || i.appId === appId) && (!pick || pick.has(i.id)));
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

  // Fotograma del vídeo (lo captura el reproductor tal y como se ve) → PNG + portapapeles.
  handle('frame:save', async (id, t, bytes) => {
    const it = itemOrThrow(id);
    const buf = Buffer.from(bytes);
    const img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) throw new Error('No se ha podido capturar el fotograma.');
    await fsp.mkdir(P.stills, { recursive: true });
    const base = `${safeName(gameName(it.appId))} ${stamp(it.date + Math.round((t || 0) * 1000))}`;
    let file = path.join(P.stills, `${base}.png`);
    for (let n = 2; fs.existsSync(file); n++) file = path.join(P.stills, `${base} (${n}).png`);
    await fsp.writeFile(file, buf);
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([buf], { type: 'image/png' }) })]);
    return { file };
  });
  handle('file:reveal', (file) => {
    // Solo archivos que ha creado la app (fotogramas, capturas SDR y exportaciones).
    const ok = [P.stills, P.exports].some((d) => path.resolve(file).toLowerCase().startsWith(d.toLowerCase() + path.sep));
    if (!ok || !fs.existsSync(file)) throw new Error('El archivo ya no existe.');
    shell.showItemInFolder(file);
  });

  // --- Exportar tramos de vídeo a MP4 ---
  const jobOrThrow = (id) => {
    const j = exporter.get(id);
    if (!j) throw new Error('Esa exportación ya no existe.');
    return j.pub;
  };
  handle('export:start', (id, a, b, opts) => {
    const it = itemOrThrow(id);
    if (it.kind === 'shot') throw new Error('Solo se pueden exportar vídeos.');
    return exporter.start(it, gameName(it.appId), a, b, opts || {});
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

  // --- Copia y traslado a Drive ---
  handle('archive:plan', (sel, mode) => archiver.plan(archiveSelection(sel), mode));
  handle('archive:start', (sel, mode) => {
    const items = archiveSelection(sel);
    const label = sel.appId ? gameName(sel.appId) : 'Toda la biblioteca';
    return archiver.start(items, { mode, label, gameName });
  });
  handle('archive:list', () => archiver.list());
  handle('archive:cancel', (id) => archiver.cancel(id));
  handle('archive:dismiss', (id) => archiver.dismiss(id));
  handle('archive:openFolder', () => {
    if (!settings.data.archiveDir || !fs.existsSync(settings.data.archiveDir)) throw new Error('La carpeta de Drive no está disponible.');
    shell.openPath(settings.data.archiveDir);
  });

  // --- Ajustes ---
  handle('settings:get', () => publicSettings());
  handle('settings:set', (patch) => setSettings(patch || {}));
  handle('settings:chooseArchiveDir', async () => {
    const roots = detectDriveRoots();
    const r = await dialog.showOpenDialog(win, {
      title: 'Carpeta para la copia en Google Drive',
      defaultPath: settings.data.archiveDir || roots[0] || app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (r.canceled || !r.filePaths[0]) return publicSettings();
    let dir = r.filePaths[0];
    // Si eligen la raíz de Drive, se crea dentro una carpeta propia para no mezclarlo con lo demás.
    if (roots.some((x) => path.normalize(x).toLowerCase() === path.normalize(dir).toLowerCase())) dir = path.join(dir, 'MajinGallery');
    return setSettings({ archiveDir: dir });
  });

  // --- Capturas HDR: versión SDR para compartir donde no entienden HDR, o el original tal cual ---
  const hdrOriginalOf = (it) => {
    const o = it.original && it.original.hdr ? it.original : null;
    if (!o || !o.file || !fs.existsSync(o.file)) throw new Error('Esta captura no tiene original HDR disponible.');
    return o;
  };
  const freeName = (base, ext) => {
    let file = path.join(P.stills, `${base}${ext}`);
    for (let n = 2; fs.existsSync(file); n++) file = path.join(P.stills, `${base} (${n})${ext}`);
    return file;
  };

  handle('shot:exportSdr', async (id) => {
    const it = itemOrThrow(id);
    const o = hdrOriginalOf(it);
    if (o.viewable === false) throw new Error(`No se puede convertir un original ${o.format}.`);
    await fsp.mkdir(P.stills, { recursive: true });
    const file = freeName(`${safeName(gameName(it.appId))} ${stamp(it.date)} SDR`, '.jpg');
    const { peak } = await hdrToSdr(o.file, file, o);
    const img = nativeImage.createFromPath(file);
    if (!img.isEmpty()) await clipboard.write([new ClipboardItem({ 'image/png': new Blob([img.toPNG()], { type: 'image/png' }) })]);
    return { file, peak };
  });

  // HDR nativo: copia del original (AVIF/PNG) con un nombre legible, para quien sí lo ve en HDR.
  handle('shot:exportHdr', async (id) => {
    const it = itemOrThrow(id);
    const o = hdrOriginalOf(it);
    await fsp.mkdir(P.stills, { recursive: true });
    const file = freeName(`${safeName(gameName(it.appId))} ${stamp(it.date)} HDR`, o.ext.toLowerCase());
    await fsp.copyFile(o.file, file, fs.constants.COPYFILE_EXCL);
    shell.showItemInFolder(file);
    return { file };
  });

  // --- Ráfagas: capturas casi iguales hechas seguidas ---
  handle('bursts:get', async () => {
    const hashes = (await readJson(P.hashes, {})) || {};
    const shots = index.items.filter((i) => i.kind === 'shot' && !isMoved(i) && (i.file || (i.original && i.original.file)));
    let changed = false;
    for (const s of shots) {
      if (hashes[s.id]) continue;
      const t = await thumbFor(s);
      const h = t && dhash(t);
      if (h) {
        hashes[s.id] = h;
        changed = true;
      }
    }
    if (changed) await writeJsonAtomic(P.hashes, hashes);
    return findBursts(
      shots.filter((s) => hashes[s.id]),
      (id) => hashes[id],
    );
  });

  // Las capturas descartadas van a la papelera de Windows (se pueden recuperar), nunca se borran del todo.
  handle('shots:trash', async (ids) => {
    await guard.assertCanModify();
    let n = 0;
    for (const id of ids || []) {
      const it = byId.get(id);
      if (!it || it.kind !== 'shot' || isMoved(it)) continue;
      const files = [];
      if (it.file) {
        if (!/^\d{14}_\d+\.(jpe?g|png)$/i.test(path.basename(it.file))) continue;
        files.push(it.file, path.join(path.dirname(it.file), 'thumbnails', path.basename(it.file)));
      }
      if (it.original && it.original.file) {
        if (!/^\d+_\d{14}_\d+\.(avif|jxr|png|jpe?g)$/i.test(path.basename(it.original.file))) continue;
        files.push(it.original.file);
      }
      for (const f of files) if (fs.existsSync(f)) await shell.trashItem(f);
      n++;
    }
    log.info(`Papelera: ${n} capturas descartadas de ráfagas`);
    rescan('papelera');
    return n;
  });

  // --- Favoritos y álbumes ---
  handle('lib:get', () => library.data);
  handle('lib:toggleFavorite', (id) => library.toggleFavorite(id));
  handle('lib:createAlbum', (name, ids) => library.createAlbum(name, ids || []));
  handle('lib:renameAlbum', (id, name) => library.renameAlbum(id, name));
  handle('lib:deleteAlbum', (id) => library.deleteAlbum(id));
  handle('lib:addToAlbum', (id, ids) => library.addToAlbum(id, ids));
  handle('lib:removeFromAlbum', (id, ids) => library.removeFromAlbum(id, ids));
  handle('lib:setNote', (id, text) => library.setNote(id, text));
  handle('lib:addMark', (id, t, label) => library.addMark(id, t, label));
  handle('lib:removeMark', (id, markId) => library.removeMark(id, markId));

  // --- App del móvil ---
  handle('phone:get', () => phone.status());
  handle('phone:forget', (id) => phone.forget(id));

  handle('storage:get', () => storageInfo());
  handle('storage:clearCache', async () => {
    await fsp.rm(P.frames, { recursive: true, force: true });
  });

  handle('win:setFullScreen', (on) => {
    if (win) win.setFullScreen(!!on);
  });

  handle('update:get', () => updater.status);
  handle('update:check', () => updater.check());
  handle('update:install', () => updater.install());
  handle('update:open', () => shell.openExternal(updater.status.url || RELEASES_URL));

  handle('app:openLogs', () => shell.openPath(log.path));
  handle('app:openDataFolder', () => shell.openPath(P.userData));
}
