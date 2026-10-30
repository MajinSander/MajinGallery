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

/** Favoritos y álbumes. Guardan ids de elementos del índice (estables mientras exista el archivo). */
class Library extends JsonStore {
  constructor(file) {
    super(file, { favorites: [], albums: [] });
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
