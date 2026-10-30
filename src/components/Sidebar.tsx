import { House, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { plural } from '../lib/format';
import type { Game } from '../types';

export default function Sidebar({
  games,
  current,
  onHome,
  onGame,
}: {
  games: Game[];
  current: string | null;
  onHome: () => void;
  onGame: (appId: string) => void;
}) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? games.filter((g) => g.name.toLowerCase().includes(n)) : games;
  }, [games, q]);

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
        <button
          type="button"
          onClick={onHome}
          className={`mb-3 flex w-full items-center gap-3 rounded-md px-2 py-2 text-[15px] font-medium ${
            current === null ? 'bg-active text-strong' : 'text-muted hover:bg-hover hover:text-normal'
          }`}
        >
          <House className="size-5" />
          Biblioteca
        </button>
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
