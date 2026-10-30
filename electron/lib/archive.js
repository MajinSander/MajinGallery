'use strict';
// Copia y traslado de capturas, clips y grabaciones a Google Drive (o a cualquier carpeta).
//
// - Copiar: deja todo en Steam y añade una copia verificada en la carpeta elegida.
// - Mover: igual, y después borra el original de Steam. Solo con Steam cerrado y solo
//   cuando la copia está verificada: las imágenes por SHA-256 (se relee el destino) y
//   los vídeos contando que el MP4 tiene exactamente las mismas muestras de vídeo y
//   audio que los fragmentos de Steam.
//
// El diario (qué se ha copiado y dónde) se guarda en userData y una copia en la carpeta
// de destino. Las rutas del diario son relativas a esa carpeta, así que no importa que
// Google Drive cambie de letra de unidad.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const media = require('./media');
const { runFfmpeg, safeName, stamp } = require('./video');
const { readJson, writeJsonAtomic } = require('./util');

const JOURNAL_NAME = 'majingallery-archivo.json';
const KIND_DIR = { shot: 'Capturas', clip: 'Clips', rec: 'Grabaciones' };
// Lo único que se borra al mover: archivos y carpetas con los nombres que pone Steam.
const SHOT_FILE = /^\d{14}_\d+\.(jpe?g|png)$/i;
const ORIG_FILE = /^\d+_\d{14}_\d+\.(avif|jxr|png|jpe?g)$/i;
const CLIP_DIR = /^clip_\d+_\d{8}_\d{6}$/;
const BG_DIR = /^bg_\d+_\d{8}_\d{6}$/;

/** Carpetas raíz de Google Drive para escritorio montadas en este PC ("X:\Mi unidad"). */
function detectDriveRoots() {
  const out = [];
  for (let c = 67; c <= 90; c++) {
    for (const name of ['Mi unidad', 'My Drive']) {
      const p = `${String.fromCharCode(c)}:\\${name}`;
      try {
        if (fs.statSync(p).isDirectory()) out.push(p);
      } catch { /* no existe */ }
    }
  }
  return out;
}

async function hashFile(file) {
  const h = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 1 << 20 })) h.update(chunk);
  return h.digest('hex');
}

/** Copia src a dest pasando por un .part, calcula su SHA-256 y lo comprueba releyendo el destino. */
async function copyVerified(src, dest, { signal, onBytes = () => {} } = {}) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  const h = crypto.createHash('sha256');
  let size = 0;
  const tap = new Transform({
    transform(chunk, _enc, cb) {
      h.update(chunk);
      size += chunk.length;
      onBytes(chunk.length);
      cb(null, chunk);
    },
  });
  try {
    await pipeline(fs.createReadStream(src, { highWaterMark: 1 << 20 }), tap, fs.createWriteStream(part), { signal });
    const sha256 = h.digest('hex');
    if ((await hashFile(part)) !== sha256) throw new Error(`La copia de ${path.basename(src)} no coincide con el original.`);
    await fsp.rm(dest, { force: true });
    await fsp.rename(part, dest);
    return { size, sha256 };
  } catch (e) {
    await fsp.rm(part, { force: true }).catch(() => {});
    throw e;
  }
}

const sum = (files) => files.reduce((a, f) => a + (f.size || 0), 0);

