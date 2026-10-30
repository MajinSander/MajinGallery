'use strict';
// Ráfagas: capturas del mismo juego hechas en pocos segundos y que se parecen mucho
// (por ejemplo, diez fotos seguidas del mismo momento). Para comparar se usa una
// "huella" dHash de 64 bits sacada de la miniatura: dos fotos casi iguales se
// diferencian en muy pocos bits.
const { nativeImage } = require('electron');

const MAX_GAP_MS = 30 * 1000;
const MAX_DISTANCE = 14;

/** dHash: la miniatura a 9×8 en grises; cada bit dice si un píxel es más claro que el de su derecha. */
function dhash(thumbFile) {
  const img = nativeImage.createFromPath(thumbFile);
  if (img.isEmpty()) return null;
  const bmp = img.resize({ width: 9, height: 8, quality: 'better' }).toBitmap(); // BGRA
  let bits = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const i = (y * 9 + x) * 4;
      const j = i + 4;
      const a = bmp[i] + bmp[i + 1] + bmp[i + 2];
      const b = bmp[j] + bmp[j + 1] + bmp[j + 2];
      bits = (bits << 1n) | (a > b ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, '0');
}

function distance(a, b) {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

/**
 * Agrupa capturas (ya filtradas: locales y con huella) en ráfagas. Una foto entra en la
 * ráfaga si es del mismo juego, llega a menos de 30 s de la anterior y se parece a ella.
 * Devuelve solo grupos de 2 o más, con la sugerida para conservar (la de más detalle,
 * que suele ser la que más pesa).
 */
function findBursts(shots, hashOf) {
  const byGame = new Map();
  for (const s of shots) byGame.set(s.appId, [...(byGame.get(s.appId) || []), s]);
  const groups = [];
  for (const [appId, list] of byGame) {
    list.sort((a, b) => a.date - b.date);
    let cur = [];
    const flush = () => {
      if (cur.length > 1) {
        const best = cur.reduce((x, y) => ((y.original ? y.original.size : y.size) > (x.original ? x.original.size : x.size) ? y : x));
        groups.push({ appId, date: cur[0].date, ids: cur.map((s) => s.id), best: best.id });
      }
      cur = [];
    };
    for (const s of list) {
      const prev = cur[cur.length - 1];
      if (prev && s.date - prev.date <= MAX_GAP_MS && distance(hashOf(prev.id), hashOf(s.id)) <= MAX_DISTANCE) cur.push(s);
      else {
        flush();
        cur = [s];
      }
    }
    flush();
  }
  return groups.sort((a, b) => b.date - a.date);
}

module.exports = { dhash, distance, findBursts };
