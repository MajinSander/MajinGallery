import { ChevronLeft, ChevronRight, Copy, FolderOpen, ImageIcon, Info, Maximize, Minimize, Sun, SunDim, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { bytes, dateTime, duration } from '../lib/format';
import type { Game, Item, Shot, VideoItem } from '../types';
import { isHdr } from './MediaTile';
import Player from './Player';
import { HdrBadge, IconButton, LiveBadge } from './ui';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs font-semibold uppercase tracking-wide text-faint">{label}</div>
      <div className="selectable mt-0.5 break-words text-sm text-normal">{children}</div>
    </div>
  );
}

function InfoPanel({ item, game, accountName }: { item: Item; game?: Game; accountName: string }) {
  return (
    <aside className="scroll-thin w-80 shrink-0 space-y-4 overflow-y-auto bg-side p-4">
      <Row label="Juego">{game?.name || item.appId}</Row>
      <Row label="Fecha">{dateTime(item.date)}</Row>
      {item.kind === 'shot' ? (
        <>
          {item.width && <Row label="Resolución">{`${item.width} × ${item.height}`}</Row>}
          {item.caption && <Row label="Descripción">{item.caption}</Row>}
          {item.original && (
            <Row label="Original">
              {item.original.format}
              {item.original.hdr ? ` · HDR ${item.original.transfer} · ${item.original.primaries}` : ' · SDR'} · {bytes(item.original.size)}
            </Row>
          )}
          {item.file && <Row label="JPG de Steam (SDR)">{item.file}</Row>}
          {item.original && <Row label="Archivo original">{item.original.file}</Row>}
        </>
      ) : (
        <>
          {item.title && <Row label="Título">{item.title}</Row>}
          <Row label="Duración">{duration(item.duration)}</Row>
          <Row label="Vídeo">
            {item.stream.width && `${item.stream.width} × ${item.stream.height} · `}HEVC {item.stream.bitDepth || 8} bits · {item.hdr ? 'HDR' : 'SDR'}
          </Row>
          {item.markers.length > 0 && <Row label="Marcadores">{item.markers.map((m) => duration(m.t)).join(', ')}</Row>}
          {item.kind === 'rec' && item.recordedAt && (
            <Row label="Grabación iniciada">{dateTime(item.recordedAt)} (Steam ya ha descartado el principio de su búfer)</Row>
          )}
          <Row label="Carpeta">{item.dir}</Row>
        </>
      )}
      <Row label="Tamaño">{bytes(item.size)}</Row>
      <Row label="Cuenta de Steam">{accountName}</Row>
    </aside>
  );
}

function ShotView({ item, useOriginal }: { item: Shot; useOriginal: boolean }) {
  const [loaded, setLoaded] = useState(false);
  const orig = useOriginal && !!item.original;
  const src = orig ? `mg://orig/${item.id}` : `mg://full/${item.id}`;
  useEffect(() => setLoaded(false), [src]);
  // Arrastrar la imagen fuera (a Discord, al escritorio…) arrastra el archivo real que se está viendo.
  const onDrag = (e: React.DragEvent) => {
    e.preventDefault();
    window.gallery.item.startDrag(item.id, orig ? 'orig' : undefined);
  };
  return (
    // Ocupa todo el hueco disponible y la imagen se escala dentro sin recortarse ni deformarse.
    <div className="absolute inset-0" onDragStart={onDrag}>
      {/* La miniatura se ve al instante mientras carga la imagen grande (un AVIF HDR pesa ~8 MB). */}
      {!loaded && <img src={`mg://thumb/${item.id}`} alt="" className="absolute inset-0 h-full w-full object-contain" />}
      <img
        key={src}
        src={src}
        alt=""
        decoding="async"
        // onLoad llega antes de decodificar; esperar a decode() evita un fogonazo en negro.
        onLoad={(e) =>
          e.currentTarget
            .decode()
            .catch(() => {})
            .then(() => setLoaded(true))
        }
        className="absolute inset-0 h-full w-full object-contain"
        draggable
      />
    </div>
  );
}

