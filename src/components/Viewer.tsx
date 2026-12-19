import { ChevronLeft, ChevronRight, Columns2, Copy, FolderOpen, FolderPlus, ImageDown, ImageIcon, Info, Maximize, Minimize, Plus, Star, Sun, SunDim, SunMedium, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { bytes, dateTime, duration } from '../lib/format';
import { useLib } from '../lib/hooks';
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

/** Nota libre del elemento: se guarda al salir del cuadro. */
function NoteEditor({ itemId }: { itemId: string }) {
  const { notes } = useLib();
  const saved = notes[itemId] || '';
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [itemId, saved]);
  return (
    <div>
      <div className="text-xs font-semibold uppercase tracking-wide text-faint">Nota</div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text !== saved && window.gallery.library.setNote(itemId, text).catch(() => {})}
        onKeyDown={(e) => e.stopPropagation()}
        placeholder="Escribe algo para encontrarlo luego (se busca en la Línea temporal)…"
        rows={3}
        className="mt-1 w-full resize-y rounded bg-input px-2 py-1.5 text-sm text-normal outline-none ring-brand placeholder:text-faint focus:ring-1"
      />
    </div>
  );
}

function OwnMarks({ itemId }: { itemId: string }) {
  const { marks } = useLib();
  const list = marks[itemId] || [];
  return (
    <div>
      <div className="text-xs font-semibold uppercase tracking-wide text-faint">Tus marcadores</div>
      {!list.length && <div className="mt-0.5 text-sm text-muted">Pulsa B en el vídeo para añadir uno.</div>}
      {list.map((m) => (
        <div key={m.id} className="mt-1 flex items-center gap-2 text-sm">
          <span className="size-2.5 shrink-0 rounded-full bg-sky-400" />
          <span className="tabular-nums text-muted">{duration(m.t)}</span>
          <span className="selectable min-w-0 flex-1 truncate text-normal">{m.label || '—'}</span>
          <button type="button" onClick={() => window.gallery.library.removeMark(itemId, m.id).catch(() => {})} className="text-faint hover:text-danger-text" title="Quitar">
            <X className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

/** MaxCLL / MaxFALL / masterización, lo que traiga la captura. */
function hdrLight(o: NonNullable<Shot['original']>) {
  const parts = [
    o.maxCll && `pico ${o.maxCll} nits`,
    o.maxFall && `media ${o.maxFall} nits`,
    o.masteringMax && `masterizado a ${o.masteringMax} nits`,
  ].filter(Boolean);
  return parts.join(' · ');
}

function InfoPanel({ item, game, accountName }: { item: Item; game?: Game; accountName: string }) {
  return (
    <aside className="scroll-thin w-80 shrink-0 space-y-4 overflow-y-auto bg-side p-4">
      <NoteEditor itemId={item.id} />
      {item.kind !== 'shot' && <OwnMarks itemId={item.id} />}
      <Row label="Juego">{game?.name || item.appId}</Row>
      <Row label="Fecha">{dateTime(item.date)}</Row>
      {item.kind === 'shot' ? (
        <>
          {item.width && <Row label="Resolución">{`${item.width} × ${item.height}`}</Row>}
          {item.caption && <Row label="Descripción">{item.caption}</Row>}
          {item.original && (
            <Row label="Original">
              {item.original.format}
              {item.original.bitDepth ? ` · ${item.original.bitDepth} bits` : ''}
              {item.original.hdr ? ` · HDR ${item.original.transfer} · ${item.original.primaries}` : ' · SDR'} · {bytes(item.original.size)}
            </Row>
          )}
          {item.original?.hdr && hdrLight(item.original) && <Row label="Brillo HDR">{hdrLight(item.original)}</Row>}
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
      {item.archive && (
        <Row label="Google Drive">
          {item.archive.state === 'moved' ? 'Solo en Drive (movido el ' : 'Copia hecha el '}
          {dateTime(item.archive.at)}
          {item.archive.state === 'moved' ? ')' : ''}
          {item.archive.offline && ' · la carpeta de Drive no está disponible ahora'}
        </Row>
      )}
      {item.kind !== 'shot' && item.mp4 && <Row label="Archivo en Drive">{item.mp4}</Row>}
      <Row label="Cuenta de Steam">{accountName}</Row>
    </aside>
  );
}

/** Menú para añadir el elemento a un álbum (o crear uno nuevo con él). */
function AlbumMenu({ itemId, onClose, onDone }: { itemId: string; onClose: () => void; onDone: (msg: string) => void }) {
  const { albums } = useLib();
  const [name, setName] = useState('');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  const add = (id: string, albumName: string, inside: boolean) =>
    (inside ? window.gallery.library.removeFromAlbum(id, [itemId]) : window.gallery.library.addToAlbum(id, [itemId]))
      .then(() => onDone(inside ? `Quitado de «${albumName}»` : `Añadido a «${albumName}»`))
      .catch((e: Error) => onDone(e.message));
  const create = () => {
    if (!name.trim()) return;
    window.gallery.library
      .createAlbum(name, [itemId])
      .then((a) => onDone(`Añadido al álbum nuevo «${a.name}»`))
      .catch((e: Error) => onDone(e.message));
  };
  return (
    <div className="absolute right-0 top-11 z-10 w-72 rounded-lg bg-float p-2 text-sm shadow-2xl ring-1 ring-black/50" onMouseDown={(e) => e.stopPropagation()}>
      <div className="px-2 pb-1.5 pt-1 text-xs font-semibold uppercase tracking-wide text-muted">Álbumes</div>
      <div className="scroll-thin max-h-64 overflow-y-auto">
        {albums.map((a) => {
          const inside = a.items.includes(itemId);
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => add(a.id, a.name, inside)}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-normal hover:bg-hover"
            >
              <span className={`grid size-4 place-items-center rounded-sm ring-1 ${inside ? 'bg-brand ring-brand' : 'ring-faint'}`}>
                {inside && <span className="text-[10px] leading-none text-white">✓</span>}
              </span>
              <span className="min-w-0 flex-1 truncate">{a.name}</span>
              <span className="text-xs text-faint">{a.items.length}</span>
            </button>
          );
        })}
        {!albums.length && <div className="px-2 py-1 text-xs text-faint">Todavía no tienes álbumes.</div>}
      </div>
      <form
        className="mt-1 flex gap-1 border-t border-line pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
          placeholder="Álbum nuevo…"
          className="min-w-0 flex-1 rounded bg-input px-2 py-1.5 text-normal outline-none placeholder:text-faint"
        />
        <button type="submit" disabled={!name.trim()} className="grid size-8 place-items-center rounded bg-brand text-white disabled:opacity-40" title="Crear álbum">
          <Plus className="size-4" />
        </button>
      </form>
    </div>
  );
}

const MAX_ZOOM = 8;

function ShotView({ item, useOriginal, compare }: { item: Shot; useOriginal: boolean; compare: boolean }) {
  const [loaded, setLoaded] = useState(false);
  // En el comparador, a la izquierda siempre va el original HDR y a la derecha la JPG de Steam.
  const orig = (useOriginal || compare) && !!item.original && item.original.viewable !== false;
  const [split, setSplit] = useState(0.5);
  const src = orig ? `mg://orig/${item.id}` : `mg://full/${item.id}`;
  useEffect(() => setLoaded(false), [src]);

  // Zoom con la rueda hacia donde apunta el ratón; arrastrar mueve la imagen ampliada.
  // Se mantiene al cambiar entre HDR y SDR (H) para comparar el mismo detalle.
  const boxRef = useRef<HTMLDivElement>(null);
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 });
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  useEffect(() => setZ({ s: 1, x: 0, y: 0 }), [item.id]);

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    const box = boxRef.current;
    if (!box) return;
    const w = box.clientWidth;
    const h = box.clientHeight;
    setZ(({ s, x, y }) => {
      const s2 = Math.min(MAX_ZOOM, Math.max(1, s * factor));
      if (s2 === 1) return { s: 1, x: 0, y: 0 };
      const px = cx ?? w / 2;
      const py = cy ?? h / 2;
      return clampPan(s2, px - ((px - x) * s2) / s, py - ((py - y) * s2) / s, w, h);
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.target instanceof HTMLInputElement) return;
      if (e.key === '+' || e.key === '=') zoomAt(1.25);
      else if (e.key === '-') zoomAt(0.8);
      else if (e.key === '0') setZ({ s: 1, x: 0, y: 0 });
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomAt]);

  const point = (e: { clientX: number; clientY: number }) => {
    const r = boxRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const zoomed = z.s > 1;

  // Arrastrar la imagen fuera (a Discord, al escritorio…) arrastra el archivo real que se está viendo.
  const onDrag = (e: React.DragEvent) => {
    e.preventDefault();
    if (!zoomed) window.gallery.item.startDrag(item.id, orig ? 'orig' : undefined);
  };
  const transform = { transform: `translate(${z.x}px, ${z.y}px) scale(${z.s})`, transformOrigin: '0 0' };

  return (
    // Ocupa todo el hueco disponible y la imagen se escala dentro sin recortarse ni deformarse.
    <div
      ref={boxRef}
      className={`absolute inset-0 overflow-hidden ${zoomed ? (drag.current ? 'cursor-grabbing' : 'cursor-grab') : ''}`}
      onDragStart={onDrag}
      onWheel={(e) => zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, ...point(e))}
      onDoubleClick={(e) => (zoomed ? setZ({ s: 1, x: 0, y: 0 }) : zoomAt(2.5, ...point(e)))}
      onPointerDown={(e) => {
        if (!zoomed || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { px: e.clientX, py: e.clientY, x: z.x, y: z.y };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const box = boxRef.current!;
        setZ((cur) => clampPan(cur.s, d.x + e.clientX - d.px, d.y + e.clientY - d.py, box.clientWidth, box.clientHeight));
      }}
      onPointerUp={() => (drag.current = null)}
    >
      <div className="absolute inset-0" style={transform}>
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
          draggable={!zoomed}
        />
      </div>
      {compare && item.file && (
        <>
          <div className="pointer-events-none absolute inset-0" style={{ clipPath: `inset(0 0 0 ${split * 100}%)` }}>
            <div className="absolute inset-0" style={transform}>
              <img src={`mg://full/${item.id}`} alt="" className="absolute inset-0 h-full w-full object-contain" draggable={false} />
            </div>
          </div>
          <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white/90 shadow-[0_0_8px_rgba(0,0,0,0.8)]" style={{ left: `${split * 100}%` }}>
            <button
              type="button"
              title="Arrastra para comparar"
              className="absolute top-1/2 left-1/2 grid size-9 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize place-items-center rounded-full bg-white text-rail shadow-lg"
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (!(e.buttons & 1)) return;
                const r = boxRef.current!.getBoundingClientRect();
                setSplit(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <Columns2 className="size-4" />
            </button>
          </div>
          <span className="pointer-events-none absolute left-3 top-3 rounded bg-black/70 px-2 py-1 text-xs font-semibold text-hdr">Original HDR</span>
          <span className="pointer-events-none absolute right-3 top-3 rounded bg-black/70 px-2 py-1 text-xs font-semibold text-white">JPG de Steam (SDR)</span>
        </>
      )}
      {zoomed && (
        <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-xs tabular-nums text-white">
          {Math.round(z.s * 100)} % · doble clic o 0 para ajustar
        </div>
      )}
    </div>
  );
}

/** Que la imagen ampliada no se pueda sacar del hueco: siempre cubre la vista. */
function clampPan(s: number, x: number, y: number, w: number, h: number) {
  return { s, x: Math.min(0, Math.max(w - w * s, x)), y: Math.min(0, Math.max(h - h * s, y)) };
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
  const [albumMenu, setAlbumMenu] = useState(false);
  const [compare, setCompare] = useState(false);
  const { fav } = useLib();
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
      else if (e.key.toLowerCase() === 's' && item) toggleFav(item.id);
      else if (e.key.toLowerCase() === 'v' && item?.kind === 'shot') setCompare((v) => !v);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose, toggleFullscreen, item?.kind, item?.id]);

  // Precarga de las capturas vecinas para pasar de una a otra sin esperas.
  useEffect(() => {
    for (const d of [-1, 1]) {
      const n = items[i + d];
      if (n && n.kind === 'shot') new Image().src = `mg://full/${n.id}`;
    }
  }, [i, items]);

  function toggleFav(id: string) {
    window.gallery.library
      .toggleFavorite(id)
      .then((on) => flash(on ? 'Añadido a favoritos' : 'Quitado de favoritos'))
      .catch(() => {});
  }

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 1800);
  };
  const act = (p: Promise<unknown>, ok?: string) => p.then(() => ok && flash(ok)).catch((e: Error) => flash(e.message));

  if (!item) return null;
  const shot = item.kind === 'shot' ? item : null;
  const video = item.kind !== 'shot' ? (item as VideoItem) : null;
  // JPEG XR no lo pinta Chromium ni lo lee ffmpeg: para eso se queda la JPG de Steam.
  const hasHdrOriginal = !!shot?.original?.hdr && shot.original.viewable !== false;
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
              title={useOriginal ? `Viendo el original HDR (${shot?.original?.format || 'AVIF'}). Pulsa para ver la JPG SDR de Steam (H)` : 'Viendo la JPG SDR de Steam. Pulsa para ver el original HDR (H)'}
              onClick={() => setUseOriginal((v) => !v)}
              active={useOriginal}
            >
              {useOriginal ? <Sun className="size-5 text-hdr" /> : <SunDim className="size-5" />}
            </IconButton>
          )}
          <IconButton title={fav.has(item.id) ? 'Quitar de favoritos (S)' : 'Añadir a favoritos (S)'} onClick={() => toggleFav(item.id)} active={fav.has(item.id)}>
            <Star className={`size-5 ${fav.has(item.id) ? 'text-hdr' : ''}`} fill={fav.has(item.id) ? 'currentColor' : 'none'} />
          </IconButton>
          <div className="relative">
            <IconButton title="Añadir a un álbum" onClick={() => setAlbumMenu((v) => !v)} active={albumMenu}>
              <FolderPlus className="size-5" />
            </IconButton>
            {albumMenu && (
              <AlbumMenu
                itemId={item.id}
                onClose={() => setAlbumMenu(false)}
                onDone={(msg) => {
                  setAlbumMenu(false);
                  flash(msg);
                }}
              />
            )}
          </div>
          {hasHdrOriginal && shot?.file && (
            <IconButton title="Comparar HDR y SDR con una línea deslizante (V)" onClick={() => setCompare((v) => !v)} active={compare}>
              <Columns2 className="size-5" />
            </IconButton>
          )}
          {hasHdrOriginal && (
            <IconButton
              title="Exportar a SDR para compartir donde no entienden HDR: tonos medios iguales al original y luces altas comprimidas hasta el pico real de la captura (se copia al portapapeles)"
              onClick={() =>
                window.gallery.item
                  .exportSdr(item.id)
                  .then((r) => flash(`SDR guardada en Imágenes\\MajinGallery y copiada (pico ${r.peak} nits)`))
                  .catch((e: Error) => flash(e.message))
              }
            >
              <ImageDown className="size-5" />
            </IconButton>
          )}
          {hasHdrOriginal && (
            <IconButton
              title={`Exportar en HDR nativo: copia del original ${shot?.original?.format || ''} con nombre legible, para quien lo vea en una pantalla HDR`}
              onClick={() => act(window.gallery.item.exportHdr(item.id), 'Original HDR guardado en Imágenes\\MajinGallery')}
            >
              <SunMedium className="size-5" />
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
            <ShotView item={shot} useOriginal={useOriginal} compare={compare && hasHdrOriginal && !!shot.file} />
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
