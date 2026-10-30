import { createContext, useContext, useEffect, useState } from 'react';
import type { GalleryIndex, LibraryData, Settings, Status, UpdateStatus } from '../types';

/** Índice y estado que manda el proceso principal, siempre al día. */
export function useGallery() {
  const [index, setIndex] = useState<GalleryIndex | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    window.gallery.index.get().then((r) => {
      if (!alive) return;
      setIndex(r.index);
      setStatus(r.status);
      setLoaded(true);
    });
    const offIndex = window.gallery.on('index:updated', (i) => setIndex({ ...i }));
    const offStatus = window.gallery.on('status:changed', setStatus);
    return () => {
      alive = false;
      offIndex();
      offStatus();
    };
  }, []);

  return { index, status, loaded };
}

/** ¿La pantalla está mostrando HDR ahora mismo? (HDR activado en Windows). */
export function useHdrDisplay() {
  const query = '(dynamic-range: high)';
  const [hdr, setHdr] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setHdr(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return hdr;
}

/** Ajustes de la app, al día con lo que cambie el proceso principal (p. ej. desde la bandeja). */
export function useSettings() {
  const [s, setS] = useState<Settings | null>(null);
  useEffect(() => {
    window.gallery.settings.get().then(setS).catch(() => {});
    return window.gallery.on('settings:updated', setS);
  }, []);
  return s;
}

/** Favoritos y álbumes. */
export function useLibrary() {
  const [lib, setLib] = useState<LibraryData>({ favorites: [], albums: [], notes: {}, marks: {} });
  useEffect(() => {
    window.gallery.library.get().then(setLib).catch(() => {});
    return window.gallery.on('library:updated', (l) => setLib({ ...l }));
  }, []);
  return lib;
}

/** Favoritos y álbumes al alcance de cualquier componente (mosaicos, visor…). */
export const LibraryContext = createContext<LibraryData & { fav: Set<string> }>({ favorites: [], albums: [], notes: {}, marks: {}, fav: new Set() });
export const useLib = () => useContext(LibraryContext);

/** Estado del actualizador (versión nueva descargándose, lista para instalar…). */
export function useUpdateStatus() {
  const [st, setSt] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    window.gallery.updates.get().then(setSt).catch(() => {});
    return window.gallery.on('update:status', setSt);
  }, []);
  return st;
}
