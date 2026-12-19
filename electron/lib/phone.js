'use strict';
// Servidor para la app de Android: solo en la red local y solo para móviles vinculados.
//
// - TCP 47821: API HTTP. Todo pide el token del móvil (cabecera Authorization o ?t=).
// - UDP 47822: el móvil pregunta por difusión "¿hay algún MajinGallery?" y el PC responde
//   con su nombre y puerto, así la app lo encuentra aunque cambie la IP.
// - Vincular: el móvil pide un código, el PC lo enseña (aviso de Windows y Ajustes) y el
//   móvil lo envía. A cambio recibe un token que se guarda en phone.json (solo su hash).
//
// No depende de Electron: las miniaturas, portadas y conversiones llegan como funciones.
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const http = require('http');
const dgram = require('dgram');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { readJson, writeJsonAtomic } = require('./util');

const HTTP_PORT = 47821;
const DISCOVERY_PORT = 47822;
const DISCOVER_MSG = 'MAJINGALLERY_DISCOVER';
const API_VERSION = 1;
const CODE_TTL = 2 * 60 * 1000;
const MAX_TRIES = 5;

const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.jxr': 'image/vnd.ms-photo' };

/** Solo redes privadas: 10/8, 172.16/12, 192.168/16, enlace local, ULA IPv6 y el propio PC. */
function isLocalAddress(addr) {
  if (!addr) return false;
  const a = addr.replace(/^::ffff:/i, '');
  if (a === '::1' || a.startsWith('127.')) return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(a);
  if (m) {
    const [x, y] = [+m[1], +m[2]];
    return x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
  }
  return /^(fe80|fc|fd)/i.test(a);
}

/** IPv4 de las tarjetas de red de este PC (para enseñarlas en Ajustes). */
function localAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal && isLocalAddress(n.address)) out.push({ name, address: n.address });
    }
  }
  return out;
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const cleanName = (s) => String(s || 'Móvil').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) || 'Móvil';

class PhoneServer extends EventEmitter {
  /**
   * @param {object} o
   * @param {string} o.file          phone.json (móviles vinculados)
   * @param {string} o.cacheDir      caché de conversiones HDR→SDR
   * @param {() => object|null} o.getIndex
   * @param {(id: string) => object|undefined} o.getItem
   * @param {() => object} o.getLibrary
   * @param {(id: string) => Promise<boolean>} o.toggleFavorite
   * @param {(it: object) => Promise<string|null>} o.thumbFor
   * @param {(name: string) => string|null} o.coverFile
   * @param {(src: string, out: string) => Promise<string>} o.hdrToSdr
   * @param {string} o.version
   */
  constructor(o) {
    super();
    this.o = o;
    this.log = o.log;
    this.port = o.port || HTTP_PORT;
    this.discoveryPort = o.discoveryPort || DISCOVERY_PORT;
    this.devices = [];
    this.pairing = null; // { code, device, expires, tries }
    this.sdrJobs = new Map();
    this.http = null;
    this.udp = null;
    this.error = null;
    this.rev = 0;
  }

  async load() {
    const saved = await readJson(this.o.file, null);
    this.devices = (saved && Array.isArray(saved.devices) && saved.devices) || [];
  }

  async save() {
    await writeJsonAtomic(this.o.file, { devices: this.devices });
    this.emit('change', this.status());
  }

  get running() {
    return !!(this.http && this.http.listening);
  }

  status() {
    return {
      enabled: this.running,
      port: this.port,
      error: this.error,
      addresses: localAddresses(),
      host: os.hostname(),
      devices: this.devices.map((d) => ({ id: d.id, name: d.name, created: d.created, lastSeen: d.lastSeen || null })),
      pairing: this.pairing && this.pairing.expires > Date.now() ? { code: this.pairing.code, device: this.pairing.device, expires: this.pairing.expires } : null,
    };
  }

  /** Cambia la "revisión" que el móvil consulta para saber si hay algo nuevo. */
  touch() {
    this.rev = Date.now();
  }

