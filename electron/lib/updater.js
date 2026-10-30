'use strict';
// Actualizaciones desde las releases de GitHub (MajinSander/MajinGallery).
// - Instalada (NSIS): electron-updater descarga en segundo plano y se instala al
//   reiniciar o al cerrar la app.
// - Portable: no se puede sustituir a sí misma, así que solo avisa y abre la release.
const { EventEmitter } = require('events');

const OWNER = 'MajinSander';
const REPO = 'MajinGallery';
const EVERY_MS = 6 * 60 * 60 * 1000;

/** 1 si a > b, -1 si a < b, 0 si iguales. Admite "v1.2.3" y sufijos tipo "-beta.1". */
function compareVersions(a, b) {
  const parse = (v) => {
    const [main, pre] = String(v).replace(/^v/, '').split('-');
    return { n: main.split('.').map((x) => +x || 0), pre: pre || null };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if ((x.n[i] || 0) !== (y.n[i] || 0)) return (x.n[i] || 0) > (y.n[i] || 0) ? 1 : -1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre > y.pre ? 1 : -1;
}

class Updater extends EventEmitter {
  /**
   * Estado público: { state: 'off'|'idle'|'checking'|'downloading'|'ready'|'available',
   * version?, progress?, url? }.
   */
  constructor({ log, version, enabled, portable, fetchImpl }) {
    super();
    this.log = log;
    this.version = version;
    this.enabled = enabled;
    this.portable = portable;
    this.fetch = fetchImpl;
    this.status = { state: enabled ? 'idle' : 'off', current: version, portable };
    this.auto = null;
  }

  set(patch) {
    this.status = { ...this.status, ...patch };
    this.emit('change', this.status);
  }

  start() {
    if (!this.enabled) return;
    setTimeout(() => this.check(), 8000);
    setInterval(() => this.check(), EVERY_MS).unref();
  }

  async check() {
    if (!this.enabled || ['checking', 'downloading', 'ready'].includes(this.status.state)) return;
    this.set({ state: 'checking' });
    try {
      if (this.portable) await this.checkPortable();
      else await this.autoUpdater().checkForUpdates();
    } catch (e) {
      this.log.warn(`Comprobar actualizaciones: ${e.message}`);
      if (this.status.state === 'checking') this.set({ state: 'idle' });
    }
  }

  autoUpdater() {
    if (this.auto) return this.auto;
    const { autoUpdater } = require('electron-updater');
    autoUpdater.logger = { info: () => {}, debug: () => {}, warn: (m) => this.log.warn(`[updater] ${m}`), error: (m) => this.log.warn(`[updater] ${m}`) };
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('update-not-available', () => this.set({ state: 'idle' }));
    autoUpdater.on('update-available', (i) => {
      this.log.info(`Actualización ${i.version} disponible; descargando`);
      this.set({ state: 'downloading', version: i.version, progress: 0 });
    });
    autoUpdater.on('download-progress', (p) => this.set({ state: 'downloading', progress: p.percent / 100 }));
    autoUpdater.on('update-downloaded', (i) => {
      this.log.info(`Actualización ${i.version} descargada`);
      this.set({ state: 'ready', version: i.version, progress: 1 });
    });
    autoUpdater.on('error', (e) => {
      this.log.warn(`[updater] ${e && e.message}`);
      if (this.status.state !== 'ready') this.set({ state: 'idle' });
    });
    this.auto = autoUpdater;
    return autoUpdater;
  }

  async checkPortable() {
    const res = await this.fetch(`https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'MajinGallery' },
    });
    if (!res.ok) throw new Error(`GitHub respondió ${res.status}`);
    const rel = await res.json();
    if (rel.tag_name && compareVersions(rel.tag_name, this.version) > 0) {
      this.set({ state: 'available', version: rel.tag_name.replace(/^v/, ''), url: rel.html_url });
    } else {
      this.set({ state: 'idle' });
    }
  }

  install() {
    if (this.status.state !== 'ready' || !this.auto) throw new Error('No hay ninguna actualización descargada.');
    // Instalación silenciosa y vuelve a abrir la app.
    this.auto.quitAndInstall(true, true);
  }
}

module.exports = { Updater, compareVersions, RELEASES_URL: `https://github.com/${OWNER}/${REPO}/releases` };
