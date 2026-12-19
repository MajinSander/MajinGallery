'use strict';
// Exportación de clips y fotogramas a partir de los fragmentos DASH de Steam, con ffmpeg.
//
// ffmpeg no puede leer directamente un tramo de la carpeta de Steam (los fragmentos
// solo valen precedidos del init y son miles), así que un servidor HTTP local le
// sirve "init + fragmentos N..M" como si fuera un único MP4 fragmentado. El vídeo se
// copia tal cual (-c copy): misma calidad que la grabación, sin recodificar.
// Como cada fragmento de 3 s empieza en un fotograma clave, los cortes caen en
// múltiplos de la duración del fragmento.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { readFileRetry } = require('./util');
const media = require('./media');

function ffmpegPath() {
  // Empaquetada, la ruta apunta dentro de app.asar y el ejecutable está en app.asar.unpacked.
  return require('ffmpeg-static').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
}

const chunkName = (stream, s, n) => `chunk-stream${s}-${String(n).padStart(stream.pad, '0')}.m4s`;

/** Fragmentos [from, to] (números de chunk) que cubren el tramo [a, b] en segundos desde el inicio. */
function segmentRange(stream, a, b) {
  const max = stream.last;
  const from = Math.max(stream.first, Math.min(max, stream.first + Math.floor(a / stream.segDur)));
  const to = Math.max(from, Math.min(max, stream.first + Math.ceil(b / stream.segDur) - 1));
  return { from, to, start: (from - stream.first) * stream.segDur, end: Math.min(stream.end - stream.start, (to - stream.first + 1) * stream.segDur) };
}

class SegmentServer {
  constructor(log) {
    this.log = log;
    this.routes = new Map();
    this.server = http.createServer((req, res) => this.serve(req, res));
    this.ready = new Promise((resolve) => this.server.listen(0, '127.0.0.1', () => resolve(this.server.address().port)));
  }

  /** Publica un tramo; `onChunk(missing)` se llama por cada fragmento servido. */
  async open(videoDir, stream, s, from, to, onChunk = () => {}) {
    const port = await this.ready;
    const token = crypto.randomBytes(16).toString('hex');
    // samples: muestras servidas, para verificar después que el MP4 tiene exactamente las mismas.
    this.routes.set(token, { videoDir, stream, s, from, to, onChunk, missing: 0, samples: 0 });
    return { url: `http://127.0.0.1:${port}/${token}`, route: this.routes.get(token), close: () => this.routes.delete(token) };
  }

  async serve(req, res) {
    const r = this.routes.get(req.url.slice(1));
    if (!r || req.method !== 'GET') {
      res.writeHead(404).end();
      return;
    }
    let aborted = false;
    res.on('close', () => (aborted = true));
    const write = (buf) => (res.write(buf) ? null : new Promise((ok) => res.once('drain', ok)));
    try {
      res.writeHead(200, { 'content-type': 'video/mp4' });
      await write(await readFileRetry(path.join(r.videoDir, `init-stream${r.s}.m4s`)));
      for (let n = r.from; n <= r.to && !aborted; n++) {
        let buf = null;
        try {
          buf = await readFileRetry(path.join(r.videoDir, chunkName(r.stream, r.s, n)));
        } catch (e) {
          // Steam puede haber descartado ya ese trozo de su búfer: se salta.
          if (e.code !== 'ENOENT') throw e;
          r.missing++;
        }
        if (buf) {
          r.samples += media.countSamples(buf);
          await write(buf);
        }
        r.onChunk(r.missing);
      }
      res.end();
    } catch (e) {
      this.log.warn(`Servidor de fragmentos: ${e.message}`);
      res.destroy();
    }
  }
}

function runFfmpeg(args, { signal, onStderr } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', '-loglevel', 'error', ...args], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => {
      const text = String(d);
      // Las líneas de -progress (clave=valor) no son errores: no se guardan para el mensaje.
      err = (err + text.split('\n').filter((l) => !/^\w+=/.test(l)).join('\n')).slice(-4000);
      if (onStderr) onStderr(text);
    });
    const onAbort = () => p.kill();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    p.on('error', reject);
    p.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (signal && signal.aborted) reject(Object.assign(new Error('Cancelado'), { canceled: true }));
      else if (code === 0) resolve();
      else reject(new Error(err.trim().split('\n').pop() || `ffmpeg terminó con código ${code}`));
    });
  });
}

// Fotograma SDR para miniaturas. Si el vídeo es HDR (PQ/BT.2020) se adapta con un
// tone-mapping; si no, solo se escala.
const TONEMAP = 'zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,';

