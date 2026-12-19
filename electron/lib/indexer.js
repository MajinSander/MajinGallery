'use strict';
// Recorre las carpetas de Steam y construye el índice de capturas, clips y
// grabaciones. Solo lee: Node abre los archivos en modo compartido, así que Steam
// puede seguir escribiendo (o borrando su búfer de grabación) mientras escaneamos.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { parseVdf, ci } = require('./vdf');
const media = require('./media');
const { mapLimit, readFileRetry, readHead, sleep } = require('./util');

const SHOT_RE = /^(\d{8})(\d{6})_(\d+)\.(jpe?g|png)$/i;
const ORIG_RE = /^(\d+)_(\d{8})(\d{6})_(\d+)\.(avif|jxr|png|jpe?g)$/i;
const CLIP_RE = /^clip_(\d+)_(\d{8})_(\d{6})$/;
const BG_RE = /^bg_(\d+)_(\d{8})_(\d{6})$/;
const TL_RE = /^timeline_(\d+)(\d{8})_(\d{6})\.json$/;
const CHUNK_RE = /^chunk-stream(\d+)-(\d+)\.m4s$/;
// Si el último fragmento se escribió hace menos de esto, Steam sigue grabando.
const LIVE_MS = 20000;
// Preferencia cuando hay varios originales de la misma captura.
const ORIG_RANK = { '.avif': 0, '.jxr': 1, '.png': 2, '.jpg': 3, '.jpeg': 3 };

const idOf = (s) => crypto.createHash('sha1').update(s.toLowerCase()).digest('hex').slice(0, 16);

// Las capturas llevan la hora local en el nombre; clips, grabaciones y timelines, la UTC.
function stampToMs(d, t, utc = false) {
  const parts = [+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +t.slice(0, 2), +t.slice(2, 4), +t.slice(4, 6)];
  return utc ? Date.UTC(...parts) : new Date(...parts).getTime();
}

