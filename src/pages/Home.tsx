import { Camera, Clapperboard, Video } from 'lucide-react';
import { useMemo, useState } from 'react';
import MediaTile from '../components/MediaTile';
import { HdrBadge, Segmented } from '../components/ui';
import { bytes, plural, shortDate } from '../lib/format';
import type { Game, GalleryIndex, Item } from '../types';

type Sort = 'recent' | 'name' | 'count';

function CoverCard({ game, onOpen }: { game: Game; onOpen: () => void }) {
  const [broken, setBroken] = useState(false);
  const total = game.counts.shot + game.counts.clip + game.counts.rec;
  return (
    <button type="button" onClick={onOpen} className="group flex flex-col gap-2 text-left">
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg bg-card shadow-lg ring-brand transition group-hover:-translate-y-1 group-hover:ring-2">
        {game.cover && !broken ? (
          <img src={game.cover} alt="" className="h-full w-full object-cover" onError={() => setBroken(true)} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-3 text-center">
            {game.header && <img src={game.header} alt="" className="w-full rounded" />}
            <span className="text-sm font-semibold text-normal">{game.name}</span>
          </div>
        )}
        {game.hdr > 0 && <HdrBadge className="absolute right-2 top-2" />}
      </div>
      <div className="min-w-0 px-0.5">
        <div className="line-clamp-2 text-sm font-semibold leading-snug text-strong">{game.name}</div>
        <div className="mt-1 flex items-center gap-2.5 text-xs text-muted">
          {game.counts.shot > 0 && (
            <span className="flex items-center gap-1" title="Capturas">
              <Camera className="size-3.5" />
              {game.counts.shot}
            </span>
          )}
          {game.counts.clip > 0 && (
            <span className="flex items-center gap-1" title="Clips">
              <Clapperboard className="size-3.5" />
              {game.counts.clip}
            </span>
          )}
          {game.counts.rec > 0 && (
            <span className="flex items-center gap-1" title="Grabaciones en segundo plano">
              <Video className="size-3.5" />
              {game.counts.rec}
            </span>
          )}
          {!total && <span>Vacío</span>}
          <span className="ml-auto whitespace-nowrap text-faint" title="Última captura">
            {shortDate(game.last)}
          </span>
        </div>
      </div>
    </button>
  );
}

export default function Home({
  index,
  games,
  onGame,
  onOpenItems,
}: {
  index: GalleryIndex;
  games: Game[];
  onGame: (appId: string) => void;
  onOpenItems: (items: Item[], start: number) => void;
}) {
  const [sort, setSort] = useState<Sort>('recent');
  const sorted = useMemo(() => {
    const list = [...games];
    if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    else if (sort === 'count') list.sort((a, b) => b.size - a.size);
    return list;
  }, [games, sort]);

  const recent = useMemo(() => index.items.slice(0, 6), [index.items]);
  const totals = useMemo(() => {
    const t = { shot: 0, clip: 0, rec: 0, size: 0 };
    for (const it of index.items) {
      t[it.kind]++;
      // Lo que se movió a Drive ya no ocupa sitio en el PC.
      if (!(it.archive && it.archive.state === 'moved')) t.size += it.size;
    }
    return t;
  }, [index.items]);

  return (
    <div className="mx-auto max-w-[1800px] px-8 py-7">
      <h1 className="text-2xl font-bold text-strong">Biblioteca</h1>
      <p className="mt-1 text-sm text-muted">
        {plural(games.length, 'juego', 'juegos')} · {plural(totals.shot, 'captura', 'capturas')} · {plural(totals.clip, 'clip', 'clips')} ·{' '}
        {plural(totals.rec, 'grabación', 'grabaciones')} · {bytes(totals.size)} en disco
      </p>

      {recent.length > 0 && (
        <section className="mt-7">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Lo último</h2>
          <div className="grid grid-cols-3 gap-2 xl:grid-cols-6">
            {recent.map((it, i) => (
              <MediaTile key={it.id} item={it} game={index.games[it.appId]} showGame onOpen={() => onOpenItems(recent, i)} />
            ))}
          </div>
        </section>
      )}

      <section className="mt-8">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">Juegos</h2>
          <Segmented<Sort>
            value={sort}
            onChange={setSort}
            options={[
              { value: 'recent', label: 'Recientes' },
              { value: 'name', label: 'Nombre' },
              { value: 'count', label: 'Más espacio' },
            ]}
          />
        </div>
        <div className="grid-covers">
          {sorted.map((g) => (
            <CoverCard key={g.appId} game={g} onOpen={() => onGame(g.appId)} />
          ))}
        </div>
      </section>
    </div>
  );
}