// Codificadores HEVC de más rápido a más lento; se usa el primero que funcione en este PC.
const ENCODERS = [
  { name: 'hevc_nvenc', args: (hdr) => ['-c:v', 'hevc_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-cq', '18', '-b:v', '0', ...(hdr ? ['-profile:v', 'main10'] : [])] },
  { name: 'hevc_amf', args: () => ['-c:v', 'hevc_amf', '-quality', 'quality', '-rc', 'cqp', '-qp_i', '18', '-qp_p', '20'] },
  { name: 'hevc_qsv', args: () => ['-c:v', 'hevc_qsv', '-preset', 'slower', '-global_quality', '20'] },
  { name: 'libx265', args: () => ['-c:v', 'libx265', '-preset', 'medium', '-crf', '18'] },
];
let encoderProbe = null;

function videoEncoder() {
  if (!encoderProbe) {
    encoderProbe = (async () => {
      for (const e of ENCODERS) {
        try {
          await runFfmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.2', '-c:v', e.name, '-f', 'null', '-']);
          return e;
        } catch { /* no disponible en este PC */ }
      }
      return ENCODERS[ENCODERS.length - 1];
    })();
  }
  return encoderProbe;
}

// --- Capturas HDR → SDR ------------------------------------------------------------
//
// Blanco de referencia de BT.2408: 203 nits del HDR = blanco del SDR. Así los tonos
// medios quedan igual que en un juego en SDR y solo se comprimen las luces altas.
const REF_WHITE = 203;
const TRC_IN = { PQ: 'smpte2084', HLG: 'arib-std-b67' };
const PRIM_IN = { 'BT.2020': 'bt2020', 'BT.709': 'bt709', 'Display P3': 'smpte432' };

/** Parámetros de entrada de zscale según lo leído de la cabecera (por si ffmpeg no los ve). */
function zscaleIn(info = {}) {
  const t = TRC_IN[info.transfer];
  const p = PRIM_IN[info.primaries];
  return `${t ? `tin=${t}:` : ''}${p ? `pin=${p}:` : ''}`;
}

/** Linealiza a BT.709 en coma flotante, con 1.0 = blanco de referencia. */
const linear709 = (info) => `zscale=${zscaleIn(info)}t=linear:npl=${REF_WHITE}:p=bt709,format=gbrpf32le`;

/**
 * Pico real de brillo de la imagen, en nits: percentil 99,9 del máximo RGB sobre una
 * copia reducida (los brillos de unos pocos píxeles no cuentan). Con monitores de
 * 1000 nits o más, el pico de cada captura varía mucho y suponer uno fijo recorta
 * las luces (lo que pasaba antes por encima de ~1000 nits) o las deja apagadas.
 */
function measurePeak(src, info) {
  return new Promise((resolve, reject) => {
    const W = 640;
    const vf = `${linear709(info)},zscale=w=${W}:h=-2,format=gbrpf32le`;
    const p = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', src, '-frames:v', '1', '-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'gbrpf32le', 'pipe:1'], { windowsHide: true });
    const chunks = [];
    let err = '';
    p.stdout.on('data', (d) => chunks.push(d));
    p.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    p.on('error', reject);
    p.on('close', (code) => {
      const buf = Buffer.concat(chunks);
      if (code !== 0 || buf.length < 12) return reject(new Error(err.trim() || `ffmpeg terminó con código ${code}`));
      const f = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4));
      const n = Math.floor(f.length / 3); // tres planos: G, B, R
      const max = new Float32Array(n);
      for (let i = 0; i < n; i++) max[i] = Math.max(f[i], f[n + i], f[2 * n + i]);
      max.sort();
      const v = max[Math.min(n - 1, Math.floor(n * 0.999))];
      resolve(Number.isFinite(v) ? v * REF_WHITE : 0);
    });
  });
}

/** Pico con el que adaptar: el medido; si falla, el de los metadatos; si no hay, 1000 nits. */
async function hdrPeak(src, info = {}) {
  let peak = 0;
  try {
    peak = await measurePeak(src, info);
  } catch { /* ffmpeg no ha podido: tiramos de metadatos */ }
  if (!peak) peak = info.maxCll || info.masteringMax || 1000;
  // Por debajo de ~1,2× el blanco no hay luces que comprimir; por encima de 10000, PQ no llega.
  return Math.min(10000, Math.max(REF_WHITE * 1.2, peak));
}

