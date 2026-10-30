import { Clapperboard, Cloud, CloudCheck, NotebookPen, Star, Video } from 'lucide-react';
import { useState } from 'react';
import { duration, time } from '../lib/format';
import { useLib } from '../lib/hooks';
import type { Game, Item } from '../types';
import { HdrBadge, LiveBadge } from './ui';

export const isHdr = (it: Item) => (it.kind === 'shot' ? !!it.original?.hdr : it.hdr);

export default function MediaTile({ item, game, onOpen, showGame = false }: { item: Item; game?: Game; onOpen: () => void; showGame?: boolean }) {
  // Si no se puede sacar miniatura (p. ej. Steam ya borró ese trozo), se usa el arte del juego.
  const [failed, setFailed] = useState(false);
  const { fav, notes, marks } = useLib();
  const annotated = !!notes[item.id] || !!marks[item.id]?.length;
  const fallback = game?.hero || game?.header || null;
  const src = failed ? fallback : `mg://thumb/${item.id}`;

  return (
    <button
      type="button"
      onClick={onOpen}
      className="group relative aspect-video overflow-hidden rounded-md bg-card text-left outline-offset-2 ring-brand transition hover:ring-2"
      title={item.kind === 'shot' ? item.caption || undefined : item.title}
    >
      {src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className={`h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03] ${failed ? 'opacity-50 blur-[2px]' : ''}`}
        />
      ) : (
        <div className="h-full w-full bg-input" />
      )}
      {item.kind !== 'shot' && failed && (
        <div className="absolute inset-0 grid place-items-center">
          <Video className="size-9 text-white/80 drop-shadow" />
        </div>
      )}
      <div className="absolute left-1.5 top-1.5 flex gap-1">
        {isHdr(item) && <HdrBadge />}
        {item.kind !== 'shot' && item.live && <LiveBadge />}
      </div>
      <div className="absolute right-1.5 top-1.5 flex gap-1">
        {annotated && (
          <span className="grid size-5 place-items-center rounded bg-black/70" title={notes[item.id] || 'Tiene marcadores tuyos'}>
            <NotebookPen className="size-3.5 text-white" />
          </span>
        )}
        {item.archive && <ArchiveBadge state={item.archive.state} />}
        {fav.has(item.id) && (
          <span className="grid size-5 place-items-center rounded bg-black/70" title="Favorito">
            <Star className="size-3.5 text-hdr" fill="currentColor" />
          </span>
        )}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end gap-2 bg-gradient-to-t from-black/80 to-transparent px-2 pb-1.5 pt-6 text-xs text-white/90 opacity-0 transition-opacity group-hover:opacity-100">
        <span className="truncate">{showGame && game ? game.name : time(item.date)}</span>
      </div>
      {item.kind !== 'shot' && (
        <span className="absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded bg-black/75 px-1.5 py-px text-xs font-medium tabular-nums text-white">
          {item.kind === 'clip' ? <Clapperboard className="size-3" /> : <Video className="size-3" />}
          {duration(item.duration)}
        </span>
      )}
    </button>
  );
}

export function ArchiveBadge({ state }: { state: 'copied' | 'moved' }) {
  return state === 'moved' ? (
    <span className="grid size-5 place-items-center rounded bg-black/70" title="Solo en Google Drive (movido para liberar espacio)">
      <Cloud className="size-3.5 text-sky-300" />
    </span>
  ) : (
    <span className="grid size-5 place-items-center rounded bg-black/70" title="Con copia en Google Drive">
      <CloudCheck className="size-3.5 text-ok" />
    </span>
  );
}