  async start() {
    if (this.running) return;
    this.error = null;
    this.touch();
    this.http = http.createServer((req, res) => this.handle(req, res).catch((e) => this.fail(res, e)));
    this.http.keepAliveTimeout = 15000;
    await new Promise((resolve) => {
      this.http.once('error', (e) => {
        this.error = e.code === 'EADDRINUSE' ? `El puerto ${this.port} ya lo usa otro programa.` : e.message;
        this.log.warn(`Móvil: no se puede abrir el puerto ${this.port}: ${e.message}`);
        this.http = null;
        resolve();
      });
      this.http.listen(this.port, '0.0.0.0', resolve);
    });
    if (!this.running) return this.emit('change', this.status());
    this.log.info(`Móvil: escuchando en ${localAddresses().map((a) => a.address).join(', ') || '0.0.0.0'}:${this.port}`);
    this.startDiscovery();
    this.emit('change', this.status());
  }

  startDiscovery() {
    try {
      this.udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.udp.on('error', (e) => {
        this.log.warn(`Móvil: descubrimiento UDP: ${e.message}`);
        try { this.udp.close(); } catch { /* ya cerrado */ }
        this.udp = null;
      });
      this.udp.on('message', (msg, rinfo) => {
        if (!isLocalAddress(rinfo.address) || msg.toString('utf8').trim() !== DISCOVER_MSG) return;
        const reply = Buffer.from(JSON.stringify({ app: 'MajinGallery', name: os.hostname(), port: this.port, version: this.o.version, api: API_VERSION }));
        this.udp.send(reply, rinfo.port, rinfo.address);
      });
      this.udp.bind(this.discoveryPort, '0.0.0.0');
    } catch (e) {
      this.log.warn(`Móvil: sin descubrimiento UDP: ${e.message}`);
    }
  }

  async stop() {
    if (this.udp) {
      try { this.udp.close(); } catch { /* ya cerrado */ }
      this.udp = null;
    }
    if (this.http) {
      const s = this.http;
      this.http = null;
      s.closeAllConnections?.();
      await new Promise((r) => s.close(() => r()));
    }
    this.pairing = null;
    this.emit('change', this.status());
  }

  async forget(id) {
    this.devices = this.devices.filter((d) => d.id !== id);
    await this.save();
  }

  // --- HTTP -------------------------------------------------------------------------