export default function Viewer({
  items,
  start,
  games,
  accounts,
  hdrDisplay,
  onClose,
}: {
  items: Item[];
  start: number;
  games: Record<string, Game>;
  accounts: { id: string; name: string }[];
  hdrDisplay: boolean;
  onClose: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [i, setI] = useState(start);
  const [useOriginal, setUseOriginal] = useState(true);
  const [info, setInfo] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const item = items[Math.min(i, items.length - 1)];
  const game = item ? games[item.appId] : undefined;

  const go = useCallback((d: number) => setI((x) => Math.max(0, Math.min(items.length - 1, x + d))), [items.length]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen();
    else rootRef.current?.requestFullscreen();
  }, []);

  useEffect(() => {
    const on = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // El reproductor ya la ha usado (I/O marcan el tramo, flechas para avanzar…).
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        if (document.fullscreenElement) document.exitFullscreen();
        else onClose();
      } else if (e.key === 'PageUp' || (item?.kind === 'shot' && e.key === 'ArrowLeft')) go(-1);
      else if (e.key === 'PageDown' || (item?.kind === 'shot' && e.key === 'ArrowRight')) go(1);
      else if (e.key.toLowerCase() === 'f') toggleFullscreen();
      else if (e.key.toLowerCase() === 'i') setInfo((v) => !v);
      else if (e.key.toLowerCase() === 'h') setUseOriginal((v) => !v);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose, toggleFullscreen, item?.kind]);

  // Precarga de las capturas vecinas para pasar de una a otra sin esperas.
  useEffect(() => {
    for (const d of [-1, 1]) {
      const n = items[i + d];
      if (n && n.kind === 'shot') new Image().src = `mg://full/${n.id}`;
    }
  }, [i, items]);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 1800);
  };
  const act = (p: Promise<unknown>, ok?: string) => p.then(() => ok && flash(ok)).catch((e: Error) => flash(e.message));

  if (!item) return null;
  const shot = item.kind === 'shot' ? item : null;
  const video = item.kind !== 'shot' ? (item as VideoItem) : null;
  const hasHdrOriginal = !!shot?.original?.hdr;
  const showingHdr = shot ? hasHdrOriginal && useOriginal : !!video?.hdr;
  const accountName = accounts.find((a) => a.id === item.account)?.name || item.account;

  return (
    <div ref={rootRef} className="animate-fade-in fixed inset-0 z-50 flex flex-col bg-black">
      <div className={`flex h-12 shrink-0 items-center gap-3 bg-float/90 px-3 ${fullscreen ? '' : 'drag pr-[150px]'}`}>
        <IconButton title="Cerrar (Esc)" onClick={onClose}>
          <X className="size-5" />
        </IconButton>
        <div className="min-w-0">
          <div className="flex items-center gap-2 truncate text-sm font-semibold text-strong">
            {game?.name || item.appId}
            {showingHdr && <HdrBadge />}
            {video?.live && <LiveBadge />}
          </div>
          <div className="truncate text-xs text-muted">
            {video?.title && video.kind === 'clip' ? `${video.title} · ` : ''}
            {dateTime(item.date)}
          </div>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <span className="mr-2 text-xs tabular-nums text-muted">
            {i + 1} / {items.length}
          </span>
          {showingHdr && !hdrDisplay && (
            <span
              className="mr-2 rounded bg-warn/15 px-2 py-1 text-xs text-warn"
              title="Activa HDR en Configuración de Windows > Pantalla para ver el brillo y el color reales."
            >
              Pantalla en SDR: el HDR se ve adaptado
            </span>
          )}
          {hasHdrOriginal && (
            <IconButton
              title={useOriginal ? 'Viendo el original HDR (AVIF). Pulsa para ver la JPG SDR de Steam (H)' : 'Viendo la JPG SDR de Steam. Pulsa para ver el original HDR (H)'}
              onClick={() => setUseOriginal((v) => !v)}
              active={useOriginal}
            >
              {useOriginal ? <Sun className="size-5 text-hdr" /> : <SunDim className="size-5" />}
            </IconButton>
          )}
          {shot?.file && (
            <IconButton title="Copiar imagen" onClick={() => act(window.gallery.item.copyImage(item.id), 'Imagen copiada')}>
              <ImageIcon className="size-5" />
            </IconButton>
          )}
          <IconButton
            title="Copiar ruta"
            onClick={() => act(window.gallery.item.copyPath(item.id, useOriginal && shot?.original ? 'orig' : undefined), 'Ruta copiada')}
          >
            <Copy className="size-5" />
          </IconButton>
          <IconButton
            title="Mostrar en el Explorador"
            onClick={() => act(window.gallery.item.reveal(item.id, useOriginal && shot?.original ? 'orig' : undefined))}
          >
            <FolderOpen className="size-5" />
          </IconButton>
          <IconButton title={shot ? 'Información (I)' : 'Información'} onClick={() => setInfo((v) => !v)} active={info}>
            <Info className="size-5" />
          </IconButton>
          <IconButton title="Pantalla completa (F)" onClick={toggleFullscreen}>
            {fullscreen ? <Minimize className="size-5" /> : <Maximize className="size-5" />}
          </IconButton>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          {shot ? (
            <ShotView item={shot} useOriginal={useOriginal} />
          ) : (
            <Player key={item.id} item={video!} fullscreen={fullscreen} onToggleFullscreen={toggleFullscreen} />
          )}
          {i > 0 && (
            <button
              type="button"
              onClick={() => go(-1)}
              title="Anterior"
              className="absolute left-3 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-black/50 text-white opacity-60 transition hover:bg-black/80 hover:opacity-100"
            >
              <ChevronLeft className="size-6" />
            </button>
          )}
          {i < items.length - 1 && (
            <button
              type="button"
              onClick={() => go(1)}
              title="Siguiente"
              className="absolute right-3 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-black/50 text-white opacity-60 transition hover:bg-black/80 hover:opacity-100"
            >
              <ChevronRight className="size-6" />
            </button>
          )}
          {toast && (
            <div className="animate-fade-in absolute left-1/2 top-4 -translate-x-1/2 rounded-md bg-float px-3 py-1.5 text-sm text-strong shadow-lg">
              {toast}
            </div>
          )}
        </div>
        {info && <InfoPanel item={item} game={game} accountName={accountName} />}
      </div>
    </div>
  );
}
