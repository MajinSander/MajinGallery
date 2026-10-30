'use strict';
// Lectores de los formatos de Steam: VDF de texto (screenshots.vdf, ACF…) y el
// appinfo.vdf binario, de donde sacamos el nombre de juegos que ya no están instalados.
const fs = require('fs');

/** Parser mínimo de VDF/ACF. Si el texto está cortado (Steam escribiendo) devuelve lo que haya. */
function parseVdf(text) {
  let i = 0;
  const n = text.length;
  const skip = () => {
    while (i < n) {
      const c = text[i];
      if (c === '/' && text[i + 1] === '/') {
        while (i < n && text[i] !== '\n') i++;
      } else if (c <= ' ') i++;
      else break;
    }
  };
  const readStr = () => {
    i++;
    let s = '';
    while (i < n) {
      const c = text[i++];
      if (c === '\\') {
        const d = text[i++];
        s += d === 'n' ? '\n' : d === 't' ? '\t' : d;
      } else if (c === '"') break;
      else s += c;
    }
    return s;
  };
  const readObj = () => {
    const o = {};
    for (;;) {
      skip();
      if (i >= n) return o;
      const c = text[i];
      if (c === '}') {
        i++;
        return o;
      }
      if (c !== '"') {
        i++;
        continue;
      }
      const k = readStr();
      skip();
      if (text[i] === '{') {
        i++;
        o[k] = readObj();
      } else if (text[i] === '"') {
        o[k] = readStr();
      }
    }
  };
  return readObj();
}

/** Acceso a claves sin distinguir mayúsculas (Steam no es consistente). */
const ci = (obj, key) => {
  if (!obj || typeof obj !== 'object') return undefined;
  const k = Object.keys(obj).find((x) => x.toLowerCase() === key.toLowerCase());
  return k === undefined ? undefined : obj[k];
};

function cleanName(s) {
  return String(s || '').replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();
}

// --- appinfo.vdf (binario, versiones 27, 28 y 29) -------------------------------

const MAGIC = { 0x07564427: 27, 0x07564428: 28, 0x07564429: 29 };

function readCString(buf, pos) {
  const end = buf.indexOf(0, pos);
  const e = end < 0 ? buf.length : end;
  return [buf.toString('utf8', pos, e), e + 1];
}

function readKv(buf, pos, strings, depth = 0) {
  const obj = {};
  while (pos < buf.length) {
    const type = buf[pos++];
    if (type === 0x08 || type === 0x0b) return [obj, pos];
    let key;
    if (strings) {
      key = strings[buf.readUInt32LE(pos)];
      pos += 4;
    } else {
      [key, pos] = readCString(buf, pos);
    }
    switch (type) {
      case 0x00: {
        if (depth > 32) throw new Error('appinfo: anidación excesiva');
        [obj[key], pos] = readKv(buf, pos, strings, depth + 1);
        break;
      }
      case 0x01:
        [obj[key], pos] = readCString(buf, pos);
        break;
      case 0x02:
      case 0x04:
      case 0x06:
        obj[key] = buf.readInt32LE(pos);
        pos += 4;
        break;
      case 0x03:
        obj[key] = buf.readFloatLE(pos);
        pos += 4;
        break;
      case 0x05: {
        let e = pos;
        while (e + 1 < buf.length && (buf[e] || buf[e + 1])) e += 2;
        obj[key] = buf.toString('utf16le', pos, e);
        pos = e + 2;
        break;
      }
      case 0x07:
      case 0x0a:
        obj[key] = buf.readBigUInt64LE(pos).toString();
        pos += 8;
        break;
      default:
        throw new Error(`appinfo: tipo desconocido ${type}`);
    }
  }
  return [obj, pos];
}

/** Nombres de las apps pedidas (Map appId -> nombre) leyendo appinfo.vdf. Nunca lanza. */
function readAppInfoNames(file, appIds, log) {
  const wanted = new Set([...appIds].map(String));
  const out = new Map();
  if (!wanted.size) return out;
  let buf;
  try {
    buf = fs.readFileSync(file);
  } catch {
    return out;
  }
  try {
    const version = MAGIC[buf.readUInt32LE(0)];
    if (!version) throw new Error('formato no reconocido');
    let pos = 8;
    let strings = null;
    if (version >= 29) {
      const tableOff = Number(buf.readBigInt64LE(8));
      pos = 16;
      const count = buf.readUInt32LE(tableOff);
      strings = new Array(count);
      let p = tableOff + 4;
      for (let k = 0; k < count; k++) [strings[k], p] = readCString(buf, p);
    }
    const header = version >= 28 ? 60 : 40;
    while (pos + 8 <= buf.length && out.size < wanted.size) {
      const appId = buf.readUInt32LE(pos);
      if (appId === 0) break;
      const size = buf.readUInt32LE(pos + 4);
      const start = pos + 8;
      pos = start + size;
      if (!wanted.has(String(appId))) continue;
      try {
        const [kv] = readKv(buf.subarray(0, pos), start + header, strings);
        const name = cleanName(ci(ci(ci(kv, 'appinfo'), 'common'), 'name'));
        if (name) out.set(String(appId), name);
      } catch (e) {
        if (log) log.warn(`appinfo: no se pudo leer ${appId}: ${e.message}`);
      }
    }
  } catch (e) {
    if (log) log.warn(`appinfo.vdf ilegible: ${e.message}`);
  }
  return out;
}

module.exports = { parseVdf, ci, cleanName, readAppInfoNames };