  json(res, status, body) {
    const buf = Buffer.from(JSON.stringify(body));
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buf.length, 'cache-control': 'no-store' });
    res.end(buf);
  }

  fail(res, e) {
    if (e && e.code !== 'ENOENT') this.log.warn(`Móvil: ${e.message}`);
    if (!res.headersSent) this.json(res, e && e.code === 'ENOENT' ? 404 : 500, { error: e && e.code === 'ENOENT' ? 'No está en disco' : 'Error en el PC' });
    else res.destroy();
  }

  async file(res, file, type, maxAge = 0) {
    const st = await fsp.stat(file);
    res.writeHead(200, {
      'content-type': type || TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'content-length': st.size,
      'cache-control': maxAge ? `private, max-age=${maxAge}` : 'no-store',
    });
    await new Promise((resolve, reject) => {
      const s = fs.createReadStream(file);
      s.on('error', reject);
      res.on('close', resolve);
      s.pipe(res);
    });
  }

  readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > 16 * 1024) {
          reject(new Error('Petición demasiado grande'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
        } catch {
          resolve({});
        }
      });
      req.on('error', reject);
    });
  }

  deviceFor(req, url) {
    const h = req.headers.authorization || '';
    const token = (h.startsWith('Bearer ') ? h.slice(7) : url.searchParams.get('t')) || '';
    if (!token) return null;
    const hash = sha(token);
    const d = this.devices.find((x) => x.tokenHash === hash);
    if (d && (!d.lastSeen || Date.now() - d.lastSeen > 60000)) {
      d.lastSeen = Date.now();
      this.save().catch(() => {});
    }
    return d || null;
  }

  async handle(req, res) {
    if (!isLocalAddress(req.socket.remoteAddress)) {
      req.socket.destroy();
      return;
    }
    const url = new URL(req.url, 'http://x');
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const route = parts.join('/');

    // Sin token: saludo y vinculación.
    if (route === 'api/hello') {
      const dev = this.deviceFor(req, url);
      return this.json(res, 200, { app: 'MajinGallery', name: os.hostname(), version: this.o.version, api: API_VERSION, paired: !!dev, rev: this.rev });
    }
    if (route === 'api/pair/start' && req.method === 'POST') return this.pairStart(req, res);
    if (route === 'api/pair' && req.method === 'POST') return this.pairFinish(req, res);

    const dev = this.deviceFor(req, url);
    if (!dev) return this.json(res, 401, { error: 'Este móvil no está vinculado' });

    if (route === 'api/library') return this.json(res, 200, this.library());
    if (parts[0] === 'api' && parts[1] === 'favorite' && parts[2] && req.method === 'POST') {
      if (!this.shot(parts[2])) return this.json(res, 404, { error: 'No existe' });
      const on = await this.o.toggleFavorite(parts[2]);
      this.touch();
      return this.json(res, 200, { favorite: on });
    }
    if (parts[0] === 'cover' && parts[1]) {
      const f = this.o.coverFile(parts[1]);
      if (!f || !fs.existsSync(f)) return this.json(res, 404, { error: 'Sin portada' });
      return this.file(res, f, null, 86400);
    }

    const it = parts[1] && this.shot(parts[1]);
    if (!it) return this.json(res, 404, { error: 'No existe' });
    switch (parts[0]) {
      case 'thumb': {
        const f = await this.o.thumbFor(it);
        return f ? this.file(res, f, null, 3600) : this.json(res, 404, { error: 'Sin miniatura' });
      }
      case 'full': {
        // La JPG de Steam: la que entiende cualquier app al compartir.
        const f = it.file || (it.original && it.original.file);
        return this.file(res, f, null, 3600);
      }
      case 'orig': {
        const f = (it.original && it.original.file) || it.file;
        return this.file(res, f, null, 3600);
      }
      case 'sdr': {
        if (!(it.original && it.original.hdr)) return this.file(res, it.file || it.original.file, null, 3600);
        return this.file(res, await this.sdrFor(it), 'image/jpeg', 3600);
      }
      default:
        return this.json(res, 404, { error: 'Ruta desconocida' });
    }
  }

  shot(id) {
    const it = this.o.getItem(id);
    return it && it.kind === 'shot' && (it.file || (it.original && it.original.file)) ? it : null;
  }

  async sdrFor(it) {
    const out = path.join(this.o.cacheDir, `${it.id}-sdr.jpg`);
    try {
      const [o, s] = await Promise.all([fsp.stat(out), fsp.stat(it.original.file)]);
      if (o.mtimeMs >= s.mtimeMs) return out;
    } catch { /* hay que generarla */ }
    if (this.sdrJobs.has(it.id)) return this.sdrJobs.get(it.id);
    const job = (async () => {
      await fsp.mkdir(this.o.cacheDir, { recursive: true });
      const tmp = out.replace(/\.jpg$/, `.${process.pid}.tmp.jpg`);
      await this.o.hdrToSdr(it.original.file, tmp);
      await fsp.rename(tmp, out);
      return out;
    })().finally(() => this.sdrJobs.delete(it.id));
    this.sdrJobs.set(it.id, job);
    return job;
  }

  /** Solo capturas (los vídeos se quedan en el PC), con lo que el móvil necesita para pintar y agrupar. */
  library() {
    const index = this.o.getIndex();
    const lib = this.o.getLibrary() || {};
    if (!index) return { rev: this.rev, host: os.hostname(), games: [], items: [], favorites: [], albums: [], notes: {} };
    const items = [];
    const perGame = new Map();
    for (const i of index.items) {
      if (i.kind !== 'shot') continue;
      const file = i.file || (i.original && i.original.file);
      if (!file) continue;
      // Lo movido a Drive solo si sigue accesible desde este PC.
      if (i.archive && i.archive.state === 'moved' && i.archive.offline) continue;
      const o = i.original;
      items.push({
        id: i.id,
        appId: i.appId,
        date: i.date,
        width: i.width || null,
        height: i.height || null,
        size: i.size || 0,
        caption: i.caption || null,
        hdr: !!(o && o.hdr),
        orig: o ? { ext: o.ext, size: o.size, format: o.format || null } : null,
      });
      const pg = perGame.get(i.appId) || { count: 0, last: 0 };
      pg.count++;
      pg.last = Math.max(pg.last, i.date);
      perGame.set(i.appId, pg);
    }
    const coverPath = (u) => {
      // mg://cover/<nombre>?v=123 → /cover/<nombre>?v=123
      if (!u) return null;
      const m = /^mg:\/\/cover\/([^?]+)(\?.*)?$/.exec(u);
      return m ? `/cover/${m[1]}${m[2] || ''}` : null;
    };
    const games = Object.values(index.games)
      .filter((g) => perGame.has(g.appId))
      .map((g) => ({
        appId: g.appId,
        name: g.name,
        count: perGame.get(g.appId).count,
        hdr: g.hdr || 0,
        last: perGame.get(g.appId).last,
        cover: coverPath(g.cover),
        hero: coverPath(g.hero),
        logo: coverPath(g.logo),
        header: coverPath(g.header),
      }))
      .sort((a, b) => b.last - a.last);
    const ids = new Set(items.map((i) => i.id));
    return {
      rev: this.rev,
      host: os.hostname(),
      version: this.o.version,
      games,
      items,
      favorites: (lib.favorites || []).filter((id) => ids.has(id)),
      albums: (lib.albums || [])
        .map((a) => ({ id: a.id, name: a.name, items: a.items.filter((id) => ids.has(id)), updated: a.updated }))
        .filter((a) => a.items.length),
      notes: Object.fromEntries(Object.entries(lib.notes || {}).filter(([id]) => ids.has(id))),
    };
  }

  // --- Vincular ---------------------------------------------------------------------

  async pairStart(req, res) {
    const body = await this.readBody(req);
    const device = cleanName(body.device);
    // Un código vivo se reutiliza: así el aviso de Windows no cambia si el móvil reintenta.
    if (!this.pairing || this.pairing.expires < Date.now() || this.pairing.device !== device) {
      this.pairing = { code: String(crypto.randomInt(0, 1000000)).padStart(6, '0'), device, expires: Date.now() + CODE_TTL, tries: 0 };
      this.log.info(`Móvil: ${device} quiere vincularse`);
      this.emit('pairing', { code: this.pairing.code, device });
      this.emit('change', this.status());
      setTimeout(() => this.emit('change', this.status()), CODE_TTL + 500);
    }
    this.json(res, 200, { ok: true, expires: this.pairing.expires });
  }

  async pairFinish(req, res) {
    const body = await this.readBody(req);
    const p = this.pairing;
    if (!p || p.expires < Date.now()) return this.json(res, 410, { error: 'El código ha caducado. Pide otro.' });
    const ok = crypto.timingSafeEqual(Buffer.from(String(body.code || '').padEnd(6).slice(0, 6)), Buffer.from(p.code));
    if (!ok) {
      if (++p.tries >= MAX_TRIES) {
        this.pairing = null;
        this.emit('change', this.status());
        return this.json(res, 410, { error: 'Demasiados intentos. Pide otro código.' });
      }
      return this.json(res, 403, { error: 'Código incorrecto' });
    }
    const token = crypto.randomBytes(32).toString('base64url');
    const device = cleanName(body.device || p.device);
    this.devices.push({ id: crypto.randomBytes(6).toString('hex'), name: device, tokenHash: sha(token), created: Date.now(), lastSeen: Date.now() });
    this.pairing = null;
    await this.save();
    this.log.info(`Móvil: ${device} vinculado`);
    this.emit('paired', { device });
    this.json(res, 200, { token, name: os.hostname() });
  }
}

module.exports = { PhoneServer, isLocalAddress, localAddresses, HTTP_PORT, DISCOVERY_PORT, DISCOVER_MSG };