async function listDir(dir) {
  try {
    return await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function statSafe(p) {
  try {
    return await fsp.stat(p);
  } catch {
    return null;
  }
}

/** Caché entre escaneos: lo que se usa en este escaneo pasa a `next` y lo demás se descarta. */
class ScanCache {
  constructor(prev = {}) {
    this.prev = { hdr: prev.hdr || {}, sizes: prev.sizes || {} };
    this.next = { hdr: {}, sizes: {} };
  }
  get(kind, key) {
    const v = this.prev[kind][key];
    if (v !== undefined) this.next[kind][key] = v;
    return v;
  }
  set(kind, key, v) {
    this.next[kind][key] = v;
  }
}

// --- Capturas ---------------------------------------------------------------------

/**
 * screenshots.vdf: Map "appid/screenshots/x.jpg" -> metadatos. Si Steam lo está
 * reescribiendo justo ahora y sale vacío o ilegible, reintenta; si sigue igual,
 * seguimos sin metadatos (la fecha sale del nombre del archivo).
 */
async function readScreenshotMeta(file, log) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let text;
    try {
      text = await readFileRetry(file, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return new Map();
      await sleep(300);
      continue;
    }
    const root = ci(parseVdf(text), 'screenshots');
    if (!root && text.trim()) {
      await sleep(300);
      continue;
    }
    const map = new Map();
    for (const shots of Object.values(root || {})) {
      if (!shots || typeof shots !== 'object') continue;
      for (const s of Object.values(shots)) {
        if (s && typeof s === 'object' && s.filename) map.set(s.filename.replace(/\\/g, '/').toLowerCase(), s);
      }
    }
    return map;
  }
  log.warn(`No se pudo leer ${file}; se usan solo los nombres de archivo.`);
  return new Map();
}

/** Originales sin comprimir (AVIF/PNG HDR…): Map "appid_fecha_n" -> { file, ext, size, ...color }. */
async function indexOriginals(dirs, cache) {
  const found = new Map();
  for (const dir of dirs) {
    for (const e of await listDir(dir)) {
      const m = e.isFile() && ORIG_RE.exec(e.name);
      if (!m) continue;
      const key = `${m[1]}_${m[2]}${m[3]}_${m[4]}`;
      const ext = path.extname(e.name).toLowerCase();
      const prev = found.get(key);
      if (prev && ORIG_RANK[prev.ext] <= ORIG_RANK[ext]) continue;
      found.set(key, { file: path.join(dir, e.name), ext, appId: m[1], date: stampToMs(m[2], m[3]), dir });
    }
  }
  await mapLimit([...found.values()], 16, async (o) => {
    const st = await statSafe(o.file);
    if (!st) return;
    o.size = st.size;
    // "v2": desde 0.3.1 también se leen bits y brillo (MaxCLL, masterización).
    const key = `v2|${o.file}|${st.size}|${Math.round(st.mtimeMs)}`;
    let info = cache.get('hdr', key);
    if (!info) {
      info = media.imageInfo(await readHead(o.file), o.ext);
      cache.set('hdr', key, info);
    }
    Object.assign(o, info);
  });
  return found;
}

async function scanShots(acc, originals, log) {
  const items = [];
  const meta = await readScreenshotMeta(acc.screenshotsVdf, log);
  for (const app of await listDir(acc.screenshotsDir)) {
    if (!app.isDirectory()) continue;
    const appId = app.name;
    const dir = path.join(acc.screenshotsDir, appId, 'screenshots');
    const files = (await listDir(dir)).filter((e) => e.isFile() && SHOT_RE.test(e.name));
    await mapLimit(files, 32, async (e) => {
      const file = path.join(dir, e.name);
      const st = await statSafe(file);
      if (!st) return; // Steam la ha borrado mientras escaneábamos
      const m = SHOT_RE.exec(e.name);
      const md = meta.get(`${appId}/screenshots/${e.name}`.toLowerCase()) || {};
      const key = `${appId}_${m[1]}${m[2]}_${m[3]}`;
      const orig = originals.get(key);
      if (orig) originals.delete(key);
      items.push({
        id: idOf(file),
        kind: 'shot',
        appId,
        account: acc.id,
        date: +md.creation ? +md.creation * 1000 : stampToMs(m[1], m[2]),
        width: +md.width || undefined,
        height: +md.height || undefined,
        caption: md.caption || undefined,
        size: st.size + (orig && orig.size ? orig.size : 0),
        file,
        original: orig ? publicOriginal(orig) : undefined,
      });
    });
  }
  return items;
}

const publicOriginal = (o) => ({
  file: o.file,
  ext: o.ext,
  size: o.size || 0,
  format: o.format,
  hdr: !!o.hdr,
  primaries: o.primaries,
  transfer: o.transfer,
  bitDepth: o.bitDepth,
  maxCll: o.maxCll,
  maxFall: o.maxFall,
  masteringMax: o.masteringMax,
  viewable: o.viewable !== false,
});

// Originales cuya JPG de Steam ya no existe: siguen siendo capturas.
function orphanShots(originals, accountForDir) {
  return [...originals.values()]
    .filter((o) => o.size)
    .map((o) => ({
      id: idOf(o.file),
      kind: 'shot',
      appId: o.appId,
      account: accountForDir(o.dir),
      date: o.date,
      size: o.size,
      file: null,
      original: publicOriginal(o),
    }));
}

// --- Vídeo (clips y grabaciones en segundo plano) --------------------------------------

/**
 * Describe una carpeta DASH de Steam (session.mpd + init-streamN.m4s + chunk-streamN-XXXXX.m4s).
 * Los tiempos de los fragmentos son absolutos dentro de la grabación, así que el
 * reproductor resta `start` para que el vídeo empiece en 0.
 */
async function readStream(dir, cache) {
  const entries = await listDir(dir);
  let first = Infinity;
  let last = -1;
  let pad = 5;
  let count = 0;
  const names = new Set();
  for (const e of entries) {
    names.add(e.name);
    const m = CHUNK_RE.exec(e.name);
    if (!m || m[1] !== '0') continue;
    const n = +m[2];
    count++;
    pad = m[2].length;
    if (n < first) first = n;
    if (n > last) last = n;
  }
  if (!count || !names.has('init-stream0.m4s')) return null;

  const chunk = (s, n) => path.join(dir, `chunk-stream${s}-${String(n).padStart(pad, '0')}.m4s`);
  const mpdText = await readFileRetry(path.join(dir, 'session.mpd'), 'utf8').catch(() => null);
  const mpd = mpdText ? media.parseMpd(mpdText) : null;
  const segDur = (mpd && mpd.segDur) || 3;
  const lastSt = await statSafe(chunk(0, last));
  const live = !!lastSt && Date.now() - lastSt.mtimeMs < LIVE_MS;

  const init = await readHead(path.join(dir, 'init-stream0.m4s'), 8192);
  const timescale = media.readTimescale(init);
  const hevc = media.readHevcConfig(init);
  const start = media.readTfdt(await readHead(chunk(0, first), 16384), timescale) ?? (first - 1) * segDur;
  const lastStart = media.readTfdt(await readHead(chunk(0, last), 16384), timescale) ?? start + (count - 1) * segDur;
  let end = lastStart + segDur;
  // Con la grabación cerrada, el mpd dice dónde acaba exactamente el último fragmento.
  if (mpd && mpd.duration && !live) {
    const mpdEnd = mpd.periodStart + mpd.duration;
    if (mpdEnd > lastStart && mpdEnd < end) end = mpdEnd;
  }

  const sizeKey = `${dir}|${count}|${last}`;
  let size = live ? undefined : cache.get('sizes', sizeKey);
  if (size === undefined) {
    const sizes = await mapLimit(entries.filter((e) => e.isFile()), 64, async (e) => {
      const st = await statSafe(path.join(dir, e.name));
      return st ? st.size : 0;
    });
    size = sizes.reduce((a, b) => a + b, 0);
    if (!live) cache.set('sizes', sizeKey, size);
  }

  return {
    stream: {
      first,
      last,
      pad,
      segDur,
      start,
      end,
      vcodec: (mpd && mpd.vcodec) || 'hev1.2.4.L123.B0',
      acodec: names.has('init-stream1.m4s') ? (mpd && mpd.acodec) || 'mp4a.40.2' : null,
      width: mpd && mpd.width,
      height: mpd && mpd.height,
      bitDepth: hevc ? hevc.bitDepth : null,
    },
    periodStart: mpd ? mpd.periodStart : start,
    size,
    live,
  };
}

// Steam solo graba a 10 bits cuando el juego va en HDR. El códec del mpd no sirve
// (siempre dice Main 10); si no se pudo leer el init, se asume SDR.
const isHdrStream = (s) => (s.bitDepth || 8) > 8;

async function readTimelines(dir) {
  const out = [];
  for (const e of await listDir(dir)) {
    const m = e.isFile() && TL_RE.exec(e.name);
    if (!m) continue;
    let json = null;
    try {
      json = JSON.parse(await readFileRetry(path.join(dir, e.name), 'utf8'));
    } catch { /* timeline a medio escribir */ }
    const start = json && +json.daterecorded ? +json.daterecorded * 1000 : stampToMs(m[2], m[3], true);
    out.push({ appId: m[1], start, entries: media.timelineEntries(json) });
  }
  return out;
}

const toMarkers = (entries, toRel, duration) =>
  entries
    .map((e) => ({ t: toRel(e.ms), type: e.type }))
    .filter((m) => m.t >= 0 && m.t <= duration)
    .sort((a, b) => a.t - b.t);

async function scanClips(recDir, account, cache) {
  const items = [];
  const clipsDir = path.join(recDir, 'clips');
  for (const e of await listDir(clipsDir)) {
    const m = e.isDirectory() && CLIP_RE.exec(e.name);
    if (!m) continue;
    const dir = path.join(clipsDir, e.name);
    const sub = (await listDir(path.join(dir, 'video'))).find((d) => d.isDirectory());
    if (!sub) continue; // Steam todavía lo está creando
    const videoDir = path.join(dir, 'video', sub.name);
    const info = await readStream(videoDir, cache);
    if (!info) continue;
    const pb = media.parseClipPb(await readFileRetry(path.join(dir, 'clip.pb')).catch(() => null));
    const thumb = path.join(dir, 'thumbnail.jpg');
    const extras = await Promise.all([statSafe(thumb), statSafe(path.join(dir, 'clip.pb'))]);
    const duration = info.stream.end - info.stream.start;
    // La timeline del clip va en ms desde el inicio de la sesión de juego; pb.startMs es
    // donde empieza el clip en esa escala, y el vídeo arranca un poco antes (en el keyframe).
    const preroll = info.periodStart - info.stream.start;
    const markers = [];
    if (pb.startMs != null) {
      for (const tl of await readTimelines(path.join(dir, 'timelines'))) {
        markers.push(...toMarkers(tl.entries, (ms) => (ms - pb.startMs) / 1000 + preroll, duration));
      }
    }
    items.push({
      id: idOf(dir),
      kind: 'clip',
      appId: m[1],
      account,
      date: pb.createdAt ? pb.createdAt * 1000 : stampToMs(m[2], m[3], true),
      title: pb.title ? pb.title.replace(/\s+-\s+\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}:\d{2}$/, '') : undefined,
      dir,
      videoDir,
      thumb: extras[0] ? thumb : undefined,
      size: info.size + extras.reduce((a, s) => a + (s ? s.size : 0), 0),
      duration,
      hdr: isHdrStream(info.stream),
      live: info.live,
      stream: info.stream,
      markers,
    });
  }
  return items;
}