/**
 * Captura HDR (AVIF/PNG en PQ o HLG) → JPG SDR fiel al original.
 *
 * - Tonos medios intactos: 203 nits (blanco de referencia) = blanco del SDR.
 * - Luces altas comprimidas con Möbius hasta el pico real de esa captura: no se recortan
 *   ni se aplanan como con Hable.
 * - Sin desaturar: el color de neones, fuego, cielos… se mantiene (escala por máximo RGB,
 *   así no cambia el tono).
 * - Salida en sRGB (lo que suponen los visores para un JPG), 4:4:4 y calidad alta.
 */
async function hdrToSdr(src, out, info = {}, { width } = {}) {
  const peak = await hdrPeak(src, info);
  const scale = width ? `,zscale=w=${width}:h=-2:f=spline36` : '';
  const vf =
    `${linear709(info)}${scale},format=gbrpf32le,` +
    `tonemap=mobius:peak=${(peak / REF_WHITE).toFixed(3)}:desat=0,` +
    'zscale=t=iec61966-2-1:m=bt709:r=pc,format=yuvj444p';
  await runFfmpeg(['-i', src, '-frames:v', '1', '-vf', vf, '-q:v', width ? '3' : '1', '-y', out]);
  return { file: out, peak: Math.round(peak) };
}

/** Número de 0 a 1 estable para cada id: la "portada al azar" no cambia en cada arranque. */
const seeded = (id) => crypto.createHash('sha1').update(id).digest().readUInt32BE(0) / 0x100000000;

/** Instante (s) del que sacar la miniatura: un marcador del jugador si hay, si no uno al azar. */
function framePick(item) {
  const dur = item.stream.end - item.stream.start;
  const r = seeded(item.id);
  if (item.markers && item.markers.length) return item.markers[Math.floor(r * item.markers.length)].t;
  return dur * (0.15 + r * 0.7);
}

/** Fotograma del instante t (s) de un MP4 normal (vídeos que ya están en Drive). */
async function frameFromMp4(item, t, out, width) {
  const vf = `${item.hdr ? TONEMAP : ''}scale=${width}:-2`;
  await runFfmpeg(['-ss', String(Math.max(0, t)), '-i', item.mp4, '-frames:v', '1', '-vf', vf, '-q:v', '3', '-y', out]);
  return out;
}

/** Primer fotograma del fragmento que contiene el instante t (s). Para la vista previa de la barra. */
async function frameAt(server, item, t, out, width) {
  if (item.mp4) return frameFromMp4(item, t, out, width);
  const s = item.stream;
  const { from } = segmentRange(s, t, t);
  if (!fs.existsSync(path.join(item.videoDir, chunkName(s, 0, from)))) return null;
  const src = await server.open(item.videoDir, s, 0, from, from);
  try {
    const vf = `${item.hdr ? TONEMAP : ''}scale=${width}:-2`;
    await runFfmpeg(['-seekable', '0', '-i', src.url, '-frames:v', '1', '-vf', vf, '-q:v', '4', '-y', out]);
    return out;
  } finally {
    src.close();
  }
}

async function extractFrame(server, item, out, width) {
  if (item.mp4) return frameFromMp4(item, framePick(item), out, width);
  const s = item.stream;
  // Si el fragmento elegido ya no existe, se prueba en otros puntos de la grabación.
  const tries = [framePick(item), (s.end - s.start) * 0.5, (s.end - s.start) * 0.9];
  for (const t of tries) {
    const { from } = segmentRange(s, t, t);
    if (!fs.existsSync(path.join(item.videoDir, chunkName(s, 0, from)))) continue;
    const src = await server.open(item.videoDir, s, 0, from, from);
    try {
      const vf = `${item.hdr ? TONEMAP : ''}scale=${width}:-2`;
      await runFfmpeg(['-seekable', '0', '-i', src.url, '-frames:v', '1', '-vf', vf, '-q:v', '3', '-y', out]);
      return out;
    } finally {
      src.close();
    }
  }
  return null;
}

