import { Bookmark, Camera, Download, LoaderCircle, Maximize, Minimize, Pause, Play, StepBack, StepForward, TriangleAlert, Volume2, VolumeX, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { duration as fmt } from '../lib/format';
import { useLib } from '../lib/hooks';
import { PlaybackError, SegmentPlayer } from '../lib/segmentPlayer';
import type { VideoItem } from '../types';

const VOL_KEY = 'mg.volume';
const EXACT_KEY = 'mg.exactCut';
// Las grabaciones de Steam van a 60 fps.
const FRAME = 1 / 60;

/** Tiempo con centésimas, para cuando se va fotograma a fotograma. */
const fmtPrecise = (s: number) => `${fmt(s)}.${String(Math.floor((s % 1) * 100)).padStart(2, '0')}`;

function loadFlag(key: string) {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function loadVolume() {
  try {
    const v = JSON.parse(localStorage.getItem(VOL_KEY) || 'null');
    if (v && typeof v.volume === 'number') return v as { volume: number; muted: boolean };
  } catch { /* sin almacenamiento */ }
  return { volume: 0.8, muted: false };
}

/**
 * Fotograma de la vista previa. Mantiene el anterior mientras llega el nuevo, para que
 * no parpadee al mover el ratón (cada fotograma lo genera ffmpeg la primera vez).
 */
function PreviewFrame({ id, t }: { id: string; t: number }) {
  const src = `mg://frame/${id}/${t}`;
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const img = new Image();
    img.onload = () => alive && setShown(src);
    img.src = src;
    return () => {
      alive = false;
    };
  }, [src]);
  return (
    <div className="h-[108px] w-48 overflow-hidden rounded-md bg-black/80 ring-1 ring-white/25">
      {shown && <img src={shown} alt="" className="h-full w-full object-cover" />}
    </div>
  );
}

const btn = 'h-8 rounded-md px-2.5 text-sm text-white/85 hover:bg-white/10 hover:text-white';

/**
 * Tramo a exportar ajustado a fragmentos (igual que hace el proceso principal):
 * `a`/`b` son los puntos elegidos y `start`/`end` lo que realmente se exportará.
 */
function exportRange(inPt: number | null, outPt: number | null, whole: number | null, dur: number, seg: number, exact: boolean) {
  let a = inPt ?? (whole !== null ? 0 : null);
  let b = outPt ?? whole;
  if (a === null || b === null) return null;
  if (b < a) [a, b] = [b, a];
  // Corte exacto: se exporta justo lo marcado (recodificando); si no, se ajusta a fragmentos de 3 s.
  if (exact) return { a, b: Math.max(b, a + FRAME), start: a, end: Math.max(b, a + FRAME) };
  const start = Math.floor(a / seg) * seg;
  const end = Math.min(dur, Math.max(start + seg, Math.ceil(b / seg) * seg));
  return { a, b, start, end };
}

const MARKER_LABEL: Record<string, string> = {
  usermarker: 'Marcador',
  achievement: 'Logro',
};