async function scanRecordings(recDir, account, cache) {
  const items = [];
  const timelines = await readTimelines(path.join(recDir, 'timelines'));
  for (const e of await listDir(path.join(recDir, 'video'))) {
    const m = e.isDirectory() && BG_RE.exec(e.name);
    if (!m) continue;
    const dir = path.join(recDir, 'video', e.name);
    const info = await readStream(dir, cache);
    if (!info) continue;
    const recordedAt = stampToMs(m[2], m[3], true);
    const duration = info.stream.end - info.stream.start;
    // La sesión de juego (timeline) empieza unos segundos antes que la grabación.
    const tl = timelines
      .filter((t) => t.appId === m[1] && t.start <= recordedAt + 60000)
      .sort((a, b) => b.start - a.start)[0];
    const offset = tl ? (recordedAt - tl.start) / 1000 : 0;
    items.push({
      id: idOf(dir),
      kind: 'rec',
      appId: m[1],
      account,
      // Steam va borrando el principio del búfer: la fecha es la del primer fragmento que queda.
      date: recordedAt + Math.round(info.stream.start * 1000),
      recordedAt,
      dir,
      videoDir: dir,
      size: info.size,
      duration,
      hdr: isHdrStream(info.stream),
      live: info.live,
      stream: info.stream,
      markers: tl ? toMarkers(tl.entries, (ms) => ms / 1000 - offset - info.stream.start, duration) : [],
    });
  }
  return items;
}

