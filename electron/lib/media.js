'use strict';
// Lectura de los formatos multimedia de Steam: HDR de las capturas originales,
// manifiestos DASH (session.mpd), cabeceras MP4 fragmentadas, clip.pb y timelines.

// --- HDR de las capturas ---------------------------------------------------------

const PRIMARIES = { 1: 'BT.709', 9: 'BT.2020', 12: 'Display P3' };
const TRANSFER = { 1: 'SDR', 13: 'sRGB', 16: 'PQ', 18: 'HLG' };

function colorInfo(primaries, transfer) {
  return {
    hdr: transfer === 16 || transfer === 18,
    primaries: PRIMARIES[primaries] || `#${primaries}`,
    transfer: TRANSFER[transfer] || `#${transfer}`,
  };
}

/** Formato y color de una captura original a partir de su cabecera. */
function imageInfo(head, ext) {
  ext = ext.toLowerCase();
  if (ext === '.jxr') return { format: 'JXR', hdr: true, primaries: 'scRGB', transfer: 'Lineal' };
  if (!head) return { format: ext.slice(1).toUpperCase(), hdr: false };
  if (ext === '.avif') {
    // Caja 'colr' de tipo 'nclx': primarios (u16), transferencia (u16), matriz (u16).
    const i = head.indexOf('colrnclx');
    if (i < 0) return { format: 'AVIF', hdr: false };
    return { format: 'AVIF', ...colorInfo(head.readUInt16BE(i + 8), head.readUInt16BE(i + 10)) };
  }
  if (ext === '.png') {
    // Fragmento cICP de PNG: primarios, transferencia, matriz, rango (un byte cada uno).
    const i = head.indexOf('cICP');
    if (i < 0) return { format: 'PNG', hdr: false };
    return { format: 'PNG', ...colorInfo(head[i + 4], head[i + 5]) };
  }
  return { format: ext.slice(1).toUpperCase(), hdr: false };
}

// --- DASH / MP4 fragmentado ---------------------------------------------------------

function isoDuration(s) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/.exec(s || '');
  if (!m) return null;
  return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
}

const attr = (tag, name) => {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag || '');
  return m ? m[1] : null;
};

