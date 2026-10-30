'use strict';
// Portadas copiadas de la caché de Steam a userData/covers, para que sigan ahí
// aunque Steam limpie su caché o desinstales el juego. Se sirven por mg://cover/.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const KINDS = ['cover', 'hero', 'logo', 'header'];
const IMAGE_EXT = /\.(jpe?g|png|webp)$/i;
const CT_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

class Covers {
  constructor(dir, { fetchImpl = globalThis.fetch, log } = {}) {
    this.dir = dir;
    this.fetch = fetchImpl;
    this.log = log;
    this.misses = new Set(); // URLs que ya fallaron en esta sesión
  }

  async fetchImage(url) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10000);
    try {
      const res = await this.fetch(url, { signal: ctrl.signal });
      if (!res.ok) return null;
      const ct = (res.headers.get('content-type') || '').split(';')[0].trim();
      if (!ct.startsWith('image/')) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length > 512 ? { buf, ext: CT_EXT[ct] || '.jpg' } : null;
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  }

  async cached(appId, kind) {
    let files = [];
    try {
      files = await fsp.readdir(this.dir);
    } catch {
      return null;
    }
    const name = files.find((f) => f.startsWith(`${appId}-${kind}.`));
    if (!name) return null;
    const file = path.join(this.dir, name);
    try {
      return { file, st: await fsp.stat(file) };
    } catch {
      return null;
    }
  }

  async write(appId, kind, buf, ext) {
    await fsp.mkdir(this.dir, { recursive: true });
    const old = await this.cached(appId, kind);
    if (old) await fsp.rm(old.file, { force: true });
    const file = path.join(this.dir, `${appId}-${kind}${ext}`);
    await fsp.writeFile(file, buf);
    return { file, st: await fsp.stat(file) };
  }

  url(hit) {
    return hit ? `mg://cover/${encodeURIComponent(path.basename(hit.file))}?v=${Math.round(hit.st.mtimeMs)}` : null;
  }

  /** Candidatas en orden (rutas locales primero, URLs después). Devuelve la URL mg:// o null. */
  async ensureKind(appId, kind, candidates) {
    const existing = await this.cached(appId, kind);
    for (const c of candidates) {
      if (/^https?:\/\//i.test(c)) {
        if (existing) break; // ya tenemos una copia: no hace falta internet
        if (this.misses.has(c)) continue;
        const img = await this.fetchImage(c);
        if (!img) {
          this.misses.add(c);
          continue;
        }
        return this.url(await this.write(appId, kind, img.buf, img.ext));
      }
      let st;
      try {
        st = await fsp.stat(c);
      } catch {
        continue;
      }
      if (existing && existing.st.size === st.size && existing.st.mtimeMs >= st.mtimeMs) return this.url(existing);
      try {
        return this.url(await this.write(appId, kind, await fsp.readFile(c), path.extname(c).toLowerCase()));
      } catch (e) {
        if (this.log) this.log.warn(`Portada ${appId}/${kind}: ${e.message}`);
      }
    }
    return this.url(existing);
  }

  async ensure(appId, candidates) {
    const out = {};
    for (const kind of KINDS) out[kind] = await this.ensureKind(appId, kind, candidates[kind] || []);
    return out;
  }

  /** Ruta en disco para mg://cover/<nombre>, o null si no es válida. */
  fileFor(name) {
    const base = path.basename(name || '');
    if (!base || !IMAGE_EXT.test(base)) return null;
    return path.join(this.dir, base);
  }
}

module.exports = { Covers };