const safeName = (s) => s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Clip';
const pad2 = (n) => String(n).padStart(2, '0');
const stamp = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}.${pad2(d.getMinutes())}.${pad2(d.getSeconds())}`;
};

/**
 * Cola de exportaciones. Emite 'update' con el estado público de un trabajo cada vez
 * que cambia: { id, itemId, name, file, state: running|done|error|canceled, progress,
 * size, duration, missing, error }.
 */
class Exporter extends EventEmitter {
  constructor({ server, log, outDir }) {
    super();
    this.server = server;
    this.log = log;
    this.outDir = outDir;
    this.jobs = new Map();
  }

  list() {
    return [...this.jobs.values()].map((j) => j.pub);
  }

  get(id) {
    return this.jobs.get(id);
  }

  update(job, patch) {
    Object.assign(job.pub, patch);
    this.emit('update', { ...job.pub });
  }

  async uniqueFile(base) {
    await fsp.mkdir(this.outDir, { recursive: true });
    for (let i = 1; ; i++) {
      const f = path.join(this.outDir, `${base}${i > 1 ? ` (${i})` : ''}.mp4`);
      if (!fs.existsSync(f) && !fs.existsSync(`${f}.part`)) return f;
    }
  }

  async start(item, gameName, a, b, opts = {}) {
    if (opts.exact) return this.startExact(item, gameName, a, b);
    if (item.mp4) return this.startFromMp4(item, gameName, a, b);
    const s = item.stream;
    const range = segmentRange(s, a, b);
    const streams = s.acodec ? [0, 1] : [0];

    // Tamaño aproximado, para comprobar que cabe antes de empezar.
    let bytes = 0;
    for (let n = range.from; n <= range.to; n++) {
      for (const k of streams) {
        try {
          bytes += (await fsp.stat(path.join(item.videoDir, chunkName(s, k, n)))).size;
        } catch { /* ya no existe */ }
      }
    }
    await fsp.mkdir(this.outDir, { recursive: true });
    const free = await fsp.statfs(this.outDir).then((st) => st.bavail * st.bsize).catch(() => Infinity);
    if (bytes * 1.05 > free) throw new Error(`No hay espacio en ${path.parse(this.outDir).root}: hacen falta unos ${Math.ceil(bytes / 1e6)} MB.`);

    // Fecha real del momento exportado (la de la grabación/clip más el desfase del tramo).
    const file = await this.uniqueFile(`${safeName(gameName)} ${stamp(item.date + range.start * 1000)}`);
    const part = `${file}.part`;
    const id = crypto.randomBytes(6).toString('hex');
    const ctrl = new AbortController();
    const job = {
      ctrl,
      pub: {
        id,
        itemId: item.id,
        name: path.basename(file),
        file,
        state: 'running',
        progress: 0,
        size: bytes,
        duration: range.end - range.start,
        missing: 0,
        error: null,
      },
    };
    this.jobs.set(id, job);
    this.emit('update', { ...job.pub });

    const total = (range.to - range.from + 1) * streams.length;
    let served = 0;
    let lastEmit = 0;
    const onChunk = () => {
      served++;
      const now = Date.now();
      if (now - lastEmit > 250) {
        lastEmit = now;
        this.update(job, { progress: Math.min(0.97, served / total) });
      }
    };
    const srcs = await Promise.all(streams.map((k) => this.server.open(item.videoDir, s, k, range.from, range.to, onChunk)));

    (async () => {
      const t0 = Date.now();
      try {
        const args = [];
        for (const src of srcs) args.push('-seekable', '0', '-i', src.url);
        args.push('-map', '0:v:0');
        if (srcs[1]) args.push('-map', '1:a:0');
        args.push(
          '-c', 'copy',
          // hvc1 en vez de hev1: así también lo reconocen QuickTime/iOS y algunos reproductores web.
          '-tag:v', 'hvc1',
          '-avoid_negative_ts', 'make_zero',
          '-movflags', '+faststart',
          '-metadata', `title=${gameName}`,
          '-metadata', `creation_time=${new Date(item.date + range.start * 1000).toISOString()}`,
          '-f', 'mp4', '-y', part,
        );
        await runFfmpeg(args, { signal: ctrl.signal });
        await fsp.rename(part, file);
        const size = (await fsp.stat(file)).size;
        const missing = Math.max(...srcs.map((x) => x.route.missing));
        this.update(job, { state: 'done', progress: 1, size, missing });
        this.log.info(`Exportado ${file} (${Math.round(size / 1e6)} MB, ${job.pub.duration}s) en ${Date.now() - t0} ms`);
      } catch (e) {
        await fsp.rm(part, { force: true }).catch(() => {});
        if (e.canceled) this.update(job, { state: 'canceled' });
        else {
          this.log.warn(`Exportación fallida (${item.id}): ${e.message}`);
          this.update(job, { state: 'error', error: e.message });
        }
      } finally {
        for (const src of srcs) src.close();
      }
    })();

    return { ...job.pub };
  }

  /**
   * Corte exacto al fotograma: hay que recodificar (los cortes sin recodificar solo
   * pueden caer en fotogramas clave, cada 3 s). Se usa la gráfica (NVENC/AMF/QSV) a
   * calidad muy alta; si no hay, x265.
   */
  async startExact(item, gameName, a, b) {
    const [from, to] = a <= b ? [a, b] : [b, a];
    const dur = Math.max(1 / 60, to - from);
    const enc = await videoEncoder();
    const file = await this.uniqueFile(`${safeName(gameName)} ${stamp(item.date + from * 1000)}`);
    const part = `${file}.part`;
    const id = crypto.randomBytes(6).toString('hex');
    const ctrl = new AbortController();
    const job = {
      ctrl,
      pub: { id, itemId: item.id, name: path.basename(file), file, state: 'running', progress: 0, size: 0, duration: dur, missing: 0, error: null, exact: true },
    };
    this.jobs.set(id, job);
    this.emit('update', { ...job.pub });

    let srcs = [];
    const args = [];
    if (item.mp4) {
      // Buscar antes de -i con recodificación es exacto: ffmpeg decodifica desde el clave anterior y descarta.
      args.push('-ss', String(from), '-i', item.mp4, '-t', String(dur), '-map', '0:v:0', '-map', '0:a:0?');
    } else {
      const s = item.stream;
      const range = segmentRange(s, from, to);
      const streams = s.acodec ? [0, 1] : [0];
      srcs = await Promise.all(streams.map((k) => this.server.open(item.videoDir, s, k, range.from, range.to)));
      for (const src of srcs) args.push('-seekable', '0', '-i', src.url);
      // El archivo servido empieza en range.start: -ss de salida, relativo a eso, cae en el fotograma exacto.
      args.push('-ss', String(from - range.start), '-t', String(dur), '-map', '0:v:0');
      if (srcs[1]) args.push('-map', '1:a:0');
    }
    const color = item.hdr
      ? ['-pix_fmt', 'p010le', '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc']
      : ['-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'];
    args.push(...enc.args(item.hdr), ...color, '-tag:v', 'hvc1', '-c:a', 'aac', '-b:a', '192k');
    args.push('-movflags', '+faststart', '-metadata', `title=${gameName}`, '-progress', 'pipe:2', '-f', 'mp4', '-y', part);

    (async () => {
      const t0 = Date.now();
      try {
        await runFfmpeg(args, {
          signal: ctrl.signal,
          onStderr: (text) => {
            const m = /out_time_us=(\d+)/.exec(text);
            if (m) this.update(job, { progress: Math.min(0.99, +m[1] / 1e6 / dur) });
          },
        });
        await fsp.rename(part, file);
        this.update(job, { state: 'done', progress: 1, size: (await fsp.stat(file)).size });
        this.log.info(`Exportado exacto (${enc.name}) ${file} (${dur.toFixed(2)} s) en ${Date.now() - t0} ms`);
      } catch (e) {
        await fsp.rm(part, { force: true }).catch(() => {});
        if (!e.canceled) this.log.warn(`Exportación exacta fallida (${item.id}): ${e.message}`);
        this.update(job, e.canceled ? { state: 'canceled' } : { state: 'error', error: e.message });
      } finally {
        for (const src of srcs) src.close();
      }
    })();
    return { ...job.pub };
  }

  /** Tramo de un vídeo que ya está en Drive como MP4: corte por fotograma clave, sin recodificar. */
  async startFromMp4(item, gameName, a, b) {
    const [from, to] = a <= b ? [a, b] : [b, a];
    const total = (await fsp.stat(item.mp4)).size;
    const dur = Math.max(1, item.duration || to);
    const bytes = Math.round((total * (to - from)) / dur);
    const file = await this.uniqueFile(`${safeName(gameName)} ${stamp(item.date + from * 1000)}`);
    const part = `${file}.part`;
    const id = crypto.randomBytes(6).toString('hex');
    const ctrl = new AbortController();
    const job = {
      ctrl,
      pub: { id, itemId: item.id, name: path.basename(file), file, state: 'running', progress: 0, size: bytes, duration: to - from, missing: 0, error: null },
    };
    this.jobs.set(id, job);
    this.emit('update', { ...job.pub });
    (async () => {
      try {
        await runFfmpeg(
          ['-ss', String(from), '-to', String(to), '-i', item.mp4, '-map', '0', '-c', 'copy', '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', '-f', 'mp4', '-y', part],
          { signal: ctrl.signal },
        );
        await fsp.rename(part, file);
        this.update(job, { state: 'done', progress: 1, size: (await fsp.stat(file)).size });
      } catch (e) {
        await fsp.rm(part, { force: true }).catch(() => {});
        this.update(job, e.canceled ? { state: 'canceled' } : { state: 'error', error: e.message });
      }
    })();
    return { ...job.pub };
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

module.exports = { SegmentServer, Exporter, extractFrame, frameAt, hdrToSdr, hdrPeak, videoEncoder, segmentRange, chunkName, runFfmpeg, safeName, stamp, ffmpegPath };
