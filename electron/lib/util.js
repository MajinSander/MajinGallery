'use strict';
// Utilidades compartidas del proceso principal. Sin dependencias de Electron
// para poder probar los módulos con Node directamente.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const util = require('util');
const { execFile } = require('child_process');

function createLogger(logPath) {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 2 * 1024 * 1024) {
      fs.renameSync(logPath, logPath + '.old');
    }
  } catch { /* el log nunca debe tumbar la app */ }

  const stream = fs.createWriteStream(logPath, { flags: 'a' });
  stream.on('error', () => {});
  const write = (level, args) => {
    stream.write(`[${level}] ${new Date().toISOString()} ${util.format(...args)}\n`);
  };
  return {
    path: logPath,
    info: (...a) => { write('INFO', a); console.log(...a); },
    warn: (...a) => { write('WARN', a); console.warn(...a); },
    error: (...a) => { write('ERROR', a); console.error(...a); },
  };
}

const consoleLogger = {
  path: null,
  info: (...a) => console.log(...a),
  warn: (...a) => console.warn(...a),
  error: (...a) => console.error(...a),
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function runFile(cmd, args, { timeout = 30000, encoding = 'utf8', maxBuffer = 16 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, encoding, maxBuffer, windowsHide: true }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
      resolve({ code, stdout: stdout || '', stderr: stderr || '', error: err || null });
    });
  });
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

const BUSY = ['EBUSY', 'EPERM', 'EACCES'];

// Lectura tolerante a archivos que Steam está escribiendo en ese momento:
// reintenta unas cuantas veces si Windows devuelve "ocupado".
async function readFileRetry(file, encoding) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fsp.readFile(file, encoding);
    } catch (e) {
      if (attempt >= 4 || !BUSY.includes(e.code)) throw e;
      await sleep(80 * (attempt + 1));
    }
  }
}

/** Primeros `bytes` de un archivo (cabeceras de AVIF, MP4…). null si no se puede leer. */
async function readHead(file, bytes = 64 * 1024) {
  let fh;
  try {
    fh = await fsp.open(file, 'r');
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } catch {
    return null;
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// Escritura atómica: tmp + rename, con reintentos por si el antivirus bloquea el archivo.
async function writeJsonAtomic(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  // Nombre único: dos guardados a la vez del mismo archivo no deben pisarse el temporal.
  const tmp = `${file}.${process.pid}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data), 'utf8');
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (e) {
      if (attempt >= 4 || !BUSY.includes(e.code)) {
        await fsp.rm(tmp, { force: true });
        throw e;
      }
      await sleep(60 * (attempt + 1));
    }
  }
}

function debounce(fn, ms) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

module.exports = {
  createLogger,
  consoleLogger,
  sleep,
  runFile,
  mapLimit,
  readFileRetry,
  readHead,
  readJson,
  writeJsonAtomic,
  debounce,
};