export default function Player({
  item,
  fullscreen,
  onToggleFullscreen,
}: {
  item: VideoItem;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<PlaybackError | null>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [t, setT] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [vol, setVol] = useState(loadVolume);
  const [controls, setControls] = useState(true);
  const [hover, setHover] = useState<number | null>(null);
  const dur = item.stream.end - item.stream.start;
  // Tramo a exportar (I / O). En un clip, sin marcar nada se exporta entero.
  const [inPt, setIn] = useState<number | null>(null);
  const [outPt, setOut] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exact, setExact] = useState(() => loadFlag(EXACT_KEY));
  const range = exportRange(inPt, outPt, item.kind === 'clip' ? dur : null, dur, item.stream.segDur, exact);
  // Marcadores propios (tecla B): se guardan en la biblioteca, no en Steam.
  const { marks } = useLib();
  const own = marks[item.id] || [];
  const [markDraft, setMarkDraft] = useState<{ t: number; label: string } | null>(null);
  useEffect(() => {
    try {
      localStorage.setItem(EXACT_KEY, exact ? '1' : '0');
    } catch { /* sin almacenamiento */ }
  }, [exact]);

  useEffect(() => {
    const video = videoRef.current!;
    setError(null);
    setReady(false);
    setT(0);
    // Lo que ya está solo en Drive es un MP4 normal: el <video> lo reproduce sin más.
    if (item.mp4) {
      const onMeta = () => {
        setReady(true);
        video.play().catch(() => {});
      };
      const onErr = () =>
        setError(new PlaybackError('No se puede abrir el vídeo de la copia en Drive. ¿Está abierto Google Drive para escritorio?', 'network'));
      video.addEventListener('loadedmetadata', onMeta, { once: true });
      video.addEventListener('error', onErr);
      video.src = `mg://file/${item.id}`;
      return () => {
        video.removeEventListener('loadedmetadata', onMeta);
        video.removeEventListener('error', onErr);
        video.removeAttribute('src');
        video.load();
      };
    }
    const player = new SegmentPlayer(video, `mg://media/${item.id}`, item.stream, setError);
    player
      .open()
      .then(() => {
        setReady(true);
        return video.play();
      })
      .catch((e) => {
        if (e instanceof PlaybackError) setError(e);
        // play() rechazado (p. ej. al cerrar el visor enseguida): no es un error del clip.
      });
    return () => player.destroy();
    // Solo al cambiar de vídeo: un reescaneo crea objetos nuevos y no debe cortar la reproducción.
  }, [item.id]);

  useEffect(() => {
    const v = videoRef.current!;
    v.volume = vol.volume;
    v.muted = vol.muted;
    try {
      localStorage.setItem(VOL_KEY, JSON.stringify(vol));
    } catch { /* sin almacenamiento */ }
  }, [vol]);

  const toggle = useCallback(() => {
    const v = videoRef.current!;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }, []);

  const seek = useCallback(
    (to: number) => {
      const v = videoRef.current!;
      v.currentTime = Math.max(0, Math.min(dur - 0.05, to));
      setT(v.currentTime);
    },
    [dur],
  );

  // Fotograma a fotograma: pausa y avanza o retrocede 1/60 s.
  const stepFrame = useCallback(
    (d: number) => {
      const v = videoRef.current!;
      v.pause();
      seek(v.currentTime + d * FRAME);
    },
    [seek],
  );

  // Teclado del reproductor: espacio/K, flechas para saltar 5 s (10 s con Mayús), M silencio,
  // coma y punto fotograma a fotograma, B marcador propio.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      const v = videoRef.current!;
      const step = e.shiftKey ? 10 : 5;
      if (e.key === ' ' || e.key.toLowerCase() === 'k') toggle();
      else if (e.key === 'ArrowLeft') seek(v.currentTime - step);
      else if (e.key === 'ArrowRight') seek(v.currentTime + step);
      else if (e.key.toLowerCase() === 'm') setVol((s) => ({ ...s, muted: !s.muted }));
      else if (e.key.toLowerCase() === 'i') setIn(v.currentTime);
      else if (e.key.toLowerCase() === 'o') setOut(v.currentTime);
      else if (e.key.toLowerCase() === 'c') captureFrame();
      else if (e.key === ',') stepFrame(-1);
      else if (e.key === '.') stepFrame(1);
      else if (e.key.toLowerCase() === 'b') {
        v.pause();
        setMarkDraft({ t: v.currentTime, label: '' });
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [toggle, seek, stepFrame]);

  // Los controles se esconden si el ratón no se mueve mientras se reproduce.
  const hideTimer = useRef<number>(0);
  const poke = useCallback(() => {
    setControls(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setControls(false), 2500);
  }, []);
  useEffect(() => () => clearTimeout(hideTimer.current), []);
  const showControls = controls || !playing || hover !== null;

  const onTime = () => {
    const v = videoRef.current!;
    setT(v.currentTime);
    const b = v.buffered;
    for (let i = 0; i < b.length; i++) {
      if (v.currentTime >= b.start(i) - 0.1 && v.currentTime <= b.end(i)) {
        setBuffered(b.end(i));
        return;
      }
    }
    setBuffered(v.currentTime);
  };

  const posFromEvent = (e: React.PointerEvent) => {
    const r = barRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur;
  };

  const pct = (x: number) => `${Math.max(0, Math.min(100, (x / dur) * 100))}%`;

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2500);
  };
  // Fotograma actual tal y como se ve, a resolución completa → PNG en Imágenes\MajinGallery y al portapapeles.
  const captureFrame = () => {
    const v = videoRef.current!;
    if (!v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    const at = v.currentTime;
    const save = async (blob: Blob | null) => {
      if (!blob) return flash('No se ha podido capturar el fotograma.');
      try {
        await window.gallery.item.saveFrame(item.id, at, await blob.arrayBuffer());
        flash('Fotograma guardado en Imágenes\\MajinGallery y copiado');
      } catch (e) {
        flash((e as Error).message);
      }
    };
    try {
      c.toBlob(save, 'image/png');
    } catch (e) {
      flash(`No se ha podido capturar el fotograma: ${(e as Error).message}`);
    }
  };

  const startExport = () => {
    if (!range) return;
    window.gallery.exports
      .start(item.id, range.a, range.b, { exact })
      .then(() => flash(exact ? 'Exportando con corte exacto (recodificando con la gráfica)…' : 'Exportando… lo verás abajo a la derecha'))
      .catch((e: Error) => flash(e.message));
  };

  const saveMark = () => {
    if (!markDraft) return;
    const { t: at, label } = markDraft;
    setMarkDraft(null);
    window.gallery.library
      .addMark(item.id, at, label)
      .then(() => flash(`Marcador en ${fmt(at)}`))
      .catch((e: Error) => flash(e.message));
  };

  return (
    <div className={`relative h-full w-full bg-black ${showControls ? '' : 'cursor-none'}`} onPointerMove={poke}>
      {/* Sin filtros ni opacidad sobre el vídeo: así Chromium puede mandarlo en HDR a la pantalla. */}
      <video
        ref={videoRef}
        className="h-full w-full object-contain"
        onClick={toggle}
        onDoubleClick={onToggleFullscreen}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => setWaiting(false)}
        onTimeUpdate={onTime}
        onProgress={onTime}
        playsInline
        // Sin esto, el fotograma de un MP4 servido por mg:// "contamina" el canvas y no se puede capturar.
        crossOrigin="anonymous"
      />

      {(!ready || waiting) && !error && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <LoaderCircle className="size-10 animate-spin text-white/70" />
        </div>
      )}

      {error && (
        <div className="absolute inset-0 grid place-items-center p-8">
          <div className="max-w-md rounded-lg bg-float/95 p-5 text-sm text-normal shadow-xl">
            <div className="mb-2 flex items-center gap-2 font-semibold text-strong">
              <TriangleAlert className="size-5 text-warn" />
              No se puede reproducir
            </div>
            <p>{error.message}</p>
            {error.code === 'codec' && (
              <p className="mt-2 text-muted">
                Los clips de Steam son HEVC. Hace falta una GPU que lo decodifique por hardware y los controladores al día.
              </p>
            )}
          </div>
        </div>
      )}

      {markDraft && (
        <form
          className="animate-fade-in absolute bottom-28 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-lg bg-float p-2 shadow-xl ring-1 ring-black/50"
          onSubmit={(e) => {
            e.preventDefault();
            saveMark();
          }}
        >
          <Bookmark className="ml-1 size-4 text-sky-400" />
          <span className="text-sm tabular-nums text-muted">{fmtPrecise(markDraft.t)}</span>
          <input
            autoFocus
            value={markDraft.label}
            onChange={(e) => setMarkDraft({ ...markDraft, label: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setMarkDraft(null);
              }
            }}
            placeholder="Qué pasa aquí (opcional)…"
            className="w-72 rounded bg-input px-2 py-1.5 text-sm text-normal outline-none placeholder:text-faint"
          />
          <button type="submit" className="rounded bg-brand px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-hover">
            Guardar
          </button>
        </form>
      )}

      {notice && (
        <div className="animate-fade-in absolute left-1/2 top-4 -translate-x-1/2 rounded-md bg-float px-3 py-1.5 text-sm text-strong shadow-lg">{notice}</div>
      )}

      <div
        className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-4 pb-3 pt-10 transition-opacity duration-200 ${
          showControls ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <div
          ref={barRef}
          className="group relative h-4 cursor-pointer"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            seek(posFromEvent(e));
          }}
          onPointerMove={(e) => {
            setHover(posFromEvent(e));
            if (e.buttons & 1) seek(posFromEvent(e));
          }}
          onPointerLeave={() => setHover(null)}
        >
          <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/20 transition-[height] group-hover:h-1.5">
            <div className="absolute inset-y-0 left-0 rounded-full bg-white/35" style={{ width: pct(buffered) }} />
            <div className="absolute inset-y-0 left-0 rounded-full bg-brand" style={{ width: pct(t) }} />
          </div>
          {range && (inPt !== null || outPt !== null) && (
            <div
              className="pointer-events-none absolute top-1/2 h-3 -translate-y-1/2 rounded-sm border-x-2 border-hdr bg-hdr/25"
              style={{ left: pct(range.start), width: pct(range.end - range.start) }}
              title="Tramo a exportar"
            />
          )}
          {!range && inPt !== null && (
            <div className="pointer-events-none absolute top-1/2 h-3 w-0.5 -translate-y-1/2 bg-hdr" style={{ left: pct(inPt) }} />
          )}
          {!range && outPt !== null && (
            <div className="pointer-events-none absolute top-1/2 h-3 w-0.5 -translate-y-1/2 bg-hdr" style={{ left: pct(outPt) }} />
          )}
          {item.markers.map((m, i) => (
            <button
              key={i}
              type="button"
              title={`${MARKER_LABEL[m.type] || m.type} · ${fmt(m.t)}`}
              onPointerDown={(e) => {
                e.stopPropagation();
                seek(m.t);
              }}
              className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] bg-hdr ring-1 ring-black/60 hover:scale-125"
              style={{ left: pct(m.t) }}
            />
          ))}
          {own.map((m) => (
            <button
              key={m.id}
              type="button"
              title={`${m.label || 'Marcador tuyo'} · ${fmt(m.t)} (clic derecho para quitarlo)`}
              onPointerDown={(e) => {
                e.stopPropagation();
                if (e.button === 0) seek(m.t);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                window.gallery.library.removeMark(item.id, m.id).then(() => flash('Marcador quitado'));
              }}
              className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-sky-400 ring-2 ring-black/60 hover:scale-125"
              style={{ left: pct(m.t) }}
            />
          ))}
          <div
            className="pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 shadow group-hover:opacity-100"
            style={{ left: pct(t) }}
          />
          {hover !== null && (
            <div
              className="pointer-events-none absolute bottom-5 flex -translate-x-1/2 flex-col items-center gap-1"
              style={{ left: `clamp(100px, ${pct(hover)}, calc(100% - 100px))` }}
            >
              <PreviewFrame id={item.id} t={Math.floor(hover / item.stream.segDur) * item.stream.segDur} />
              <span className="rounded bg-black/90 px-1.5 py-0.5 text-xs tabular-nums text-white">{fmt(hover)}</span>
            </div>
          )}
        </div>

        <div className="mt-1.5 flex items-center gap-2 text-white">
          <button type="button" onClick={toggle} className="grid size-9 place-items-center rounded-md hover:bg-white/10" title={playing ? 'Pausa (espacio)' : 'Reproducir (espacio)'}>
            {playing ? <Pause className="size-5" fill="currentColor" /> : <Play className="size-5" fill="currentColor" />}
          </button>
          <button
            type="button"
            onClick={() => setVol((s) => ({ ...s, muted: !s.muted }))}
            className="grid size-9 place-items-center rounded-md hover:bg-white/10"
            title="Silenciar (M)"
          >
            {vol.muted || vol.volume === 0 ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={vol.muted ? 0 : vol.volume}
            onChange={(e) => setVol({ volume: +e.target.value, muted: false })}
            className="w-24 accent-white"
            aria-label="Volumen"
          />
          <span className="ml-2 text-sm tabular-nums text-white/85">
            {playing ? fmt(t) : fmtPrecise(t)} / {fmt(dur)}
          </span>
          <button type="button" onClick={() => stepFrame(-1)} className="ml-1 grid size-8 place-items-center rounded-md hover:bg-white/10" title="Fotograma anterior (,)">
            <StepBack className="size-4" />
          </button>
          <button type="button" onClick={() => stepFrame(1)} className="grid size-8 place-items-center rounded-md hover:bg-white/10" title="Fotograma siguiente (.)">
            <StepForward className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              const v = videoRef.current!;
              v.pause();
              setMarkDraft({ t: v.currentTime, label: '' });
            }}
            className="grid size-8 place-items-center rounded-md hover:bg-white/10"
            title="Añadir un marcador tuyo aquí (B)"
          >
            <Bookmark className="size-4" />
          </button>
          {item.markers.length > 0 && <span className="ml-3 text-xs text-white/60">{item.markers.length} marcadores</span>}
          <button type="button" onClick={captureFrame} className="ml-2 grid size-9 place-items-center rounded-md hover:bg-white/10" title="Guardar este fotograma como imagen y copiarlo (C)">
            <Camera className="size-5" />
          </button>

          <div className="ml-auto flex items-center gap-1">
            <button type="button" onClick={() => setIn(videoRef.current!.currentTime)} className={btn} title="Marcar el inicio del tramo aquí (I)">
              Inicio
            </button>
            <button type="button" onClick={() => setOut(videoRef.current!.currentTime)} className={btn} title="Marcar el final del tramo aquí (O)">
              Fin
            </button>
            <label
              className={`flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs ${exact ? 'bg-hdr/20 text-hdr' : 'text-white/70 hover:text-white'}`}
              title="Corte exacto al fotograma: recodifica el tramo con la gráfica (calidad muy alta). Sin marcar, el corte se ajusta a trozos de 3 s pero copia el vídeo tal cual."
            >
              <input type="checkbox" className="accent-hdr" checked={exact} onChange={(e) => setExact(e.target.checked)} />
              Exacto
            </label>
            {range ? (
              <span
                className="px-1.5 text-xs tabular-nums text-white/85"
                title={exact ? 'Se exporta justo lo marcado' : 'Los cortes se ajustan a los fragmentos de 3 s de Steam para no recodificar'}
              >
                {exact ? `${fmtPrecise(range.start)} – ${fmtPrecise(range.end)}` : `${fmt(range.start)} – ${fmt(range.end)}`} · {fmt(range.end - range.start)}
              </span>
            ) : (
              <span className="px-1.5 text-xs text-white/55">Marca inicio y fin para exportar</span>
            )}
            {(inPt !== null || outPt !== null) && (
              <button
                type="button"
                onClick={() => {
                  setIn(null);
                  setOut(null);
                }}
                className="grid size-7 place-items-center rounded-md text-white/70 hover:bg-white/10 hover:text-white"
                title="Quitar el tramo"
              >
                <X className="size-4" />
              </button>
            )}
            <button
              type="button"
              disabled={!range}
              onClick={startExport}
              className="ml-1 flex h-8 items-center gap-1.5 rounded-md bg-brand px-3 text-sm font-medium text-white hover:bg-brand/85 disabled:cursor-not-allowed disabled:opacity-40"
              title={exact ? 'Guarda justo el tramo marcado como MP4 (recodificado a calidad muy alta)' : 'Guarda el tramo como MP4 con la calidad original, sin recodificar'}
            >
              <Download className="size-4" />
              {item.kind === 'clip' && inPt === null && outPt === null ? 'Exportar clip' : 'Exportar tramo'}
            </button>
          </div>
          <button
            type="button"
            onClick={onToggleFullscreen}
            className="ml-2 grid size-9 place-items-center rounded-md hover:bg-white/10"
            title="Pantalla completa (F)"
          >
            {fullscreen ? <Minimize className="size-5" /> : <Maximize className="size-5" />}
          </button>
        </div>
      </div>
    </div>
  );
}
