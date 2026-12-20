'use strict';
// Pequeños almacenes JSON en userData: ajustes y biblioteca (favoritos y álbumes).
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { readJson, writeJsonAtomic } = require('./util');

const SETTINGS_DEFAULTS = {
  archiveDir: null, // carpeta de la copia en Drive (p. ej. X:\Mi unidad\MajinGallery)
  archiveKinds: { shot: true, clip: true, rec: false },
  closeToTray: true,
  startWithWindows: false,
  notifyNew: true,
  trayHintShown: false,
  phoneEnabled: true, // servidor para la app de Android en la red local
};

class JsonStore extends EventEmitter {
  constructor(file, defaults) {
    super();
    this.file = file;
    this.defaults = defaults;
    this.data = structuredClone(defaults);
  }

  async load() {
    const saved = await readJson(this.file, null);
    if (saved && typeof saved === 'object') this.data = { ...structuredClone(this.defaults), ...saved };
    return this.data;
  }

  async save() {
    await writeJsonAtomic(this.file, this.data);
    this.emit('change', this.data);
    return this.data;
  }
}

class Settings extends JsonStore {
  constructor(file) {
    super(file, SETTINGS_DEFAULTS);
  }

  async set(patch) {
    for (const [k, v] of Object.entries(patch || {})) {
      if (k in SETTINGS_DEFAULTS) this.data[k] = v;
    }
    return this.save();
  }
}

/**
 * Favoritos, álbumes, notas y marcadores propios. Guardan ids de elementos del índice
 * (estables mientras exista el archivo; se conservan al moverlo a Drive).
 */
class Library extends JsonStore {
  constructor(file) {
    super(file, { favorites: [], albums: [], notes: {}, marks: {} });
  }

  async setNote(itemId, text) {
    const clean = String(text || '').trim().slice(0, 2000);
    if (clean) this.data.notes[itemId] = clean;
    else delete this.data.notes[itemId];
    await this.save();
  }

  /** Marcador propio en un vídeo, en el segundo t, con un texto opcional. */
  async addMark(itemId, t, label) {
    const mark = { id: crypto.randomBytes(4).toString('hex'), t: Math.max(0, +t || 0), label: String(label || '').trim().slice(0, 120) };
    const list = [...(this.data.marks[itemId] || []), mark].sort((a, b) => a.t - b.t);
    this.data.marks[itemId] = list;
    await this.save();
    return mark;
  }

  async removeMark(itemId, markId) {
    const list = (this.data.marks[itemId] || []).filter((m) => m.id !== markId);
    if (list.length) this.data.marks[itemId] = list;
    else delete this.data.marks[itemId];
    await this.save();
  }

  album(id) {
    const a = this.data.albums.find((x) => x.id === id);
    if (!a) throw new Error('Ese álbum ya no existe.');
    return a;
  }

  async toggleFavorite(itemId) {
    const set = new Set(this.data.favorites);
    if (set.has(itemId)) set.delete(itemId);
    else set.add(itemId);
    this.data.favorites = [...set];
    await this.save();
    return set.has(itemId);
  }

  async createAlbum(name, items = []) {
    const clean = String(name || '').trim().slice(0, 80);
    if (!clean) throw new Error('El álbum necesita un nombre.');
    const now = Date.now();
    const a = { id: crypto.randomBytes(6).toString('hex'), name: clean, items: [...new Set(items)], created: now, updated: now };
    this.data.albums.push(a);
    await this.save();
    return a;
  }

  async renameAlbum(id, name) {
    const clean = String(name || '').trim().slice(0, 80);
    if (!clean) throw new Error('El álbum necesita un nombre.');
    const a = this.album(id);
    a.name = clean;
    a.updated = Date.now();
    await this.save();
  }

  async deleteAlbum(id) {
    this.data.albums = this.data.albums.filter((a) => a.id !== id);
    await this.save();
  }

  async addToAlbum(id, items) {
    const a = this.album(id);
    a.items = [...new Set([...a.items, ...items])];
    a.updated = Date.now();
    await this.save();
  }

  async removeFromAlbum(id, items) {
    const a = this.album(id);
    const drop = new Set(items);
    a.items = a.items.filter((x) => !drop.has(x));
    a.updated = Date.now();
    await this.save();
  }
}

module.exports = { Settings, Library };
