import { CalendarDays, FolderHeart, HardDrive, House, Layers, Plus, Search, Settings, Star } from 'lucide-react';
import { useMemo, useState } from 'react';
import { plural } from '../lib/format';
import { useLib } from '../lib/hooks';
import type { Game } from '../types';

export type NavTarget =
  | { view: 'home' }
  | { view: 'timeline' }
  | { view: 'fav' }
  | { view: 'album'; id: string }
  | { view: 'bursts' }
  | { view: 'storage' }
  | { view: 'settings' };

function NavButton({ active, onClick, icon, children, extra }: { active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-[15px] font-medium ${
        active ? 'bg-active text-strong' : 'text-muted hover:bg-hover hover:text-normal'
      }`}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate text-left">{children}</span>
      {extra}
    </button>
  );
}

export default function Sidebar({
  games,
  current,
  onNav,
  onGame,
}: {
  games: Game[];
  /** 'home' | 'timeline' | 'fav' | 'album:<id>' | 'bursts' | 'storage' | 'settings' | appId */
  current: string;
  onNav: (t: NavTarget) => void;
  onGame: (appId: string) => void;
}) {
  const [q, setQ] = useState('');
  const { albums, favorites } = useLib();
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? games.filter((g) => g.name.toLowerCase().includes(n)) : games;
  }, [games, q]);

  // Electron no tiene prompt(): el nombre se escribe en la propia barra.
  const [naming, setNaming] = useState<string | null>(null);
  const newAlbum = () => {
    const name = (naming || '').trim();
    setNaming(null);
    if (name)
      window.gallery.library
        .createAlbum(name)
        .then((a) => onNav({ view: 'album', id: a.id }))
        .catch(() => {});
  };

  return (
    <nav className="flex w-64 shrink-0 flex-col bg-side">
      <div className="p-2.5">
        <label className="flex items-center gap-2 rounded-md bg-input px-2 py-1.5 text-sm">
          <Search className="size-4 shrink-0 text-faint" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar juego"
            className="w-full bg-transparent text-normal outline-none placeholder:text-faint"
          />
        </label>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <div className="mb-3 space-y-0.5">
          <NavButton active={current === 'home'} onClick={() => onNav({ view: 'home' })} icon={<House className="size-5" />}>
            Biblioteca
          </NavButton>
          <NavButton active={current === 'timeline'} onClick={() => onNav({ view: 'timeline' })} icon={<CalendarDays className="size-5" />}>
            Línea temporal
          </NavButton>
          <NavButton
            active={current === 'fav'}
            onClick={() => onNav({ view: 'fav' })}
            icon={<Star className="size-5" />}
            extra={favorites.length > 0 && <span className="text-xs text-faint">{favorites.length}</span>}
          >
            Favoritos
          </NavButton>
          <NavButton active={current === 'storage'} onClick={() => onNav({ view: 'storage' })} icon={<HardDrive className="size-5" />}>
            Almacenamiento
          </NavButton>
          <NavButton active={current === 'bursts'} onClick={() => onNav({ view: 'bursts' })} icon={<Layers className="size-5" />}>
            Ráfagas
          </NavButton>
          <NavButton active={current === 'settings'} onClick={() => onNav({ view: 'settings' })} icon={<Settings className="size-5" />}>
            Ajustes
          </NavButton>
        </div>

        <div className="group flex items-center px-2 pb-1">
          <span className="flex-1 text-xs font-semibold uppercase tracking-wide text-faint">Álbumes</span>
          <button type="button" onClick={() => setNaming('')} className="grid size-5 place-items-center rounded text-faint hover:text-normal" title="Álbum nuevo">
            <Plus className="size-4" />
          </button>
        </div>
        <div className="mb-3 space-y-0.5">
          {albums.map((a) => (
            <NavButton
              key={a.id}
              active={current === `album:${a.id}`}
              onClick={() => onNav({ view: 'album', id: a.id })}
              icon={<FolderHeart className="size-5" />}
              extra={<span className="text-xs text-faint">{a.items.length}</span>}
            >
              {a.name}
            </NavButton>
          ))}
          {naming !== null && (
            <form
              className="px-1 py-0.5"
              onSubmit={(e) => {
                e.preventDefault();
                newAlbum();
              }}
            >
              <input
                autoFocus
                value={naming}
                onChange={(e) => setNaming(e.target.value)}
                onBlur={newAlbum}
                onKeyDown={(e) => e.key === 'Escape' && setNaming(null)}
                placeholder="Nombre del álbum"
                className="w-full rounded bg-input px-2 py-1.5 text-sm text-normal outline-none ring-1 ring-brand placeholder:text-faint"
              />
            </form>
          )}
          {!albums.length && naming === null && <div className="px-2 py-1 text-xs text-faint">Crea uno con + o desde el visor.</div>}
        </div>

        <div className="px-2 pb-1.5 text-xs font-semibold uppercase tracking-wide text-faint">Juegos — {games.length}</div>
        {list.map((g) => (
          <button
            key={g.appId}
            type="button"
            onClick={() => onGame(g.appId)}
            className={`flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left ${
              current === g.appId ? 'bg-active text-strong' : 'text-muted hover:bg-hover hover:text-normal'
            }`}
          >
            <div className="h-10 w-[27px] shrink-0 overflow-hidden rounded-sm bg-input">
              {g.cover && <img src={g.cover} alt="" className="h-full w-full object-cover" loading="lazy" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{g.name}</div>
              <div className="truncate text-xs text-faint">
                {[g.counts.shot && plural(g.counts.shot, 'captura', 'capturas'), g.counts.clip + g.counts.rec && plural(g.counts.clip + g.counts.rec, 'vídeo', 'vídeos')]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
          </button>
        ))}
        {!list.length && <div className="px-2 py-3 text-sm text-faint">Ningún juego coincide.</div>}
      </div>
    </nav>
  );
}