function shotBase(item) {
  const name = path.basename(item.file || item.original.file);
  const m = /(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})_(\d+)\.[^.]+$/.exec(name);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}.${m[5]}.${m[6]}_${m[7]}` : stamp(item.date);
}

class Archiver extends EventEmitter {
  /**
   * getRoot(): carpeta de destino actual o null. guard: SteamGuard. server: SegmentServer.
   * Emite 'update' (estado público de un trabajo) y 'finished' (trabajo terminado).
   */
  constructor({ log, server, guard, file, getRoot }) {
    super();
    this.log = log;
    this.server = server;
    this.guard = guard;
    this.file = file;
    this.getRoot = getRoot;
    this.entries = {};
    this.jobs = new Map();
  }

  async load() {
    const j = await readJson(this.file, null);
    this.entries = (j && j.entries) || {};
  }

  /** Los guardados van en fila: con dos copias a la vez (dos juegos) se pisaban. */
  saveJournal() {
    const next = (this.saving || Promise.resolve())
      .catch(() => {})
      .then(() => writeJsonAtomic(this.file, { version: 1, entries: this.entries }));
    this.saving = next;
    return next;
  }

  /** Copia del diario en la carpeta de Drive: si reinstalas el PC, la app recupera qué hay allí. */
  async mirror(root) {
    try {
      await writeJsonAtomic(path.join(root, JOURNAL_NAME), { version: 1, app: 'MajinGallery', entries: this.entries });
    } catch (e) {
      this.log.warn(`No se pudo guardar el diario en ${root}: ${e.message}`);
    }
  }

  /** Al elegir una carpeta que ya tiene un diario (de otro PC o de antes), se incorporan sus entradas. */
  async importFrom(root) {
    const j = await readJson(path.join(root, JOURNAL_NAME), null);
    if (!j || !j.entries) return 0;
    let added = 0;
    for (const [id, e] of Object.entries(j.entries)) {
      if (!this.entries[id]) {
        this.entries[id] = e;
        added++;
      }
    }
    if (added) await this.saveJournal();
    return added;
  }

  /** Marca los elementos del escaneo que ya tienen copia y añade los que solo están en Drive. */
  merge(items) {
    const root = this.getRoot();
    const seen = new Set();
    for (const it of items) {
      seen.add(it.id);
      const e = this.entries[it.id];
      if (e) it.archive = { state: 'copied', at: e.at, bytes: sum(e.files) };
    }
    for (const e of Object.values(this.entries)) {
      if (e.mode === 'move' && !seen.has(e.id)) items.push(this.fromEntry(e, root));
    }
    return items;
  }

  fromEntry(e, root) {
    const abs = (role) => {
      const f = e.files.find((x) => x.role === role);
      return f && root ? path.join(root, f.rel) : null;
    };
    const sizeOf = (role) => (e.files.find((x) => x.role === role) || {}).size || 0;
    const base = {
      id: e.id,
      kind: e.kind,
      appId: e.appId,
      account: e.account,
      date: e.date,
      size: sum(e.files),
      archive: { state: 'moved', at: e.movedAt || e.at, bytes: sum(e.files), offline: !root },
    };
    const snap = e.snapshot || {};
    if (e.kind === 'shot') {
      return {
        ...base,
        width: snap.width,
        height: snap.height,
        caption: snap.caption,
        file: abs('jpg'),
        original: snap.original ? { ...snap.original, file: abs('orig'), size: sizeOf('orig') } : undefined,
      };
    }
    const mp4 = abs('video');
    return {
      ...base,
      title: snap.title,
      dir: mp4 ? path.dirname(mp4) : root || '',
      videoDir: null,
      mp4,
      duration: snap.duration,
      hdr: !!snap.hdr,
      live: false,
      recordedAt: snap.recordedAt,
      stream: snap.stream,
      markers: snap.markers || [],
    };
  }

  /** Cuánto falta por hacer para estos elementos en ese modo. */
  plan(items, mode) {
    const todo = items.filter((it) => this.needsWork(it, mode));
    return { count: todo.length, bytes: todo.reduce((a, it) => a + (it.size || 0), 0), done: items.length - todo.length };
  }

  needsWork(it, mode) {
    if (it.live) return false;
    const e = this.entries[it.id];
    if (it.archive && it.archive.state === 'moved') return false;
    return mode === 'move' ? !e || e.mode !== 'move' : !e;
  }

  list() {
    return [...this.jobs.values()].map((j) => ({ ...j.pub }));
  }

  update(job, patch) {
    Object.assign(job.pub, patch);
    const now = Date.now();
    // La barra de progreso no necesita más de 4 avisos por segundo.
    if (patch.state || now - job.lastEmit > 250) {
      job.lastEmit = now;
      this.emit('update', { ...job.pub });
    }
  }

  async start(items, { mode, label, gameName }) {
    const root = this.getRoot();
    if (!root) throw new Error('Elige primero la carpeta de Google Drive en Ajustes.');
    if (!fs.existsSync(root)) throw new Error(`No se encuentra ${root}. ¿Está abierto Google Drive para escritorio?`);
    if (mode === 'move') await this.guard.assertCanModify();
    const todo = items.filter((it) => this.needsWork(it, mode));
    if (!todo.length) throw new Error('No hay nada pendiente: todo esto ya está en Drive.');
    const bytesTotal = todo.reduce((a, it) => a + (it.size || 0), 0);
    const free = await fsp.statfs(root).then((st) => st.bavail * st.bsize).catch(() => Infinity);
    if (bytesTotal * 1.02 > free) throw new Error(`No cabe: hacen falta ${Math.ceil(bytesTotal / 1e9)} GB y quedan ${Math.floor(free / 1e9)} GB.`);

    const id = crypto.randomBytes(6).toString('hex');
    const job = {
      ctrl: new AbortController(),
      lastEmit: 0,
      pub: {
        id,
        mode,
        label,
        state: 'running',
        total: todo.length,
        done: 0,
        bytesTotal,
        bytesDone: 0,
        freed: 0,
        current: null,
        errors: [],
      },
    };
    this.jobs.set(id, job);
    this.emit('update', { ...job.pub });
    this.run(job, todo, root, gameName).catch((e) => this.log.error('Archivo:', e));
    return { ...job.pub };
  }

  async run(job, todo, root, gameName) {
    const { mode } = job.pub;
    const t0 = Date.now();
    for (const it of todo) {
      if (job.ctrl.signal.aborted) break;
      const name = `${gameName(it.appId)} · ${stamp(it.date)}`;
      this.update(job, { current: name });
      const before = job.pub.bytesDone;
      try {
        let e = this.entries[it.id];
        if (!e || !(await this.intact(e, it, root))) e = await this.copyItem(it, root, gameName(it.appId), job);
        if (mode === 'move') {
          // Se comprueba en el momento de borrar, no al empezar: pudo abrirse Steam entre medias.
          await this.guard.assertCanModify();
          await this.deleteSource(it);
          e.mode = 'move';
          e.movedAt = Date.now();
          job.pub.freed += it.size || 0;
        }
        this.entries[it.id] = e;
        await this.saveJournal();
        this.update(job, { done: job.pub.done + 1, bytesDone: before + (it.size || 0) });
      } catch (err) {
        if (job.ctrl.signal.aborted) break;
        this.log.warn(`Archivo (${it.id}): ${err.message}`);
        job.pub.errors.push({ name, error: err.message });
        this.update(job, { bytesDone: before + (it.size || 0) });
        // Si Steam se abre a mitad de un traslado, se para: el resto se haría igual de mal.
        if (/Steam está abierto/.test(err.message)) break;
      }
    }
    await this.mirror(root);
    const state = job.ctrl.signal.aborted ? 'canceled' : job.pub.errors.length && !job.pub.done ? 'error' : 'done';
    this.update(job, { state, current: null });
    this.log.info(`Archivo (${mode}): ${job.pub.done}/${job.pub.total} en ${Math.round((Date.now() - t0) / 1000)} s, ${job.pub.errors.length} errores`);
    this.emit('finished', { ...job.pub });
  }

  /** ¿Sigue valiendo la copia hecha antes? (para mover algo que ya se había copiado) */
  async intact(e, it, root) {
    for (const f of e.files) {
      const abs = path.join(root, f.rel);
      const st = await fsp.stat(abs).catch(() => null);
      if (!st || st.size !== f.size) return false;
      if (f.sha256 && (await hashFile(abs)) !== f.sha256) return false;
    }
    if (it.kind === 'shot') {
      const srcs = [it.file, it.original && it.original.file].filter(Boolean);
      for (const s of srcs) {
        const f = e.files.find((x) => x.src === s);
        if (!f || (await hashFile(s)) !== f.sha256) return false;
      }
    } else if (e.src && it.stream && it.stream.last > e.src.last) {
      return false; // la grabación ha crecido desde que se copió
    }
    return true;
  }

  async copyItem(it, root, gameName, job) {
    const dir = `${safeName(gameName)} (${it.appId})\\${KIND_DIR[it.kind]}`;
    const signal = job.ctrl.signal;
    const start = job.pub.bytesDone;
    const progress = (done) => this.update(job, { bytesDone: start + Math.min(done, it.size || done) });
    const entry = {
      id: it.id,
      kind: it.kind,
      appId: it.appId,
      account: it.account,
      date: it.date,
      mode: 'copy',
      at: Date.now(),
      files: [],
    };

    if (it.kind === 'shot') {
      const base = shotBase(it);
      let done = 0;
      const onBytes = (n) => progress((done += n));
      for (const [role, src, ext] of [
        ['jpg', it.file, it.file && path.extname(it.file)],
        ['orig', it.original && it.original.file, it.original && it.original.ext],
      ]) {
        if (!src) continue;
        const rel = `${dir}\\${base}${ext.toLowerCase()}`;
        const r = await copyVerified(src, path.join(root, rel), { signal, onBytes });
        entry.files.push({ role, rel, src, ...r });
      }
      entry.snapshot = {
        width: it.width,
        height: it.height,
        caption: it.caption,
        original: it.original ? { ext: it.original.ext, format: it.original.format, hdr: it.original.hdr, primaries: it.original.primaries, transfer: it.original.transfer } : undefined,
      };
      return entry;
    }

    // Vídeo: MP4 con el vídeo y el audio de Steam tal cual (sin recodificar), verificado por muestras.
    const s = it.stream;
    const rel = `${dir}\\${stamp(it.date)}.mp4`;
    const dest = path.join(root, rel);
    const part = `${dest}.part`;
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    const streams = s.acodec ? [0, 1] : [0];
    const chunks = (s.last - s.first + 1) * streams.length;
    let served = 0;
    const srcs = await Promise.all(
      streams.map((k) => this.server.open(it.videoDir, s, k, s.first, s.last, () => progress((++served / chunks) * (it.size || 0)))),
    );
    try {
      const args = [];
      for (const src of srcs) args.push('-seekable', '0', '-i', src.url);
      args.push('-map', '0:v:0');
      if (srcs[1]) args.push('-map', '1:a:0');
      args.push('-c', 'copy', '-tag:v', 'hvc1', '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart');
      args.push('-metadata', `title=${gameName}`, '-metadata', `creation_time=${new Date(it.date).toISOString()}`, '-f', 'mp4', '-y', part);
      await runFfmpeg(args, { signal });
      const got = await media.mp4Samples(part);
      const want = { vide: srcs[0].route.samples, soun: srcs[1] ? srcs[1].route.samples : undefined };
      if (got.vide !== want.vide || (srcs[1] && got.soun !== want.soun)) {
        throw new Error(`El MP4 no coincide con la grabación (vídeo ${got.vide}/${want.vide}, audio ${got.soun}/${want.soun}).`);
      }
      await fsp.rm(dest, { force: true });
      await fsp.rename(part, dest);
      const size = (await fsp.stat(dest)).size;
      const missing = Math.max(...srcs.map((x) => x.route.missing));
      entry.files.push({ role: 'video', rel, size, samples: want, missing });
    } catch (e) {
      await fsp.rm(part, { force: true }).catch(() => {});
      throw e;
    } finally {
      for (const src of srcs) src.close();
    }

    entry.snapshot = {
      title: it.title,
      duration: it.duration,
      hdr: it.hdr,
      recordedAt: it.recordedAt,
      markers: it.markers,
      stream: { ...s, first: 0, last: 0 },
    };
    entry.src = { dir: it.dir, first: s.first, last: s.last };
    // Ficha con los datos que el MP4 no guarda (marcadores, de qué grabación sale…).
    const metaRel = rel.replace(/\.mp4$/, '.json');
    const meta = { app: 'MajinGallery', game: gameName, appId: it.appId, kind: it.kind, date: new Date(it.date).toISOString(), ...entry.snapshot, source: it.dir };
    await fsp.writeFile(path.join(root, metaRel), JSON.stringify(meta, null, 2));
    entry.files.push({ role: 'meta', rel: metaRel, size: (await fsp.stat(path.join(root, metaRel))).size });
    return entry;
  }

  /** Borra el original de Steam. Solo nombres de Steam: nunca otra cosa aunque el índice estuviera mal. */
  async deleteSource(it) {
    if (it.kind === 'shot') {
      if (it.file) {
        if (!SHOT_FILE.test(path.basename(it.file))) throw new Error(`No parece una captura de Steam: ${it.file}`);
        await fsp.rm(it.file, { force: true });
        await fsp.rm(path.join(path.dirname(it.file), 'thumbnails', path.basename(it.file)), { force: true });
      }
      if (it.original && it.original.file) {
        if (!ORIG_FILE.test(path.basename(it.original.file))) throw new Error(`No parece un original de Steam: ${it.original.file}`);
        await fsp.rm(it.original.file, { force: true });
      }
      return;
    }
    const re = it.kind === 'clip' ? CLIP_DIR : BG_DIR;
    if (!re.test(path.basename(it.dir))) throw new Error(`No parece una carpeta de Steam: ${it.dir}`);
    await fsp.rm(it.dir, { recursive: true, force: true });
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (job && job.pub.state === 'running') job.ctrl.abort();
  }

  dismiss(id) {
    const job = this.jobs.get(id);
    if (job && job.pub.state !== 'running') this.jobs.delete(id);
  }
}

module.exports = { Archiver, detectDriveRoots, JOURNAL_NAME };
