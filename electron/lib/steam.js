'use strict';
// Localiza Steam y lo que necesitamos de él: cuentas, carpetas de capturas y de
// grabación, nombres de juegos y portadas. Todo en solo lectura.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { parseVdf, ci, cleanName, readAppInfoNames } = require('./vdf');
const { runFile } = require('./util');

const STEAMID64_BASE = 76561197960265728n;
const CDN = 'https://cdn.cloudflare.steamstatic.com/steam/apps';

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function existsDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// El registro guarda la ruta en minúsculas: recuperamos las mayúsculas reales.
function realCase(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
}

async function regValue(key, name) {
  const r = await runFile('reg', ['query', key, '/v', name], { timeout: 8000 });
  if (r.code !== 0) return null;
  const m = new RegExp(`${name}\\s+REG_\\w+\\s+(.+)`, 'i').exec(r.stdout);
  return m ? m[1].trim() : null;
}

async function findSteamRoot() {
  // Para pruebas: un Steam de pega con la misma estructura de carpetas.
  if (process.env.MG_STEAM_ROOT) return process.env.MG_STEAM_ROOT;
  const candidates = [];
  const hkcu = await regValue('HKCU\\Software\\Valve\\Steam', 'SteamPath');
  if (hkcu) candidates.push(path.normalize(hkcu));
  const hklm = await regValue('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath');
  if (hklm) candidates.push(path.normalize(hklm));
  candidates.push('C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam');
  const found = candidates.find((c) => existsDir(path.join(c, 'userdata')));
  return found ? realCase(found) : null;
}

// Valor de texto de un VDF grande (localconfig.vdf ocupa varios MB) sin parsearlo entero.
function vdfValue(text, key) {
  const m = new RegExp(`"${key}"\\s+"((?:[^"\\\\]|\\\\.)*)"`, 'i').exec(text || '');
  return m ? m[1].replace(/\\(.)/g, '$1') : null;
}

const uniquePaths = (list) => {
  const seen = new Map();
  for (const p of list) if (p) seen.set(path.normalize(p).toLowerCase(), path.normalize(p));
  return [...seen.values()];
};

function parseKeep(v) {
  const m = /^(\d+(?:\.\d+)?)\s*(min|h)?/i.exec(String(v || ''));
  if (!m) return null;
  return Math.round(+m[1] * (m[2] && m[2].toLowerCase() === 'h' ? 60 : 1));
}

/** Cuentas de Steam de este PC con sus carpetas de capturas y grabación. */
async function listAccounts(root) {
  const ud = path.join(root, 'userdata');
  let ids = [];
  try {
    ids = (await fsp.readdir(ud, { withFileTypes: true }))
      .filter((d) => d.isDirectory() && /^\d+$/.test(d.name) && d.name !== '0')
      .map((d) => d.name);
  } catch { /* sin cuentas */ }

  const users = ci(parseVdf(readText(path.join(root, 'config', 'loginusers.vdf')) || ''), 'users') || {};
  const globalCfg = readText(path.join(root, 'config', 'config.vdf'));

  return ids.map((id) => {
    const dir = path.join(ud, id);
    const local = readText(path.join(dir, 'config', 'localconfig.vdf'));
    const user = users[(STEAMID64_BASE + BigInt(id)).toString()] || {};
    const setting = (key) => vdfValue(local, key) ?? vdfValue(globalCfg, key);
    return {
      id,
      name: ci(user, 'PersonaName') || ci(user, 'AccountName') || `Cuenta ${id}`,
      dir,
      screenshotsDir: path.join(dir, '760', 'remote'),
      screenshotsVdf: path.join(dir, '760', 'screenshots.vdf'),
      // Steam graba en BackgroundRecordPath; si no está configurado, en userdata\<id>\gamerecordings.
      recordingDirs: uniquePaths([setting('BackgroundRecordPath'), path.join(dir, 'gamerecordings')]),
      uncompressedDir: setting('InGameOverlayScreenshotSaveUncompressedPath') || null,
      // Límite del búfer de grabación en segundo plano ("850min", "2h"…); Steam borra lo más antiguo.
      recordingKeepMin: parseKeep(setting('BackgroundMaxKeep')),
    };
  });
}

