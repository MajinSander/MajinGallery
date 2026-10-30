import { Camera, Clapperboard, Star, Video } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { duration, shortDate } from '../lib/format';
import { useLib } from '../lib/hooks';
import type { Game, GalleryIndex, Item, Kind } from '../types';
import { ArchiveBadge, isHdr } from './MediaTile';
import { HdrBadge } from './ui';

const GAME_COLS = 6;
const ITEM_COLS = 4;
const FAVORITES = '__fav';
const TABS: { kind: Kind; label: string; icon: React.ReactNode }[] = [
  { kind: 'shot', label: 'Capturas', icon: <Camera className="size-6" /> },
  { kind: 'clip', label: 'Clips', icon: <Clapperboard className="size-6" /> },
  { kind: 'rec', label: 'Grabaciones', icon: <Video className="size-6" /> },
];

/**
 * Modo TV: pantalla completa, letra grande y todo manejable con flechas/Enter/Escape,
 * que es lo que mandan los botones del mando (ver lib/gamepad.ts).
 */
export default function TvMode({
  index,
  games,
  paused,
  onOpenItems,
  onExit,
}: {
  index: GalleryIndex;
  games: Game[];
  paused: boolean;
  onOpenItems: (items: Item[], start: number) => void;
  onExit: () => void;
}) {
  const { fav } = useLib();
  const [appId, setAppId] = useState<string | null>(null);
  const [tab, setTab] = useState<Kind>('shot');
  const [focus, setFocus] = useState(0);
  const [gameFocus, setGameFocus] = useState(0);
  const refs = useRef<(HTMLElement | null)[]>([]);

  const favItems = useMemo(() => index.items.filter((i) => fav.has(i.id)), [index.items, fav]);
  const tiles = useMemo(() => [...(favItems.length ? [FAVORITES] : []), ...games.map((g) => g.appId)], [favItems.length, games]);
  const own = useMemo(() => (appId === FAVORITES ? favItems : appId ? index.items.filter((i) => i.appId === appId) : []), [appId, favItems, index.items]);
  const tabs = TABS.filter((t) => own.some((i) => i.kind === t.kind));
  const list = useMemo(() => own.filter((i) => i.kind === tab), [own, tab]);

  const inGame = appId !== null;
  const count = inGame ? list.length : tiles.length;
  const cols = inGame ? ITEM_COLS : GAME_COLS;
  const current = inGame ? focus : gameFocus;
  const setCurrent = inGame ? setFocus : setGameFocus;

  const openGame = (id: string) => {
    const items = id === FAVORITES ? favItems : index.items.filter((i) => i.appId === id);
    const first = TABS.find((t) => items.some((i) => i.kind === t.kind));
    setAppId(id);
    setTab(first ? first.kind : 'shot');
    setFocus(0);
  };

  const switchTab = (d: number) => {
    if (!tabs.length) return;
    const i = tabs.findIndex((t) => t.kind === tab);
    const next = tabs[(i + d + tabs.length) % tabs.length];
    setTab(next.kind);
    setFocus(0);
  };

  useEffect(() => {
    if (paused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const move = (d: number) => setCurrent((c) => Math.max(0, Math.min(count - 1, c + d)));
      switch (e.key) {
        case 'ArrowRight':
          move(1);
          break;
        case 'ArrowLeft':
          move(-1);
          break;
        case 'ArrowDown':
          move(cols);
          break;
        case 'ArrowUp':
          move(-cols);
          break;
        case 'PageDown':
          if (inGame) switchTab(1);
          break;
        case 'PageUp':
          if (inGame) switchTab(-1);
          break;
        case 'Enter':
          if (inGame) {
            if (list[current]) onOpenItems(list, current);
          } else if (tiles[current]) openGame(tiles[current]);
          break;
        case 'Escape':
          if (inGame) setAppId(null);
          else onExit();
          break;
        case 's':
        case 'S':
          if (inGame && list[current]) window.gallery.library.toggleFavorite(list[current].id).catch(() => {});
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    refs.current[current]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [current, inGame, tab]);

  const game = appId && appId !== FAVORITES ? index.games[appId] : null;
  refs.current = [];

  return (
    <div className="animate-fade-in fixed inset-0 z-40 flex flex-col bg-rail text-[18px]">
      {inGame ? (
        <div className={`relative shrink-0 overflow-hidden ${game?.hero ? 'h-56' : 'h-32'}`}>
          {game?.hero && <img src={game.hero} alt="" className="absolute inset-0 h-full w-full object-cover" />}
          <div className="absolute inset-0 bg-gradient-to-t from-rail via-rail/40 to-transparent" />
          <div className="absolute inset-x-12 bottom-5 flex items-end justify-between gap-8">
            {game?.logo ? (
              <img src={game.logo} alt={game.name} className="max-h-28 max-w-[32rem] object-contain drop-shadow-[0_4px_16px_rgba(0,0,0,0.6)]" />
            ) : (
              <h1 className="flex items-center gap-3 text-5xl font-bold text-strong">
                {appId === FAVORITES && <Star className="size-10 text-hdr" fill="currentColor" />}
                {game ? game.name : 'Favoritos'}
              </h1>
            )}
            <div className="flex gap-2">
              {tabs.map((t) => (
                <button
                  key={t.kind}
                  type="button"
                  onClick={() => {
                    setTab(t.kind);
                    setFocus(0);
                  }}
                  className={`flex items-center gap-2 rounded-full px-5 py-2.5 text-lg font-semibold ${tab === t.kind ? 'bg-white text-rail' : 'bg-black/50 text-normal'}`}
                >
                  {t.icon}
                  {t.label} {own.filter((i) => i.kind === t.kind).length}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex h-24 shrink-0 items-center px-12">
          <h1 className="text-4xl font-bold text-strong">MajinGallery</h1>
        </div>
      )}

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-12 pb-8 pt-4">
        {inGame ? (
          <div className="grid gap-5" style={{ gridTemplateColumns: `repeat(${ITEM_COLS}, minmax(0, 1fr))` }}>
            {list.map((it, i) => (
              <button
                key={it.id}
                ref={(el) => {
                  refs.current[i] = el;
                }}
                type="button"
                onMouseEnter={() => setFocus(i)}
                onClick={() => onOpenItems(list, i)}
                className={`relative aspect-video overflow-hidden rounded-xl bg-card transition duration-150 ${
                  i === focus ? 'z-10 scale-105 ring-4 ring-white' : 'opacity-80'
                }`}
              >
                <img src={`mg://thumb/${it.id}`} alt="" loading="lazy" className="h-full w-full object-cover" />
                <div className="absolute left-2 top-2 flex gap-1">{isHdr(it) && <HdrBadge />}</div>
                <div className="absolute right-2 top-2 flex gap-1">
                  {it.archive && <ArchiveBadge state={it.archive.state} />}
                  {fav.has(it.id) && <Star className="size-6 text-hdr drop-shadow" fill="currentColor" />}
                </div>
                <div className="absolute inset-x-0 bottom-0 flex items-end justify-between bg-gradient-to-t from-black/85 to-transparent px-3 pb-2 pt-8 text-base text-white">
                  <span>{appId === FAVORITES ? index.games[it.appId]?.name : shortDate(it.date)}</span>
                  {it.kind !== 'shot' && <span className="tabular-nums">{duration(it.duration)}</span>}
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="grid gap-6" style={{ gridTemplateColumns: `repeat(${GAME_COLS}, minmax(0, 1fr))` }}>
            {tiles.map((id, i) => {
              const g = id === FAVORITES ? null : index.games[id];
              return (
                <button
                  key={id}
                  ref={(el) => {
                    refs.current[i] = el;
                  }}
                  type="button"
                  onMouseEnter={() => setGameFocus(i)}
                  onClick={() => openGame(id)}
                  className="flex flex-col gap-3 text-left"
                >
                  <div
                    className={`relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-card transition duration-150 ${
                      i === gameFocus ? 'scale-105 ring-4 ring-white' : 'opacity-75'
                    }`}
                  >
                    {g?.cover ? (
                      <img src={g.cover} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="grid h-full place-items-center bg-gradient-to-br from-brand/40 to-hdr/30">
                        <Star className="size-20 text-hdr" fill="currentColor" />
                      </div>
                    )}
                  </div>
                  <div className={`line-clamp-2 text-lg font-semibold leading-snug ${i === gameFocus ? 'text-strong' : 'text-muted'}`}>
                    {g ? g.name : `Favoritos (${favItems.length})`}
                  </div>
                </button>
              );
            })}
          </div>
        )}
        {inGame && !list.length && <p className="py-20 text-center text-xl text-muted">No hay nada aquí.</p>}
      </div>

      <div className="flex shrink-0 items-center gap-8 bg-black/40 px-12 py-3 text-base text-muted">
        <Hint k="A">Abrir</Hint>
        <Hint k="B">{inGame ? 'Volver' : 'Salir del modo TV'}</Hint>
        {inGame && <Hint k="LB / RB">Pestaña</Hint>}
        {inGame && <Hint k="Y">Favorito</Hint>}
        <Hint k="Start">Salir</Hint>
        <span className="ml-auto text-sm text-faint">También con flechas, Enter y Esc</span>
      </div>
    </div>
  );
}

function Hint({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <kbd className="rounded-md bg-white/15 px-2 py-0.5 font-sans text-sm font-semibold text-strong">{k}</kbd>
      {children}
    </span>
  );
}
