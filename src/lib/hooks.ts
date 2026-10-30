import { useEffect, useState } from 'react';
import type { GalleryIndex, Status } from '../types';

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
