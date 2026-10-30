'use strict';
// Vigila si Steam está abierto. Mientras lo esté, MajinGallery funciona en modo
// solo lectura: puede ver todo, pero cualquier operación que mueva o borre
// archivos de Steam tiene que pasar por assertCanModify() y se rechaza.
//
// Leer nunca molesta a Steam: Node abre los archivos con FILE_SHARE_READ |
// FILE_SHARE_WRITE | FILE_SHARE_DELETE, así que Steam puede escribir, renombrar
// o borrar aunque tengamos un clip abierto en el reproductor.
const { EventEmitter } = require('events');
const { isSteamRunning } = require('./steam');

class SteamGuard extends EventEmitter {
  constructor({ intervalMs = 4000, log } = {}) {
    super();
    this.intervalMs = intervalMs;
    this.log = log;
    this.running = null; // null = aún no comprobado
    this.timer = null;
  }

  start() {
    this.check();
    this.timer = setInterval(() => this.check(), this.intervalMs);
  }

  stop() {
    clearInterval(this.timer);
  }

  async check() {
    const running = await isSteamRunning();
    if (running === null || running === this.running) return this.running;
    const prev = this.running;
    this.running = running;
    if (this.log) this.log.info(`Steam ${running ? 'abierto' : 'cerrado'}`);
    this.emit('change', running, prev);
    return running;
  }

  /** Lanza si no es seguro tocar archivos de Steam. Comprueba en el momento, no la caché. */
  async assertCanModify() {
    const running = await this.check();
    if (running !== false) {
      throw new Error('Steam está abierto. Ciérralo antes de mover o borrar capturas: así nunca tocamos algo que esté usando.');
    }
  }
}

module.exports = { SteamGuard };