/**
 * Escaneo completo. `accounts` sale de steam.listAccounts. Devuelve
 * { items, cache } con la caché lista para guardarse.
 */
async function scanAll(accounts, prevCache, log) {
  const cache = new ScanCache(prevCache);
  const uncompressed = [...new Set(accounts.map((a) => a.uncompressedDir).filter(Boolean))];
  const originals = await indexOriginals(uncompressed, cache);
  const items = [];

  for (const acc of accounts) items.push(...(await scanShots(acc, originals, log)));
  const accountForDir = (dir) => {
    const a = accounts.find((x) => x.uncompressedDir && path.normalize(x.uncompressedDir).toLowerCase() === path.normalize(dir).toLowerCase());
    return a ? a.id : accounts[0] && accounts[0].id;
  };
  items.push(...orphanShots(originals, accountForDir));

  // Varias cuentas pueden compartir carpeta de grabación: se escanea una sola vez.
  const recDirs = new Map();
  for (const acc of accounts) {
    for (const d of acc.recordingDirs) if (!recDirs.has(d.toLowerCase())) recDirs.set(d.toLowerCase(), { dir: d, account: acc.id });
  }
  for (const { dir, account } of recDirs.values()) {
    items.push(...(await scanClips(dir, account, cache)));
    items.push(...(await scanRecordings(dir, account, cache)));
  }

  items.sort((a, b) => b.date - a.date);
  return { items, cache: cache.next };
}

module.exports = { scanAll };