/** Carpetas de bibliotecas de Steam (para leer los appmanifest de lo instalado). */
function libraryFolders(root) {
  const libs = new Map([[root.toLowerCase(), root]]);
  for (const vdf of [path.join(root, 'steamapps', 'libraryfolders.vdf'), path.join(root, 'config', 'libraryfolders.vdf')]) {
    const lf = ci(parseVdf(readText(vdf) || ''), 'libraryfolders') || {};
    for (const [k, v] of Object.entries(lf)) {
      const p = v && typeof v === 'object' ? ci(v, 'path') : /^\d+$/.test(k) ? v : null;
      if (typeof p === 'string' && p) libs.set(path.normalize(p).toLowerCase(), path.normalize(p));
    }
  }
  return [...libs.values()];
}

/** Map appId -> { name, installed } de los juegos instalados. */
function installedGames(root) {
  const out = new Map();
  for (const lib of libraryFolders(root)) {
    const sa = path.join(lib, 'steamapps');
    let files = [];
    try {
      files = fs.readdirSync(sa);
    } catch {
      continue;
    }
    for (const f of files) {
      const m = /^appmanifest_(\d+)\.acf$/i.exec(f);
      if (!m) continue;
      const st = ci(parseVdf(readText(path.join(sa, f)) || ''), 'AppState');
      const name = cleanName(ci(st, 'name'));
      if (name) out.set(m[1], name);
    }
  }
  return out;
}

function appInfoNames(root, appIds, log) {
  return readAppInfoNames(path.join(root, 'appcache', 'appinfo.vdf'), appIds, log);
}

function findFileShallow(dir, names, depth = 2) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const name of names) {
    const hit = entries.find((e) => e.isFile() && e.name.toLowerCase() === name);
    if (hit) return path.join(dir, hit.name);
  }
  if (depth > 1) {
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const found = findFileShallow(path.join(dir, e.name), names, depth - 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Candidatas de portada, hero, logo y cabecera: primero la caché local de Steam
 * (appcache\librarycache\<appid>\<hash>\...), y la CDN de Steam como respaldo.
 */
function images(root, appId) {
  const cache = path.join(root, 'appcache', 'librarycache');
  const local = (names) => {
    const nested = findFileShallow(path.join(cache, appId), names);
    if (nested) return [nested];
    // Formato antiguo de la caché: <appid>_library_600x900.jpg
    for (const n of names) {
      const flat = path.join(cache, `${appId}_${n}`);
      if (fs.existsSync(flat)) return [flat];
    }
    return [];
  };
  const base = `${CDN}/${appId}`;
  return {
    cover: [
      ...local(['library_600x900_2x.jpg', 'library_600x900.jpg', 'library_capsule.jpg']),
      `${base}/library_600x900_2x.jpg`,
      `${base}/library_600x900.jpg`,
    ],
    hero: [...local(['library_hero.jpg']), `${base}/library_hero.jpg`],
    logo: [...local(['logo.png']), `${base}/logo.png`],
    header: [...local(['library_header.jpg', 'header.jpg']), `${base}/header.jpg`],
  };
}

/** ¿Está Steam abierto? null si no se ha podido comprobar. */
async function isSteamRunning() {
  const r = await runFile('tasklist', ['/FI', 'IMAGENAME eq steam.exe', '/FO', 'CSV', '/NH'], { timeout: 8000 });
  if (r.code !== 0) return null;
  return /"steam\.exe"/i.test(r.stdout);
}

module.exports = { findSteamRoot, listAccounts, installedGames, appInfoNames, images, isSteamRunning };