/** Lo que nos interesa de session.mpd. */
function parseMpd(text) {
  const tag = (re) => (re.exec(text) || [])[0] || '';
  const reps = [...text.matchAll(/<Representation\b[^>]*>/g)].map((m) => m[0]);
  const video = reps.find((r) => /mimeType="video/.test(r));
  const audio = reps.find((r) => /mimeType="audio/.test(r));
  const tpl = tag(/<SegmentTemplate\b[^>]*>/);
  const timescale = +attr(tpl, 'timescale') || 1;
  return {
    duration: isoDuration(attr(tag(/<MPD\b[^>]*>/), 'mediaPresentationDuration')),
    periodStart: isoDuration(attr(tag(/<Period\b[^>]*>/), 'start')) || 0,
    segDur: (+attr(tpl, 'duration') || 3 * timescale) / timescale,
    vcodec: attr(video, 'codecs'),
    acodec: attr(audio, 'codecs'),
    width: +attr(video, 'width') || undefined,
    height: +attr(video, 'height') || undefined,
  };
}

/** Escala de tiempo de la pista (caja mdhd del segmento de inicialización). */
function readTimescale(init) {
  if (!init) return null;
  const i = init.indexOf('mdhd');
  if (i < 0) return null;
  const v = init[i + 4];
  return init.readUInt32BE(v === 1 ? i + 4 + 4 + 16 : i + 4 + 4 + 8);
}

/**
 * Perfil y profundidad de bits reales del HEVC (caja hvcC del init). El mpd de Steam
 * dice "hev1.2" (Main 10) siempre, aunque el juego no esté en HDR y grabe a 8 bits.
 */
function readHevcConfig(init) {
  if (!init) return null;
  const i = init.indexOf('hvcC');
  if (i < 0 || i + 4 + 18 > init.length) return null;
  const c = i + 4;
  return { profile: init[c + 1] & 31, bitDepth: (init[c + 17] & 7) + 8 };
}

/** Instante de inicio (s) de un fragmento: caja tfdt (baseMediaDecodeTime). */
function readTfdt(chunk, timescale) {
  if (!chunk || !timescale) return null;
  const i = chunk.indexOf('tfdt');
  if (i < 0) return null;
  const v = chunk[i + 4];
  const t = v === 1 ? Number(chunk.readBigUInt64BE(i + 8)) : chunk.readUInt32BE(i + 8);
  return t / timescale;
}

// --- clip.pb (protobuf sin esquema publicado) -----------------------------------------

function varint(buf, i) {
  let v = 0;
  let mul = 1;
  for (;;) {
    if (i >= buf.length) throw new Error('varint truncado');
    const b = buf[i++];
    v += (b & 0x7f) * mul;
    if (b < 0x80) return [v, i];
    mul *= 128;
  }
}

function pbFields(buf) {
  const out = [];
  let i = 0;
  while (i < buf.length) {
    let tag;
    [tag, i] = varint(buf, i);
    const field = Math.floor(tag / 8);
    const wt = tag & 7;
    if (wt === 0) {
      let v;
      [v, i] = varint(buf, i);
      out.push({ field, v });
    } else if (wt === 2) {
      let len;
      [len, i] = varint(buf, i);
      out.push({ field, b: buf.subarray(i, i + len) });
      i += len;
    } else if (wt === 1) i += 8;
    else if (wt === 5) i += 4;
    else break;
  }
  return out;
}

/**
 * Campos de clip.pb deducidos de los archivos reales:
 * 2 = inicio en la timeline (ms), 3 = creación (unix), 4 = appid, 7 = título,
 * 1 = mensaje con la timeline (4 = duración en ms).
 */
function parseClipPb(buf) {
  if (!buf) return {};
  try {
    const f = pbFields(buf);
    const num = (n) => (f.find((x) => x.field === n && 'v' in x) || {}).v;
    const str = (n) => {
      const x = f.find((y) => y.field === n && y.b);
      return x ? x.b.toString('utf8') : undefined;
    };
    const tl = f.find((x) => x.field === 1 && x.b);
    const tlFields = tl ? pbFields(tl.b) : [];
    return {
      title: str(7),
      startMs: num(2),
      createdAt: num(3),
      appId: num(4) != null ? String(num(4)) : undefined,
      durationMs: (tlFields.find((x) => x.field === 4 && 'v' in x) || {}).v,
    };
  } catch {
    return {};
  }
}

/** Marcadores de una timeline JSON: [{ ms, type }]. */
function timelineEntries(json) {
  const list = json && Array.isArray(json.entries) ? json.entries : [];
  return list
    .map((e) => ({ ms: Number(e.time), type: String(e.type || 'marker') }))
    .filter((e) => Number.isFinite(e.ms));
}

/** Recorre las cajas ISO-BMFF de buf[start, end) llamando a visit(type, bodyStart, boxEnd, boxStart). */
function walkBoxes(buf, start, end, visit) {
  let i = start;
  while (i + 8 <= end) {
    let size = buf.readUInt32BE(i);
    let hdr = 8;
    if (size === 1) {
      if (i + 16 > end) break;
      size = Number(buf.readBigUInt64BE(i + 8));
      hdr = 16;
    } else if (size === 0) {
      size = end - i;
    }
    if (size < hdr || i + size > end) break;
    visit(buf.toString('latin1', i + 4, i + 8), i + hdr, i + size, i);
    i += size;
  }
}

/** Muestras (fotogramas de vídeo o tramas de audio) de un fragmento: suma de sample_count de sus trun. */
function countSamples(buf) {
  let total = 0;
  const visit = (type, body, end, box) => {
    if (type === 'moof' || type === 'traf') walkBoxes(buf, body, end, visit);
    else if (type === 'trun') total += buf.readUInt32BE(box + 12);
  };
  walkBoxes(buf, 0, buf.length, visit);
  return total;
}

/** Muestras por pista de un MP4 normal (stsz de cada trak): { vide: n, soun: n }. */
async function mp4Samples(file) {
  const fsp = require('fs').promises;
  const fh = await fsp.open(file, 'r');
  try {
    const { size } = await fh.stat();
    let pos = 0;
    while (pos + 8 <= size) {
      const head = Buffer.alloc(16);
      await fh.read(head, 0, 16, pos);
      let boxSize = head.readUInt32BE(0);
      const type = head.toString('latin1', 4, 8);
      if (boxSize === 1) boxSize = Number(head.readBigUInt64BE(8));
      else if (boxSize === 0) boxSize = size - pos;
      if (boxSize < 8) break;
      if (type === 'moov') {
        const moov = Buffer.alloc(boxSize);
        await fh.read(moov, 0, boxSize, pos);
        const out = {};
        walkBoxes(moov, 8, moov.length, (t, body, end) => {
          if (t !== 'trak') return;
          let handler = null;
          let count = null;
          const visit = (tt, b, e, box) => {
            if (tt === 'mdia' || tt === 'minf' || tt === 'stbl') walkBoxes(moov, b, e, visit);
            else if (tt === 'hdlr') handler = moov.toString('latin1', b + 8, b + 12);
            else if (tt === 'stsz' || tt === 'stz2') count = moov.readUInt32BE(box + 16);
          };
          walkBoxes(moov, body, end, visit);
          if (handler && count !== null) out[handler] = (out[handler] || 0) + count;
        });
        return out;
      }
      pos += boxSize;
    }
    return {};
  } finally {
    await fh.close();
  }
}

module.exports = { imageInfo, parseMpd, readTimescale, readHevcConfig, readTfdt, parseClipPb, timelineEntries, countSamples, mp4Samples };
